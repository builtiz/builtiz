import { socialAccountSecrets, socialAccounts, type Database, type TxDatabase } from '@builtiz/db';
import { desc, eq, ne, sql } from 'drizzle-orm';
import { recordedKey, settleKey } from './key-records.js';
import { KeysCannotRead, type TokenKeys } from './secrets.js';
import { boundTo, unloadedKeyNames, unreadableBecause } from './social-accounts.js';

/** How many of the newest stored sign-ins a start reads. */
const SAMPLE = 5;

/** Throws when a key in `TOKEN_KEYS` holds other bytes than the one on record under its name. Reads only. */
export async function refuseChangedKeys(db: Database, keys: TokenKeys | undefined): Promise<void> {
  for (const { id, mark } of keys?.checks() ?? []) {
    const recorded = await recordedKey(db, id);
    if (recorded !== undefined && recorded !== mark) throw changedKey(id);
  }
}

const unreadNewest = (id: string) =>
  new Error(`TOKEN_KEYS cannot read the stored sign-ins: the key "${id}" reads none of those stored under its name. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). If the key is right and those sign-ins are damaged, put a new key in front of it (keygen) and start again. Nothing was changed.`);

const changedKey = (id: string) =>
  new Error(`TOKEN_KEYS holds another key as "${id}" than the one this database knows by that name. Set the same TOKEN_KEYS on the API and the worker; a new key needs a name of its own. Nothing was changed.`);

/**
 * Asked by the API, the worker and `rekey` before they do anything: are the keys in `TOKEN_KEYS` the ones this
 * database's sign-ins go with? A wrong or missing value would otherwise show only when a post comes due. It throws
 * a sentence, and nothing is changed, when:
 * - a key holds other bytes than the one on record under its name (key-records.ts), whether or not anything is
 *   stored under it: a name stands for one key, so no service ever stores under a name with a key of its own;
 * - the newest key, the one that stores, reads none of the sign-ins already stored under its name;
 * - social accounts are connected and no key is set, or nothing reads: none of their newest few, none of the newest
 *   few of any other account, and none of them is a row damaged by itself (`unreadableBecause`, the rule posting
 *   goes by, so a start and a post never disagree). When those sign-ins are under keys that are not in `TOKEN_KEYS`,
 *   the sentence names them and the way out for a key that is lost.
 * Only once all of that holds are keys put on record, and only by a service's start (`record`): each with nothing
 * stored under its name, or that reads a sign-in stored under it. This is the one place a record is written; `rekey`
 * makes the same check with `record` false and writes none. A start refused by what it read records nothing.
 */
export async function refuseUnreadableKeys(db: Database, keys: TokenKeys | undefined, record = true): Promise<void> {
  const reads = (row: { socialAccountId: string; secrets: string }) => {
    try {
      keys!.decrypt(row.secrets, boundTo(row.socialAccountId));
      return true;
    } catch (error) {
      if (!(error instanceof KeysCannotRead)) throw error;
      return false;
    }
  };
  const storedUnder = async (tx: Database | TxDatabase, id: string) => {
    const under = await tx
      .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
      .from(socialAccountSecrets)
      .where(sql`starts_with(${socialAccountSecrets.secrets}, ${`${id}.`})`)
      .orderBy(desc(socialAccountSecrets.renewedAt))
      .limit(SAMPLE);
    return under.length === 0 ? ('none' as const) : under.some(reads) ? ('reads' as const) : ('unread' as const);
  };
  await refuseChangedKeys(db, keys);
  const [newest] = keys?.ids() ?? [];
  const shown: string[] = [];
  for (const id of keys?.ids() ?? []) {
    const recorded = await recordedKey(db, id);
    if (recorded !== undefined) {
      // Put on record by another service since the look above: with another key, this start is refused too.
      if (recorded !== keys!.checks().find((one) => one.id === id)?.mark) throw changedKey(id);
      continue;
    }
    if ((await storedUnder(db, id)) !== 'unread') shown.push(id);
    // An older key that reads none of what is stored under its name: said, since its rows will read as a wrong key.
    else if (id !== newest) console.error(`[keys] the key "${id}" in TOKEN_KEYS reads none of the sign-ins stored under its name, so it is not put on record.`);
    else if (id === newest) throw unreadNewest(id);
  }
  await refuseNothingReads(db, keys, reads);
  if (!record) return;
  // All of it holds: now, and only now, the keys that showed themselves go on record, one name at a time under a
  // lock, so two services starting at once with different keys under one name cannot both be recorded.
  for (const id of shown) {
    const standing = await settleKey(db, keys!, id, (tx) => storedUnder(tx, id));
    if (standing === 'changed') throw changedKey(id);
    // Stored under this name, unreadably, between the two looks: the newest key must not go on to store.
    if (standing === 'unknown' && id === newest) throw unreadNewest(id);
  }
}

async function refuseNothingReads(db: Database, keys: TokenKeys | undefined, reads: (row: { socialAccountId: string; secrets: string }) => boolean): Promise<void> {
  const newestOf = (connected: boolean) =>
    db
      .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
      .from(socialAccountSecrets)
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
      .where(connected ? eq(socialAccounts.status, 'connected') : ne(socialAccounts.status, 'connected'))
      .orderBy(desc(socialAccountSecrets.renewedAt))
      .limit(SAMPLE);
  const connected = await newestOf(true);
  if (connected.length === 0) return;
  if (!keys) throw new Error('TOKEN_KEYS is not set, and social accounts are connected whose sign-ins need it. Set TOKEN_KEYS to the keys they were stored with. Nothing was changed.');
  if ([...connected, ...(await newestOf(false))].some(reads)) return;
  for (const row of connected) if ((await unreadableBecause(db, keys, row.socialAccountId, row.secrets)) === 'damaged') return;
  const missing = await unloadedKeyNames(db, keys);
  const wayOut =
    missing.length > 0
      ? ` Connected accounts have sign-ins under ${missing.length === 1 ? 'a key that is' : 'keys that are'} not in TOKEN_KEYS: ${missing.map((id) => `"${id}"`).join(', ')}. Put ${missing.length === 1 ? 'it' : 'them'} back. Only when a key is lost for good and no service holds it: run rekey with --ask-to-reconnect ${missing[0]}, which asks every account stored under it to reconnect.`
      : '';
  throw new Error(`TOKEN_KEYS cannot read the stored sign-ins: none of the newest ${connected.length} of connected accounts could be read. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker).${wayOut} Nothing was changed.`);
}
