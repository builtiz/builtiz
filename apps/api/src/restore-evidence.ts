import { posts, type SqlExecutor } from '@builtiz/db';
import { sql } from 'drizzle-orm';

// Keep the original record for compatibility. Only the all-future-holds policy with reviewed releases
// writes a matching receipt in the same transaction. A timestamp on a post alone proves neither.
export const SETTLED_RECORD = 'restore-settle';
const PREFIX = 'restore-settle:v2:';
// Runtime claims have no backup argument. Require one well-formed companion at the same instant.
const RECEIPT_NAME = '^restore-settle:v2:[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$';
export const settlementReceipt = (at: Date) => PREFIX + at.toISOString();

export class UnverifiedSettlement extends Error {
  constructor() {
    super('The previous restore settlement could not be verified.');
    this.name = 'UnverifiedSettlement';
  }
}

/** Compare in Postgres before converting timestamps to JS dates. Post marks round to milliseconds. */
export async function previousSettlement(executor: SqlExecutor, at: Date): Promise<Date | null> {
  const { rows } = await executor.executeSql(
    `with records as (
       select name, last_run_at from job_runs
       where (name = $2 or name like $3) and last_run_at >= $1::timestamptz
     ), verified as (
       select a.last_run_at from records a join records b using (last_run_at)
       where a.name = $2 and b.name = $4 and (select count(*) from records) = 2
     )
     select (select last_run_at from verified) as settled,
       exists(select 1 from records) as recorded,
       exists(select 1 from posts where restored_at >= $1 and
         restored_at is distinct from (select last_run_at::timestamptz(3) from verified)) as inconsistent`,
    [at.toISOString(), SETTLED_RECORD, PREFIX + '%', settlementReceipt(at)],
  );
  const { settled, recorded, inconsistent } = rows[0] as { settled: Date | null; recorded: boolean; inconsistent: boolean };
  if (inconsistent || (recorded && !settled)) throw new UnverifiedSettlement();
  return settled;
}

// A queued job on a legacy row must not publish even if a worker is started despite the refusal.
// A release keeps restored_at. Only a row marked by the current verified settlement can proceed.
export const verifiedIfRestored = sql`(${posts.restoredAt} is null or exists (
  select 1 from job_runs a join job_runs b using (last_run_at)
  where a.name = ${SETTLED_RECORD} and b.name ~ ${RECEIPT_NAME}
    and a.last_run_at::timestamptz(3) = posts.restored_at
    and not exists (
      select 1 from job_runs extra where extra.name like ${PREFIX + '%'}
        and extra.name <> b.name and extra.last_run_at >= a.last_run_at
    )
))`;
