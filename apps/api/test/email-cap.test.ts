import type { DbHandle } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callLimits } from '../src/call-limit.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, emailCapsFromEnv, EmailCapReached, emails, EmailRecipientCapReached, EMAILS_TO_ONE_ADDRESS_PER_HOUR, memoryMailer, recipientKey, SupportMailCounterUnavailable, type Email } from '../src/sign-in/mailer.js';
import { termsChangeEmail } from '../src/terms-change-email.js';
import { freshDb } from './helpers.js';

let handle: DbHandle;
beforeAll(async () => {
  handle = await freshDb();
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table call_limits`);
});
afterAll(async () => {
  await handle.pool.end();
});

const SECRET = 'a-secret-for-tests-only-0123456789abcdef';
const counts = async () => Object.fromEntries((await handle.db.execute<{ key: string; calls: number }>(sql`select key, calls from call_limits`)).rows.map((row) => [row.key, row.calls]));

const email = (n: number): Email => ({ to: `person-${n}@builtiz.test`, subject: 'Confirm your email for Builtiz', text: 'x' });

/** One process's mailer: its own memory, the shared count. */
function process_(some: { perHour: number; perDay: number; signInPerHour?: number; signInPerDay?: number } = { perHour: 3, perDay: 5 }) {
  const caps = { signInPerHour: 100, signInPerDay: 100, ...some };
  const inner = memoryMailer();
  const alarms: EmailCapReached[] = [];
  const lines: string[] = [];
  const mailer = cappedMailer(inner, callLimits(handle.db), caps, (reached) => alarms.push(reached), (line) => lines.push(line), (to, kind) => recipientKey(to, SECRET, kind));
  return { inner, alarms, lines, mailer };
}

describe('the welcome and a change of the terms each use at most a quarter of the general budget', () => {
  const welcome = (n: number) => emails.welcome(`person-${n}@builtiz.test`, 'https://app.builtiz.test');
  const termsChange = (n: number) => termsChangeEmail({ to: `person-${n}@builtiz.test`, document: 'terms', startsOn: '2027-02-01', changes: ['Builtiz may now change a price once a year.'] });

  it('leaves the rest for the emails about posts, and neither uses up the other', async () => {
    const api = process_({ perHour: 12, perDay: 100 });
    for (let n = 0; n < 3; n++) await api.mailer.send(termsChange(n));
    for (let n = 3; n < 10; n++) await expect(api.mailer.send(termsChange(n))).rejects.toMatchObject({ code: 'EMAIL_CAP_TERMS_CHANGE_HOUR', cap: 3 });
    for (let n = 0; n < 3; n++) await api.mailer.send(welcome(n));
    for (let n = 3; n < 10; n++) await expect(api.mailer.send(welcome(n))).rejects.toMatchObject({ code: 'EMAIL_CAP_WELCOME_HOUR', cap: 3 });
    // The refused ones took nothing from the budget the others share.
    expect(await counts()).toMatchObject({ 'email-hour': 6 });
    for (let n = 0; n < 6; n++) await api.mailer.send(email(n));
    await expect(api.mailer.send(email(7))).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR' });
    expect(api.alarms.map((reached) => reached.budget)).toEqual(['terms-change', 'welcome', 'all']);
  });

  it('is none of a budget too small to share: the emails about posts have it all', async () => {
    const api = process_({ perHour: 3, perDay: 3 });
    await expect(api.mailer.send(welcome(1))).rejects.toMatchObject({ code: 'EMAIL_CAP_WELCOME_HOUR', cap: 0 });
    for (let n = 0; n < 3; n++) await api.mailer.send(email(n));
  });

  it('is sent uncounted when the count cannot be made, as any email but support', async () => {
    const inner = memoryMailer();
    const broken = { take: async () => Promise.reject(new Error('down')), refused: () => undefined, remember: () => undefined };
    await cappedMailer(inner, broken, DEFAULT_EMAIL_CAPS, () => undefined, () => undefined).send(welcome(1));
    expect(inner.sent).toHaveLength(1);
  });
});

describe('Support uses only part of the general mail budget', () => {
  const support: Email = { to: 'help@builtiz.test', verifiedReplyTo: 'ada@builtiz.test', subject: 'Builtiz support', text: 'Question' };

  it('shares a ceiling across concurrent API processes and restarts, leaving room for account and security mail', async () => {
    const first = process_(DEFAULT_EMAIL_CAPS);
    const second = process_(DEFAULT_EMAIL_CAPS);
    const burst = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => (i % 2 ? first : second).mailer.send(support)));
    expect(burst.filter(result => result.status === 'fulfilled')).toHaveLength(6);
    expect(first.inner.sent.length + second.inner.sent.length).toBe(6);
    await expect(process_(DEFAULT_EMAIL_CAPS).mailer.send(support)).rejects.toMatchObject({ code: 'EMAIL_CAP_SUPPORT_HOUR' });
    expect(await counts()).toMatchObject({ 'email-hour': 6, 'email-day': 6 });
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes'
      where key in ('email-support-hour', 'email-hour')`);
    const restarted = process_(DEFAULT_EMAIL_CAPS);
    for (let i = 0; i < 4; i++) await restarted.mailer.send(support);
    await expect(restarted.mailer.send(support)).rejects.toMatchObject({ code: 'EMAIL_CAP_SUPPORT_DAY', cap: 10 });
    expect(await counts()).toMatchObject({ 'email-hour': 4, 'email-day': 10 });
    await restarted.mailer.send(email(1));
    await restarted.mailer.send(emails.passwordChanged('bea@builtiz.test', 'https://app.builtiz.test'));
    await restarted.mailer.send(emails.resetPassword('bea@builtiz.test', 'https://app.builtiz.test/r'));
    expect(await counts()).toMatchObject({ 'email-hour': 6, 'email-day': 12, 'email-sign-in-hour': 1, 'email-sign-in-day': 1 });
    expect(restarted.inner.sent).toHaveLength(7);
    expect(restarted.lines.join(' ')).not.toContain(support.verifiedReplyTo);
  });

  it('does not add capacity when the shared budget has already been spent', async () => {
    const api = process_({ perHour: 5, perDay: 10 });
    for (let i = 0; i < 5; i++) await api.mailer.send(email(i));
    await expect(api.mailer.send(support)).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR' });
    expect(api.inner.sent).toHaveLength(5);
  });

  it('protects a small configured budget and rejects conflicting exemptions', async () => {
    const api = process_({ perHour: 4, perDay: 8 });
    await expect(api.mailer.send(support)).rejects.toMatchObject({ code: 'EMAIL_CAP_SUPPORT_HOUR', cap: 0 });
    await expect(api.mailer.send({ ...support, anyoneCanAsk: 'link' })).rejects.toThrow('exemption');
    await expect(api.mailer.send({ ...support, security: 'password' })).rejects.toThrow('exemption');
    for (let i = 0; i < 4; i++) await api.mailer.send(email(i));
    expect(api.inner.sent).toHaveLength(4);
  });

  it.each(['email-support-hour', 'email-support-day', 'email-hour', 'email-day'])('never sends support if %s cannot be counted', async failing => {
    const inner = memoryMailer();
    const limits = callLimits(handle.db);
    const guarded = cappedMailer(inner, { ...limits, take: async (key, cap, seconds) => {
      if (key === failing) throw new Error('count unavailable');
      return limits.take(key, cap, seconds);
    } }, DEFAULT_EMAIL_CAPS, () => undefined);
    await expect(guarded.send(support)).rejects.toBeInstanceOf(SupportMailCounterUnavailable);
    expect(inner.sent).toEqual([]);
  });
});

