import { inTransaction, jobRuns, type Database, type TxDatabase } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { refuseUnreadableKeys } from './keys-check.js';
import type { TokenKeys } from './secrets.js';

/**
 * Which keys each service holds now. A key's record (key-records.ts) says a service once started with that key, not
 * who holds it today, so the API and the worker each say the names of the keys in their `TOKEN_KEYS`, newest first,
 * at every start: one row in `job_runs` named `token-keys-held:<service>:<id>,<id>`. Names only, which every stored
 * sign-in shows anyway. It is written before the start check, so a start that is refused has said its keys too: the
 * record then tells what the service was last given, which is what the lost-key command needs to know. A process's
 * keys never change while it runs, so there is no timer and no age: the latest row of each service is read as it is.
 * Three things go by it: `rekey` moves nothing until both services' newest key is its own; a sign-in is stored only
 * under a key some service has as its newest (`mayStoreUnderNewest`); and `rekey --ask-to-reconnect` asks nobody
 * while a service lists the key as held.
 */
export type KeyService = 'api' | 'worker';
export const KEY_SERVICES: readonly KeyService[] = ['api', 'worker'];
export const SERVICE_NAME: Record<KeyService, string> = { api: 'API', worker: 'worker' };
const prefix = (service: KeyService) => `token-keys-held:${service}:`;

/** Says the keys this service holds, in place of what it said at its last start. A write that fails stops the start. */
export async function sayKeysHeld(db: Database, service: KeyService, keys: TokenKeys | undefined): Promise<void> {
  await inTransaction(db, async ({ db: tx }) => {
    await tx.execute(sql`delete from job_runs where starts_with(name, ${prefix(service)})`);
    await tx.insert(jobRuns).values({ name: prefix(service) + (keys?.ids() ?? []).join(','), periodSeconds: 0 });
  });
}

/** The names each service listed at its latest start, newest first. A service with no row has not said. */
export async function keysHeld(db: Database | TxDatabase): Promise<Partial<Record<KeyService, string[]>>> {
  const { rows } = await db.execute<{ name: string }>(sql`select name from job_runs where starts_with(name, 'token-keys-held:')`);
  const held: Partial<Record<KeyService, string[]>> = {};
  for (const service of KEY_SERVICES) {
    const row = rows.find((one) => one.name.startsWith(prefix(service)));
    if (row) held[service] = row.name.slice(prefix(service).length).split(',').filter(Boolean);
  }
  return held;
}

/** A service's start: it says its keys, then makes the check that may refuse the start (`refuseUnreadableKeys`). */
export async function checkKeysAtStart(db: Database, service: KeyService, keys: TokenKeys | undefined): Promise<void> {
  await sayKeysHeld(db, service, keys);
  await refuseUnreadableKeys(db, keys);
}
