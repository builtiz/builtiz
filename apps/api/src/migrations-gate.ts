export interface MigrationsGate {
  /** Whether the database has every migration this build ships. */
  applied: () => Promise<boolean>;
  intervalMs?: number;
  timeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * A worker's pre-deploy step on the host. Only the API's deploy runs the migrations, so a worker's deploy waits
 * here until they are applied. When they are not applied in time (the migration failed, or its deploy did), this
 * fails, the worker's deploy fails with it, and the host keeps the worker that is running: posting goes on with
 * the old code against the old tables, in place of a new worker that waits and never posts.
 *
 * The host runs a failed deploy again for no one, so this gives up only at the limit: a database that does not
 * answer one question (a dropped connection, a failover) is asked again. The limit is 25 minutes, inside the
 * host's 30 for the step and past the longest migration the API's step allows.
 */
export async function waitForMigrations({
  applied,
  intervalMs = 5_000,
  timeoutMs = 25 * 60_000,
  log = (line) => console.log(line),
}: MigrationsGate): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let reason = 'not applied yet';
    try {
      if (await applied()) return;
    } catch {
      // Driver failures can contain connection credentials, query values and other private detail. The safe step is
      // enough here; the worker keeps retrying and the outer startup report records the failure class separately.
      reason = 'the database did not answer';
    }
    if (Date.now() + intervalMs > deadline) {
      throw new Error(
        `The migrations were not applied within ${Math.round(timeoutMs / 1000)} s (${reason}), so this deploy stops and the running version stays. Check the API's deploy: its pre-deploy step runs them. When the API did deploy, deploy this service again by hand.`,
      );
    }
    log(`[await-migrations] ${reason}; checking again in ${Math.round(intervalMs / 1000)} s`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
