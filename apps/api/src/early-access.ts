import { createHash } from 'node:crypto';
import { EARLY_ACCESS_CONSENT } from '@builtiz/contracts';
import { earlyAccessSignups, type Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/**
 * "Email me at launch" (before Builtiz opens): the list of email addresses, and the limits that stop a script from
 * filling it. Nothing is sent from here: the one launch email reads this list later and sets `notified_at`.
 */

/** Tries an hour: from one caller's address, and from everyone together. */
export const EARLY_ACCESS_LIMITS = { perAddress: 10, all: 1000 } as const;

/** A caller's address as the limits keep it: hashed, so the table never holds it. */
function addressKey(address: string): string {
  return `address:${createHash('sha256').update(address).digest('hex')}`;
}

export type Counted = { allowed: true } | { allowed: false; who: 'address' | 'all'; retryAfterSeconds: number };

/**
 * Counts one try for the caller and for everyone, in one statement each, so tries sent at once are counted
 * exactly (an upsert that adds 1, or starts the hour again once it has passed). The tries that pass the limit are
 * refused, with how long until the hour that counts them ends.
 */
export async function countTry(db: Database, callerAddress: string): Promise<Counted> {
  for (const [key, limit, who] of [
    [addressKey(callerAddress), EARLY_ACCESS_LIMITS.perAddress, 'address'],
    ['all', EARLY_ACCESS_LIMITS.all, 'all'],
  ] as const) {
    const result = await db.execute<{ attempts: number; seconds_left: number }>(sql`
      insert into early_access_limits (key, window_started_at, attempts) values (${key}, now(), 1)
      on conflict (key) do update set
        attempts = case when early_access_limits.window_started_at <= now() - interval '1 hour' then 1 else early_access_limits.attempts + 1 end,
        window_started_at = case when early_access_limits.window_started_at <= now() - interval '1 hour' then now() else early_access_limits.window_started_at end
      returning attempts, greatest(1, ceil(extract(epoch from (window_started_at + interval '1 hour' - now()))))::int as seconds_left`);
    const row = result.rows[0]!;
    if (row.attempts > limit) return { allowed: false, who, retryAfterSeconds: row.seconds_left };
  }
  // Rows whose hour has long passed say nothing any more.
  await db.execute(sql`delete from early_access_limits where window_started_at < now() - interval '2 hours'`);
  return { allowed: true };
}

/** Puts the address on the list with the sentence shown beside the field. An address already there keeps its row. */
export async function saveEmail(db: Database, email: string): Promise<void> {
  await db.insert(earlyAccessSignups).values({ email, consentText: EARLY_ACCESS_CONSENT }).onConflictDoNothing({ target: earlyAccessSignups.email });
}
