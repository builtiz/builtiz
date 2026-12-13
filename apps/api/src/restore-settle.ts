import { accounts, authUsers, inTransaction, memberships, posts, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, gte, sql } from 'drizzle-orm';
import { sameYear } from './networks/email-name.js';
import type { Email, Mailer } from './sign-in/mailer.js';

/** Posts due within this long of the restore wait for the person's "Post as planned" (Register 13 Dec 2026, 17). */
export const RESTORE_HOLD_HOURS = 24;

export interface RestoreSettled {
  /** Posts sent to be checked on their network, by network: due before the restore, being sent, or already checking. */
  checking: Record<string, number>;
  /** Posts due within 24 hours of the restore, put on hold, by network. */
  held: Record<string, number>;
  /** The accounts with a post in either, for the email. */
  accounts: string[];
}

class DryRun extends Error {
  constructor(readonly result: RestoreSettled) {
    super('dry run');
  }
}

/**
 * The settle step of a restore from a backup (docs/backup-and-restore.md), run by hand once, with posting paused and
 * before the worker starts. A backup is a moment in the past, so on the restored copy:
 *
 * - a post that was due may have gone out after the backup: every post being sent, being checked, or `scheduled` with
 *   its time behind it goes to be checked on its network (`unconfirmed`, with a check job), and its open tries are
 *   closed so none can arm or be taken back to `scheduled`. Found is Posted; a network that cannot say asks the person;
 *   one not found waits on hold for the person (publisher.ts, `checkPost`). None is sent again unasked;
 * - a post due in the next 24 hours may have been changed, moved or canceled after the backup: it waits on hold
 *   (`posting_paused`) for the person's "Post as planned". Later posts keep their times: the person has a day, and an
 *   email, to look them over.
 *
 * Each post it marks gets `restored_at`. A mark newer than the backup is this restore's own, so a second run skips the
 * post: it never holds again what the person released. The 24 hours are counted from the first run. One transaction;
 * without `confirm` it is rolled back and only the counts are answered.
 */
