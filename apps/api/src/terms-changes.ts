import { authUsers, inTransaction, memberships, termsChangeEmails, type Database } from '@builtiz/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { termsChangeEmail, type TermsChange } from './terms-change-email.js';
import { EmailCapReached, type Mailer } from './sign-in/mailer.js';

/**
 * The changes to the terms or the privacy policy that everyone with an account is emailed about, by name
 * (`terms-2027-02`). None so far. A change is added here in a pull request, so its words are read before anyone gets
 * them, after the page itself says what will change and when. Then `terms-change-command.ts` sends it
 * (docs/terms-changes.md).
 */
export const TERMS_CHANGES: Record<string, TermsChange> = {};

/** The promise on the terms, the privacy policy and the refunds page. */
export const TERMS_CHANGE_DAYS = 30;
/** Emails refused one after another before a run stops: the mail service is down, and each try spends the day's count. */
const STOP_AFTER = 5;

export interface TermsChangeState {
  /** People already sent it. */
  sent: number;
  /** People still to send it to. */
  left: number;
  /** People whose email was never confirmed: it may be someone else's address, so they are not sent it. */
  unconfirmed: number;
  /** Whole days from now until the change starts, on the database's clock. */
  daysAhead: number;
  /** Days the emails take at `perDay`, today included. */
  daysToSend: number;
  /** The last person sent it still hears `TERMS_CHANGE_DAYS` before the change. */
  inTime: boolean;
}

/** Whom the email about a change still has to reach, and whether everyone can hear in time. */
export async function termsChangeState(db: Database, name: string, change: TermsChange, perDay: number): Promise<TermsChangeState> {
  const { rows } = await db.execute<{ sent: number; left: number; unconfirmed: number; days: number }>(sql`
    select count(*) filter (where t.user_id is not null)::int as sent,
      count(*) filter (where t.user_id is null and u.email_confirmed)::int as left,
      count(*) filter (where t.user_id is null and not u.email_confirmed)::int as unconfirmed,
      floor(extract(epoch from (${`${change.startsOn}T00:00:00Z`}::timestamptz - now())) / 86400)::int as days
    from auth_users u
    left join terms_change_emails t on t.user_id = u.id and t.change = ${name}
    where exists (select 1 from memberships m where m.user_id = u.id)`);
  const { days, ...counts } = rows[0]!;
  const daysToSend = Math.ceil(counts.left / perDay);
  return { ...counts, daysAhead: days, daysToSend, inTime: days - Math.max(daysToSend - 1, 0) >= TERMS_CHANGE_DAYS };
}

export interface TermsChangeRun {
  sent: number;
  /** Emails the mail service did not take. */
  failed: number;
  /** People passed over because another change held their row, such as another run. */
  busy: number;
  stopped: 'done' | 'cap' | 'refused';
}

/**
 * Emails everyone who has not been sent this change, oldest account first, until all have it or its emails for now
 * are used up (`Email.toMany`): run again, it goes on where it stopped. Each person's row is locked while theirs is
 * sent, and the send is recorded before the lock ends, so two runs at once never write to one person twice. Only a
 * run that dies between a send and its record sends that one again.
 */
export async function sendTermsChange(db: Database, mailer: Mailer, name: string, change: TermsChange): Promise<TermsChangeRun> {
  const people = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(sql`${authUsers.emailVerified} and exists (select 1 from memberships m where m.user_id = auth_users.id) and not exists (select 1 from terms_change_emails t where t.user_id = auth_users.id and t.change = ${name})`)
    .orderBy(asc(authUsers.createdAt), asc(authUsers.id));
  const run = { sent: 0, failed: 0, busy: 0 };
  let inARow = 0;
  for (const { id } of people) {
    try {
      const outcome = await inTransaction(db, async ({ db: tx }) => {
        const [person] = await tx.select({ email: authUsers.email }).from(authUsers).where(eq(authUsers.id, id)).for('no key update', { skipLocked: true });
        if (!person) return 'busy';
        const [already] = await tx.select({ change: termsChangeEmails.change }).from(termsChangeEmails).where(and(eq(termsChangeEmails.userId, id), eq(termsChangeEmails.change, name)));
        const [member] = await tx.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, id)).limit(1);
        // Sent by another run since this one's list was read, or no longer on an account.
        if (already || !member) return 'nothing';
        await mailer.send(termsChangeEmail({ ...change, to: person.email }));
        await tx.insert(termsChangeEmails).values({ change: name, accountId: member.accountId, userId: id });
        return 'sent';
      });
      if (outcome !== 'nothing') run[outcome] += 1;
      inARow = 0;
    } catch (error) {
      if (error instanceof EmailCapReached) return { ...run, stopped: 'cap' };
      run.failed += 1;
      inARow += 1;
      if (inARow >= STOP_AFTER) return { ...run, stopped: 'refused' };
    }
  }
  return { ...run, stopped: 'done' };
}
