import { accounts, authUsers, inTransaction, memberships, posts, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, gte, sql } from 'drizzle-orm';
import { sameYear } from './networks/email-name.js';
import { button, say, writeEmail } from './email-template.js';
import type { Email, Mailer } from './sign-in/mailer.js';

/** Posts due within this long of the restore wait for the person's "Post as planned" (Register 13 Dec 2026, 17). */
export const RESTORE_HOLD_HOURS = 24;

export interface RestoreSettled {
  /** Posts sent to be checked on their network, by network: due before the restore, being sent, or already checking. */
  checking: Record<string, number>;
  /** Posts due within 24 hours of the restore, put on hold, by network. */
  held: Record<string, number>;
  /** Posts due later than that, which keep their times, by network. */
  later: Record<string, number>;
  /** The accounts with a post in any of the three, for the email. */
  accounts: string[];
  /** True when an earlier run already settled this restore: this run changed nothing. */
  alreadySettled: boolean;
  /** With `alreadySettled`: when that run was, by its record or its newest mark. */
  settledAt?: Date;
  /** The worker's last report, when it is newer than the backup's time: a worker ran on this copy before it was settled. */
  workerRanAt?: Date;
}

/** The settle step's own record in `job_runs`: when it last settled a copy. */
const SETTLED_RECORD = 'restore-settle';

/** The worker reported this lately, so it is running: the settle step refuses to change anything beside it. */
export class WorkerRunning extends Error {
  constructor() {
    super('The worker is running.');
    this.name = 'WorkerRunning';
  }
}
/** The worker reports every 30 seconds; silent this long, the status check too counts it as stopped (status.ts). */
const WORKER_SEEN_SECONDS = 120;

class DryRun extends Error {
  constructor(readonly result: RestoreSettled) {
    super('dry run');
  }
}

/**
 * The settle step of a restore from a backup (docs/backup-and-restore.md), run by hand once, with the worker stopped
 * (it refuses beside a worker that reported in the last 2 minutes).
 * A backup is a moment in the past, so on the restored copy:
 *
 * - a post that was due may have gone out after the backup: every post being sent, being checked, or `scheduled` with
 *   its time behind it goes to be checked on its network (`unconfirmed`, with a check job), and its open tries are
 *   closed so none can arm or be taken back to `scheduled`. So does a post the copy holds `on_hold` whose time fell
 *   after the backup: its hold may have ended, and the post gone out, since. Found is Posted; a network that cannot
 *   say asks the person; one not found waits on hold for the person (publisher.ts, `checkPost`). None is sent again
 *   unasked;
 * - a post due in the next 24 hours may have been changed, moved or canceled after the backup: it waits on hold
 *   (`posting_paused`) for the person's "Post as planned", whether the copy holds it scheduled or on hold for a
 *   reconnect or a plan (either would send it with no yes). Later posts keep their times: the person has a day, and
 *   the email, to look them over.
 *
 * Each post it settles gets `restored_at`, the later ones too (the email counts by it). A mark newer than the backup
 * is this restore's own: once there is one, a second run changes nothing, so it never holds again what the person
 * released, nor touches a post made or sent since. One transaction; without `confirm` it is rolled back and only the
 * counts are answered.
 */
