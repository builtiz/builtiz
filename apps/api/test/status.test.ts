import { randomUUID } from 'node:crypto';
import { accounts, billingEvents, checkoutTransactions, jobRuns, posts, publishAttempts, sandboxCheckouts, socialAccounts, subscriptions, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markBillingMode, sayBillingMode } from '../src/billing/billing-agree.js';
import { recordRun, recordWorkerHeartbeat, startHeartbeat, startRun } from '../src/job-runs.js';
import { createNetworks } from '../src/networks/networks.js';
import { readConfirmationCounts } from '../src/status.js';
import { freshDb, seedPost, testApp, testDatabaseUrl, waitFor } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let app: INestApplication;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  // With the proxy secret on, as on the hosted copy: the status check must stay reachable.
  app = (await testApp(handle, queue, { proxySecrets: ['s'.repeat(40)] })).app;
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts} cascade`);
  await handle.db.execute(sql`delete from ${jobRuns}`);
  await handle.db.delete(billingEvents);
  await handle.db.delete(sandboxCheckouts);
  await handle.db.delete(checkoutTransactions);
});

/** Records a run that happened `secondsAgo`, first seen `firstSecondsAgo`. */
async function ran(name: string, secondsAgo: number, firstSecondsAgo = secondsAgo) {
  await handle.pool.query(
    `insert into job_runs (name, period_seconds, last_run_at, first_run_at)
     values ($1, 30, now() - make_interval(secs => $2), now() - make_interval(secs => $3))`,
    [name, secondsAgo, firstSecondsAgo],
  );
}

async function post(dueSecondsAgo: number, status = 'scheduled', notBeforeSecondsAhead?: number) {
  const { id } = await seedPost(handle, { text: 'status test', publishAt: new Date() });
  await handle.pool.query(
    `update posts set status = $1, publish_at = now() - make_interval(secs => $2),
       not_before = case when $3::int is null then null else now() + make_interval(secs => $3::int) end
     where id = $4`,
    [status, dueSecondsAgo, notBeforeSecondsAhead ?? null, id],
  );
}

async function checkingPost(secondsAgo: number, options: {
  problem?: 'unclear'; restoredSecondsAgo?: number; awaitingProvider?: boolean; queuedSecondsAgo?: number;
  state?: 'posted';
} = {}) {
  const [account] = await handle.db.insert(accounts).values({}).returning({ id: accounts.id });
  const accountId = account!.id;
  const network = options.awaitingProvider ? 'tiktok' : 'mastodon';
  const [socialAccount] = await handle.db.insert(socialAccounts).values({
    accountId, network, networkAccountId: randomUUID(), handle: 'fixture-private-handle',
  }).returning({ id: socialAccounts.id });
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
  const { id } = await seedPost(handle, {
    accountId, socialAccountId: socialAccount!.id, network, status: options.state ?? 'unconfirmed', problem: options.problem,
    text: 'fixture-private-post', publishAt: ago(secondsAgo), requeuedAt: ago(options.queuedSecondsAgo ?? 10),
    restoredAt: options.restoredSecondsAgo === undefined ? null : ago(options.restoredSecondsAgo),
  });
  await handle.db.insert(publishAttempts).values({ postId: id, armedAt: ago(secondsAgo), claimedAt: ago(secondsAgo) });
  return id;
}

async function checkoutForMonitor(secondsAgo: number, options: {
  bound?: boolean; providerEnv?: 'sandbox' | 'live'; eventAge?: number; simulated?: boolean; eventType?: string;
  paid?: boolean; twice?: boolean;
} = {}) {
  const [account] = await handle.db.insert(accounts).values({}).returning({ id: accounts.id });
  const accountId = account!.id;
  const providerEnv = options.providerEnv ?? 'sandbox';
  const transactionId = 'txn_' + randomUUID().replaceAll('-', '').slice(0, 26);
  const plan = 'builder';
  const billingInterval = 'month';
  await handle.db.insert(sandboxCheckouts).values({
    accountId, providerEnv, providerTransactionId: options.bound === false ? null : transactionId,
    plan, billingInterval, createdAt: new Date(Date.now() - secondsAgo * 1000),
  });
  if (options.bound !== false) await handle.db.insert(checkoutTransactions).values({
    accountId, provider: 'paddle', providerEnv, providerTransactionId: transactionId, plan, billingInterval,
  });
  if (options.eventAge !== undefined) {
    const receivedAt = new Date(Date.now() - options.eventAge * 1000);
    for (let i = 0; i < (options.twice ? 2 : 1); i++) {
      await handle.db.insert(billingEvents).values({
        provider: 'paddle', providerEnv, eventId: randomUUID(), eventType: options.eventType ?? 'transaction.completed',
        receivedAt, occurredAt: receivedAt,
        detail: { kind: 'checkout', transactionId, ...(options.simulated ? { simulated: true } : {}) },
      });
    }
  }
  if (options.paid) await handle.db.insert(subscriptions).values({
    accountId, provider: 'paddle', providerEnv, plan, billingInterval, status: 'active',
    providerSubscriptionId: randomUUID(), providerCustomerId: randomUUID(), providerUpdatedAt: new Date(),
  });
  return { accountId, transactionId };
}

const status = () => request(app.getHttpServer()).get('/api/status');

describe('GET /api/status', () => {
  it('is healthy when the posting service and the clean-up check ran lately and nothing is late', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await post(20);
    await post(5, 'publishing');
    await post(90, 'unconfirmed');
    const response = await status().expect(200);
    expect(response.body).toMatchObject({
      status: 'ok',
      problems: [],
      posts: { postingNow: 1, checking: 1 },
    });
    expect(response.body.postingService.lastReportedSecondsAgo).toBeGreaterThanOrEqual(10);
    expect(response.body.posts.oldestWaitingSecondsLate).toBeGreaterThanOrEqual(20);
  });

  it('counts the posts past their time that wait for a later try, which the oldest-waiting number leaves out', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await post(3_600, 'scheduled', 900);
    await post(7_200, 'scheduled', 2_700);
    await post(60, 'scheduled', 900);
    const response = await status().expect(200);
    expect(response.body).toMatchObject({ status: 'ok', posts: { waitingForALaterTry: 2, oldestWaitingSecondsLate: 0 } });
  });

  it('excludes deletion-paused schedules from runnable metrics while counting their in-flight deliveries', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
    const [paused] = await handle.db.insert(accounts).values({ deletionRequestedAt: ago(100) }).returning();
    const [healthy] = await handle.db.insert(accounts).values({}).returning();
    for (const owner of [paused!, healthy!]) {
      const held = owner.id === paused!.id;
      const [social] = await handle.db.insert(socialAccounts).values({ accountId: owner.id, network: 'bluesky', networkAccountId: randomUUID(), handle: 'status.test' }).returning();
      const source = { accountId: owner.id, socialAccountId: social!.id, network: 'bluesky' as const, text: 'status test' };
      await seedPost(handle, { ...source, publishAt: ago(held ? 7_200 : 20) });
      await seedPost(handle, { ...source, publishAt: ago(3_600), notBefore: ago(-900), problem: 'held_by_builtiz' });
      if (held) {
        await seedPost(handle, { ...source, publishAt: ago(10), status: 'publishing' });
        await seedPost(handle, { ...source, publishAt: ago(90), status: 'unconfirmed' });
      }
    }
    const response = await status().expect(200);
    expect(response.body.posts).toMatchObject({ waitingForALaterTry: 1, postingNow: 1, checking: 1 });
    expect(response.body.posts.oldestWaitingSecondsLate).toBeGreaterThanOrEqual(20);
    expect(response.body.posts.oldestWaitingSecondsLate).toBeLessThan(60);
    // A real provider-wide hold remains an alert, but only runnable posts count toward its waiting total.
    await handle.pool.query("insert into held_networks (network, retry_at) values ('bluesky', now() + interval '15 minutes')");
    try {
      const holding = await status().expect(503);
      expect(holding.body.problems.join(' ')).toContain('1 post waits');
    } finally {
      await handle.pool.query("delete from held_networks where network = 'bluesky'");
    }
  });

  it('fails when the posting service has never reported', async () => {
    const response = await status().expect(503);
    expect(response.body.status).toBe('failing');
    expect(response.body.problems.join(' ')).toMatch(/never reported/);
  });

  it('fails when the posting service last reported over 2 minutes ago', async () => {
    await ran('worker', 130, 3_600);
    await ran('sweep', 100);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/Posts are not being posted/);
  });

  it('fails when a post has waited over 10 minutes past its time', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 100);
    await post(11 * 60);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/late/);
  });

  it('does not count a post that is waiting out its back-off', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 100);
    await post(11 * 60, 'scheduled', 120);
    await status().expect(200);
  });

  it('fails when the clean-up check has not run for over 10 minutes', async () => {
    await ran('worker', 5, 3_600);
    await ran('sweep', 11 * 60);
    const response = await status().expect(503);
    expect(response.body.problems.join(' ')).toMatch(/clean-up/);
  });

  it('gives the clean-up check 10 minutes to run for the first time, then fails', async () => {
    await ran('worker', 5, 60);
    await status().expect(200);
    await handle.db.execute(sql`delete from ${jobRuns}`);
  await handle.db.delete(billingEvents);
  await handle.db.delete(sandboxCheckouts);
  await handle.db.delete(checkoutTransactions);
    await ran('worker', 5, 11 * 60);
    await status().expect(503);
  });
});

describe('GET /api/status/publishing', () => {
  const publishing = () => request(app.getHttpServer()).get('/api/status/publishing');

  beforeEach(async () => { await ran('sweep', 100); });

  it.each([
    { paused: false, mode: 'active', httpStatus: 200 },
    { paused: true, mode: 'paused', httpStatus: 503 },
  ])('reports a fresh $mode heartbeat and returns $httpStatus for publishing', async ({ paused, mode, httpStatus }) => {
    await recordWorkerHeartbeat(handle.db, paused);

    const heartbeat = await handle.pool.query(
      `select mode.last_run_at = worker.last_run_at as same_time
       from job_runs mode join job_runs worker on worker.name = 'worker'
       where mode.name = $1`,
      [`worker:${mode}`],
    );
    expect(heartbeat.rows).toEqual([{ same_time: true }]);
    const steadyState = await status().expect(200);
    expect(steadyState.body).toMatchObject({ status: 'ok', problems: [], postingService: { mode } });
    await publishing().expect(httpStatus);
  });

  it('alerts on overdue automatic checks without affecting deployment health', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    const fixtures = await Promise.all([
      checkingPost(7_210),
      checkingPost(7_190),
      checkingPost(9_000, { problem: 'unclear' }),
      checkingPost(9_000, { restoredSecondsAgo: 7_190 }),
      checkingPost(9_000, { awaitingProvider: true }),
      checkingPost(9_000, { awaitingProvider: true, queuedSecondsAgo: 7_210 }),
      checkingPost(9_000, { state: 'posted' }),
    ]);
    const normal = await status().expect(200);
    expect(normal.body.problems).toEqual([]);
    expect(normal.body.posts).not.toHaveProperty('overdueConfirmations');
    const warning = await publishing().expect(503);
    expect(warning.body.posts.overdueConfirmations).toBe(2);
    expect(warning.body.problems).toContain('Some posts have waited too long for an automatic delivery check. Check the publishing worker and network responses.');
    for (const postId of fixtures) expect(warning.text).not.toContain(postId);
  });

  it('alerts on unbound orders and signed old completions, without counting open orders or simulated events', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:worker:sandbox', 100);
    const reservation = await checkoutForMonitor(310, { bound: false });
    await checkoutForMonitor(290, { bound: false });
    await checkoutForMonitor(340, { bound: false, providerEnv: 'live' });
    await checkoutForMonitor(9_000);
    await checkoutForMonitor(9_000, { eventAge: 7_190 });
    await checkoutForMonitor(9_000, { eventAge: 7_210, simulated: true });
    await checkoutForMonitor(9_000, { eventAge: 7_210, eventType: 'transaction.ready' });
    await checkoutForMonitor(9_000, { eventAge: 7_210, paid: true });
    const paid = await checkoutForMonitor(9_000, { eventAge: 7_210, twice: true });
    await status().expect(200);
    const warning = await publishing().expect(503);
    expect(warning.body.billing).toEqual({ overdueUnboundCheckouts: 1, overduePaymentEvents: 1 });
    expect(warning.body.problems).toContain('Some checkout orders still need to be matched to their provider transactions. Payment has not been confirmed.');
    expect(warning.body.problems).toContain('Some confirmed checkout payments are still waiting for plan activation. Check the billing worker.');
    for (const id of [reservation.accountId, paid.accountId, paid.transactionId]) expect(warning.text).not.toContain(id);

    await handle.db.delete(sandboxCheckouts);
    const cleared = await publishing().expect(200);
    expect(cleared.body.billing).toEqual({ overdueUnboundCheckouts: 0, overduePaymentEvents: 0 });
  });

  it.each([
    { providerEnv: 'sandbox', stale: false },
    { providerEnv: 'live', stale: true },
  ] as const)('checks the API billing world when the worker report is unavailable ($providerEnv)', async ({ providerEnv, stale }) => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran(`billing-mode:api:${providerEnv}`, 100);
    if (stale) await ran('billing-mode:worker:sandbox', 7_210);
    await checkoutForMonitor(310, { bound: false, providerEnv });
    await checkoutForMonitor(9_000, { eventAge: 7_210, providerEnv });
    await checkoutForMonitor(310, { bound: false, providerEnv: providerEnv === 'live' ? 'sandbox' : 'live' });

    expect((await status().expect(200)).body.problems).toEqual([]);
    const warning = await publishing().expect(503);
    expect(warning.body.problems).toContain('Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.');
    expect(warning.body.billing).toEqual({ overdueUnboundCheckouts: 1, overduePaymentEvents: 1 });

    await handle.db.delete(sandboxCheckouts);
    expect((await publishing().expect(503)).body.problems).toEqual([
      'Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.',
    ]);
    await handle.pool.query("delete from job_runs where name like 'billing-mode:worker:%'");
    await markBillingMode(handle.db, 'worker', providerEnv);
    await status().expect(200);
    await publishing().expect(200);
  });

  it('keeps hosted signup and publishing closed through rollout, rollback and retries', async () => {
    const api = await testApp(handle, queue, {
      signIn: { appUrl: 'https://app.builtiz.com' },
      networks: createNetworks({ BILLING: 'free', X_POST_CAPS: 'on' }),
    });
    const expectReady = async (ready: boolean) => {
      const options = await api.browser().get('/api/sign-in-options').expect(200);
      const monitor = await api.browser().get('/api/status/publishing');
      expect({ signup: options.body.signUps, publishing: monitor.status, status: monitor.body.status })
        .toEqual(ready ? { signup: 'open', publishing: 200, status: 'ok' } : { signup: 'closed', publishing: 503, status: 'failing' });
    };
    // The previous binary deletes other reports and commits before recording its own.
    const legacyDelete = (mode: 'free' | 'off') => handle.pool.query(
      "delete from job_runs where name like 'billing-mode:worker:%' and name <> $1", [`billing-mode:worker:${mode}`],
    );
    try {
      await recordWorkerHeartbeat(handle.db, false);
      const report = (mode: 'free' | 'off') => sayBillingMode(handle.db, 'worker', mode);
      await report('off');
      await report('free');
      await expectReady(false);
      await report('free');
      await expectReady(false);
      await handle.pool.query("update job_runs set last_run_at = now() - interval '10 minutes' where name = 'billing-mode:worker-v2:off'");
      await expectReady(true);

      await report('off');
      await expectReady(false);
      await legacyDelete('free');
      await recordRun(handle.db, 'billing-mode:worker:free', 3600);
      await expectReady(false);
      await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
      await report('free');
      await expectReady(false); // Even a matching legacy report cannot prove agreement.
      await legacyDelete('off');
      await expectReady(false); // Old worker crashes between its two commits.
      await report('free');
      await expectReady(false); // A retry must not immediately undo the warning.
      await recordRun(handle.db, 'billing-mode:worker:off', 3600);
      await report('free');
      await expectReady(false);
      await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker:off'");
      await expectReady(false);
      await handle.pool.query("update job_runs set first_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker:unverified'");
      await expectReady(true);
    } finally {
      await api.close();
    }
  });

  it('requires upgraded evidence after a matching legacy worker reports first', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await markBillingMode(handle.db, 'api', 'free');
    await recordRun(handle.db, 'billing-mode:worker:free', 3600);
    await publishing().expect(503);
    await markBillingMode(handle.db, 'worker', 'free');
    await status().expect(200);
    await publishing().expect(503);
    await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker:free'");
    await publishing().expect(200);
  });

  it('warns about missing, stale and conflicting Free mode reports before the next hosted signup', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:api:free', 100);
    await status().expect(200);
    const warning = 'Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.';
    expect((await publishing().expect(503)).body.problems).toContain(warning);

    await markBillingMode(handle.db, 'worker', 'free');
    await handle.pool.query("update job_runs set last_run_at = now() - interval '610 seconds' where name = 'billing-mode:worker-v2:free'");
    await status().expect(200);
    expect((await publishing().expect(503)).body.problems).toContain(warning);

    await markBillingMode(handle.db, 'worker', 'free');
    await publishing().expect(200);

    // A second worker reporting a different mode during rollout can close signup.
    await markBillingMode(handle.db, 'worker', 'off');
    await markBillingMode(handle.db, 'worker', 'free');
    expect((await publishing().expect(503)).body.problems).toContain(warning);
    await handle.pool.query("update job_runs set last_run_at = now() - interval '610 seconds' where name = 'billing-mode:worker-v2:off'");
    await publishing().expect(200);
  });

  it('checks the API process policy even when its mode report was not saved', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    const api = await testApp(handle, queue, {
      networks: createNetworks({ BILLING: 'free', X_POST_CAPS: 'on' }),
    });
    const strict = () => request(api.app.getHttpServer()).get('/api/status/publishing');
    try {
      await request(api.app.getHttpServer()).get('/api/status').expect(200);
      const warning = 'Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.';
      expect((await strict().expect(503)).body.problems).toContain(warning);
      await markBillingMode(handle.db, 'worker', 'off');
      expect((await strict().expect(503)).body.problems).toContain(warning);
      await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
      await markBillingMode(handle.db, 'worker', 'free');
      await handle.pool.query("update job_runs set last_run_at = now() + interval '600 seconds' where name = 'billing-mode:worker-v2:free'");
      expect((await strict().expect(503)).body.problems).toContain(warning);
      await markBillingMode(handle.db, 'worker', 'free');
      await strict().expect(200);
    } finally {
      await api.close();
    }
  });

  it('keeps overdue sandbox orders visible when a worker mode report is over 10 minutes old', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:api:sandbox', 100);
    await markBillingMode(handle.db, 'worker', 'sandbox');
    await handle.pool.query("update job_runs set last_run_at = now() - interval '610 seconds' where name = 'billing-mode:worker-v2:sandbox'");
    await checkoutForMonitor(310, { bound: false });
    await checkoutForMonitor(310, { bound: false, providerEnv: 'live' });

    await status().expect(200);
    const warning = await publishing().expect(503);
    expect(warning.body.billing).toEqual({ overdueUnboundCheckouts: 1, overduePaymentEvents: 0 });
    expect(warning.body.problems).toContain('Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.');
    await markBillingMode(handle.db, 'worker', 'sandbox');
    await handle.db.delete(sandboxCheckouts);
    await publishing().expect(200);
  });

  it.each(['free', 'sandbox'] as const)('keeps overdue live orders visible behind a stale %s worker report', async (mode) => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:api:live', 100);
    await markBillingMode(handle.db, 'worker', mode);
    await handle.pool.query("update job_runs set last_run_at = now() - interval '610 seconds' where name = $1", [`billing-mode:worker-v2:${mode}`]);
    await checkoutForMonitor(310, { bound: false, providerEnv: 'live' });
    await checkoutForMonitor(9_000, { eventAge: 7_210, providerEnv: 'live' });
    // Even a wrong-world worker report must not select sandbox fixtures.
    await checkoutForMonitor(310, { bound: false, providerEnv: 'sandbox' });
    await checkoutForMonitor(310, { bound: false, providerEnv: 'sandbox' });
    await checkoutForMonitor(9_000, { eventAge: 7_210, providerEnv: 'sandbox' });
    await checkoutForMonitor(9_000, { eventAge: 7_210, providerEnv: 'sandbox' });

    const warning = await publishing().expect(503);
    expect(warning.body.billing).toEqual({ overdueUnboundCheckouts: 1, overduePaymentEvents: 1 });
    expect(warning.body.problems).toContain('Some checkout orders still need to be matched to their provider transactions. Payment has not been confirmed.');
    expect(warning.body.problems).toContain('Some confirmed checkout payments are still waiting for plan activation. Check the billing worker.');

    // A failed API-mode report cannot hide that same live backlog. Exercise the explicit
    // configured-policy argument without starting any real checkout provider.
    await handle.pool.query("delete from job_runs where name = 'billing-mode:api:live'");
    expect(await readConfirmationCounts(handle.db, 'live')).toMatchObject({
      workerBillingModeUnverified: true, overdueUnboundCheckouts: 1, overduePaymentEvents: 1,
    });
  });

  it('preserves an explicit mismatch instead of treating a fresh worker mode as unknown', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:api:live', 100);
    await ran('billing-mode:worker:sandbox', 100);
    const expected = 'BILLING is "live" on the API and "sandbox" on the worker. Plans are not applied until both are set the same.';
    expect((await status().expect(503)).body.problems).toEqual([expected]);
    expect((await publishing().expect(503)).body.problems).toEqual([expected]);
  });

  it('does not require a billing worker report when billing is off', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await ran('billing-mode:api:off', 100);
    await checkoutForMonitor(310, { bound: false });
    expect((await status().expect(200)).body.problems).toEqual([]);
    const monitoring = await publishing().expect(200);
    expect(monitoring.body.problems).toEqual([]);
    expect(monitoring.body.billing).toEqual({ overdueUnboundCheckouts: 0, overduePaymentEvents: 0 });
  });

  it('preserves normal status for a legacy heartbeat but does not report publishing readiness', async () => {
    await ran('worker', 10);
    const response = await status().expect(200);
    expect(response.body).toMatchObject({ status: 'ok', problems: [], postingService: { mode: 'unknown' } });
    await publishing().expect(503);
  });

  it('keeps conflicting fresh reports visible during a worker rollout', async () => {
    await recordWorkerHeartbeat(handle.db, true);
    await recordWorkerHeartbeat(handle.db, false);
    const response = await status().expect(200);
    expect(response.body).toMatchObject({ status: 'ok', problems: [], postingService: { mode: 'mixed' } });
    await publishing().expect(503);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '121 seconds' where name = 'worker:paused'`);
    expect((await status().expect(200)).body.postingService.mode).toBe('active');
    await publishing().expect(200);
  });

  it('uses unknown when a fresh mode no longer matches the shared heartbeat', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await handle.pool.query(`update job_runs set last_run_at = last_run_at + interval '1 millisecond' where name = 'worker'`);
    expect((await status().expect(200)).body.postingService.mode).toBe('unknown');
    await publishing().expect(503);
  });

  it('uses unknown for an expired mode and fails publishing when the worker goes silent', async () => {
    await recordWorkerHeartbeat(handle.db, false);
    await handle.pool.query(
      `update job_runs set last_run_at = now() - interval '121 seconds' where name in ('worker', 'worker:active')`,
    );
    const response = await status().expect(503);
    expect(response.body.postingService.mode).toBe('unknown');
    expect(response.body.problems.join(' ')).toMatch(/Posts are not being posted/);
    await publishing().expect(503);
  });

  it.each([false, true])('keeps real backlog failures in the publishing verdict when paused=%s', async (paused) => {
    await recordWorkerHeartbeat(handle.db, paused);
    await post(11 * 60);
    const health = await status().expect(503);
    const readiness = await publishing().expect(503);
    for (const response of [health, readiness]) expect(response.body.problems.join(' ')).toMatch(/oldest post waiting.*late/);
  });

  it('leaves job and post rows unchanged when reading status', async () => {
    await recordWorkerHeartbeat(handle.db, true);
    await post(5);
    const snapshot = async () => ({
      jobs: (await handle.pool.query(`select * from job_runs order by name`)).rows,
      posts: (await handle.pool.query(`select * from posts order by id`)).rows,
    });
    const before = await snapshot();
    await status().expect(200);
    await publishing().expect(503);
    expect(await snapshot()).toEqual(before);
  });
});

