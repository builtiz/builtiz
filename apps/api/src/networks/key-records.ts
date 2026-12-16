import { inTransaction, jobRuns, type Database, type TxDatabase } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import type { TokenKeys } from './secrets.js';

/**
 * Which key each name (id) in `TOKEN_KEYS` stands for in this database, kept as one row in `job_runs` named
 * `token-key:<id>:<mark>`. The mark is one only that key can make (`TokenKeys.checks`); it is not the key and does
 * not lead back to it. A name stands for one key: every service checks its keys against these records before it
 * does anything (`refuseUnreadableKeys`), which is the one place a record is written, and every store checks the
 * newest key against its record again (`mayStoreUnderNewest`), so
 * two services can never store sign-ins under one name with different keys, and a sign-in that does not read under
 * the key on record was damaged, not stored with another key. A record is never removed: `keygen` gives each key a
 * name of its own, so a name is not needed twice.
 */
const prefix = (id: string) => `token-key:${id}:`;

/** The mark on record for a key's name, or undefined when there is none. */
export async function recordedKey(db: Database | TxDatabase, id: string): Promise<string | undefined> {
  const { rows } = await db.execute<{ name: string }>(sql`select name from job_runs where starts_with(name, ${prefix(id)}) order by name limit 1`);
  return rows[0]?.name.slice(prefix(id).length);
}

/**
 * Checks the key held under `id` against its record, and writes the record when there is none and the key has shown
 * itself: `stored` answers whether sign-ins are stored under that name and whether the key reads one. Nothing stored
 * is enough to record (the name is new here). One name at a time across every service, under a lock the database
 * holds for it, so two services starting at once with different keys cannot both be recorded.
 * `recorded`: this key is the one on record. `changed`: another key is. `unknown`: sign-ins are stored under the
 * name, this key reads none of the ones tried, and nothing is on record.
 */
export async function settleKey(
  db: Database,
  keys: TokenKeys,
  id: string,
  stored: (tx: TxDatabase) => Promise<'none' | 'reads' | 'unread'>,
): Promise<'recorded' | 'changed' | 'unknown'> {
  return inTransaction(db, ({ db: tx }) => settleKeyIn(tx, keys, id, stored));
}

/** `settleKey` inside its transaction: the lock is held until that transaction ends. */
async function settleKeyIn(
  tx: TxDatabase,
  keys: TokenKeys,
  id: string,
  stored: (tx: TxDatabase) => Promise<'none' | 'reads' | 'unread'>,
): Promise<'recorded' | 'changed' | 'unknown'> {
  const mine = keys.checks().find((one) => one.id === id);
  if (!mine) return 'unknown';
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${prefix(id)}))`);
  const recorded = await recordedKey(tx, id);
  if (recorded !== undefined) return recorded === mine.mark ? 'recorded' : 'changed';
  if ((await stored(tx)) === 'unread') return 'unknown';
  await tx.insert(jobRuns).values({ name: prefix(id) + mine.mark, periodSeconds: 0 });
  return 'recorded';
}

/** What the record says of the key a stored value names, without writing anything. `unknown`: not loaded, or no record. */
export async function keyStanding(db: Database | TxDatabase, keys: TokenKeys, stored: string): Promise<'recorded' | 'changed' | 'unknown'> {
  const id = stored.split('.')[0] ?? '';
  const mine = keys.checks().find((one) => one.id === id);
  if (!mine) return 'unknown';
  const recorded = await recordedKey(db, id);
  return recorded === undefined ? 'unknown' : recorded === mine.mark ? 'recorded' : 'changed';
}

/**
 * Asked before every store of a sign-in, and before a network is asked to renew one, whoever stores: is the key
 * that would store, the newest, the one on record under its name? Reads only. A name with no record answers false:
 * only a service's start puts a key on record (`refuseUnreadableKeys`), and a record is never removed, so a name's
 * key cannot change under a running service. For a service that passed its start in this process that is all
 * (`viaStart`): what another copy said or did never stops it. Anyone else (a script run by hand, `rekey`) must also
 * hold, as its newest, the newest key the API or the worker last started with (keys-held.ts), so a key the services
 * have moved on from, or have not reached, stores nothing.
 */
export async function mayStoreUnderNewest(tx: Database | TxDatabase, keys: TokenKeys, viaStart: boolean): Promise<boolean> {
  const [newest] = keys.checks();
  if (!newest) return false;
  const { rows } = await tx.execute<{ name: string }>(sql`select name from job_runs where name = ${prefix(newest.id) + newest.mark} or starts_with(name, 'token-keys-started:')`);
  if (!rows.some((row) => row.name === prefix(newest.id) + newest.mark)) return false;
  return viaStart || rows.some((row) => /^token-keys-started:(api|worker):/.test(row.name) && row.name.split(':')[2]!.split(',')[0] === newest.id);
}
