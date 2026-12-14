import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/**
 * How many calls one caller may make in a window, counted in Postgres (`call_limits`), so a restart forgets nothing
 * and every copy of the API and the worker shares one count. One statement a call, no transaction: an upsert that
 * adds the calls, or starts the window again once it has passed, by the database's clock.
 *
 * A caller over its limit is remembered in this process until its window ends, so a flood of refused calls costs
 * the database nothing: the count protects the API's few connections and must not spend them. (A call refused from
 * memory is not counted. The window is fixed, so that changes nothing a caller can use.)
 */

export type Counted = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface CallLimits {
  /**
   * Counts `calls` calls for `key` (a batch counts each message) against `limit` in a window of `windowSeconds`.
   * Refused with how long until the window ends. A refused call is counted too. Each key has one limit and one
   * window: the key's first word names them (`account:…`, `email-hour`).
   */
  take(key: string, limit: number, windowSeconds: number, calls?: number): Promise<Counted>;
  /** What this process remembers of `key` without asking the database: refused until its window ends, or nothing. */
  refused(key: string): Extract<Counted, { allowed: false }> | undefined;
  /**
   * Remembers `key` as refused for `seconds`, in this process only and with no row: a second name for a caller the
   * count just refused (the sign-in a refused account came with), so its next calls are turned away before anything
   * is read.
   */
  remember(key: string, seconds: number): void;
}

/** Keys remembered as refused, at most: past it, the spent ones are forgotten, then all (each is asked again). */
const REMEMBERED = 100_000;
/** Rows untouched this long are deleted: far longer than the longest window (a day). */
const KEPT_DAYS = 2;
const CLEAN_EVERY_MS = 10 * 60_000;
/** Counts by email address (sign-in/mailer.ts): a hash of a person's address, deleted when its hour's window ends, not days later. */
const SOON_DELETED_PREFIX = 'email-to:';

export function callLimits(db: Database): CallLimits {
  /** Key → when its refusal ends, on this process's clock. */
  const refusedUntil = new Map<string, number>();
  let cleaned = 0;

  const refused = (key: string): Extract<Counted, { allowed: false }> | undefined => {
    const until = refusedUntil.get(key);
    if (until === undefined) return undefined;
    const left = until - Date.now();
    if (left <= 0) {
      refusedUntil.delete(key);
      return undefined;
    }
    return { allowed: false, retryAfterSeconds: Math.ceil(left / 1000) };
  };

  const remember = (key: string, seconds: number): void => {
    if (refusedUntil.size >= REMEMBERED) {
      const now = Date.now();
      for (const [seen, until] of refusedUntil) if (until <= now) refusedUntil.delete(seen);
      if (refusedUntil.size >= REMEMBERED) refusedUntil.clear();
    }
    refusedUntil.set(key, Date.now() + seconds * 1000);
  };

  /** Old rows go now and then, never on every call, and never in the caller's way. */
  const clean = (): void => {
    if (Date.now() - cleaned < CLEAN_EVERY_MS) return;
    cleaned = Date.now();
    void Promise.resolve(
      db.execute(sql`delete from call_limits where window_started_at < now() - make_interval(days => ${KEPT_DAYS})
        or (key like ${`${SOON_DELETED_PREFIX}%`} and window_started_at < now() - interval '1 hour')
        or (key like 'email-to-day:%' and window_started_at < now() - interval '1 day')`),
    ).catch((error: unknown) =>
      console.error(`[limits] old counts were not deleted: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`),
    );
  };

  return {
    refused,
    remember,
    async take(key, limit, windowSeconds, calls = 1) {
      const known = refused(key);
      if (known) return known;
      clean();
      const result = await db.execute<{ calls: number; seconds_left: number }>(sql`
        insert into call_limits (key, window_started_at, calls) values (${key}, now(), ${calls})
        on conflict (key) do update set
          calls = case when call_limits.window_started_at <= now() - make_interval(secs => ${windowSeconds}) then ${calls} else least(call_limits.calls, 1000000000) + ${calls} end,
          window_started_at = case when call_limits.window_started_at <= now() - make_interval(secs => ${windowSeconds}) then now() else call_limits.window_started_at end
        returning calls, greatest(1, ceil(extract(epoch from (window_started_at + make_interval(secs => ${windowSeconds}) - now()))))::int as seconds_left`);
      const row = result.rows[0]!;
      if (row.calls <= limit) return { allowed: true };
      remember(key, row.seconds_left);
      return { allowed: false, retryAfterSeconds: row.seconds_left };
    },
  };
}

const perDatabase = new WeakMap<Database, CallLimits>();

/** The one count of a database in this process, so everything that limits shares what it remembers. */
export function callLimitsOf(db: Database): CallLimits {
  let limits = perDatabase.get(db);
  if (!limits) {
    limits = callLimits(db);
    perDatabase.set(db, limits);
  }
  return limits;
}

/** Tests: a new API on the same database starts with nothing remembered, as a new process does. */
export function forgetRemembered(db: Database): void {
  perDatabase.delete(db);
}

/**
 * The part of a caller's address a limit counts: an IPv4 address whole, an IPv6 address by its first 64 bits,
 * since one home or server is handed a whole /64 and could otherwise make up new addresses at will.
 */
export function limitedAddress(address: string): string {
  // An IPv4 caller written in IPv6 form (how a dual-stack server names it) is that IPv4 address.
  const mapped = /^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1]!;
  if (isIP(address) !== 6) return address;
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const front = head === '' ? [] : head.split(':');
  const back = tail === '' ? [] : tail.split(':');
  const groups = address.includes('::') ? [...front, ...Array(8 - front.length - back.length).fill('0'), ...back] : front;
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/** A caller's address as the limits keep it: a keyed hash, so a copy of the table alone gives no address back. */
export function addressKey(address: string, secret: string): string {
  return `address:${createHmac('sha256', secret).update(limitedAddress(address)).digest('hex')}`;
}
