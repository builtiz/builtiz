import { billingEvents, checkoutTransactions, sandboxCheckouts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { workBillingEvent } from '../src/billing/billing-job.js';
import { paddleProvider, type PaddleConfig } from '../src/billing/paddle.js';
import { billingFor, readBilling } from '../src/billing/plans.js';
import { PADDLE_WEBHOOK_PATH } from '../src/billing/webhook.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';
import { standInSubscription, webhook } from './paddle-stand-in.js';

// Exercise the future live request path without changing the real gate, credentials, or provider endpoint.
vi.mock('@builtiz/contracts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@builtiz/contracts')>(),
  PAID_CHECKOUT_READY: true,
}));

const WEBHOOK_SECRET = 'pdl_ntfset_plan_checkout_test';
const BILLING_MODE_HEADER = 'x-builtiz-billing-mode';
const BUILD_PRICE = 'pri_' + 'a'.repeat(26);
const LIVE_TXN = 'txn_' + 'l'.repeat(26);
const SANDBOX_TXN = 'txn_' + 's'.repeat(26);
const CHOICE = { plan: 'builder', billingInterval: 'month' } as const;
const PRICE = {
  id: BUILD_PRICE,
  status: 'active',
  unit_price: { amount: '2900', currency_code: 'USD' },
  billing_cycle: { interval: 'month', frequency: 1 },
  trial_period: null,
};

function checkoutResponse(accountId: string): Response {
  return Response.json({ data: {
    id: LIVE_TXN,
    status: 'draft',
    custom_data: { account_id: accountId },
    customer_id: null,
    payments: [],
    subscription_id: null,
    discount_id: null,
    currency_code: 'USD',
    collection_mode: 'automatic',
    items: [{ price: PRICE, quantity: 1 }],
    details: { line_items: [{ price_id: BUILD_PRICE, quantity: 1, proration: null, unit_totals: { subtotal: '2900' } }] },
  } });
}

