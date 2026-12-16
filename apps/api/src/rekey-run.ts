import type { Database } from '@builtiz/db';
import { recordedKey } from './networks/key-records.js';
import { refuseChangedKeys, refuseUnreadableKeys } from './networks/keys-check.js';
import type { TokenKeys } from './networks/secrets.js';
import { askUnreadableToReconnect, reencryptAll, unloadedKeyNames } from './networks/social-accounts.js';

/**
 * What `rekey` does (rekey.ts reads the setting and the arguments): stores everything again under the newest key
 * and says counts only. Answers whether anything was left unreadable.
 *
 * With `lostId` (`--ask-to-reconnect <name>`) it first asks the connected accounts stored under that lost key to
 * reconnect. Before that only one thing is checked, that no key held is another than the one on record under its
 * name: the whole start check would refuse exactly the case this is for, every sign-in under the lost key.
 * Then, always, the check a service makes at its start: with keys that are not this database's, nothing is stored
 * again. Without `lostId` the newest key must already be on record, which only a service's start does.
 */
export async function runRekey(db: Database, keys: TokenKeys, lostId: string | undefined, say: (line: string) => void): Promise<boolean> {
  if (lostId !== undefined) {
    await refuseChangedKeys(db, keys);
    say(`[rekey] accounts asked to reconnect, because their sign-in is stored under the lost key "${lostId}": ${await askUnreadableToReconnect(db, keys, lostId)}.`);
    try {
      await refuseUnreadableKeys(db, keys);
    } catch (error) {
      // The check's sentences end with "Nothing was changed.", which is no longer so here.
      throw new Error((error as Error).message.replace('Nothing was changed.', 'Nothing else was changed: the accounts above were asked to reconnect.'));
    }
  } else {
    // Only a service's start brings a new key name in. Run from a machine that holds a newest key the API and the
    // worker have not started with, this would move every sign-in under a key they cannot read, and that may exist
    // nowhere else.
    const [newest] = keys.ids();
    if ((await recordedKey(db, newest!)) === undefined) {
      throw new Error(`No service has started with the key "${newest}" yet. Start the API and the worker with this TOKEN_KEYS first, then run this again. Nothing was changed.`);
    }
    await refuseUnreadableKeys(db, keys);
  }
  const { stored, unreadable, serverApps, uploads, connectStarts } = await reencryptAll(db, keys);
  say(`[rekey] sign-ins stored again under the newest key: ${stored}. Could not be read with any key in TOKEN_KEYS: ${unreadable}.`);
  say(`[rekey] apps on servers stored again under the newest key: ${serverApps.stored}. Could not be read with any key in TOKEN_KEYS: ${serverApps.unreadable}.`);
  say(`[rekey] open video uploads stored again under the newest key: ${uploads.stored}. Could not be read with any key in TOKEN_KEYS: ${uploads.unreadable}.`);
  say(`[rekey] connects in progress stored again under the newest key: ${connectStarts.stored}. Could not be read with any key in TOKEN_KEYS: ${connectStarts.unreadable} (each ends by itself within the hour).`);
  const missing = await unloadedKeyNames(db, keys);
  if (missing.length > 0) {
    say(`[rekey] connected accounts have sign-ins under keys that are not in TOKEN_KEYS: ${missing.join(', ')}. Put each back in TOKEN_KEYS and run this again. A key that is lost for good: run this with --ask-to-reconnect <name>, and the accounts stored under it are asked to reconnect.`);
  }
  return unreadable > 0 || serverApps.unreadable > 0 || uploads.unreadable > 0;
}