export async function settleRestore(deps: { db: Database; queue: Pick<Queue, 'scheduleCheck'> }, input: { backupAt: Date; confirm: boolean }): Promise<RestoreSettled> {
  const { backupAt, confirm } = input;
  if (!Number.isFinite(backupAt.getTime()) || backupAt.getTime() >= Date.now()) throw new Error("The backup's time must be in the past.");
  const tally = (rows: Array<{ network: string }>) => rows.reduce<Record<string, number>>((count, row) => ({ ...count, [row.network]: (count[row.network] ?? 0) + 1 }), {});
  try {
    return await inTransaction(deps.db, async ({ executor }) => {
      // Nothing else changes a post while it is settled.
      await executor.executeSql('lock table posts in share row exclusive mode');
      const at = backupAt.toISOString();
      const { rows: first } = await executor.executeSql(`select coalesce(min(restored_at), now()) as at from posts where restored_at >= $1`, [at]);
      const restoredAt = new Date((first[0] as { at: Date }).at).toISOString();
      const unmarked = `(restored_at is null or restored_at < $1)`;
      await executor.executeSql(
        `update publish_attempts a set phase = 'done', outcome = 'unknown', finished_at = now(), error = 'restored from a backup: not known whether it was sent'
         from posts p
         where a.post_id = p.id and a.phase in ('preparing', 'sending') and p.status = 'publishing' and (p.restored_at is null or p.restored_at < $1)`,
        [at],
      );
      const { rows: checking } = await executor.executeSql(
        `update posts set status = 'unconfirmed', restored_at = now(), requeued_at = now(), not_before = null,
           problem = case when status = 'unconfirmed' and problem = 'unclear' then 'unclear' else null end
         where ${unmarked} and (status in ('publishing', 'unconfirmed') or (status = 'scheduled' and publish_at <= $2))
         returning id, account_id, network, problem`,
        [at, restoredAt],
      );
      const { rows: held } = await executor.executeSql(
        `update posts set status = 'on_hold', problem = 'posting_paused', restored_at = now(), not_before = null
         where ${unmarked} and status = 'scheduled' and publish_at > $2 and publish_at <= $2::timestamptz + make_interval(hours => $3)
         returning id, account_id, network`,
        [at, restoredAt, RESTORE_HOLD_HOURS],
      );
      type Row = { id: string; account_id: string; network: string; problem?: string | null };
      // One the person was already asked about stays theirs: no read is queued for it.
      for (const row of checking as Row[]) if (row.problem !== 'unclear') await deps.queue.scheduleCheck(row.id, new Date(), executor);
      const result: RestoreSettled = {
        checking: tally(checking as Row[]),
        held: tally(held as Row[]),
        accounts: [...new Set([...(checking as Row[]), ...(held as Row[])].map((row) => row.account_id))].sort(),
      };
      if (!confirm) throw new DryRun(result);
      return result;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result;
    throw error;
  }
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * The email each owner of an affected account gets once after a restore (Register 13 Dec 2026, 17): the backup's
 * time with its city, what is gone, what waits for them and what to do. Words follow docs/ui-copy.md.
 */
export function restoreEmail(input: { to: string; backupAt: Date; timeZone: string | null; held: number; checking: number; link: string }): Email {
  const zone = input.timeZone ?? 'UTC';
  const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear(input.backupAt, zone) ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: zone }).format(input.backupAt);
  const city = input.timeZone ? `${input.timeZone.split('/').pop()!.replaceAll('_', ' ')} time` : 'universal time';
  const lines = [
    `Builtiz had a problem with its data and went back to a copy made ${when} (${city}). What you did in Builtiz after that time is gone: drafts you wrote, and posts you scheduled, edited, moved or unscheduled.`,
    input.held > 0
      ? `${count(input.held, 'post due in the next 24 hours is', 'posts due in the next 24 hours are')} on hold. Builtiz paused posting for ${input.held === 1 ? 'it' : 'them'}, because you may have changed ${input.held === 1 ? 'it' : 'them'} since. Open each one. If it is still right, press "Post as planned". If not, edit it or move it to drafts.`
      : null,
    input.checking > 0
      ? `${count(input.checking, 'post that was due since the backup is', 'posts that were due since the backup are')} being checked with ${input.checking === 1 ? 'its network' : 'their networks'}. One that is already there shows as posted. One Builtiz cannot find waits for you. Nothing is posted twice.`
      : null,
    'Posts due later keep their times. Look them over too:',
  ].filter((line) => line !== null);
  return {
    to: input.to,
    subject: input.held > 0 ? `Builtiz paused ${input.held} of your posts` : `Builtiz is checking ${input.checking} of your posts`,
    text: `${lines.join('\n\n')}\n\n${input.link}`,
  };
}

/**
 * Sends that email to every owner of each account, with the account's own counts of posts this restore marked. A
 * failure is counted and never thrown, so one refused address does not stop the rest; the command says the count.
 */
export async function emailRestored(db: Database, mailer: Mailer, appUrl: string, accountIds: readonly string[], backupAt: Date): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const accountId of accountIds) {
    try {
      const [account] = await db.select({ timeZone: accounts.timeZone }).from(accounts).where(eq(accounts.id, accountId));
      const [marked] = await db
        .select({
          held: sql<number>`count(*) filter (where ${posts.status} = 'on_hold' and ${posts.problem} = 'posting_paused' and ${posts.publishAt} > ${posts.restoredAt})::int`,
          all: sql<number>`count(*)::int`,
        })
        .from(posts)
        .where(and(eq(posts.accountId, accountId), gte(posts.restoredAt, backupAt)));
      const held = marked?.held ?? 0;
      const checking = (marked?.all ?? 0) - held;
      if (held + checking === 0) continue;
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      for (const owner of owners) {
        try {
          await mailer.send(restoreEmail({ to: owner.email, backupAt, timeZone: account?.timeZone ?? null, held, checking, link: `${appUrl}/calendar` }));
          sent += 1;
        } catch {
          failed += 1;
        }
      }
    } catch {
      failed += 1;
    }
  }
  return { sent, failed };
}

/** Every account with a post this restore marked: for sending the email again after a run whose email failed. */
export async function restoredAccounts(db: Database, backupAt: Date): Promise<string[]> {
  const rows = await db.selectDistinct({ accountId: posts.accountId }).from(posts).where(gte(posts.restoredAt, backupAt));
  return rows.map((row) => row.accountId).sort();
}