export async function settleRestore(deps: { db: Database; queue: Pick<Queue, 'scheduleCheck'> }, input: { backupAt: Date; confirm: boolean }): Promise<RestoreSettled> {
  const { backupAt, confirm } = input;
  if (!Number.isFinite(backupAt.getTime()) || backupAt.getTime() >= Date.now()) throw new Error("The backup's time must be in the past.");
  const tally = (rows: Array<{ network: string }>) => rows.reduce<Record<string, number>>((count, row) => ({ ...count, [row.network]: (count[row.network] ?? 0) + 1 }), {});
  try {
    return await inTransaction(deps.db, async ({ executor }) => {
      // No post is added, and none changes without first waiting here, while the posts are settled. (A change that
      // already holds a row's lock and then needs this one is cancelled by the database, whole.)
      await executor.executeSql('lock table posts in share row exclusive mode');
      const at = backupAt.toISOString();
      // By the database's clock too: the marks are its `now()`, and one at or before the backup's time would not count.
      // Settled already: this step's own record (a copy with nothing to settle leaves no mark), or a mark.
      const { rows: clock } = await executor.executeSql(
        `select now() > $1::timestamptz as past,
           greatest((select max(restored_at) from posts where restored_at >= $1), (select last_run_at from job_runs where name = $2 and last_run_at >= $1)) as settled_at,
           (select last_run_at from job_runs where name = 'worker' and last_run_at > $1) as worker_ran_at`,
        [at, SETTLED_RECORD],
      );
      const { past, settled_at: settledAt, worker_ran_at: workerRanAt } = clock[0] as { past: boolean; settled_at: Date | null; worker_ran_at: Date | null };
      if (!past) throw new Error("The backup's time must be in the past.");
      if (settledAt) return { checking: {}, held: {}, later: {}, accounts: [], alreadySettled: true, settledAt: new Date(settledAt) };
      // A worker beside it, even with posting paused, sweeps and checks the copy before it is settled: a send left
      // open in the copy would be read with the copy's key and failed as "not there". The worker's last report came
      // back with the copy, so one from before the backup's time is not a running worker.
      if (confirm) {
        const { rows: seen } = await executor.executeSql(`select 1 from job_runs where name = 'worker' and last_run_at > now() - make_interval(secs => $1) and last_run_at > $2`, [WORKER_SEEN_SECONDS, at]);
        if (seen.length > 0) throw new WorkerRunning();
      }
      await executor.executeSql(
        `update publish_attempts a set phase = 'done', outcome = 'unknown', finished_at = now(), error = 'restored from a backup: not known whether it was sent'
         from posts p
         where a.post_id = p.id and a.phase in ('preparing', 'sending') and p.status = 'publishing'`,
      );
      const { rows: checking } = await executor.executeSql(
        `update posts set status = 'unconfirmed', restored_at = now(), requeued_at = now(), not_before = null,
           problem = case when status = 'unconfirmed' and problem = 'unclear' then 'unclear' else null end
         where status in ('publishing', 'unconfirmed')
           -- A post on Builtiz's test network (no social account) that was never tried stays as it is: it posts
           -- nowhere, there is nothing to read, and it has no line or button for a pause.
           or (status = 'scheduled' and publish_at <= now() and social_account_id is not null)
           or (status = 'on_hold' and publish_at > $1 and publish_at <= now() and social_account_id is not null)
         returning id, account_id, network, problem`,
        [at],
      );
      const { rows: held } = await executor.executeSql(
        `update posts set status = 'on_hold', problem = 'posting_paused', restored_at = now(), not_before = null
         where status in ('scheduled', 'on_hold') and publish_at > now() and publish_at <= now() + make_interval(hours => $1)
           -- Not a post on Builtiz's test network: it posts nowhere, and has no line or button for a pause.
           and social_account_id is not null
         returning id, account_id, network`,
        [RESTORE_HOLD_HOURS],
      );
      const { rows: later } = await executor.executeSql(
        `update posts set restored_at = now()
         where status in ('scheduled', 'on_hold') and publish_at > now() + make_interval(hours => $1)
         returning id, account_id, network`,
        [RESTORE_HOLD_HOURS],
      );
      type Row = { id: string; account_id: string; network: string; problem?: string | null };
      // One the person was already asked about stays theirs: no read is queued for it.
      for (const row of checking as Row[]) if (row.problem !== 'unclear') await deps.queue.scheduleCheck(row.id, new Date(), executor);
      const result: RestoreSettled = {
        checking: tally(checking as Row[]),
        held: tally(held as Row[]),
        later: tally(later as Row[]),
        accounts: [...new Set([...(checking as Row[]), ...(held as Row[]), ...(later as Row[])].map((row) => row.account_id))].sort(),
        alreadySettled: false,
        ...(workerRanAt ? { workerRanAt: new Date(workerRanAt) } : {}),
      };
      await executor.executeSql(`insert into job_runs (name, period_seconds) values ($1, 0) on conflict (name) do update set last_run_at = now()`, [SETTLED_RECORD]);
      if (!confirm) throw new DryRun(result);
      return result;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result;
    throw error;
  }
}

/**
 * The email each owner of an affected account gets once after a restore (Register 13 Dec 2026, 17): the copy's time
 * with its city, what is gone, what waits for them and what to do. Words follow docs/ui-copy.md. It never says
 * "Nothing was posted": a post may have gone out after the copy was made, by Builtiz or by the person's own press.
 */
export function restoreEmail(input: { to: string; backupAt: Date; timeZone: string | null; held: number; checking: number; later?: number; link: string; now?: Date }): Email {
  const zone = input.timeZone ?? 'UTC';
  const when = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear(input.backupAt, zone, input.now) ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: zone }).format(input.backupAt);
  const city = input.timeZone ? `${input.timeZone.split('/').pop()!.replaceAll('_', ' ')} time` : 'universal time';
  const { held, checking } = input;
  const later = input.later ?? 0;
  const lines = [
    `Builtiz had a problem with its data and went back to a copy made ${when} (${city}). What you did in Builtiz after that time is gone: drafts you wrote, and posts you scheduled, edited, moved or unscheduled. Sorry.`,
    held === 1
      ? '1 post due soon is on hold. Builtiz paused posting for it, because you may have changed or posted it since. Open it. If it is still right and not on its network yet, press "Post as planned". If not, move it to drafts.'
      : held > 1
        ? `${held} posts due soon are on hold. Builtiz paused posting for them, because you may have changed or posted them since. Open each post. If it is still right and not on its network yet, press "Post as planned". If not, move it to drafts.`
        : null,
    checking === 1
      ? '1 post whose time has passed is being checked with its network. If it is already there, it shows as posted. If Builtiz cannot find it, it waits for you. Builtiz does not post it again by itself.'
      : checking > 1
        ? `${checking} posts whose time has passed are being checked with their networks. Each one that is already there shows as posted. Each one Builtiz cannot find waits for you. Builtiz does not post any of them again by itself.`
        : null,
    later > 0 ? `${held + checking > 0 ? 'Posts due later keep their times' : 'Your scheduled posts keep their times'}. If you changed or unscheduled one after that time, change it again. Check them:` : held + checking === 1 ? 'Open Builtiz to see it:' : 'Open Builtiz to see them:',
  ].filter((line) => line !== null);
  return writeEmail({
    to: input.to,
    subject: held > 0 ? (held === 1 ? 'Builtiz paused 1 of your posts' : `Builtiz paused ${held} of your posts`) : checking > 0 ? (checking === 1 ? 'Builtiz is checking 1 of your posts' : `Builtiz is checking ${checking} of your posts`) : 'Builtiz went back to a copy of its data',
    preview: 'Some of what you did in Builtiz is gone. Check your posts.',
    blocks: [...lines.map(say), button('Open Scheduled', input.link)],
  });
}

