import { createDb } from '@builtiz/db';
import { requireEnv } from './config.js';
import { readTokenKeys } from './networks/secrets.js';
import { reencryptAll } from './networks/social-accounts.js';

/**
 * Stores every social account's sign-in, and Builtiz's app secret on each server (Mastodon), again under the
 * newest key in TOKEN_KEYS.
 * To replace a key: put the new key first in TOKEN_KEYS and keep the old one after it, on the API and the
 * worker; run this; when it reports nothing unreadable, remove the old key. It prints counts only.
 */
const keys = readTokenKeys(process.env.TOKEN_KEYS);
if (!keys) throw new Error('TOKEN_KEYS is not set, so there is nothing to store again.');
const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL ?? requireEnv('DATABASE_URL'), 1, 'builtiz-rekey');
try {
  const { stored, unreadable, serverApps } = await reencryptAll(db, keys);
  console.log(`[rekey] sign-ins stored again under the newest key: ${stored}. Could not be read with any key in TOKEN_KEYS: ${unreadable}.`);
  console.log(`[rekey] apps on servers stored again under the newest key: ${serverApps.stored}. Could not be read with any key in TOKEN_KEYS: ${serverApps.unreadable}.`);
  if (unreadable > 0 || serverApps.unreadable > 0) process.exitCode = 1;
} finally {
  await pool.end();
}
