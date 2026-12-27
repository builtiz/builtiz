import { authUsers, inTransaction, memberships, noticeEmails, type Database } from '@builtiz/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { noticeEmail, type Notice } from './notice-email.js';
import { EmailCapReached, type Mailer } from './sign-in/mailer.js';

/**
 * The notices sent to everyone with an account, by name (`terms-2027-02`). None so far. A notice is added here in a
 * pull request, so its words are read before anyone gets them, after the page itself says what will change and when.
 * Then `notice-command.ts` sends it (docs/notices.md).
 */
export const NOTICES: Record<string, Notice> = {};

/** The promise on the terms, the privacy policy and the refunds page. */
export const NOTICE_DAYS = 30;
/** Emails refused one after another before a run stops: the mail service is down, and each try spends the day's count. */
const STOP_AFTER = 5;

export interface NoticeState {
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
  /** The last person sent it still hears `NOTICE_DAYS` before the change. */
  inTime: boolean;
}

/** Whom a notice still has to reach, and whether everyone can hear in time. */
export async function noticeState(db: Database, name: string, notice: Notice, perDay: number): Promise<NoticeState> {
  const { rows } = await db.execute<{ sent: number; left: number; unconfirmed: number; days: number }>(sql`
    select count(*) filter (where n.user_id is not null)::int as sent,
      count(*) filter (where n.user_id is null and u.email_confirmed)::int as left,
      count(*) filter (where n.user_id is null and not u.email_confirmed)::int as unconfirmed,
      floor(extract(epoch from (${`${notice.startsOn}T00:00:00Z`}::timestamptz - now())) / 86400)::int as days
    from auth_users u
    left join notice_emails n on n.user_id = u.id and n.notice = ${name}
    where exists (select 1 from memberships m where m.user_id = u.id)`);
  const { days, ...counts } = rows[0]!;
  const daysToSend = Math.ceil(counts.left / perDay);
  return { ...counts, daysAhead: days, daysToSend, inTime: days - Math.max(daysToSend - 1, 0) >= NOTICE_DAYS };
}

/**
 * Sends a notice to everyone who has not been sent it, oldest account first, until all have it or the emails that can
 * wait are used up for now (`Email.canWait`): run again, it goes on where it stopped. Each person's row is locked while
 * theirs is sent, and the send is recorded before the lock ends, so two runs at once never write to one person twice.
 */
export async function sendNotice(db: Database, mailer: Mailer, name: string, notice: Notice): Promise<{ sent: number; failed: number; stopped: 'done' | 'cap' | 'refused' }> {
  const people = await db
    .select({ id: authUsers.id })
    .from(authUsers)
    .where(sql`${authUsers.emailVerified} and exists (select 1 from memberships m where m.user_id = auth_users.id) and not exists (select 1 from notice_emails n where n.user_id = auth_users.id and n.notice = ${name})`)
    .orderBy(asc(authUsers.createdAt), asc(authUsers.id));
  let sent = 0;
  let failed = 0;
  let inARow = 0;
  for (const { id } of people) {
    try {
      const told = await inTransaction(db, async ({ db: tx }) => {
        const [person] = await tx.select({ email: authUsers.email }).from(authUsers).where(eq(authUsers.id, id)).for('no key update', { skipLocked: true });
        if (!person) return false;
        const [already] = await tx.select({ notice: noticeEmails.notice }).from(noticeEmails).where(and(eq(noticeEmails.userId, id), eq(noticeEmails.notice, name)));
        const [member] = await tx.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, id)).limit(1);
        if (already || !member) return false;
        await mailer.send(noticeEmail({ ...notice, to: person.email }));
        await tx.insert(noticeEmails).values({ notice: name, accountId: member.accountId, userId: id });
        return true;
      });
      if (told) sent += 1;
      inARow = 0;
    } catch (error) {
      if (error instanceof EmailCapReached) return { sent, failed, stopped: 'cap' };
      failed += 1;
      inARow += 1;
      if (inARow >= STOP_AFTER) return { sent, failed, stopped: 'refused' };
    }
  }
  return { sent, failed, stopped: 'done' };
}
