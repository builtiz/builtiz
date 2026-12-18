import type { PictureRead } from '@builtiz/contracts';
import { socialAccounts, type Database } from '@builtiz/db';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { callLimitsOf } from '../call-limit.js';
import { contextFor } from './server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './social-accounts.js';

const REFRESH_NETWORKS = new Set(['bluesky', 'instagram', 'linkedin', 'mastodon', 'threads', 'tiktok']);
/** Automatic repair and manual refresh each have one read per connected account per hour. */
const WINDOW_SECONDS = 60 * 60;

/** A refresh may replace a saved URL only with an address the browser can display. */
function canShowPicture(address: string): boolean {
  const typed = address.trim();
  if (typed.length > 2048 || !/^https:\/\//i.test(typed)) return false;
  const url = URL.parse(typed);
  if (!url || url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.port) return false;
  // URL parsing normalizes alternate IPv4 spellings and keeps IPv6 literals in brackets.
  return !url.hostname.startsWith('[') && !/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
}

async function readPicture(
  db: Database,
  networks: Networks,
  accountId: string,
  selected: SQL,
  requested: boolean,
): Promise<PictureRead> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.status, 'connected'), selected))
    .limit(1);
  if (!row) return { socialAccount: null };
  const connector = networks.connectors[row.network];
  if (!connector.readPicture || (requested && !REFRESH_NETWORKS.has(row.network))) return { socialAccount: null };
  const key = requested ? `picture-refresh:${row.id}` : `picture:${row.id}`;
  const counted = await callLimitsOf(db).take(key, 1, WINDOW_SECONDS);
  if (!counted.allowed) {
    return requested ? { socialAccount: null, retryAfterSeconds: counted.retryAfterSeconds } : { socialAccount: null };
  }

  // Reconnect can save the same URL. Its new profile read time still invalidates an earlier picture request.
  const current = and(
    eq(socialAccounts.accountId, accountId),
    eq(socialAccounts.status, 'connected'),
    eq(socialAccounts.profileReadAt, row.profileReadAt),
    row.avatarUrl === null ? isNull(socialAccounts.avatarUrl) : eq(socialAccounts.avatarUrl, row.avatarUrl),
  );
  const selectedRow = and(eq(socialAccounts.id, row.id), current);
  const rowVersion = sql<string>`xmin::text`;
  let version: string;
  let picture: string | null;
  try {
    const secrets = await freshSecrets(db, networks, row, undefined, current);
    if (!secrets) return { socialAccount: null };
    const context = await contextFor(db, networks, row);
    // Renewal may update the row. Snapshot it afterwards so even a same-URL save during the
    // provider read invalidates this result, without holding a lock or advancing profileReadAt.
    const [snapshot] = await db.select({ version: rowVersion }).from(socialAccounts).where(selectedRow);
    if (!snapshot) return { socialAccount: null };
    version = snapshot.version;
    picture = await connector.readPicture({ ...context, account: asNetworkAccount(row), secrets });
  } catch {
    // Providers may echo credentials or private details in a refusal. Keep the last picture on failure.
    console.error(`[pictures] a ${row.network} picture could not be read again`);
    return { socialAccount: null };
  }
  if (picture !== null && !canShowPicture(picture)) return { socialAccount: null };
  const [saved] = await db
    .update(socialAccounts)
    .set({ avatarUrl: picture })
    .where(and(selectedRow, eq(rowVersion, version)))
    .returning({ id: socialAccounts.id, avatarUrl: socialAccounts.avatarUrl });
  return { socialAccount: saved ?? null };
}

/** Repairs only the person's own connected account still showing the address that failed to load. */
export function readPictureAgain(db: Database, networks: Networks, accountId: string, failed: string): Promise<PictureRead> {
  return readPicture(db, networks, accountId, eq(socialAccounts.avatarUrl, failed), false);
}

/** Refreshes a selected connected account, even if it has no saved picture or its current picture still loads. */
export function refreshPicture(db: Database, networks: Networks, accountId: string, id: string): Promise<PictureRead> {
  return readPicture(db, networks, accountId, eq(socialAccounts.id, id), true);
}
