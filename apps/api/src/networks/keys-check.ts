import { socialAccountSecrets, socialAccounts, type Database } from '@builtiz/db';
import { desc, eq, ne, sql } from 'drizzle-orm';
import { keyStanding, recordKey } from './key-records.js';
import { KeysCannotRead, type TokenKeys } from './secrets.js';
import { boundTo } from './social-accounts.js';

/** How many of the newest stored sign-ins a start reads. */
const SAMPLE = 5;

/**
 * Asked by the API and the worker before they take a call or a post: can the keys in `TOKEN_KEYS` read the sign-ins
 * already stored? A wrong or missing value would otherwise show only when a post comes due. It goes by the accounts
 * that are connected: with none, there is nothing to check. It throws a sentence when sign-ins are stored for them and
 * no key is set, or when a key now holds other bytes than the one first used under its id while sign-ins are stored
 * under it, or when nothing reads: none of their newest few, and none of the newest few of any other account. One
 * that reads is enough, the same rule posting goes by (`unreadableAs` in social-accounts.ts): the keys are then
 * right, and a row that still does not read is that row's own fault, handled when its post comes due. So is a row
 * under a key recorded as the one that stored it (key-records.ts): a damaged row never stops a start.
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
  // Each loaded key: checked against its record, or recorded now if a sign-in stored under it reads.
  for (const id of keys?.ids() ?? []) {
    const under = await db
      .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
      .from(socialAccountSecrets)
      .where(sql`starts_with(${socialAccountSecrets.secrets}, ${`${id}.`})`)
      .orderBy(desc(socialAccountSecrets.renewedAt))
      .limit(SAMPLE);
    if (under.length === 0) continue;
    const standing = await keyStanding(db, keys!, under[0]!.secrets);
    if (standing === 'changed') throw new Error(`TOKEN_KEYS holds another key as "${id}" than the one sign-ins were stored with. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). Nothing was changed.`);
    if (standing === 'unknown' && under.some(reads)) await recordKey(db, keys!, id);
  }
  const newest = (connected: boolean) =>
    db
      .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
      .from(socialAccountSecrets)
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
      .where(connected ? eq(socialAccounts.status, 'connected') : ne(socialAccounts.status, 'connected'))
      .orderBy(desc(socialAccountSecrets.renewedAt))
      .limit(SAMPLE);
  const connected = await newest(true);
  if (connected.length === 0) return;
  if (!keys) throw new Error('TOKEN_KEYS is not set, and social accounts are connected whose sign-ins need it. Set TOKEN_KEYS to the keys they were stored with. Nothing was changed.');
  if ([...connected, ...(await newest(false))].some(reads)) return;
  for (const row of connected) if ((await keyStanding(db, keys, row.secrets)) === 'recorded') return;
  throw new Error(`TOKEN_KEYS cannot read the stored sign-ins: none of the newest ${connected.length} of connected accounts could be read. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). Nothing was changed.`);
}
