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

/**
 * The worker needs a session connection: pg-boss keeps one open. Supabase's transaction pooler (port 6543)
 * is for the API only, so a worker given that address stops at once with a plain sentence, before any post
 * is claimed. The address itself is never printed: it holds the password.
 */
export function refuseTransactionPooler(databaseUrl: string): void {
  let port: string;
  try {
    port = new URL(databaseUrl).port;
  } catch {
    return; // Not a URL: the database client reports that itself.
  }
  if (port === '6543') {
    throw new Error(
      "The worker's DATABASE_URL points at the transaction pooler (port 6543). Give the worker the direct connection (port 5432); the pooler is for the API.",
    );
  }
}


/**
 * PUBLISHING_PAUSED, read once at the worker's start: `on` (or `true`, its first spelling) pauses; unset, `off` or
 * `false` does not. Any other value stops the start with a sentence: this switch keeps a restored copy from posting
 * twice, so a typing slip must never leave the worker posting (15 Dec: it used to pause on the exact word `true` only).
 */
export function readPaused(value: string | undefined): boolean {
  const said = value?.trim().toLowerCase() ?? '';
  if (said === 'on' || said === 'true') return true;
  if (said === '' || said === 'off' || said === 'false') return false;
  throw new Error('PUBLISHING_PAUSED must be on or off. The worker did not start, so nothing was posted.');
}
