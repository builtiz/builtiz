import { randomUUID } from 'node:crypto';
import { accounts, authUsers, callLimits, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { callLimits as createCallLimits } from '../src/call-limit.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, EmailCapReached, SupportMailRefused } from '../src/sign-in/mailer.js';
import { supportMessage } from '../src/support.controller.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

const PATH = '/api/support';
const TO = 'hello@builtiz.com';
const MESSAGE = { topic: 'Billing', message: 'I cannot find my invoice.', reference: 'Invoice 24' };
const accepted = { accepted: true };
const SUPPORT_REFERENCE = /^sup_[0-9a-f]{32}$/;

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
  afterEach(async () => { vi.restoreAllMocks(); await api?.close(); });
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

  it('says so when emails to the person do not arrive, and no longer once one did', async () => {
    const person = await api.person();
    const written = async (message: string) => {
      await person.agent.post(PATH).send({ topic: 'Help', message }).expect(202, accepted);
      return api.mailer.sent.filter(({ to }) => to === TO).at(-1)?.text;
    };
    const warning = `Reply email: ${person.email}\nEmails to this address do not arrive: look for another one in the message.\n`;
    await handle.db.update(authUsers).set({ emailRefusedAt: new Date() }).where(eq(authUsers.id, person.userId));
    expect(await written('one')).toContain(warning);
    await handle.db.update(authUsers).set({ emailArrivedAt: new Date(Date.now() + 1000) }).where(eq(authUsers.id, person.userId));
    expect(await written('two')).not.toContain('do not arrive');
  });

  it('sends once to the fixed destination with the current verified email and no user-controlled headers', async () => {
    const person = await api.person();
    const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const sent = await person.agent.post(PATH).send({ ...MESSAGE, to: 'other@builtiz.test', email: 'other@builtiz.test', replyTo: 'third@builtiz.test', verifiedReplyTo: 'fourth@builtiz.test', subject: 'Supplied subject' })
      .expect(202, accepted);
    const reference = sent.headers['x-builtiz-reference'];
    expect(reference).toMatch(SUPPORT_REFERENCE);
    const retry = await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(retry.headers['x-builtiz-reference']).toBe(reference);
    expect(log.mock.calls.map(([line]) => line).filter(line => typeof line === 'string' && line.includes('"event":"support_send"'))).toEqual([
      JSON.stringify({ event: 'support_send', reference, outcome: 'sending' }),
      JSON.stringify({ event: 'support_send', reference, outcome: 'handed_off' }),
    ]);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([{
      to: TO, verifiedReplyTo: person.email, subject: 'Builtiz support · Billing',
      text: `Support reference: ${reference}\nReply email: ${person.email}\nReference: Invoice 24\n\nI cannot find my invoice.`,
    }]);
    const keys = (await handle.db.select({ key: callLimits.key }).from(callLimits)).map(({ key }) => key);
    expect(keys.filter((key) => key.startsWith('support-'))).toHaveLength(4);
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

  it.each(['support-message:', 'support-handoff:'])('suppresses retries if either marker is lost during handoff (%s)', async (prefix) => {
    const person = await api.person();
    const send = api.mailer.send.bind(api.mailer);
    let entered!: () => void;
    let finish!: () => void;
    const enteredMail = new Promise<void>((resolve) => { entered = resolve; });
    const sending = new Promise<void>((resolve) => { finish = resolve; });
    const mail = vi.spyOn(api.mailer, 'send').mockImplementationOnce(async (message) => {
      await send(message);
      entered();
      await sending;
    });
    const first = person.agent.post(PATH).send(MESSAGE).then((response) => response);
    let uncertain;
    try {
      await enteredMail;
      const removed = await handle.pool.query('delete from call_limits where key like $1 returning 1', [`${prefix}%`]);
      expect(removed.rowCount).toBe(1);
      if (prefix === 'support-message:') {
        // The original handoff marker also blocks a retry while mail delivery is still in progress.
        const pending = await person.agent.post(PATH).send(MESSAGE).expect(409);
        expect(pending.body.reference).toMatch(SUPPORT_REFERENCE);
      }
    } finally {
      finish();
      uncertain = await first;
    }
    expect(uncertain.status).toBe(409);
    expect(uncertain.body).toMatchObject({ code: 'support_unconfirmed', reference: expect.stringMatching(SUPPORT_REFERENCE) });
    const retry = await person.agent.post(PATH).send(MESSAGE).expect(409);
    expect(retry.body.reference).toBe(uncertain.body.reference);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);

    await api.close();
    api = await testApp(handle, queue, { supportEnabled: true, keepCounts: true });
    const browser = api.browser();
    await browser.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const afterRestart = await browser.post(PATH).send(MESSAGE).expect(409);
    expect(afterRestart.body.reference).toBe(uncertain.body.reference);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it('preserves an existing completed handoff from an older API without both markers', async () => {
    const person = await api.person();
    const first = await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    const removed = await handle.pool.query(`delete from call_limits where key like 'support-handoff:%' returning 1`);
    expect(removed.rowCount).toBe(1);
    const retry = await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(retry.headers['x-builtiz-reference']).toBe(first.headers['x-builtiz-reference']);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);
  });

  it('correlates uncertain sends without trusting submitted references or logging private fields', async () => {
    const person = await api.person();
    const spoofed = randomUUID();
    const transportDetails = 'private transport credentials';
    const fields = { ...MESSAGE, reference: spoofed };
    const fake = vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(new Error(transportDetails));
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const first = await person.agent.post(PATH).set('x-builtiz-reference', spoofed).send(fields).expect(409);
    expect(first.body).toMatchObject({ code: 'support_unconfirmed', reference: expect.stringMatching(SUPPORT_REFERENCE) });
    expect(first.headers['x-builtiz-reference']).toBe(first.body.reference);

    const retry = await person.agent.post(PATH).send(fields).expect(409);
    expect(retry.body.reference).toBe(first.body.reference);
    expect(fake).toHaveBeenCalledTimes(1);

    const events = warnings.mock.calls.map(([line]) => line).filter(line => typeof line === 'string' && line.includes('"event":"support_send"'));
    expect(events).toEqual([JSON.stringify({ event: 'support_send', reference: first.body.reference, outcome: 'uncertain', stage: 'transport' })]);
    for (const privateValue of [transportDetails, spoofed, person.email, TO, MESSAGE.topic, MESSAGE.message, person.accountId]) {
      expect(JSON.stringify(events)).not.toContain(privateValue);
    }
    expect(fake.mock.calls[0]?.[0].text).toContain(`Support reference: ${first.body.reference}\n`);
  });

  it.each(['raise', 'skip'])('keeps a handoff reserved when recording the result fails (%s)', async (mode) => {
    const person = await api.person();
    await handle.pool.query(`
      create function refuse_support_recording() returns trigger language plpgsql as $$
      begin
        ${mode === 'raise' ? "raise exception 'private database detail';" : 'return null;'}
      end $$;
      create trigger refuse_support_recording before update on call_limits for each row
      when (new.key like 'support-message:%' and new.calls = 2)
      execute function refuse_support_recording();
    `);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const uncertain = await (async () => {
      try {
        return await person.agent.post(PATH).send(MESSAGE).expect(409);
      } finally {
        await handle.pool.query(`drop trigger refuse_support_recording on call_limits; drop function refuse_support_recording();`);
      }
    })();

    const reference = uncertain.body.reference;
    expect(reference).toMatch(SUPPORT_REFERENCE);
    expect(warnings).toHaveBeenCalledWith(JSON.stringify({ event: 'support_send', reference, outcome: 'uncertain', stage: 'recording' }));
    const retry = await person.agent.post(PATH).send(MESSAGE).expect(409);
    expect(retry.body.reference).toBe(reference);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);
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

  it.each([
    { temporary: true, code: 'support_retryable' },
    { temporary: false, code: 'support_unavailable' },
  ])('allows an identical submission after a definitive $code SMTP refusal', async ({ temporary, code }) => {
    const person = await api.person();
    const transportDetail = 'private SMTP refusal detail';
    const refusal = new SupportMailRefused(temporary);
    refusal.message = transportDetail;
    const mail = vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(refusal);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const failed = await person.agent.post(PATH).send(MESSAGE).expect(503);
    expect(failed.body).toMatchObject({ code });
    const logs = JSON.stringify([...info.mock.calls, ...warn.mock.calls, ...errors.mock.calls]);
    for (const privateValue of [transportDetail, person.email, person.accountId, MESSAGE.message, MESSAGE.reference]) {
      expect(failed.text).not.toContain(privateValue);
      expect(logs).not.toContain(privateValue);
    }
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(0);

    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);
  });

  it('keeps both confirmed and uncertain handoffs across an API restart', async () => {
    const person = await api.person();
    const other = { ...MESSAGE, message: 'An update on the original message.' };
    const sent = await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(new Error('transport timeout'));
    const uncertain = await person.agent.post(PATH).send(other).expect(409);
    expect(uncertain.body.reference).toMatch(SUPPORT_REFERENCE);
    await api.close();
    api = await testApp(handle, queue, { supportEnabled: true, keepCounts: true });
    const browser = api.browser();
    await browser.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const sentAfterRestart = await browser.post(PATH).send(MESSAGE).expect(202, accepted);
    const uncertainAfterRestart = await browser.post(PATH).send(other).expect(409);
    expect(sentAfterRestart.headers['x-builtiz-reference']).toBe(sent.headers['x-builtiz-reference']);
    expect(uncertainAfterRestart.body.reference).toBe(uncertain.body.reference);
    expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
  });

  it.each(['email-support-hour', 'email-hour'])('releases the claim if the %s counter fails before SMTP', async (failedKey) => {
    const person = await api.person();
    const limits = createCallLimits(handle.db);
    let failOnce = true;
    const provider = vi.fn(async () => undefined);
    const capped = cappedMailer({ send: provider }, {
      ...limits,
      async take(key, cap, seconds, calls) {
        if (key === failedKey && failOnce) {
          failOnce = false;
          throw new Error('private counter details');
        }
        return limits.take(key, cap, seconds, calls);
      },
    }, DEFAULT_EMAIL_CAPS, () => undefined, () => undefined);
    const mail = vi.spyOn(api.mailer, 'send').mockImplementation(capped.send);
    const failure = await person.agent.post(PATH).send(MESSAGE).expect(503);
    expect(failure.body).toMatchObject({ code: 'support_retryable' });
    expect(JSON.stringify(failure.body)).not.toContain('private counter details');
    expect(provider).not.toHaveBeenCalled();
    expect((await handle.db.select({ key: callLimits.key }).from(callLimits)).some(({ key }) => key.startsWith('support-message:'))).toBe(false);

    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenCalledTimes(2);
  });

  it('reclaims a known-unsent claim when deleting it fails', async () => {
    const person = await api.person();
    await handle.pool.query(`
      drop trigger if exists refuse_support_claim_release on call_limits;
      create or replace function refuse_support_claim_release() returns trigger language plpgsql as $support_release$
      begin
        raise exception 'private release detail';
      end $support_release$;
      create trigger refuse_support_claim_release before delete on call_limits for each row
      when (old.key like 'support-message:%')
      execute function refuse_support_claim_release();
    `);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mail = vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(new EmailCapReached('hour', 30));
    try {
      await person.agent.post(PATH).send(MESSAGE).expect(429);
      expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
      const retained = await handle.pool.query<{ calls: number }>(
        `select calls from call_limits where key like 'support-message:%'`,
      );
      expect(retained.rows.map(({ calls }) => calls)).toContain(0);

      await person.agent.post(PATH).send(MESSAGE).expect(202, accepted);
      expect(mail).toHaveBeenCalledTimes(2);
      expect(api.mailer.sent.filter(({ to }) => to === TO)).toHaveLength(1);
      const recovery = warnings.mock.calls.map(([line]) => line)
        .find((line) => typeof line === 'string' && line.includes('"outcome":"release_recovered"'));
      expect(JSON.parse(recovery as string)).toMatchObject({
        event: 'support_send', reference: expect.stringMatching(SUPPORT_REFERENCE), outcome: 'release_recovered',
      });
      expect(recovery).not.toContain('private release detail');
      expect(recovery).not.toContain(person.email);
      expect(recovery).not.toContain(MESSAGE.message);
    } finally {
      await handle.pool.query(`
        drop trigger if exists refuse_support_claim_release on call_limits;
        drop function if exists refuse_support_claim_release();
      `);
    }
  });

  it('keeps a failed release private when both recovery writes fail', async () => {
    const person = await api.person();
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mail = vi.spyOn(api.mailer, 'send').mockRejectedValueOnce(new EmailCapReached('hour', 30));
    try {
      await handle.pool.query(`
        create function refuse_support_claim_delete() returns trigger language plpgsql as $support_delete$
        begin
          raise exception 'private delete detail';
        end $support_delete$;
        create trigger refuse_support_claim_delete before delete on call_limits for each row
        when (old.key like 'support-message:%')
        execute function refuse_support_claim_delete();

        create function refuse_support_claim_reset() returns trigger language plpgsql as $support_reset$
        begin
          raise exception 'private reset detail';
        end $support_reset$;
        create trigger refuse_support_claim_reset before update on call_limits for each row
        when (new.key like 'support-message:%' and new.calls = 0)
        execute function refuse_support_claim_reset();
      `);
      const failed = await person.agent.post(PATH).send(MESSAGE).expect(409);
      const reference = failed.body.reference;
      expect(failed.body).toMatchObject({ code: 'support_unconfirmed', reference: expect.stringMatching(SUPPORT_REFERENCE) });
      expect(failed.headers['x-builtiz-reference']).toBe(reference);
      expect(warnings).toHaveBeenCalledWith(JSON.stringify({
        event: 'support_send', reference, outcome: 'uncertain', stage: 'release_recording',
      }));
      const retained = await handle.pool.query<{ calls: number }>(
        `select calls from call_limits where key like 'support-message:%'`,
      );
      expect(retained.rows.map(({ calls }) => calls)).toContain(1);
      const logs = JSON.stringify([...info.mock.calls, ...warnings.mock.calls, ...errors.mock.calls]);
      for (const privateValue of ['private delete detail', 'private reset detail', person.email, MESSAGE.message]) {
        expect(logs).not.toContain(privateValue);
        expect(failed.text).not.toContain(privateValue);
      }

      const retry = await person.agent.post(PATH).send(MESSAGE).expect(409);
      expect(retry.body).toMatchObject({ code: 'support_unconfirmed', reference });
      expect(retry.headers['x-builtiz-reference']).toBe(reference);
      expect(mail).toHaveBeenCalledTimes(1);
      expect(api.mailer.sent.filter(({ to }) => to === TO)).toEqual([]);
    } finally {
      await handle.pool.query(`
        drop trigger if exists refuse_support_claim_delete on call_limits;
        drop trigger if exists refuse_support_claim_reset on call_limits;
        drop function if exists refuse_support_claim_delete();
        drop function if exists refuse_support_claim_reset();
      `);
    }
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
