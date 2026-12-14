import type { AppContext, Network, ServerApp } from '@builtiz/connectors';
import { inTransaction, serverApps, type Database, type SocialAccountRow } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';
import type { TokenKeys } from './secrets.js';
import type { Networks } from './social-accounts.js';

/**
 * Builtiz's own app on each server of a network where every server registers apps itself (Mastodon,
 * `signIn: 'network-page-by-address'`). Registered the first time someone from a server connects, then kept in
 * `server_apps` and handed to the connector with every call for an account there. The secret is encrypted with
 * `TOKEN_KEYS`, bound to the network and the server's address, so a value copied onto another row does not decrypt.
 */

const boundTo = (network: Network, serverUrl: string) => `server_apps:${network}:${serverUrl}:client_secret`;

/** Builtiz's app on a server, or undefined when it has none there yet (or `TOKEN_KEYS` is not set). */
export async function readServerApp(db: Database, networks: Networks, network: Network, serverUrl: string): Promise<ServerApp | undefined> {
  const keys = networks.keys;
  if (!keys) return undefined;
  const [row] = await db
    .select()
    .from(serverApps)
    .where(and(eq(serverApps.network, network), eq(serverApps.serverUrl, serverUrl)));
  if (!row) return undefined;
  return { serverUrl: row.serverUrl, clientId: row.clientId, clientSecret: keys.decrypt(row.clientSecret, boundTo(network, row.serverUrl)) };
}

/**
 * Builtiz's app on a server, registered there first when it has none, or when it was registered with another return
 * address (Builtiz's own address changed: the server would send people back only to the old one). The server is
 * called outside any transaction, so no database connection waits on it. Two people from one server connecting at
 * once may both register; the first app saved is the one kept and used by both, and the spare one on the server is
 * never used.
 */
export async function serverAppFor(db: Database, networks: Networks, network: Network, serverUrl: string, returnTo: string): Promise<ServerApp> {
  const keys = networks.keys;
  const connector = networks.connectors[network];
  if (!keys || !connector.registerApp) throw new Error(`${network} registers no app per server`);
  const mine = and(eq(serverApps.network, network), eq(serverApps.serverUrl, serverUrl));
  const [known] = await db.select().from(serverApps).where(mine);
  const scopes = connector.appScopes ?? null;
  if (known && known.returnTo === returnTo && known.scopes === scopes) return { serverUrl, clientId: known.clientId, clientSecret: keys.decrypt(known.clientSecret, boundTo(network, serverUrl)) };
  const app = await connector.registerApp(serverUrl, returnTo, networks.base);
  const clientSecret = keys.encrypt(app.clientSecret, boundTo(network, serverUrl));
  await db
    .insert(serverApps)
    .values({ network, serverUrl, clientId: app.clientId, clientSecret, returnTo, scopes })
    // An app another connect saved first with this return address and these scopes is kept; one with an older address
    // or other scopes (registered before images asked for `write:media`) is replaced.
    .onConflictDoUpdate({
      target: [serverApps.network, serverApps.serverUrl],
      set: { clientId: app.clientId, clientSecret, returnTo, scopes },
      setWhere: sql`${serverApps.returnTo} <> ${returnTo} or ${serverApps.scopes} is distinct from ${scopes}`,
    });
  const [kept] = await db.select().from(serverApps).where(mine);
  if (!kept) throw new Error(`Builtiz's app on ${serverUrl} could not be saved`);
  return { serverUrl, clientId: kept.clientId, clientSecret: keys.decrypt(kept.clientSecret, boundTo(network, serverUrl)) };
}

/**
 * Stores Builtiz's app secret on every server again under the newest key in TOKEN_KEYS (`pnpm --filter @builtiz/api
 * run rekey`, with the sign-ins). One row at a time, each under its lock. A row that cannot be read is counted and
 * left as it is. Never prints a value.
 */
export async function reencryptServerApps(db: Database, keys: TokenKeys): Promise<{ stored: number; unreadable: number }> {
  const rows = await db.select({ id: serverApps.id }).from(serverApps);
  let stored = 0;
  let unreadable = 0;
  for (const { id } of rows) {
    await inTransaction(db, async ({ db: tx }) => {
      const [row] = await tx.select().from(serverApps).where(eq(serverApps.id, id)).for('update');
      if (!row) return;
      let secret: string;
      try {
        secret = keys.decrypt(row.clientSecret, boundTo(row.network, row.serverUrl));
      } catch {
        unreadable += 1;
        return;
      }
      await tx.update(serverApps).set({ clientSecret: keys.encrypt(secret, boundTo(row.network, row.serverUrl)) }).where(eq(serverApps.id, id));
      stored += 1;
    });
  }
  return { stored, unreadable };
}

/**
 * What a connector is handed for one social account besides the network's reach: Builtiz's app on the account's
 * server, for a network that has one per server. Every other network gets the plain context.
 */
export async function contextFor(db: Database, networks: Networks, row: Pick<SocialAccountRow, 'network' | 'serverUrl'>): Promise<AppContext> {
  if (networks.connectors[row.network].rules.signIn !== 'network-page-by-address') return networks.base;
  return { ...networks.base, app: await readServerApp(db, networks, row.network, row.serverUrl) };
}
