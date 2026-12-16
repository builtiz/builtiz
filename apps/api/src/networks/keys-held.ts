import { inTransaction, jobRuns, type Database, type TxDatabase } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { refuseUnreadableKeys } from './keys-check.js';
import type { TokenKeys } from './secrets.js';

/**
 * What each service was last started with. A key's record (key-records.ts) says a service once started with that
 * key, not which keys a service has today, so the API and the worker each write the names of the keys in their
 * `TOKEN_KEYS`, newest first, twice at every start, as rows in `job_runs` (names only, which every stored sign-in
 * shows anyway):
 * - `token-keys-said:<service>:<id>,<id>` before the start check, so a start that is refused has said them too.
 *   Only the lost-key command reads it: it asks nobody while a service was last given that key.
 * - `token-keys-started:<service>:<id>,<id>` once the check has passed. `rekey` moves nothing until both services
 *   last started with its newest key as their own, and a script run by hand stores a sign-in only under a key that
 *   is the newest one a service last started with.
 * A row tells of the last start, not of the copy that is running: a host may keep an old copy alive while a new one
 * fails or takes over, so these rows guard commands a person runs, never a running service's own stores. A service
 * that passed its start stores by its key's record alone (`passedStartHere`, `mayStoreUnderNewest`): what another
 * copy said or did cannot stop it.
 */
export type KeyService = 'api' | 'worker';
export const KEY_SERVICES: readonly KeyService[] = ['api', 'worker'];
export const SERVICE_NAME: Record<KeyService, string> = { api: 'API', worker: 'worker' };
type Kind = 'said' | 'started';
const prefix = (kind: Kind, service: KeyService) => `token-keys-${kind}:${service}:`;

async function write(db: Database, kind: Kind, service: KeyService, keys: TokenKeys | undefined): Promise<void> {
  await inTransaction(db, async ({ db: tx }) => {
    // One writer at a time for a service's row: two copies starting together would otherwise both insert.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${prefix(kind, service)}))`);
    await tx.execute(sql`delete from job_runs where starts_with(name, ${prefix(kind, service)})`);
    await tx.insert(jobRuns).values({ name: prefix(kind, service) + (keys?.ids() ?? []).join(','), periodSeconds: 0 });
  });
}

async function read(db: Database | TxDatabase, kind: Kind): Promise<Partial<Record<KeyService, string[]>>> {
  const { rows } = await db.execute<{ name: string }>(sql`select name from job_runs where starts_with(name, ${`token-keys-${kind}:`})`);
  const found: Partial<Record<KeyService, string[]>> = {};
  for (const service of KEY_SERVICES) {
    const row = rows.find((one) => one.name.startsWith(prefix(kind, service)));
    if (row) found[service] = row.name.slice(prefix(kind, service).length).split(',').filter(Boolean);
  }
  return found;
}

/** The names each service was last given, newest first, whether or not that start passed. A service with no row has not said. */
export const keysSaid = (db: Database | TxDatabase) => read(db, 'said');
/** The names each service last passed its start with, newest first. A service with no row has not started with this rule. */
export const keysStarted = (db: Database | TxDatabase) => read(db, 'started');
/** For a test or a start: writes what a service was given. A write that fails stops the start. */
export const sayKeys = (db: Database, service: KeyService, keys: TokenKeys | undefined) => write(db, 'said', service, keys);
/** For a test or a start: writes what a service passed its start with. */
export const sayStarted = (db: Database, service: KeyService, keys: TokenKeys | undefined) => write(db, 'started', service, keys);

/** The keys this process passed a service's start with: it stores by its key's record alone. */
const passed = new WeakSet<TokenKeys>();
export const passedStartHere = (keys: TokenKeys): boolean => passed.has(keys);

/**
 * A service's start: it says its keys, makes the check that may refuse the start (`refuseUnreadableKeys`), and only
 * then says what it started with.
 */
export async function checkKeysAtStart(db: Database, service: KeyService, keys: TokenKeys | undefined): Promise<void> {
  await sayKeys(db, service, keys);
  await refuseUnreadableKeys(db, keys);
  await sayStarted(db, service, keys);
  if (keys) passed.add(keys);
}