describe('recording runs', () => {
  it('fails when a step after the clean-up check has not finished for over 20 minutes, and says so apart from the check', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    // One step that failed once (the record is then up to 10 minutes old), or twice: not yet a problem.
    await ran('sweep-steps', 1_100);
    await status().expect(200);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '1300 seconds' where name = 'sweep-steps'`);
    const response = await status().expect(503);
    expect(response.body.problems).toEqual([expect.stringMatching(/^A step of the regular clean-up is failing or too slow: every step last finished 130\d seconds ago\.$/)]);
    expect(response.body.cleanUp.everyStepLastFinishedSecondsAgo).toBeGreaterThanOrEqual(1300);
  });

  it('is healthy while the steps finish, and before a worker that records them has ever run', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    expect((await status().expect(200)).body.cleanUp.everyStepLastFinishedSecondsAgo).toBeNull();
    await ran('sweep-steps', 100);
    await status().expect(200);
  });

  it('fails when a video worker that has reported goes silent for over 2 minutes; a copy with none is healthy', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    expect((await status().expect(200)).body.videoService).toEqual({ lastReportedSecondsAgo: null });
    await ran('video-worker', 20);
    expect((await status().expect(200)).body.videoService.lastReportedSecondsAgo).toBeGreaterThanOrEqual(20);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '130 seconds' where name = 'video-worker'`);
    const response = await status().expect(503);
    expect(response.body.problems).toEqual([expect.stringMatching(/^The video service last reported 13\d seconds ago\. Uploaded videos are not being converted\.$/)]);
  });

  it('a step that fails from a worker\'s very first sweep shows too: the worker records its start, once', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await startRun(handle.db, 'sweep-steps', 300);
    await status().expect(200);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '1300 seconds' where name = 'sweep-steps'`);
    // A restart never moves the record: only a sweep whose every step finished does.
    await startRun(handle.db, 'sweep-steps', 300);
    expect((await status().expect(503)).body.problems).toEqual([expect.stringMatching(/^A step of the regular clean-up is failing/)]);
  });

  it('a video worker silent for over a day counts only while a video waits: a retired one stops failing the check by itself', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await ran('video-worker', 86_000);
    await status().expect(503);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '90000 seconds' where name = 'video-worker'`);
    await status().expect(200);
    const account = await handle.pool.query(`insert into accounts default values returning id`);
    await handle.pool.query(`insert into media (account_id, kind, received_at) values ($1, 'video', now())`, [account.rows[0].id]);
    const response = await status().expect(503);
    expect(response.body.problems).toEqual([expect.stringMatching(/^The video service last reported 9000\d seconds ago\. Uploaded videos are not being converted\.$/)]);
    await handle.pool.query(`delete from accounts where id = $1`, [account.rows[0].id]);
  });

  it('says so while stored sign-ins cannot be read with the keys, with the way out, and stops once that is mended', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await ran('sign-ins-unread', 100);
    expect((await status().expect(503)).body.problems).toEqual([
      "Some stored sign-ins cannot be read with the keys in TOKEN_KEYS, so their posts wait. Set TOKEN_KEYS on the API and the worker to the keys they were stored with. A key that is lost for good: take its name out of TOKEN_KEYS, then run rekey with --ask-to-reconnect and that name, which asks those accounts to reconnect.",
    ]);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '700 seconds' where name = 'sign-ins-unread'`);
    await status().expect(200);
  });

  it('says so while a service refuses to save sign-ins with its newest key, and stops by itself', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await ran('newest-key-not-in-use', 100);
    expect((await status().expect(503)).body.problems).toEqual([
      'A running service may not store with its newest key in TOKEN_KEYS (this database has no record of that key, as after a restore), so it saves no new or renewed sign-in. Restart the API and the worker with the same TOKEN_KEYS.',
    ]);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '700 seconds' where name = 'newest-key-not-in-use'`);
    await status().expect(200);
  });

  it('fails when BILLING is set differently on the API and the worker, and not while only one has said', async () => {
    await ran('worker', 10, 3_600);
    await ran('sweep', 100);
    await ran('billing-mode:api:sandbox', 30);
    await status().expect(200);
    await ran('billing-mode:worker:off', 30);
    const response = await status().expect(503);
    expect(response.body.problems).toEqual(['BILLING is "sandbox" on the API and "off" on the worker. Plans are not applied until both are set the same.']);
    await handle.pool.query(`update job_runs set name = 'billing-mode:worker:sandbox' where name = 'billing-mode:worker:off'`);
    await status().expect(200);
  });

  it('keeps the first time a job ran and moves the last', async () => {
    await ran('worker', 500, 500);
    await recordRun(handle.db, 'worker', 30);
    const { rows } = await handle.pool.query(
      `select extract(epoch from now() - last_run_at)::float8 as last, extract(epoch from now() - first_run_at)::float8 as first
       from job_runs where name = 'worker'`,
    );
    expect(rows[0].last).toBeLessThan(5);
    expect(rows[0].first).toBeGreaterThan(400);
  });

  it('beats at once and then on every interval, and stops when asked', async () => {
    const stop = startHeartbeat(handle.db, 50);
    try {
      await waitFor(async () => {
        const { rows } = await handle.pool.query(`select 1 from job_runs where name = 'worker'`);
        return rows.length ? true : undefined;
      }, 2_000, 20);
      const first = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const later = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
      expect(later.rows[0].last_run_at.getTime()).toBeGreaterThan(first.rows[0].last_run_at.getTime());
    } finally {
      // Waits for a beat already on its way, so nothing is written after this.
      await stop();
    }
    const stopped = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = await handle.pool.query(`select last_run_at from job_runs where name = 'worker'`);
    expect(after.rows[0].last_run_at.getTime()).toBe(stopped.rows[0].last_run_at.getTime());
  });

  it('keeps a heartbeat failure private and retries the next beat', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example/app?post=private-words';
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    let calls = 0;
    const stop = startHeartbeat(handle.db, 20, async (db) => {
      calls += 1;
      if (calls === 1) throw new Error(privateDetail);
      await recordRun(db, 'worker', 30);
    });
    try {
      await waitFor(async () => (calls >= 2 ? true : undefined), 2_000, 20);
    } finally {
      await stop();
      error.mockRestore();
    }
    expect(lines).toEqual(['[heartbeat] failed; the next beat will retry']);
    expect(lines.join('\n')).not.toContain(privateDetail);
    expect((await handle.pool.query(`select 1 from job_runs where name = 'worker'`)).rows).toHaveLength(1);
  });

  it('waits, when stopped, for a beat already on its way, and starts none after', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    let written = false;
    // The first beat's write is held until after stop is called: the race, made to happen.
    const record = async (db: typeof handle.db) => {
      calls += 1;
      if (calls === 1) await held;
      await recordRun(db, 'worker', 30);
      written = true;
    };
    const stop = startHeartbeat(handle.db, 20, record);
    const stopping = stop();
    let settled = false;
    void stopping.then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toBe(false);
    expect(written).toBe(false);
    release();
    await stopping;
    expect(written).toBe(true);
    expect(calls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(1);
  });
});
