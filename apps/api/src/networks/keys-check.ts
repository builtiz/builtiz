import { socialAccountSecrets, socialAccounts, type Database } from '@builtiz/db';
import { desc, eq, ne, sql } from 'drizzle-orm';
import { settleKey } from './key-records.js';
import { KeysCannotRead, type TokenKeys } from './secrets.js';
import { boundTo, unreadableBecause } from './social-accounts.js';

/** How many of the newest stored sign-ins a start reads. */
const SAMPLE = 5;

/**
 * Asked by the API, the worker and `rekey` before they do anything: are the keys in `TOKEN_KEYS` the ones this
 * database's sign-ins go with? A wrong or missing value would otherwise show only when a post comes due. It throws
 * a sentence, and nothing is changed, when:
 * - a key holds other bytes than the one on record under its name (key-records.ts), whether or not anything is
 *   stored under it: a name stands for one key, so no service ever stores under a name with a key of its own;
 * - the newest key, the one that stores, reads none of the sign-ins already stored under its name;
 * - social accounts are connected and no key is set, or nothing reads: none of their newest few, none of the newest
 *   few of any other account, and none of them is a row damaged by itself (`unreadableBecause`, the rule posting
 *   goes by, so a start and a post never disagree).
 * A key with nothing stored under its name, or that reads a sign-in stored under it, is put on record here.
 */
export async function refuseUnreadableKeys(db: Database, keys: TokenKeys | undefined): Promise<void> {
  const reads = (row: { socialAccountId: string; secrets: string }) => {
    try {
      keys!.decrypt(row.secrets, boundTo(row.socialAccountId));
      return true;
    } catch (error) {
      if (!(error instanceof KeysCannotRead)) throw error;
      return false;
    }
  };
  const [newest] = keys?.ids() ?? [];
  for (const id of keys?.ids() ?? []) {
    const standing = await settleKey(db, keys!, id, async (tx) => {
      const under = await tx
        .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
        .from(socialAccountSecrets)
        .where(sql`starts_with(${socialAccountSecrets.secrets}, ${`${id}.`})`)
        .orderBy(desc(socialAccountSecrets.renewedAt))
        .limit(SAMPLE);
      return under.length === 0 ? 'none' : under.some(reads) ? 'reads' : 'unread';
    });
    if (standing === 'changed') throw new Error(`TOKEN_KEYS holds another key as "${id}" than the one this database knows by that name. Set the same TOKEN_KEYS on the API and the worker; a new key needs a name of its own. Nothing was changed.`);
    if (standing === 'unknown' && id === newest) throw new Error(`TOKEN_KEYS cannot read the stored sign-ins: the key "${id}" reads none of those stored under its name. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). Nothing was changed.`);
  }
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
  throw new Error(`TOKEN_KEYS cannot read the stored sign-ins: none of the newest ${connected.length} of connected accounts could be read. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). Nothing was changed.`);
}
