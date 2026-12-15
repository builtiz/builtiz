import { socialAccounts, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { callLimitsOf } from '../call-limit.js';
import { contextFor } from './server-apps.js';
import { asNetworkAccount, freshSecrets, type Networks } from './social-accounts.js';

/** One read of an account's picture an hour, however often its picture fails to load. */
const READS = 1;
const WINDOW_SECONDS = 60 * 60;

/**
 * Reads a social account's picture again from its network, when the address saved for it stopped loading in the
 * person's browser: Meta's and TikTok's are signed and end within days, LinkedIn's within weeks, and Bluesky's and
 * Mastodon's change when the person changes their picture. `failed` is the address that failed: only the person's own
 * connected account whose saved picture is still that address is read, so a second send, or one from a tab opened
 * before a reconnect, reads nothing. At most once an hour per account.
 *
 * Only the picture is written, and only while the account is still connected with that address (a Disconnect or a
 * reconnect meanwhile wins). A read that fails changes nothing: the account is not marked, and no post is held; the
 * publishing engine finds a sign-in that ended on its own. Answers the account and its picture now, or null when
 * nothing was read.
 */
export async function readPictureAgain(db: Database, networks: Networks, accountId: string, failed: string): Promise<{ id: string; avatarUrl: string | null } | null> {
  const [row] = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.status, 'connected'), eq(socialAccounts.avatarUrl, failed)))
    .limit(1);
  if (!row) return null;
  const connector = networks.connectors[row.network];
  if (!connector.readPicture) return null;
  const counted = await callLimitsOf(db).take(`picture:${row.id}`, READS, WINDOW_SECONDS);
  if (!counted.allowed) return null;
  let picture: string | null;
  try {
    const secrets = await freshSecrets(db, networks, row);
    if (!secrets) return null;
    picture = await connector.readPicture({ ...(await contextFor(db, networks, row)), account: asNetworkAccount(row), secrets });
  } catch (error) {
    // The network's own words, on one line: a person's own server (Mastodon) could send any character.
    const said = error instanceof Error ? error.message.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 300) : 'unknown';
    console.error(`[pictures] a ${row.network} picture could not be read again: ${said}`);
    return null;
  }
  const [saved] = await db
    .update(socialAccounts)
    .set({ avatarUrl: picture })
    .where(and(eq(socialAccounts.id, row.id), eq(socialAccounts.status, 'connected'), eq(socialAccounts.avatarUrl, failed)))
    .returning({ id: socialAccounts.id, avatarUrl: socialAccounts.avatarUrl });
  return saved ?? null;
}
