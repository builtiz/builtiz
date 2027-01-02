import { createHash, randomBytes } from 'node:crypto';
import { ConnectRefused, type Connection, type Network, type ServerApp } from '@builtiz/connectors';
import { connectStarts, inTransaction, socialAccounts, type Database } from '@builtiz/db';
import { machinePath } from '@builtiz/contracts';
import type { Queue } from '@builtiz/queue';
import { and, eq, lt, sql } from 'drizzle-orm';
import { onThisMachine } from './networks.js';
import { readServerApp, serverAppFor } from './server-apps.js';
import { verifierBinding } from './connect-start-keys.js';
import { networkFailureLine } from './private-log.js';
import { reportError } from '../error-reports.js';
import { KEY_NOT_IN_USE_JOB, recordRun, SWEEP_SECONDS } from '../job-runs.js';
import { KeyNotInUse } from './secrets.js';
import { mayStore, offeredTo, planRefusesConnect, reconnectProblem, saveConnection, type ConnectResult, type Networks } from './social-accounts.js';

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
/** The PKCE verifier is kept encrypted, bound to its start's state hash. */
/** The S256 challenge of a PKCE verifier. */
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/**
 * The page of Builtiz to go back to: a path on this site only, such as `/calendar?post=…`. Anything else (another
 * site, `//host`, a backslash, a scheme) goes back to Social accounts, so the return can never lead off Builtiz.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 300) return DEFAULT_RETURN;
  // The characters RFC 3986 allows in a path and a query as they are; no space, backslash, `#`, `"` or bracket.
  if (!/^\/(?![/\\])[A-Za-z0-9\-._~/?=&%+,:;@!$'()*]*$/.test(value)) return DEFAULT_RETURN;
  // No empty part and no `.` or `..` part: `/.//evil.test` reads as a path here, and a browser may read it otherwise.
  if (value.includes('//') || value.includes('/.')) return DEFAULT_RETURN;
  // A machine address is never a page to come back to, however it is spelled (`machinePath`, shared with nextPlace).
  if (machinePath(new URL(value, 'http://builtiz.invalid').pathname)) return DEFAULT_RETURN;
  return value;
}

/**
 * A server address the browser may be sent to: `https://host` and nothing more (no path, no name or password, no
 * query). A connector reads it from the person's server (WebFinger), so it is checked before it is used. Tests and
 * local demos (`localServers`) may also use a stand-in on this machine, over http and with a path.
 */
export function usableServer(value: string, localServers: boolean): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.protocol === 'https:' && value === url.origin) return true;
  return localServers && onThisMachine(value);
}

export type StartResult =
  | { kind: 'started'; address: string }
  | { kind: 'turned_off' }
  | { kind: 'not_offered' }
  | { kind: 'not_found' }
  /**
   * A network signed in by address: the address could not be used (`address_shape`, `address_not_found`,
   * `network_unreachable`). With billing on: the plan refuses a new account there (`needs_plan`, `plan_accounts_used`).
   */
  | { kind: 'refused'; problem: ConnectRefused['problem'] };

/** A connect met a key this API may not store with: logged, reported, and said to the status check, within 2 seconds. */
export async function noteKeyNotInUse(db: Database, error: KeyNotInUse): Promise<void> {
  console.error(networkFailureLine({ kind: 'key_not_in_use' }));
  reportError(error, { where: 'api', route: 'token-keys' });
  const told = await Promise.race([
    recordRun(db, KEY_NOT_IN_USE_JOB, SWEEP_SECONDS).then(() => true),
    new Promise<boolean>((done) => setTimeout(() => done(false), 2_000).unref()),
  ]).catch(() => false);
  if (!told) console.error('[social-accounts] the status check was not told of this key refusal: its record could not be written in 2 seconds.');
}

