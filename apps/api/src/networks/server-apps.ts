import type { AppContext, Network, ServerApp } from '@builtiz/connectors';
import { inTransaction, serverApps, type Database, type SocialAccountRow } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';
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
 * Builtiz's app on a server, registered there first when it has none. Once per server: two people from one server
 * connecting at once take turns on a lock held for that server, and the second finds the first one's app.
 */
export async function serverAppFor(db: Database, networks: Networks, network: Network, serverUrl: string, returnTo: string): Promise<ServerApp> {
  const keys = networks.keys;
  const connector = networks.connectors[network];
  if (!keys || !connector.registerApp) throw new Error(`${network} registers no app per server`);
  const known = await readServerApp(db, networks, network, serverUrl);
  if (known) return known;
  return inTransaction(db, async ({ db: tx }) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`server_apps:${network}:${serverUrl}`}))`);
    const [row] = await tx
      .select()
      .from(serverApps)
      .where(and(eq(serverApps.network, network), eq(serverApps.serverUrl, serverUrl)));
    if (row) return { serverUrl, clientId: row.clientId, clientSecret: keys.decrypt(row.clientSecret, boundTo(network, serverUrl)) };
    const app = await connector.registerApp!(serverUrl, returnTo, networks.base);
    await tx.insert(serverApps).values({ network, serverUrl, clientId: app.clientId, clientSecret: keys.encrypt(app.clientSecret, boundTo(network, serverUrl)) });
    return { serverUrl, ...app };
  });
}

/**
 * What a connector is handed for one social account besides the network's reach: Builtiz's app on the account's
 * server, for a network that has one per server. Every other network gets the plain context.
 */
export async function contextFor(db: Database, networks: Networks, row: Pick<SocialAccountRow, 'network' | 'serverUrl'>): Promise<AppContext> {
  if (networks.connectors[row.network].rules.signIn !== 'network-page-by-address') return networks.base;
  return { ...networks.base, app: await readServerApp(db, networks, row.network, row.serverUrl) };
}
