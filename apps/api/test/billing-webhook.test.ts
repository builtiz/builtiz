import { createAnalytics, fakeTransport, useAnalytics, type Analytics, type FakeTransport } from '@builtiz/analytics';
import { PLANS } from '@builtiz/contracts';
import { accounts, assistantActions, authUsers, billingEvents, checkoutTransactions, deletedAccounts, drafts, draftTexts, inTransaction, memberships, posts, publishAttempts, sandboxCheckouts, socialAccounts, subscriptions, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillPlanMonths, reconcilePlans, planSettleSweep, settlePlanPosts, stuckBillingEvents, sweepBillingEvents, workBillingEvent, type BillingAlarmCode, type BillingDeps, type BillingSweepMemory, type PlanCheckMemory } from '../src/billing/billing-job.js';
import { loadBillingProvider, paddleProvider, readPaddle, readPaddleEnvelope, readSubscription } from '../src/billing/paddle.js';
import { accountsWithPlanHoldAhead, billingFor, graceEndedWithPostsWaiting, lockPlan, planHold, readBilling } from '../src/billing/plans.js';
import { ProviderError, type BillingProvider } from '../src/billing/provider.js';
import { closeErrorReports, startErrorReports } from '../src/error-reports.js';
import { deleteAccount, deleteAgain, planNotEnded } from '../src/delete-account.js';
import { claimPost } from '../src/publisher.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, queuedJobs, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';
import { signPaddle } from '../src/billing/paddle-signature.js';
import { startSentryStandIn } from './sentry-stand-in.js';
import { paddleId, standInAdjustment, standInSubscription, standInTransaction, startPaddleStandIn, webhook, type PaddleStandIn } from './paddle-stand-in.js';

/**
 * The payment provider's webhook and its job (billing pull request 2; stress cases 1 to 10 and 22). Against real
 * Postgres and a Paddle stand-in. The route is reached through the real app, as Paddle reaches it.
 */

const PRICES = { builderMonth: paddleId('pri'), builderYear: paddleId('pri'), proMonth: paddleId('pri'), proYear: paddleId('pri') };
const FOUNDING = paddleId('dsc');

function paddleEnv(stand: PaddleStandIn): Record<string, string> {
  return {
    PADDLE_API_KEY: stand.apiKey,
    PADDLE_WEBHOOK_SECRETS: stand.secret,
    PADDLE_PRICE_BUILDER_MONTH: PRICES.builderMonth,
    PADDLE_PRICE_BUILDER_YEAR: PRICES.builderYear,
    PADDLE_PRICE_PRO_MONTH: PRICES.proMonth,
    PADDLE_PRICE_PRO_YEAR: PRICES.proYear,
    PADDLE_FOUNDING_DISCOUNT_MONTH: FOUNDING,
    PADDLE_DEV_URL: stand.url,
  };
}

describe("Paddle's settings at start-up", () => {
  it("refuses a key of the other world, a missing price, and a stand-in that is not on this machine or in production", async () => {
    const stand = await startPaddleStandIn();
    const env = paddleEnv(stand);
    expect(() => readPaddle(env, 'live')).toThrow('PADDLE_API_KEY is a sandbox key, and BILLING is live.');
    const liveKey = stand.apiKey.replace('pdl_sdbx_', 'pdl_live_');
    expect(() => readPaddle({ ...env, PADDLE_API_KEY: liveKey }, 'sandbox')).toThrow('PADDLE_API_KEY is a live key, and BILLING is sandbox.');
    expect(() => readPaddle({ ...env, PADDLE_API_KEY: '' }, 'sandbox')).toThrow('PADDLE_API_KEY is missing');
    expect(() => readPaddle({ ...env, PADDLE_PRICE_PRO_YEAR: '' }, 'sandbox')).toThrow('PADDLE_PRICE_PRO_YEAR is missing');
    expect(() => readPaddle({ ...env, PADDLE_PRICE_PRO_YEAR: PRICES.proMonth }, 'sandbox')).toThrow('names the same price');
    expect(() => readPaddle({ ...env, PADDLE_WEBHOOK_SECRETS: '' }, 'sandbox')).toThrow('PADDLE_WEBHOOK_SECRETS');
    expect(() => readPaddle({ ...env, PADDLE_DEV_URL: 'https://example.com' }, 'sandbox')).toThrow('must be an address on this machine');
    expect(() => readPaddle({ ...env, NODE_ENV: 'production' }, 'sandbox')).toThrow('PADDLE_DEV_URL is for tests');
    // Without the stand-in, each world calls its own address.
    const { PADDLE_DEV_URL: _, ...real } = env;
    expect(readPaddle(real, 'sandbox').apiUrl).toBe('https://sandbox-api.paddle.com');
    expect(readPaddle({ ...real, PADDLE_API_KEY: liveKey }, 'live').apiUrl).toBe('https://api.paddle.com');
    // Billing off: Paddle is never read.
    expect(loadBillingProvider({}, undefined)).toBeUndefined();
    await stand.close();
  });
});

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: PaddleStandIn;
let networks: Networks;
let provider: BillingProvider;
let deps: BillingDeps;
/** What the job reported for a person to look at, in order. */
const alarms: BillingAlarmCode[] = [];

