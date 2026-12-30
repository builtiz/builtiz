import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { ErrorEvent } from '@sentry/nestjs';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reportBillingAlarm } from '../src/billing/billing-job.js';
import { billingFor, liveNeedsErrorReports } from '../src/billing/plans.js';
import { EmailCapReached, MAIL_SERVICE_ROUTE, MailNotSent } from '../src/sign-in/mailer.js';
import { closeErrorReports, errorLabel, errorReportsOn, framesOf, isStopAbort, reportedJob, reportError, scrubEvent, startErrorReports } from '../src/error-reports.js';
import { FakeNetwork } from '../src/fake-network.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { HealthController } from '../src/health.controller.js';
import { SendError } from '../src/http-client.js';
import { publishPost, type NetworkAdapter } from '../src/publisher.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';
import { startSentryStandIn, type Envelope, type SentryStandIn } from './sentry-stand-in.js';

/**
 * Error reports at Sentry, on the wire (the measurement slice, pull request 6). A stand-in Sentry keeps every
 * envelope; a canary sits in every place a person's words or a secret could be, and in the errors themselves
 * (a Drizzle error's message and params, Postgres's detail). It reaches no envelope, and each envelope holds
 * nothing but an error event.
 */

const CANARY = `BUILTIZ-CANARY-${Math.random().toString(36).slice(2, 10)}`;
const APP_PASSWORD = 'cana-ryap-ppas-swrd';
/**
 * Words a post could hold that Sentry's own stack parser reads as frames once they are in an error's message (as in
 * a Drizzle error's params): " at " in a line, an address with a query and a port, and a line shaped as V8's own.
 */
const WORDS = `Launch day at ${CANARY}, meet me at the Blue Door\nlaunch at https://example.com/x?token=${CANARY}:8080:1\n    at ${CANARY} (/app/${CANARY}.js:1:2)`;

let handle: DbHandle;
let queue: Queue;
let sentry: SentryStandIn;
let bluesky: BlueskyStandIn;
let plain: TestApp;
let reporting: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  bluesky = await startBlueskyStandIn();
  bluesky.addAccount('builder.test', APP_PASSWORD, `Bea ${CANARY}`);
  const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: bluesky.url });
  // The same API without reports, built before they start, to compare its answers with.
  plain = await testApp(handle, queue, { networks });
  sentry = await startSentryStandIn();
  await startErrorReports({ SENTRY_DSN: sentry.dsn }, 'api');
  reporting = await testApp(handle, queue, { networks });
});

afterAll(async () => {
  await closeErrorReports();
  await reporting.close();
  await plain.close();
  await bluesky.close();
  await sentry.close();
  await queue.stop();
  await handle.pool.end();
});

/** Every envelope holds only error events, and none holds the canary anywhere. */
function expectClean(envelopes: Envelope[]): ErrorEvent[] {
  expect(envelopes.length).toBeGreaterThan(0);
  for (const envelope of envelopes) {
    expect(envelope.raw).not.toContain(CANARY);
    expect(envelope.items.map((item) => item.type)).toEqual(['event']);
  }
  return envelopes.flatMap((envelope) => envelope.items.map((item) => item.payload as ErrorEvent));
}

