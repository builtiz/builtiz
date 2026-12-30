import { createHmac } from 'node:crypto';
import { authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readMailWebhook, RESEND_WEBHOOK_PATH } from '../src/mail-webhook.js';
import { reportError } from '../src/error-reports.js';
import { MailNotSent, reportingMailer } from '../src/sign-in/mailer.js';
import { mailFailureReporter, type MailFailureReporter } from '../src/sign-in/service-mailer.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

vi.mock('../src/error-reports.js', async (original) => ({ ...(await original<typeof import('../src/error-reports.js')>()), reportError: vi.fn() }));

/** What the mail service says of an address: kept for the person it belongs to, from a signed event only. */
let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let ada: TestPerson;
/** The API's one reporter of mail failures, and the clock it reads. */
let reportFailure: MailFailureReporter;
let clock: number;

const SECRET = `whsec_${Buffer.alloc(24, 9).toString('base64')}`;
const MAIL = { smtpUrl: 'smtp://unused.test', from: 'Builtiz <hello@builtiz.test>' };
const NOW = new Date('2026-12-27T12:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.mocked(reportError).mockClear();
  await forgetEveryone(handle);
  clock = NOW.getTime();
  reportFailure = mailFailureReporter('api', () => clock);
  api = await testApp(handle, queue, { proxySecrets: ['a-proxy-secret-for-tests-0123456789'], mailWebhook: { db: handle.db, ...readMailWebhook({ RESEND_WEBHOOK_SECRET: SECRET }, MAIL)!, now: () => NOW.getTime(), reportFailure } });
  ada = await api.person('ada@builtiz.test');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await api.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

interface Sent {
  type: string;
  to?: string[];
  from?: string;
  createdAt?: string;
  bounce?: string;
  failed?: unknown;
}
const event = ({ type, to = ['ada@builtiz.test'], from = 'Builtiz <hello@builtiz.test>', createdAt = at(0), bounce, failed }: Sent) =>
  JSON.stringify({ type, created_at: createdAt, data: { email_id: 'an-id', from, to, subject: 'x', ...(bounce ? { bounce: { type: bounce, subType: 'General', message: 'no such mailbox' } } : {}), ...(failed === undefined ? {} : { failed }) } });
const sign = (body: string, seconds: number, secret = SECRET, id = 'msg_1') =>
  `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${seconds}.${body}`).digest('base64')}`;
/** As Resend calls: the API's own address, with no proxy secret, no origin and no cookie. */
function send(body: string, { seconds = NOW.getTime() / 1000, signature = sign(body, seconds) }: { seconds?: number; signature?: string } = {}) {
  return request(api.app.getHttpServer()).post(RESEND_WEBHOOK_PATH).set({ 'content-type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': String(seconds), 'svix-signature': signature }).send(body);
}
const refusedAt = async (email = 'ada@builtiz.test') => (await handle.db.select({ at: authUsers.emailRefusedAt }).from(authUsers).where(eq(authUsers.email, email)))[0]?.at?.toISOString() ?? null;
const toldInTheApp = async (who = ada) => (await who.agent.get('/api/me').expect(200)).body.emailRefused;

describe("the mail service's webhook", () => {
  it.each([
    ['bounced for good', { type: 'email.bounced', bounce: 'Permanent' }],
    ['was marked as spam', { type: 'email.complained' }],
    ['is on the list Resend no longer sends to', { type: 'email.suppressed' }],
  ])('tells the person in the app when an email %s, and nobody else', async (_, sent) => {
    const bo = await api.person('bo@builtiz.test');
    expect(await toldInTheApp()).toBe(false);
    await send(event({ ...sent, to: ['Ada@Builtiz.test'] })).expect(200);
    expect(await toldInTheApp()).toBe(true);
    expect(await toldInTheApp(bo)).toBe(false);
  });

  it('keeps nothing from an event that says no such thing', async () => {
    await send(event({ type: 'email.bounced', bounce: 'Transient' })).expect(200);
    await send(event({ type: 'email.bounced', bounce: 'Undetermined' })).expect(200);
    await send(event({ type: 'email.opened' })).expect(200);
    await send(event({ type: 'email.suppressed', to: ['ada@builtiz.test', 'bo@builtiz.test'] })).expect(200);
    await send(event({ type: 'email.suppressed', from: 'Another product <hi@other.test>' })).expect(200);
    await send(event({ type: 'email.suppressed', from: 'Builtiz <hello@notbuiltiz.test>' })).expect(200);
    await send(event({ type: 'email.suppressed', createdAt: 'yesterday' })).expect(200);
    for (const odd of ['null', '5', '[]', '{}', 'not json', '{"type":"email.suppressed","data":null}']) await send(odd).expect(200);
    expect(await refusedAt()).toBeNull();
  });

  it.each([
    [{ reason: 'reached_daily_quota' }, 'MAIL_DAILY_QUOTA'],
    [{ reason: 'ada@builtiz.test: something new' }, 'MAIL_FAILED'],
    [{ reason: 5 }, 'MAIL_FAILED'],
    [null, 'MAIL_FAILED'],
  ])('reports an email the service could not send (%j) by a code of ours, and says nothing to the person', async (failed, code) => {
    await send(event({ type: 'email.failed', failed })).expect(200);
    const reported = vi.mocked(reportError).mock.calls;
    expect(reported.map(([error, place]) => [(error as MailNotSent).code, place])).toEqual([[code, { where: 'api', route: 'mail-service', each: true }]]);
    expect(String((reported[0]![0] as Error).stack)).not.toContain('ada@');
    expect(await refusedAt()).toBeNull();
    expect(vi.mocked(console.log).mock.calls.flat().join(' ')).not.toContain('ada@');
  });

  it('reports a repeated failure once in ten minutes, and takes every event', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const codes = () => vi.mocked(reportError).mock.calls.map(([error]) => (error as MailNotSent).code);
    const quota = event({ type: 'email.failed', failed: { reason: 'reached_daily_quota' } });
    for (let i = 0; i < 12; i++) await send(quota).expect(200);
    expect(codes()).toEqual(['MAIL_DAILY_QUOTA']);
    // Another kind is heard at once, from the webhook and from an email the API sends itself.
    await send(event({ type: 'email.failed', failed: { reason: 'something new' } })).expect(200);
    const signInRefused = Object.assign(new Error('bad password'), { code: 'EAUTH' });
    const mailer = reportingMailer({ send: async () => Promise.reject(signInRefused) }, reportFailure);
    await expect(mailer.send({ to: 'ada@builtiz.test', subject: 'x', text: 'x' })).rejects.toBe(signInRefused);
    expect(codes()).toEqual(['MAIL_DAILY_QUOTA', 'MAIL_FAILED', 'MAIL_SIGN_IN_REFUSED']);
    clock += 10 * 60_000 - 1;
    await send(quota).expect(200);
    expect(codes()).toHaveLength(3);
    clock += 1;
    await send(quota).expect(200);
    expect(codes().slice(3)).toEqual(['MAIL_DAILY_QUOTA']);
    expect(log).toHaveBeenCalledWith('[email] MAIL_DAILY_QUOTA: 12 more since the last report');
    expect(await refusedAt()).toBeNull();
  });

  it('tries a report that was not sent again with the next event', async () => {
    const failed = event({ type: 'email.failed', failed: { reason: 'reached_daily_quota' } });
    vi.mocked(reportError).mockReturnValueOnce('dropped');
    for (let i = 0; i < 3; i++) await send(failed).expect(200);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("reports no failed email of another product's, and none from a call that was not signed", async () => {
    const failed = { reason: 'reached_daily_quota' };
    await send(event({ type: 'email.failed', failed, from: 'Another product <hi@other.test>' })).expect(200);
    await send(event({ type: 'email.failed', failed }), { signature: 'v1,' }).expect(400);
    await send(event({ type: 'email.bounced', bounce: 'Permanent' })).expect(200);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('takes an event about an address with no account, and names it nowhere', async () => {
    await send(event({ type: 'email.suppressed', to: ['stranger@builtiz.test'] })).expect(200);
    expect(await handle.db.select().from(authUsers)).toHaveLength(1);
    expect(vi.mocked(console.log).mock.calls.flat().join(' ')).not.toContain('stranger');
  });

  it("goes by the events' own times: a later email that arrived ends it, an earlier one or a repeat changes nothing", async () => {
    await send(event({ type: 'email.suppressed', createdAt: at(-10) })).expect(200);
    await send(event({ type: 'email.delivered', createdAt: at(-20) })).expect(200);
    expect(await refusedAt()).toBe(at(-10));
    await send(event({ type: 'email.complained', createdAt: at(-15) })).expect(200);
    expect(await refusedAt()).toBe(at(-10));
    await send(event({ type: 'email.delivered', createdAt: at(-5) })).expect(200);
    expect(await toldInTheApp()).toBe(false);
    // Resend sends the first one again, and one that was on its way for a while.
    await send(event({ type: 'email.suppressed', createdAt: at(-10) })).expect(200);
    await send(event({ type: 'email.complained', createdAt: at(-6) })).expect(200);
    expect(await toldInTheApp()).toBe(false);
    await send(event({ type: 'email.complained', createdAt: at(-4) })).expect(200);
    expect(await toldInTheApp()).toBe(true);
  });

  it('refuses a call Resend did not sign, or signed too long ago, and changes nothing', async () => {
    const body = event({ type: 'email.suppressed' });
    const now = NOW.getTime() / 1000;
    await send(body, { signature: sign(body, now, `whsec_${Buffer.alloc(24, 1).toString('base64')}`) }).expect(400);
    await send(body, { signature: sign(`${body} `, now) }).expect(400);
    await send(body, { signature: sign(body, now, SECRET, 'msg_2') }).expect(400);
    await send(body, { signature: 'v1,' }).expect(400);
    await send(body, { signature: sign(body, now).replace('v1,', 'v2,') }).expect(400);
    await send(body, { seconds: now - 301 }).expect(400);
    await send(body, { seconds: now + 301 }).expect(400);
    await request(api.app.getHttpServer()).post(RESEND_WEBHOOK_PATH).send(body).expect(400);
    await request(api.app.getHttpServer()).get(RESEND_WEBHOOK_PATH).expect(405);
    expect(await refusedAt()).toBeNull();
    // While the secret changes, Resend signs with both: one that matches is enough.
    await send(body, { signature: `v1,${Buffer.alloc(32).toString('base64')} ${sign(body, now)}`, seconds: now }).expect(200);
    expect(await refusedAt()).toBe(at(0));
  });

  it('asks Resend to send the event again when it could not be kept', async () => {
    await handle.db.execute(sql`alter table auth_users rename column email_refused_at to away`);
    try {
      await send(event({ type: 'email.suppressed' })).expect(503);
    } finally {
      await handle.db.execute(sql`alter table auth_users rename column away to email_refused_at`);
    }
    await send(event({ type: 'email.suppressed' })).expect(200);
    expect(await toldInTheApp()).toBe(true);
  });

  it('answers 404 on a copy without the secret, and a secret in another shape stops the start', async () => {
    const without = await testApp(handle, queue);
    await request(without.app.getHttpServer()).post(RESEND_WEBHOOK_PATH).set('svix-signature', 'v1,x').send('{}').expect(404);
    await without.close();
    expect(readMailWebhook({}, MAIL)).toBeUndefined();
    expect(readMailWebhook({ RESEND_WEBHOOK_SECRET: ' ' }, MAIL)).toBeUndefined();
    expect(readMailWebhook({ RESEND_WEBHOOK_SECRET: SECRET }, { ...MAIL, from: 'hello@Builtiz.test' })?.domain).toBe('builtiz.test');
    for (const secret of ['re_an_api_key', 'whsec_', 'whsec_c2hvcnQ=', 'whsec_not base64 at all, but long enough']) expect(() => readMailWebhook({ RESEND_WEBHOOK_SECRET: secret }, MAIL)).toThrow('starts with whsec_');
    expect(() => readMailWebhook({ RESEND_WEBHOOK_SECRET: SECRET }, undefined)).toThrow('without email settings');
  });
});
