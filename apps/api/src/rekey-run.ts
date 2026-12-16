import type { Database } from '@builtiz/db';
import { recordedKey } from './networks/key-records.js';
import { KEY_SERVICES, keysStarted, SERVICE_NAME } from './networks/keys-held.js';
import { refuseChangedKeys, refuseUnreadableKeys } from './networks/keys-check.js';
import type { TokenKeys } from './networks/secrets.js';
import { askUnreadableToReconnect, reencryptAll, unloadedKeyNames } from './networks/social-accounts.js';

/**
 * What `rekey` does (rekey.ts reads the setting and the arguments): stores everything again under the newest key
 * and says counts only. Answers whether a key is still needed (rekey.ts ends with exit code 1 then): something a
 * connected account needs could not be read, or, after `--ask-to-reconnect`, nothing was stored again yet.
 *
 * With `lostId` (`--ask-to-reconnect <name>`) it first asks the connected accounts stored under that lost key to
 * reconnect. Before that it is checked that no key held is another than the one on record under its name, and
 * (in `askUnreadableToReconnect`) that no service was last given the lost key and that a recorded name is not
 * mistyped: the whole start check would refuse exactly the case this is for, every sign-in under the lost key.
 * Then, always, the check a service makes at its start, reading only: with keys that are not this database's,
 * nothing is stored again. This never puts a key on record, and on both paths the newest key must already be on
 * record, which only a service's start does: with `lostId` the asking still happens first, since that is what lets
 * the services start, and nothing is stored again. And both the API and the worker must have this newest key as
 * their own newest at their last start that passed (keys-held.ts), or nothing moves. The last line says, in words, whether a
 * key listed after the newest can go; the answer is true while one is still needed.
 */
export async function runRekey(db: Database, keys: TokenKeys, lostId: string | undefined, say: (line: string) => void): Promise<boolean> {
  let asked = 0;
  if (lostId !== undefined) {
    await refuseChangedKeys(db, keys);
    asked = await askUnreadableToReconnect(db, keys, lostId);
    say(`[rekey] accounts asked to reconnect, because their sign-in is stored under the lost key "${lostId}": ${asked}.`);
  }
  // Only a service's start brings a new key name in, on either path. Run from a machine that holds a newest key
  // neither service has started with, this would move every sign-in under a key they cannot read, and that may
  // exist nowhere else.
  const [newest] = keys.ids();
  if ((await recordedKey(db, newest!)) === undefined) {
    const first = `No service has started with the key "${newest}" yet. Start the API and the worker with this TOKEN_KEYS first, then run this again`;
    if (lostId === undefined) throw new Error(`${first}. Nothing was changed.`);
    // The asking is done, which is what lets the services start; nothing is stored again until they have.
    say(`[rekey] ${first} without --ask-to-reconnect. Nothing was stored again: keep every key in TOKEN_KEYS.`);
    return true;
  }
  try {
    // Both services must have last started with this newest key as their own (keys-held.ts): moved under it while
    // one of them lacks it, the sign-ins would be unreadable there, and that one would go on storing under its own.
    const started = await keysStarted(db);
    for (const service of KEY_SERVICES) {
      const ids = started[service];
      if (!ids) throw new Error(`The ${SERVICE_NAME[service]} has not started with this TOKEN_KEYS yet. Start it, then run this again. Nothing was changed.`);
      if (ids[0] !== newest) throw new Error(`The ${SERVICE_NAME[service]} last started with ${ids[0] ? `"${ids[0]}" as its newest key` : 'no keys'}, and the newest here is "${newest}". Set the same TOKEN_KEYS on the API, the worker and here, restart them, then run this again. Nothing was changed.`);
    }
    await refuseUnreadableKeys(db, keys, false);
  } catch (error) {
    // The refusals end with "Nothing was changed.", which is not so once accounts were asked. Any other error (the
    // database, a lock) goes on as it is.
    if (asked > 0 && error instanceof Error && error.message.includes('Nothing was changed.')) {
      throw new Error(error.message.replace('Nothing was changed.', 'Nothing else was changed: the accounts above were asked to reconnect.'), { cause: error });
    }
    throw error;
  }
  const { stored, unreadable, unreadableNotConnected, serverApps, uploads, connectStarts } = await reencryptAll(db, keys);
  say(`[rekey] the newest key, which everything is stored under again: "${newest}".`);
  say(`[rekey] sign-ins stored again under the newest key: ${stored}. Could not be read with any key in TOKEN_KEYS: ${unreadable}, of which ${unreadableNotConnected} belong to accounts that already wait for a reconnect.`);
  say(`[rekey] apps on servers stored again under the newest key: ${serverApps.stored}. Could not be read with any key in TOKEN_KEYS: ${serverApps.unreadable}.`);
  say(`[rekey] open video uploads stored again under the newest key: ${uploads.stored}. Could not be read with any key in TOKEN_KEYS: ${uploads.unreadable}.`);
  say(`[rekey] connects in progress stored again under the newest key: ${connectStarts.stored}. Could not be read with any key in TOKEN_KEYS: ${connectStarts.unreadable} (each ends by itself within the hour).`);
  const missing = await unloadedKeyNames(db, keys);
  if (missing.length > 0) {
    say(`[rekey] connected accounts have sign-ins under keys that are not in TOKEN_KEYS: ${missing.join(', ')}. Put each back in TOKEN_KEYS and run this again. A key that is lost for good: run this with --ask-to-reconnect <name>, and the accounts stored under it are asked to reconnect.`);
  }
  // A sign-in of an account that already waits for a reconnect is not a reason to keep an old key. Said last and in
  // words, since the exit code is not seen everywhere this runs.
  const connected = unreadable - unreadableNotConnected;
  const other = serverApps.unreadable + uploads.unreadable;
  if (connected === 0 && other === 0) {
    say(`[rekey] Every sign-in of a connected account is stored under "${newest}". A key listed after it in TOKEN_KEYS can go, once every copy of the API and the worker runs with this value and no posts wait for a forgotten YouTube channel (docs/security.md).`);
    return false;
  }
  const left = [
    ...(connected > 0 ? [`${connected} ${connected === 1 ? 'sign-in of a connected account' : 'sign-ins of connected accounts'}`] : []),
    ...(other > 0 ? [`${other} ${other === 1 ? 'app on a server or open video upload' : 'apps on servers or open video uploads'}`] : []),
  ].join(' and ');
  say(`[rekey] Keep every key in TOKEN_KEYS: ${left} could not be read.`);
  return true;
}
