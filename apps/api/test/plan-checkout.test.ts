import { randomUUID } from 'node:crypto';
import { accounts, checkoutTransactions, sandboxCheckouts, subscriptions, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paddleProvider, type PaddleConfig } from '../src/billing/paddle.js';
import { billingFor } from '../src/billing/plans.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

const TRANSACTION_ID = 'txn_' + 'a'.repeat(26);
const OTHER_TRANSACTION_ID = 'txn_' + 'b'.repeat(26);
const BUILDER_PRICE = 'pri_' + 'a'.repeat(26);
const PRO_PRICE = 'pri_' + 'b'.repeat(26);
const RESTART_CUSTOMER = 'ctm_' + 'c'.repeat(26);
const CHECKOUT_REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MONTHLY_BUILDER = { plan: 'builder', billingInterval: 'month' } as const;
const YEARLY_PRO = { plan: 'pro', billingInterval: 'year' };
const BILLING_TEST_PATH = '/api/plan/checkout';
const PADDLE_CONFIG: PaddleConfig = {
  env: 'sandbox',
  apiKey: 'test-provider-fixture',
  apiUrl: 'https://paddle.invalid',
  webhookSecrets: [],
  prices: {
    [BUILDER_PRICE]: { plan: 'builder', billingInterval: 'month' },
    [PRO_PRICE]: { plan: 'pro', billingInterval: 'year' },
  },
  foundingDiscounts: [],
};

function price(id: string, amount: string, interval: 'month' | 'year') {
  return {
    id, status: 'active', unit_price: { amount, currency_code: 'USD' },
    billing_cycle: { interval, frequency: 1 }, trial_period: null,
  };
}

const json = (data: object, status = 200) => Response.json({ data }, { status });
function transaction(
  accountId: string,
  { id = TRANSACTION_ID, status = 'draft', plan = 'builder', changed = false, customerId = null, subscriptionId = null, payments = [], omitPayments = false }:
  { id?: string; status?: string; plan?: 'builder' | 'pro'; changed?: boolean; customerId?: string | null;
    subscriptionId?: string | null; payments?: readonly object[] | null; omitPayments?: boolean } = {},
) {
  const priceId = plan === 'builder' ? BUILDER_PRICE : PRO_PRICE;
  const amount = plan === 'builder' ? '2900' : '49000';
  return json({
    id, status, custom_data: { account_id: accountId }, customer_id: customerId, subscription_id: subscriptionId, discount_id: null,
    ...(omitPayments ? {} : { payments }),
    currency_code: 'USD', collection_mode: 'automatic',
    items: [{ quantity: 1, price: price(priceId, amount, plan === 'builder' ? 'month' : 'year') }],
    details: { line_items: [{
      price_id: priceId, quantity: 1, proration: null,
      unit_totals: { subtotal: changed ? '59000' : amount },
    }] },
  });
}

