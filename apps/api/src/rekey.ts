import { createDb } from '@builtiz/db';
import { requireEnv } from './config.js';
import { readTokenKeys } from './networks/secrets.js';
import { reencryptAll } from './networks/social-accounts.js';

/**
 * Stores every social account's sign-in again under the newest key in TOKEN_KEYS.
 * To replace a key: put the new key first in TOKEN_KEYS and keep the old one after it, on the API and the
 * worker; run this; when it reports nothing unreadable, remove the old key. It prints counts only.
 */
const keys = readTokenKeys(process.env.TOKEN_KEYS);
if (!keys) throw new Error('TOKEN_KEYS is not set, so there is nothing to store again.');
const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL ?? requireEnv('DATABASE_URL'), 1, 'builtiz-rekey');
try {
  const { stored, unreadable } = await reencryptAll(db, keys);
  console.log(`[rekey] stored again under the newest key: ${stored}. Could not be read with any key in TOKEN_KEYS: ${unreadable}.`);
  if (unreadable > 0) process.exitCode = 1;
} finally {
  await pool.end();
}