/**
 * Sends that email to every owner of each account, with the account's own counts of posts this restore marked. The
 * counts come from the marks and the posts' times, never from the posts' present states, so the email sent again
 * later (`--email`) says what the first said. A failure is counted and never thrown, so one refused address does not
 * stop the rest, and an account with nobody to tell counts as not sent; the command says the counts.
 */
export async function emailRestored(db: Database, mailer: Mailer, appUrl: string, accountIds: readonly string[], backupAt: Date): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const accountId of accountIds) {
    try {
      const [account] = await db.select({ timeZone: accounts.timeZone }).from(accounts).where(eq(accounts.id, accountId));
      const [marked] = await db
        .select({
          checking: sql<number>`count(*) filter (where ${posts.publishAt} <= ${posts.restoredAt})::int`,
          held: sql<number>`count(*) filter (where ${posts.publishAt} > ${posts.restoredAt} and ${posts.publishAt} <= ${posts.restoredAt} + make_interval(hours => ${RESTORE_HOLD_HOURS}))::int`,
          later: sql<number>`count(*) filter (where ${posts.publishAt} > ${posts.restoredAt} + make_interval(hours => ${RESTORE_HOLD_HOURS}))::int`,
        })
        .from(posts)
        .where(and(eq(posts.accountId, accountId), gte(posts.restoredAt, backupAt)));
      const held = marked?.held ?? 0;
      const checking = marked?.checking ?? 0;
      const later = marked?.later ?? 0;
      if (held + checking + later === 0) continue;
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      if (owners.length === 0) failed += 1;
      for (const owner of owners) {
        try {
          await mailer.send(restoreEmail({ to: owner.email, backupAt, timeZone: account?.timeZone ?? null, held, checking, later, link: `${appUrl}/?view=scheduled` }));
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
