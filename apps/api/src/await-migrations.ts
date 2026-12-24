import { createDb, logText, migrationsApplied } from '@builtiz/db';
import { requireEnv } from './config.js';
import { startupErrorLine } from './startup-error.js';
import { waitForMigrations } from './migrations-gate.js';

// The workers' pre-deploy step on the host (render.yaml): wait until the API's deploy has applied the
// migrations this build ships, or fail so the host keeps the running worker.
const { db, pool } = createDb(requireEnv('DATABASE_URL'), 1, 'builtiz-await-migrations');

// Drizzle's query error carries the statement. The gate discards that driver detail and records only that the database did not answer.
waitForMigrations({
  applied: () =>
    migrationsApplied(db).catch((error: unknown) => {
      throw new Error(logText(error));
    }),
})
  .then(() => {
    console.log('[await-migrations] applied');
  })
  .catch((error) => {
    console.error(startupErrorLine('await-migrations', error));
    process.exitCode = 1;
  })
  .finally(() => pool.end());
