import { logText, migrationsApplied, type Database } from '@builtiz/db';
import { isQueueNotReady, type Queue } from '@builtiz/queue';

export interface WaitOptions {
  db: Database;
  /** Starts the queue; throws while pg-boss's tables are missing or out of date. */
  connect: () => Promise<Queue>;
  intervalMs?: number;
  timeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * On the host, the API's pre-deploy step runs the migrations while the worker starts
 * on its own. The worker waits here until every migration this build ships is applied
 * and the queue is installed, then starts. It never runs new code against older tables.
 * A database it cannot reach is not waited out: that error goes to the host, which
 * restarts the worker. After the time limit it gives up the same way; meanwhile it
 * writes no heartbeat, so the status check reports that posting has stopped.
 */
export async function waitForDatabase({
  db,
  connect,
  intervalMs = 5_000,
  timeoutMs = 15 * 60_000,
  log = (line) => console.log(line),
}: WaitOptions): Promise<Queue> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let reason: string;
    if (await migrationsApplied(db)) {
      try {
        return await connect();
      } catch (error) {
        if (!isQueueNotReady(error)) throw error;
        reason = logText(error);
      }
    } else {
      reason = 'migrations not applied yet';
    }
    if (Date.now() + intervalMs > deadline) {
      throw new Error(`The database was not set up within ${Math.round(timeoutMs / 1000)} s (${reason}). Check the API's pre-deploy step.`);
    }
    log(`[worker] waiting for the database setup (${reason}); checking again in ${intervalMs / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
