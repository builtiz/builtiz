import type { ProfileCheck, SocialNetwork } from '@builtiz/contracts';
import { socialAccounts, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { callLimitsOf } from '../call-limit.js';
import { contextFor } from './server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './social-accounts.js';

const CHECKABLE = new Set<SocialNetwork>(['instagram', 'threads', 'tiktok', 'mastodon', 'telegram']);

/**
 * Before opening a profile by its public handle, confirm that the network still assigns
 * that handle to the connected account. No link, handle or token comes from the browser.
 */
export async function checkProfile(db: Database, networks: Networks, accountId: string, id: string): Promise<ProfileCheck['profile']> {
  const owned = and(eq(socialAccounts.id, id), eq(socialAccounts.accountId, accountId), eq(socialAccounts.status, 'connected'));
  const [row] = await db.select().from(socialAccounts).where(owned);
  if (!row || !CHECKABLE.has(row.network) || !row.handle || /\s/.test(row.handle) ||
      !row.networkAccountId || /\s/.test(row.networkAccountId) || row.networkAccountId.startsWith('forgotten:')) return null;
  const connector = networks.connectors[row.network];
  if (!connector.confirmProfile) return null;
  // An automatic picture repair must never spend an explicit profile check.
  const counted = await callLimitsOf(db).take(`profile:${row.id}`, 3, 60);
  if (!counted.allowed) return null;

  // Reconnect may save the same identity. Its new profile read time still invalidates this check.
  const current = and(
    owned,
    eq(socialAccounts.network, row.network),
    eq(socialAccounts.networkAccountId, row.networkAccountId),
    eq(socialAccounts.handle, row.handle),
    eq(socialAccounts.serverUrl, row.serverUrl),
    eq(socialAccounts.profileReadAt, row.profileReadAt),
  );
  try {
    const secrets = await freshSecrets(db, networks, row, undefined, current);
    if (!secrets) return null;
    const context = await contextFor(db, networks, row);
    const confirmed = await connector.confirmProfile({ ...context, account: asNetworkAccount(row), secrets });
    if (confirmed !== true) return null;
  } catch {
    // A refusal may contain a private address or credentials.
    return null;
  }
  const [profile] = await db.select({
    id: socialAccounts.id,
    network: socialAccounts.network,
    networkAccountId: socialAccounts.networkAccountId,
    handle: socialAccounts.handle,
  }).from(socialAccounts).where(current);
  return profile ?? null;
}
