import { createDb } from '@builtiz/db';
import { requireEnv } from './config.js';
import { readTokenKeys } from './networks/secrets.js';
import { runRekey } from './rekey-run.js';

/**
 * Stores every social account's sign-in, Builtiz's app secret on each server (Mastodon), each open video upload and
 * each connect in progress again under the newest key in TOKEN_KEYS.
 * To replace a key: put the new key first in TOKEN_KEYS and keep the old one after it, on the API and the
 * worker; once both have started with it, run this with the same value; when its last line says an older key can go,
 * remove the old key. It names the newest key and prints counts only, and it never puts a key on record: a newest
 * key that is not the newest of both the API and the worker is refused.
 *
 * A key that was removed before this ran, and is lost: `rekey --ask-to-reconnect <name>` asks every connected account
 * whose sign-in is stored under that key's name to reconnect (its posts wait until the person does; they see it in
 * Builtiz, and no email is sent from here). With the key at hand, put it back instead: nobody then has to do anything.
 */
const keys = readTokenKeys(process.env.TOKEN_KEYS);
if (!keys) throw new Error('TOKEN_KEYS is not set, so there is nothing to store again.');
const flag = process.argv.indexOf('--ask-to-reconnect');
const lostId = flag === -1 ? undefined : process.argv[flag + 1];
if (flag !== -1 && !lostId) throw new Error('Name the lost key: --ask-to-reconnect <name>, the part before the colon it had in TOKEN_KEYS. Nothing was changed.');
const { db, pool } = createDb(process.env.DIRECT_DATABASE_URL ?? requireEnv('DATABASE_URL'), 1, 'builtiz-rekey');
try {
  if (await runRekey(db, keys, lostId, (line) => console.log(line))) process.exitCode = 1;
} finally {
  await pool.end();
}
