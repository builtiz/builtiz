import { jobRuns, type Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/** How often the worker says it is alive. The status check fails after 2 minutes of silence. */
export const HEARTBEAT_SECONDS = 30;
export const SWEEP_SECONDS = 300;

/** Notes that a background job ran now, by the database clock. */
export async function recordRun(db: Database, name: string, periodSeconds: number): Promise<void> {
  await db
    .insert(jobRuns)
    .values({ name, periodSeconds })
    .onConflictDoUpdate({ target: jobRuns.name, set: { lastRunAt: sql`now()`, periodSeconds } });
}

/**
 * The worker's heartbeat: one beat at once, then one every interval. A beat that
 * fails is logged and the next one tries again; it never stops the worker.
 * Returns a function that stops it.
 */
export function startHeartbeat(db: Database, intervalMs = HEARTBEAT_SECONDS * 1000): () => void {
  const beat = () => {
    recordRun(db, 'worker', HEARTBEAT_SECONDS).catch((error: unknown) => {
      console.error(`[worker] heartbeat failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  beat();
  const timer = setInterval(beat, intervalMs);
  return () => clearInterval(timer);
}
