import { jobRuns, type Database, type TxDatabase } from '@builtiz/db';
import { asc, sql } from 'drizzle-orm';
import type { TokenKeys } from './secrets.js';

type Reader = Database | TxDatabase;

/**
 * Which key each id in `TOKEN_KEYS` stood for when Builtiz first stored or read a sign-in with it, kept as a row in
 * `job_runs` named `token-key:<id>:<mark>`. The mark is one only that key can make (`TokenKeys.checks`); it is not
 * the key and does not lead back to it. With it, a stored sign-in that does not read can be told apart: the loaded
 * key is the recorded one, so the row itself was damaged; or it is another key under the same id, so the setting is
 * wrong and no row is touched. The first record of an id stays: a service that holds other bytes never replaces it.
 */
const prefix = (id: string) => `token-key:${id}:`;

/** The mark recorded for a key id, or undefined when none was yet. */
export async function recordedKey(db: Reader, id: string): Promise<string | undefined> {
  const [row] = await db
    .select({ name: jobRuns.name })
    .from(jobRuns)
    .where(sql`starts_with(${jobRuns.name}, ${prefix(id)})`)
    .orderBy(asc(jobRuns.firstRunAt), asc(jobRuns.name))
    .limit(1);
  return row?.name.slice(prefix(id).length);
}

/** Records the key now held for `id`, unless one is recorded already. Called where a sign-in was just stored or read with it. */
export async function recordKey(db: Reader, keys: TokenKeys, id: string): Promise<void> {
  const mine = keys.checks().find((one) => one.id === id);
  if (!mine) return;
  await db.execute(sql`
    insert into job_runs (name, period_seconds)
    select ${prefix(id) + mine.mark}, 0
    where not exists (select 1 from job_runs where starts_with(name, ${prefix(id)}))
    on conflict (name) do nothing`);
}

/**
 * What is known of the key a stored value names: `recorded` (the loaded key is the one first used under this id),
 * `changed` (another key was), or `unknown` (the key is not loaded, or nothing was recorded for it yet).
 */
export async function keyStanding(db: Reader, keys: TokenKeys, stored: string): Promise<'recorded' | 'changed' | 'unknown'> {
  const id = stored.split('.')[0] ?? '';
  const mine = keys.checks().find((one) => one.id === id);
  if (!mine) return 'unknown';
  const recorded = await recordedKey(db, id);
  return recorded === undefined ? 'unknown' : recorded === mine.mark ? 'recorded' : 'changed';
}
