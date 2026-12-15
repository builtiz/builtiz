import { PassExpired, SignInEnded, type AccountChoices } from '@builtiz/connectors';
import { socialAccounts, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { contextFor } from './server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './social-accounts.js';

/**
 * What one of the account's social accounts may choose for a post now, read from its network each time TikTok's tab
 * opens. The Schedule dialog does not read it again: the connector checks the choices against TikTok's creator_info
 * once more at posting (`tiktokChoiceProblem`), and holds the post if the account no longer allows them. The sign-in is renewed only through `freshSecrets`, under the account's
 * lock, as the publisher does: TikTok replaces its refresh token at each renewal. `not_found`: not this account's, or
 * a network with no choices of its own; `ended`: the network ended the sign-in; `unreachable`: anything else.
 */
export async function readAccountChoices(db: Database, networks: Networks, accountId: string, socialAccountId: string): Promise<AccountChoices | 'not_found' | 'ended' | 'unreachable'> {
  const [row] = await db.select().from(socialAccounts).where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.id, socialAccountId)));
  const connector = row ? networks.connectors[row.network] : undefined;
  if (!row || !connector?.accountChoices) return 'not_found';
  try {
    const base = await contextFor(db, networks, row);
    const read = (secrets: NonNullable<Awaited<ReturnType<typeof freshSecrets>>>) => connector.accountChoices!({ ...base, account: asNetworkAccount(row), secrets });
    const secrets = await freshSecrets(db, networks, row);
    if (!secrets) return 'ended';
    try {
      return await read(secrets);
    } catch (error) {
      if (!(error instanceof PassExpired)) throw error;
      // Refused as ended before its time: renewed once, under the lock, and read again.
      const renewed = await freshSecrets(db, networks, row, secrets);
      if (!renewed) return 'ended';
      return await read(renewed);
    }
  } catch (error) {
    if (error instanceof SignInEnded || error instanceof PassExpired) return 'ended';
    return 'unreachable';
  }
}
