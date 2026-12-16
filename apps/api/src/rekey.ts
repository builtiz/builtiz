import { createDb } from '@builtiz/db';
import { requireEnv } from './config.js';
import { readTokenKeys } from './networks/secrets.js';
import { askUnreadableToReconnect, reencryptAll } from './networks/social-accounts.js';

/**
 * Stores every social account's sign-in, Builtiz's app secret on each server (Mastodon), each open video upload and
 * each connect in progress again under the newest key in TOKEN_KEYS.
 * To replace a key: put the new key first in TOKEN_KEYS and keep the old one after it, on the API and the
 * worker; run this; when it reports nothing unreadable, remove the old key. It prints counts only.
 *
 * A key that was removed before this ran, and is lost: `rekey --ask-to-reconnect` asks every connected account whose
 * sign-in names a key that is not in TOKEN_KEYS to reconnect (its posts wait until the person does; they see it in
 * Builtiz, and no email is sent from here). With the key at hand, put it back instead: nobody then has to do anything.
 */
const keys = readTokenKeys(process.env.TOKEN_KEYS);
if (!keys) throw new Error('TOKEN_KEYS is not set, so there is nothing to store again.');
const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL ?? requireEnv('DATABASE_URL'), 1, 'builtiz-rekey');
try {
  const { stored, unreadable, serverApps, uploads, connectStarts } = await reencryptAll(db, keys);
  console.log(`[rekey] sign-ins stored again under the newest key: ${stored}. Could not be read with any key in TOKEN_KEYS: ${unreadable}.`);
  console.log(`[rekey] apps on servers stored again under the newest key: ${serverApps.stored}. Could not be read with any key in TOKEN_KEYS: ${serverApps.unreadable}.`);
  console.log(`[rekey] open video uploads stored again under the newest key: ${uploads.stored}. Could not be read with any key in TOKEN_KEYS: ${uploads.unreadable}.`);
  console.log(`[rekey] connects in progress stored again under the newest key: ${connectStarts.stored}. Could not be read with any key in TOKEN_KEYS: ${connectStarts.unreadable} (each ends by itself within the hour).`);
  if (process.argv.includes('--ask-to-reconnect')) {
    console.log(`[rekey] accounts asked to reconnect, because the key of their sign-in is not in TOKEN_KEYS: ${await askUnreadableToReconnect(db, keys)}.`);
  } else if (unreadable > 0) {
    console.log('[rekey] put the missing key back in TOKEN_KEYS and run this again. If the key is lost, run it with --ask-to-reconnect: those accounts are then asked to reconnect.');
  }
  if (unreadable > 0 || serverApps.unreadable > 0 || uploads.unreadable > 0) process.exitCode = 1;
} finally {
  await pool.end();
}
