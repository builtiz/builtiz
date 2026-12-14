import { EARLY_ACCESS_CONSENT } from '@builtiz/contracts';
import { earlyAccessSignups, type Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { addressKey, limitedAddress } from './call-limit.js';

/**
 * "Email me at launch" (before Builtiz opens): the list of email addresses, and the limits that stop a script from
 * filling it. Nothing is sent from here: the one launch email reads this list later and sets `notified_at`.
 */

/** Tries an hour: from one caller's address (every try), and addresses saved from everyone together. */
export const EARLY_ACCESS_LIMITS = { perAddress: 10, all: 1000 } as const;

export { addressKey, limitedAddress };

export type Counted = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Counts one try against `key`, in one statement, so tries sent at once are counted exactly (an upsert that adds 1,
 * or starts the hour again once it has passed). Past `limit` the try is refused, with how long until that hour ends.
 * Rows whose hour has long passed are deleted first, on every try, a refused one too.
 */
async function count(db: Database, key: string, limit: number): Promise<Counted> {
  await db.execute(sql`delete from early_access_limits where window_started_at < now() - interval '2 hours'`);
  const result = await db.execute<{ attempts: number; seconds_left: number }>(sql`
    insert into early_access_limits (key, window_started_at, attempts) values (${key}, now(), 1)
    on conflict (key) do update set
      attempts = case when early_access_limits.window_started_at <= now() - interval '1 hour' then 1 else early_access_limits.attempts + 1 end,
      window_started_at = case when early_access_limits.window_started_at <= now() - interval '1 hour' then now() else early_access_limits.window_started_at end
    returning attempts, greatest(1, ceil(extract(epoch from (window_started_at + interval '1 hour' - now()))))::int as seconds_left`);
  const row = result.rows[0]!;
  return row.attempts > limit ? { allowed: false, retryAfterSeconds: row.seconds_left } : { allowed: true };
}

/** Every try from one caller, a refused or malformed one too. */
export function countCaller(db: Database, callerAddress: string, secret: string): Promise<Counted> {
  return count(db, addressKey(callerAddress, secret), EARLY_ACCESS_LIMITS.perAddress);
}

/** Every address about to be saved, from everyone: only well-formed ones, so junk cannot close the list for all. */
export function countEveryone(db: Database): Promise<Counted> {
  return count(db, 'all', EARLY_ACCESS_LIMITS.all);
}

/** Puts the address on the list with the sentence shown beside the field. An address already there keeps its row. */
export async function saveEmail(db: Database, email: string): Promise<void> {
  await db.insert(earlyAccessSignups).values({ email, consentText: EARLY_ACCESS_CONSENT }).onConflictDoNothing({ target: earlyAccessSignups.email });
}