describe('The cap on emails', () => {
  it('sends up to the hour\'s cap, then refuses each email loudly: logged every time, reported once', async () => {
    const api = process_();
    for (let n = 0; n < 3; n += 1) await api.mailer.send(email(n));
    await expect(api.mailer.send(email(3))).rejects.toBeInstanceOf(EmailCapReached);
    await expect(api.mailer.send(email(4))).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR', window: 'hour', cap: 3 });
    expect(api.inner.sent).toHaveLength(3);
    // Every email that was not sent is in the log, by its subject and never by its address.
    expect(api.lines).toHaveLength(2);
    expect(api.lines[0]).toContain('NOT SENT');
    expect(api.lines[0]).toContain('Confirm your email for Builtiz');
    expect(api.lines.join(' ')).not.toContain('@builtiz.test');
    // One report for the window, not one an email.
    expect(api.alarms.map((alarm) => alarm.code)).toEqual(['EMAIL_CAP_HOUR']);
  });

  it('the API and the worker share one count, and each reports once', async () => {
    const api = process_();
    const worker = process_();
    await api.mailer.send(email(0));
    await worker.mailer.send(email(1));
    await api.mailer.send(email(2));
    await expect(worker.mailer.send(email(3))).rejects.toBeInstanceOf(EmailCapReached);
    await expect(api.mailer.send(email(4))).rejects.toBeInstanceOf(EmailCapReached);
    expect(api.inner.sent.length + worker.inner.sent.length).toBe(3);
    expect(api.alarms).toHaveLength(1);
    expect(worker.alarms).toHaveLength(1);
  });

  it('sends again when the hour has passed, until the day\'s cap', async () => {
    for (let n = 0; n < 3; n += 1) await process_().mailer.send(email(n));
    await expect(process_().mailer.send(email(3))).rejects.toMatchObject({ window: 'hour' });
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = 'email-hour'`);
    const later = process_();
    await later.mailer.send(email(4));
    await later.mailer.send(email(5));
    // The day's fifth was the last: 3, then 2 in the next hour.
    await expect(later.mailer.send(email(6))).rejects.toMatchObject({ code: 'EMAIL_CAP_DAY', window: 'day', cap: 5 });
    expect(later.inner.sent).toHaveLength(2);
    expect(later.alarms.map((alarm) => alarm.code)).toEqual(['EMAIL_CAP_DAY']);
    // Just before the day ends it still refuses; after it, it sends.
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = 'email-hour'`);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '23 hours 59 minutes' where key = 'email-day'`);
    await expect(process_().mailer.send(email(7))).rejects.toMatchObject({ window: 'day' });
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = 'email-hour'`);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '24 hours 1 second' where key = 'email-day'`);
    const tomorrow = process_();
    await tomorrow.mailer.send(email(8));
    expect(tomorrow.inner.sent).toHaveLength(1);
  });

  it('a count that cannot be made sends the email, and says so in the log', async () => {
    const inner = memoryMailer();
    const lines: string[] = [];
    const marker = 'postgres://owner:private-password@db.example query=select_private_token';
    const broken = { take: () => Promise.reject(new Error(marker)), refused: () => undefined, remember: () => undefined };
    await cappedMailer(inner, broken, { perHour: 1, perDay: 1, signInPerHour: 1, signInPerDay: 1 }, () => undefined, (line) => lines.push(line)).send(email(0));
    expect(inner.sent).toHaveLength(1);
    expect(lines.join(' ')).toContain('sent uncounted');
    expect(lines.join(' ')).not.toContain(marker);
  });

  it('a send that fails at the mail service still fails, as before', async () => {
    const failing = { send: () => Promise.reject(new Error('smtp down')) };
    await expect(cappedMailer(failing, callLimits(handle.db), { perHour: 5, perDay: 5, signInPerHour: 5, signInPerDay: 5 }, () => undefined).send(email(0))).rejects.toThrow('smtp down');
  });

  it('sign-in emails have a budget of their own and pass it when reached: sent, counted, reported once; any other email over its cap is not sent', async () => {
    const api = process_({ perHour: 2, perDay: 4, signInPerHour: 3, signInPerDay: 4 });
    // Every other email's cap is reached: confirm, reset and "you already have an account" still go, and count apart.
    await api.mailer.send(email(0));
    await api.mailer.send(email(1));
    await expect(api.mailer.send(email(2))).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR' });
    await api.mailer.send(emails.finishSignUp('ada@builtiz.test', 'https://app.builtiz.test/c'));
    await api.mailer.send(emails.resetPassword('bea@builtiz.test', 'https://app.builtiz.test/r'));
    await api.mailer.send(emails.alreadyHaveAccount('cy@builtiz.test', 'https://app.builtiz.test'));
    expect(await counts()).toMatchObject({ 'email-hour': 3, 'email-day': 2, 'email-sign-in-hour': 3, 'email-sign-in-day': 3 });
    expect(api.alarms.map((alarm) => alarm.code)).toEqual(['EMAIL_CAP_HOUR']);
    // Their own hour is reached: nobody can sign in without them, so they are still sent, and the cap is reported
    // once under its own code. Then the day's cap, the same way.
    await api.mailer.send(emails.finishSignUp('dee@builtiz.test', 'https://app.builtiz.test/c'));
    await api.mailer.send(emails.resetPassword('eve@builtiz.test', 'https://app.builtiz.test/r'));
    await api.mailer.send(emails.finishSignUp('fay@builtiz.test', 'https://app.builtiz.test/c'));
    expect(api.inner.sent).toHaveLength(8);
    expect(api.alarms.map((alarm) => alarm.code)).toEqual(['EMAIL_CAP_HOUR', 'EMAIL_CAP_SIGN_IN_HOUR', 'EMAIL_CAP_SIGN_IN_DAY']);
    expect(api.alarms[1]).toMatchObject({ window: 'hour', cap: 3 });
    expect(api.lines.filter((line) => line.includes('NOT SENT'))).toHaveLength(1);
    expect(api.lines.filter((line) => line.includes('sent past the cap'))).toHaveLength(3);
    // Passing their own cap never spends the other budget, and any other email over its cap is still not sent.
    expect(await counts()).toMatchObject({ 'email-hour': 3, 'email-day': 2 });
    await expect(api.mailer.send(email(3))).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR' });
    expect(api.inner.sent).toHaveLength(8);
    expect(api.lines.join(' ')).not.toContain('@builtiz.test');
  });

  it('the security emails pass a reached cap: sent, counted, reported once, never logged as not sent', async () => {
    const api = process_({ perHour: 1, perDay: 3 });
    await api.mailer.send(email(0));
    const assistant = { name: 'Claude', address: 'claude.ai', canPost: false, settingsLink: 'https://app.builtiz.test/settings' };
    await api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test'));
    await api.mailer.send(emails.assistantConnected('ada@builtiz.test', assistant));
    await api.mailer.send(emails.assistantMayDoMore('ada@builtiz.test', assistant));
    await api.mailer.send(emails.passwordChanged('bea@builtiz.test', 'https://app.builtiz.test'));
    expect(api.inner.sent).toHaveLength(5);
    // Counted until each cap is reached, so the report says when; one report a window.
    expect(await counts()).toMatchObject({ 'email-hour': 2, 'email-day': 4 });
    expect(api.alarms.map((alarm) => alarm.code)).toEqual(['EMAIL_CAP_HOUR', 'EMAIL_CAP_DAY']);
    expect(api.lines.filter((line) => line.includes('NOT SENT'))).toHaveLength(0);
    expect(api.lines.filter((line) => line.includes('sent past the cap'))).toHaveLength(4);
    // Any other email is still held.
    await expect(api.mailer.send(email(1))).rejects.toBeInstanceOf(EmailCapReached);
    // A signed-in person can send these in a loop (change the password again and again), so one address gets 5 an
    // hour, counted from the first; the rest are not sent. Another address still gets its own.
    // (The first of each kind in a day is apart from that count: 3 of ada's 3 so far, so 5 more go.)
    for (let n = 0; n < 5; n += 1) await api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test'));
    await expect(api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await expect(api.mailer.send(emails.assistantConnected('Ada+x@Builtiz.test', assistant))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await api.mailer.send(emails.passwordChanged('bea@builtiz.test', 'https://app.builtiz.test'));
    expect(api.inner.sent).toHaveLength(11);
    expect(api.lines.join(' ')).not.toContain('@builtiz.test');
  });

  it('security emails to one address: the first of a kind in a day, then 5 an hour and 10 a day; the ones over it never spend the shared budget', async () => {
    let api = process_({ perHour: 100, perDay: 100 });
    const sent = () => api.inner.sent.length;
    const loop = async (times: number) => {
      const outcomes: string[] = [];
      for (let n = 0; n < times; n += 1) outcomes.push(await api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test')).then(() => 'sent', (error: Error) => error.name));
      return outcomes;
    };
    // The cap is far away: counted by address all the same, so a loop cannot fill everyone's budget.
    expect(await loop(8)).toEqual([...Array<string>(6).fill('sent'), ...Array<string>(2).fill('EmailRecipientCapReached')]);
    expect(await counts()).toMatchObject({ 'email-hour': 6, 'email-day': 6 });
    expect(api.alarms).toEqual([]);
    expect(api.lines.filter((line) => line.includes('NOT SENT'))).toHaveLength(2);
    // The next hour: 5 more, and that is the day's 10 for this address.
    // (A process remembers a refusal until its window ends, so the next hour is another process here.)
    const nextHour = async () => {
      await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = ${recipientKey('ada@builtiz.test', SECRET, 'security')}`);
      api = process_({ perHour: 100, perDay: 100 });
    };
    await nextHour();
    expect(await loop(6)).toEqual([...Array<string>(5).fill('sent'), 'EmailRecipientCapReached']);
    await nextHour();
    expect(await loop(2)).toEqual(['EmailRecipientCapReached', 'EmailRecipientCapReached']);
    expect(await counts()).toMatchObject({ 'email-hour': 11, 'email-day': 11 });
    // Another person's security email still goes.
    await api.mailer.send(emails.passwordChanged('bea@builtiz.test', 'https://app.builtiz.test'));
    expect(sent()).toBe(1);
    // The day's hash is kept a day, not two like other counts: gone at 25 hours, there at 23.
    const day = recipientKey('ada@builtiz.test', SECRET, 'security-day');
    expect(day.startsWith('email-to-day:')).toBe(true);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '23 hours' where key = ${day}`);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '25 hours' where key = ${recipientKey('bea@builtiz.test', SECRET, 'security-first:password')}`);
    await callLimits(handle.db).take('anything', 5, 60);
    await expect.poll(async () => Object.keys(await counts()).filter((key) => key.startsWith('email-to-day:')).sort()).toEqual([day, recipientKey('ada@builtiz.test', SECRET, 'security-first:password')].sort());
  });

  it('a takeover cannot be kept quiet by using up the count: after a run of password changes, the first "assistant connected" still goes', async () => {
    const api = process_({ perHour: 100, perDay: 100 });
    const assistant = { name: 'Claude', address: 'claude.ai', canPost: true, settingsLink: 'https://app.builtiz.test/settings' };
    const outcome = (sending: Promise<void>) => sending.then(() => 'sent', (error: Error) => error.name);
    for (let n = 0; n < 6; n += 1) expect(await outcome(api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test')))).toBe('sent');
    expect(await outcome(api.mailer.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test')))).toBe('EmailRecipientCapReached');
    // The count is used up, in the same hour: each other kind's first email of the day still goes, once.
    expect(await outcome(api.mailer.send(emails.assistantConnected('ada@builtiz.test', assistant)))).toBe('sent');
    expect(await outcome(api.mailer.send(emails.assistantMayDoMore('Ada+x@builtiz.test', assistant)))).toBe('sent');
    expect(await outcome(api.mailer.send(emails.assistantConnected('ada@builtiz.test', assistant)))).toBe('EmailRecipientCapReached');
    expect(api.inner.sent.map((sent) => sent.subject).slice(-2)).toEqual([emails.assistantConnected('x', assistant).subject, emails.assistantMayDoMore('x', assistant).subject]);
    // At a reached cap too: a first of its kind passes it like the rest.
    const capped = process_({ perHour: 1, perDay: 100 });
    expect(await outcome(capped.mailer.send(email(0)))).toBe('EmailCapReached');
    expect(await outcome(capped.mailer.send(emails.assistantConnected('bea@builtiz.test', assistant)))).toBe('sent');
  });

  it('the worker\'s mailer counts no address: a security email from it is an email like any other, held at the cap', async () => {
    const inner = memoryMailer();
    const lines: string[] = [];
    const worker = cappedMailer(inner, callLimits(handle.db), { perHour: 1, perDay: 5, signInPerHour: 5, signInPerDay: 5 }, () => undefined, (line) => lines.push(line));
    await worker.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test'));
    await expect(worker.send(emails.passwordChanged('ada@builtiz.test', 'https://app.builtiz.test'))).rejects.toMatchObject({ code: 'EMAIL_CAP_HOUR' });
    expect(inner.sent).toHaveLength(1);
    expect(Object.keys(await counts()).filter((key) => key.startsWith('email-to'))).toEqual([]);
    expect(lines.filter((line) => line.includes('NOT SENT'))).toHaveLength(1);
  });

  it('one address gets at most 5 of those emails an hour, whoever asks; the refused ones count nowhere and report nothing', async () => {
    expect(EMAILS_TO_ONE_ADDRESS_PER_HOUR).toBe(5);
    const api = process_({ perHour: 50, perDay: 50 });
    const worker = process_({ perHour: 50, perDay: 50 });
    // Written another way, it is the same address.
    await api.mailer.send(emails.resetPassword('Ada@Builtiz.test ', 'https://app.builtiz.test/r'));
    await worker.mailer.send(emails.finishSignUp('ada@builtiz.test', 'https://app.builtiz.test/c'));
    for (let n = 0; n < 3; n += 1) await api.mailer.send(emails.finishSignUp('ada@builtiz.test', 'https://app.builtiz.test/c'));
    await expect(api.mailer.send(emails.resetPassword('ada@builtiz.test', 'https://app.builtiz.test/r'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await expect(worker.mailer.send(emails.finishSignUp('ADA@builtiz.test', 'https://app.builtiz.test/c'))).rejects.toMatchObject({ code: 'EMAIL_CAP_RECIPIENT' });
    expect(api.inner.sent.length + worker.inner.sent.length).toBe(5);
    // Another address is another count.
    await api.mailer.send(emails.resetPassword('bea@builtiz.test', 'https://app.builtiz.test/r'));
    expect((await counts())['email-sign-in-hour']).toBe(6);
    // "You already have an account" carries no link, so it is counted apart: a stranger who sends 5 of those cannot
    // use up a person's reset emails, and gets no more than 5 through either.
    for (let n = 0; n < 5; n += 1) await api.mailer.send(emails.alreadyHaveAccount('cy@builtiz.test', 'https://app.builtiz.test'));
    await expect(api.mailer.send(emails.alreadyHaveAccount('cy@builtiz.test', 'https://app.builtiz.test'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await api.mailer.send(emails.resetPassword('cy@builtiz.test', 'https://app.builtiz.test/r'));
    // What was not sent is not in the hour's or the day's count, and no report is made: a stranger could send without end.
    const now = await counts();
    expect(now['email-sign-in-hour']).toBe(12);
    expect(now['email-sign-in-day']).toBe(12);
    expect(now['email-hour']).toBeUndefined();
    expect([...api.alarms, ...worker.alarms]).toEqual([]);
    expect(api.lines).toHaveLength(2);
    expect(api.lines[0]).toContain('NOT SENT');
    expect(api.lines[0]).toContain('Reset your Builtiz password');
    expect([...api.lines, ...worker.lines].join(' ').toLowerCase()).not.toContain('ada@');
    // The address itself is nowhere in the table: a keyed hash.
    const keys = Object.keys(now);
    expect(keys.join(' ').toLowerCase()).not.toContain('ada');
    expect(keys.filter((key) => /^email-to:[0-9a-f]{64}$/.test(key))).toHaveLength(4);
    // After the hour the address gets its emails again.
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '59 minutes' where key like 'email-to:%'`);
    await expect(process_({ perHour: 50, perDay: 50 }).mailer.send(emails.resetPassword('ada@builtiz.test', 'https://app.builtiz.test/r'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key like 'email-to:%'`);
    const later = process_({ perHour: 50, perDay: 50 });
    await later.mailer.send(emails.resetPassword('ada@builtiz.test', 'https://app.builtiz.test/r'));
    expect(later.inner.sent).toHaveLength(1);
  });

  it('a person\'s own emails are never held by the cap for one address', async () => {
    const api = process_({ perHour: 50, perDay: 50 });
    // Undo, late posts, reconnect: nobody can cause these for someone else, and no address is kept for them.
    for (let n = 0; n < 16; n += 1) await api.mailer.send({ to: 'ada@builtiz.test', subject: 'An AI assistant scheduled a post', text: 'x' });
    expect(api.inner.sent).toHaveLength(16);
    expect(Object.keys(await counts()).some((key) => key.startsWith('email-to'))).toBe(false);
  });

  it('a count for one address that cannot be made sends the email, and says so in the log', async () => {
    const inner = memoryMailer();
    const lines: string[] = [];
    const marker = 'postgres://owner:private-password@db.example query=select_private_token';
    const broken = { take: () => Promise.reject(new Error(marker)), refused: () => undefined, remember: () => undefined };
    await cappedMailer(inner, broken, { perHour: 1, perDay: 1, signInPerHour: 1, signInPerDay: 1 }, () => undefined, (line) => lines.push(line), (to, kind) => recipientKey(to, SECRET, kind)).send(emails.finishSignUp('ada@builtiz.test', 'https://app.builtiz.test/c'));
    expect(inner.sent).toHaveLength(1);
    expect(lines.join(' ')).toContain('sent uncounted');
    expect(lines.join(' ')).not.toContain(marker);
    expect(lines.join(' ')).not.toContain('ada@');
  });

  it('a +tag is the same mailbox: tagged spellings of one address share its 5 an hour; dots and other mailboxes do not', async () => {
    expect(recipientKey('Ada+One@Builtiz.test ', SECRET)).toBe(recipientKey('ada@builtiz.test', SECRET));
    expect(recipientKey('ada+a+b@builtiz.test', SECRET)).toBe(recipientKey('ada@builtiz.test', SECRET));
    // Only some mail services read dots as nothing, so a dot stays; a + after the @ is part of the domain.
    expect(recipientKey('a.da@builtiz.test', SECRET)).not.toBe(recipientKey('ada@builtiz.test', SECRET));
    expect(recipientKey('ada@builtiz+x.test', SECRET)).not.toBe(recipientKey('ada@builtiz.test', SECRET));
    expect(recipientKey('adab@builtiz.test', SECRET)).not.toBe(recipientKey('ada@builtiz.test', SECRET));
    // A tag with nothing before it is not stripped to an empty mailbox shared by everyone at that domain.
    expect(recipientKey('+x@builtiz.test', SECRET)).not.toBe(recipientKey('+y@builtiz.test', SECRET));
    const api = process_({ perHour: 100, perDay: 100 });
    for (let n = 0; n < 5; n += 1) await api.mailer.send(emails.resetPassword(`ada+${n}@builtiz.test`, 'https://app.builtiz.test/r'));
    await expect(api.mailer.send(emails.resetPassword('ada+again@builtiz.test', 'https://app.builtiz.test/r'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await expect(api.mailer.send(emails.resetPassword('ada@builtiz.test', 'https://app.builtiz.test/r'))).rejects.toBeInstanceOf(EmailRecipientCapReached);
    await api.mailer.send(emails.resetPassword('a.da@builtiz.test', 'https://app.builtiz.test/r'));
    expect(api.inner.sent).toHaveLength(6);
    // The email itself still goes to the address as written.
    expect(api.inner.sent[0]?.to).toBe('ada+0@builtiz.test');
  });

  it('the hash of an address is deleted when its hour ends, not kept two days like other counts', async () => {
    await process_({ perHour: 50, perDay: 50 }).mailer.send(emails.finishSignUp('ada@builtiz.test', 'https://app.builtiz.test/c'));
    await process_({ perHour: 50, perDay: 50 }).mailer.send(emails.finishSignUp('bea@builtiz.test', 'https://app.builtiz.test/c'));
    const ada = recipientKey('ada@builtiz.test', SECRET);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = ${ada}`);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '59 minutes' where key = ${recipientKey('bea@builtiz.test', SECRET)}`);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 minutes' where key = 'email-sign-in-hour'`);
    // Any count by a process that has not cleaned lately deletes what is old.
    await callLimits(handle.db).take('anything', 5, 60);
    await expect.poll(async () => Object.keys(await counts()).sort()).toEqual(['anything', 'email-sign-in-day', 'email-sign-in-hour', recipientKey('bea@builtiz.test', SECRET)].sort());
  });

  it('reads the caps from the environment, and refuses a value that is not a whole number above 0', () => {
    expect(emailCapsFromEnv({})).toEqual(DEFAULT_EMAIL_CAPS);
    expect(DEFAULT_EMAIL_CAPS).toEqual({ perHour: 30, perDay: 50, signInPerHour: 20, signInPerDay: 40 });
    // Together under 100 a day, the smallest mail plan in use.
    expect(DEFAULT_EMAIL_CAPS.perDay + DEFAULT_EMAIL_CAPS.signInPerDay).toBeLessThan(100);
    expect(emailCapsFromEnv({ EMAIL_MAX_PER_HOUR: '50', EMAIL_MAX_PER_DAY: ' 400 ', EMAIL_SIGN_IN_MAX_PER_HOUR: '60', EMAIL_SIGN_IN_MAX_PER_DAY: '300' })).toEqual({ perHour: 50, perDay: 400, signInPerHour: 60, signInPerDay: 300 });
    expect(() => emailCapsFromEnv({ EMAIL_SIGN_IN_MAX_PER_DAY: '0' })).toThrow('EMAIL_SIGN_IN_MAX_PER_DAY');
    for (const bad of ['0', '-1', '1.5', 'many', '1e3']) expect(() => emailCapsFromEnv({ EMAIL_MAX_PER_HOUR: bad })).toThrow('EMAIL_MAX_PER_HOUR');
  });
});
