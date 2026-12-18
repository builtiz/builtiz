import { jobRuns, media, storageDeletions } from '@builtiz/db';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { MediaDeps } from './media.js';

/**
 * The second copy of stored files (Register 13 Dec 2026, 14), only with STORAGE_BACKUP_BUCKET set: once a night
 * every kept file not yet copied is copied to the backup bucket under the same key, inside storage. A deleted
 * file's copy stays `BACKUP_KEPT_DAYS` after the file was removed from the main bucket, then goes too.
 *
 * Both parts run from the worker's sweep and are safe to run twice or to die halfway: a file is marked copied only
 * after storage copied it, and a copy's row goes only after storage removed it. Nothing here calls storage inside
 * a transaction.
 */

/** How long a deleted file's copy stays in the backup bucket, like the database's backups. */
export const BACKUP_KEPT_DAYS = 7;
/** The copy's own record in `job_runs`: when a night's run last got through every file. */
export const BACKUP_JOB = 'media-backup';
/** How many files one sweep copies at most, and how long it may take: the sweep's job ends after 4 minutes. A missing file does not count. */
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
  const [done] = await db
    .select({ name: jobRuns.name })
    .from(jobRuns)
    .where(and(eq(jobRuns.name, BACKUP_JOB), sql`(${jobRuns.lastRunAt} at time zone 'UTC')::date >= (${now} at time zone 'UTC')::date`));
  if (done) return { ran: false, copied: 0, missing: 0, finished: true };

  const most = options.most ?? COPY_MOST;
  const page = options.page ?? COPY_PAGE;
  const until = Date.now() + (options.budgetMs ?? COPY_BUDGET_MS);
  let copied = 0;
  let missing = 0;
  // Where the last page ended. A file that was skipped stays "not copied", so the next page must start after it.
  let after: { uploadedAt: Date; id: string } | undefined;
  for (;;) {
    const rows = await db
      .select({ id: media.id, storageKey: media.storageKey, uploadedAt: media.uploadedAt })
      .from(media)
      .where(
        and(
          isNotNull(media.uploadedAt),
          isNull(media.deletedAt),
          isNull(media.backedUpAt),
          isNotNull(media.storageKey),
          after ? sql`(${media.uploadedAt}, ${media.id}) > (${after.uploadedAt.toISOString()}::timestamptz, ${after.id}::uuid)` : undefined,
        ),
      )
      .orderBy(asc(media.uploadedAt), asc(media.id))
      .limit(page);
    for (const row of rows) {
      if (copied >= most || Date.now() >= until) return { ran: true, copied, missing, finished: false };
      if ((await storage.copyToBackup(row.storageKey!)) === 'missing') {
        console.error(`[media] a kept file is not in the main bucket, so it has no copy: ${row.id}`);
        missing += 1;
      } else {
        await db.update(media).set({ backedUpAt: sql`now()` }).where(eq(media.id, row.id));
        copied += 1;
      }
      after = { uploadedAt: row.uploadedAt!, id: row.id };
    }
    if (rows.length < page) break;
  }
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
    } catch (error) {
      console.error(`[media] a file's copy could not be removed and stays for the next sweep: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
      continue;
    }
    await db.delete(storageDeletions).where(eq(storageDeletions.id, row.id));
    removed += 1;
  }
  return removed;
}
