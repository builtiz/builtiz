import { createDb, logText, migrationsApplied } from '@builtiz/db';
import { requireEnv } from './config.js';
import { waitForMigrations } from './migrations-gate.js';

// The workers' pre-deploy step on the host (render.yaml): wait until the API's deploy has applied the
// migrations this build ships, or fail so the host keeps the running worker.
const { db, pool } = createDb(requireEnv('DATABASE_URL'), 1, 'builtiz-await-migrations');

waitForMigrations({ applied: () => migrationsApplied(db) })
  .then(() => {
    console.log('[await-migrations] applied');
  })
  .catch((error) => {
    console.error(`[await-migrations] failed: ${logText(error)}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
