import type { DbHandle } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callLimits } from '../src/call-limit.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, emailCapsFromEnv, EmailCapReached, memoryMailer, type Email } from '../src/sign-in/mailer.js';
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

const email = (n: number): Email => ({ to: `person-${n}@builtiz.test`, subject: 'Confirm your email for Builtiz', text: 'x' });

/** One process's mailer: its own memory, the shared count. */
function process_(caps = { perHour: 3, perDay: 5 }) {
  const inner = memoryMailer();
  const alarms: EmailCapReached[] = [];
  const lines: string[] = [];
  const mailer = cappedMailer(inner, callLimits(handle.db), caps, (reached) => alarms.push(reached), (line) => lines.push(line));
  return { inner, alarms, lines, mailer };
}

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
    const broken = { take: () => Promise.reject(new Error('the database did not answer')), refused: () => undefined, remember: () => undefined };
    await cappedMailer(inner, broken, { perHour: 1, perDay: 1 }, () => undefined, (line) => lines.push(line)).send(email(0));
    expect(inner.sent).toHaveLength(1);
    expect(lines.join(' ')).toContain('sent uncounted');
  });

  it('a send that fails at the mail service still fails, as before', async () => {
    const failing = { send: () => Promise.reject(new Error('smtp down')) };
    await expect(cappedMailer(failing, callLimits(handle.db), { perHour: 5, perDay: 5 }, () => undefined).send(email(0))).rejects.toThrow('smtp down');
  });

  it('reads the caps from the environment, and refuses a value that is not a whole number above 0', () => {
    expect(emailCapsFromEnv({})).toEqual(DEFAULT_EMAIL_CAPS);
    expect(emailCapsFromEnv({ EMAIL_MAX_PER_HOUR: '50', EMAIL_MAX_PER_DAY: ' 400 ' })).toEqual({ perHour: 50, perDay: 400 });
    for (const bad of ['0', '-1', '1.5', 'many', '1e3']) expect(() => emailCapsFromEnv({ EMAIL_MAX_PER_HOUR: bad })).toThrow('EMAIL_MAX_PER_HOUR');
  });
});
