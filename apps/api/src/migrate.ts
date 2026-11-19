import { runMigrations } from '@builtiz/db';
import { requireEnv } from './config.js';

runMigrations(requireEnv('DATABASE_URL'))
  .then(() => {
    console.log('[migrate] done');
  })
  .catch((error) => {
    console.error('[migrate] failed', error);
    process.exit(1);
  });
