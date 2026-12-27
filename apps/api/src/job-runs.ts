import { jobRuns, type Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/** How often the worker says it is alive. The status check fails after 2 minutes of silence. */
export const HEARTBEAT_SECONDS = 30;
export const SWEEP_SECONDS = 300;
/** The video worker's own heartbeat (video-worker.ts). Never `worker`: that one says posting runs (restore-settle.ts). */
export const VIDEO_WORKER_JOB = 'video-worker';

/**
 * The record that some stored sign-ins cannot be read with the keys in `TOKEN_KEYS`, written at every sweep while a
 * connected account's sign-in is under a key that is not loaded, and when a post that came due met one. The status
 * check says so while it is fresh, and stops by itself once the key is back or the accounts were asked to reconnect.
 */
export const UNREAD_JOB = 'sign-ins-unread';

/**
 * The record that a running service refused to store a sign-in because its newest key is not one it may store with
 * (`KeyNotInUse`: no record of that key, as after a restore in place without a restart). Written when a connect (its start, its
 * return from a network's page), a renewal or a due post meets it; the status check says so while it is fresh. Not a sign-in that cannot be read.
 */
export const KEY_NOT_IN_USE_JOB = 'newest-key-not-in-use';

/**
 * Writes a job's record at a worker's start, only if it has none: the status check can then tell how long a job has
 * gone without finishing even when it never finished once. A restart never moves it, or a job that always fails
 * would look fresh after every deploy.
 */
export async function startRun(db: Database, name: string, periodSeconds: number): Promise<void> {
  await db.insert(jobRuns).values({ name, periodSeconds }).onConflictDoNothing({ target: jobRuns.name });
}

/** Notes that a background job ran now, by the database clock. */
export async function recordRun(db: Database, name: string, periodSeconds: number): Promise<void> {
  await db
    .insert(jobRuns)
    .values({ name, periodSeconds })
    .onConflictDoUpdate({ target: jobRuns.name, set: { lastRunAt: sql`now()`, periodSeconds } });
}

// One statement gives the shared liveness row and mode the same database timestamp.
// Retain the other mode until it expires so rolling deploys cannot hide a paused worker.
export async function recordWorkerHeartbeat(db: Database, paused: boolean): Promise<void> {
  await db.insert(jobRuns).values([
    { name: 'worker', periodSeconds: HEARTBEAT_SECONDS },
    { name: paused ? 'worker:paused' : 'worker:active', periodSeconds: HEARTBEAT_SECONDS },
  ]).onConflictDoUpdate({
    target: jobRuns.name,
    set: { lastRunAt: sql`now()`, periodSeconds: HEARTBEAT_SECONDS },
  });
}

/**
 * The worker's heartbeat: one beat every interval. Also beat at once unless startup already wrote it. A beat that
 * fails is logged and the next one tries again; it never stops the worker.
 * Returns a function that stops it: no beat starts once it is called, and the promise it returns settles once every
 * beat already on its way has been written. A shutdown calls it first and awaits it just before the database closes.
 * `record` is the write itself; a test passes one it can hold, to make the race happen.
 */
export function startHeartbeat(
  db: Database,
  intervalMs = HEARTBEAT_SECONDS * 1000,
  record: (db: Database) => Promise<void> = (database) => recordRun(database, 'worker', HEARTBEAT_SECONDS),
  first: 'immediate' | 'after-interval' = 'immediate',
): () => Promise<void> {
  const inFlight = new Set<Promise<void>>();
  let stopped = false;
  const beat = () => {
    if (stopped) return;
    const write: Promise<void> = record(db)
      .catch((error: unknown) => {
        console.error('[heartbeat] failed; the next beat will retry');
      })
      .finally(() => inFlight.delete(write));
    inFlight.add(write);
  };
  if (first === 'immediate') beat();
  const timer = setInterval(beat, intervalMs);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await Promise.all([...inFlight]);
  };
}
