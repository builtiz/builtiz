import { runMigrations } from '@builtiz/db';
import { requireEnv } from './config.js';

// Migrations need a session connection. On the hosted copy DATABASE_URL is the
// transaction pooler, so DIRECT_DATABASE_URL points at a session connection.
runMigrations(process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL'))
  .then(() => {
    console.log('[migrate] done');
  })
  .catch((error) => {
    console.error('[migrate] failed', error);
    process.exit(1);
  });