describe('future live checkout with the gate mocked in this file', () => {
  let handle: DbHandle;
  let queue: Queue;
  let api: TestApp | undefined;
  let providerFetch: ReturnType<typeof vi.fn<typeof fetch>>;

  async function setup(world: 'live' | 'sandbox', providerEnv: PaddleConfig['env'], pause?: string) {
    const sandboxAccounts = new Map<string, 'free'>();
    const billing = world === 'live' ? readBilling({
      BILLING: 'live', X_POST_CAPS: 'on', SENTRY_DSN: 'https://test.invalid/1', BILLING_CHECKOUT_PAUSED: pause,
    })! : billingFor(world, sandboxAccounts);
    const provider = paddleProvider({
      env: providerEnv,
      apiKey: 'unused-fixture-key',
      apiUrl: 'https://paddle.invalid',
      webhookSecrets: [WEBHOOK_SECRET],
      prices: { [BUILD_PRICE]: CHOICE },
      foundingDiscounts: [],
    }, providerFetch);
    api = await testApp(handle, queue, {
      networks: { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), billing },
      sandboxCheckout: provider,
      billingWebhook: { db: handle.db, queue, provider, secrets: [WEBHOOK_SECRET] },
    });
    const person = await api.person();
    if (world === 'sandbox') {
      (billing.accounts as string[]).push(person.accountId);
      sandboxAccounts.set(person.accountId, 'free');
    }
    return { person, app: api, billing, provider };
  }

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  });
  beforeEach(async () => {
    await forgetEveryone(handle);
    providerFetch = vi.fn<typeof fetch>();
  });
  afterEach(async () => { await api?.close(); api = undefined; });
  afterAll(async () => {
    await queue?.stop();
    await handle?.pool.end();
  });

  it('records a live transaction and leaves the same account’s pending sandbox checkout unchanged', async () => {
    const { person } = await setup('live', 'live');
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, providerEnv: 'sandbox',
      plan: 'pro', billingInterval: 'year', providerTransactionId: SANDBOX_TXN, reference: null,
    });
    const before = await person.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(before.body).toMatchObject({ plan: 'free', checkoutAvailable: true });
    expect(before.body.checkout).toBeUndefined();
    expect(providerFetch).not.toHaveBeenCalled();

    providerFetch.mockResolvedValueOnce(Response.json({ data: PRICE }))
      .mockResolvedValueOnce(checkoutResponse(person.accountId));
    await person.agent.post('/api/plan/checkout').set(BILLING_MODE_HEADER, 'live').send(CHOICE).expect(200, { transactionId: LIVE_TXN });
    const pending = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(pending).toHaveLength(2);
    const reference = pending.find(({ providerEnv }) => providerEnv === 'live')?.reference;
    expect(reference).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(pending).toEqual(expect.arrayContaining([
      expect.objectContaining({ providerEnv: 'sandbox', plan: 'pro', billingInterval: 'year', providerTransactionId: SANDBOX_TXN, reference: null }),
      expect.objectContaining({ providerEnv: 'live', ...CHOICE, providerTransactionId: LIVE_TXN }),
    ]));
    expect(await handle.db.select().from(checkoutTransactions)).toMatchObject([{
      accountId: person.accountId, provider: 'paddle', providerEnv: 'live', providerTransactionId: LIVE_TXN, ...CHOICE, reference,
    }]);
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/prices/${BUILD_PRICE}`, 'GET'],
      ['https://paddle.invalid/transactions', 'POST'],
    ]);
  });

  it.each(['', 'off'])('allows live checkout when BILLING_CHECKOUT_PAUSED is %j', async (pause) => {
    const { person } = await setup('live', 'live', pause);
    const status = await person.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(status.body).toMatchObject({ plan: 'free', checkoutAvailable: true });
  });

  it.each(['on', 'typo'])('pauses new live checkout while keeping the existing order usable when configured as %s', async (pause) => {
    const { person: owner, app, billing, provider } = await setup('live', 'live', pause);
    const other = await app.person();
    const reference = '9ee2bcaa-e4cd-49d7-a610-c779881aaf17';
    await handle.db.insert(sandboxCheckouts).values({
      accountId: owner.accountId, providerEnv: 'live', ...CHOICE, providerTransactionId: LIVE_TXN, reference,
    });
    await handle.db.insert(checkoutTransactions).values({
      accountId: owner.accountId, provider: 'paddle', providerEnv: 'live', ...CHOICE, providerTransactionId: LIVE_TXN, reference,
    });
    const reservations = await handle.db.select().from(sandboxCheckouts);
    const orders = await handle.db.select().from(checkoutTransactions);

    const otherPlan = await other.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(otherPlan.body).toMatchObject({ plan: 'free', checkoutAvailable: false });
    expect(otherPlan.body.checkout).toBeUndefined();
    expect(providerFetch).not.toHaveBeenCalled();

    providerFetch.mockResolvedValueOnce(checkoutResponse(owner.accountId));
    const ownerPlan = await owner.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(ownerPlan.body).toMatchObject({ plan: 'free', checkoutAvailable: false, checkout: { ...CHOICE, state: 'open' } });
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/transactions/${LIVE_TXN}`, 'GET'],
    ]);
    providerFetch.mockClear();

    const blocked = async (person: typeof owner, choice: object) => {
      const answer = await person.agent.post('/api/plan/checkout').set(BILLING_MODE_HEADER, 'live').send(choice).expect(503);
      expect(answer.body).toMatchObject({ code: 'checkout_not_opened' });
      expect(answer.text).not.toContain(LIVE_TXN);
    };
    await blocked(other, CHOICE);
    await blocked(other, { ...CHOICE, replaceTransactionId: LIVE_TXN, restart: true });
    await blocked(owner, CHOICE);
    await blocked(owner, { plan: 'pro', billingInterval: 'year', replaceTransactionId: LIVE_TXN });
    await blocked(owner, { ...CHOICE, replaceTransactionId: LIVE_TXN, restart: true });
    expect(providerFetch).not.toHaveBeenCalled();
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual(reservations);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual(orders);

    // Paddle may still finish an order opened before the pause. The paid plan belongs to the ledger owner.
    const subscription = standInSubscription(BUILD_PRICE, other.accountId);
    providerFetch.mockResolvedValueOnce(Response.json({ data: {
      id: LIVE_TXN, status: 'completed', subscription_id: subscription.id, customer_id: subscription.customer_id,
      collection_mode: 'automatic', items: [{ quantity: 1, price: { id: BUILD_PRICE } }],
    } })).mockResolvedValueOnce(Response.json({ data: subscription }));
    const { body, signature } = webhook(WEBHOOK_SECRET, 'transaction.completed', { id: LIVE_TXN });
    await app.browser().post(PADDLE_WEBHOOK_PATH).set('content-type', 'application/json')
      .set('paddle-signature', signature).send(body).expect(200);
    const [event] = await handle.db.select().from(billingEvents).where(eq(billingEvents.providerEnv, 'live'));
    expect(await workBillingEvent({ db: handle.db, queue, billing, provider }, event!.id)).toBe('applied');
    const activated = await owner.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(activated.body).toMatchObject({ plan: 'builder', checkoutAvailable: false, subscription: { status: 'active' } });
    const stillFree = await other.agent.get('/api/plan').set(BILLING_MODE_HEADER, 'live').expect(200);
    expect(stillFree.body).toMatchObject({ plan: 'free', checkoutAvailable: false });
    expect(stillFree.body.subscription).toBeUndefined();
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/transactions/${LIVE_TXN}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${subscription.id}`, 'GET'],
    ]);
  });

  it.each([null, 'sandbox'])('refuses live checkout when the web billing mode is %s', async (webMode) => {
    const { person } = await setup('live', 'live');
    const status = person.agent.get('/api/plan');
    const start = person.agent.post('/api/plan/checkout').send(CHOICE);
    if (webMode !== null) {
      status.set(BILLING_MODE_HEADER, webMode);
      start.set(BILLING_MODE_HEADER, webMode);
    }
    expect((await status.expect(200)).body).toMatchObject({ checkoutAvailable: false });
    await start.expect(404);
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual([]);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it.each([['live', 'sandbox'], ['sandbox', 'live']] as const)('refuses %s checkout using the %s provider', async (world, providerEnv) => {
    const { person } = await setup(world, providerEnv);
    const status = person.agent.get('/api/plan');
    const start = person.agent.post('/api/plan/checkout').send(CHOICE);
    if (world === 'live') {
      status.set(BILLING_MODE_HEADER, 'live');
      start.set(BILLING_MODE_HEADER, 'live');
    }
    expect((await status.expect(200)).body).toMatchObject({ checkoutAvailable: false });
    await start.expect(404);
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual([]);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });
});
