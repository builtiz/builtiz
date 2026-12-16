export interface MigrationsGate {
  /** Whether the database has every migration this build ships. An error is passed on at once. */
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
 */
export async function waitForMigrations({
  applied,
  intervalMs = 5_000,
  timeoutMs = 15 * 60_000,
  log = (line) => console.log(line),
}: MigrationsGate): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await applied()) return;
    if (Date.now() + intervalMs > deadline) {
      throw new Error(
        `The migrations were not applied within ${Math.round(timeoutMs / 1000)} s, so this deploy stops and the running version stays. Check the API's deploy: its pre-deploy step runs them.`,
      );
    }
    log(`[await-migrations] not applied yet; checking again in ${Math.round(intervalMs / 1000)} s`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