describe('sandbox checkout', () => {
  let handle: DbHandle;
  let api: TestApp;
  let queue: Queue;
  let listed: string[];
  let allowlist: Map<string, 'free' | 'builder'>;
  let person: TestPerson;
  let fixtureFetch: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  });
  beforeEach(async () => {
    await forgetEveryone(handle);
    allowlist = new Map();
    const billing = billingFor('sandbox', allowlist);
    if (!billing.accounts) throw new Error('The sandbox needs an allowlist.');
    listed = billing.accounts as string[];
    fixtureFetch = vi.fn<typeof fetch>();
    api = await testApp(handle, queue, {
      networks: { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), billing },
      sandboxCheckout: paddleProvider(PADDLE_CONFIG, fixtureFetch),
    });
    person = await api.person();
    listed.push(person.accountId);
    allowlist.set(person.accountId, 'free');
  });
  afterEach(async () => { await api?.close(); });
  afterAll(async () => {
    await queue?.stop();
    await handle?.pool.end();
  });

  it('keeps plan status available without offering checkout during account deletion', async () => {
    await handle.db.update(accounts).set({ deletionRequestedAt: new Date() }).where(eq(accounts.id, person.accountId));
    await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: false });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
    expect(fixtureFetch).not.toHaveBeenCalled();
    expect(await handle.db.select().from(sandboxCheckouts)).toHaveLength(0);
  });

  it('keeps checkout closed if deletion starts during the provider status read', async () => {
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, ...MONTHLY_BUILDER, providerTransactionId: TRANSACTION_ID,
    });
    fixtureFetch.mockImplementationOnce(async () => {
      await handle.db.update(accounts).set({ deletionRequestedAt: new Date() }).where(eq(accounts.id, person.accountId));
      return transaction(person.accountId);
    });
    await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: false });
    expect(fixtureFetch).toHaveBeenCalledTimes(1);
  });

  it('records an in-flight checkout for reconciliation without returning it to a deleting account', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockImplementationOnce(async () => {
        await handle.db.update(accounts).set({ deletionRequestedAt: new Date() }).where(eq(accounts.id, person.accountId));
        return transaction(person.accountId);
      });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(404);
    expect(await handle.db.select().from(checkoutTransactions)).toMatchObject([{
      accountId: person.accountId, providerTransactionId: TRANSACTION_ID,
    }]);
  });

  it('serves only the signed-in allowlisted account and guards stale browser tabs', async () => {
    await api.browser().get('/api/plan').expect(401);
    await api.browser().post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(401);
    const other = await api.person();
    await other.agent.get('/api/plan').expect(200, { plan: null, checkoutAvailable: false });
    await other.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(404);
    await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: true });
    await person.agent.post(BILLING_TEST_PATH).set('x-builtiz-account', other.accountId).send(MONTHLY_BUILDER).expect(403);
    await person.agent.post(BILLING_TEST_PATH).send({ plan: 'free', billingInterval: 'month' }).expect(400);
    await person.agent.post(BILLING_TEST_PATH).send({ plan: 'pro', billingInterval: 'week' }).expect(400);
    expect(fixtureFetch).not.toHaveBeenCalled();
  });

  it('reports the X grace deadline and expiry without offering a paying customer another checkout', async () => {
    allowlist.set(person.accountId, 'free');
    const day = 86_400_000;
    const now = Date.now();
    await handle.db.insert(subscriptions).values({
      accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox',
      providerSubscriptionId: randomUUID(), providerCustomerId: 'test-customer',
      plan: 'builder', billingInterval: 'month', status: 'past_due', providerUpdatedAt: new Date(now),
      pastDueSince: new Date(now - 6 * day),
    });
    for (const days of [6, 8]) {
      await handle.db.update(subscriptions).set({ pastDueSince: new Date(now - days * day) }).where(eq(subscriptions.accountId, person.accountId));
      const { body } = await person.agent.get('/api/plan').expect(200);
      expect(body).toMatchObject({
        plan: 'builder', checkoutAvailable: false,
        subscription: { status: 'past_due', xGrace: { endsAt: new Date(now + (7 - days) * day).toISOString(), expired: days > 7 } },
      });
    }
    await handle.db.update(subscriptions).set({ pastDueSince: null }).where(eq(subscriptions.accountId, person.accountId));
    const unknown = await person.agent.get('/api/plan').expect(200);
    expect(unknown.body.subscription).not.toHaveProperty('xGrace');
    expect(fixtureFetch).not.toHaveBeenCalled();
  });

  it('keeps a scheduled cancellation distinct from a later X grace deadline when payment is past due', async () => {
    allowlist.set(person.accountId, 'free');
    const day = 86_400_000;
    const now = Date.now();
    const endsAt = new Date(now + day);
    await handle.db.insert(subscriptions).values({
      accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox',
      providerSubscriptionId: randomUUID(), providerCustomerId: 'test-customer',
      plan: 'builder', billingInterval: 'month', status: 'past_due', providerUpdatedAt: new Date(now),
      pastDueSince: new Date(now - 5 * day), endsAt,
    });
    const { body } = await person.agent.get('/api/plan').expect(200);
    expect(body).toMatchObject({
      plan: 'builder', checkoutAvailable: false,
      subscription: {
        status: 'past_due', cancelAt: endsAt.toISOString(),
        xGrace: { endsAt: new Date(now + 2 * day).toISOString(), expired: false },
      },
    });
    expect(fixtureFetch).not.toHaveBeenCalled();
  });

  it('distinguishes a test plan from an active subscription for the selected billing period', async () => {
    allowlist.set(person.accountId, 'builder');
    await person.agent.get('/api/plan').expect(200, { plan: 'builder', checkoutAvailable: false });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(404);
    expect(fixtureFetch).not.toHaveBeenCalled();
    const periodEndsAt = new Date('2030-01-01T12:00:00.000Z');
    const cancelAt = new Date('2030-01-01T12:00:00.000Z');
    await handle.db.insert(subscriptions).values({
      accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox',
      providerSubscriptionId: randomUUID(), providerCustomerId: 'test-customer',
      plan: 'builder', billingInterval: 'year', status: 'active', providerUpdatedAt: new Date(),
      currentPeriodStartsAt: new Date(), currentPeriodEndsAt: periodEndsAt, endsAt: cancelAt,
    });
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, plan: 'builder', billingInterval: 'month', providerTransactionId: TRANSACTION_ID,
    });
    await person.agent.get('/api/plan').expect(200, {
      plan: 'builder', checkoutAvailable: false, activeInterval: 'year',
      subscription: { status: 'active', billingInterval: 'year', periodEndsAt: periodEndsAt.toISOString(), cancelAt: cancelAt.toISOString() },
    });
    await person.agent.post(BILLING_TEST_PATH).send({ ...YEARLY_PRO, replaceTransactionId: TRANSACTION_ID }).expect(409);
    expect(fixtureFetch).not.toHaveBeenCalled();
  });

  it('uses only the verified price, the session account and a repeatable transaction', async () => {
    const other = await api.person();
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId));
    await person.agent.post(BILLING_TEST_PATH).send({
      ...MONTHLY_BUILDER, accountId: other.accountId, priceId: PRO_PRICE, reference: 'spoofed',
    }).expect(200, { transactionId: TRANSACTION_ID });
    const [reservation] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(reservation?.reference).toMatch(CHECKOUT_REFERENCE);
    expect(await handle.db.select().from(checkoutTransactions)).toMatchObject([{
      accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox', providerTransactionId: TRANSACTION_ID,
      plan: 'builder', billingInterval: 'month', reference: reservation!.reference,
    }]);
    const [url, init] = fixtureFetch.mock.calls[1]!;
    expect(url).toBe('https://paddle.invalid/transactions');
    expect(JSON.parse(String(init?.body))).toEqual({
      collection_mode: 'automatic',
      items: [{ price_id: BUILDER_PRICE, quantity: 1 }],
      custom_data: { account_id: person.accountId },
    });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200, { transactionId: TRANSACTION_ID });
    await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(409);
    expect(await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId))).toEqual([reservation]);
    expect(fixtureFetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    expect(await handle.db.select().from(subscriptions).where(eq(subscriptions.accountId, person.accountId))).toEqual([]);
  });

  it('bounds repeated payment checks without caching provider state or blocking local activation', async () => {
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, ...MONTHLY_BUILDER, providerTransactionId: TRANSACTION_ID,
    });
    fixtureFetch.mockImplementation(async () => transaction(person.accountId));
    for (let count = 0; count < 12; count += 1) await person.agent.get('/api/plan').expect(200);
    const limited = await person.agent.get('/api/plan').expect(429);
    expect(limited.body.message).toContain('wait a minute');
    expect(fixtureFetch).toHaveBeenCalledTimes(12);
    allowlist.set(person.accountId, 'builder');
    await person.agent.get('/api/plan').expect(200, { plan: 'builder', checkoutAvailable: false });
    expect(fixtureFetch).toHaveBeenCalledTimes(12);

    // An earlier order must not consume the automatic confirmation checks for a replacement.
    allowlist.set(person.accountId, 'free');
    await handle.db.update(sandboxCheckouts).set({ reference: randomUUID(), providerTransactionId: OTHER_TRANSACTION_ID })
      .where(eq(sandboxCheckouts.accountId, person.accountId));
    fixtureFetch.mockResolvedValueOnce(transaction(person.accountId, { id: OTHER_TRANSACTION_ID, status: 'paid' }));
    const replacement = await person.agent.get('/api/plan').expect(200);
    expect(replacement.body.checkout.state).toBe('processing');
    expect(fixtureFetch).toHaveBeenCalledTimes(13);
  });

  it('refuses a stale catalog price before creating any transaction and permits retry after correction', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(PRO_PRICE, '59000', 'year')));
    const rejected = await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(503);
    expect(rejected.body.message).toContain('could not confirm the price');
    expect(fixtureFetch.mock.calls[0]?.[0]).toBe(`https://paddle.invalid/prices/${PRO_PRICE}`);
    expect(fixtureFetch).toHaveBeenCalledTimes(1);
    expect(await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId))).toEqual([]);

    fixtureFetch.mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { plan: 'pro' }));
    await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(200, { transactionId: TRANSACTION_ID });
  });

  it.each([true, false])('leaves a replacement reservation untouched when an earlier request settles (accepted %s)', async (accepted) => {
    const replacement = randomUUID();
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockImplementationOnce(async () => {
        await handle.db.update(sandboxCheckouts).set({ reference: replacement })
          .where(eq(sandboxCheckouts.accountId, person.accountId));
        return accepted ? transaction(person.accountId) : json({}, 400);
      });

    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(accepted ? 404 : 503);
    expect(fixtureFetch).toHaveBeenCalledTimes(2);
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual([
      expect.objectContaining({ reference: replacement, providerTransactionId: null }),
    ]);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual([]);
  });

  it.each([400, 401, 403, 422, 429])('can start again after Paddle rejects transaction creation with %i', async (status) => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(json({}, status));
    const response = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(response.body.code).toBe('checkout_not_opened');
    expect(response.headers['x-builtiz-reference']).toMatch(CHECKOUT_REFERENCE);
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual([]);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual([]);
    await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: true });

    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId));
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200, { transactionId: TRANSACTION_ID });
    expect(fixtureFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'POST', 'GET', 'POST']);
  });

  it.each([408, 409, 500, 503])('keeps the reservation when transaction creation is ambiguous with %i', async (status) => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(json({}, status));
    const first = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(first.body.code).toBe('checkout_unconfirmed');
    const retry = await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(503);
    expect(retry.headers['x-builtiz-reference']).toBe(first.headers['x-builtiz-reference']);
    expect(fixtureFetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a second start while Paddle is answering and after an ambiguous failure', async () => {
    let attempted!: () => void;
    let rejectProvider!: (error: Error) => void;
    const called = new Promise<void>((resolve) => { attempted = resolve; });
    const provider = new Promise<Response>((_resolve, reject) => { rejectProvider = reject; });
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockImplementationOnce(() => {
        attempted();
        return provider;
      });
    const first = person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).then((response) => response);
    await called;
    let reference: string;
    try {
      const [reservation] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
      expect(reservation?.reference).toMatch(CHECKOUT_REFERENCE);
      reference = reservation!.reference!;
      const concurrent = await person.agent.post(BILLING_TEST_PATH)
        .set('x-builtiz-reference', randomUUID()).send(MONTHLY_BUILDER).expect(503);
      expect(concurrent.headers['x-builtiz-reference']).toBe(reference);
      expect(fixtureFetch).toHaveBeenCalledTimes(2);
    } finally {
      rejectProvider(new Error('lost response'));
    }
    const original = await first;
    expect(original.status).toBe(503);
    expect(original.headers['x-builtiz-reference']).toBe(reference);
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state: 'uncertain', reference },
    });
    const retry = await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(503);
    expect(retry.headers['x-builtiz-reference']).toBe(reference);
    expect(fixtureFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: 'an existing payment', details: { payments: [{ status: 'captured' }] } },
    { name: 'missing payment evidence', details: { omitPayments: true } },
    { name: 'malformed payment evidence', details: { payments: null } },
  ])('retains the reservation without returning checkout when creation returns $name', async ({ details }) => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId, details));

    const response = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(response.body).toMatchObject({ code: 'checkout_unconfirmed' });
    expect(response.body.transactionId).toBeUndefined();
    const [reservation] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(reservation).toMatchObject({ ...MONTHLY_BUILDER, providerTransactionId: null });
    expect(reservation?.reference).toMatch(CHECKOUT_REFERENCE);
    expect(response.headers['x-builtiz-reference']).toBe(reservation!.reference);
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state: 'uncertain', reference: reservation!.reference },
    });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId))).toEqual([reservation]);
    expect(fixtureFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'POST']);
  });

  it('keeps an unbound legacy reservation on hold without exposing a checkout reference', async () => {
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, plan: 'builder', billingInterval: 'month',
      providerTransactionId: null, reference: null,
    });
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state: 'uncertain' },
    });
    const failure = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(failure.headers['x-builtiz-reference']).toMatch(CHECKOUT_REFERENCE);
    expect(fixtureFetch).not.toHaveBeenCalled();
  });

  it('never opens a second transaction while payment is processing and can replace a canceled one', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'paid' }))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'canceled' }))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { id: OTHER_TRANSACTION_ID, plan: 'pro' }));

    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    const [original] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(original?.reference).toMatch(CHECKOUT_REFERENCE);
    await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(409);
    await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(200, { transactionId: OTHER_TRANSACTION_ID });
    const [replacement] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(replacement?.reference).toMatch(CHECKOUT_REFERENCE);
    expect(replacement?.reference).not.toBe(original?.reference);
    const ledger = await handle.db.select().from(checkoutTransactions).where(eq(checkoutTransactions.accountId, person.accountId));
    expect(ledger.map(({ providerTransactionId, reference }) => ({ providerTransactionId, reference }))).toEqual(expect.arrayContaining([
      { providerTransactionId: TRANSACTION_ID, reference: original!.reference },
      { providerTransactionId: OTHER_TRANSACTION_ID, reference: replacement!.reference },
    ]));
    expect(ledger).toHaveLength(2);
    expect(fixtureFetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(2);
  });

  it('refuses to reopen a transaction after its amount changes or Paddle attaches a customer', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId, { changed: true }))
      .mockResolvedValueOnce(transaction(person.accountId, { customerId: 'ctm_' + 'c'.repeat(26) }));

    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    const changed = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
    const customerAttached = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
    for (const response of [changed, customerAttached]) {
      expect(response.body.message).toContain('Refresh your plan');
      expect(response.body.transactionId).toBeUndefined();
    }
    expect(fixtureFetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it.each([
    { name: 'a captured payment on a draft', details: { payments: [{ status: 'captured' }] } },
    { name: 'an authorized payment on a ready transaction', details: { status: 'ready', payments: [{ status: 'authorized' }] } },
    { name: 'missing payment evidence', details: { omitPayments: true } },
    { name: 'malformed payment evidence', details: { payments: null } },
  ])('holds a checkout without a customer when Paddle returns $name', async ({ details }) => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId));

    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    fixtureFetch.mockClear();
    fixtureFetch.mockImplementation(async (resource) => String(resource).includes('/prices/')
      ? json(price(PRO_PRICE, '49000', 'year'))
      : transaction(person.accountId, details));

    const [reservation] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(reservation?.reference).toMatch(CHECKOUT_REFERENCE);
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state: 'uncertain', reference: reservation!.reference },
    });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
    await person.agent.post(BILLING_TEST_PATH).send({ ...YEARLY_PRO, replaceTransactionId: TRANSACTION_ID }).expect(409);
    expect(fixtureFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET', 'GET', 'GET']);
    const [stored] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(stored).toMatchObject({ ...MONTHLY_BUILDER, providerTransactionId: TRANSACTION_ID });
  });

  it('restores open, processing, uncertain and canceled checkout states on refresh', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'completed' }))
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockRejectedValueOnce(new Error('provider still unavailable'))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'canceled' }));
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: true,
      checkout: { ...MONTHLY_BUILDER, state: 'open', transactionId: TRANSACTION_ID },
    });
    const [reservation] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
    expect(reservation?.reference).toMatch(CHECKOUT_REFERENCE);
    for (const state of ['processing', 'uncertain']) {
      await person.agent.get('/api/plan').expect(200, {
        plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state, reference: reservation!.reference },
      });
    }
    const failedCheck = await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(503);
    expect(failedCheck.headers['x-builtiz-reference']).toBe(reservation!.reference);
    const other = await api.person();
    listed.push(other.accountId);
    allowlist.set(other.accountId, 'free');
    await other.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: true });
    await other.agent.get('/api/plan').set('x-builtiz-account', person.accountId).expect(403);
    await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: true });
  });

  it('verifies exact ownership and changes to the old transaction before replacing it', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId));
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    await person.agent.post(BILLING_TEST_PATH).send({ ...YEARLY_PRO, replaceTransactionId: OTHER_TRANSACTION_ID }).expect(409);
    const sameSelection = await person.agent.post(BILLING_TEST_PATH).send({ ...MONTHLY_BUILDER, replaceTransactionId: TRANSACTION_ID }).expect(409);
    expect(sameSelection.body.message).toContain('Reopen it to continue');
    expect(fixtureFetch).toHaveBeenCalledTimes(2);

    fixtureFetch.mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { customerId: 'ctm_' + 'c'.repeat(26) }))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'paid' }))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(randomUUID()))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'ready' }));
    const replace = { ...YEARLY_PRO, replaceTransactionId: TRANSACTION_ID };
    await person.agent.post(BILLING_TEST_PATH).send(replace).expect(409);
    await person.agent.post(BILLING_TEST_PATH).send(replace).expect(409);
    await person.agent.post(BILLING_TEST_PATH).send(replace).expect(503);
    await person.agent.post(BILLING_TEST_PATH).send(replace).expect(503);
    expect(fixtureFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
    expect(fixtureFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('keeps the old checkout resumable when the replacement price changes or cannot be checked', async () => {
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '59000', 'year')))
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValueOnce(transaction(person.accountId));
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    const replace = { ...YEARLY_PRO, replaceTransactionId: TRANSACTION_ID };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await person.agent.post(BILLING_TEST_PATH).send(replace).expect(409);
      expect(result.body.message).toContain('Your existing checkout is unchanged');
    }
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200, { transactionId: TRANSACTION_ID });
    expect(fixtureFetch.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
      [`https://paddle.invalid/prices/${BUILDER_PRICE}`, 'GET'],
      ['https://paddle.invalid/transactions', 'POST'],
      [`https://paddle.invalid/prices/${PRO_PRICE}`, 'GET'],
      [`https://paddle.invalid/prices/${PRO_PRICE}`, 'GET'],
      [`https://paddle.invalid/transactions/${TRANSACTION_ID}`, 'GET'],
    ]);
  });

  describe('restarting an abandoned checkout after Paddle attached a payer', () => {
    const declined = { status: 'error', error_code: 'declined', captured_at: null };
    const abandoned = { status: 'ready', customerId: RESTART_CUSTOMER, payments: [] };

    beforeEach(async () => {
      fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
        .mockResolvedValueOnce(transaction(person.accountId));
      await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
      fixtureFetch.mockClear();
    });

    it('shows a restart action without letting the original transaction reopen', async () => {
      fixtureFetch.mockImplementation(async () => transaction(person.accountId, abandoned));
      await person.agent.get('/api/plan').expect(200, {
        plan: 'free', checkoutAvailable: true,
        checkout: { ...MONTHLY_BUILDER, state: 'restart', transactionId: TRANSACTION_ID },
      });
      await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
      await person.agent.post(BILLING_TEST_PATH).send({ ...MONTHLY_BUILDER, replaceTransactionId: TRANSACTION_ID }).expect(409);
      await person.agent.post(BILLING_TEST_PATH).send({ ...MONTHLY_BUILDER, restart: true }).expect(400);
      expect(fixtureFetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
      const [stored] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
      expect(stored?.providerTransactionId).toBe(TRANSACTION_ID);
    });

    it.each([
      { selection: MONTHLY_BUILDER, priceId: BUILDER_PRICE, amount: '2900', interval: 'month', plan: 'builder' },
      { selection: YEARLY_PRO, priceId: PRO_PRICE, amount: '49000', interval: 'year', plan: 'pro' },
    ] as const)('cancels before reopening $selection.plan with explicit confirmation', async ({ selection, priceId, amount, interval, plan }) => {
      const provider = PADDLE_CONFIG.apiUrl;
      const oldUrl = `${provider}/transactions/${TRANSACTION_ID}`;
      fixtureFetch.mockImplementation(async (request, init) => {
        if (init?.method === 'GET' && request === oldUrl) {
          return transaction(person.accountId, { ...abandoned, payments: plan === 'pro' ? [declined] : [] });
        }
        if (init?.method === 'PATCH' && request === oldUrl) return transaction(person.accountId, { ...abandoned, status: 'canceled' });
        if (init?.method === 'GET' && request === `${provider}/prices/${priceId}`) return json(price(priceId, amount, interval));
        if (init?.method === 'POST' && request === `${provider}/transactions`) return transaction(person.accountId, { id: OTHER_TRANSACTION_ID, plan });
        throw new Error('Unexpected provider call in checkout restart test.');
      });
      await person.agent.post(BILLING_TEST_PATH).send({ ...selection, restart: true, replaceTransactionId: TRANSACTION_ID }).expect(200, {
        transactionId: OTHER_TRANSACTION_ID,
      });
      const mutations = fixtureFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH' || init?.method === 'POST');
      expect(mutations.map(([url, init]) => [url, init?.method, JSON.parse(String(init?.body))])).toEqual([
        [oldUrl, 'PATCH', { status: 'canceled' }],
        [`${provider}/transactions`, 'POST', {
          collection_mode: 'automatic', items: [{ price_id: priceId, quantity: 1 }], custom_data: { account_id: person.accountId },
        }],
      ]);
      const [stored] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
      expect(stored).toMatchObject({ ...selection, providerTransactionId: OTHER_TRANSACTION_ID });
    });

    it.each([
      { name: 'changed terms', details: { changed: true } },
      { name: 'malformed payer id', details: { customerId: 'wrong-customer' } },
      { name: 'missing payment evidence', details: { omitPayments: true } },
      { name: 'a decline followed by another attempt', details: { payments: [declined, { status: 'action_required' }] } },
      { name: 'a conflicting capture timestamp', details: { payments: [{ ...declined, captured_at: new Date().toISOString() }] } },
      { name: 'an existing payment attempt', details: { payments: [{ status: 'authorized' }] } },
      { name: 'an attached subscription', details: { subscriptionId: 'sub_' + 's'.repeat(26) } },
    ])('keeps restart blocked with $name', async ({ details }) => {
      fixtureFetch.mockImplementation(async (request, init) => {
        if (init?.method === 'GET' && request === `${PADDLE_CONFIG.apiUrl}/prices/${PRO_PRICE}`) return json(price(PRO_PRICE, '49000', 'year'));
        return transaction(person.accountId, { ...abandoned, ...details });
      });
      const response = await person.agent.get('/api/plan').expect(200);
      expect(response.body).toMatchObject({ plan: 'free', checkoutAvailable: false, checkout: MONTHLY_BUILDER });
      expect(['uncertain', 'processing']).toContain(response.body.checkout.state);
      expect(response.body.checkout.transactionId).toBeUndefined();
      await person.agent.post(BILLING_TEST_PATH).send({ ...YEARLY_PRO, restart: true, replaceTransactionId: TRANSACTION_ID }).expect(409);
      expect(fixtureFetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    });

    it.each([
      { id: OTHER_TRANSACTION_ID },
      { customerId: 'ctm_' + 'd'.repeat(26) },
    ])('does not create a replacement if Paddle confirms a different cancellation (%o)', async (details) => {
      const oldUrl = `${PADDLE_CONFIG.apiUrl}/transactions/${TRANSACTION_ID}`;
      fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
        .mockResolvedValueOnce(transaction(person.accountId, abandoned))
        .mockResolvedValueOnce(transaction(person.accountId, { ...abandoned, status: 'canceled', ...details }));
      await person.agent.post(BILLING_TEST_PATH).send({ ...MONTHLY_BUILDER, restart: true, replaceTransactionId: TRANSACTION_ID }).expect(503);
      expect(fixtureFetch.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
        [`${PADDLE_CONFIG.apiUrl}/prices/${BUILDER_PRICE}`, 'GET'], [oldUrl, 'GET'], [oldUrl, 'PATCH'],
      ]);
      const [stored] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
      expect(stored?.providerTransactionId).toBe(TRANSACTION_ID);
    });

    it('refuses a stale restart if the checkout is resumable again', async () => {
      fixtureFetch.mockImplementation(async (request, init) => {
        if (init?.method === 'GET' && request === `${PADDLE_CONFIG.apiUrl}/prices/${BUILDER_PRICE}`) return json(price(BUILDER_PRICE, '2900', 'month'));
        return transaction(person.accountId, { status: 'ready' });
      });
      await person.agent.post(BILLING_TEST_PATH).send({ ...MONTHLY_BUILDER, restart: true, replaceTransactionId: TRANSACTION_ID }).expect(409);
      expect(fixtureFetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    });
  });

  it('allows only one new transaction when two tabs replace the same old checkout', async () => {
    const replace = { ...YEARLY_PRO, replaceTransactionId: TRANSACTION_ID };
    let sawPatch!: () => void;
    let allowPatch!: () => void;
    const patchBegan = new Promise<void>((resolve) => { sawPatch = resolve; });
    const releasePatch = new Promise<void>((resolve) => { allowPatch = resolve; });
    fixtureFetch.mockResolvedValueOnce(json(price(BUILDER_PRICE, '2900', 'month')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId))
      .mockImplementationOnce(async () => {
        sawPatch();
        await releasePatch;
        return transaction(person.accountId, { status: 'canceled' });
      })
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { status: 'canceled' }))
      .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
      .mockResolvedValueOnce(transaction(person.accountId, { id: OTHER_TRANSACTION_ID, plan: 'pro' }));
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(200);
    const first = person.agent.post(BILLING_TEST_PATH).send(replace).expect(409).then(() => undefined);
    try {
      await patchBegan;
      await person.agent.post(BILLING_TEST_PATH).send(replace).expect(200, { transactionId: OTHER_TRANSACTION_ID });
    } finally {
      allowPatch();
    }
    await first;
    const patches = fixtureFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0]?.[0]).toBe(`https://paddle.invalid/transactions/${TRANSACTION_ID}`);
    expect(JSON.parse(String(patches[0]?.[1]?.body))).toEqual({ status: 'canceled' });
    expect(fixtureFetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
    await person.agent.post(BILLING_TEST_PATH).send(replace).expect(409);
    expect(fixtureFetch).toHaveBeenCalledTimes(9);
  });

  describe('rejoining after an ended subscription', () => {
    const subscriptionId = 'sub_' + 's'.repeat(26);
    const customerId = 'ctm_' + 'c'.repeat(26);
    const completed = (values: Record<string, unknown> = {}) => json({
      id: TRANSACTION_ID, status: 'completed', subscription_id: subscriptionId, customer_id: customerId,
      custom_data: null, ...values,
    });

    async function oldCheckout(values: Partial<typeof subscriptions.$inferInsert> = {}) {
      await handle.db.insert(sandboxCheckouts).values({
        accountId: person.accountId, plan: 'builder', billingInterval: 'month',
        providerTransactionId: TRANSACTION_ID,
      });
      await handle.db.insert(subscriptions).values({
        accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox',
        providerSubscriptionId: subscriptionId, providerCustomerId: customerId,
        plan: 'builder', billingInterval: 'month', status: 'canceled',
        stoppedAt: new Date('2026-01-01T00:00:00.000Z'), providerUpdatedAt: new Date(),
        ...values,
      });
    }

    it('rejoins using exact provider transaction, subscription and customer ids without custom data', async () => {
      await oldCheckout();
      fixtureFetch.mockResolvedValueOnce(completed()).mockResolvedValueOnce(completed())
        .mockResolvedValueOnce(json(price(PRO_PRICE, '49000', 'year')))
        .mockResolvedValueOnce(transaction(person.accountId, { id: OTHER_TRANSACTION_ID, plan: 'pro' }));
      await person.agent.get('/api/plan').expect(200, { plan: 'free', checkoutAvailable: true });
      await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(200, { transactionId: OTHER_TRANSACTION_ID });
      expect(fixtureFetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'GET', 'POST']);
    });

    it('does not rejoin if the provider transaction, customer, subscription or payment state differs', async () => {
      await oldCheckout();
      for (const changed of [
        { id: OTHER_TRANSACTION_ID },
        { customer_id: 'ctm_' + 'd'.repeat(26) },
        { subscription_id: 'sub_' + 'z'.repeat(26) },
        { subscription_id: null },
        { status: 'paid', custom_data: { account_id: person.accountId } },
        { status: 'past_due', custom_data: { account_id: person.accountId } },
      ]) {
        fixtureFetch.mockResolvedValueOnce(completed(changed)).mockResolvedValueOnce(completed(changed));
        const status = await person.agent.get('/api/plan').expect(200);
        expect(status.body.checkoutAvailable).toBe(false);
        const reply = await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO);
        expect([409, 503]).toContain(reply.status);
      }
      expect(fixtureFetch.mock.calls.map(([, init]) => init?.method)).toEqual(Array(12).fill('GET'));
    });

    it.each(['live', 'foreign', 'future', 'missing'] as const)('refuses a %s subscription relationship', async (kind) => {
      const changed: Partial<typeof subscriptions.$inferInsert> = {};
      if (kind === 'live') changed.providerEnv = 'live';
      if (kind === 'foreign') changed.accountId = (await api.person()).accountId;
      if (kind === 'future') changed.stoppedAt = new Date(Date.now() + 86_400_000);
      if (kind === 'missing') changed.stoppedAt = null;
      await oldCheckout(changed);
      fixtureFetch.mockResolvedValueOnce(completed()).mockResolvedValueOnce(completed());
      await person.agent.get('/api/plan').expect(200, {
        plan: 'free', checkoutAvailable: false, checkout: { ...MONTHLY_BUILDER, state: 'processing' },
      });
      await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(409);
      expect(fixtureFetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET']);
    });

    it('does not surface the ended checkout as available after another tab reserves a new one', async () => {
      await oldCheckout();
      let readStarted!: () => void;
      let allowRead!: () => void;
      let priceStarted!: () => void;
      let allowPrice!: () => void;
      const readBegan = new Promise<void>((resolve) => { readStarted = resolve; });
      const read = new Promise<void>((resolve) => { allowRead = resolve; });
      const priceBegan = new Promise<void>((resolve) => { priceStarted = resolve; });
      const catalog = new Promise<void>((resolve) => { allowPrice = resolve; });
      fixtureFetch.mockImplementationOnce(async () => {
        readStarted();
        await read;
        return completed();
      }).mockResolvedValueOnce(completed()).mockImplementationOnce(async () => {
        priceStarted();
        await catalog;
        return json(price(PRO_PRICE, '49000', 'year'));
      }).mockResolvedValueOnce(transaction(person.accountId, { id: OTHER_TRANSACTION_ID, plan: 'pro' }));

      const refresh = person.agent.get('/api/plan').then((reply) => reply);
      let start: Promise<{ status: number }> | undefined;
      try {
        await readBegan;
        start = person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).then((reply) => reply);
        await priceBegan;
        const [replacement] = await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, person.accountId));
        expect(replacement?.reference).toMatch(CHECKOUT_REFERENCE);
        allowRead();
        expect((await refresh).body).toEqual({
          plan: 'free', checkoutAvailable: false,
          checkout: { ...YEARLY_PRO, state: 'uncertain', reference: replacement!.reference },
        });
        const concurrent = await person.agent.post(BILLING_TEST_PATH).send(YEARLY_PRO).expect(503);
        expect(concurrent.headers['x-builtiz-reference']).toBe(replacement!.reference);
      } finally {
        allowRead();
        allowPrice();
      }
      expect((await start)?.status).toBe(200);
      expect(fixtureFetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'GET', 'POST']);
    });
  });

  it('refuses an existing subscription even when the sandbox plan currently reads Free', async () => {
    await handle.db.insert(subscriptions).values({
      accountId: person.accountId,
      provider: 'paddle',
      providerEnv: 'sandbox',
      providerSubscriptionId: randomUUID(),
      providerCustomerId: 'customer-fixture',
      plan: 'builder',
      billingInterval: 'month',
      status: 'paused',
      stoppedAt: new Date(),
      providerUpdatedAt: new Date(),
    });
    await person.agent.get('/api/plan').expect(200, {
      plan: 'free', checkoutAvailable: false,
      subscription: { status: 'paused', billingInterval: 'month', periodEndsAt: null, cancelAt: null },
    });
    await person.agent.post(BILLING_TEST_PATH).send(MONTHLY_BUILDER).expect(409);
    expect(fixtureFetch).not.toHaveBeenCalled();
  });
});
