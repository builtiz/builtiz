import { jobRuns, media, storageDeletions } from '@builtiz/db';
import { and, asc, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { MediaDeps } from './media.js';

/**
 * The second copy of stored files (Register 13 Dec 2026, 14), only with STORAGE_BACKUP_BUCKET set: once a night
 * every kept file not yet copied, including its small copy when present, is copied under the same keys. A deleted
 * file's copy stays `BACKUP_KEPT_DAYS` after the file was removed from the main bucket, then goes too.
 *
 * Both parts run from the worker's sweep and are safe to run twice or to die halfway: a file is marked copied only
 * after storage copied the original and any small key, and a copy's row goes only after storage removed it.
 * Nothing here calls storage inside a transaction.
 */

/** How long a deleted file's copy stays in the backup bucket, like the database's backups. */
export const BACKUP_KEPT_DAYS = 7;
/** The copy's own record in `job_runs`: when a night's run last got through every file. */
export const BACKUP_JOB = 'media-backup';
/** The first paired-copy run. Earlier original-only marks cannot establish that a small copy was saved. */
export const BACKUP_PAIR_EPOCH = 'media-backup-pairs-v2';
/** How many complete files one sweep copies at most, and how long it may take. A missing file does not count. */
const COPY_MOST = 500;
const COPY_BUDGET_MS = 60_000;
const COPY_PAGE = 100;
/** How many copies one sweep removes at most; the next sweep takes the rest. */
const REMOVE_BATCH = 200;

export interface BackupOptions {
  /** The time to run at; the database's clock when not given. Tests give it, so none depends on the hour it runs. */
  now?: Date;
  most?: number;
  page?: number;
  budgetMs?: number;
}
export interface BackupResult {
  /** False when there is no backup bucket, or this night's run already got through every file. */
  ran: boolean;
  copied: number;
  /** Kept files the main bucket no longer has: skipped, and tried again the next night. */
  missing: number;
  /** False when files are still waiting: the next sweep goes on, the same night. */
  finished: boolean;
}

const at = (now?: Date) => (now ? sql`${now.toISOString()}::timestamptz` : sql`now()`);

/**
 * Copies kept files that have no copy yet, oldest first, at most once a night: a run that got through every file
 * is written down, and no other starts before the next midnight UTC. A run that stopped early (too many files for
 * one sweep, a storage fault, a restart) is not written down, so the next sweep goes on with what is left. A
 * storage fault throws after keeping what was copied.
 */
export async function backUpFiles({ db, storage }: MediaDeps, options: BackupOptions = {}): Promise<BackupResult> {
  if (!storage.config.backupBucket) return { ran: false, copied: 0, missing: 0, finished: true };
  const now = at(options.now);
  // Keep existing original-only marks. A dated cutoff makes their small copies eligible until the
  // whole pair is copied successfully. Workers using the old copy implementation must be drained first.
  await db.insert(jobRuns).values({ name: BACKUP_PAIR_EPOCH, periodSeconds: 0, firstRunAt: now, lastRunAt: now })
    .onConflictDoNothing({ target: jobRuns.name });
  // job_runs timestamps have more precision than JavaScript Date. Carry the database's exact cutoff.
  const [epoch] = await db.select({ at: sql<string>`${jobRuns.firstRunAt}::text` }).from(jobRuns).where(eq(jobRuns.name, BACKUP_PAIR_EPOCH));
  if (!epoch) throw new Error('media backup pair cutoff could not be read');
  const cutoff = sql<Date>`${epoch.at}::timestamptz`;
  const [done] = await db
    .select({ name: jobRuns.name })
    .from(jobRuns)
    .where(and(eq(jobRuns.name, BACKUP_JOB), gte(jobRuns.lastRunAt, cutoff), sql`(${jobRuns.lastRunAt} at time zone 'UTC')::date >= (${now} at time zone 'UTC')::date`));
  if (done) return { ran: false, copied: 0, missing: 0, finished: true };

  const most = options.most ?? COPY_MOST;
  const page = options.page ?? COPY_PAGE;
  const until = Date.now() + (options.budgetMs ?? COPY_BUDGET_MS);
  let copied = 0;
  let missing = 0;
  let changed = false;
  const needsCopy = or(isNull(media.backedUpAt), and(isNotNull(media.smallKey), lt(media.backedUpAt, cutoff)));
  // Where the last page ended. A file that was skipped stays "not copied", so the next page must start after it.
  let after: { uploadedAt: Date; id: string } | undefined;
  for (;;) {
    const rows = await db
      .select({ id: media.id, storageKey: media.storageKey, smallKey: media.smallKey, uploadedAt: media.uploadedAt, backedUpAt: media.backedUpAt })
      .from(media)
      .where(
        and(
          isNotNull(media.uploadedAt),
          isNull(media.deletedAt),
          needsCopy,
          isNotNull(media.storageKey),
          after ? sql`(${media.uploadedAt}, ${media.id}) > (${after.uploadedAt.toISOString()}::timestamptz, ${after.id}::uuid)` : undefined,
        ),
      )
      .orderBy(asc(media.uploadedAt), asc(media.id))
      .limit(page);
    for (const row of rows) {
      if (copied >= most || Date.now() >= until) return { ran: true, copied, missing, finished: false };
      const original = await storage.copyToBackup(row.storageKey!);
      const small = row.smallKey !== null && row.smallKey !== row.storageKey
        ? await storage.copyToBackup(row.smallKey) : original;
      if (original === 'missing' || small === 'missing') {
        console.error('[media] a kept file is not in the main bucket, so it has no copy; private details omitted');
        missing += 1;
      } else {
        // Storage is deliberately outside the transaction. Only mark the same, still-kept pair
        // copied. A deletion can leave either copy intact until its recorded retention ends.
        const [marked] = await db.update(media).set({ backedUpAt: sql`now()` })
          .where(and(eq(media.id, row.id), isNull(media.deletedAt),
            eq(media.storageKey, row.storageKey!), eq(media.uploadedAt, row.uploadedAt!),
            sql`${media.smallKey} is not distinct from ${row.smallKey}::text`,
            sql`${media.backedUpAt} is not distinct from ${row.backedUpAt?.toISOString() ?? null}::timestamptz`))
          .returning({ id: media.id });
        if (marked) copied += 1;
        else changed = true;
      }
      after = { uploadedAt: row.uploadedAt!, id: row.id };
    }
    if (rows.length < page) break;
  }
  // A pair changed during its copy. Make sure the next sweep can see the current state.
  if (changed) return { ran: true, copied, missing, finished: false };
  await db
    .insert(jobRuns)
    .values({ name: BACKUP_JOB, periodSeconds: 86_400, lastRunAt: now })
    .onConflictDoUpdate({ target: jobRuns.name, set: { lastRunAt: now } });
  return { ran: true, copied, missing, finished: true };
}

/**
 * Removes from the backup bucket the copies of files removed from the main bucket `BACKUP_KEPT_DAYS` ago or
 * longer, and forgets each once it is gone. A copy storage could not remove stays written down for the next sweep.
 * Without a backup bucket nothing is removed and nothing forgotten. Answers how many were removed.
 */
export async function removeOldBackups({ db, storage }: MediaDeps, now?: Date): Promise<number> {
  const backupBucket = storage.config.backupBucket;
  if (!backupBucket) return 0;
  // Hours keep the retention period fixed when the database timezone changes its UTC offset.
  const due = await db
    .select({ id: storageDeletions.id, storageKey: storageDeletions.storageKey })
    .from(storageDeletions)
    .where(and(isNotNull(storageDeletions.removedAt), sql`${storageDeletions.removedAt} <= ${at(now)} - make_interval(hours => ${BACKUP_KEPT_DAYS * 24})`))
    .orderBy(asc(storageDeletions.removedAt))
    .limit(REMOVE_BATCH);
  let removed = 0;
  for (const row of due) {
    try {
      await storage.remove(row.storageKey, backupBucket);
    } catch {
      console.error("[media] a file's copy could not be removed and stays for the next sweep; private details omitted");
      continue;
    }
    await db.delete(storageDeletions).where(eq(storageDeletions.id, row.id));
    removed += 1;
  }
  return removed;
}

/** Even when copying fails, remove expired objects so repeated storage errors cannot extend retention. */
export async function sweepMediaBackups(deps: MediaDeps, options: BackupOptions = {}) {
  let ended = 0;
  const copy = await backUpFiles(deps, options).finally(async () => {
    ended = await removeOldBackups(deps, options.now);
  });
  return { copy, ended };
}