export async function startConnect(
  db: Database,
  networks: Networks,
  accountId: string,
  network: Network,
  /** `address`: what the person typed, for a network signed in by address (`@name@server`). A reconnect needs none. */
  input: { socialAccountId?: string | null; returnPath?: unknown; address?: string | null },
  returnTo: string,
): Promise<StartResult> {
  const keys = networks.keys;
  if (!keys) return { kind: 'turned_off' };
  const connector = networks.connectors[network];
  // A network not offered yet (Discord before its live check), or offered only to listed accounts, still reconnects an
  // account already here.
  const offered = offeredTo(networks, accountId).includes(network);
  const mayStart = offered || (Boolean(input.socialAccountId) && (networks.reconnectable ?? []).includes(network));
  if (!connector.signInAddress || !mayStart) return { kind: 'not_offered' };
  // A disconnect during plan checks or server discovery must win over this older attempt.
  // Use the database clock for both events without holding a transaction across network calls.
  const { rows: [start] } = await db.execute<{ at: string }>(sql`select clock_timestamp()::text as at`);
  // A new connect the plan refuses is said before the person leaves for the network's page (X on Free); the return
  // asks again (`saveConnection`), so this is never the only check. Before the network's page Builtiz cannot know
  // who will sign in, so a start without `socialAccountId` is a new account: at the plan's limit it is refused, even
  // if the person meant to sign in again as an account already here. That account's own Reconnect button sends its
  // `socialAccountId`, which is never refused here, and its return is a reconnect (`planRefusesConnect`).
  if (!input.socialAccountId && networks.billing) {
    const refused = await inTransaction(db, ({ db: tx }) => planRefusesConnect(tx, networks, accountId, network));
    if (refused) return { kind: 'refused', problem: refused };
  }
  // Before the person is sent to the network's page: a sign-in made there could not be saved now.
  if (!(await mayStore(db, keys))) throw new KeyNotInUse(keys.ids()[0] ?? '');
  let serverUrl: string | null = null;
  let typed = typeof input.address === 'string' ? input.address : undefined;
  if (input.socialAccountId) {
    const [row] = await db
      .select({ id: socialAccounts.id, serverUrl: socialAccounts.serverUrl, handle: socialAccounts.handle, status: socialAccounts.status })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, input.socialAccountId), eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network)));
    if (!row) return { kind: 'not_found' };
    // Not offered yet (Discord before its live check): only an account still here reconnects; a disconnected one would
    // be a new connect.
    if (!offered && row.status === 'disconnected') return { kind: 'not_offered' };
    serverUrl = row.serverUrl;
    // A reconnect by address signs in as the account asked about: its own address (`name@server`) goes to the
    // server's page, which then asks for that person, not whoever is signed in there.
    if (!typed?.trim() && connector.rules.signIn === 'network-page-by-address') typed = row.handle.startsWith('@') ? row.handle : `@${row.handle}`;
  }
  // A network signed in by address: the person's server says whose sign-in page it is, and Builtiz's app there
  // (registered the first time someone from that server connects) is the one that asks.
  let app: ServerApp | undefined;
  if (connector.rules.signIn === 'network-page-by-address') {
    if (!connector.findServer || !connector.registerApp) return { kind: 'not_offered' };
    try {
      if (!serverUrl) {
        if (typeof input.address !== 'string' || input.address.trim() === '' || input.address.length > 300) return { kind: 'refused', problem: 'address_shape' };
        serverUrl = await connector.findServer(input.address, networks.base);
        if (!usableServer(serverUrl, networks.localServers === true)) {
          console.log(`[social-accounts] ${network} address refused: the server's address is not a plain https address`);
          return { kind: 'refused', problem: 'address_not_found' };
        }
      }
      app = await serverAppFor(db, networks, network, serverUrl, returnTo);
    } catch (error) {
      if (error instanceof ConnectRefused) {
        console.log(networkFailureLine({ kind: 'address_refused', network, problem: error.problem }));
        return { kind: 'refused', problem: error.problem };
      }
      console.error(networkFailureLine({ kind: 'server_unreachable', network }));
      return { kind: 'refused', problem: 'network_unreachable' };
    }
  } else {
    serverUrl = null;
  }
  const state = randomBytes(32).toString('base64url');
  const stateHash = hash(state);
  // PKCE for every network page: a network that takes no challenge ignores it.
  const verifier = randomBytes(32).toString('base64url');
  // Starts nobody came back from are removed as new ones are made, so the table stays small.
  await db.delete(connectStarts).where(lt(connectStarts.createdAt, sql`now() - make_interval(mins => ${CONNECT_START_MINUTES * 6})`));
  await db.insert(connectStarts).values({
    accountId,
    network,
    stateHash,
    createdAt: sql`${start!.at}::timestamptz`,
    socialAccountId: input.socialAccountId ?? null,
    returnPath: safeReturnPath(input.returnPath),
    serverUrl,
    codeVerifier: keys.encrypt(verifier, verifierBinding(stateHash)),
  });
  return { kind: 'started', address: connector.signInAddress({ state, returnTo, codeChallenge: challengeOf(verifier), app, address: typed }) };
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
  queue: Pick<Queue, 'schedulePublish' | 'scheduleCheck'>,
  networks: Networks,
  accountId: string,
  network: Network,
  query: ReturnQuery,
  returnTo: string,
): Promise<{ result: ConnectResult; returnPath: string; startId?: string; repairAccount?: string; newConnect?: true }> {
  // The start this return finishes, once found: it names a refusal for analytics, so a reload is not a second try.
  let startId: string | undefined;
  // Null is a verified new connection. Undefined means the start has not been verified.
  let repairAccount: string | null | undefined;
  const finished = (result: ConnectResult, returnPath = DEFAULT_RETURN) => ({
    result,
    returnPath,
    ...(startId ? { startId } : {}),
    ...(result.kind === 'refused' && repairAccount ? { repairAccount } : {}),
    ...(result.kind === 'refused' && repairAccount === null ? { newConnect: true as const } : {}),
  });
  const refused = (problem: ConnectRefused['problem'], returnPath = DEFAULT_RETURN) => finished({ kind: 'refused', problem }, returnPath);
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
      stateHash: connectStarts.stateHash,
      serverUrl: connectStarts.serverUrl,
      codeVerifier: connectStarts.codeVerifier,
      startedAt: connectStarts.createdAt,
      fresh: sql<boolean>`${connectStarts.createdAt} > now() - make_interval(mins => ${CONNECT_START_MINUTES})`,
    });
  if (!start) return refused('took_too_long');
  startId = start.stateHash;
  const back = start.returnPath;
  if (!start.fresh) return refused('took_too_long', back);
  // A fresh, single-use start was scoped to this owner and network when the account was selected.
  repairAccount = start.socialAccountId;
  if (query.error && CANCELED.has(query.error)) {
    console.log(networkFailureLine({ kind: 'sign_in_not_finished', network, problem: 'canceled' }));
    return refused('canceled', back);
  }
  // Offers can change while the person is away. Only an existing profile may still be repaired.
  const offered = offeredTo(networks, accountId).includes(network);
  const attempt = start.socialAccountId ? { id: start.socialAccountId, startedAt: start.startedAt, repairOnly: !offered } : undefined;
  if (!offered && (!attempt || !networks.reconnectable?.includes(network))) {
    return finished({ kind: 'unavailable', problem: 'not_offered' }, back);
  }
  if (query.error) {
    console.log(networkFailureLine({ kind: 'sign_in_not_finished', network, problem: 'posting_not_allowed' }));
    return refused('posting_not_allowed', back);
  }
  if (typeof query.code !== 'string' || query.code === '' || query.code.length > 2000) return refused('took_too_long', back);
  const connector = networks.connectors[network];
  if (!connector.finishConnect) return refused('network_unreachable', back);
  // Before the network is asked for the sign-in: one made there and then kept nowhere helps nobody. The person goes
  // back to the page they came from with the words for a connect that could not be finished; the status check is told.
  if (!(await mayStore(db, networks.keys))) {
    await noteKeyNotInUse(db, new KeyNotInUse(networks.keys.ids()[0] ?? ''));
    return refused('network_unreachable', back);
  }
  let codeVerifier = '';
  try {
    codeVerifier = start.codeVerifier ? networks.keys.decrypt(start.codeVerifier, verifierBinding(start.stateHash)) : '';
  } catch {
    return refused('took_too_long', back);
  }
  const app = start.serverUrl ? await readServerApp(db, networks, network, start.serverUrl) : undefined;
  if (start.serverUrl && !app) return refused('network_unreachable', back);
  let connection: Connection;
  try {
    // An account on this network already here (a reconnect, or Connect pressed again): the network's grant may be its own.
    // Their network ids and the one a reconnect was started for let a network that hands back several accounts pick one.
    const here = await db
      .select({ id: socialAccounts.id, networkAccountId: socialAccounts.networkAccountId, status: socialAccounts.status, disconnectedAt: socialAccounts.disconnectedAt })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network)));
    const target = start.socialAccountId ? here.find((one) => one.id === start.socialAccountId) : undefined;
    const problem = attempt && reconnectProblem(attempt, target);
    if (problem) return finished({ kind: 'unavailable', problem }, back);
    const reconnecting = target?.networkAccountId;
    connection = await connector.finishConnect(
      { code: query.code, returnTo, codeVerifier, app, alreadyHere: here.length > 0, accountsHere: here.filter((one) => one.status === 'connected').map((one) => one.networkAccountId), reconnecting },
      networks.base,
    );
  } catch (error) {
    if (error instanceof ConnectRefused) {
      console.log(networkFailureLine({ kind: 'return_refused', network, problem: error.problem }));
      return refused(error.problem, back);
    }
    throw error;
  }
  // The server is the one the connect started with, never the connector's own echo of it.
  if (start.serverUrl) connection = { ...connection, account: { ...connection.account, serverUrl: start.serverUrl } };
  try {
    let reconnecting;
    if (start.socialAccountId) {
      [reconnecting] = await db.select().from(socialAccounts).where(and(eq(socialAccounts.id, start.socialAccountId), eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, network)));
    }
    // Connect can return the same profile as a later Disconnect even when no profile was chosen at the start.
    const origin = attempt ?? { id: null, startedAt: start.startedAt };
    return finished(await saveConnection(db, queue, networks, accountId, network, connection, reconnecting, origin), back);
  } catch (error) {
    // Not saved: a sign-in made for this connect alone (a Discord webhook) is ended, so none is left that nobody can use.
    if (connector.rules.newSignInEachConnect) {
      await connector.signOut(connection.account, connection.secrets, networks.base).catch(() => undefined);
    }
    // The key's record went in the moment since the check above: the same answer as there. The network gave a
    // sign-in meanwhile, and Builtiz keeps none nobody can use: it is ended there, on every network.
    if (error instanceof KeyNotInUse) {
      if (!connector.rules.newSignInEachConnect) await connector.signOut(connection.account, connection.secrets, networks.base).catch(() => undefined);
      await noteKeyNotInUse(db, error);
      return refused('network_unreachable', back);
    }
    throw error;
  }
}