describe('error reports', () => {
  it('reports a route that failed, with its type, code and route and none of its words, and answers as before', async () => {
    const person = await reporting.person();
    const other = await plain.person();
    await handle.db.execute(sql`alter table draft_texts rename to draft_texts_away`);
    let answers: Array<{ status: number; text: string; type: string | undefined }>;
    try {
      // The canary in the query, a header, the body, and the log just before.
      console.log(`about to fail ${CANARY}`);
      const send = async (agent: typeof person.agent) => {
        const answer = await agent.post(`/api/drafts?words=${CANARY}`).set('x-note', CANARY).send({ title: `Title ${CANARY}`, text: WORDS });
        return { status: answer.status, text: answer.text, type: answer.headers['content-type'] as string | undefined };
      };
      answers = [await send(other.agent), await send(person.agent)];
    } finally {
      await handle.db.execute(sql`alter table draft_texts_away rename to draft_texts`);
    }
    // The answer is Nest's own 500, the same with reports on as off.
    expect(answers[0]!.status).toBe(500);
    expect(answers[1]).toEqual(answers[0]);

    const [event] = expectClean(await sentry.waitFor(1));
    expect(event!.tags).toEqual({ where: 'api', route: 'POST /api/drafts' });
    const values = event!.exception!.values!;
    // The thrown error and its cause: Drizzle's, then Postgres's own with its code (the table does not exist).
    expect(values.map((value) => value.value)).toContain('code 42P01');
    for (const value of values) expect(value.type).toMatch(/^[A-Za-z]+$/);
    expect(Object.keys(event!).sort()).toEqual(expect.arrayContaining(['event_id', 'exception', 'tags']));
    for (const left of ['request', 'user', 'extra', 'contexts', 'breadcrumbs', 'message', 'logentry', 'server_name', 'transaction', 'modules']) {
      expect(event).not.toHaveProperty(left);
    }
    for (const frame of values.flatMap((value) => value.stacktrace?.frames ?? [])) expect(Object.keys(frame)).not.toContain('vars');
  });

  it("reports billing's alarms by their code and their own route, with none of their sentence", async () => {
    sentry.envelopes.length = 0;
    reportBillingAlarm('BILLING_KEY_REFUSED');
    reportBillingAlarm('BILLING_SECOND_SUBSCRIPTION');
    // The one alarm raised by the API (the webhook's route) says so.
    reportBillingAlarm('BILLING_EVENT_UNREADABLE', 'api');
    const events = expectClean(await sentry.waitFor(3));
    expect(events.map((event) => [event.exception!.values!.at(-1)!.type, event.exception!.values!.at(-1)!.value, event.tags])).toEqual([
      ['BillingAlarm', 'code BILLING_KEY_REFUSED', { where: 'worker', route: 'billing-key' }],
      ['BillingAlarm', 'code BILLING_SECOND_SUBSCRIPTION', { where: 'worker', route: 'billing-second' }],
      ['BillingAlarm', 'code BILLING_EVENT_UNREADABLE', { where: 'api', route: 'billing-unreadable' }],
    ]);
    for (const envelope of sentry.envelopes) expect(envelope.raw).not.toContain('PADDLE_API_KEY');
  });

  it('reports a reached email cap by its code and its own route', async () => {
    sentry.envelopes.length = 0;
    reportError(new EmailCapReached('hour', 200), { where: 'api', route: 'email-cap', each: true });
    reportError(new EmailCapReached('day', 1000), { where: 'worker', route: 'email-cap', each: true });
    const events = expectClean(await sentry.waitFor(2));
    expect(events.map((event) => [event.exception!.values!.at(-1)!.type, event.exception!.values!.at(-1)!.value, event.tags])).toEqual([
      ['EmailCapReached', 'code EMAIL_CAP_HOUR', { where: 'api', route: 'email-cap' }],
      ['EmailCapReached', 'code EMAIL_CAP_DAY', { where: 'worker', route: 'email-cap' }],
    ]);
  });

  it('reports an email the mail service did not take by its code and its own route, the same one twice in a row too', async () => {
    sentry.envelopes.length = 0;
    for (const where of ['api', 'worker', 'worker'] as const) reportError(new MailNotSent('MAIL_REFUSED'), { where, route: MAIL_SERVICE_ROUTE, each: true });
    const events = expectClean(await sentry.waitFor(3));
    expect(events.map((event) => [event.exception!.values!.at(-1)!.type, event.exception!.values!.at(-1)!.value, event.tags])).toEqual([
      ['MailNotSent', 'code MAIL_REFUSED', { where: 'api', route: 'mail-service' }],
      ['MailNotSent', 'code MAIL_REFUSED', { where: 'worker', route: 'mail-service' }],
      ['MailNotSent', 'code MAIL_REFUSED', { where: 'worker', route: 'mail-service' }],
    ]);
  });

  it('sends the same billing alarm twice in a row twice: the second may be another person, and Sentry would drop it as a repeat', async () => {
    sentry.envelopes.length = 0;
    for (let i = 0; i < 2; i += 1) reportBillingAlarm('BILLING_SET_ASIDE');
    const events = expectClean(await sentry.waitFor(2));
    expect(events.map((event) => event.exception!.values!.at(-1)!.value)).toEqual(['code BILLING_SET_ASIDE', 'code BILLING_SET_ASIDE']);
    // What told Sentry's SDK the two apart is not sent: they still group as one issue there.
    for (const event of events) expect(event).not.toHaveProperty('fingerprint');
  });

  it('does not report a refusal', async () => {
    sentry.envelopes.length = 0;
    const person = await reporting.person();
    await person.agent.get(`/api/drafts/${CANARY}`).expect(404);
    await person.agent.post('/api/drafts').send('not json').set('content-type', 'application/json').expect(400);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toEqual([]);
  });

  it("reports a worker job's database error, whose message and detail quote the canary, then throws it on", async () => {
    sentry.envelopes.length = 0;
    await handle.db.execute(sql`create table if not exists error_report_probe (words text unique)`);
    try {
      await handle.db.execute(sql`insert into error_report_probe values (${CANARY})`);
      const twice = reportedJob('publish', () => handle.db.execute(sql`insert into error_report_probe values (${CANARY})`));
      // Postgres's own detail says: Key (words)=(the canary) already exists.
      await expect(twice).rejects.toMatchObject({ cause: { code: '23505', detail: expect.stringContaining(CANARY) } });
      await expect(reportedJob('check', () => handle.db.execute(sql`select ${CANARY}::int`))).rejects.toThrow(CANARY);
    } finally {
      await handle.db.execute(sql`drop table error_report_probe`);
    }
    const events = expectClean(await sentry.waitFor(2));
    expect(events.map((event) => event.tags)).toEqual([
      { where: 'worker', route: 'publish' },
      { where: 'worker', route: 'check' },
    ]);
    expect(events[0]!.exception!.values!.map((value) => value.value)).toContain('code 23505');
    expect(events[1]!.exception!.values!.map((value) => value.value)).toContain('code 22P02');
  });

  it('reports a job that rejected with something that is not an error', async () => {
    sentry.envelopes.length = 0;
    await expect(reportedJob('sweep', () => Promise.reject(CANARY))).rejects.toBe(CANARY);
    await expect(reportedJob('sweep', () => Promise.reject({ words: CANARY, code: CANARY }))).rejects.toMatchObject({ words: CANARY });
    const events = expectClean(await sentry.waitFor(2));
    for (const event of events) expect(event.exception!.values!.map((value) => [value.type, value.value])).toEqual([['NonError', '']]);
  });

  it('does not report a job while the worker is stopping, and reports one the queue ended at its time limit', async () => {
    sentry.envelopes.length = 0;
    await expect(reportedJob('publish', () => Promise.reject(new Error(CANARY)), () => true)).rejects.toThrow(CANARY);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toEqual([]);
    await expect(reportedJob('publish', () => Promise.reject(Object.assign(new Error(CANARY), { name: 'AbortError' })), () => false)).rejects.toThrow(CANARY);
    const [event] = expectClean(await sentry.waitFor(1));
    expect(event!.tags).toEqual({ where: 'worker', route: 'publish' });
  });

  it("reports a connector's own bug (a TypeError), which the publisher records as a lost answer; never a SendError", async () => {
    sentry.envelopes.length = 0;
    const broken = (where: 'prepare' | 'publish', error: unknown): NetworkAdapter => {
      const fake = new FakeNetwork();
      return Object.assign(Object.create(fake) as NetworkAdapter, {
        name: 'fake',
        ...(where === 'prepare' ? { prepare: async () => Promise.reject(error) } : {}),
        publish: where === 'publish' ? async () => Promise.reject(error) : fake.publish.bind(fake),
      });
    };
    // Independent failures need separate destinations. An uncertain send blocks its own account.
    const due = async () => (await seedPost(handle, { text: `Due ${CANARY}`, publishAt: new Date(Date.now() - 60_000) })).id;
    // A bug after arming: recorded as unclear (it may have been sent), and reported with its type only.
    expect(await publishPost({ db: handle.db, network: broken('publish', new TypeError(`cannot read ${CANARY}`)), queue }, await due())).toBe('unconfirmed');
    // A bug while preparing: nothing was sent, and it is reported too.
    expect(await publishPost({ db: handle.db, network: broken('prepare', new TypeError(`cannot read ${CANARY}`)), queue }, await due())).toBe('not_sent');
    // What the network said is not a bug: not reported.
    expect(await publishPost({ db: handle.db, network: broken('publish', new SendError('not_sent', `no ${CANARY}`)), queue }, await due())).toBe('not_sent');
    // Ended by the job's signal while the worker stops: not reported.
    const stopped = new AbortController();
    stopped.abort();
    expect(await publishPost({ db: handle.db, network: broken('publish', new TypeError(CANARY)), queue, stopping: () => true }, await due(), stopped.signal)).toBe('unconfirmed');
    const events = expectClean(await sentry.waitFor(2));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toHaveLength(2);
    expect(events.map((event) => [event.tags, event.exception!.values!.at(-1)!.type])).toEqual([
      [{ where: 'worker', route: 'publish' }, 'TypeError'],
      [{ where: 'worker', route: 'publish' }, 'TypeError'],
    ]);
  });

  it("reports a publish the queue's time limit ended (a connector that hung) by its network, with nothing of the post", async () => {
    sentry.envelopes.length = 0;
    const person = await reporting.person();
    const hung: NetworkAdapter = Object.assign(Object.create(new FakeNetwork()) as NetworkAdapter, {
      name: 'fake',
      publish: async () => Promise.reject(Object.assign(new Error(`aborted ${CANARY}`), { name: 'AbortError' })),
    });
    const post = await seedPost(handle, { accountId: person.accountId, text: `Due ${CANARY}`, publishAt: new Date(Date.now() - 60_000), network: 'bluesky' });
    const limit = new AbortController();
    limit.abort();
    await publishPost({ db: handle.db, network: hung, queue, stopping: () => false }, post.id, limit.signal).catch(() => undefined);
    const [event] = expectClean(await sentry.waitFor(1));
    expect(event!.tags).toEqual({ where: 'worker', route: 'publish', network: 'bluesky' });
    expect(event!.exception!.values!.map((value) => value.type)).toEqual(['PublishTimedOut']);
  });

  it('reports a sign-in check that failed (answered 503) and a status check whose database failed, once per outage', async () => {
    sentry.envelopes.length = 0;
    const person = await reporting.person();
    const failSignIn = async () => {
      await handle.db.execute(sql`alter table auth_sessions rename to auth_sessions_away`);
      try {
        for (const path of [`/api/drafts?note=${CANARY}`, '/api/drafts', '/api/posts']) {
          const answer = await person.agent.get(path);
          expect(answer.status).toBe(503);
          expect(answer.body.message).toBe("Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
        }
      } finally {
        await handle.db.execute(sql`alter table auth_sessions_away rename to auth_sessions`);
      }
    };
    // Three failed requests in one outage: one report.
    await failSignIn();
    const [signIn] = expectClean(await sentry.waitFor(1));
    expect(signIn!.tags).toEqual({ where: 'api', route: 'GET /api/drafts' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toHaveLength(1);
    // The check works again, then fails again: a new outage, reported once more. (Another error in between, since
    // Sentry's own dedupe drops the same error sent twice in a row.)
    await person.agent.get('/api/drafts').expect(200);
    reportError(new RangeError(CANARY), { where: 'api', route: 'GET /api/between' });
    await failSignIn();
    await sentry.waitFor(3);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(expectClean(sentry.envelopes).map((event) => event.tags?.route)).toEqual(['GET /api/drafts', 'GET /api/between', 'GET /api/drafts']);

    sentry.envelopes.length = 0;
    await handle.db.execute(sql`alter table job_runs rename to job_runs_away`);
    try {
      await reporting.browser().get('/api/status').expect(503);
      await reporting.browser().get('/api/status').expect(503);
    } finally {
      await handle.db.execute(sql`alter table job_runs_away rename to job_runs`);
    }
    const [status] = expectClean(await sentry.waitFor(1));
    expect(status!.tags).toEqual({ where: 'api', route: 'GET /api/status' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toHaveLength(1);
  });

  it('does not report a readiness check whose database failed: the host polls it, and its 503 tells the host', async () => {
    sentry.envelopes.length = 0;
    const failing = new Proxy(handle.db, {
      get(target, name) {
        if (name === 'execute') return () => Promise.reject(new Error(CANARY));
        const value = Reflect.get(target, name, target) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    const health = new HealthController(failing, 0);
    for (let i = 0; i < 3; i += 1) await expect(health.readyz()).rejects.toMatchObject({ status: 503 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sentry.envelopes).toEqual([]);
  });

  it("leaves out only the stop's own abort: any other error while stopping is reported", async () => {
    sentry.envelopes.length = 0;
    const signal = AbortSignal.abort();
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(isStopAbort(true, signal.reason, signal)).toBe(true);
    expect(isStopAbort(true, abort, signal)).toBe(true);
    expect(isStopAbort(true, abort)).toBe(true);
    expect(isStopAbort(true, new TypeError(CANARY), signal)).toBe(false);
    expect(isStopAbort(true, abort, new AbortController().signal)).toBe(false);
    expect(isStopAbort(false, abort, signal)).toBe(false);
    await expect(reportedJob('publish', () => Promise.reject(new TypeError(CANARY)), (error) => isStopAbort(true, error, signal))).rejects.toThrow(CANARY);
    const [event] = expectClean(await sentry.waitFor(1));
    expect(event!.exception!.values!.at(-1)!.type).toBe('TypeError');
  });

  it('sends at most 10 a minute from one place, and counts the rest in the log', async () => {
    sentry.envelopes.length = 0;
    for (let i = 0; i < 14; i += 1) reportError(new Error(`${CANARY} ${i}`), { where: 'api', route: 'GET /api/burst' });
    reportError(new Error(CANARY), { where: 'api', route: 'GET /api/other' });
    await sentry.waitFor(11);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(expectClean(sentry.envelopes).map((event) => event.tags?.route)).toEqual([...Array<string>(10).fill('GET /api/burst'), 'GET /api/other']);
    // An alarm sent each time keeps the same limit.
    sentry.envelopes.length = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The caller is told which were not sent, so one that is said once per plan can be said again.
    const answers: unknown[] = [];
    for (let i = 0; i < 14; i += 1) answers.push(reportBillingAlarm('BILLING_PLAN_NOT_READ'));
    errors.mockRestore();
    expect(answers).toEqual([...Array<undefined>(10).fill(undefined), ...Array<string>(4).fill('dropped')]);
    await sentry.waitFor(10);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(expectClean(sentry.envelopes).map((event) => event.tags?.route)).toEqual(Array<string>(10).fill('billing-not-read'));
  });

  it('adds no header to the calls Builtiz makes to a network, and the post goes out once', async () => {
    await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
    const person = await reporting.person();
    const connected = await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD }).expect(200);
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: bluesky.url });
    const network = networkRouter(handle.db, networks, new FakeNetwork());
    const post = await seedPost(handle, { accountId: person.accountId, text: `Due ${CANARY}`, publishAt: new Date(Date.now() - 60_000), socialAccountId: connected.body.account.id, network: 'bluesky' });
    expect(await reportedJob('publish', () => publishPost({ db: handle.db, network, queue }, post.id))).toBe('posted');
    expect(bluesky.creates).toBe(1);
    const names = bluesky.headerNames.flat();
    expect(names.length).toBeGreaterThan(0);
    for (const added of ['sentry-trace', 'baggage', 'traceparent', 'tracestate']) expect(names).not.toContain(added);
  });
});

describe('the allowlist', () => {
  it('keeps the type, code, place and frames, and drops everything else', () => {
    const cause = Object.assign(new Error(`detail ${CANARY}`), { code: '23505', detail: CANARY });
    cause.stack = `Error: detail ${CANARY}\n    at ${CANARY} (/app/${CANARY}?x:1:2)`;
    const error = new Error(`Failed query: ${CANARY}`, { cause });
    const event = {
      event_id: 'abc',
      timestamp: 1,
      level: 'error',
      platform: 'node',
      environment: 'production',
      release: 'r1',
      server_name: CANARY,
      transaction: CANARY,
      message: CANARY,
      logentry: { message: CANARY },
      request: { url: `https://api/x?${CANARY}`, data: CANARY, headers: { cookie: CANARY } },
      user: { id: CANARY, ip_address: '1.2.3.4' },
      extra: { words: CANARY },
      contexts: { os: { name: CANARY } },
      breadcrumbs: [{ message: CANARY }],
      tags: { where: 'api', route: `GET /api/x?${CANARY}`, other: CANARY },
      fingerprint: [CANARY],
      exception: {
        values: [
          { type: 'Error', value: `detail ${CANARY}` },
          {
            type: `Weird ${CANARY}`,
            value: `Failed query: ${CANARY}`,
            mechanism: { type: 'generic', handled: true, data: { words: CANARY } },
            stacktrace: { frames: [{ filename: `/app/x.js?${CANARY}`, function: 'run', lineno: 3, colno: 4, in_app: true, vars: { text: CANARY }, context_line: CANARY }] },
          },
        ],
      },
    } as unknown as ErrorEvent;
    const scrubbed = scrubEvent(event, { originalException: error });
    expect(JSON.stringify(scrubbed)).not.toContain(CANARY);
    // The thrown error's frames are this test's own, newest last.
    expect(scrubbed.exception!.values![1]!.stacktrace!.frames!.at(-1)!.filename).toMatch(/error-reports\.test\.ts$/);
    expect(scrubbed).toEqual({
      event_id: 'abc',
      timestamp: 1,
      level: 'error',
      platform: 'node',
      environment: 'production',
      release: 'r1',
      tags: { where: 'api' },
      exception: {
        values: [
          { type: 'Error', value: 'code 23505' },
          { type: 'Error', value: '', mechanism: { type: 'generic', handled: true }, stacktrace: { frames: expect.any(Array) } },
        ],
      },
    });
  });

  it("reads frames from the error's own stack, never from the words of its message", () => {
    const error = new Error(`Failed query: insert\nparams: ${WORDS}`);
    const frames = framesOf(error)!;
    expect(frames.length).toBeGreaterThan(0);
    expect(JSON.stringify(frames)).not.toContain(CANARY);
    expect(JSON.stringify(frames)).not.toContain('Blue Door');
    // The newest frame (last, as Sentry lists them) is this test's own line.
    expect(frames.at(-1)!.filename).toMatch(/error-reports\.test\.ts$/);
    // A stack that does not start with its message gives no frames at all.
    const odd = new Error(CANARY);
    odd.stack = `    at ${CANARY} (/app/x.js:1:2)`;
    expect(framesOf(odd)).toBeUndefined();
  });

  it('keeps the frames of an error whose message is short, or also part of its header', () => {
    for (const message of ['r', 'E', 'Error', 'o:']) expect(framesOf(new Error(message))?.length, message).toBeGreaterThan(0);
    expect(framesOf(new TypeError('T'))?.length).toBeGreaterThan(0);
  });

  it('gives no frames when the stack holds more than this error: a message changed after it was read, or a cause added on', () => {
    // Cut inside a line. (Cut exactly at a line's end, with every line after it shaped as a frame of this code, it
    // cannot be told from a real stack: a known limit, reached by no library Builtiz uses.)
    const shortened = new Error(`first line at ${CANARY}\n    at ${CANARY} (${process.cwd()}/${CANARY}.js:555:1234)`);
    void shortened.stack;
    shortened.message = 'first line';
    expect(framesOf(shortened)).toBeUndefined();
    const emptied = new Error(`    at ${CANARY} (${process.cwd()}/x.js:1:2)`);
    void emptied.stack;
    emptied.message = '';
    expect(framesOf(emptied)).toBeUndefined();
    const outer = new Error('outer');
    outer.stack += `\nCaused by: ${new Error(`inner\n    at ${CANARY} (${process.cwd()}/x.js:1:2)`).stack}`;
    expect(framesOf(outer)).toBeUndefined();
    // A frame outside the code's own folder (a made-up path in the words) is never kept.
    const odd = new Error('one line');
    odd.stack = `Error: one line\n    at ${CANARY} (/elsewhere/${CANARY}.js:1:2)`;
    expect(framesOf(odd)).toBeUndefined();
  });

  it("keeps the frames of Node's own coded errors, and an AggregateError's first code", () => {
    // Node writes its coded errors' first line as `RangeError [ERR_OUT_OF_RANGE]: …` (the test runner rewrites it, so set here).
    const coded = Object.assign(new RangeError('The value of "size" is out of range.'), { code: 'ERR_OUT_OF_RANGE' });
    coded.stack = coded.stack!.replace(/^RangeError: /, 'RangeError [ERR_OUT_OF_RANGE]: ');
    expect(framesOf(coded)?.length).toBeGreaterThan(0);
    const both = new AggregateError([Object.assign(new Error('a'), { code: 'ECONNREFUSED' })], CANARY);
    const event = { exception: { values: [{ type: 'AggregateError', value: CANARY }] } } as unknown as ErrorEvent;
    expect(scrubEvent(event, { originalException: both }).exception!.values![0]!.value).toBe('code ECONNREFUSED');
  });

  it('sends nothing of an error whose fields throw when read', () => {
    const hostile = new Error('x');
    Object.defineProperty(hostile, 'stack', { get: () => { throw new Error(CANARY); } });
    const event = { exception: { values: [{ type: 'Error', value: CANARY }] } } as unknown as ErrorEvent;
    expect(scrubEvent(event, { originalException: hostile }).exception).toEqual({ values: [{ type: 'Error', value: '' }] });
  });

  it('stays off, and says so, with a DSN Sentry cannot read: reports never stop the start', async () => {
    await closeErrorReports();
    await startErrorReports({ SENTRY_DSN: 'not-a-dsn' }, 'worker');
    expect(errorReportsOn()).toBe(false);
    // Except with live billing, whose alarms reach a person only through reports: the API and the worker refuse to
    // start (`readBilling` only sees that the setting is not empty). The sandbox and billing off start as before.
    expect(() => liveNeedsErrorReports(billingFor('live'), errorReportsOn())).toThrow('BILLING=live needs error reports, and they did not start: check SENTRY_DSN.');
    expect(() => liveNeedsErrorReports(billingFor('sandbox'), errorReportsOn())).not.toThrow();
    expect(() => liveNeedsErrorReports(undefined, errorReportsOn())).not.toThrow();
    expect(() => liveNeedsErrorReports(billingFor('live'), true)).not.toThrow();
    // Reports that are off are not "dropped": nothing is to be said again.
    expect(reportBillingAlarm('BILLING_SET_ASIDE')).toBeUndefined();
  });

  it('stays off, and says so, when Sentry itself fails to start: reports never stop the start', async () => {
    await closeErrorReports();
    const lines: string[] = [];
    const error = console.error;
    console.error = (line: string) => void lines.push(line);
    try {
      // Sentry's code cannot load, or its setup throws.
      await expect(startErrorReports({ SENTRY_DSN: sentry.dsn }, 'worker', () => Promise.reject(new Error(CANARY)))).resolves.toBeUndefined();
      const real = await import('@sentry/nestjs');
      const throwing = { ...real, init: () => { throw new TypeError(CANARY); } } as typeof real;
      await expect(startErrorReports({ SENTRY_DSN: sentry.dsn }, 'api', async () => throwing)).resolves.toBeUndefined();
    } finally {
      console.error = error;
    }
    expect(errorReportsOn()).toBe(false);
    expect(lines.join('\n')).not.toContain(CANARY);
    expect(lines.filter((line) => line.startsWith('[errors] Sentry could not start'))).toEqual([
      '[errors] Sentry could not start (Error), so no errors are reported. The worker carries on.',
      '[errors] Sentry could not start (TypeError), so no errors are reported. The api carries on.',
    ]);
  });

  it("answers 'dropped', and says so, when Sentry refuses the report itself: a caller that says a thing once says it again", async () => {
    await closeErrorReports();
    const real = await import('@sentry/nestjs');
    const refusing = { ...real, captureException: () => { throw new TypeError(CANARY); } } as typeof real;
    await startErrorReports({ SENTRY_DSN: sentry.dsn }, 'worker', async () => refusing);
    expect(errorReportsOn()).toBe(true);
    const lines: string[] = [];
    const error = console.error;
    console.error = (line: string) => void lines.push(line);
    try {
      expect(reportBillingAlarm('BILLING_PLAN_NOT_READ')).toBe('dropped');
    } finally {
      console.error = error;
      await closeErrorReports();
    }
    expect(lines.join('\n')).not.toContain(CANARY);
    expect(lines.filter((line) => line.includes('not sent to Sentry'))).toHaveLength(1);
  });

  it('is off without SENTRY_DSN', async () => {
    await closeErrorReports();
    expect(errorReportsOn()).toBe(false);
    await startErrorReports({}, 'api');
    expect(errorReportsOn()).toBe(false);
    await startErrorReports({ SENTRY_DSN: sentry.dsn }, 'api');
    expect(errorReportsOn()).toBe(true);
  });

  it("never loads Sentry's code without SENTRY_DSN: only error-reports.ts names it, and only to import it when set", () => {
    const source = new URL('../src/', import.meta.url);
    const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
    for (const name of files) {
      const text = readFileSync(new URL(name, source), 'utf8');
      const named = text.split('\n').filter((line) => line.includes('@sentry/'));
      if (name === 'error-reports.ts') {
        expect(named.every((line) => /^import type .* from '@sentry\/nestjs';$/.test(line) || /^type Sentry = typeof import\('@sentry\/nestjs'\);$/.test(line) || /= \(\) => import\('@sentry\/nestjs'\),$/.test(line))).toBe(true);
      } else expect(named, name).toEqual([]);
    }
  });

  it('stops within its limit when Sentry does not answer', async () => {
    await closeErrorReports();
    const silent = await startSentryStandIn({ hang: true });
    try {
      await startErrorReports({ SENTRY_DSN: silent.dsn }, 'worker');
      await expect(reportedJob('sweep', () => Promise.reject(new Error('stuck')))).rejects.toThrow('stuck');
      await silent.waitFor(1);
      const started = performance.now();
      await closeErrorReports(500);
      expect(performance.now() - started).toBeLessThan(1_500);
    } finally {
      await silent.close();
    }
  });
});

describe('errorLabel, for a log line', () => {
  it("says a failed query's type and code, never its parameters (a post's words) or its message", () => {
    const words = 'CANARY the words of a post';
    const cause = Object.assign(new Error(`value too long: ${words}`), { code: '22001', detail: words });
    const label = errorLabel(new DrizzleQueryError('insert into "posts" ("text") values ($1)', [words], cause));
    expect(label).toBe('DrizzleQueryError (code 22001)');
    expect(label).not.toContain('CANARY');
    expect(errorLabel('a string thrown')).toBe('NonError');
  });
});
