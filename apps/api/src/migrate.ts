import { connectionSettings, runMigrations } from '@builtiz/db';
import { installQueue } from '@builtiz/queue';
import { requireEnv } from './config.js';
import { startupErrorLine } from './startup-error.js';

// Migrations need a session connection. On the hosted copy DATABASE_URL is the
// transaction pooler, so DIRECT_DATABASE_URL points at a session connection.
// The queue's own tables and settings are installed here too, before a deploy.
const url = process.env.DIRECT_DATABASE_URL || requireEnv('DATABASE_URL');

runMigrations(url)
  .then(() => {
    const { connectionString, ssl } = connectionSettings(url);
    return installQueue(connectionString, ssl ? { ssl } : {});
  })
  .then(() => {
    console.log('[migrate] done');
  })
  .catch((error) => {
    // The sentence only: an error object can carry the whole statement, or an address with its password.
    console.error(startupErrorLine('migrate', error));
    process.exit(1);
  });
