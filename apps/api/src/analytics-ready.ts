import type { DeleterSetup } from '@builtiz/analytics';
import { jobRuns, type Database } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import { recordRun } from './job-runs.js';

/**
 * Whether the API can delete at PostHog, told to the worker through the database. The API shows "Share how I use
 * Builtiz" only when it can delete there; the worker counts only while the API has said so recently, so a worker
 * given the keys never counts while the API, missing one, shows no switch to turn it off.
 *
 * The API writes the mark at start and with each hourly sweep (`job_runs`, name `analytics-deletion`), and removes
 * it at start when it cannot delete. The worker reads it every `READY_CHECK_MS`; a mark older than `READY_HOURS`
 * (an API stopped, or restarted without the keys) counts as no.
 */
export const READY_JOB = 'analytics-deletion';
export const READY_HOURS = 2;
export const READY_CHECK_MS = 60_000;

/** The API's side: marks deletion available, or removes the mark. Never throws. */
export async function markDeletionReady(db: Database, setup: DeleterSetup, analyticsOn: boolean): Promise<void> {
  try {
    if (setup.kind === 'on' && analyticsOn) await recordRun(db, READY_JOB, 3600);
    else await db.delete(jobRuns).where(eq(jobRuns.name, READY_JOB));
  } catch (error) {
    console.warn(`[analytics] could not tell the worker whether deletion is available: ${error instanceof Error ? error.name : 'unknown'}.`);
  }
}

/** The worker's side: true when the API marked deletion available within `READY_HOURS`. False on any failure. */
export async function readDeletionReady(db: Database): Promise<boolean> {
  try {
    const [row] = await db
      .select({ fresh: sql<boolean>`${jobRuns.lastRunAt} > now() - make_interval(hours => ${READY_HOURS}) and ${jobRuns.lastRunAt} <= now()` })
      .from(jobRuns)
      .where(eq(jobRuns.name, READY_JOB));
    return row?.fresh === true;
  } catch {
    return false;
  }
}

/**
 * The worker's check, kept fresh in the background: answers the last reading at once (false until the first), and
 * logs each change so the start log says why nothing is counted.
 */
export function watchDeletionReady(db: Database, log: (line: string) => void = (line) => console.warn(line)): { ready: () => boolean; stop: () => void } {
  let ready = false;
  let said: boolean | undefined;
  const check = async () => {
    ready = await readDeletionReady(db);
    if (ready !== said) {
      said = ready;
      log(
        ready
          ? '[analytics] the API can delete at PostHog: the worker counts.'
          : '[analytics] the API has not said it can delete at PostHog in the last 2 hours: the worker counts nothing. Set the three PostHog keys on the API too.',
      );
    }
  };
  void check();
  const timer = setInterval(() => void check(), READY_CHECK_MS);
  timer.unref();
  return { ready: () => ready, stop: () => clearInterval(timer) };
}
