import { socialAccounts, type Database } from '@builtiz/db';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { callLimitsOf } from '../call-limit.js';
import { contextFor } from './server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './social-accounts.js';

const REFRESH_NETWORKS = new Set(['bluesky', 'instagram', 'linkedin', 'mastodon', 'threads', 'tiktok']);
/** A failed picture and a requested refresh share one read per connected account an hour. */
const WINDOW_SECONDS = 60 * 60;

type Picture = { id: string; avatarUrl: string | null };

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
): Promise<Picture | null> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.status, 'connected'), selected))
    .limit(1);
  if (!row) return null;
  const connector = networks.connectors[row.network];
  if (!connector.readPicture || (requested && !REFRESH_NETWORKS.has(row.network))) return null;
  const counted = await callLimitsOf(db).take(`picture:${row.id}`, 1, WINDOW_SECONDS);
  if (!counted.allowed) return null;

  // Reconnect can save the same URL. Its new profile read time still invalidates an earlier picture request.
  const current = and(
    eq(socialAccounts.accountId, accountId),
    eq(socialAccounts.status, 'connected'),
    eq(socialAccounts.profileReadAt, row.profileReadAt),
    row.avatarUrl === null ? isNull(socialAccounts.avatarUrl) : eq(socialAccounts.avatarUrl, row.avatarUrl),
  );
  let picture: string | null;
  try {
    const secrets = await freshSecrets(db, networks, row, undefined, current);
    if (!secrets) return null;
    picture = await connector.readPicture({ ...(await contextFor(db, networks, row)), account: asNetworkAccount(row), secrets });
  } catch {
    // Providers may echo credentials or private details in a refusal. Keep the last picture on failure.
    console.error(`[pictures] a ${row.network} picture could not be read again`);
    return null;
  }
  if (picture !== null && !canShowPicture(picture)) return null;
  const [saved] = await db
    .update(socialAccounts)
    .set({ avatarUrl: picture })
    .where(and(eq(socialAccounts.id, row.id), current))
    .returning({ id: socialAccounts.id, avatarUrl: socialAccounts.avatarUrl });
  return saved ?? null;
}

/** Repairs only the person's own connected account still showing the address that failed to load. */
export function readPictureAgain(db: Database, networks: Networks, accountId: string, failed: string): Promise<Picture | null> {
  return readPicture(db, networks, accountId, eq(socialAccounts.avatarUrl, failed), false);
}

/** Refreshes a selected connected account, even if it has no saved picture or its current picture still loads. */
export function refreshPicture(db: Database, networks: Networks, accountId: string, id: string): Promise<Picture | null> {
  return readPicture(db, networks, accountId, eq(socialAccounts.id, id), true);
}
