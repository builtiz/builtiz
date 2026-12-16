import { socialAccountSecrets, socialAccounts, type Database } from '@builtiz/db';
import { desc, eq } from 'drizzle-orm';
import { KeysCannotRead, type TokenKeys } from './secrets.js';
import { boundTo } from './social-accounts.js';

/** How many of the newest stored sign-ins a start reads. */
const SAMPLE = 5;

/**
 * Asked by the API and the worker before they take a call or a post: can the keys in `TOKEN_KEYS` read the sign-ins
 * already stored? A wrong or missing value would otherwise show only when a post comes due. Reads the newest few
 * stored sign-ins and throws a sentence when none of them can be read, or when sign-ins are stored and no key is set.
 * One that reads is enough: a single row that was changed, or stored under a key since lost, never stops a start
 * (that row's account is then asked to reconnect, `unreadableAs`). With nothing stored there is nothing to check.
 */
export async function refuseUnreadableKeys(db: Database, keys: TokenKeys | undefined): Promise<void> {
  // Of connected accounts only: a sign-in left on an account that already needs reconnecting proves nothing.
  const newest = await db
    .select({ socialAccountId: socialAccountSecrets.socialAccountId, secrets: socialAccountSecrets.secrets })
    .from(socialAccountSecrets)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialAccountSecrets.socialAccountId))
    .where(eq(socialAccounts.status, 'connected'))
    .orderBy(desc(socialAccountSecrets.renewedAt))
    .limit(SAMPLE);
  if (newest.length === 0) return;
  if (!keys) throw new Error('TOKEN_KEYS is not set, and social accounts are connected whose sign-ins need it. Set TOKEN_KEYS to the keys they were stored with. Nothing was changed.');
  for (const row of newest) {
    try {
      keys.decrypt(row.secrets, boundTo(row.socialAccountId));
      return;
    } catch (error) {
      if (!(error instanceof KeysCannotRead)) throw error;
    }
  }
  throw new Error(`TOKEN_KEYS cannot read the stored sign-ins: none of the newest ${newest.length} could be read. Set TOKEN_KEYS to the keys they were stored with (the same value on the API and the worker). Nothing was changed.`);
}
