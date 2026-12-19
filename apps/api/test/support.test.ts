import { accounts, authUsers, callLimits, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { callLimits as createCallLimits } from '../src/call-limit.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, EmailCapReached } from '../src/sign-in/mailer.js';
import { supportMessage } from '../src/support.controller.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

const PATH = '/api/support';
const TO = 'hello@builtiz.com';
const MESSAGE = { topic: 'Billing', message: 'I cannot find my invoice.', reference: 'Invoice 24' };
const accepted = { accepted: true };

describe('support message validation', () => {
  it('accepts each topic and normalizes surrounding space and line endings', () => {
    for (const topic of ['Help', 'Bug report', 'Billing', 'Feedback', 'Feature request']) {
      expect(supportMessage({ topic, message: ' first\r\n second ', reference: ' order 1 ' })).toEqual({
        topic, message: 'first\n second', reference: 'order 1',
      });
    }
    expect(supportMessage({ topic: 'Help', message: 'a'.repeat(2000), reference: 'x'.repeat(120) }).reference).toHaveLength(120);
  });

  it('rejects invalid topics, empty or excessive messages, and references with line breaks', () => {
    for (const data of [null, [], { ...MESSAGE, topic: 'Other' }, { ...MESSAGE, message: ' ' },
      { ...MESSAGE, message: 'x'.repeat(2001) }, { ...MESSAGE, message: '\x00' },
      { ...MESSAGE, reference: 'x'.repeat(121) }, { ...MESSAGE, reference: 'order\nInvoice' },
      { ...MESSAGE, reference: 123 }]) {
      expect(() => supportMessage(data)).toThrow();
    }
  });
});

describe('sending support from a signed-in account', () => {
  let handle: DbHandle;
  let queue: Queue;
  let api: TestApp;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  });
  beforeEach(async () => {
    await forgetEveryone(handle);
    api = await testApp(handle, queue, { supportEnabled: true });
  });
  afterEach(async () => { await api?.close(); });
  afterAll(async () => {
    await queue?.stop();
    await handle?.pool.end();
  });

  it('requires sign-in and defaults to unavailable', async () => {
    await api.browser().post(PATH).send(MESSAGE).expect(401);
    await api.close();
    api = await testApp(handle, queue);
    const person = await api.person();
    const unavailable = await person.agent.post(PATH).send(MESSAGE).expect(503);
    expect(unavailable.body.code).toBe('support_unavailable');
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('does not accept messages when SMTP is unconfigured', async () => {
    await api.close();
    api = await testApp(handle, queue, { supportEnabled: true, signIn: { mail: undefined } });
    const person = await api.person();
    const unavailable = await person.agent.post(PATH).send(MESSAGE).expect(503);
    expect(unavailable.body.code).toBe('support_unavailable');
    expect(api.mailer.sent).toEqual([]);
  });

  it('sends once to the fixed destination with the current verified email and no user-controlled headers', async () => {
    const person = await api.person();
    await person.agent.post(PATH).send({ ...MESSAGE, to: 'other@builtiz.test', email: 'other@builtiz.test', replyTo: 'third@builtiz.test', verifiedReplyTo: 'fourth@builtiz.test', subject: 'Supplied subject' })
      .expect(202, accepted);
    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([{
      to: TO, verifiedReplyTo: person.email, subject: 'Builtiz support · Billing',
      text: `Reply email: ${person.email}\nReference: Invoice 24\n\nI cannot find my invoice.`,
    }]);
    const keys = (await handle.db.select({ key: callLimits.key }).from(callLimits)).map(({ key }) => key);
    expect(keys.filter((key) => key.startsWith('support-'))).toHaveLength(3);
    expect(keys.some((key) => key.includes(person.accountId) || key.includes(person.email) || key.includes('Invoice'))).toBe(false);
  });

  it('refuses an unverified or deleted sender even with a prior authenticated browser', async () => {
    const person = await api.person();
    await handle.db.update(authUsers).set({ emailVerified: false }).where(eq(authUsers.id, person.userId));
    const unverified = await person.agent.post(PATH).send(MESSAGE).expect(403);
    expect(unverified.body.code).toBe('support_email_unverified');
    await handle.db.delete(authUsers).where(eq(authUsers.id, person.userId));
    await handle.db.delete(accounts).where(eq(accounts.id, person.accountId));
    await person.agent.post(PATH).send(MESSAGE).expect(401);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('distinguishes a stale account from an unverified email and sends nothing', async () => {
    const previous = await api.person();
    const current = await api.person();
    const refused = await current.agent.post(PATH).set('x-builtiz-account', previous.accountId).send(MESSAGE).expect(403);
    expect(refused.body.code).toBeUndefined();
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('does not treat a list of addresses as a verified mailbox', async () => {
    const person = await api.person();
    await handle.db.update(authUsers).set({ email: 'one@builtiz.test,two@builtiz.test' }).where(eq(authUsers.id, person.userId));
    const refused = await person.agent.post(PATH).send(MESSAGE).expect(503);
    expect(refused.body.code).toBe('support_unavailable');
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('does not mail a duplicate while awaiting the result of the first send', async () => {
    const person = await api.person();
    let entered!: () => void;
    let finish!: () => void;
    const enteredMail = new Promise<void>((resolve) => { entered = resolve; });
    const sending = new Promise<void>((resolve) => { finish = resolve; });
    const fake = vi.spyOn(api.mailer, 'send').mockImplementationOnce(() => { entered(); return sending; });
    const first = person.agent.post(PATH).send(MESSAGE).then((response) => response.status);
    try {
      await enteredMail;
      await person.agent.post(PATH).send(MESSAGE).expect(409);
    } finally {
      finish();
      expect(await first).toBe(202);
    }
    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it('blocks repeat attempts after an uncertain mail result but releases a known-unsent cap rejection', async () => {
    const person = await api.person();
    const fake = vi.spyOn(api.mailer, 'send');
    fake.mockRejectedValueOnce(new Error('private transport details'));
    const refused = await person.agent.post(PATH).send(MESSAGE).expect(409);
    expect(JSON.stringify(refused.body)).not.toContain('private transport details');
    await person.agent.post(PATH).send(MESSAGE).expect(409);
    expect(fake).toHaveBeenCalledTimes(1);

    const other = { ...MESSAGE, message: 'My renewal date changed.' };
    fake.mockRejectedValueOnce(new EmailCapReached('hour', 30));
    await person.agent.post(PATH).send(other).expect(429);
    await person.agent.post(PATH).send(other).expect(202, accepted);
    expect(fake).toHaveBeenCalledTimes(3);
  });

  it('keeps both confirmed and uncertain handoffs across an API restart', async () => {
    const person = await api.person();
    const other = { ...MESSAGE, message: 'An update on the original message.' };
    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(new Error('transport timeout'));
    await person.agent.post(PATH).send(other).expect(409);
    await api.close();
    api = await testApp(handle, queue, { supportEnabled: true, keepCounts: true });
    const browser = api.browser();
    await browser.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    await browser.post(PATH).send(MESSAGE).expect(202, accepted);
    await browser.post(PATH).send(other).expect(409);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('handles a real mailer cap without attempting provider delivery', async () => {
    const person = await api.person();
    const limits = createCallLimits(handle.db);
    await limits.take('email-hour', 1, 3600);
    const provider = vi.fn(async () => undefined);
    const capped = cappedMailer({ send: provider }, limits, { ...DEFAULT_EMAIL_CAPS, perHour: 1 },
      () => undefined, () => undefined);
    vi.spyOn(api.mailer, 'send').mockImplementationOnce(capped.send);
    await person.agent.post(PATH).send(MESSAGE).expect(429);
    expect(provider).not.toHaveBeenCalled();
    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);
  });

  it('caps unique messages per account and across accounts', async () => {
    const first = await api.person();
    const second = await api.person();
    const third = await api.person();
    for (const [index, person] of [first, second].entries()) {
      for (let n = 1; n <= 3; n++) {
        await person.agent.post(PATH).send({ ...MESSAGE, message: `Question ${index}.${n}` }).expect(202);
      }
    }
    const refused = await first.agent.post(PATH).send({ ...MESSAGE, message: 'Fourth message' }).expect(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    await third.agent.post(PATH).send(MESSAGE).expect(429);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(6);
  });
});