describe('the webhook and its job', () => {
  beforeAll(async () => {
    handle = await freshDb();
    await forgetEveryone(handle);
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    stand = await startPaddleStandIn();
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BILLING: 'sandbox', X_POST_CAPS: 'on' });
    provider = paddleProvider(readPaddle(paddleEnv(stand), 'sandbox'));
    deps = { db: handle.db, queue, billing: networks.billing!, provider, allowFixtureSandboxAccount: true, alarm: (code) => alarms.push(code) };
    api = await testApp(handle, queue, { networks, billingWebhook: { db: handle.db, queue, provider, secrets: [stand.secret], alarm: (code) => alarms.push(code) }, proxySecrets: ['a-proxy-secret-for-tests-only-0123456789'] });
  });
  beforeEach(async () => {
    stand.subscriptions.clear();
    stand.transactions.clear();
    stand.adjustments.length = 0;
    stand.adjustmentQueries.length = 0;
    stand.ignoresFilters = false;
    alarms.length = 0;
    stand.calls.length = 0;
    stand.next.length = 0;
    // TRUNCATE needs exclusive table locks that can deadlock with concurrent reads.
    // Clear assistant actions explicitly because deleting posts only nulls their post IDs.
    await handle.db.transaction(async (tx) => {
      for (const table of [assistantActions, billingEvents, checkoutTransactions, sandboxCheckouts, subscriptions, posts, socialAccounts]) {
        await tx.execute(sql`delete from ${table}`);
      }
    });
    await handle.db.execute(sql`delete from pgboss.job where name = 'billing-event'`);
  });
  afterAll(async () => {
    await api.close();
    await stand.close();
    await queue.stop();
    await handle.pool.end();
  });

  /** The listed accounts of the sandbox. */
  function listed(...people: TestPerson[]) {
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: people.map((one) => one.accountId).join(',') });
    deps.billing = networks.billing!;
  }

  /** Paddle's call: no cookie, no proxy secret, no origin; only the signature. */
  function deliver(body: string, signature?: string) {
    const call = request(api.app.getHttpServer()).post('/api/billing/webhook/paddle').set('content-type', 'application/json');
    if (signature !== undefined) call.set('paddle-signature', signature);
    return call.send(body);
  }

  async function received(eventType: string, data: object, options: { eventId?: string } = {}) {
    const { body, signature } = webhook(stand.secret, eventType, data, options);
    const answer = await deliver(body, signature);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const eventId = JSON.parse(body).event_id as string;
    const [row] = await handle.db.select().from(billingEvents).where(eq(billingEvents.eventId, eventId));
    return row!;
  }

  const planOf = (person: TestPerson) => deps.billing.planOf(handle.db, person.accountId);
  const jobs = async () => (await handle.db.execute(sql`select count(*)::int as n from pgboss.job where name = 'billing-event'`)).rows[0] as { n: number };

  // ---- The route ------------------------------------------------------------------------------------------------

  it('takes a signed event straight from Paddle (no proxy secret, no cookie), records it once, and queues its job', async () => {
    const sub = standInSubscription(PRICES.builderMonth, null);
    const event = await received('subscription.created', sub);
    expect(event).toMatchObject({ provider: 'paddle', providerEnv: 'sandbox', eventType: 'subscription.created', outcome: 'received', providerSubscriptionId: sub.id, detail: { kind: 'subscription' } });
    expect((await jobs()).n).toBe(1);
    // The same event again, before its job ran: recorded once, queued again (a job lost before it ran is not lost).
    const again = webhook(stand.secret, 'subscription.created', sub, { eventId: event.eventId });
    expect((await deliver(again.body, again.signature)).status).toBe(200);
    expect(await handle.db.select().from(billingEvents)).toHaveLength(1);
    expect((await jobs()).n).toBe(2);
    // Once worked, a repeat queues nothing.
    await workBillingEvent(deps, event.id);
    await handle.db.execute(sql`delete from pgboss.job where name = 'billing-event'`);
    expect((await deliver(again.body, again.signature)).status).toBe(200);
    expect((await jobs()).n).toBe(0);
  });

  it('refuses a call with no signature before reading its body: a body over the limit is still answered 400, never 413', async () => {
    const answer = await deliver('x'.repeat(150_000));
    expect(answer.status).toBe(400);
    expect(answer.body).toEqual({ message: 'The signature does not match.' });
    expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
  });

  it('refuses, and records nothing for, a wrong secret, a changed body, an old timestamp, no signature, and two signature headers', async () => {
    const sub = standInSubscription(PRICES.builderMonth, null);
    const good = webhook(stand.secret, 'subscription.created', sub);
    const wrong = webhook('pdl_ntfset_not_the_secret', 'subscription.created', sub);
    const old = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: Math.floor(Date.now() / 1000) - 3600 });
    for (const [body, signature] of [
      [wrong.body, wrong.signature],
      [good.body.replace(sub.id, paddleId('sub')), good.signature],
      [old.body, old.signature],
      [good.body, undefined],
    ] as const) {
      const answer = await deliver(body, signature);
      expect(answer.status).toBe(400);
      expect(answer.body).toEqual({ message: expect.any(String) });
    }
    const twice = await request(api.app.getHttpServer()).post('/api/billing/webhook/paddle').set('content-type', 'application/json').set('paddle-signature', [good.signature, good.signature] as unknown as string).send(good.body);
    expect(twice.status).toBe(400);
    expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
    // A good one still goes through, and a GET is not a delivery.
    expect((await deliver(good.body, good.signature)).status).toBe(200);
    expect((await request(api.app.getHttpServer()).get('/api/billing/webhook/paddle')).status).toBe(405);
  });

  it('answers 404 with billing off, and 503 (so Paddle sends it again) when the event cannot be recorded', async () => {
    const off = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }) });
    const { body, signature } = webhook(stand.secret, 'subscription.created', standInSubscription(PRICES.builderMonth, null));
    expect((await request(off.app.getHttpServer()).post('/api/billing/webhook/paddle').set('paddle-signature', signature).send(body)).status).toBe(404);
    await off.close();
    const failing = await testApp(handle, queue, {
      networks,
      billingWebhook: { db: handle.db, queue: { scheduleBillingEvent: async () => Promise.reject(new Error('queue down')) }, provider, secrets: [stand.secret] },
    });
    expect((await request(failing.app.getHttpServer()).post('/api/billing/webhook/paddle').set('paddle-signature', signature).send(body)).status).toBe(503);
    expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
    await failing.close();
  });

  it('says in the log how long before it came a refused delivery was signed: a time only', async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const sub = standInSubscription(PRICES.builderMonth, null);
      const now = Math.floor(Date.now() / 1000);
      const wrong = webhook('pdl_ntfset_not_the_secret', 'subscription.created', sub, { tsSeconds: now - 45 });
      expect((await deliver(wrong.body, wrong.signature)).status).toBe(400);
      expect(lines.at(-1)).toMatch(/^\[billing\] webhook refused: signature mismatch \(signed 4[5-9] s before it came\)$/);
      const old = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: now - 3600 });
      expect((await deliver(old.body, old.signature)).status).toBe(400);
      expect(lines.at(-1)).toMatch(/^\[billing\] webhook refused: signature old \(signed 360\d s before it came\)$/);
      // Rightly signed, 90 seconds before it came: past the 60-second window, refused and nothing recorded. Paddle
      // sends a refused delivery again, signed anew, so one that was slow on its way costs a retry.
      const late = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: now - 90 });
      expect((await deliver(late.body, late.signature)).status).toBe(400);
      expect(lines.at(-1)).toMatch(/^\[billing\] webhook refused: signature old \(signed (9\d|1[01]\d) s before it came\)$/);
      expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
      expect((await deliver(old.body, undefined)).status).toBe(400);
      expect(lines.at(-1)).toBe('[billing] webhook refused: signature missing');
    } finally {
      log.mockRestore();
    }
  });

  it("reports a clock that differs (BILLING_WEBHOOK_CLOCK): two deliveries Paddle signed, refused only for their age within an hour, once an hour; never one a stranger could make", async () => {
    // The API's clock is given, so the hour is this test's to move.
    let clock = Date.parse('2026-12-13T22:07:19Z');
    const said: BillingAlarmCode[] = [];
    const answers: unknown[] = [];
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const clocked = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), billingWebhook: { db: handle.db, queue, provider, secrets: [stand.secret], now: () => clock, alarm: (code) => (said.push(code), answers.shift()) } });
    try {
      const sub = standInSubscription(PRICES.builderMonth, null);
      const send = (secret: string, secondsAgo: number) => {
        const { body, signature } = webhook(secret, 'subscription.created', sub, { tsSeconds: Math.floor(clock / 1000) - secondsAgo });
        return request(clocked.app.getHttpServer()).post('/api/billing/webhook/paddle').set('content-type', 'application/json').set('paddle-signature', signature).send(body);
      };
      // Not Paddle's: a stranger can write any time into the header, so an old time under a wrong signature is a
      // mismatch, however many come, each signed at a second of its own (were it counted, these would be enough).
      for (let n = 0; n < 3; n += 1) {
        expect((await send('pdl_ntfset_not_the_secret', 90)).status).toBe(400);
        clock += 1_000;
      }
      expect(said).toEqual([]);
      // Paddle's own, 90 seconds old: one alone may have been slow on its way.
      expect((await send(stand.secret, 90)).status).toBe(400);
      expect(said).toEqual([]);
      // Its retry, 43 seconds on, signed anew and as far off: the clocks differ.
      clock += 43_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      expect(said).toEqual(['BILLING_WEBHOOK_CLOCK']);
      expect(lines.at(-1)).toBe("[billing] the API's clock and Paddle's differ: 2 deliveries Paddle signed were refused for their age in the last hour, the latest signed 90 s before it came");
      // Once an hour, whatever comes.
      clock += 43_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      clock += 58 * 60_000;
      expect((await send(stand.secret, -75)).status).toBe(400);
      expect(said).toEqual(['BILLING_WEBHOOK_CLOCK']);
      // An hour after it was said, and still two within the hour (a clock running ahead counts the same): said again.
      clock += 2 * 60_000;
      expect((await send(stand.secret, -75)).status).toBe(400);
      expect(said).toEqual(['BILLING_WEBHOOK_CLOCK', 'BILLING_WEBHOOK_CLOCK']);
      expect(lines.at(-1)).toContain('the latest signed -75 s before it came');
      // Two more than an hour apart are two slow deliveries, not a clock.
      clock += 3 * 3_600_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      clock += 61 * 60_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      expect(said).toHaveLength(2);
      // An alarm the reports dropped (their limit) is said again by the next refusal.
      answers.push('dropped');
      clock += 60_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      clock += 60_000;
      expect((await send(stand.secret, 90)).status).toBe(400);
      expect(said).toHaveLength(4);
      expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
    } finally {
      error.mockRestore();
      log.mockRestore();
      await clocked.close();
    }
  });

  it('counts deliveries by their signing time: one captured delivery sent again and again is one, never a clock that differs; at most 100 are kept', async () => {
    let clock = Date.parse('2026-12-13T22:07:19Z');
    const said: BillingAlarmCode[] = [];
    let dropping = false;
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)));
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    // Each alarm dropped while `dropping` (the reports' limit), so each refusal past the first says its count.
    const clocked = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), billingWebhook: { db: handle.db, queue, provider, secrets: [stand.secret], now: () => clock, alarm: (code) => (said.push(code), dropping ? 'dropped' : undefined) } });
    try {
      const sub = standInSubscription(PRICES.builderMonth, null);
      const post = (body: string, signature: string) => request(clocked.app.getHttpServer()).post('/api/billing/webhook/paddle').set('content-type', 'application/json').set('paddle-signature', signature).send(body);
      // A genuine delivery, captured, signed 90 seconds before it came, sent again three times over ten minutes:
      // the same signing time each time, so one delivery, and nothing is said.
      const captured = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: Math.floor(clock / 1000) - 90 });
      for (let n = 0; n < 4; n += 1) {
        expect((await post(captured.body, captured.signature)).status).toBe(400);
        clock += 200_000;
      }
      expect(said).toEqual([]);
      // A second delivery Paddle signed at another time: two, so the clocks differ.
      dropping = true;
      const other = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: Math.floor(clock / 1000) - 90 });
      expect((await post(other.body, other.signature)).status).toBe(400);
      expect(said).toEqual(['BILLING_WEBHOOK_CLOCK']);
      expect(lines.at(-1)).toContain(': 2 deliveries Paddle signed were refused for their age in the last hour');
      // At most 100 kept in memory: 120 more, each signed a second apart within the hour, say 100.
      for (let n = 0; n < 120; n += 1) {
        clock += 1_000;
        const next = webhook(stand.secret, 'subscription.created', sub, { tsSeconds: Math.floor(clock / 1000) - 90 });
        expect((await post(next.body, next.signature)).status).toBe(400);
      }
      expect(lines.at(-1)).toContain(': 100 deliveries Paddle signed were refused for their age in the last hour');
      expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
    } finally {
      error.mockRestore();
      log.mockRestore();
      await clocked.close();
    }
  });

  it("says in the log why a signed body was refused, never what it held", async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const sub = standInSubscription(PRICES.builderMonth, null);
      const signed = (body: string) => deliver(body, signPaddle(body, stand.secret, Math.floor(Date.now() / 1000)));
      const good = JSON.parse(webhook(stand.secret, 'subscription.created', { ...sub, marker: 'MARKER-maya@example.com' }).body) as Record<string, unknown>;
      for (const [body, why] of [
        ['{not json MARKER-maya@example.com', 'not JSON'],
        [JSON.stringify({ ...good, event_id: 'evt_short' }), 'bad id'],
        [JSON.stringify({ ...good, event_type: '' }), 'no type'],
        [JSON.stringify({ ...good, occurred_at: 'yesterday' }), 'no date'],
      ] as const) {
        const answer = await signed(body);
        expect(answer.status, why).toBe(400);
        expect(lines.at(-1)).toBe(`[billing] webhook refused: event could not be read (${why})`);
      }
      expect(lines.join('\n')).not.toContain('MARKER');
      expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
      // Paddle signed each and Builtiz could not read it: if a shape changed, every event ends here, so each is reported.
      expect(alarms).toEqual(Array(4).fill('BILLING_EVENT_UNREADABLE'));
    } finally {
      log.mockRestore();
    }
  });

  it("reports a subscription event whose subscription id is not in Paddle's shape: it is recorded and ignored, and a person hears of it; a bad signature is never reported", async () => {
    const sub = standInSubscription(PRICES.builderMonth, null);
    const odd = webhook(stand.secret, 'subscription.updated', { ...sub, id: 'subscription-7' });
    expect((await deliver(odd.body, odd.signature)).status).toBe(200);
    const [row] = await handle.db.select().from(billingEvents);
    expect(row).toMatchObject({ eventType: 'subscription.updated', providerSubscriptionId: null, detail: { kind: 'ignored' } });
    expect(alarms).toEqual(['BILLING_EVENT_UNREADABLE']);
    // An event of a kind Builtiz does not use is no surprise, and anyone can send a body with no good signature.
    const other = webhook(stand.secret, 'transaction.completed', { id: paddleId('txn') });
    expect((await deliver(other.body, other.signature)).status).toBe(200);
    expect((await deliver(odd.body, 'ts=1;h1=00')).status).toBe(400);
    // Paddle's simulator sends whatever was typed into it: quiet, as its job is.
    const typed = webhook(stand.secret, 'subscription.updated', { ...sub, id: 'subscription-7' }, { eventId: `ntfsimevt_${paddleId('x').slice(2)}` });
    expect((await deliver(typed.body, typed.signature)).status).toBe(200);
    expect(alarms).toEqual(['BILLING_EVENT_UNREADABLE']);
  });

  it('logs a body that cannot be read by its kind alone, and a simulation sent to a live copy as a bad id', async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      // Over the 100 KB limit: 413, logged by its kind, with none of the body.
      const big = JSON.stringify({ event_id: paddleId('evt'), filler: `MARKER-${'x'.repeat(110_000)}` });
      expect((await deliver(big, signPaddle(big, stand.secret, Math.floor(Date.now() / 1000)))).status).toBe(413);
      expect(lines.at(-1)).toBe('[billing] webhook refused: body unreadable (entity.too.large)');
      expect(lines.join('\n')).not.toContain('MARKER');
      // A live copy: Paddle's simulator's id is refused, 400 and said why, and nothing is recorded.
      const live = await startPaddleStandIn('live');
      const liveProvider = paddleProvider(readPaddle(paddleEnv(live), 'live'));
      const liveApp = await testApp(handle, queue, { networks, billingWebhook: { db: handle.db, queue, provider: liveProvider, secrets: [live.secret] } });
      const simulated = webhook(live.secret, 'subscription.created', standInSubscription(PRICES.builderMonth, null), { eventId: `ntfsimevt_${paddleId('x').slice(2)}` });
      const answer = await request(liveApp.app.getHttpServer()).post('/api/billing/webhook/paddle').set('content-type', 'application/json').set('paddle-signature', simulated.signature).send(simulated.body);
      expect(answer.status).toBe(400);
      expect(lines.at(-1)).toBe('[billing] webhook refused: event could not be read (bad id)');
      expect(await handle.db.select().from(billingEvents)).toHaveLength(0);
      await liveApp.close();
      await live.close();
    } finally {
      log.mockRestore();
    }
  });

  it("takes Paddle's simulated events on the sandbox only, marked so their job changes nothing", async () => {
    const simulatedId = `ntfsimevt_${paddleId('x').slice(2)}`;
    const sub = standInSubscription(PRICES.builderMonth, null);
    const event = await received('subscription.created', sub, { eventId: simulatedId });
    expect(event).toMatchObject({ eventId: simulatedId, outcome: 'received', detail: { kind: 'subscription', simulated: true } });
    // On live, only Paddle's real events: a simulation's id is refused as a bad id.
    const { body } = webhook(stand.secret, 'subscription.created', sub, { eventId: simulatedId });
    expect(readPaddleEnvelope(Buffer.from(body), 'live')).toEqual({ ok: false, why: 'bad id' });
    expect(readPaddleEnvelope(Buffer.from(body), 'sandbox')).toMatchObject({ ok: true, envelope: { simulated: true } });
    const real = webhook(stand.secret, 'subscription.created', sub);
    expect(readPaddleEnvelope(Buffer.from(real.body), 'live')).toMatchObject({ ok: true, envelope: { simulated: false } });
  });

  // ---- The job --------------------------------------------------------------------------------------------------

  it("applies Paddle's current state, not the event's: a listed account on Builder, past due, then canceled", async () => {
    const maya = await api.person();
    listed(maya);
    expect(await planOf(maya)).toMatchObject({ name: 'free', limits: PLANS.free });
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    // The event's body says paused: the job reads Paddle, which says active.
    const event = await received('subscription.created', { ...sub, status: 'paused' });
    expect(await workBillingEvent(deps, event.id)).toBe('applied');
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0]).toMatchObject({ outcome: 'applied', accountId: maya.accountId });
    // Past due: the plan stays, and the day it started is kept across repeats.
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: new Date(Date.now() + 1000).toISOString() });
    await workBillingEvent(deps, (await received('subscription.past_due', sub)).id);
    const [row] = await handle.db.select().from(subscriptions);
    expect(row).toMatchObject({ status: 'past_due', plan: 'builder' });
    expect(row!.pastDueSince).not.toBeNull();
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: new Date(Date.now() + 2000).toISOString() });
    await workBillingEvent(deps, (await received('subscription.updated', sub)).id);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince!.getTime()).toBe(row!.pastDueSince!.getTime());
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', updated_at: new Date(Date.now() + 3000).toISOString() });
    await workBillingEvent(deps, (await received('subscription.canceled', sub)).id);
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: expect.any(Date) });
  });

  it('a failed payment keeps X for 7 days by the database clock, then X waits; the other networks keep the plan', async () => {
    const maya = await api.person();
    listed(maya);
    await handle.db.insert(subscriptions).values({ accountId: maya.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'pro', billingInterval: 'month', status: 'past_due', pastDueSince: sql`now() - interval '7 days' + interval '1 minute'`, providerUpdatedAt: new Date() });
    expect(await planOf(maya)).toMatchObject({ name: 'pro', limits: PLANS.pro });
    await handle.db.update(subscriptions).set({ pastDueSince: sql`now() - interval '7 days' - interval '1 minute'` });
    expect(await planOf(maya)).toMatchObject({ name: 'pro', limits: { ...PLANS.pro, xPostsPerMonth: 0, xLinkPostsPerMonth: 0 } });
  });

  it('events out of order end on the newest state: an older state read later changes nothing', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.proMonth, maya.accountId, { updated_at: new Date(Date.now() + 5000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.updated', sub)).id);
    // Paddle answers an older state for the second job (a read that raced a change).
    stand.subscriptions.set(sub.id, { ...sub, items: [{ recurring: true, price: { id: PRICES.builderMonth } }], updated_at: new Date(Date.now() - 5000).toISOString() });
    const late = await received('subscription.created', sub);
    expect(await workBillingEvent(deps, late.id)).toBe('older');
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ plan: 'pro' });
    expect(await workBillingEvent(deps, late.id)).toBe('done_before');
  });

  it("an unknown price, no account, an account that is gone, or Paddle not having it: nothing changes, and it is said why", async () => {
    const maya = await api.person();
    listed(maya);
    const unknown = standInSubscription(paddleId('pri'), maya.accountId);
    stand.subscriptions.set(unknown.id, unknown);
    expect(await workBillingEvent(deps, (await received('subscription.created', unknown)).id)).toBe('refused');
    const nobody = standInSubscription(PRICES.builderMonth, null);
    stand.subscriptions.set(nobody.id, nobody);
    expect(await workBillingEvent(deps, (await received('subscription.created', nobody)).id)).toBe('unmatched');
    const gone = standInSubscription(PRICES.builderMonth, '00000000-0000-4000-8000-00000000dead');
    stand.subscriptions.set(gone.id, gone);
    expect(await workBillingEvent(deps, (await received('subscription.created', gone)).id)).toBe('unmatched');
    // A simulated event names a subscription Paddle does not have.
    expect(await workBillingEvent(deps, (await received('subscription.created', standInSubscription(PRICES.builderMonth, maya.accountId))).id)).toBe('refused');
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
    expect(await planOf(maya)).toMatchObject({ name: 'free', limits: PLANS.free });
  });

  it("a simulated event never changes a subscription: a sample Paddle lacks is set aside, and a real one named in it is left alone", async () => {
    const simulated = () => ({ eventId: `ntfsimevt_${paddleId('x').slice(2)}` });
    const maya = await api.person();
    listed(maya);
    // Paddle's sample subscription, which it does not have: read, then set aside, as the simulator's test expects.
    const sample = standInSubscription(PRICES.builderMonth, maya.accountId);
    expect(await workBillingEvent(deps, (await received('subscription.created', sample, simulated())).id)).toBe('refused');
    expect(stand.calls.some((call) => call.includes(sample.id))).toBe(true);
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
    // Maya's real plan, then a simulation that names it (the simulator's payload can be edited).
    const real = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(real.id, real);
    await workBillingEvent(deps, (await received('subscription.created', real)).id);
    expect(await planOf(maya)).toMatchObject({ name: 'pro' });
    const [before] = await handle.db.select().from(subscriptions);
    // Paddle would now answer canceled, yet the simulation writes nothing: only a real event brings that in.
    stand.subscriptions.set(real.id, { ...real, status: 'canceled', updated_at: new Date(Date.now() + 5000).toISOString() });
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)));
    expect(await workBillingEvent(deps, (await received('subscription.canceled', real, simulated())).id)).toBe('refused');
    log.mockRestore();
    expect(lines).toContain('[billing] event simulated: not applied');
    // A simulated approved chargeback on it: nothing is canceled at Paddle and the plan stays.
    stand.subscriptions.set(real.id, real);
    stand.calls.length = 0;
    const chargeback = { id: paddleId('adj'), action: 'chargeback', status: 'approved', type: null, transaction_id: null, subscription_id: real.id, customer_id: real.customer_id };
    expect(await workBillingEvent(deps, (await received('adjustment.created', chargeback, simulated())).id)).toBe('refused');
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    expect(await handle.db.select().from(subscriptions)).toEqual([before]);
    expect(await planOf(maya)).toMatchObject({ name: 'pro' });
    // A simulated event naming no subscription is ignored.
    expect(await workBillingEvent(deps, (await received('transaction.completed', { id: paddleId('txn') }, simulated())).id)).toBe('ignored');
  });

  it('subscription diagnostics and simulations log fixed reasons without provider details', async () => {
    const owner = await api.person();
    const other = await api.person();
    listed(owner, other);
    const matched = standInSubscription(PRICES.builderMonth, owner.accountId);
    const unmatched = standInSubscription(PRICES.builderMonth, null);
    const unknown = standInSubscription(paddleId('pri'), owner.accountId);
    for (const sub of [matched, unmatched, unknown]) stand.subscriptions.set(sub.id, sub);

    const lines: string[] = [];
    const recordLine = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); };
    using log = vi.spyOn(console, 'log').mockImplementation(recordLine);
    using warn = vi.spyOn(console, 'warn').mockImplementation(recordLine);
    using error = vi.spyOn(console, 'error').mockImplementation(recordLine);
    using info = vi.spyOn(console, 'info').mockImplementation(recordLine);
    expect(await workBillingEvent(deps, (await received('subscription.created', unknown)).id)).toBe('refused');
    expect(await workBillingEvent(deps, (await received('subscription.created', unmatched)).id)).toBe('unmatched');
    expect(await workBillingEvent(deps, (await received('subscription.created', matched)).id)).toBe('applied');

    const changed = {
      ...matched,
      custom_data: { account_id: other.accountId },
      items: unknown.items,
      updated_at: new Date(Date.now() + 5000).toISOString(),
    };
    stand.subscriptions.set(matched.id, changed);
    expect(await workBillingEvent(deps, (await received('subscription.updated', changed)).id)).toBe('applied');
    const privateEventType = 'subscription.private-simulator-event';
    const simulation = await received(privateEventType, changed, { eventId: `ntfsimevt_${paddleId('x').slice(2)}` });
    expect(simulation.eventType).toBe(privateEventType);
    expect(await workBillingEvent(deps, simulation.id)).toBe('refused');
    expect(lines).toEqual(expect.arrayContaining([
      '[billing] a subscription has a price Builtiz does not sell: nothing changed',
      '[billing] a subscription matches no account: nothing changed',
      '[billing] a subscription names another account now: kept on its own',
      '[billing] a subscription has a price Builtiz does not sell now: its plan is kept, its status follows',
      '[billing] event simulated: not applied',
    ]));
    const output = lines.join('\n');
    for (const sub of [matched, unmatched, unknown]) {
      expect(output).not.toContain(sub.id);
      expect(output).not.toContain(sub.customer_id);
    }
    expect(output).not.toContain(unknown.items[0]!.price.id);
    expect(output).not.toContain(owner.accountId);
    expect(output).not.toContain(other.accountId);
    expect(output).not.toContain(privateEventType);
    expect(await handle.db.select().from(subscriptions)).toEqual([
      expect.objectContaining({ providerSubscriptionId: matched.id, accountId: owner.accountId, plan: 'builder' }),
    ]);
    expect(alarms).toEqual(['BILLING_SET_ASIDE', 'BILLING_UNMATCHED', 'BILLING_UNSOLD_PRICE']);
  });

  it('Paddle busy or down: the job throws, the event stays received, and the next try applies it', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const event = await received('subscription.created', sub);
    stand.next.push(429);
    await expect(workBillingEvent(deps, event.id)).rejects.toThrow();
    stand.next.push(503);
    await expect(workBillingEvent(deps, event.id)).rejects.toThrow();
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0]!.outcome).toBe('received');
    expect(await workBillingEvent(deps, event.id)).toBe('applied');
  });

  it('a second subscription for one account is canceled at Paddle at once; the first stays', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    const second = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    stand.subscriptions.set(second.id, second);
    await workBillingEvent(deps, (await received('subscription.created', first)).id);
    expect(await workBillingEvent(deps, (await received('subscription.created', second)).id)).toBe('refused');
    expect(stand.subscriptions.get(second.id)!.status).toBe('canceled');
    expect(stand.subscriptions.get(first.id)!.status).toBe('active');
    expect(stand.calls).toContain(`POST /subscriptions/${second.id}/cancel`);
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
  });

  it('waits to cancel an early adjustment until the subscription has an account binding', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const adjustment = await received('adjustment.created', standInAdjustment(sub.id, 'chargeback', { status: 'approved' }));
    await expect(workBillingEvent(deps, adjustment.id)).rejects.toMatchObject({ kind: 'retry' });
    expect(stand.calls).not.toContain(`POST /subscriptions/${sub.id}/cancel`);

    expect(await workBillingEvent(deps, (await received('subscription.created', sub)).id)).toBe('applied');
    expect(await workBillingEvent(deps, adjustment.id)).toBe('applied');
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
  });

  it('refuses an approved adjustment when the provider customer differs from the bound customer', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    expect(await workBillingEvent(deps, (await received('subscription.created', sub)).id)).toBe('applied');

    const differentCustomer = { ...sub, customer_id: paddleId('ctm'), updated_at: new Date(Date.now() + 1000).toISOString() };
    stand.subscriptions.set(sub.id, differentCustomer);
    expect(await workBillingEvent(deps, (await received('subscription.updated', differentCustomer)).id)).toBe('refused');
    const adjustment = await received('adjustment.created', standInAdjustment(sub.id, 'chargeback', { status: 'approved' }));
    expect(await workBillingEvent(deps, adjustment.id)).toBe('refused');
    expect(stand.calls).not.toContain(`POST /subscriptions/${sub.id}/cancel`);
  });

  it('refuses a full refund for a subscription whose account was removed from the sandbox allowlist', async () => {
    const maya = await api.person();
    const other = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    expect(await workBillingEvent(deps, (await received('subscription.created', sub)).id)).toBe('applied');
    listed(other);

    const payment = standInTransaction(sub.id, '1500', new Date(sub.current_billing_period!.ends_at), [{ type: 'full', total: '1500' }]);
    stand.transactions.set(payment.id, payment);
    stand.calls.length = 0;
    const adjustment = await received('adjustment.updated', standInAdjustment(sub.id, 'refund', { transaction_id: payment.id }));
    expect(await workBillingEvent(deps, adjustment.id)).toBe('refused');
    expect(stand.calls).toContain(`GET /transactions/${payment.id}`);
    expect(stand.calls).not.toContain(`GET /subscriptions/${sub.id}`);
    expect(stand.calls).not.toContain(`POST /subscriptions/${sub.id}/cancel`);
  });

  it.each([null, 'not a transaction id', undefined])('sets aside an approved refund with an unusable transaction ID (%s)', async (transactionId) => {
    const maya = await api.person();
    listed(maya);
    const renewed = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(renewed.id, renewed);
    expect(await workBillingEvent(deps, (await received('subscription.created', renewed)).id)).toBe('applied');

    const adjustment = await received('adjustment.updated', { ...standInAdjustment(renewed.id, 'refund'), transaction_id: transactionId });
    expect(await workBillingEvent(deps, adjustment.id)).toBe('refused');
    expect(await workBillingEvent(deps, adjustment.id)).toBe('done_before');
    expect(stand.calls).not.toContain(`POST /subscriptions/${renewed.id}/cancel`);
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    expect(alarms).toEqual(['BILLING_SET_ASIDE']);
  });

  it('sets aside an older stored refund that has no transaction evidence', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    expect(await workBillingEvent(deps, (await received('subscription.created', sub)).id)).toBe('applied');

    const adjustment = await recorded('adjustment.updated', sub.id, 'sandbox', {
      kind: 'adjustment', action: 'refund', status: 'approved', type: 'full',
    });
    expect(await workBillingEvent(deps, adjustment.id)).toBe('refused');
    expect(stand.calls).not.toContain(`POST /subscriptions/${sub.id}/cancel`);
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    expect(alarms).toEqual(['BILLING_SET_ASIDE']);
  });

  it('only an approved full refund or an approved chargeback ends the plan; pending, partial, credits, warnings and reversals do not', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderYear, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.created', sub)).id);
    // The year's payment, still running, with a partial refund of 3,000 of its 10,000 approved.
    const txn = standInTransaction(sub.id, '10000', new Date(Date.now() + 300 * 86_400_000), [{ type: 'partial', total: '3000' }]);
    stand.transactions.set(txn.id, txn);
    const adjustment = (action: string, status: string, type: string | null) => ({ id: paddleId('adj'), action, status, type, transaction_id: txn.id, subscription_id: sub.id, customer_id: sub.customer_id });
    for (const [action, status, type] of [
      ['refund', 'pending_approval', 'full'],
      ['refund', 'approved', 'partial'],
      ['refund', 'rejected', 'full'],
      ['credit', 'approved', 'full'],
      ['chargeback_warning', 'approved', null],
      ['chargeback', 'pending_approval', null],
      ['chargeback_reverse', 'approved', null],
    ] as const) {
      expect(await workBillingEvent(deps, (await received('adjustment.created', adjustment(action, status, type))).id), `${action} ${status} ${type}`).toBe('ignored');
    }
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    txn.adjustments.push({ id: paddleId('adj'), action: 'refund', status: 'approved', type: 'full', transaction_id: txn.id, totals: { total: '10000' } });
    expect(await workBillingEvent(deps, (await received('adjustment.updated', adjustment('refund', 'approved', 'full'))).id)).toBe('applied');
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
    // A chargeback on another plan ends it the same way.
    const other = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(other.id, other);
    await workBillingEvent(deps, (await received('subscription.created', other)).id);
    expect(await workBillingEvent(deps, (await received('adjustment.created', { ...adjustment('chargeback', 'approved', null), subscription_id: other.id })).id)).toBe('applied');
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
  });

  it('a sandbox subscription grants no plan in live', async () => {
    const maya = await api.person();
    await handle.db.insert(subscriptions).values({ accountId: maya.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'pro', billingInterval: 'year', status: 'active', providerUpdatedAt: new Date() });
    expect(await billingFor('live').planOf(handle.db, maya.accountId)).toMatchObject({ name: 'free', limits: PLANS.free });
  });

  it('leaves a wrong-environment job retryable until the matching worker finishes it once', async () => {
    const maya = await api.person();
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'past_due' });
    stand.subscriptions.set(sub.id, sub);
    await handle.db.insert(subscriptions).values({
      accountId: maya.accountId, provider: 'paddle', providerEnv: 'live', providerSubscriptionId: sub.id,
      providerCustomerId: sub.customer_id, plan: 'builder', billingInterval: 'month', status: 'active',
      providerUpdatedAt: new Date(new Date(sub.updated_at).getTime() - 1000),
    });
    const event = await recorded('subscription.past_due', sub.id, 'live');
    const stored = async () => (await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0];

    const workInSandbox = workBillingEvent(deps, event.id);
    await expect(workInSandbox).rejects.toBeInstanceOf(ProviderError);
    await expect(workInSandbox).rejects.toMatchObject({ kind: 'retry' });
    expect(await stored()).toMatchObject({ outcome: 'received', doneAt: null, accountId: null });
    expect(stand.calls).toEqual([]);
    expect(alarms).toEqual(['BILLING_EVENT_ENVIRONMENT']);

    const live: BillingDeps = { ...deps, billing: billingFor('live'), provider: { ...deps.provider, env: 'live' } };
    expect(await workBillingEvent(live, event.id)).toBe('applied');
    expect(await stored()).toMatchObject({ outcome: 'applied', doneAt: expect.any(Date), accountId: maya.accountId });
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ status: 'past_due' });
    const finished = await stored();
    expect(await workBillingEvent(live, event.id)).toBe('done_before');
    expect(await stored()).toEqual(finished);
    expect(stand.calls).toEqual([`GET /subscriptions/${sub.id}`]);
    expect(alarms).toEqual(['BILLING_EVENT_ENVIRONMENT']);
  });

  // ---- The account's X posts follow the plan (question 3) -------------------------------------------------------

  it("a plan that ends holds the account's X posts ahead of their time past Free; the plan coming back sends them", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.created', sub)).id);
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    const [sky] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'bluesky', networkAccountId: 'sky-maya', handle: 'maya' }).returning();
    const later = new Date(Date.now() + 3 * 3_600_000);
    const write = async (socialAccountId: string, network: string, text: string) => {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      const [p] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text, publishAt: later, socialAccountId, network, status: 'scheduled' }).returning();
      return p!.id;
    };
    const onX = await write(x!.id, 'x', 'on X later');
    const onSky = await write(sky!.id, 'bluesky', 'on Bluesky later');
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', updated_at: new Date(Date.now() + 1000).toISOString() });
    await workBillingEvent(deps, (await received('subscription.canceled', sub)).id);
    const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
    expect(await read(onX)).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await read(onSky)).toMatchObject({ status: 'scheduled' });
    // A new subscription: the held X post goes back to waiting, at its own time.
    const again = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(again.id, again);
    await workBillingEvent(deps, (await received('subscription.created', again)).id);
    expect(await read(onX)).toMatchObject({ status: 'scheduled', problem: null });
  });

  // No billing period came from the provider. The month starts at the sign-up time, including the minute.
  // The four waiting posts fall at 12:01 to 12:04 on the 2nd. The 148 sent posts fall on the 3rd.
  it.each([
    { minute: 1, held: 2 },
    { minute: 2, held: 1 },
    { minute: 3, held: 0 },
  ])("a smaller plan holds the latest excess X posts when the month starts at minute $minute of the batch", async ({ minute, held }) => {
    const maya = await api.person();
    listed(maya);
    await handle.db.insert(subscriptions).values({ accountId: maya.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'builder', billingInterval: 'month', status: 'active', providerUpdatedAt: new Date() });
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    const now = new Date();
    const createdAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 2, 12, minute));
    await handle.db.update(accounts).set({ createdAt }).where(eq(accounts.id, maya.accountId));
    // Next month, so every post is ahead: 148 went (as if), then 4 waiting.
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2, 12));
    const write = async (minutes: number, status: 'scheduled' | 'posted') => {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      const [p] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `post ${minutes}`, publishAt: new Date(month.getTime() + minutes * 60_000), socialAccountId: x!.id, network: 'x', status }).returning();
      return p!.id;
    };
    for (let i = 0; i < 148; i += 1) await write(1000 + i, 'posted');
    const waiting = [await write(1, 'scheduled'), await write(2, 'scheduled'), await write(3, 'scheduled'), await write(4, 'scheduled')];
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held });
    const states = await handle.db.select({ id: posts.id, status: posts.status }).from(posts).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, 'on_hold')));
    expect(states.map((one) => one.id).sort()).toEqual(waiting.slice(waiting.length - held).sort());
    // Again: nothing more changes.
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
  });

  // ---- One rule after every change: the plan covers the month's earliest posts (13 Dec 2026) ------------------------

  /**
   * A person on Builder (150 X posts a plan month) with 148 gone and three waiting next month: the third is held for
   * the plan. The account's months are counted from a fixed first of a month (a listed account with no subscription
   * counts them from its sign-up), and every post sits on the 2nd and 3rd of next month: no hour or day this runs at
   * puts a month's edge among them.
   */
  async function oneHeld() {
    const maya = await api.person();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${maya.accountId}=builder` });
    deps.billing = networks.billing!;
    const now = new Date();
    await handle.db.update(accounts).set({ createdAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)) }).where(eq(accounts.id, maya.accountId));
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: `x-${maya.accountId}`, handle: 'maya' }).returning();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2, 12));
    const write = async (minutes: number, status: 'scheduled' | 'posted') => {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      const [p] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `post ${minutes}`, publishAt: new Date(month.getTime() + minutes * 60_000), socialAccountId: x!.id, network: 'x', status }).returning();
      return p!;
    };
    for (let i = 0; i < 148; i += 1) await write(1000 + i, 'posted');
    const waiting = [await write(1, 'scheduled'), await write(2, 'scheduled'), await write(3, 'scheduled')];
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
    const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
    /** The three waiting posts' states, in the order of their first times. */
    const states = async () => Promise.all(waiting.map(async (post) => { const row = await read(post.id); return row.status === 'on_hold' ? `held:${row.problem}` : row.status; }));
    expect(await states()).toEqual(['scheduled', 'scheduled', 'held:needs_plan']);
    return { maya, month, waiting, held: waiting[2]!, read, states, x: x! };
  }
  const HELD = 'held:needs_plan';

  it('Move to drafts frees a place in the plan month: the post held for the plan goes back to waiting at once; another account is untouched', async () => {
    const { maya, waiting, states } = await oneHeld();
    // Noor is on the same plan, with a hold her own plan does not cover (her X account's posts fill her month).
    const noor = await oneHeld();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${maya.accountId}=builder,${noor.maya.accountId}=builder` });
    deps.billing = networks.billing!;
    await maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200);
    expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled']);
    expect(await noor.states()).toEqual(['scheduled', 'scheduled', HELD]);
  });

  it("a change's answer names the account's other posts the plan's settle changed (alsoChanged), as they stand now; none when nothing else changed", async () => {
    const { maya, waiting } = await oneHeld();
    // Move to drafts: the held post goes back to waiting, and the answer carries it.
    const moved = await maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200);
    expect(moved.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'scheduled', problem: null })]);
    // Its Undo: the third post waits for the plan again, said with the day its plan month ends; the post itself is not repeated.
    const back = await maya.agent.post(`/api/posts/${waiting[0]!.id}/restore`).expect(200);
    expect(back.body).toMatchObject({ id: waiting[0]!.id, state: 'scheduled' });
    expect(back.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'on_hold', problem: 'needs_plan', planUntil: expect.any(String) })]);
    // A change the settle answers with nothing: no field at all.
    const same = await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ ifSocialAccountId: waiting[0]!.socialAccountId, publishAt: new Date(waiting[0]!.publishAt.getTime() + 10_000).toISOString() }).expect(200);
    expect(same.body).not.toHaveProperty('alsoChanged');
    // The post moved behind the others is the one that waits: it is the answer itself, and the one released is named.
    const behind = await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ ifSocialAccountId: waiting[0]!.socialAccountId, publishAt: new Date(waiting[2]!.publishAt.getTime() + 60_000).toISOString() }).expect(200);
    expect(behind.body).toMatchObject({ id: waiting[0]!.id, state: 'on_hold', problem: 'needs_plan' });
    expect(behind.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'scheduled' })]);
    // The whole post moved to drafts.
    const whole = await maya.agent.post(`/api/drafts/${waiting[1]!.draftId}/cancel`).expect(200);
    expect(whole.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[0]!.id, state: 'scheduled' })]);
    // Billing off: never there.
    networks.billing = undefined;
    const off = await maya.agent.post(`/api/posts/${waiting[1]!.id}/restore`).expect(200);
    expect(off.body).not.toHaveProperty('alsoChanged');
  });

  it('Undo of Move to drafts never refuses for a full month: the post is back, and the plan covers the earliest posts again', async () => {
    const { maya, waiting, states } = await oneHeld();
    await maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200);
    expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled']);
    const back = await maya.agent.post(`/api/posts/${waiting[0]!.id}/restore`).expect(200);
    expect(back.body).toMatchObject({ id: waiting[0]!.id, state: 'scheduled' });
    expect(await states()).toEqual(['scheduled', 'scheduled', HELD]);
    // A month exactly full with no hold (the held post itself moved to drafts): its Undo brings it back held, and the
    // answer says so, with the day its plan month ends.
    await maya.agent.post(`/api/posts/${waiting[2]!.id}/cancel`).expect(200);
    expect(await states()).toEqual(['scheduled', 'scheduled', 'canceled']);
    const last = await maya.agent.post(`/api/posts/${waiting[2]!.id}/restore`).expect(200);
    expect(last.body).toMatchObject({ id: waiting[2]!.id, state: 'on_hold', problem: 'needs_plan', planUntil: expect.any(String) });
    expect(await states()).toEqual(['scheduled', 'scheduled', HELD]);
  });

  it('Change time into another plan month frees a place, and its Undo takes it back; Move to drafts for the whole post and for many do the same', async () => {
    const first = await oneHeld();
    const [from, later] = [first.waiting[0]!.publishAt, new Date(first.month.getTime() + 45 * 86_400_000)];
    await first.maya.agent.patch(`/api/posts/${first.waiting[0]!.id}`).send({ ifSocialAccountId: first.waiting[0]!.socialAccountId, publishAt: later.toISOString() }).expect(200);
    expect(await first.states()).toEqual(['scheduled', 'scheduled', 'scheduled']);
    // The toast's Undo: back to the time it had, only if still at the new one.
    await first.maya.agent.patch(`/api/posts/${first.waiting[0]!.id}`).send({ ifSocialAccountId: first.waiting[0]!.socialAccountId, publishAt: from.toISOString(), ifPublishAt: later.toISOString() }).expect(200);
    expect(await first.states()).toEqual(['scheduled', 'scheduled', HELD]);
    const second = await oneHeld();
    await second.maya.agent.post(`/api/drafts/${second.waiting[1]!.draftId}/cancel`).expect(200);
    expect(await second.states()).toEqual(['scheduled', 'canceled', 'scheduled']);
    const third = await oneHeld();
    await third.maya.agent.post('/api/posts/cancel-many').send({ ids: [third.waiting[0]!.id] }).expect(200);
    expect(await third.states()).toEqual(['canceled', 'scheduled', 'scheduled']);
  });

  it('a post moved behind the others in a full month becomes the one that waits, and says so; its Undo moves it back though it is held, and a post held for the plan can be given a new time', async () => {
    const { maya, month, waiting, states, read } = await oneHeld();
    // A new time inside the same plan month, still before the others, changes nothing.
    await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ ifSocialAccountId: waiting[0]!.socialAccountId, publishAt: new Date(month.getTime() + 30_000).toISOString() }).expect(200);
    expect(await states()).toEqual(['scheduled', 'scheduled', HELD]);
    // Behind the others: it is the last in line now.
    const [from, behind] = [waiting[1]!.publishAt, new Date(month.getTime() + 30 * 60_000)];
    const moved = await maya.agent.patch(`/api/posts/${waiting[1]!.id}`).send({ ifSocialAccountId: waiting[1]!.socialAccountId, publishAt: behind.toISOString() }).expect(200);
    expect(moved.body).toMatchObject({ id: waiting[1]!.id, state: 'on_hold', problem: 'needs_plan', publishAt: behind.toISOString(), planUntil: expect.any(String) });
    expect(await states()).toEqual(['scheduled', HELD, 'scheduled']);
    // Undo, on a post that is held now: moved back, and the rule holds the last again.
    const undone = await maya.agent.patch(`/api/posts/${waiting[1]!.id}`).send({ ifSocialAccountId: waiting[1]!.socialAccountId, publishAt: from.toISOString(), ifPublishAt: behind.toISOString() }).expect(200);
    expect(undone.body).toMatchObject({ state: 'scheduled', publishAt: from.toISOString() });
    expect(await states()).toEqual(['scheduled', 'scheduled', HELD]);
    // The held post given a time in a month with room: it waits there, with one job at that time.
    const roomy = new Date(month.getTime() + 45 * 86_400_000);
    await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
    const out = await maya.agent.patch(`/api/posts/${waiting[2]!.id}`).send({ ifSocialAccountId: waiting[2]!.socialAccountId, publishAt: roomy.toISOString() }).expect(200);
    expect(out.body).toMatchObject({ state: 'scheduled', publishAt: roomy.toISOString() });
    // One job, at the new time, queued by the settle's release (the move of a held post queues none).
    expect((await queuedJobs(handle, 'publish-post', waiting[2]!.id)).map((job) => job.startAfter.toISOString())).toEqual([roomy.toISOString()]);
    // Seen by a caller whose Undo names a time it no longer has: changed somewhere else, held or not.
    await maya.agent.patch(`/api/posts/${waiting[1]!.id}`).send({ ifSocialAccountId: waiting[1]!.socialAccountId, publishAt: roomy.toISOString(), ifPublishAt: behind.toISOString() }).expect(409);
    // Only a hold for the plan moves: one waiting for a reconnect is still refused.
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(eq(posts.id, waiting[0]!.id));
    await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ ifSocialAccountId: waiting[0]!.socialAccountId, publishAt: roomy.toISOString() }).expect(409);
    // And the settle after a later change leaves that other hold as it is: never released, never made the plan's.
    await maya.agent.post(`/api/posts/${waiting[1]!.id}/cancel`).expect(200);
    expect(await read(waiting[0]!.id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
  });

  it('a post Builtiz paused after a restore is never held, released or made the plan\'s by a settle, and keeps its place', async () => {
    const { maya, waiting, states } = await oneHeld();
    // The first waiting post is paused (restore-settle.ts): it still takes its place, so the third stays held.
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'posting_paused' }).where(eq(posts.id, waiting[0]!.id));
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
    expect(await states()).toEqual(['held:posting_paused', 'scheduled', HELD]);
    // A change that frees a place releases the plan's hold only.
    await maya.agent.post(`/api/posts/${waiting[1]!.id}/cancel`).expect(200);
    expect(await states()).toEqual(['held:posting_paused', 'canceled', 'scheduled']);
    // Undo: three for two places again; the paused post is before the others and is left as it is.
    await maya.agent.post(`/api/posts/${waiting[1]!.id}/restore`).expect(200);
    expect(await states()).toEqual(['held:posting_paused', 'scheduled', HELD]);
    // A new time is not taken for a paused post.
    await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ ifSocialAccountId: waiting[0]!.socialAccountId, publishAt: new Date(waiting[0]!.publishAt.getTime() + 30_000).toISOString() }).expect(409);
    expect(await queuedJobs(handle, 'publish-post', waiting[0]!.id)).toEqual([]);
  });

  it('"It\'s not there" for a post whose answer was lost frees its place too', async () => {
    const { maya, waiting, states } = await oneHeld();
    await handle.db.update(posts).set({ status: 'unconfirmed', problem: 'unclear' }).where(eq(posts.id, waiting[0]!.id));
    expect(await states()).toEqual(['unconfirmed', 'scheduled', HELD]);
    await maya.agent.post(`/api/posts/${waiting[0]!.id}/settle`).send({ posted: false }).expect(200);
    expect(await states()).toEqual(['failed', 'scheduled', 'scheduled']);
  });

  it("an Undo that meets a settle holding the plan's lock waits for it, then settles itself: the race is made to happen", async () => {
    const { maya, waiting, held, states } = await oneHeld();
    await maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200);
    expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled']);
    // A settle of the account is in flight: the plan's lock is held, as `settlePlanPosts` holds it.
    let undo: Promise<unknown> | undefined;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await lockPlan(tx, maya.accountId);
      undo = maya.agent.post(`/api/posts/${waiting[0]!.id}/restore`).then((answer) => answer);
      // The Undo has put the post back and now waits on the plan's lock: nothing of it is seen yet.
      await vi.waitFor(async () => {
        const { rows } = await handle.pool.query(`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`);
        expect(rows[0].n).toBeGreaterThan(0);
      }, { timeout: 4_000, interval: 20 });
      expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled']);
    });
    const answer = (await undo) as { status: number; body: { state: string } };
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ state: 'scheduled' });
    // Back, and its own settle ran after the other let go: three for two places, so the latest waits again.
    expect(await states()).toEqual(['scheduled', 'scheduled', HELD]);
    expect(await queuedJobs(handle, 'publish-post', held.id).then((jobs) => jobs.length)).toBeLessThanOrEqual(1);
  }, 30_000);

  it("a post's row held by another change does not fail the person's request, and the settle is made as soon as the row is free", async () => {
    const { maya, waiting, held, states } = await oneHeld();
    let answered = false;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, held.id)).for('update');
      await maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200);
      answered = true;
      expect(await states()).toEqual(['canceled', 'scheduled', HELD]);
    });
    expect(answered).toBe(true);
    // Tried again in the background, with nothing else asking for it.
    await vi.waitFor(async () => expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled']), { timeout: 15_000, interval: 200 });
  }, 30_000);

  it('a post left waiting past the plan because the settle could not run is held at its claim: nothing is sent past the plan', async () => {
    const { maya, waiting, held, states, read } = await oneHeld();
    await maya.agent.post(`/api/posts/${held.id}/cancel`).expect(200);
    // Undo while another change holds a waiting post's row for longer than the settle tries: all three wait.
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, waiting[0]!.id)).for('update');
      await maya.agent.post(`/api/posts/${held.id}/restore`).expect(200);
      expect(await states()).toEqual(['scheduled', 'scheduled', 'scheduled']);
      // The two before it went meanwhile: the plan's 150 are used.
      await tx.update(posts).set({ status: 'posted' }).where(inArray(posts.id, [waiting[0]!.id, waiting[1]!.id]));
    });
    // Its time comes. Every post of the month moves together to just before now, in a plan month whose edges are two
    // weeks away either side, so no hour this runs at puts an edge among them.
    const now = new Date();
    await handle.db.update(accounts).set({ createdAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, now.getUTCDate() - 15)) }).where(eq(accounts.id, maya.accountId));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 hour'` }).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, 'posted')));
    // (A settle made late, once the row was free, may have held it already: it waits again, as the case needs.)
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'`, status: 'scheduled', problem: null }).where(eq(posts.id, held.id));
    // Through the claim itself, as the worker makes it: held, nothing claimed, no try written.
    const claim = { db: handle.db, network: {} as never, queue, holdFor: planHold(deps.billing)! };
    expect(await claimPost(claim, held.id)).toBe('on_hold');
    expect(await read(held.id)).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, held.id))).toHaveLength(0);
  }, 30_000);

  /** Gives a draft words and its account, so Schedule and "Update post" can read them. */
  const withWords = async (draftId: string, text: string) => {
    await handle.db.insert(draftTexts).values({ draftId, text });
    return (await handle.db.select().from(drafts).where(eq(drafts.id, draftId)))[0]!.revision;
  };

  /** The first waiting post is on hold until its account is reconnected: it keeps its place, and Schedule again replaces it. */
  const firstNeedsReconnecting = async (id: string) => handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(eq(posts.id, id));

  it('Schedule again behind a post held for the plan answers the post as it stands after the settle: on hold, never "Scheduled"', async () => {
    const { maya, waiting, states, x } = await oneHeld();
    await firstNeedsReconnecting(waiting[0]!.id);
    const revision = await withWords(waiting[0]!.draftId, 'post 1');
    const behind = new Date(waiting[2]!.publishAt.getTime() + 60_000);
    const again = await maya.agent.post(`/api/drafts/${waiting[0]!.draftId}/schedule`).send({ revision, publishAt: behind.toISOString(), socialAccountIds: [x.id] });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    // The held post takes the place; the post scheduled again is now the month's last, and its answer says so.
    expect((await states()).slice(1)).toEqual(['scheduled', 'scheduled']);
    expect(again.body.posts).toEqual([expect.objectContaining({ state: 'on_hold', problem: 'needs_plan', publishAt: behind.toISOString(), planUntil: expect.any(String) })]);
    // The post that took its place is named too, so its row changes on the screen.
    expect(again.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'scheduled', problem: null })]);
  });

  it('Approve (schedule-many) that moves a post out of a full plan month frees its place: the held post goes back to waiting', async () => {
    const { maya, waiting, states, x, month } = await oneHeld();
    await firstNeedsReconnecting(waiting[0]!.id);
    const revision = await withWords(waiting[0]!.draftId, 'post 1');
    const later = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 2, 12));
    const done = await maya.agent.post('/api/drafts/schedule-many').send({ items: [{ id: waiting[0]!.draftId, revision, publishAt: later.toISOString(), socialAccountIds: [x.id] }] });
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300);
    expect(done.body.results[0].outcome, JSON.stringify(done.body)).toBe('scheduled');
    expect((await states()).slice(1)).toEqual(['scheduled', 'scheduled']);
  });

  it('Approve (schedule-many) answers a post the settle then holds as on hold, never as scheduled', async () => {
    const { maya, waiting, states, x } = await oneHeld();
    await firstNeedsReconnecting(waiting[0]!.id);
    const revision = await withWords(waiting[0]!.draftId, 'post 1');
    const behind = new Date(waiting[2]!.publishAt.getTime() + 60_000);
    const done = await maya.agent.post('/api/drafts/schedule-many').send({ items: [{ id: waiting[0]!.draftId, revision, publishAt: behind.toISOString(), socialAccountIds: [x.id] }] });
    expect(done.body.results[0].outcome, JSON.stringify(done.body)).toBe('scheduled');
    expect((await states()).slice(1)).toEqual(['scheduled', 'scheduled']);
    expect(done.body.results[0].posts).toEqual([expect.objectContaining({ state: 'on_hold', problem: 'needs_plan', planUntil: expect.any(String) })]);
  });

  it('a post moved to another social account frees its place on X: the held post goes back to waiting, and the answer names it', async () => {
    const { maya, waiting, states } = await oneHeld();
    const [bluesky] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'bluesky', networkAccountId: `did:plc:${maya.accountId}`, handle: 'maya.test' }).returning();
    const moved = await maya.agent.patch(`/api/posts/${waiting[0]!.id}`).send({ socialAccountId: bluesky!.id });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ id: waiting[0]!.id, state: 'scheduled', network: 'bluesky' });
    expect(moved.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'scheduled', problem: null })]);
    expect(await states()).toEqual(['scheduled', 'scheduled', 'scheduled']);
  });

  it('"Update post" for a whole post answers its own posts in `updated` and the others the settle changed in `alsoChanged`', async () => {
    // Builder covers 150 X posts a month, of which some may carry a link: the month's links are used, so a third linked post waits.
    const { maya, waiting, read } = await oneHeld();
    const links = PLANS.builder.xLinkPostsPerMonth;
    const gone = await handle.db.select({ id: posts.id }).from(posts).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, 'posted'), ne(posts.text, 'post 1147'))).limit(links - 1);
    await handle.db.update(posts).set({ text: 'gone https://example.com/a' }).where(inArray(posts.id, gone.map((row) => row.id)));
    // Two of the 150 are free again, so only the links' count decides.
    const spare = await handle.db.select({ id: posts.id }).from(posts).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, 'posted'), eq(posts.text, 'post 1147')));
    await handle.db.delete(posts).where(inArray(posts.id, spare.map((row) => row.id)));
    await handle.db.update(posts).set({ text: 'first https://example.com/b' }).where(eq(posts.id, waiting[0]!.id));
    await handle.db.update(posts).set({ text: 'plain' }).where(eq(posts.id, waiting[1]!.id));
    await handle.db.update(posts).set({ text: 'third https://example.com/c', status: 'scheduled', problem: null }).where(eq(posts.id, waiting[2]!.id));
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
    expect(await read(waiting[2]!.id)).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    // The first post's new words have no link: its place among the linked posts is free.
    const revision = await withWords(waiting[0]!.draftId, 'first, without its link');
    const updated = await maya.agent.post(`/api/drafts/${waiting[0]!.draftId}/update`).send({ reviewed: [{ postId: waiting[0]!.id, socialAccountId: waiting[0]!.socialAccountId }], revision });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.updated).toEqual([expect.objectContaining({ id: waiting[0]!.id, state: 'scheduled', text: 'first, without its link' })]);
    expect(updated.body.alsoChanged).toEqual([expect.objectContaining({ id: waiting[2]!.id, state: 'scheduled', problem: null })]);
  });

  it('a failed post that may still turn out posted keeps its place in the settle, as it does at the claim: the held post is not released into a hold at its time', async () => {
    const { maya, waiting, states } = await oneHeld();
    // The first waiting post was tried a minute ago and failed with no answer: it may yet be on X.
    await handle.db.update(posts).set({ status: 'failed', problem: 'unclear' }).where(eq(posts.id, waiting[0]!.id));
    await handle.db.insert(publishAttempts).values({ postId: waiting[0]!.id, phase: 'sending', armedAt: sql`now() - interval '1 minute'` });
    // The second went: 149 posted and the failed one that may still post are the plan's 150.
    await handle.db.update(posts).set({ status: 'posted' }).where(eq(posts.id, waiting[1]!.id));
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
    expect((await states()).slice(1)).toEqual(['posted', HELD]);
    // The claim counts the same: it would hold the post.
    const [third] = await handle.db.select().from(posts).where(eq(posts.id, waiting[2]!.id));
    expect(await handle.db.transaction((tx) => planHold(deps.billing)!(tx as never, third!))).toBe('needs_plan');
    // Once nothing can still post it (the try sent nothing), its place is free.
    await handle.db.update(publishAttempts).set({ phase: 'done', outcome: 'not_sent' }).where(eq(publishAttempts.postId, waiting[0]!.id));
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 1, held: 0 });
  });

  it('a failed post that may still turn out posted takes its place before the waiting posts, whatever its time, as the claim counts it', async () => {
    const { maya, waiting, states } = await oneHeld();
    // The month's last post was tried and may be on X; the two before it wait, and none is held yet.
    await handle.db.update(posts).set({ status: 'failed', problem: 'unclear' }).where(eq(posts.id, waiting[2]!.id));
    await handle.db.insert(publishAttempts).values({ postId: waiting[2]!.id, phase: 'sending', armedAt: sql`now() - interval '1 minute'` });
    // 148 posted and the failed one are 149: one of the two waiting posts is covered, the later one waits for the plan.
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
    expect((await states()).slice(0, 2)).toEqual(['scheduled', HELD]);
  });

  it("on the other networks too (Free's posts a month), a failed post that may still turn out posted keeps its place in the settle", async () => {
    const maya = await api.person();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${maya.accountId}=free` });
    deps.billing = networks.billing!;
    // Free's month is counted from the sign-up, a moment ago: the next hours are in it whatever the hour this runs at.
    const [bluesky] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'bluesky', networkAccountId: `did:plc:${maya.accountId}`, handle: 'maya.test' }).returning();
    const write = async (minutes: number, status: 'scheduled' | 'posted' | 'failed') => {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      const [p] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `post ${minutes}`, publishAt: new Date(Date.now() + minutes * 60_000), socialAccountId: bluesky!.id, network: 'bluesky', status, ...(status === 'failed' ? { problem: 'unclear' as const } : {}) }).returning();
      return p!;
    };
    for (let i = 0; i < PLANS.free.postsPerMonth! - 2; i += 1) await write(60 + i, 'posted');
    const failed = await write(120, 'failed');
    await handle.db.insert(publishAttempts).values({ postId: failed.id, phase: 'sending', armedAt: sql`now() - interval '1 minute'` });
    const [first, second] = [await write(180, 'scheduled'), await write(240, 'scheduled')];
    // 13 posted and the failed one are 14: the first waiting post is the 15th, the second waits for the plan.
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
    const status = async (id: string) => (await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.id, id)))[0]!.status;
    expect([await status(first.id), await status(second.id)]).toEqual(['scheduled', 'on_hold']);
  });

  it("the worker's sweep goes on where the last one ended: an account whose hold stays never keeps the next one waiting", async () => {
    const one = await oneHeld();
    const two = await oneHeld();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${one.maya.accountId}=builder,${two.maya.accountId}=builder` });
    deps.billing = networks.billing!;
    const [first, second] = [one, two].sort((a, b) => (a.maya.accountId < b.maya.accountId ? -1 : 1));
    // The first account's hold stays (its month is full). In the second a place was freed with no settle after it.
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, second!.waiting[0]!.id));
    const failed: unknown[] = [];
    const sweep = planSettleSweep(deps, (error) => failed.push(error), 1);
    await sweep();
    expect([(await first!.states())[2], (await second!.states())[2]]).toEqual([HELD, HELD]);
    // The next sweep starts after the first account, not with it again.
    await sweep();
    expect([(await first!.states())[2], (await second!.states())[2]]).toEqual([HELD, 'scheduled']);
    // The round is done: the one after starts over.
    await sweep();
    await sweep();
    expect(failed).toEqual([]);
  });

  it('two changes at once on one account, and a change against the sweep, end in the rule: no place twice, no hold with a place free', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { maya, waiting, states } = await oneHeld();
      // Two Move to drafts at once.
      await Promise.all([maya.agent.post(`/api/posts/${waiting[0]!.id}/cancel`).expect(200), maya.agent.post(`/api/posts/${waiting[1]!.id}/cancel`).expect(200)]);
      await vi.waitFor(async () => expect(await states()).toEqual(['canceled', 'canceled', 'scheduled']), { timeout: 15_000, interval: 200 });
      // Both Undos at once: one of the three must wait, and it is the last.
      await Promise.all([maya.agent.post(`/api/posts/${waiting[0]!.id}/restore`).expect(200), maya.agent.post(`/api/posts/${waiting[1]!.id}/restore`).expect(200)]);
      await vi.waitFor(async () => expect(await states()).toEqual(['scheduled', 'scheduled', HELD]), { timeout: 15_000, interval: 200 });
      // A change against the sweep's settle of the same account.
      await Promise.all([maya.agent.post(`/api/posts/${waiting[1]!.id}/cancel`).expect(200), settlePlanPosts(deps, maya.accountId).catch((error: unknown) => { if (!(error instanceof ProviderError && error.kind === 'retry')) throw error; })]);
      await vi.waitFor(async () => expect(await states()).toEqual(['scheduled', 'canceled', 'scheduled']), { timeout: 15_000, interval: 200 });
    }
  }, 120_000);

  it("the sweep's list of accounts with a hold ahead goes round all of them, a batch a sweep, only this world's listed accounts, never a hold whose time passed", async () => {
    const people = [await api.person(), await api.person(), await api.person(), await api.person()];
    const [maya, noor, omar, pia] = people as [TestPerson, TestPerson, TestPerson, TestPerson];
    listed(maya, noor, omar);
    for (const person of people) {
      const post = await (await xPostAhead(person))();
      await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_plan' }).where(eq(posts.id, post.id));
    }
    const inOrder = [maya, noor, omar].map((person) => person.accountId).sort();
    // Two a sweep: the third comes in the next one, then round again. None waits behind the same first two for good.
    const first = await accountsWithPlanHoldAhead(handle.db, deps.billing, { limit: 2 });
    expect(first).toEqual({ accounts: inOrder.slice(0, 2), after: inOrder[1] });
    const second = await accountsWithPlanHoldAhead(handle.db, deps.billing, { limit: 2, after: first.after });
    expect(second).toEqual({ accounts: [inOrder[2]], after: undefined });
    expect((await accountsWithPlanHoldAhead(handle.db, deps.billing, { limit: 2, after: second.after })).accounts).toEqual(inOrder.slice(0, 2));
    // A hold whose time passed waits for the person: not listed.
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 minute'` }).where(eq(posts.accountId, noor.accountId));
    expect((await accountsWithPlanHoldAhead(handle.db, deps.billing)).accounts).toEqual(inOrder.filter((id) => id !== noor.accountId));
    // Live counts everyone.
    expect((await accountsWithPlanHoldAhead(handle.db, billingFor('live'))).accounts).toEqual([maya, omar, pia].map((person) => person.accountId).sort());
  });

  it("deleting the person's account keeps the event's record, without the account", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const event = await received('subscription.created', sub);
    await workBillingEvent(deps, event.id);
    await handle.db.delete(accounts).where(eq(accounts.id, maya.accountId));
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0]).toMatchObject({ outcome: 'applied', accountId: null });
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
  });

  it('deleting a paying account that answers no_storage leaves its plan alone', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.created', sub)).id);
    // A video upload still open in storage, and no storage set up where the deletion runs.
    await handle.pool.query(`insert into media (account_id, kind, upload_id) values ($1, 'video', 'upload-open')`, [maya.accountId]);
    expect(await deleteAccount(handle.db, networks, maya.email, { confirm: true, billing: provider })).toEqual({ kind: 'no_storage', accountId: maya.accountId });
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    expect(stand.subscriptions.get(sub.id)!.status).toBe('active');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, maya.accountId))).toHaveLength(1);
  });

  it('blocks deletion after restore on a different payer and accepts a verified prior cancellation without another cancel', async () => {
    const owner = await api.person();
    listed(owner);
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.created', sub)).id);
    await handle.db.insert(deletedAccounts).values({ accountId: owner.accountId });
    const replay = () => deleteAgain(handle.db, networks, { confirm: true, billing: provider });
    stand.calls.length = 0;
    stand.subscriptions.set(sub.id, { ...sub, customer_id: paddleId('ctm') });
    expect(await replay()).toMatchObject({ found: 1, deleted: 0, planNotEnded: 1 });
    expect(stand.calls).toEqual([`GET /subscriptions/${sub.id}`]);

    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', canceled_at: new Date(Date.now() - 60_000).toISOString() });
    expect(await replay()).toMatchObject({ found: 1, deleted: 1, planNotEnded: 0 });
    expect(await replay()).toMatchObject({ found: 0 });
    expect(stand.calls).toEqual([`GET /subscriptions/${sub.id}`, `GET /subscriptions/${sub.id}`]);
  });

  it('deleting an account ends its plan at Paddle first; a failure or a missing subscription stops the deletion', async () => {
    const maya = await api.person();
    listed(maya);
    // The stand-in advances updated_at by a second on cancel. Keep that effective time behind the database clock.
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: new Date(Date.now() - 60_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await received('subscription.created', sub)).id);
    // A dry run changes nothing anywhere.
    expect((await deleteAccount(handle.db, networks, maya.email, { confirm: false, billing: provider })).kind).toBe('would_delete');
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    // A failed ownership read must stop the request before a cancellation reaches Paddle.
    stand.calls.length = 0;
    stand.next.push(500);
    expect(await deleteAccount(handle.db, networks, maya.email, { confirm: true, billing: provider })).toEqual({ kind: 'plan_not_ended', accountId: maya.accountId, reason: 'failed', world: 'sandbox' });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, maya.accountId))).toHaveLength(1);
    // No provider set up where it runs (billing off there): nothing deleted either, and it says which world to set up.
    const off = await deleteAccount(handle.db, networks, maya.email, { confirm: true });
    expect(off).toEqual({ kind: 'plan_not_ended', accountId: maya.accountId, reason: 'billing_off', world: 'sandbox' });
    // Deletion has a legal deadline: the line names every setting billing needs, for the plan's world.
    const said = planNotEnded(off as Extract<typeof off, { kind: 'plan_not_ended' }>);
    for (const name of ['BILLING=sandbox', 'X_POST_CAPS=on', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRETS', 'PADDLE_PRICE_BUILDER_MONTH', 'PADDLE_PRICE_BUILDER_YEAR', 'PADDLE_PRICE_PRO_MONTH', 'PADDLE_PRICE_PRO_YEAR', 'Nothing was deleted']) expect(said).toContain(name);
    // A live plan's line names what live alone needs.
    expect(planNotEnded({ ...(off as Extract<typeof off, { kind: 'plan_not_ended' }>), world: 'live' })).toContain('SENTRY_DSN');
    expect(said).not.toContain('SENTRY_DSN');
    expect(stand.calls).toEqual([`GET /subscriptions/${sub.id}`]);
    stand.calls.length = 0;
    const deleted = await deleteAccount(handle.db, networks, maya.email, { confirm: true, billing: provider });
    expect(deleted.kind).toBe('deleted');
    expect(stand.calls).toEqual([`GET /subscriptions/${sub.id}`, `POST /subscriptions/${sub.id}/cancel`]);
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, maya.accountId))).toHaveLength(0);
    // A 404 is ambiguous even when Paddle also refuses to show the subscription.
    const sam = await api.person();
    await handle.db.insert(subscriptions).values({ accountId: sam.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'pro', billingInterval: 'month', status: 'active', providerUpdatedAt: new Date() });
    expect(await deleteAccount(handle.db, networks, sam.email, { confirm: true, billing: provider })).toEqual({
      kind: 'plan_not_ended', accountId: sam.accountId, reason: 'failed', world: 'sandbox',
    });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, sam.accountId))).toHaveLength(1);
  });
  // ---- After the independent review (8 Dec) ---------------------------------------------------------------------

  /** An event recorded as the route records it, for a job run straight. */
  async function recorded(eventType: string, subscriptionId: string, world: 'sandbox' | 'live' = 'sandbox', detail: Record<string, string | null> = { kind: 'subscription' }) {
    const [row] = await handle.db.insert(billingEvents).values({ provider: 'paddle', providerEnv: world, eventId: paddleId('evt'), eventType, occurredAt: new Date(), providerSubscriptionId: subscriptionId, detail }).returning();
    return row!;
  }

  async function storedCheckout(provider: PaddleStandIn, accountId: string, sub: ReturnType<typeof standInSubscription>, world: 'sandbox' | 'live' = 'sandbox') {
    const payment = {
      ...standInTransaction(sub.id, '2900', new Date('2030-01-01T00:00:00.000Z')),
      customer_id: sub.customer_id,
      collection_mode: 'automatic' as const,
      items: [{ quantity: 1, price: { id: PRICES.builderMonth } }],
    };
    provider.transactions.set(payment.id, payment);
    await handle.db.insert(checkoutTransactions).values({
      accountId, provider: 'paddle', providerEnv: world, providerTransactionId: payment.id, plan: 'builder', billingInterval: 'month',
    });
    return payment;
  }

  it('uses the provider date when the first verified checkout already has an overdue subscription', async () => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const failed = new Date(Date.now() - 8 * 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId, { status: 'past_due', updated_at: failed.toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    const completed = await received('transaction.completed', { id: payment.id, subscription_id: sub.id });
    expect(await workBillingEvent(strict, completed.id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({
      accountId: owner.accountId, pastDueSince: failed, pastDueAfter: null,
    });
    // With no known prior active state, neither an older notice nor a later retry can reset the clock.
    const [old] = await handle.db.insert(billingEvents).values({
      provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due',
      occurredAt: new Date(Date.now() - 38 * 86_400_000), providerSubscriptionId: sub.id, detail: { kind: 'subscription' },
    }).returning();
    await workBillingEvent(strict, old!.id);
    stand.subscriptions.set(sub.id, { ...sub, updated_at: new Date().toISOString() });
    await workBillingEvent(strict, (await received('subscription.updated', sub)).id);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(failed);
  });

  it('binds the server-recorded sandbox account from signed checkout events, independent of provider custom data', async () => {
    const owner = await api.person();
    const other = await api.person();
    listed(owner, other);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, other.accountId);
    stand.subscriptions.set(sub.id, sub);
    // A subscription event without checkout proof arrives before the completed transaction.
    expect(await workBillingEvent(strict, (await received('subscription.activated', sub)).id)).toBe('unmatched');
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    const reference = '8a6f6b39-28d8-4452-8385-de5fcf359d40';
    await handle.db.update(checkoutTransactions).set({ reference })
      .where(eq(checkoutTransactions.providerTransactionId, payment.id));
    using log = vi.spyOn(console, 'info').mockImplementation(() => {});

    const completed = await received('transaction.completed', { id: payment.id, subscription_id: paddleId('sub') });
    expect(completed.detail).toMatchObject({ kind: 'checkout', transactionId: payment.id });
    const created = await received('subscription.created', { ...sub, transaction_id: payment.id });
    expect(created.detail).toMatchObject({ kind: 'subscription', transactionId: payment.id });
    expect(await workBillingEvent(strict, completed.id)).toBe('applied');
    expect(await workBillingEvent(strict, created.id)).toBe('applied');
    expect(await workBillingEvent(strict, completed.id)).toBe('done_before');
    expect(await handle.db.select().from(subscriptions)).toMatchObject([
      { accountId: owner.accountId, providerSubscriptionId: sub.id },
    ]);
    expect(log.mock.calls).toEqual([[
      JSON.stringify({ event: 'checkout_applied', reference, source: 'webhook' }),
    ]]);
  });

  it('retains an in-flight checkout and refuses wrong customer, price, or environment bindings', async () => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    stand.transactions.set(payment.id, { ...payment, status: 'paid' });
    const queued = await received('transaction.completed', { id: payment.id });
    await expect(workBillingEvent(strict, queued.id)).rejects.toMatchObject({ kind: 'retry' });
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, queued.id)))[0]?.outcome).toBe('received');

    for (const changed of [{ customer_id: paddleId('ctm') }, { items: [{ quantity: 1, price: { id: PRICES.proMonth } }] }]) {
      stand.transactions.set(payment.id, { ...payment, ...changed });
      expect(await workBillingEvent(strict, (await received('transaction.completed', { id: payment.id })).id)).toBe('refused');
    }
    stand.transactions.set(payment.id, payment);
    expect(await workBillingEvent(strict, (await received('subscription.created', { ...sub, id: paddleId('sub'), transaction_id: payment.id })).id)).toBe('refused');
    // A server transaction id recorded only in the other world cannot grant sandbox entitlement.
    const otherWorld = await storedCheckout(stand, owner.accountId, sub, 'live');
    expect(await workBillingEvent(strict, (await received('transaction.completed', { id: otherWorld.id })).id)).toBe('ignored');
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
    expect(await workBillingEvent(strict, queued.id)).toBe('applied');
  });

  async function pendingCheckout(person: TestPerson, transactionId: string, world: 'live' | 'sandbox' = 'sandbox') {
    await handle.db.insert(sandboxCheckouts).values({
      accountId: person.accountId, providerEnv: world, plan: 'builder', billingInterval: 'month', providerTransactionId: transactionId,
    });
  }

  it('reports a lost transaction ID after five minutes without dropping the reservation or contacting Paddle', async () => {
    const owner = await api.person();
    const other = await api.person();
    listed(owner);
    const seen = fresh();
    const selection = { plan: 'builder', billingInterval: 'month' } as const;
    const stale = new Date(Date.now() - 360_000);
    await handle.db.insert(sandboxCheckouts).values([
      { ...selection, accountId: other.accountId, providerEnv: 'sandbox', createdAt: stale },
      { ...selection, accountId: owner.accountId, providerEnv: 'live', createdAt: stale },
      { ...selection, accountId: owner.accountId, providerEnv: 'sandbox' },
    ]);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual([]);
    await handle.db.update(sandboxCheckouts).set({ createdAt: stale });
    await reconcilePlans({ ...deps, alarm: () => 'dropped' }, seen);
    await reconcilePlans(deps, seen);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_CHECKOUT_UNBOUND']);
    listed(owner, other);
    await reconcilePlans(deps, seen);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_CHECKOUT_UNBOUND', 'BILLING_CHECKOUT_UNBOUND']);
    expect(stand.calls).toEqual([]);
    expect(await handle.db.select().from(sandboxCheckouts)).toHaveLength(3);
    expect(await handle.db.select().from(subscriptions)).toEqual([]);
  });

  it('joins the unbound checkout alarm to the newest affected support reference only in the local log', async () => {
    const owner = await api.person();
    const other = await api.person();
    const excluded = await api.person();
    listed(owner, other);
    const selection = { plan: 'builder', billingInterval: 'month' } as const;
    const older = 'bf19dd11-7976-4f56-a44e-ce7115f148c1';
    const newest = '8a6f6b39-28d8-4452-8385-de5fcf359d40';
    const otherAccount = '8f489cc5-94ec-4b0c-86ff-8822e51e5eae';
    const otherEnvironment = '7e3c5e22-0fa6-4501-b3c3-afc91ead6fc8';
    const before = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await handle.db.insert(sandboxCheckouts).values([
      { ...selection, accountId: owner.accountId, providerEnv: 'sandbox', reference: newest, createdAt: before(7) },
      { ...selection, accountId: other.accountId, providerEnv: 'sandbox', reference: older, createdAt: before(8) },
      { ...selection, accountId: excluded.accountId, providerEnv: 'sandbox', reference: otherAccount, createdAt: before(6) },
      { ...selection, accountId: owner.accountId, providerEnv: 'live', reference: otherEnvironment, createdAt: before(6) },
    ]);

    const sentry = await startSentryStandIn();
    using errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await startErrorReports({ SENTRY_DSN: sentry.dsn }, 'worker');
      const reportingDeps = { ...deps, alarm: undefined };
      const seen = fresh();
      await reconcilePlans(reportingDeps, seen);
      await reconcilePlans(reportingDeps, seen);
      const [envelope] = await sentry.waitFor(1);
      expect(envelope?.items).toHaveLength(1);
      expect(envelope?.items[0]!.type).toBe('event');
      const event = envelope!.items[0]!.payload as { event_id: string };
      expect(event).toMatchObject({ event_id: expect.stringMatching(/^[0-9a-f]{32}$/), tags: { where: 'worker', route: 'billing-checkout-unbound' } });
      expect(errors.mock.calls).toContainEqual([
        `[errors] worker billing-checkout-unbound: BillingAlarm (code BILLING_CHECKOUT_UNBOUND) sent to Sentry as ${event.event_id} reference=${newest}`,
      ]);
      for (const reference of [older, newest, otherAccount, otherEnvironment]) {
        expect(envelope!.raw).not.toContain(reference);
      }
      expect(errors.mock.calls.filter(([line]) => String(line).includes('sent to Sentry'))).toHaveLength(1);
      expect(stand.calls).toEqual([]);
      expect(await handle.db.select().from(sandboxCheckouts)).toHaveLength(4);
    } finally {
      await closeErrorReports();
      await sentry.close();
    }
  });

  it.each(['missing', 'ignored by the legacy worker'] as const)('recovers a completed checkout when its webhook is %s and never grants the provider-named account', async (initialWebhook) => {
    const owner = await api.person();
    const other = await api.person();
    listed(owner, other);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, other.accountId);
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    const reference = '8a6f6b39-28d8-4452-8385-de5fcf359d40';
    await handle.db.update(checkoutTransactions).set({ reference })
      .where(eq(checkoutTransactions.providerTransactionId, payment.id));
    using log = vi.spyOn(console, 'info').mockImplementation(() => {});
    await pendingCheckout(owner, payment.id);

    const payload = { id: payment.id };
    let legacyEventId: string | undefined;
    if (initialWebhook === 'ignored by the legacy worker') {
      const legacy = await received('transaction.completed', payload);
      legacyEventId = legacy.eventId;
      await handle.db.update(billingEvents).set({ detail: { kind: 'ignored' }, outcome: 'ignored', doneAt: new Date() })
        .where(eq(billingEvents.id, legacy.id));
      await handle.db.execute(sql`delete from pgboss.job where name = 'billing-event'`);
      const replay = await received('transaction.completed', payload, { eventId: legacyEventId });
      expect(replay).toMatchObject({ id: legacy.id, outcome: 'ignored', doneAt: expect.any(Date) });
      expect((await jobs()).n).toBe(0);
      expect(await workBillingEvent(strict, replay.id)).toBe('done_before');
      expect(stand.calls).toEqual([]);
      expect(await handle.db.select().from(subscriptions)).toEqual([]);
    } else {
      expect(await handle.db.select().from(billingEvents)).toEqual([]);
    }
    expect(await reconcilePlans(strict, fresh())).toMatchObject({ read: 1, applied: 1, failed: 0 });
    expect(await handle.db.select().from(subscriptions)).toMatchObject([
      { accountId: owner.accountId, providerSubscriptionId: sub.id, providerEnv: 'sandbox' },
    ]);
    expect(await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, owner.accountId)))
      .toMatchObject([{ providerTransactionId: payment.id }]);
    await reconcilePlans(strict, fresh());
    expect(stand.calls.filter((call) => call === `GET /transactions/${payment.id}`)).toHaveLength(1);
    const late = await received('transaction.completed', payload, legacyEventId ? { eventId: legacyEventId } : undefined);
    expect(await workBillingEvent(strict, late.id)).toBe(legacyEventId ? 'done_before' : 'applied');
    if (legacyEventId) expect((await jobs()).n).toBe(0);
    expect(await handle.db.select().from(subscriptions)).toHaveLength(1);
    expect(alarms.filter((code) => code === 'BILLING_EVENT_MISSED')).toHaveLength(1);
    expect(log.mock.calls).toEqual([[
      JSON.stringify({ event: 'checkout_applied', reference, source: 'reconciliation' }),
    ]]);
  });

  it('joins the missed-checkout alarm to the support reference only in the local log', async () => {
    const owner = await api.person();
    listed(owner);
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    const reference = '8a6f6b39-28d8-4452-8385-de5fcf359d40';
    await handle.db.update(checkoutTransactions).set({ reference })
      .where(eq(checkoutTransactions.providerTransactionId, payment.id));
    await pendingCheckout(owner, payment.id);
    const reportingDeps = { ...deps, alarm: undefined, allowFixtureSandboxAccount: false };

    const sentry = await startSentryStandIn();
    using errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await startErrorReports({ SENTRY_DSN: sentry.dsn }, 'worker');
      const seen = fresh();
      expect(await reconcilePlans(reportingDeps, seen)).toMatchObject({ applied: 1, failed: 0 });
      expect(await reconcilePlans(reportingDeps, seen)).toMatchObject({ applied: 0, failed: 0 });
      const envelopes = await sentry.waitFor(1);
      expect(envelopes).toHaveLength(1);
      expect(envelopes[0]!.raw).not.toContain(reference);
      expect(envelopes[0]!.items.map((item) => item.type)).toEqual(['event']);
      const event = envelopes[0]!.items[0]!.payload as { event_id: string };
      expect(event).toMatchObject({ event_id: expect.stringMatching(/^[0-9a-f]{32}$/), tags: { where: 'worker', route: 'billing-missed' } });
      expect(errors.mock.calls).toContainEqual([
        `[errors] worker billing-missed: BillingAlarm (code BILLING_EVENT_MISSED) sent to Sentry as ${event.event_id} reference=${reference}`,
      ]);
    } finally {
      await closeErrorReports();
      await sentry.close();
    }
  });

  it.each(['missing', 'future', 'other-customer', 'effective'] as const)('keeps the checkout rejoin guard until cancellation is effective (%s)', async (condition) => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', current_billing_period: null, canceled_at: sub.updated_at });
    const payment = await storedCheckout(stand, owner.accountId, sub);
    await pendingCheckout(owner, payment.id);
    await handle.db.insert(subscriptions).values({
      accountId: owner.accountId, provider: 'paddle', providerEnv: 'sandbox',
      providerSubscriptionId: sub.id, providerCustomerId: condition === 'other-customer' ? paddleId('ctm') : sub.customer_id,
      plan: 'builder', billingInterval: 'month', status: 'canceled',
      providerUpdatedAt: new Date(Date.parse(sub.updated_at) + 10_000),
      stoppedAt: condition === 'missing' ? null : new Date(Date.now() + (condition === 'future' ? 86_400_000 : -86_400_000)),
    });
    await reconcilePlans(strict, fresh());
    expect(stand.calls).toContain(`GET /transactions/${payment.id}`);
    const pending = await handle.db.select().from(sandboxCheckouts);
    if (condition === 'effective') expect(pending).toEqual([]);
    else expect(pending).toMatchObject([{ accountId: owner.accountId, providerTransactionId: payment.id }]);
  });

  it.each(['checkout-linked', 'subscription-updated'] as const)('retires a bound checkout after a price change applied by %s and cancellation', async (path) => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId, { updated_at: '2026-01-01T00:00:00.000Z' });
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    await pendingCheckout(owner, payment.id);
    expect(await workBillingEvent(strict, (await received('transaction.completed', { id: payment.id })).id)).toBe('applied');

    const changed = {
      ...sub,
      items: [{ recurring: true, price: { id: PRICES.proMonth } }],
      updated_at: '2026-01-02T00:00:00.000Z',
    };
    stand.subscriptions.set(sub.id, changed);
    const event = path === 'checkout-linked'
      ? await received('subscription.created', { ...sub, transaction_id: payment.id })
      : await received('subscription.updated', changed);
    expect(await workBillingEvent(strict, event.id)).toBe('applied');
    expect(await handle.db.select().from(subscriptions)).toMatchObject([
      { accountId: owner.accountId, providerCustomerId: sub.customer_id, plan: 'pro', status: 'active' },
    ]);

    const stopped = {
      ...changed, status: 'canceled' as const, current_billing_period: null,
      updated_at: '2026-01-03T00:00:00.000Z', canceled_at: '2026-01-03T00:00:00.000Z',
    };
    stand.subscriptions.set(sub.id, stopped);
    expect(await workBillingEvent(strict, (await received('subscription.canceled', stopped)).id)).toBe('applied');
    expect(await handle.db.select().from(subscriptions)).toMatchObject([
      { accountId: owner.accountId, providerCustomerId: sub.customer_id, plan: 'pro', status: 'canceled' },
    ]);
    expect(await handle.db.select().from(sandboxCheckouts)).toHaveLength(1);
    expect(await reconcilePlans(strict, fresh())).toMatchObject({ read: 1, failed: 0 });
    expect(await handle.db.select().from(sandboxCheckouts)).toEqual([]);
    expect(await reconcilePlans(strict, fresh())).toMatchObject({ read: 0, failed: 0 });
    expect(alarms).not.toContain('BILLING_SET_ASIDE');

    // Consistent provider replies for the wrong customer are still insufficient to use the old binding.
    const differentCustomer = paddleId('ctm');
    stand.transactions.set(payment.id, { ...payment, customer_id: differentCustomer });
    stand.subscriptions.set(sub.id, { ...changed, customer_id: differentCustomer, updated_at: '2026-01-04T00:00:00.000Z' });
    expect(await workBillingEvent(strict, (await received('transaction.completed', { id: payment.id })).id)).toBe('refused');
    expect(await handle.db.select().from(subscriptions)).toMatchObject([
      { accountId: owner.accountId, providerCustomerId: sub.customer_id, plan: 'pro', status: 'canceled' },
    ]);
  });

  it('retries an older outstanding checkout after a provider failure without activating a paid-but-incomplete transaction', async () => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    stand.subscriptions.set(sub.id, sub);
    const payment = await storedCheckout(stand, owner.accountId, sub);
    await pendingCheckout(owner, payment.id);
    await handle.db.update(checkoutTransactions).set({ createdAt: sql`now() - interval '8 days'` })
      .where(eq(checkoutTransactions.providerTransactionId, payment.id));
    const seen = fresh();
    stand.transactions.set(payment.id, { ...payment, status: 'paid' });
    stand.next.push(503);
    expect(await reconcilePlans(strict, seen)).toMatchObject({ read: 1, applied: 0, failed: 1 });
    expect(await reconcilePlans(strict, seen)).toMatchObject({ read: 0 });
    expect(await handle.db.select().from(subscriptions)).toEqual([]);
    seen.checkouts?.readAfter.set(payment.id, 0);
    expect(await reconcilePlans(strict, seen)).toMatchObject({ read: 1, applied: 0, failed: 0 });
    expect(await handle.db.select().from(subscriptions)).toEqual([]);
    seen.checkouts?.readAfter.set(payment.id, 0);
    stand.transactions.set(payment.id, payment);
    expect(await reconcilePlans(strict, seen)).toMatchObject({ read: 1, applied: 1, failed: 0 });
  });

  it('excludes other environments and replaced transactions and retires a confirmed cancellation', async () => {
    const owner = await api.person();
    listed(owner);
    const strict = { ...deps, allowFixtureSandboxAccount: false };
    const sub = standInSubscription(PRICES.builderMonth, owner.accountId);
    const replaced = await storedCheckout(stand, owner.accountId, sub);
    const canceledPayment = await storedCheckout(stand, owner.accountId, sub);
    const live = await storedCheckout(stand, owner.accountId, sub, 'live');
    await pendingCheckout(owner, canceledPayment.id);
    await pendingCheckout(owner, live.id, 'live');
    const complete = vi.fn(async (id: string) => id === canceledPayment.id ? 'canceled' as const : strict.provider.completedCheckout(id));
    const isolated = { ...strict, provider: { ...strict.provider, completedCheckout: complete } };
    expect(await reconcilePlans(isolated, fresh())).toMatchObject({ read: 1, applied: 0, failed: 0 });
    expect(complete.mock.calls.map(([id]) => id)).toEqual([canceledPayment.id]);
    expect(await reconcilePlans(isolated, fresh())).toMatchObject({ read: 0 });
    expect(complete.mock.calls.map(([id]) => id)).toEqual([canceledPayment.id]);
    expect(await handle.db.select().from(sandboxCheckouts).where(eq(sandboxCheckouts.accountId, owner.accountId))).toMatchObject([
      { providerEnv: 'live', providerTransactionId: live.id },
    ]);
    expect(await handle.db.select().from(checkoutTransactions)).toEqual(expect.arrayContaining([
      expect.objectContaining({ providerTransactionId: replaced.id }),
      expect.objectContaining({ providerTransactionId: canceledPayment.id }),
    ]));
  });

  it('two jobs for one new subscription at once write it once; both end done', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const events = [await recorded('subscription.created', sub.id), await recorded('subscription.activated', sub.id)];
    const outcomes: string[] = await Promise.all(events.map((event) => workBillingEvent(deps, event.id).catch(() => 'retry')));
    // A loser of the first write is tried again by the queue: run it again as the queue would.
    for (const [i, outcome] of outcomes.entries()) if (outcome === 'retry') outcomes[i] = await workBillingEvent(deps, events[i]!.id);
    expect(outcomes.every((one) => one === 'applied' || one === 'older')).toBe(true);
    expect(await handle.db.select().from(subscriptions)).toHaveLength(1);
    expect((await handle.db.select().from(billingEvents)).every((row) => row.outcome !== 'received')).toBe(true);
  });

  it('two first subscriptions for one account at once: exactly one stays, the other is canceled at Paddle', async () => {
    const maya = await api.person();
    listed(maya);
    const one = standInSubscription(PRICES.builderMonth, maya.accountId);
    const two = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(one.id, one);
    stand.subscriptions.set(two.id, two);
    const events = [await recorded('subscription.created', one.id), await recorded('subscription.created', two.id)];
    // A loser of the race is a "try again" (a ProviderError of kind retry), never another error.
    const results: string[] = await Promise.all(
      events.map((event) =>
        workBillingEvent(deps, event.id).catch((error: unknown) => {
          expect(error).toBeInstanceOf(ProviderError);
          expect((error as ProviderError).kind).toBe('retry');
          return 'retry';
        }),
      ),
    );
    for (const [i, result] of results.entries()) if (result === 'retry') results[i] = await workBillingEvent(deps, events[i]!.id);
    expect(results.sort()).toEqual(['applied', 'refused']);
    expect([stand.subscriptions.get(one.id)!.status, stand.subscriptions.get(two.id)!.status].sort()).toEqual(['active', 'canceled']);
    expect(await handle.db.select().from(subscriptions).where(sql`${subscriptions.status} <> 'canceled'`)).toHaveLength(1);
  });

  it('a new subscription after one Paddle already ended (its own event still on the way) stays', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    await workBillingEvent(deps, (await recorded('subscription.created', first.id)).id);
    // Ended at Paddle; Builtiz has not heard yet. The person subscribes again.
    stand.subscriptions.set(first.id, { ...first, status: 'canceled', updated_at: new Date(Date.now() + 1000).toISOString() });
    const again = standInSubscription(PRICES.proMonth, maya.accountId, { updated_at: new Date(Date.now() + 2000).toISOString() });
    stand.subscriptions.set(again.id, again);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', again.id)).id)).toBe('applied');
    expect(stand.subscriptions.get(again.id)!.status).toBe('active');
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    expect(await planOf(maya)).toMatchObject({ name: 'pro', limits: PLANS.pro });
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, first.id)))[0]!.stoppedAt).not.toBeNull();
  });

  it('a stored subscription Paddle no longer has, ended to make room for a new one, gets a stop time', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    await workBillingEvent(deps, (await recorded('subscription.created', first.id)).id);
    stand.subscriptions.delete(first.id);
    const again = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(again.id, again);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', again.id)).id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, first.id)))[0]).toMatchObject({ status: 'canceled', stoppedAt: expect.any(Date) });
  });

  it("a failure after the write leaves the event received; the next try settles the account's posts and ends it", async () => {
    const maya = await api.person();
    listed(maya);
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [held] = await handle.db
      .insert(posts)
      .values({ accountId: maya.accountId, draftId: d!.id, text: 'held ahead', publishAt: new Date(Date.now() + 3 * 3_600_000), socialAccountId: x!.id, network: 'x', status: 'on_hold', problem: 'needs_plan' })
      .returning();
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const event = await recorded('subscription.created', sub.id);
    const broken: BillingDeps = { ...deps, queue: { schedulePublish: async () => Promise.reject(new Error('queue down')) } };
    await expect(workBillingEvent(broken, event.id)).rejects.toThrow('queue down');
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0]!.outcome).toBe('received');
    expect((await handle.db.select().from(posts).where(eq(posts.id, held!.id)))[0]).toMatchObject({ status: 'on_hold' });
    expect(await workBillingEvent(deps, event.id)).toBe('applied');
    expect((await handle.db.select().from(posts).where(eq(posts.id, held!.id)))[0]).toMatchObject({ status: 'scheduled', problem: null });
  });

  it('a price no longer sold keeps the stored plan, and its cancel is still written', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', items: [{ recurring: true, price: { id: paddleId('pri') } }], updated_at: new Date(Date.now() + 1000).toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ status: 'canceled', plan: 'builder' });
  });

  it("on the sandbox, a listed account's named plan is only for one that never had a subscription: a cancel falls to Free", async () => {
    const maya = await api.person();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${maya.accountId}=pro` });
    deps.billing = networks.billing!;
    expect(await planOf(maya)).toMatchObject({ name: 'pro' });
    await handle.db.insert(subscriptions).values({ accountId: maya.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'builder', billingInterval: 'month', status: 'canceled', providerUpdatedAt: new Date() });
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: expect.any(Date) });
  });

  it('the sweep finds an account past its 7 days with X posts waiting, however long the worker was away; once settled, not again', async () => {
    const maya = await api.person();
    listed(maya);
    await handle.db.insert(subscriptions).values({ accountId: maya.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'builder', billingInterval: 'month', status: 'past_due', pastDueSince: sql`now() - interval '9 days'`, providerUpdatedAt: new Date() });
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [post] = await handle.db
      .insert(posts)
      .values({ accountId: maya.accountId, draftId: d!.id, text: 'after the grace', publishAt: new Date(Date.now() + 3_600_000), socialAccountId: x!.id, network: 'x', status: 'scheduled' })
      .returning();
    expect(await graceEndedWithPostsWaiting(handle.db, deps.billing)).toEqual([maya.accountId]);
    await settlePlanPosts(deps, maya.accountId);
    expect((await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await graceEndedWithPostsWaiting(handle.db, deps.billing)).toEqual([]);
    // Six days in: not yet.
    await handle.db.update(subscriptions).set({ pastDueSince: sql`now() - interval '6 days'` });
    await handle.db.update(posts).set({ status: 'scheduled', problem: null });
    expect(await graceEndedWithPostsWaiting(handle.db, deps.billing)).toEqual([]);
  });

  it("an event whose job never finished is queued again once its job's tries are spent (a day), about hourly", async () => {
    const event = await recorded('subscription.created', paddleId('sub'));
    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([]);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '2 hours' - interval '1 minute'` }).where(eq(billingEvents.id, event.id));
    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([]);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '1 day' - interval '1 minute'` }).where(eq(billingEvents.id, event.id));
    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([event.id]);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '1 day' - interval '30 minutes'` }).where(eq(billingEvents.id, event.id));
    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([]);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '5 days'` }).where(eq(billingEvents.id, event.id));
    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([]);
  });

  it('a stuck event is queued again only when no job of it is waiting or retrying', async () => {
    const event = await recorded('subscription.created', paddleId('sub'));
    expect(await queue.billingEventQueued(event.id)).toBe(false);
    await queue.scheduleBillingEvent(event.id);
    expect(await queue.billingEventQueued(event.id)).toBe(true);
  });

  it('a paused first subscription keeps the one live place: the new one is canceled, never retried forever', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    await workBillingEvent(deps, (await recorded('subscription.created', first.id)).id);
    stand.subscriptions.set(first.id, { ...first, status: 'paused', updated_at: new Date(Date.now() + 1000).toISOString() });
    const again = standInSubscription(PRICES.proMonth, maya.accountId, { updated_at: new Date(Date.now() + 2000).toISOString() });
    stand.subscriptions.set(again.id, again);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', again.id)).id)).toBe('refused');
    expect(stand.subscriptions.get(again.id)!.status).toBe('canceled');
  });

  it("the settle yields to a change holding a post's row: it ends at once, and the next try settles", async () => {
    const maya = await api.person();
    listed(maya);
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [post] = await handle.db
      .insert(posts)
      .values({ accountId: maya.accountId, draftId: d!.id, text: 'on X later', publishAt: new Date(Date.now() + 3_600_000), socialAccountId: x!.id, network: 'x', status: 'scheduled' })
      .returning();
    // An edit holds the post's row and waits a moment before asking for the plan's lock, as the claim does.
    let settled: Promise<unknown> | undefined;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(posts).where(eq(posts.id, post!.id)).for('update');
      settled = settlePlanPosts(deps, maya.accountId).then(
        () => 'settled',
        (error: unknown) => (error as Error).message,
      );
      expect(await settled).toBe("an account's post was being changed while its plan was settled");
      await lockPlan(tx, maya.accountId);
    });
    // Free with no X: held ahead once nothing holds the row.
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
  });

  it('Paddle refusing the key (401, 403) or a locked subscription (409) is tried again, never set aside', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const event = await recorded('subscription.created', sub.id);
    for (const status of [401, 403, 409]) {
      stand.next.push(status);
      await expect(workBillingEvent(deps, event.id)).rejects.toThrow(`${status}`);
    }
    // A refused key needs a person: reported at once, each time. A locked subscription is not.
    expect(alarms).toEqual(['BILLING_KEY_REFUSED', 'BILLING_KEY_REFUSED']);
    expect((await handle.db.select().from(billingEvents).where(eq(billingEvents.id, event.id)))[0]!.outcome).toBe('received');
    expect(await workBillingEvent(deps, event.id)).toBe('applied');
  });

  it('a founding discount is written with its end; a deletion whose cancel Paddle answers with another state deletes nothing', async () => {
    const maya = await api.person();
    listed(maya);
    const ends = new Date(Date.now() + 365 * 86_400_000).toISOString();
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { discount: { id: FOUNDING, starts_at: new Date().toISOString(), ends_at: ends, type: 'recurring' } });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ founding: true, foundingEndsAt: new Date(ends) });
    const stubborn: BillingProvider = { ...provider, cancelNow: async (id) => ({ ...(await provider.subscription(id)), status: 'active' }) };
    expect(await deleteAccount(handle.db, networks, maya.email, { confirm: true, billing: stubborn })).toEqual({ kind: 'plan_not_ended', accountId: maya.accountId, reason: 'failed', world: 'sandbox' });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, maya.accountId))).toHaveLength(1);
  });

  it("reads Paddle's fields: trialing is active, a scheduled cancel is its end, and the price that is Builtiz's among several", () => {
    const prices = readPaddle(paddleEnv(stand), 'sandbox').prices;
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const read = readSubscription(
      {
        ...standInSubscription(PRICES.proYear, null),
        status: 'trialing',
        scheduled_change: { action: 'cancel', effective_at: at, resume_at: null },
        items: [
          { recurring: true, price: { id: paddleId('pri') } },
          { recurring: true, price: { id: PRICES.proYear } },
        ],
        discount: { id: FOUNDING, starts_at: at, ends_at: at, type: 'recurring' },
      },
      prices,
    );
    expect(read).toMatchObject({ status: 'active', endsAt: new Date(at), priceId: PRICES.proYear, discountId: FOUNDING, discountEndsAt: new Date(at) });
    expect(readSubscription({ ...standInSubscription(PRICES.proYear, null), scheduled_change: { action: 'pause', effective_at: at, resume_at: null } }, prices).endsAt).toBeNull();
  });

  it("reads the period's start, and when the plan stopped only while it is ended: the earlier of the pause and the cancel, else the state's time", () => {
    const prices = readPaddle(paddleEnv(stand), 'sandbox').prices;
    const base = standInSubscription(PRICES.builderMonth, null, { current_billing_period: { starts_at: '2026-12-20T10:00:00.000Z', ends_at: '2027-01-20T10:00:00.000Z' }, updated_at: '2026-12-25T00:00:00.000Z' });
    expect(readSubscription(base, prices)).toMatchObject({ currentPeriodStartsAt: new Date('2026-12-20T10:00:00.000Z'), currentPeriodEndsAt: new Date('2027-01-20T10:00:00.000Z'), stoppedAt: null });
    // A running plan has no stop, even if Paddle still holds an old pause time (a resume).
    expect(readSubscription({ ...base, paused_at: '2026-12-01T00:00:00.000Z' }, prices).stoppedAt).toBeNull();
    const ended = { ...base, current_billing_period: null };
    expect(readSubscription({ ...ended, status: 'paused', paused_at: '2026-12-22T08:00:00.000Z' }, prices)).toMatchObject({ currentPeriodStartsAt: null, stoppedAt: new Date('2026-12-22T08:00:00.000Z') });
    // Paused, then canceled while paused: the plan stopped at the pause.
    expect(readSubscription({ ...ended, status: 'canceled', paused_at: '2026-12-22T08:00:00.000Z', canceled_at: '2026-12-23T08:00:00.000Z' }, prices).stoppedAt).toEqual(new Date('2026-12-22T08:00:00.000Z'));
    expect(readSubscription({ ...ended, status: 'canceled', canceled_at: '2026-12-23T08:00:00.000Z' }, prices).stoppedAt).toEqual(new Date('2026-12-23T08:00:00.000Z'));
    expect(readSubscription({ ...ended, status: 'canceled' }, prices).stoppedAt).toEqual(new Date('2026-12-25T00:00:00.000Z'));
  });

  it('the job writes the period start; a pause then a cancel keeps the pause time; a resume empties it; Free counts from the stop', async () => {
    const maya = await api.person();
    listed(maya);
    const start = new Date(Math.floor(Date.now() / 1000) * 1000 - 5 * 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { current_billing_period: { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 86_400_000).toISOString() } });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const row = async () => (await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, sub.id)))[0]!;
    expect(await row()).toMatchObject({ currentPeriodStartsAt: start, stoppedAt: null });
    expect(await planOf(maya)).toMatchObject({ name: 'builder', monthFrom: start });
    const paused = new Date(Math.floor(Date.now() / 1000) * 1000 + 1000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'paused', current_billing_period: null, paused_at: paused.toISOString(), updated_at: new Date(Date.now() + 2000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.paused', sub.id)).id);
    expect(await row()).toMatchObject({ status: 'paused', stoppedAt: paused, currentPeriodStartsAt: null });
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', current_billing_period: null, paused_at: paused.toISOString(), canceled_at: new Date(Date.now() + 3000).toISOString(), updated_at: new Date(Date.now() + 4000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id);
    expect(await row()).toMatchObject({ status: 'canceled', stoppedAt: paused });
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: paused });
  });

  it("a pause time older than the running plan's stored state is stale (paused, resumed, canceled): the stop is the cancel's state, never the old pause", async () => {
    const maya = await api.person();
    listed(maya);
    const now = Math.floor(Date.now() / 1000) * 1000;
    const start = new Date(now - 5 * 86_400_000);
    const running = standInSubscription(PRICES.builderMonth, maya.accountId, { current_billing_period: { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 86_400_000).toISOString() }, updated_at: new Date(now - 86_400_000).toISOString() });
    stand.subscriptions.set(running.id, running);
    await workBillingEvent(deps, (await recorded('subscription.created', running.id)).id);
    // Paddle still holds a pause from before a resume (its docs say it should not): older than the running state stored.
    const canceledState = new Date(now + 2000);
    stand.subscriptions.set(running.id, { ...running, status: 'canceled', current_billing_period: null, paused_at: new Date(now - 60 * 86_400_000).toISOString(), canceled_at: new Date(now + 1000).toISOString(), updated_at: canceledState.toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.canceled', running.id)).id);
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, running.id)))[0]).toMatchObject({ status: 'canceled', stoppedAt: canceledState });
  });

  it('a resume empties the stop: the plan runs again from its new period', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'paused', current_billing_period: null, paused_at: new Date().toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.paused', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]!.stoppedAt).not.toBeNull();
    const resumed = new Date(Math.floor(Date.now() / 1000) * 1000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'active', current_billing_period: { starts_at: resumed.toISOString(), ends_at: new Date(resumed.getTime() + 30 * 86_400_000).toISOString() }, updated_at: new Date(Date.now() + 1000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.resumed', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ status: 'active', stoppedAt: null, currentPeriodStartsAt: resumed });
  });

  it('a renewal event reaches the settle: a waiting X post held in the old period goes back to waiting in the new one, once', async () => {
    const maya = await api.person();
    listed(maya);
    const now = Math.floor(Date.now() / 1000) * 1000;
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { current_billing_period: { starts_at: new Date(now - 20 * 86_400_000).toISOString(), ends_at: new Date(now + 10 * 86_400_000).toISOString() } });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'x', networkAccountId: 'x-maya', handle: 'maya' }).returning();
    for (let i = 0; i < 150; i += 1) {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `went ${i}`, publishAt: new Date(now - 2 * 86_400_000 - i * 60_000), socialAccountId: x!.id, network: 'x', status: 'posted' });
    }
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [waiting] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: 'in five days', publishAt: new Date(now + 5 * 86_400_000), socialAccountId: x!.id, network: 'x', status: 'scheduled' }).returning();
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 1 });
    expect((await handle.db.select().from(posts).where(eq(posts.id, waiting!.id)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    // Paddle renews early (a change of plan date): the new period started a minute ago, with none of the 150 in it.
    stand.subscriptions.set(sub.id, { ...sub, current_billing_period: { starts_at: new Date(now - 60_000).toISOString(), ends_at: new Date(now - 60_000 + 30 * 86_400_000).toISOString() }, updated_at: new Date(now + 1000).toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id)).toBe('applied');
    expect((await handle.db.select().from(posts).where(eq(posts.id, waiting!.id)))[0]).toMatchObject({ status: 'scheduled', problem: null });
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
  });

  it('the one-off fill reads each stored subscription from Paddle: the two new columns, or the whole state when newer; a dry run changes nothing', async () => {
    const maya = await api.person();
    const sam = await api.person();
    listed(maya);
    listed(sam);
    const now = Math.floor(Date.now() / 1000) * 1000;
    // Sam signed up before the plan: Free's month never starts before the sign-up.
    await handle.db.update(accounts).set({ createdAt: new Date(now - 40 * 86_400_000) }).where(eq(accounts.id, sam.accountId));
    // Maya's runs; written before migration 0027, so the period start is empty.
    const start = new Date(now - 5 * 86_400_000);
    const running = standInSubscription(PRICES.builderMonth, maya.accountId, { current_billing_period: { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 86_400_000).toISOString() } });
    stand.subscriptions.set(running.id, running);
    await workBillingEvent(deps, (await recorded('subscription.created', running.id)).id);
    // Sam's was canceled: the migration's stand-in stop is the time of the stored state, later than Paddle's cancel.
    const canceledAt = new Date(now - 3 * 86_400_000);
    const ended = standInSubscription(PRICES.builderMonth, sam.accountId, { status: 'canceled', current_billing_period: null, canceled_at: canceledAt.toISOString(), updated_at: new Date(now - 86_400_000).toISOString() });
    stand.subscriptions.set(ended.id, ended);
    await workBillingEvent(deps, (await recorded('subscription.canceled', ended.id)).id);
    await handle.db.update(subscriptions).set({ currentPeriodStartsAt: null, stoppedAt: null }).where(eq(subscriptions.providerSubscriptionId, running.id));
    await handle.db.update(subscriptions).set({ stoppedAt: new Date(now - 86_400_000) }).where(eq(subscriptions.providerSubscriptionId, ended.id));
    const row = async (id: string) => (await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, id)))[0]!;

    expect(await fillPlanMonths(deps, { confirm: false })).toEqual({ read: 2, filled: 2, applied: 0, unchanged: 0, failed: 0, settled: 0 });
    expect(await row(running.id)).toMatchObject({ currentPeriodStartsAt: null, stoppedAt: null });

    expect(await fillPlanMonths(deps, { confirm: true })).toEqual({ read: 2, filled: 2, applied: 0, unchanged: 0, failed: 0, settled: 2 });
    expect(await row(running.id)).toMatchObject({ currentPeriodStartsAt: start, stoppedAt: null });
    expect(await row(ended.id)).toMatchObject({ status: 'canceled', stoppedAt: canceledAt });
    expect(await planOf(sam)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: canceledAt });
    // Run again: nothing left to fill.
    expect(await fillPlanMonths(deps, { confirm: true })).toMatchObject({ read: 2, filled: 0, applied: 0, unchanged: 2 });

    // Paddle holds a newer state (a cancel the webhook never brought): it is written as the job writes it.
    const later = new Date(now + 5000);
    stand.subscriptions.set(running.id, { ...running, status: 'canceled', current_billing_period: null, canceled_at: later.toISOString(), updated_at: new Date(now + 6000).toISOString() });
    expect(await fillPlanMonths(deps, { confirm: true })).toMatchObject({ read: 2, filled: 0, applied: 1, unchanged: 1, failed: 0 });
    expect(await row(running.id)).toMatchObject({ status: 'canceled', stoppedAt: later });
  });

  it('the one-off fill keeps a stop the job kept: a pause, then a cancel, stays stopped at the pause', async () => {
    const maya = await api.person();
    listed(maya);
    const now = Math.floor(Date.now() / 1000) * 1000;
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const paused = new Date(now + 1000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'paused', current_billing_period: null, paused_at: paused.toISOString(), updated_at: new Date(now + 2000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.paused', sub.id)).id);
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', current_billing_period: null, paused_at: paused.toISOString(), canceled_at: new Date(now + 3000).toISOString(), updated_at: new Date(now + 4000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id);
    // Paddle says the cancel time; the job kept the pause's, and so does the fill, however often it runs.
    expect(await fillPlanMonths(deps, { confirm: true })).toEqual({ read: 1, filled: 0, applied: 0, unchanged: 1, failed: 0, settled: 0 });
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, sub.id)))[0]).toMatchObject({ status: 'canceled', stoppedAt: paused });
  });

  it("the one-off fill takes the pause's time over a later cancel's when the migration's stand-in is all the row has", async () => {
    const maya = await api.person();
    listed(maya);
    const now = Math.floor(Date.now() / 1000) * 1000;
    // Signed up before the plan: Free's month never starts before the sign-up.
    await handle.db.update(accounts).set({ createdAt: new Date(now - 40 * 86_400_000) }).where(eq(accounts.id, maya.accountId));
    const paused = new Date(now - 4 * 86_400_000);
    // Paused, then canceled while paused; the job saw only the cancel's state (before migration 0027).
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, paused_at: paused.toISOString(), canceled_at: new Date(now - 2 * 86_400_000).toISOString(), updated_at: new Date(now - 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id);
    // The migration's stand-in stop: the stored state's time.
    await handle.db.update(subscriptions).set({ stoppedAt: new Date(now - 86_400_000) }).where(eq(subscriptions.providerSubscriptionId, sub.id));
    expect(await fillPlanMonths(deps, { confirm: true })).toEqual({ read: 1, filled: 1, applied: 0, unchanged: 0, failed: 0, settled: 1 });
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, sub.id)))[0]).toMatchObject({ status: 'canceled', stoppedAt: paused });
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: paused });
  });

  it('the one-off fill counts only the rows it wrote: a webhook written while Paddle was asked wins, and the fill says so', async () => {
    const maya = await api.person();
    listed(maya);
    const now = Math.floor(Date.now() / 1000) * 1000;
    const start = new Date(now - 5 * 86_400_000);
    const running = standInSubscription(PRICES.builderMonth, maya.accountId, { current_billing_period: { starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 30 * 86_400_000).toISOString() } });
    stand.subscriptions.set(running.id, running);
    await workBillingEvent(deps, (await recorded('subscription.created', running.id)).id);
    await handle.db.update(subscriptions).set({ currentPeriodStartsAt: null }).where(eq(subscriptions.providerSubscriptionId, running.id));
    // While the fill asks Paddle, a webhook writes a newer state to the row: the fill's guarded write matches nothing.
    const racing: BillingDeps = {
      ...deps,
      provider: {
        ...deps.provider,
        subscription: async (id: string) => {
          const state = await deps.provider.subscription(id);
          await handle.db.update(subscriptions).set({ providerUpdatedAt: new Date(now + 60_000) }).where(eq(subscriptions.providerSubscriptionId, id));
          return state;
        },
      },
    };
    expect(await fillPlanMonths(racing, { confirm: true })).toEqual({ read: 1, filled: 0, applied: 0, unchanged: 1, failed: 0, settled: 0 });
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.providerSubscriptionId, running.id)))[0]).toMatchObject({ currentPeriodStartsAt: null });
  });

  it('a shared account is never deleted, and its plan is left alone', async () => {
    const maya = await api.person();
    const [other] = await handle.db.insert(authUsers).values({ email: `colleague-${paddleId('x')}@builtiz.test`, name: '' }).returning();
    await handle.db.insert(memberships).values({ userId: other!.id, accountId: maya.accountId });
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    listed(maya);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    expect((await deleteAccount(handle.db, networks, maya.email, { confirm: true, billing: provider })).kind).toBe('shared');
    expect(stand.subscriptions.get(sub.id)!.status).toBe('active');
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
  });

  // ---- After the second independent review (8 Dec) --------------------------------------------------------------

  it('what needs a person is reported: a second subscription to refund by hand, and one not canceled with no account', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    const second = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    stand.subscriptions.set(second.id, second);
    await workBillingEvent(deps, (await recorded('subscription.created', first.id)).id);
    expect(alarms).toEqual([]);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', second.id)).id)).toBe('refused');
    expect(alarms).toEqual(['BILLING_SECOND_SUBSCRIPTION']);
    alarms.length = 0;
    // Someone paying with no account: reported. A canceled one with no account: nothing to do, not reported.
    const nobody = standInSubscription(PRICES.builderMonth, null);
    stand.subscriptions.set(nobody.id, nobody);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', nobody.id)).id)).toBe('unmatched');
    expect(alarms).toEqual(['BILLING_UNMATCHED']);
    const ended = standInSubscription(PRICES.builderMonth, null, { status: 'canceled' });
    stand.subscriptions.set(ended.id, ended);
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', ended.id)).id)).toBe('unmatched');
    expect(alarms).toEqual(['BILLING_UNMATCHED']);
  });

  it('a refused duplicate cancellation reports a review, and logs no provider detail or false success', async () => {
    const maya = await api.person();
    listed(maya);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    const second = standInSubscription(PRICES.proMonth, maya.accountId);
    stand.subscriptions.set(first.id, first);
    stand.subscriptions.set(second.id, second);
    await workBillingEvent(deps, (await recorded('subscription.created', first.id)).id);
    expect(alarms).toEqual([]);

    const privateDetail = `provider reply https://private.example/${second.id}?token=private-value`;
    const cancelNow = vi.fn(async () => { throw new ProviderError('refused', privateDetail, 400); });
    const refused: BillingDeps = { ...deps, provider: { ...provider, cancelNow } };
    const lines: string[] = [];
    const recordLine = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); };
    const errors = vi.spyOn(console, 'error').mockImplementation(recordLine);
    const logs = vi.spyOn(console, 'log').mockImplementation(recordLine);
    try {
      expect(await workBillingEvent(refused, (await recorded('subscription.created', second.id)).id)).toBe('refused');
    } finally {
      errors.mockRestore();
      logs.mockRestore();
    }
    expect(cancelNow).toHaveBeenCalledExactlyOnceWith(second.id);
    expect(alarms).toEqual(['BILLING_SECOND_SUBSCRIPTION', 'BILLING_SET_ASIDE']);
    expect(lines).toContain('[billing] a second subscription needs attention at the provider. Verify cancellation and refund status');
    expect(lines).toContain('[billing] a payment event was set aside');
    expect(lines.join('\n')).not.toMatch(/was canceled|refund it by hand|private\.example|private-value/);
    expect(lines.join('\n')).not.toContain(second.id);
    expect(lines.join('\n')).not.toContain(first.id);
    expect(stand.subscriptions.get(first.id)!.status).toBe('active');
    expect(stand.subscriptions.get(second.id)!.status).toBe('active');
    expect(await handle.db.select().from(subscriptions).where(eq(subscriptions.accountId, maya.accountId)))
      .toMatchObject([{ providerSubscriptionId: first.id, status: 'active' }]);
  });

  it('the sweep reports an event stuck 2 hours once, and one stuck 4 days once, by age, however late the worker came', async () => {
    const seen: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
    const sweep = () => sweepBillingEvents(handle.db, queue, (code) => alarms.push(code), seen, deps.provider);
    const event = await recorded('subscription.created', paddleId('sub'));
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 0 });
    // Just under 2 hours its job is still given its time; just over, a person hears: a new payer has no plan yet.
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '119 minutes'` }).where(eq(billingEvents.id, event.id));
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 0 });
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '121 minutes'` }).where(eq(billingEvents.id, event.id));
    expect(await sweep()).toEqual({ requeued: 0, stuck: 1, abandoned: 0 });
    // A day and a half: outside the hourly window that queues it again, not reported a second time.
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '1 day' - interval '12 hours' - interval '30 minutes'` }).where(eq(billingEvents.id, event.id));
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 0 });
    expect(alarms).toEqual(['BILLING_EVENT_STUCK']);
    // Five days: the sweep no longer queues it; reported as abandoned, once.
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '5 days'` }).where(eq(billingEvents.id, event.id));
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 1 });
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 0 });
    expect(alarms).toEqual(['BILLING_EVENT_STUCK', 'BILLING_EVENT_ABANDONED']);
    // In the hourly window a day in: queued again, and a job already queued is not queued twice.
    const other = await recorded('subscription.created', paddleId('sub'));
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '1 day' - interval '1 minute'` }).where(eq(billingEvents.id, other.id));
    expect(await sweep()).toEqual({ requeued: 1, stuck: 1, abandoned: 0 });
    expect(await sweep()).toEqual({ requeued: 0, stuck: 0, abandoned: 0 });
  });

  it('billing sweeps only requeue and report events in the matching environment', async () => {
    const agedEvent = async (world: 'sandbox' | 'live', days: 1 | 5) => {
      const event = await recorded('subscription.created', paddleId('sub'), world);
      await handle.db.update(billingEvents)
        .set({ receivedAt: sql`now() - make_interval(days => ${days}, mins => 1)` })
        .where(eq(billingEvents.id, event.id));
      return event.id;
    };
    const sandbox = { retry: await agedEvent('sandbox', 1), abandoned: await agedEvent('sandbox', 5) };
    const live = { retry: await agedEvent('live', 1), abandoned: await agedEvent('live', 5) };
    const sandboxSeen: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
    const liveSeen: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
    const liveProvider = { ...deps.provider, env: 'live' as const };
    const report = (code: BillingAlarmCode) => { alarms.push(code); };

    expect(await stuckBillingEvents(handle.db, deps.provider)).toEqual([sandbox.retry]);
    expect(await stuckBillingEvents(handle.db, liveProvider)).toEqual([live.retry]);
    expect(await sweepBillingEvents(handle.db, queue, report, sandboxSeen, deps.provider))
      .toEqual({ requeued: 1, stuck: 1, abandoned: 1 });
    expect(sandboxSeen.stuck).toEqual(new Set([sandbox.retry]));
    expect(sandboxSeen.abandoned).toEqual(new Set([sandbox.abandoned]));
    expect(await queue.billingEventQueued(sandbox.retry)).toBe(true);
    expect(await queue.billingEventQueued(live.retry)).toBe(false);
    expect(alarms).toEqual(['BILLING_EVENT_ENVIRONMENT', 'BILLING_EVENT_STUCK', 'BILLING_EVENT_ABANDONED']);

    alarms.length = 0;
    expect(await sweepBillingEvents(handle.db, queue, report, liveSeen, liveProvider))
      .toEqual({ requeued: 1, stuck: 1, abandoned: 1 });
    expect(liveSeen.stuck).toEqual(new Set([live.retry]));
    expect(liveSeen.abandoned).toEqual(new Set([live.abandoned]));
    expect(await queue.billingEventQueued(live.retry)).toBe(true);
    expect(await queue.billingEventQueued(sandbox.abandoned)).toBe(false);
    expect(await queue.billingEventQueued(live.abandoned)).toBe(false);
    expect(alarms).toEqual(['BILLING_EVENT_ENVIRONMENT', 'BILLING_EVENT_STUCK', 'BILLING_EVENT_ABANDONED']);
  });

  it('retries a dropped environment alert and re-arms after the unmatched backlog clears', async () => {
    const seen: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
    const report = (code: BillingAlarmCode) => alarms.push(code) === 1 ? 'dropped' : undefined;
    const sweep = () => sweepBillingEvents(handle.db, queue, report, seen, deps.provider);
    const event = await recorded('subscription.created', paddleId('sub'), 'live');
    const age = async () => {
      await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '3 hours'` })
        .where(eq(billingEvents.id, event.id));
    };
    await age();
    await sweep();
    await sweep();
    await sweep();
    expect(alarms).toEqual(['BILLING_EVENT_ENVIRONMENT', 'BILLING_EVENT_ENVIRONMENT']);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now()` }).where(eq(billingEvents.id, event.id));
    await sweep();
    await age();
    await sweep();
    expect(alarms).toHaveLength(3);
    expect(alarms[2]).toBe('BILLING_EVENT_ENVIRONMENT');
    expect(await queue.billingEventQueued(event.id)).toBe(false);
  });

  it("a failed payment's 7 days start when Paddle says it failed, never earlier than the state before it", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    // The payment failed two days ago; its event is worked only now.
    const failed = new Date(Date.now() - 2 * 86_400_000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: failed.toISOString() });
    const [late] = await handle.db.insert(billingEvents).values({ provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due', occurredAt: failed, providerSubscriptionId: sub.id, detail: { kind: 'subscription' } }).returning();
    expect(await workBillingEvent(deps, late!.id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(failed);
    // An earlier past_due event worked later still moves it back to the earliest; a later one never moves it on.
    const earlier = new Date(failed.getTime() - 3_600_000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: new Date(failed.getTime() + 1000).toISOString() });
    const [first] = await handle.db.insert(billingEvents).values({ provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due', occurredAt: earlier, providerSubscriptionId: sub.id, detail: { kind: 'subscription' } }).returning();
    await workBillingEvent(deps, first!.id);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(earlier);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: new Date(failed.getTime() + 2000).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(earlier);
  });

  it("the failed payment's own event, worked after another event wrote the same state, still brings its time back", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const failed = new Date(Date.now() - 2 * 86_400_000);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: failed.toISOString() });
    // `subscription.updated` of the same change is worked first, today: it writes the time it read it.
    await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    const [own] = await handle.db.insert(billingEvents).values({ provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due', occurredAt: failed, providerSubscriptionId: sub.id, detail: { kind: 'subscription' } }).returning();
    expect(await workBillingEvent(deps, own!.id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(failed);
  });

  it.each(['equal', 'newer'] as const)('preserves current grace when a stale past_due event reads an %s provider state', async (version) => {
    const maya = await api.person();
    listed(maya);
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86_400_000);
    const active = daysAgo(3);
    const failed = daysAgo(1);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: active.toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: failed.toISOString() });
    const notice = async (occurredAt: Date) => {
      const [event] = await handle.db.insert(billingEvents).values({
        provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due',
        occurredAt, providerSubscriptionId: sub.id, detail: { kind: 'subscription' },
      }).returning();
      return workBillingEvent(deps, event!.id);
    };
    await notice(failed);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(failed);

    const freshRead = version === 'newer' ? new Date(failed.getTime() + 1000) : failed;
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: freshRead.toISOString() });
    await notice(daysAgo(31));
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({
      status: 'past_due', pastDueSince: failed, providerUpdatedAt: freshRead,
    });
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
  });

  it('preserves the second grace period after recovery and a delayed notice from the first failure', async () => {
    const maya = await api.person();
    listed(maya);
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: daysAgo(22).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const notice = async (occurredAt: Date) => {
      const [event] = await handle.db.insert(billingEvents).values({
        provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due',
        occurredAt, providerSubscriptionId: sub.id, detail: { kind: 'subscription' },
      }).returning();
      return workBillingEvent(deps, event!.id);
    };

    const firstFailure = daysAgo(21);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: firstFailure.toISOString() });
    await notice(firstFailure);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(firstFailure);

    stand.subscriptions.set(sub.id, { ...sub, status: 'active', updated_at: daysAgo(10).toISOString() });
    await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id);
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ status: 'active', pastDueSince: null });

    const secondFailure = daysAgo(1);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: secondFailure.toISOString() });
    await notice(secondFailure);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(secondFailure);
    await notice(firstFailure);
    expect((await handle.db.select().from(subscriptions))[0]!.pastDueSince).toEqual(secondFailure);
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
  });

  it('starts grace at the new provider snapshot when an ancient callback is the first notice of a failure', async () => {
    const maya = await api.person();
    listed(maya);
    const now = Date.now();
    const active = new Date(now - 30 * 86_400_000);
    const failed = new Date(now - 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: active.toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    stand.subscriptions.set(sub.id, { ...sub, status: 'past_due', updated_at: failed.toISOString() });
    const [old] = await handle.db.insert(billingEvents).values({
      provider: 'paddle', providerEnv: 'sandbox', eventId: paddleId('evt'), eventType: 'subscription.past_due',
      occurredAt: new Date(now - 32 * 86_400_000), providerSubscriptionId: sub.id, detail: { kind: 'subscription' },
    }).returning();
    await workBillingEvent(deps, old!.id);
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({
      status: 'past_due', pastDueSince: failed, providerUpdatedAt: failed,
    });
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
  });

  it('a retried refund keeps the renewed plan when the provider period changes during verification', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const periodEndsAt = new Date(sub.current_billing_period!.ends_at);
    const payment = standInTransaction(sub.id, '1500', periodEndsAt, [{ type: 'full', total: '1500' }]);
    stand.transactions.set(payment.id, payment);
    const event = await recorded('adjustment.updated', sub.id, 'sandbox', {
      kind: 'adjustment', action: 'refund', status: 'approved', type: 'full', transactionId: payment.id,
    });

    const failedRead = { ...deps, provider: { ...deps.provider, subscription: async () => {
      throw new ProviderError('retry', 'subscription read unavailable');
    } } };
    await expect(workBillingEvent(failedRead, event.id)).rejects.toMatchObject({ kind: 'retry' });

    const renewed = { ...deps, provider: { ...deps.provider, subscription: async (id: string) => {
      stand.subscriptions.set(id, { ...sub, current_billing_period: {
        starts_at: periodEndsAt.toISOString(),
        ends_at: new Date(periodEndsAt.getTime() + 30 * 86_400_000).toISOString(),
      } });
      return deps.provider.subscription(id);
    } } };
    expect(await workBillingEvent(renewed, event.id)).toBe('ignored');
    expect(stand.calls).not.toContain(`POST /subscriptions/${sub.id}/cancel`);
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: PLANS.builder });
  });

  it('refunds end the plan only when the running period is refunded in full: partials adding up do; a full refund of an older payment does not', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const refund = async (txn: ReturnType<typeof standInTransaction>, type: 'full' | 'partial') =>
      workBillingEvent(deps, (await recorded('adjustment.updated', sub.id, 'sandbox', { kind: 'adjustment', action: 'refund', status: 'approved', type, transactionId: txn.id })).id);
    // Last month's payment refunded in full: this month's still stands.
    const older = standInTransaction(sub.id, '1500', new Date(Date.now() - 86_400_000), [{ type: 'full', total: '1500' }]);
    stand.transactions.set(older.id, older);
    expect(await refund(older, 'full')).toBe('ignored');
    // This month's: 1,000 of 1,500 back, then the other 500.
    const current = standInTransaction(sub.id, '1500', new Date(Date.now() + 20 * 86_400_000), [{ type: 'partial', total: '1000' }, { type: 'partial', total: '200', status: 'pending_approval' }]);
    stand.transactions.set(current.id, current);
    expect(await refund(current, 'partial')).toBe('ignored');
    expect(stand.calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(0);
    current.adjustments.push({ id: paddleId('adj'), action: 'refund', status: 'approved', type: 'partial', transaction_id: current.id, totals: { total: '500' } });
    expect(await refund(current, 'partial')).toBe('applied');
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: expect.any(Date) });
  });

  it("on the sandbox, the sweep lists only the accounts plans apply to; live is refused at start-up until checkout exists", async () => {
    const maya = await api.person();
    const sam = await api.person();
    listed(maya);
    for (const person of [maya, sam]) {
      await handle.db.insert(subscriptions).values({ accountId: person.accountId, provider: 'paddle', providerEnv: 'sandbox', providerSubscriptionId: paddleId('sub'), providerCustomerId: paddleId('ctm'), plan: 'builder', billingInterval: 'month', status: 'past_due', pastDueSince: sql`now() - interval '9 days'`, providerUpdatedAt: new Date() });
      const [x] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'x', networkAccountId: `x-${person.accountId}`, handle: 'x' }).returning();
      const [d] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: person.accountId, draftId: d!.id, text: 'later', publishAt: new Date(Date.now() + 3_600_000), socialAccountId: x!.id, network: 'x', status: 'scheduled' });
    }
    expect(await graceEndedWithPostsWaiting(handle.db, deps.billing)).toEqual([maya.accountId]);
    expect(await graceEndedWithPostsWaiting(handle.db, readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on' })!)).toEqual([]);
    expect(() => readBilling({ BILLING: 'live', X_POST_CAPS: 'on', SENTRY_DSN: 'https://key@errors.example/1' })).toThrow('BILLING=live needs checkout enabled in this release. Use off or sandbox.');
  });

  it('on live, a subscription named only by its unsigned custom data is bound to no account, and reported; the sandbox binds it', async () => {
    const live = await startPaddleStandIn('live');
    const liveDeps: BillingDeps = { db: handle.db, queue, billing: billingFor('live'), provider: paddleProvider(readPaddle(paddleEnv(live), 'live')), alarm: (code) => alarms.push(code) };
    const maya = await api.person();
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    live.subscriptions.set(sub.id, sub);
    expect(await workBillingEvent(liveDeps, (await recorded('subscription.created', sub.id, 'live')).id)).toBe('unmatched');
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
    expect(alarms).toEqual(['BILLING_UNMATCHED']);
    // A checkout Builtiz's server recorded (pull request 4) binds it.
    const payment = await storedCheckout(live, maya.accountId, sub, 'live');
    expect(await workBillingEvent(liveDeps, (await recorded('subscription.created', sub.id, 'live', { kind: 'subscription', transactionId: payment.id })).id)).toBe('applied');
    expect((await handle.db.select().from(subscriptions))[0]).toMatchObject({ accountId: maya.accountId, providerEnv: 'live' });
    await live.close();
  });

  // ---- Every end of a plan limits all networks to Free (decided 8 Dec, widened 11 Dec) ------------------------

  /** Maya on Builder, with 20 posts next month on LinkedIn and Bluesky (alternating), all ahead. */
  /**
   * `month`: when the 20 posts start. By default two days ahead, so all 20 (over 19 hours) sit in the first Free month
   * after an end of the plan whatever the hour the test runs (each person's own month, 11 Dec 2026).
   */
  async function twentyAhead(month = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + 2 * 86_400_000)) {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const [li] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'linkedin', networkAccountId: 'li-maya', handle: 'maya' }).returning();
    const [sky] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'bluesky', networkAccountId: 'sky-maya', handle: 'maya' }).returning();
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      const on = i % 2 === 0 ? { socialAccountId: li!.id, network: 'linkedin' } : { socialAccountId: sky!.id, network: 'bluesky' };
      const [p] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `post ${i}`, publishAt: new Date(month.getTime() + i * 3_600_000), ...on, status: 'scheduled' }).returning();
      ids.push(p!.id);
    }
    const states = async () => {
      const rows = await handle.db.select({ id: posts.id, status: posts.status, problem: posts.problem }).from(posts).where(eq(posts.accountId, maya.accountId));
      return ids.map((id) => rows.find((row) => row.id === id)!);
    };
    const adjustment = async (action: 'refund' | 'chargeback') => {
      const payment = standInTransaction(sub.id, '1500', new Date(sub.current_billing_period!.ends_at), [{ type: 'full', total: '1500' }]);
      if (action === 'refund') stand.transactions.set(payment.id, payment);
      return recorded('adjustment.created', sub.id, 'sandbox', {
        kind: 'adjustment', action, status: 'approved', type: action === 'refund' ? 'full' : null,
        transactionId: action === 'refund' ? payment.id : null,
      });
    };
    return { maya, sub, ids, states, adjustment };
  }

  it("a full refund holds the other networks' posts past Free's 15 in a month and keeps the first 15; a plan taken again sends them", async () => {
    const { maya, states, adjustment } = await twentyAhead();
    expect(await workBillingEvent(deps, (await adjustment('refund')).id)).toBe('applied');
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: expect.any(Date) });
    const after = await states();
    expect(after.slice(0, 15).every((row) => row.status === 'scheduled')).toBe(true);
    expect(after.slice(15).every((row) => row.status === 'on_hold' && row.problem === 'needs_plan')).toBe(true);
    // The subscription's own canceled event, an ordinary settle on Free: the holds stay, nothing more is held.
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
    // A new plan: every one goes back to waiting, with its job.
    const again = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(again.id, again);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', again.id)).id)).toBe('applied');
    expect((await states()).every((row) => row.status === 'scheduled' && row.problem === null)).toBe(true);
  });

  it('an approved chargeback holds them the same way', async () => {
    const { states, adjustment } = await twentyAhead();
    expect(await workBillingEvent(deps, (await adjustment('chargeback')).id)).toBe('applied');
    expect((await states()).filter((row) => row.status === 'on_hold').length).toBe(5);
  });

  // Decided 11 Dec: every end of a plan limits all networks to Free, so one paid month cannot send a year of posts.
  it("an ordinary cancel holds the other networks' posts past Free's 15 the same way; a plan taken again sends them", async () => {
    const { maya, sub, states } = await twentyAhead();
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', updated_at: new Date(Date.now() + 1000).toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id)).toBe('applied');
    const after = await states();
    expect(after.slice(0, 15).every((row) => row.status === 'scheduled')).toBe(true);
    expect(after.slice(15).every((row) => row.status === 'on_hold' && row.problem === 'needs_plan')).toBe(true);
    const again = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(again.id, again);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', again.id)).id)).toBe('applied');
    expect((await states()).every((row) => row.status === 'scheduled' && row.problem === null)).toBe(true);
  });

  // Decided 11 Dec: Free starts when the plan ends, so posts sent under the plan earlier that month take none of Free's 15.
  it("posts sent under the plan before it ended take none of Free's 15 for the rest of that month", async () => {
    const soon = new Date();
    const { maya, sub, states } = await twentyAhead(new Date(Date.UTC(soon.getUTCFullYear(), soon.getUTCMonth() + 1, 2, 12)));
    const [li] = await handle.db.select({ id: socialAccounts.id }).from(socialAccounts).where(and(eq(socialAccounts.accountId, maya.accountId), eq(socialAccounts.network, 'linkedin')));
    const now = new Date();
    // The plan ends at midnight UTC on the 2nd of next month (a time ahead, so the test never depends on the hour); 15
    // went under it on the 1st, and the 20 waiting are later on the 2nd.
    const ended = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2));
    for (let i = 0; i < 15; i += 1) {
      const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: `went ${i}`, publishAt: new Date(ended.getTime() - 3_600_000), socialAccountId: li!.id, network: 'linkedin', status: 'posted' });
    }
    stand.subscriptions.set(sub.id, { ...sub, status: 'canceled', updated_at: ended.toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id)).toBe('applied');
    expect(await planOf(maya)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: ended });
    const after = await states();
    expect(after.slice(0, 15).every((row) => row.status === 'scheduled')).toBe(true);
    expect(after.slice(15).every((row) => row.status === 'on_hold' && row.problem === 'needs_plan')).toBe(true);
  });

  it('a pause holds them the same way', async () => {
    const { sub, states } = await twentyAhead();
    stand.subscriptions.set(sub.id, { ...sub, status: 'paused', updated_at: new Date(Date.now() + 1000).toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.paused', sub.id)).id)).toBe('applied');
    expect((await states()).filter((row) => row.status === 'on_hold').length).toBe(5);
  });

  it("a failed payment past its 7 days holds none of the other networks' posts: the plan still runs, only X waits", async () => {
    const { maya, states } = await twentyAhead();
    // Past due for 8 days: the worker's sweep settles the account (`graceEndedWithPostsWaiting`).
    await handle.db.update(subscriptions).set({ status: 'past_due', pastDueSince: sql`now() - interval '8 days'` }).where(eq(subscriptions.accountId, maya.accountId));
    await settlePlanPosts(deps, maya.accountId);
    expect(await planOf(maya)).toMatchObject({ name: 'builder', limits: { postsPerMonth: null, xPostsPerMonth: 0 } });
    expect((await states()).every((row) => row.status === 'scheduled')).toBe(true);
  });

  // ---- What is set aside is reported (exactly-once audit 13 Dec, finding 3; Register 13 Dec, 18) -------------------

  it('a price Builtiz does not sell on a new subscription is reported, not only logged; a canceled one needs nobody', async () => {
    const maya = await api.person();
    listed(maya);
    const unsold = standInSubscription(paddleId('pri'), maya.accountId);
    stand.subscriptions.set(unsold.id, unsold);
    expect(await workBillingEvent(deps, (await recorded('subscription.created', unsold.id)).id)).toBe('refused');
    expect(alarms).toEqual(['BILLING_SET_ASIDE']);
    alarms.length = 0;
    const ended = standInSubscription(paddleId('pri'), maya.accountId, { status: 'canceled' });
    stand.subscriptions.set(ended.id, ended);
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', ended.id)).id)).toBe('refused');
    expect(alarms).toEqual([]);
    expect(await handle.db.select().from(subscriptions)).toHaveLength(0);
  });

  it("a real event Paddle answers with a 404 or another refusal is reported; a simulated one, which Paddle never has, is not", async () => {
    const maya = await api.person();
    listed(maya);
    // A subscription Paddle does not have (a key of another Paddle account answers this for every event).
    expect(await workBillingEvent(deps, (await recorded('subscription.created', paddleId('sub'))).id)).toBe('refused');
    expect(alarms).toEqual(['BILLING_SET_ASIDE']);
    // Any other final refusal (a 400), for a subscription Paddle has.
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    stand.next.push(400);
    expect(await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id)).toBe('refused');
    expect(alarms).toEqual(['BILLING_SET_ASIDE', 'BILLING_SET_ASIDE']);
    // A refund whose payment Paddle does not have.
    const refund = { kind: 'adjustment', action: 'refund', status: 'approved', type: 'full', transactionId: paddleId('txn') };
    expect(await workBillingEvent(deps, (await recorded('adjustment.updated', sub.id, 'sandbox', refund)).id)).toBe('refused');
    expect(alarms).toHaveLength(3);
    alarms.length = 0;
    // Paddle's simulator names a sample subscription: set aside as its test expects, and nobody is called.
    const simulated = await received('subscription.created', standInSubscription(PRICES.builderMonth, maya.accountId), { eventId: `ntfsimevt_${paddleId('x').slice(2)}` });
    expect(await workBillingEvent(deps, simulated.id)).toBe('refused');
    expect(alarms).toEqual([]);
  });

  it('a known subscription moved to a price Builtiz does not sell keeps its plan and is reported once per change', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    stand.subscriptions.set(sub.id, { ...sub, items: [{ recurring: true, price: { id: paddleId('pri') } }], updated_at: new Date(Date.now() + 1000).toISOString() });
    expect(await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id)).toBe('applied');
    expect(alarms).toEqual(['BILLING_UNSOLD_PRICE']);
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    // The same state again (a second event of the same change): written already, not reported again.
    expect(await workBillingEvent(deps, (await recorded('subscription.updated', sub.id)).id)).toBe('applied');
    expect(alarms).toEqual(['BILLING_UNSOLD_PRICE']);
  });

  // ---- The sweep reads Paddle again (exactly-once audit 13 Dec, finding 2) ------------------------------------------

  const fresh = (): PlanCheckMemory => ({ checked: new Map(), unread: new Set(), unsettled: new Set(), failing: new Map(), keyRefused: false });
  /** A stored subscription, written as the job would have, for `sub` as Paddle held it then. */
  async function stored(person: TestPerson, sub: ReturnType<typeof standInSubscription>, over: { [K in keyof typeof subscriptions.$inferInsert]?: (typeof subscriptions.$inferInsert)[K] | SQL } = {}) {
    const [row] = await handle.db
      .insert(subscriptions)
      .values({
        accountId: person.accountId,
        provider: 'paddle',
        providerEnv: 'sandbox',
        providerSubscriptionId: sub.id,
        providerCustomerId: sub.customer_id,
        plan: 'builder',
        billingInterval: 'month',
        status: 'active',
        currentPeriodStartsAt: sql`now() - interval '32 days'`,
        currentPeriodEndsAt: sql`now() - interval '2 days'`,
        providerUpdatedAt: new Date(Date.now() - 32 * 86_400_000),
        ...over,
      })
      .returning();
    return row!;
  }
  async function xPostAhead(person: TestPerson) {
    const [x] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'x', networkAccountId: `x-${person.accountId}`, handle: 'maya' }).returning();
    const [d] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
    const [post] = await handle.db.insert(posts).values({ accountId: person.accountId, draftId: d!.id, text: 'on X later', publishAt: new Date(Date.now() + 3 * 3_600_000), socialAccountId: x!.id, network: 'x', status: 'scheduled' }).returning();
    return async () => (await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0]!;
  }

  it("a stored active plan a day past its period, whose cancel never arrived, is read from Paddle by the sweep: the person is on Free and X posts past it wait", async () => {
    const maya = await api.person();
    listed(maya);
    // Paddle canceled it two days ago; its webhook was lost.
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, canceled_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), updated_at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await stored(maya, sub);
    const post = await xPostAhead(maya);
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await planOf(maya)).toMatchObject({ name: 'free', limits: PLANS.free });
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    // A state hours old that no event brought: a webhook was lost, and a person should know.
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
  });

  it("a scheduled cancel whose date passed is read again, though its period is not a day over", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const seen = fresh();
    const row = await stored(maya, sub, { currentPeriodEndsAt: sql`now() - interval '59 minutes'`, endsAt: sql`now() - interval '59 minutes'` });
    // Read within the day already: only what is overdue is read again within it. Under an hour past its date the
    // cancel's own event still has its time to come.
    seen.checked.set(row.id, Date.now() - 2 * 3_600_000);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 0, applied: 0, failed: 0, unsettled: 0 });
    await handle.db.update(subscriptions).set({ endsAt: sql`now() - interval '61 minutes'` }).where(eq(subscriptions.id, row.id));
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
    // The commonest end of a plan: an event that never came for it is reported too.
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
  });

  it("a scheduled cancel's lost event is reported though Paddle's state is under an hour old: Paddle wrote it minutes after the date, and the sweep reads it an hour after", async () => {
    const maya = await api.person();
    listed(maya);
    // The date was 61 minutes ago; Paddle canceled 3 minutes after it, so its state is 58 minutes old.
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, updated_at: new Date(Date.now() - 58 * 60_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await stored(maya, sub, { currentPeriodEndsAt: sql`now() - interval '61 minutes'`, endsAt: sql`now() - interval '61 minutes'` });
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
  });

  it("a paused plan Paddle resumed, whose event never arrived, runs again: a payer is not left on Free, and held posts go back to waiting", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await stored(maya, sub, { status: 'paused', currentPeriodStartsAt: null, currentPeriodEndsAt: null, stoppedAt: sql`now() - interval '10 days'`, providerUpdatedAt: new Date(Date.now() - 10 * 86_400_000) });
    const post = await xPostAhead(maya);
    await settlePlanPosts(deps, maya.accountId);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await planOf(maya)).toMatchObject({ name: 'builder' });
    expect(await post()).toMatchObject({ status: 'scheduled', problem: null });
  });

  it('each plan still running is read once a day, an overdue one once an hour, the overdue first, a limited batch a sweep; ended ones and the other world never', async () => {
    const [maya, noor, omar, pia] = [await api.person(), await api.person(), await api.person(), await api.person()];
    listed(maya, noor, omar, pia);
    const current = standInSubscription(PRICES.builderMonth, maya.accountId);
    const overdue = standInSubscription(PRICES.builderMonth, noor.accountId, { current_billing_period: { starts_at: new Date(Date.now() - 32 * 86_400_000).toISOString(), ends_at: new Date(Date.now() - 2 * 86_400_000).toISOString() }, updated_at: new Date(Date.now() - 32 * 86_400_000).toISOString() });
    const ended = standInSubscription(PRICES.builderMonth, omar.accountId, { status: 'canceled' });
    const live = standInSubscription(PRICES.builderMonth, pia.accountId);
    for (const sub of [current, overdue, ended, live]) stand.subscriptions.set(sub.id, sub);
    const now = new Date();
    const rows = {
      current: await stored(maya, current, { currentPeriodStartsAt: now, currentPeriodEndsAt: new Date(now.getTime() + 30 * 86_400_000), providerUpdatedAt: new Date(current.updated_at) }),
      overdue: await stored(noor, overdue, { providerUpdatedAt: new Date(overdue.updated_at) }),
      ended: await stored(omar, ended, { status: 'canceled', providerUpdatedAt: new Date(ended.updated_at) }),
      live: await stored(pia, live, { providerEnv: 'live' }),
    };
    const reads = () => stand.calls.filter((call) => call.startsWith('GET /subscriptions/')).map((call) => call.slice('GET /subscriptions/'.length));
    const seen = fresh();
    // One a sweep: the overdue one first.
    expect(await reconcilePlans(deps, seen, { limit: 1 })).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(reads()).toEqual([overdue.id]);
    expect(await reconcilePlans(deps, seen, { limit: 1 })).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(reads()).toEqual([overdue.id, current.id]);
    // Both read: nothing more this hour, and Paddle said the same as stored, so nobody is called.
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 0, applied: 0, failed: 0, unsettled: 0 });
    expect(alarms).toEqual([]);
    // 61 minutes on: only the overdue one. 25 hours on: both.
    for (const id of [rows.current.id, rows.overdue.id]) seen.checked.set(id, Date.now() - 61 * 60_000);
    stand.calls.length = 0;
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(reads()).toEqual([overdue.id]);
    for (const id of [rows.current.id, rows.overdue.id]) seen.checked.set(id, Date.now() - 25 * 3_600_000);
    stand.calls.length = 0;
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 2, applied: 0, failed: 0, unsettled: 0 });
    expect(reads().sort()).toEqual([overdue.id, current.id].sort());
    // A row that ended is forgotten, so the memory does not grow for good.
    await handle.db.update(subscriptions).set({ status: 'canceled' }).where(eq(subscriptions.id, rows.current.id));
    seen.checked.set(rows.overdue.id, Date.now());
    await reconcilePlans(deps, seen);
    expect([...seen.checked.keys()]).toEqual([rows.overdue.id]);
    // The canceled row and the other world's were never asked for.
    expect(stand.calls.some((call) => call.includes(ended.id) || call.includes(live.id))).toBe(false);
  });

  it('the edges: a period 23 hours past is not overdue and 25 hours is; read 59 minutes ago is not due and 61 is; a state 59 minutes old is quiet and 61 reported', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const row = await stored(maya, sub, { currentPeriodEndsAt: sql`now() - interval '23 hours'`, providerUpdatedAt: new Date(sub.updated_at) });
    const seen = fresh();
    const readAfter = async (minutes: number) => {
      seen.checked.set(row.id, Date.now() - minutes * 60_000);
      return (await reconcilePlans(deps, seen)).read;
    };
    // Not overdue: once a day.
    expect(await readAfter(61)).toBe(0);
    expect(await readAfter(23 * 60 + 59)).toBe(0);
    expect(await readAfter(24 * 60 + 1)).toBe(1);
    // Overdue: once an hour.
    await handle.db.update(subscriptions).set({ currentPeriodEndsAt: sql`now() - interval '25 hours'` }).where(eq(subscriptions.id, row.id));
    expect(await readAfter(59)).toBe(0);
    expect(await readAfter(61)).toBe(1);
    expect(alarms).toEqual([]);
    // A newer state 59 minutes old: written, quiet. One 61 minutes old: reported.
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await handle.db.update(subscriptions).set({ providerUpdatedAt: at(3 * 60) }).where(eq(subscriptions.id, row.id));
    stand.subscriptions.set(sub.id, { ...sub, updated_at: at(59).toISOString() });
    expect(await readAfter(61)).toBe(1);
    expect(alarms).toEqual([]);
    await handle.db.update(subscriptions).set({ providerUpdatedAt: at(3 * 60) }).where(eq(subscriptions.id, row.id));
    stand.subscriptions.set(sub.id, { ...sub, updated_at: at(61).toISOString() });
    // (The state just written has a period ahead, so the row is read once a day again.)
    expect(await readAfter(25 * 60)).toBe(1);
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
  });

  it("a failed payment the sweep finds starts its 7 days when Paddle's state says, not when the sweep read it", async () => {
    const maya = await api.person();
    listed(maya);
    const failed = new Date(Math.floor(Date.now() / 1000) * 1000 - 3 * 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'past_due', updated_at: failed.toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const row = await stored(maya, sub);
    await reconcilePlans(deps, fresh());
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({ status: 'past_due', pastDueSince: failed });
  });

  it('a plan Paddle keeps failing to show is reported after 6 hours of tries; one row failing does not stop the others, but Paddle unreachable or limiting ends the sweep\'s reads', async () => {
    const [maya, noor] = [await api.person(), await api.person()];
    listed(maya, noor);
    const first = standInSubscription(PRICES.builderMonth, maya.accountId);
    const second = standInSubscription(PRICES.builderMonth, noor.accountId);
    stand.subscriptions.set(first.id, first);
    stand.subscriptions.set(second.id, second);
    const rows = [await stored(maya, first, { providerUpdatedAt: new Date(first.updated_at) }), await stored(noor, second, { providerUpdatedAt: new Date(Date.parse(second.updated_at) + 1) })];
    const seen = fresh();
    // A 500 for the first: the second is still read.
    stand.next.push(500);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 2, applied: 0, failed: 1, unsettled: 0 });
    expect(alarms).toEqual([]);
    expect(seen.failing.has(rows[0]!.id)).toBe(true);
    // A minute under 6 hours: not yet.
    seen.failing.set(rows[0]!.id, Date.now() - 6 * 3_600_000 + 60_000);
    stand.next.push(500);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual([]);
    // Still failing 6 hours on: reported, once.
    seen.failing.set(rows[0]!.id, Date.now() - 6 * 3_600_000 - 60_000);
    stand.next.push(500);
    await reconcilePlans(deps, seen);
    stand.next.push(500);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ']);
    // Read at last: forgotten.
    await reconcilePlans(deps, seen);
    expect(seen.failing.size).toBe(0);
    expect(seen.unread.size).toBe(0);
    // Limited (429), or not reachable at all: the other rows are not asked for in this sweep.
    for (const id of seen.checked.keys()) seen.checked.delete(id);
    stand.calls.length = 0;
    stand.next.push(429);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(stand.calls).toHaveLength(1);
    let asked = 0;
    const unreachable: BillingDeps = { ...deps, provider: { ...provider, subscription: async () => { asked += 1; throw new ProviderError('retry', 'paddle GET unreachable: TimeoutError'); } } };
    expect(await reconcilePlans(unreachable, fresh())).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(asked).toBe(1);
  });

  it("the alarm and the count come from the sweep's own write: a state an event's job wrote first is neither, and a write that fails is neither", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const row = await stored(maya, sub);
    // Each order by itself first. The job wrote first: the sweep writes nothing, counts nothing, reports nothing.
    const reset = () => handle.db.update(subscriptions).set({ status: 'active', providerUpdatedAt: new Date(Date.now() - 86_400_000) }).where(eq(subscriptions.id, row.id));
    await reset();
    alarms.length = 0;
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id)).toBe('applied');
    expect(await reconcilePlans(deps, fresh())).toMatchObject({ read: 0, applied: 0, failed: 0, unsettled: 0 });
    expect(alarms).toEqual([]);
    // The sweep wrote first: it counts and reports, once; the late job after it reports nothing more.
    await reset();
    expect(await reconcilePlans(deps, fresh())).toMatchObject({ read: 1, applied: 1 });
    await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id);
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
    // The race itself: the late event's job and the sweep have both read the same state from Paddle before either
    // writes it. One write wins; the sweep counts and reports only if the write was its own.
    for (let round = 0; round < 4; round += 1) {
      await handle.db.update(subscriptions).set({ status: 'active', providerUpdatedAt: new Date(Date.now() - 86_400_000) }).where(eq(subscriptions.id, row.id));
      alarms.length = 0;
      let reads = 0;
      let both!: () => void;
      const bothRead = new Promise<void>((resolve) => (both = resolve));
      const raced: BillingDeps = { ...deps, provider: { ...provider, subscription: async (id) => {
        const state = await provider.subscription(id);
        if ((reads += 1) === 2) both();
        await bothRead;
        return state;
      } } };
      const event = await recorded('subscription.canceled', sub.id);
      const [tally, outcome] = await Promise.all([reconcilePlans(raced, fresh()), workBillingEvent(raced, event.id)]);
      expect(reads).toBe(2);
      expect(tally).toMatchObject({ read: 1, failed: 0, unsettled: 0 });
      // One of the two wrote it. The sweep's count says whether it was the sweep; the job's answer does not say: a
      // job that reads the row after the sweep's write committed finds the same state stored and answers `applied`
      // too (an equal state writes nothing), and one that lost the write itself answers `older`.
      expect([0, 1]).toContain(tally.applied);
      expect(tally.applied === 1 ? ['applied', 'older'] : ['applied']).toContain(outcome);
      expect(alarms).toEqual(tally.applied === 1 ? ['BILLING_EVENT_MISSED'] : []);
      expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({ status: 'canceled' });
    }
    // A write that fails (the plan's row held by another change past the lock's wait) is neither.
    await handle.db.update(subscriptions).set({ status: 'active', providerUpdatedAt: new Date(Date.now() - 86_400_000) }).where(eq(subscriptions.id, row.id));
    alarms.length = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await inTransaction(handle.db, async ({ db: tx }) => {
        await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.id, row.id)).for('update');
        expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 1 });
      });
    } finally {
      errors.mockRestore();
    }
    expect(alarms).toEqual([]);
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({ status: 'active' });
  }, 30_000);

  it('keeps a refused plan read free of provider detail and leaves the stored plan for recovery', async () => {
    const maya = await api.person();
    listed(maya);
    const gone = standInSubscription(PRICES.builderMonth, maya.accountId);
    const row = await stored(maya, gone);
    const privateDetail = `provider reply https://private.example/${gone.id}?token=private-value`;
    const refused: BillingDeps = {
      ...deps,
      provider: {
        ...provider,
        subscription: async () => {
          throw new ProviderError('refused', privateDetail, 400);
        },
      },
    };
    const lines: string[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      expect(await reconcilePlans(refused, fresh())).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    } finally {
      errors.mockRestore();
    }
    expect(lines).toContain('[billing] a stored plan could not be read from the provider; it stays as stored');
    expect(lines.join('\n')).not.toContain(privateDetail);
    expect(lines.join('\n')).not.toContain(gone.id);
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ']);
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({
      status: 'active',
      providerSubscriptionId: gone.id,
    });
  });

  it('an alarm the per-minute limit did not send is not remembered as said: the sweep says it again', async () => {
    const maya = await api.person();
    listed(maya);
    const gone = standInSubscription(PRICES.builderMonth, maya.accountId);
    const row = await stored(maya, gone);
    const answers: Array<'dropped' | undefined> = ['dropped', undefined];
    const limited: BillingDeps = { ...deps, alarm: (code) => { alarms.push(code); return answers.shift(); } };
    // Paddle does not have the plan: not sent the first time, so asked and said again the next sweep, then once.
    const seen = fresh();
    for (let sweep = 0; sweep < 3; sweep += 1) await reconcilePlans(limited, seen);
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ', 'BILLING_PLAN_NOT_READ']);
    expect(seen.checked.has(row.id)).toBe(true);
    // A refused key.
    alarms.length = 0;
    answers.push('dropped', undefined);
    const key = fresh();
    for (let sweep = 0; sweep < 3; sweep += 1) {
      stand.next.push(401);
      await reconcilePlans(limited, key);
    }
    expect(alarms).toEqual(['BILLING_KEY_REFUSED', 'BILLING_KEY_REFUSED']);
    // Paddle failing for 6 hours.
    alarms.length = 0;
    answers.push('dropped', undefined);
    const failing = fresh();
    failing.failing.set(row.id, Date.now() - 6 * 3_600_000 - 60_000);
    for (let sweep = 0; sweep < 3; sweep += 1) {
      stand.next.push(500);
      await reconcilePlans(limited, failing);
    }
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ', 'BILLING_PLAN_NOT_READ']);
    // A stuck event, and an abandoned one.
    alarms.length = 0;
    answers.push('dropped', undefined);
    const events: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
    const sweepEvents = () => sweepBillingEvents(handle.db, queue, limited.alarm!, events, limited.provider);
    const event = await recorded('subscription.created', paddleId('sub'));
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '121 minutes'` }).where(eq(billingEvents.id, event.id));
    for (let sweep = 0; sweep < 3; sweep += 1) await sweepEvents();
    expect(alarms).toEqual(['BILLING_EVENT_STUCK', 'BILLING_EVENT_STUCK']);
    alarms.length = 0;
    answers.push('dropped', undefined);
    await handle.db.update(billingEvents).set({ receivedAt: sql`now() - interval '5 days'` }).where(eq(billingEvents.id, event.id));
    for (let sweep = 0; sweep < 3; sweep += 1) await sweepEvents();
    expect(alarms).toEqual(['BILLING_EVENT_ABANDONED', 'BILLING_EVENT_ABANDONED']);
  });

  it('a settle that fails for a reason of its own after the write still reports the lost event, and the account is settled the next sweep', async () => {
    const { post } = await lostCancel();
    const seen = fresh();
    let broken = true;
    const failing: BillingDeps = { ...deps, billing: { ...deps.billing, planOf: async (db, accountId) => {
      if (broken) throw new Error('the plan could not be read');
      return deps.billing.planOf(db, accountId);
    } } };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await reconcilePlans(failing, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 1 });
      expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
      // Still owed a sweep later: counted again, so the worker's log line keeps saying it.
      expect(await reconcilePlans(failing, seen)).toMatchObject({ unsettled: 1 });
      broken = false;
      expect(await reconcilePlans(failing, seen)).toMatchObject({ unsettled: 0 });
    } finally {
      errors.mockRestore();
    }
    expect(seen.unsettled.size).toBe(0);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
  });

  it("the sweep's reads stop once they have taken their time, so slow answers cannot hold the sweep past its own", async () => {
    const people = [await api.person(), await api.person(), await api.person()];
    listed(...people);
    for (const person of people) {
      const sub = standInSubscription(PRICES.builderMonth, person.accountId);
      stand.subscriptions.set(sub.id, sub);
      await stored(person, sub, { providerUpdatedAt: new Date(sub.updated_at) });
    }
    const slow: BillingDeps = { ...deps, provider: { ...provider, subscription: async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return provider.subscription(id);
    } } };
    const seen = fresh();
    // Each read takes longer than the time given: one read a sweep, never none, and the rest in later sweeps.
    for (const left of [1, 1, 1, 0]) expect((await reconcilePlans(slow, seen, { budgetMs: 10 })).read).toBe(left);
    // With time enough, all in one sweep.
    expect((await reconcilePlans(slow, fresh())).read).toBe(3);
  });

  it('a refused key is reported once by the sweep, not every 5 minutes, and again after it worked in between', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await stored(maya, sub, { providerUpdatedAt: new Date(sub.updated_at) });
    const seen = fresh();
    for (const status of [401, 403]) {
      stand.next.push(status);
      await reconcilePlans(deps, seen);
    }
    expect(alarms).toEqual(['BILLING_KEY_REFUSED']);
    await reconcilePlans(deps, seen);
    seen.checked.clear();
    stand.next.push(401);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_KEY_REFUSED', 'BILLING_KEY_REFUSED']);
  });

  it('a newer state only minutes old is written without calling anyone: its own event is still on its way', async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.proMonth, maya.accountId, { updated_at: new Date(Date.now() - 5 * 60_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    await stored(maya, sub, { currentPeriodStartsAt: sql`now() - interval '2 days'`, currentPeriodEndsAt: sql`now() + interval '28 days'`, providerUpdatedAt: new Date(Date.now() - 2 * 86_400_000) });
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await planOf(maya)).toMatchObject({ name: 'pro' });
    expect(alarms).toEqual([]);
  });

  it("Paddle not having a stored plan is reported once and changes nothing; Paddle down is read again the next sweep; a refused key stops the sweep's reads", async () => {
    const [maya, noor] = [await api.person(), await api.person()];
    listed(maya, noor);
    const gone = standInSubscription(PRICES.builderMonth, maya.accountId);
    const row = await stored(maya, gone);
    const seen = fresh();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ']);
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({ status: 'active' });
    // An hour on it is asked again, and reported once per worker process.
    seen.checked.set(row.id, Date.now() - 61 * 60_000);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(alarms).toEqual(['BILLING_PLAN_NOT_READ']);
    // Paddle has it again, and down: not counted as read, so the next sweep asks again.
    stand.subscriptions.set(gone.id, { ...gone, status: 'canceled', current_billing_period: null, updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    seen.checked.clear();
    stand.next.push(500);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(seen.checked.size).toBe(0);
    alarms.length = 0;
    // A refused key: reported, and the second plan is not asked for with it.
    const other = standInSubscription(PRICES.builderMonth, noor.accountId);
    stand.subscriptions.set(other.id, other);
    await stored(noor, other, { providerUpdatedAt: new Date(other.updated_at) });
    stand.next.push(401);
    stand.calls.length = 0;
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(alarms).toEqual(['BILLING_KEY_REFUSED']);
    expect(stand.calls).toHaveLength(1);
    // The key works again: both are read, the canceled one applied, and what was unread is forgotten.
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 2, applied: 1, failed: 0, unsettled: 0 });
    expect(seen.unread.size).toBe(0);
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
  });


  // ---- A refund or chargeback whose event never arrived (13 Dec 2026) ----------------------------------------------

  /** A stored active plan Paddle still runs, read today's first time, with an X post waiting ahead. */
  async function running() {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    const row = await stored(maya, sub, { providerUpdatedAt: new Date(sub.updated_at) });
    const post = await xPostAhead(maya);
    const status = async () => (await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]!.status;
    const cancels = () => stand.calls.filter((call) => call.endsWith('/cancel')).length;
    return { maya, sub, row, post, status, cancels };
  }

  it('does not rebind or cancel a subscription during reconciliation when the customer differs', async () => {
    const { sub, row, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    stand.subscriptions.set(sub.id, { ...sub, customer_id: paddleId('ctm'), updated_at: new Date(Date.now() + 1000).toISOString() });

    await reconcilePlans(deps, fresh());
    expect(cancels()).toBe(0);
    expect(await status()).toBe('active');
    const [stillBound] = await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id));
    expect(stillBound?.providerCustomerId).toBe(sub.customer_id);
  });

  it("an approved chargeback whose event never arrived is found by the sweep's read of Paddle's adjustments: the plan ends at Paddle and here, and a person hears", async () => {
    const { maya, sub, post, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    // Asked for this subscription's approved refunds and chargebacks only, the most Paddle gives in one answer.
    expect(stand.adjustmentQueries).toEqual([new URLSearchParams({ subscription_id: sub.id, action: 'refund,chargeback', status: 'approved', per_page: '50' }).toString()]);
    expect(await status()).toBe('canceled');
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(cancels()).toBe(1);
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    // Canceled now: not read again, and nothing is said twice.
    seen.checked.clear();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 0, applied: 0, failed: 0, unsettled: 0 });
    expect(cancels()).toBe(1);
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
  });

  it('verifies the customer again if the provider state changes while reading adjustments', async () => {
    const { sub, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const changedDuringRead: BillingDeps = { ...deps, provider: { ...provider, adjustments: async (id) => {
      const adjustments = await provider.adjustments(id);
      stand.subscriptions.set(sub.id, { ...sub, customer_id: paddleId('ctm') });
      return adjustments;
    } } };
    expect(await reconcilePlans(changedDuringRead, fresh())).toMatchObject({ failed: 1 });
    expect(cancels()).toBe(0);
    expect(await status()).toBe('active');
    expect(alarms).not.toContain('BILLING_REFUND_MISSED');
  });

  it.each(['customer_id', 'id'] as const)('does not report a recovered refund when the canceled state has a different %s', async (field) => {
    const { sub, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    const lost: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async (id) => {
      await provider.cancelNow(id);
      throw new ProviderError('retry', 'paddle POST unreachable: TimeoutError');
    } } };
    expect(await reconcilePlans(lost, seen)).toMatchObject({ failed: 1 });
    const canceled = stand.subscriptions.get(sub.id)!;
    expect(canceled.status).toBe('canceled');
    stand.subscriptions.set(sub.id, { ...canceled, [field]: paddleId(field === 'id' ? 'sub' : 'ctm') });

    seen.checked.clear();
    await reconcilePlans(deps, seen);
    expect(alarms).not.toContain('BILLING_REFUND_MISSED');
    expect(await status()).toBe('active');
    expect(cancels()).toBe(1);

    // Once the correct provider state is available, the original cancellation can still be recovered.
    stand.subscriptions.set(sub.id, canceled);
    seen.checked.clear();
    await reconcilePlans(deps, seen);
    expect(alarms.filter((code) => code === 'BILLING_REFUND_MISSED')).toHaveLength(1);
    expect(await status()).toBe('canceled');
    expect(cancels()).toBe(1);
  });

  it("a cancel that landed at Paddle while its answer and the read after it were lost is still said as a missed refund, once, when a later sweep finds the plan ended", async () => {
    const { maya, sub, post, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    // The cancel reaches Paddle; its answer times out, and so does the read that would have said it landed.
    const lost: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async (id) => {
      await provider.cancelNow(id);
      throw new ProviderError('retry', 'paddle POST unreachable: TimeoutError');
    } } };
    expect(await reconcilePlans(lost, seen)).toMatchObject({ read: 1, applied: 0, failed: 1 });
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(await status()).toBe('active');
    expect(alarms).toEqual([]);
    // The next read finds it canceled: written as any cancel, and the refund behind it is said.
    seen.checked.clear();
    await reconcilePlans(deps, seen);
    expect(await status()).toBe('canceled');
    expect(await planOf(maya)).toMatchObject({ name: 'free' });
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(cancels()).toBe(1);
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    seen.checked.clear();
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
  });

  it("the same when Paddle's own cancel event writes the plan ended before the sweep reads it again: the refund is still said, once", async () => {
    const { sub, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    const lost: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async (id) => {
      await provider.cancelNow(id);
      throw new ProviderError('retry', 'paddle POST unreachable: TimeoutError');
    } } };
    expect(await reconcilePlans(lost, seen)).toMatchObject({ read: 1, applied: 0, failed: 1 });
    expect(alarms).toEqual([]);
    // The cancel landed, so Paddle sends its event, and the event's job writes the row: the sweep no longer reads it.
    expect(await workBillingEvent(deps, (await recorded('subscription.canceled', sub.id)).id)).toBe('applied');
    expect(await status()).toBe('canceled');
    expect(alarms).toEqual([]);
    seen.checked.clear();
    expect(await reconcilePlans(deps, seen)).toMatchObject({ read: 0 });
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    await reconcilePlans(deps, seen);
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    expect(cancels()).toBe(1);
  });

  it("a lost refund ends the plan by the event job's own rule: the running period paid back in full, by one refund or by partials; an older payment's refund, a pending one, a credit and a reversed chargeback do not", async () => {
    const { sub, status, cancels } = await running();
    const older = standInTransaction(sub.id, '1500', new Date(Date.now() - 86_400_000), [{ type: 'full', total: '1500' }]);
    const current = standInTransaction(sub.id, '1500', new Date(Date.now() + 20 * 86_400_000), [{ type: 'partial', total: '1000' }]);
    stand.transactions.set(older.id, older);
    stand.transactions.set(current.id, current);
    stand.adjustments.push(
      standInAdjustment(sub.id, 'refund', { transaction_id: older.id }),
      standInAdjustment(sub.id, 'refund', { transaction_id: current.id, type: 'partial', totals: { total: '1000' } }),
      standInAdjustment(sub.id, 'refund', { transaction_id: current.id, type: 'partial', totals: { total: '500' }, status: 'pending_approval' }),
      standInAdjustment(sub.id, 'credit', { transaction_id: current.id }),
      standInAdjustment(sub.id, 'chargeback', { transaction_id: current.id, status: 'reversed' }),
    );
    // Paddle ignoring the filters changes nothing: each item is checked here too.
    for (const ignores of [false, true]) {
      stand.ignoresFilters = ignores;
      stand.calls.length = 0;
      expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
      // Each payment is read once, however many of its refunds are listed.
      expect(stand.calls.filter((call) => call.includes('/transactions/')).sort()).toEqual([`GET /transactions/${older.id}`, `GET /transactions/${current.id}`].sort());
    }
    stand.ignoresFilters = false;
    expect(await status()).toBe('active');
    expect(cancels()).toBe(0);
    expect(alarms).toEqual([]);
    // The other 500 is approved: the period is paid back in full.
    stand.adjustments[2]!.status = 'approved';
    current.adjustments.push({ id: paddleId('adj'), action: 'refund', status: 'approved', type: 'partial', transaction_id: current.id, totals: { total: '500' } });
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await status()).toBe('canceled');
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
  });

  it('a lost refund keeps the renewed plan when a fresh read shows a later period', async () => {
    const { sub, status, cancels } = await running();
    const periodEndsAt = new Date(sub.current_billing_period!.ends_at);
    const payment = standInTransaction(sub.id, '1500', periodEndsAt, [{ type: 'full', total: '1500' }]);
    stand.transactions.set(payment.id, payment);
    stand.adjustments.push(standInAdjustment(sub.id, 'refund', { transaction_id: payment.id }));
    const renewed = { ...deps, provider: { ...provider, transaction: async (id: string) => {
      const result = await provider.transaction(id);
      stand.subscriptions.set(sub.id, { ...sub, current_billing_period: {
        starts_at: periodEndsAt.toISOString(),
        ends_at: new Date(periodEndsAt.getTime() + 30 * 86_400_000).toISOString(),
      } });
      return result;
    } } };
    expect(await reconcilePlans(renewed, fresh())).toMatchObject({ failed: 0 });
    expect(cancels()).toBe(0);
    expect(await status()).toBe('active');
    expect(alarms).not.toContain('BILLING_REFUND_MISSED');
  });

  it('the sweep flags unreadable refund payment IDs once and keeps the plan active', async () => {
    const { sub, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'refund', { transaction_id: 'not an id' }), standInAdjustment(sub.id, 'refund', { transaction_id: '' }));
    const seen = fresh();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    seen.checked.clear();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(await status()).toBe('active');
    expect(cancels()).toBe(0);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);

    // One unreadable refund must not block a separately verified current-period refund.
    seen.checked.clear();
    const payment = standInTransaction(sub.id, '1500', new Date(sub.current_billing_period!.ends_at), [{ type: 'full', total: '1500' }]);
    stand.transactions.set(payment.id, payment);
    stand.adjustments.push(standInAdjustment(sub.id, 'refund', { transaction_id: payment.id }));
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(cancels()).toBe(1);
  });

  it('an unreadable old refund does not delay an early recheck for a recent adjustment', async () => {
    const { sub, row, status, cancels } = await running();
    const recent = standInAdjustment(sub.id, 'chargeback', { updated_at: new Date(Date.now() - 59 * 60_000).toISOString() });
    stand.adjustments.push(standInAdjustment(sub.id, 'refund', { transaction_id: '' }), recent);
    const seen = fresh();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    expect(seen.soon?.has(row.id)).toBe(true);
    expect(await status()).toBe('active');
    expect(cancels()).toBe(0);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
    expect(await reconcilePlans(deps, seen)).toMatchObject({ read: 0 });

    // Let the adjustment age past its webhook window and the scheduled early recheck become due.
    seen.checked.set(row.id, seen.checked.get(row.id)! - 61 * 60_000);
    recent.updated_at = new Date(Date.now() - 61 * 60_000).toISOString();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await status()).toBe('canceled');
    expect(cancels()).toBe(1);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ', 'BILLING_REFUND_MISSED']);
  });

  it("another subscription's chargeback in the answer (a filter Paddle ignored), or one naming no subscription, never ends this plan", async () => {
    const { sub, status, cancels } = await running();
    stand.ignoresFilters = true;
    stand.adjustments.push(standInAdjustment(paddleId('sub'), 'chargeback'), standInAdjustment(null, 'chargeback'));
    expect(await reconcilePlans(deps, fresh())).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(await status()).toBe('active');
    expect(cancels()).toBe(0);
    expect(stand.subscriptions.get(sub.id)!.status).toBe('active');
    expect(alarms).toEqual([]);
  });

  it('a chargeback approved under an hour ago is left to its own event; just over an hour, the sweep ends the plan', async () => {
    const { sub, row, status } = await running();
    const chargeback = standInAdjustment(sub.id, 'chargeback', { updated_at: new Date(Date.now() - 59 * 60_000).toISOString() });
    stand.adjustments.push(chargeback);
    // A plan read once a day (its period is ahead) is asked again in an hour, not a day, while one is this young.
    await handle.db.update(subscriptions).set({ currentPeriodEndsAt: sql`now() + interval '20 days'` }).where(eq(subscriptions.id, row.id));
    const seen = fresh();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(await status()).toBe('active');
    expect(await reconcilePlans(deps, seen)).toMatchObject({ read: 0 });
    // Marked, so it holds whether the plan is overdue or not after this read.
    expect(seen.soon?.has(row.id)).toBe(true);
    seen.checked.set(row.id, seen.checked.get(row.id)! - 61 * 60_000);
    chargeback.updated_at = new Date(Date.now() - 61 * 60_000).toISOString();
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    expect(await status()).toBe('canceled');
  });

  it("the chargeback's late event and the sweep meet on one subscription: it ends canceled, both end well, and nothing is set aside", async () => {
    for (let round = 0; round < 3; round += 1) {
      alarms.length = 0;
      stand.adjustments.length = 0;
      stand.calls.length = 0;
      const { sub, status } = await running();
      stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
      // Both have read the subscription as running before either cancels it.
      let reads = 0;
      let both!: () => void;
      const bothRead = new Promise<void>((resolve) => (both = resolve));
      const raced: BillingDeps = { ...deps, provider: { ...provider, subscription: async (id) => {
        const state = await provider.subscription(id);
        if ((reads += 1) === 2) both();
        if (reads <= 2) await bothRead;
        return state;
      } } };
      const event = await recorded('adjustment.created', sub.id, 'sandbox', { kind: 'adjustment', action: 'chargeback', status: 'approved', type: 'full', transactionId: null });
      const [tally, outcome] = await Promise.all([reconcilePlans(raced, fresh()), workBillingEvent(raced, event.id)]);
      expect(outcome).toBe('applied');
      expect(tally).toMatchObject({ read: 1, failed: 0, unsettled: 0 });
      expect(await status()).toBe('canceled');
      expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
      // Paddle refuses the second cancel of a canceled subscription: that is read as done, never as a refusal.
      // The sweep says what it found, whichever of the two wrote it.
      expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    }
  });

  it("the sweep says the lost refund even when another write of the cancel comes first (Paddle's own cancel event, caused by the sweep's cancel)", async () => {
    const { sub, row, status } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const first: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async (id) => {
      const state = await provider.cancelNow(id);
      await handle.db.update(subscriptions).set({ status: 'canceled', providerUpdatedAt: state.updatedAt }).where(eq(subscriptions.id, row.id));
      return state;
    } } };
    expect(await reconcilePlans(first, fresh())).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(await status()).toBe('canceled');
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
  });

  it("the refunds' read never gates the plan's own repair: a key without the permission to read adjustments, or a payment Paddle does not have, is said once, and every plan's state is still written", async () => {
    const [maya, noor] = [await api.person(), await api.person()];
    listed(maya, noor);
    // Two stored active plans; Paddle changed both two hours ago and neither event came.
    const rows = [];
    for (const person of [maya, noor]) {
      const sub = standInSubscription(PRICES.builderMonth, person.accountId, { updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
      stand.subscriptions.set(sub.id, sub);
      rows.push({ sub, row: await stored(person, sub, { providerUpdatedAt: new Date(Date.now() - 86_400_000) }) });
    }
    const statusOf = async (id: string) => (await handle.db.select().from(subscriptions).where(eq(subscriptions.id, id)))[0]!;
    const noPermission: BillingDeps = { ...deps, provider: { ...provider, adjustments: async () => { throw new ProviderError('retry', 'paddle GET 403 forbidden', 403); } } };
    const seen = fresh();
    expect(await reconcilePlans(noPermission, seen)).toEqual({ read: 2, applied: 2, failed: 2, unsettled: 0 });
    for (const { sub, row } of rows) expect((await statusOf(row.id)).providerUpdatedAt).toEqual(new Date(sub.updated_at));
    seen.checked.clear();
    await reconcilePlans(noPermission, seen);
    // Once for the key, not once a plan or a sweep; the stored states were brought up to date (two hours old: said).
    expect(alarms).toEqual(['BILLING_EVENT_MISSED', 'BILLING_REFUNDS_NOT_READ', 'BILLING_EVENT_MISSED']);
    // The reads work again, then are refused again: said again.
    seen.checked.clear();
    await reconcilePlans(deps, seen);
    seen.checked.clear();
    alarms.length = 0;
    await reconcilePlans(noPermission, seen);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
    // A listed refund whose payment Paddle does not have: said once for that plan, asked again in an hour or a day.
    alarms.length = 0;
    stand.adjustments.push(standInAdjustment(rows[0]!.sub.id, 'refund'));
    const again = fresh();
    expect(await reconcilePlans(deps, again)).toEqual({ read: 2, applied: 0, failed: 1, unsettled: 0 });
    expect(again.checked.size).toBe(2);
    again.checked.clear();
    await reconcilePlans(deps, again);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
  });

  it("a cancel Paddle answers with a subscription still running leaves the plan for an hour later and does not end the sweep's reads", async () => {
    const one = await running();
    const noor = await api.person();
    listed(one.maya, noor);
    const other = standInSubscription(PRICES.builderMonth, noor.accountId);
    stand.subscriptions.set(other.id, other);
    await stored(noor, other, { providerUpdatedAt: new Date(other.updated_at) });
    stand.adjustments.push(standInAdjustment(one.sub.id, 'chargeback'), standInAdjustment(other.id, 'chargeback'));
    const stillRunning: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async (id) => provider.subscription(id) } };
    const seen = fresh();
    expect(await reconcilePlans(stillRunning, seen)).toEqual({ read: 2, applied: 0, failed: 2, unsettled: 0 });
    expect(await one.status()).toBe('active');
    // Asked again in an hour, never every sweep: a plan whose refunds keep failing cannot starve the plans behind it.
    expect(await reconcilePlans(stillRunning, seen)).toMatchObject({ read: 0 });
  });

  it("Paddle unreachable or limiting for the refunds ends the refunds' reads of that sweep only: every plan's own state is still read and written", async () => {
    const [maya, noor] = [await api.person(), await api.person()];
    listed(maya, noor);
    const rows = [];
    for (const person of [maya, noor]) {
      const sub = standInSubscription(PRICES.builderMonth, person.accountId, { updated_at: new Date(Date.now() - 2 * 3_600_000).toISOString() });
      stand.subscriptions.set(sub.id, sub);
      rows.push({ sub, row: await stored(person, sub, { providerUpdatedAt: new Date(Date.now() - 86_400_000) }) });
    }
    for (const status of [undefined, 429]) {
      await handle.db.update(subscriptions).set({ providerUpdatedAt: new Date(Date.now() - 86_400_000) });
      let asked = 0;
      const unreachable: BillingDeps = { ...deps, provider: { ...provider, adjustments: async () => { asked += 1; throw new ProviderError('retry', 'paddle GET unreachable: TimeoutError', status); } } };
      expect(await reconcilePlans(unreachable, fresh())).toEqual({ read: 2, applied: 2, failed: 1, unsettled: 0 });
      // Asked once: the second plan's refunds wait for a later sweep, its own state does not.
      expect(asked).toBe(1);
      for (const { sub, row } of rows) expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]!.providerUpdatedAt).toEqual(new Date(sub.updated_at));
    }
  });

  it("the sweep's time for reads spent before a listed refund is judged leaves it for an hour later; a write that fails after the cancel at Paddle is finished by the next sweep, and the refund is said once", async () => {
    const { sub, post, status, cancels } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    expect(await reconcilePlans(deps, seen, { budgetMs: -1 })).toEqual({ read: 1, applied: 0, failed: 0, unsettled: 0 });
    expect(cancels()).toBe(0);
    expect(await reconcilePlans(deps, seen)).toMatchObject({ read: 0 });
    // From the cancel at Paddle on, the settle after the write fails for a reason of its own.
    let broken = false;
    const failing: BillingDeps = {
      ...deps,
      provider: { ...provider, cancelNow: async (id) => { broken = true; return provider.cancelNow(id); } },
      billing: { ...deps.billing, planOf: async (db, accountId) => {
        if (broken) throw new Error('the plan could not be read');
        return deps.billing.planOf(db, accountId);
      } },
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      seen.checked.clear();
      expect(await reconcilePlans(failing, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 1 });
    } finally {
      errors.mockRestore();
    }
    expect(stand.subscriptions.get(sub.id)!.status).toBe('canceled');
    expect(await status()).toBe('canceled');
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
    broken = false;
    await reconcilePlans(failing, seen);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(cancels()).toBe(1);
    expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
  });

  it("Paddle not answering for the adjustments leaves the plan for an hour later; a refused key is said once; a cancel Paddle refuses is said once and asked again in an hour", async () => {
    const { sub, row, status } = await running();
    stand.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
    const seen = fresh();
    // The subscription is read, the adjustments are not (500): not counted as checked.
    const down: BillingDeps = { ...deps, provider: { ...provider, adjustments: async () => { throw new ProviderError('retry', 'paddle GET 500 internal_error', 500); } } };
    expect(await reconcilePlans(down, seen)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    // The plan itself was read: its refunds are asked for again in an hour, not every sweep.
    expect(await reconcilePlans(down, seen)).toMatchObject({ read: 0 });
    seen.checked.set(row.id, seen.checked.get(row.id)! - 61 * 60_000);
    expect(await reconcilePlans(down, seen)).toMatchObject({ read: 1, failed: 1 });
    expect(alarms).toEqual([]);
    // Failing for 6 hours: said once.
    seen.refunds!.failing.set(row.id, Date.now() - 6 * 3_600_000 - 60_000);
    for (let sweep = 0; sweep < 2; sweep += 1) {
      seen.checked.clear();
      await reconcilePlans(down, seen);
    }
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
    alarms.length = 0;
    seen.checked.clear();
    const refusedKey: BillingDeps = { ...deps, provider: { ...provider, adjustments: async () => { throw new ProviderError('retry', 'paddle GET 403 forbidden', 403); } } };
    await reconcilePlans(refusedKey, seen);
    seen.checked.clear();
    await reconcilePlans(refusedKey, seen);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
    expect(await status()).toBe('active');
    // The cancel itself refused, for good: the plan is kept as stored, a person hears once, and it is asked again in an hour.
    alarms.length = 0;
    const privateDetail = `provider reply https://private.example/${sub.id}?token=private-value`;
    const noCancel: BillingDeps = { ...deps, provider: { ...provider, cancelNow: async () => { throw new ProviderError('refused', privateDetail, 400); } } };
    const again = fresh();
    const lines: string[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      expect(await reconcilePlans(noCancel, again)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
      again.checked.set(row.id, Date.now() - 61 * 60_000);
      expect(await reconcilePlans(noCancel, again)).toEqual({ read: 1, applied: 0, failed: 1, unsettled: 0 });
    } finally {
      errors.mockRestore();
    }
    expect(lines).toEqual([
      '[billing] refunds could not be read or a cancellation was refused; it will be checked again',
      '[billing] refunds could not be read or a cancellation was refused; it will be checked again',
    ]);
    expect(lines.join('\n')).not.toContain(privateDetail);
    expect(lines.join('\n')).not.toContain(sub.id);
    expect(alarms).toEqual(['BILLING_REFUNDS_NOT_READ']);
    expect(await status()).toBe('active');
  });

  it("Paddle's adjustments are read in Builtiz's words, and an answer not in Paddle's shape is refused", async () => {
    const sub = paddleId('sub');
    const refund = standInAdjustment(sub, 'refund', { type: 'partial' });
    const chargeback = standInAdjustment(sub, 'chargeback', { transaction_id: 'not an id' });
    stand.adjustments.push(refund, chargeback);
    expect(await provider.adjustments(sub)).toEqual([
      { subscriptionId: sub, action: 'refund', status: 'approved', type: 'partial', transactionId: refund.transaction_id, at: new Date(refund.updated_at) },
      { subscriptionId: sub, action: 'chargeback', status: 'approved', type: 'full', transactionId: null, at: new Date(chargeback.updated_at) },
    ]);
    stand.adjustments.push(standInAdjustment(sub, 'chargeback', { updated_at: 'yesterday', created_at: 'yesterday' }));
    await expect(provider.adjustments(sub)).rejects.toMatchObject({ kind: 'refused' });
    await expect(provider.adjustments('sub_../../x')).rejects.toThrow();
  });

  // ---- Settles that yield, traced 13 Dec against the publishing engine (the audit's gap) ---------------------------

  /**
   * A barrier in place of a wait: `yielded` settles when a settle first yields to a held row (it asks for its pause),
   * and that pause ends at `release`, once the test has let the row go. No test here depends on how fast it runs.
   */
  function heldOnce() {
    let count = 0;
    let met!: () => void;
    let go!: () => void;
    const yielded = new Promise<void>((resolve) => (met = resolve));
    const released = new Promise<void>((resolve) => (go = resolve));
    return { yielded, release: go, pauses: () => count, pause: async () => { count += 1; met(); await released; } };
  }

  /** A cancel Paddle holds that Builtiz never heard of, on a stored active plan, with an X post waiting ahead. */
  async function lostCancel() {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, updated_at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const row = await stored(maya, sub);
    const post = await xPostAhead(maya);
    return { maya, sub, row, post, postId: (await post()).id };
  }

  it("the sweep's read writes a cancel while a change holds a post's row for a moment: its settle is tried again at once, and the post waits", async () => {
    const { post, postId } = await lostCancel();
    const held = heldOnce();
    let done: Promise<unknown> | undefined;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(posts).where(eq(posts.id, postId)).for('update');
      done = reconcilePlans({ ...deps, pause: held.pause }, fresh());
      // The first settle has met the held row and yielded; the change then commits.
      await held.yielded;
    });
    held.release();
    expect(await done).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
    // It yielded once, and the second try settled.
    expect(held.pauses()).toBe(1);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
  });

  it("a settle that kept yielding after the cancel was written is not lost with the row's place in the sweep: the next sweep settles the account", async () => {
    const { maya, row, post, postId } = await lostCancel();
    const seen = fresh();
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(posts).where(eq(posts.id, postId)).for('update');
      // Read and written, so not counted as unread; its settle is owed.
      expect(await reconcilePlans(deps, seen)).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 1 });
    });
    // The lost webhook is reported though the settle did not finish.
    expect(alarms).toEqual(['BILLING_EVENT_MISSED']);
    // The cancel is written, so the sweep no longer lists the row, and its post was not held ahead yet.
    expect((await handle.db.select().from(subscriptions).where(eq(subscriptions.id, row.id)))[0]).toMatchObject({ status: 'canceled' });
    expect(await post()).toMatchObject({ status: 'scheduled' });
    expect([...seen.unsettled]).toEqual([maya.accountId]);
    expect(await reconcilePlans(deps, seen)).toEqual({ read: 0, applied: 0, failed: 0, unsettled: 0 });
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(seen.unsettled.size).toBe(0);
  });

  it("the one-off fill meets a post's row held for a moment: its settle is tried again at once, never left for a second run that would skip it", async () => {
    const maya = await api.person();
    listed(maya);
    // Canceled at Paddle three days ago; stored with the migration's stand-in stop (the stored state's time).
    const canceledAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 3 * 86_400_000);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { status: 'canceled', current_billing_period: null, canceled_at: canceledAt.toISOString(), updated_at: new Date(canceledAt.getTime() + 86_400_000).toISOString() });
    stand.subscriptions.set(sub.id, sub);
    const at = new Date(sub.updated_at);
    await stored(maya, sub, { status: 'canceled', currentPeriodStartsAt: null, currentPeriodEndsAt: null, stoppedAt: at, providerUpdatedAt: at });
    const post = await xPostAhead(maya);
    const postId = (await post()).id;
    const held = heldOnce();
    let done: Promise<unknown> | undefined;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(posts).where(eq(posts.id, postId)).for('update');
      done = fillPlanMonths({ ...deps, pause: held.pause }, { confirm: true });
      await held.yielded;
    });
    held.release();
    expect(await done).toMatchObject({ filled: 1, settled: 1 });
    expect(held.pauses()).toBe(1);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
  });

  it("the settle yields to a reconnect holding the social account's row: it ends at once, and the next try sends the held post back to waiting once", async () => {
    const maya = await api.person();
    listed(maya);
    const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
    stand.subscriptions.set(sub.id, sub);
    await workBillingEvent(deps, (await recorded('subscription.created', sub.id)).id);
    const post = await xPostAhead(maya);
    const { id: postId, socialAccountId } = await post();
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_plan' }).where(eq(posts.id, postId));
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(socialAccounts).where(eq(socialAccounts.id, socialAccountId!)).for('update');
      await expect(settlePlanPosts(deps, maya.accountId)).rejects.toThrow("an account's post was being changed while its plan was settled");
    });
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 1, held: 0 });
    expect(await settlePlanPosts(deps, maya.accountId)).toEqual({ released: 0, held: 0 });
    expect(await post()).toMatchObject({ status: 'scheduled', problem: null });
  });

  it('two settles of one account at once (an event and the sweep) place each post once: one hold, one release, between them', async () => {
    const maya = await api.person();
    listed(maya);
    // On Free: the X post ahead is past the plan; the Bluesky post held for a plan is within Free's 15.
    const onX = await xPostAhead(maya);
    const [sky] = await handle.db.insert(socialAccounts).values({ accountId: maya.accountId, network: 'bluesky', networkAccountId: 'sky-maya', handle: 'maya' }).returning();
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [held] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: 'on Bluesky later', publishAt: new Date(Date.now() + 3 * 3_600_000), socialAccountId: sky!.id, network: 'bluesky', status: 'on_hold', problem: 'needs_plan' }).returning();
    const both = await Promise.all([settlePlanPosts(deps, maya.accountId), settlePlanPosts(deps, maya.accountId)]);
    expect({ released: both[0]!.released + both[1]!.released, held: both[0]!.held + both[1]!.held }).toEqual({ released: 1, held: 1 });
    expect(await onX()).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect((await handle.db.select().from(posts).where(eq(posts.id, held!.id)))[0]).toMatchObject({ status: 'scheduled', problem: null });
  });


  describe('revenue events, live only', () => {
    let live: PaddleStandIn;
    let liveDeps: BillingDeps;
    let transport: FakeTransport;
    let analytics: Analytics;
    let before: Analytics;
    beforeAll(async () => {
      live = await startPaddleStandIn('live');
      // On live a new subscription is bound only through a checkout Builtiz's server made (pull request 4): stood in here.
      liveDeps = {
        db: handle.db,
        queue,
        billing: billingFor('live'),
        provider: paddleProvider(readPaddle(paddleEnv(live), 'live')),
        alarm: (code) => alarms.push(code),
      };
    });
    beforeEach(() => {
      transport = fakeTransport();
      analytics = createAnalytics({ transport, log: () => undefined });
      before = useAnalytics(analytics);
    });
    afterAll(async () => {
      useAnalytics(before);
      await live.close();
    });

    it('a subscription started on live is sent once, however often its events come; the sandbox sends none', async () => {
      const maya = await api.person();
      const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
      live.subscriptions.set(sub.id, sub);
      const payment = await storedCheckout(live, maya.accountId, sub, 'live');
      const ids: string[] = [];
      for (const type of ['subscription.created', 'subscription.activated', 'subscription.updated']) {
        ids.push((await recorded(type, sub.id, 'live', type === 'subscription.created' ? { kind: 'subscription', transactionId: payment.id } : { kind: 'subscription' })).id);
      }
      for (const id of ids) await workBillingEvent(liveDeps, id);
      await workBillingEvent(liveDeps, ids[0]!);
      // The same on the sandbox: nothing.
      const sam = await api.person();
      listed(sam);
      const sandboxSub = standInSubscription(PRICES.proMonth, sam.accountId);
      stand.subscriptions.set(sandboxSub.id, sandboxSub);
      await workBillingEvent(deps, (await recorded('subscription.created', sandboxSub.id)).id);
      await analytics.shutdown(5_000);
      const started = transport.events.filter((event) => event.event === 'subscription_started');
      expect(started).toHaveLength(1);
      expect(started[0]).toMatchObject({ properties: expect.objectContaining({ plan: 'builder', billing_interval: 'month' }) });
    });

    it.each(['same', 'different'] as const)('counts one start when two live events race an initial write for a %s customer', async (customer) => {
      const maya = await api.person();
      const firstAt = '2026-01-04T10:00:01.000Z';
      const secondAt = '2026-01-04T10:00:02.000Z';
      const sub = standInSubscription(PRICES.builderMonth, maya.accountId, { updated_at: firstAt });
      live.subscriptions.set(sub.id, sub);
      const payment = await storedCheckout(live, maya.accountId, sub, 'live');
      const firstEvent = await recorded('transaction.completed', sub.id, 'live', { kind: 'checkout', transactionId: payment.id });
      const secondEvent = await recorded('subscription.created', sub.id, 'live', { kind: 'subscription', transactionId: payment.id });

      // Stop each INSERT after the job has read the missing subscription. Release the older revision
      // first so the second INSERT hits the conflict with a newer revision and a stale before-state.
      const gate = await handle.pool.connect();
      let first: Promise<unknown> | undefined;
      let second: Promise<unknown> | undefined;
      try {
        await gate.query(`
          create function wait_first_subscription_write() returns trigger language plpgsql as $$
          begin
            if new.provider_updated_at = '2026-01-04T10:00:01Z'::timestamptz then
              perform pg_advisory_xact_lock(892101);
            elsif new.provider_updated_at = '2026-01-04T10:00:02Z'::timestamptz then
              perform pg_advisory_xact_lock(892102);
            end if;
            return new;
          end $$;
          create trigger wait_first_subscription_write before insert on subscriptions
            for each row execute function wait_first_subscription_write();
          select pg_advisory_lock(892101), pg_advisory_lock(892102);
        `);
        const wait = (id: number) => vi.waitFor(async () => {
          const { rows } = await handle.pool.query(
            "select 1 from pg_locks where locktype = 'advisory' and objid = $1 and not granted", [id],
          );
          expect(rows).toHaveLength(1);
        }, { timeout: 2_000, interval: 20 });

        first = workBillingEvent(liveDeps, firstEvent.id).catch((error: unknown) => error);
        await wait(892101);
        const nextCustomer = customer === 'same' ? sub.customer_id : paddleId('ctm');
        live.transactions.set(payment.id, { ...payment, customer_id: nextCustomer });
        live.subscriptions.set(sub.id, { ...sub, customer_id: nextCustomer, updated_at: secondAt });
        second = workBillingEvent(liveDeps, secondEvent.id).catch((error: unknown) => error);
        await wait(892102);
        await gate.query('select pg_advisory_unlock(892101)');
        expect(await first).toBe('applied');
        await gate.query('select pg_advisory_unlock(892102)');
        expect(await second).toBe(customer === 'same' ? 'applied' : 'refused');
      } finally {
        await gate.query('select pg_advisory_unlock_all()');
        await Promise.allSettled([first, second]);
        await gate.query('drop trigger if exists wait_first_subscription_write on subscriptions; drop function if exists wait_first_subscription_write()');
        gate.release();
      }
      expect(await handle.db.select().from(subscriptions).where(eq(subscriptions.accountId, maya.accountId))).toMatchObject([
        {
          providerSubscriptionId: sub.id,
          providerCustomerId: sub.customer_id,
          status: 'active',
          providerUpdatedAt: new Date(customer === 'same' ? secondAt : firstAt),
        },
      ]);
      await analytics.shutdown(5_000);
      expect(transport.events.filter((event) => event.event === 'subscription_started')).toHaveLength(1);
      expect(transport.events.filter((event) => event.event === 'subscription_changed')).toHaveLength(0);
    }, 20_000);

    it('a plan changed, then ended by a chargeback, on live: one subscription_changed, one subscription_canceled and one payment_refunded', async () => {
      const maya = await api.person();
      const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
      live.subscriptions.set(sub.id, sub);
      const payment = await storedCheckout(live, maya.accountId, sub, 'live');
      await workBillingEvent(liveDeps, (await recorded('subscription.created', sub.id, 'live', { kind: 'subscription', transactionId: payment.id })).id);
      live.subscriptions.set(sub.id, { ...sub, items: [{ recurring: true, price: { id: PRICES.proMonth } }], updated_at: new Date(Date.now() + 5000).toISOString() });
      await workBillingEvent(liveDeps, (await recorded('subscription.updated', sub.id, 'live')).id);
      const chargeback = { kind: 'adjustment', action: 'chargeback', status: 'approved', type: null, transactionId: null };
      expect(await workBillingEvent(liveDeps, (await recorded('adjustment.created', sub.id, 'live', chargeback)).id)).toBe('applied');
      await analytics.shutdown(5_000);
      const named = (name: string) => transport.events.filter((event) => event.event === name && event.distinctId === maya.accountId);
      expect(named('subscription_started')).toHaveLength(1);
      expect(named('subscription_changed')).toEqual([expect.objectContaining({ properties: { from_plan: 'builder', plan: 'pro', billing_interval: 'month' } })]);
      expect(named('subscription_canceled')).toEqual([expect.objectContaining({ properties: expect.objectContaining({ plan: 'pro', tenure_days: 0 }) })]);
      expect(named('payment_refunded')).toEqual([expect.objectContaining({ properties: { plan: 'pro' } })]);
    });

    it("a chargeback the sweep found on live is counted like one its event brought: one subscription_canceled, and payment_refunded under one id even when its event comes after", async () => {
      const maya = await api.person();
      const sub = standInSubscription(PRICES.builderMonth, maya.accountId);
      live.subscriptions.set(sub.id, sub);
      const payment = await storedCheckout(live, maya.accountId, sub, 'live');
      await workBillingEvent(liveDeps, (await recorded('subscription.created', sub.id, 'live', { kind: 'subscription', transactionId: payment.id })).id);
      live.adjustments.push(standInAdjustment(sub.id, 'chargeback'));
      alarms.length = 0;
      expect(await reconcilePlans(liveDeps, fresh())).toEqual({ read: 1, applied: 1, failed: 0, unsettled: 0 });
      expect(alarms).toEqual(['BILLING_REFUND_MISSED']);
      // Its event, days late.
      const chargeback = { kind: 'adjustment', action: 'chargeback', status: 'approved', type: null, transactionId: null };
      expect(await workBillingEvent(liveDeps, (await recorded('adjustment.created', sub.id, 'live', chargeback)).id)).toBe('applied');
      await analytics.shutdown(5_000);
      const named = (name: string) => transport.events.filter((event) => event.event === name && event.distinctId === maya.accountId);
      expect(named('subscription_canceled')).toHaveLength(1);
      // Sent by each, under one id (seeded by the subscription), so it is one event where it is counted.
      const refunded = named('payment_refunded');
      expect(refunded).toEqual([expect.objectContaining({ properties: { plan: 'builder' } }), expect.objectContaining({ properties: { plan: 'builder' } })]);
      expect(new Set(refunded.map((event) => event.uuid)).size).toBe(1);
      live.adjustments.length = 0;
    });
  });
});
