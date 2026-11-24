import { createHash, randomBytes } from 'node:crypto';
import { ConnectRefused, type Connection, type Network } from '@builtiz/connectors';
import { connectStarts, socialAccounts, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, lt, sql } from 'drizzle-orm';
import { saveConnection, type ConnectResult, type Networks } from './social-accounts.js';

/**
 * The sign-in round trip, for a network that signs people in on its own page
 * (`signIn: 'network-page'`, LinkedIn today, X next). Starting writes a row
 * that ties a random `state` to the account; the network sends the person back
 * with that state and a code; the return finishes the connect only for the
 * account that started it, once, within 10 minutes. The state is stored only
 * as a hash, and the code is used once and never stored.
 */

/** How long a person has on the network's page before the return is refused. */
export const CONNECT_START_MINUTES = 10;
const DEFAULT_RETURN = '/social-accounts';

const hash = (state: string) => createHash('sha256').update(state).digest('hex');

/**
 * The page of Builtiz to go back to: a path on this site only, such as `/calendar?post=…`. Anything else (another
 * site, `//host`, a backslash, a scheme) goes back to Social accounts, so the return can never lead off Builtiz.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) return DEFAULT_RETURN;
  if (!/^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]*$/.test(value)) return DEFAULT_RETURN;
  return value;
}

export type StartResult = { kind: 'started'; address: string } | { kind: 'turned_off' } | { kind: 'not_offered' } | { kind: 'not_found' };

export async function startConnect(
  db: Database,
  networks: Networks,
  accountId: string,
  network: Network,
  input: { socialAccountId?: string | null; returnPath?: unknown },
  returnTo: string,
): Promise<StartResult> {
  if (!networks.keys) return { kind: 'turned_off' };
  const connector = networks.connectors[network];
  if (!connector.signInAddress || !networks.offered.includes(network)) return { kind: 'not_offered' };
  if (input.socialAccountId) {
    const [row] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, input.socialAccountId), eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network)));
    if (!row) return { kind: 'not_found' };
  }
  const state = randomBytes(32).toString('base64url');
  // Starts nobody came back from are removed as new ones are made, so the table stays small.
  await db.delete(connectStarts).where(lt(connectStarts.createdAt, sql`now() - make_interval(mins => ${CONNECT_START_MINUTES * 6})`));
  await db.insert(connectStarts).values({
    accountId,
    network,
    stateHash: hash(state),
    socialAccountId: input.socialAccountId ?? null,
    returnPath: safeReturnPath(input.returnPath),
  });
  return { kind: 'started', address: connector.signInAddress({ state, returnTo }) };
}

/** What the network sent back. LinkedIn: `code` and `state`, or `error` and `state` when the person did not allow it. */
export interface ReturnQuery {
  state?: string | undefined;
  code?: string | undefined;
  error?: string | undefined;
}

/** The person pressed Cancel (LinkedIn's own names for it). */
const CANCELED = new Set(['user_cancelled_login', 'user_cancelled_authorize', 'access_denied']);

export async function finishConnect(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  networks: Networks,
  accountId: string,
  network: Network,
  query: ReturnQuery,
  returnTo: string,
): Promise<{ result: ConnectResult; returnPath: string }> {
  const refused = (problem: ConnectRefused['problem'], returnPath = DEFAULT_RETURN) => ({ result: { kind: 'refused' as const, problem }, returnPath });
  if (!networks.keys) return { result: { kind: 'turned_off' }, returnPath: DEFAULT_RETURN };
  if (typeof query.state !== 'string' || query.state.length < 20 || query.state.length > 200) return refused('took_too_long');
  // Used once: the row is taken away as it is read, so a second return with the same state finds nothing. A state
  // another account started answers the same as an unknown one.
  const [start] = await db
    .delete(connectStarts)
    .where(and(eq(connectStarts.stateHash, hash(query.state)), eq(connectStarts.accountId, accountId), eq(connectStarts.network, network)))
    .returning({
      socialAccountId: connectStarts.socialAccountId,
      returnPath: connectStarts.returnPath,
      fresh: sql<boolean>`${connectStarts.createdAt} > now() - make_interval(mins => ${CONNECT_START_MINUTES})`,
    });
  if (!start) return refused('took_too_long');
  const back = start.returnPath;
  if (!start.fresh) return refused('took_too_long', back);
  if (query.error) {
    console.log(`[social-accounts] ${network} sign-in not finished: ${query.error.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60)}`);
    return refused(CANCELED.has(query.error) ? 'canceled' : 'posting_not_allowed', back);
  }
  if (typeof query.code !== 'string' || query.code === '' || query.code.length > 2000) return refused('took_too_long', back);
  const connector = networks.connectors[network];
  if (!connector.finishConnect) return refused('network_unreachable', back);
  let connection: Connection;
  try {
    connection = await connector.finishConnect({ code: query.code, returnTo }, networks.base);
  } catch (error) {
    if (error instanceof ConnectRefused) {
      console.log(`[social-accounts] ${network} connect refused: ${error.problem} (${error.message})`);
      return refused(error.problem, back);
    }
    throw error;
  }
  let reconnecting;
  if (start.socialAccountId) {
    [reconnecting] = await db.select().from(socialAccounts).where(and(eq(socialAccounts.id, start.socialAccountId), eq(socialAccounts.accountId, accountId)));
  }
  return { result: await saveConnection(db, queue, networks, accountId, network, connection, reconnecting), returnPath: back };
}
