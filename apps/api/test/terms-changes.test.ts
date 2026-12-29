import { accounts, authUsers, memberships, termsChangeEmails, type DbHandle } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TermsChange } from '../src/terms-change-email.js';
import { sendTermsChange, TERMS_CHANGES, termsChangeState } from '../src/terms-changes.js';
import { EmailCapReached, memoryMailer, type Email } from '../src/sign-in/mailer.js';
import { everyEmail } from './every-email.js';
import { forgetEveryone, freshDb } from './helpers.js';

/** The email at least 30 days before the terms or the privacy policy change: everyone hears, once, in time. */
let handle: DbHandle;
beforeAll(async () => {
  handle = await freshDb();
});
beforeEach(async () => {
  await forgetEveryone(handle);
});
afterAll(async () => {
  await handle.pool.end();
});

const NAME = 'terms-test';
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const change = (days = 60): TermsChange => ({ document: 'terms', startsOn: day(days), changes: ['Builtiz may now change a price once a year.'] });
async function people(count: number, emailVerified = true): Promise<string[]> {
  const emails = [];
  for (let n = 0; n < count; n++) {
    const email = `person-${n}-${emailVerified}@builtiz.test`;
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const [user] = await handle.db.insert(authUsers).values({ email, name: '', emailVerified, createdAt: new Date(Date.now() - (count - n) * 1000) }).returning();
    await handle.db.insert(memberships).values({ accountId: account!.id, userId: user!.id, role: 'owner' });
    emails.push(email);
  }
  return emails;
}
/** A mailer whose emails about a change of the terms run out after `most`. */
function runsOutAfter(most: number) {
  const sent: Email[] = [];
  return { sent, send: async (email: Email) => { if (sent.length >= most) throw new EmailCapReached('hour', most, 'terms-change'); sent.push(email); } };
}

describe('a change of the terms, told to everyone with an account', () => {
  it('reaches each confirmed person once, and goes on where the emails ran out', async () => {
    const all = await people(5);
    await people(2, false);
    const first = runsOutAfter(3);
    expect(await sendTermsChange(handle.db, first, NAME, change())).toEqual({ sent: 3, failed: 0, busy: 0, stopped: 'cap' });
    expect(await termsChangeState(handle.db, NAME, change(), 25)).toMatchObject({ sent: 3, left: 2, unconfirmed: 2 });
    const second = memoryMailer();
    expect(await sendTermsChange(handle.db, second, NAME, change())).toEqual({ sent: 2, failed: 0, busy: 0, stopped: 'done' });
    expect([...first.sent, ...second.sent].map((email) => email.to)).toEqual(all);
    expect(await sendTermsChange(handle.db, second, NAME, change())).toEqual({ sent: 0, failed: 0, busy: 0, stopped: 'done' });
    // Another change is its own: everyone hears again.
    expect(await sendTermsChange(handle.db, memoryMailer(), 'privacy-test', { ...change(), document: 'privacy' })).toMatchObject({ sent: 5 });
  });

  it('two runs at once never write to one person twice', async () => {
    const all = await people(5);
    const mailer = memoryMailer();
    let second: Awaited<ReturnType<typeof sendTermsChange>> | undefined;
    // The second run starts and ends while the first is writing to its first person, with everyone still on its list.
    const first = {
      send: async (email: Email) => {
        second ??= await sendTermsChange(handle.db, mailer, NAME, change());
        await mailer.send(email);
      },
    };
    expect(await sendTermsChange(handle.db, first, NAME, change())).toEqual({ sent: 1, failed: 0, busy: 0, stopped: 'done' });
    // The person the first run is writing to is passed over, and said so: nobody is told the mail service refused.
    expect(second).toEqual({ sent: 4, failed: 0, busy: 1, stopped: 'done' });
    expect(mailer.sent.map((email) => email.to).sort()).toEqual(all.sort());
  });

  it('records nobody the mail service refused, and stops when it refuses everyone', async () => {
    const all = await people(7);
    const good = memoryMailer();
    const one = { send: async (email: Email) => (email.to === all[1] ? Promise.reject(new Error('550')) : good.send(email)) };
    expect(await sendTermsChange(handle.db, one, NAME, change())).toEqual({ sent: 6, failed: 1, busy: 0, stopped: 'done' });
    expect(await termsChangeState(handle.db, NAME, change(), 25)).toMatchObject({ left: 1 });
    await handle.db.execute(sql`truncate table ${termsChangeEmails}`);
    expect(await sendTermsChange(handle.db, { send: async () => Promise.reject(new Error('down')) }, NAME, change())).toEqual({ sent: 0, failed: 5, busy: 0, stopped: 'refused' });
  });

  it('is in time only when the last person sent it still hears 30 days before', async () => {
    await people(6);
    // The start is a day's first minute, so 32 calendar days from now is 31 whole days, and a bit.
    expect(await termsChangeState(handle.db, NAME, change(32), 6)).toMatchObject({ daysAhead: 31, daysToSend: 1, inTime: true });
    expect(await termsChangeState(handle.db, NAME, change(32), 3)).toMatchObject({ daysToSend: 2, inTime: true });
    expect(await termsChangeState(handle.db, NAME, change(32), 2)).toMatchObject({ daysToSend: 3, inTime: false });
    expect(await termsChangeState(handle.db, NAME, change(30), 6)).toMatchObject({ daysAhead: 29, inTime: false });
  });

  it('is written before it is sent: each one in the list reads as an email of Builtiz should', () => {
    for (const [name, { startsOn, changes }] of Object.entries(TERMS_CHANGES)) {
      expect(startsOn, name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(changes.length, name).toBeGreaterThan(0);
      for (const change of changes) expect(change.split(/\s+/).length, change).toBeLessThanOrEqual(25);
    }
    expect(everyEmail()['terms-change']!.text).toContain('Builtiz is changing its terms on Mon, Feb 1, 2027.');
  });
});
