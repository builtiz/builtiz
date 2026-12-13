import type { Http } from '@builtiz/connectors';
import { RULES } from '@builtiz/connectors/rules';
import { mastodonHost, type ListedMastodonServers } from '@builtiz/contracts';
import { mastodonServerLimits, type Database } from '@builtiz/db';
import { and, asc, inArray, isNotNull, sql } from 'drizzle-orm';

/**
 * A Mastodon server's character limit, read from the server's own answer. Three callers share it: the AI assistants'
 * `find_mastodon_limit` tool, the public page's lookup (`POST /api/tools/mastodon-limit`), and the page's list of servers (`GET /api/tools/mastodon-limits`), which
 * re-reads the servers that are due in the background and keeps each answer in `mastodon_server_limits`. Every read goes through the guarded
 * client the caller passes in, so a name that leads inside our own network is never called.
 */

/** The server in what a person typed (`@builtiz/contracts`, shared with the web page). */
export { mastodonHost };

/**
 * What a server said. `stated` is false for a server that answered as Mastodon but did not say its limit (versions
 * before 4.0 said nothing): `maxCharacters` is then Mastodon's own 500, which is shown as such and never stored.
 */
export interface ServerLimit {
  maxCharacters: number;
  stated: boolean;
}

/**
 * The page's list: servers where many people who build software post, with limits that differ. Builtiz's own pick,
 * never a server someone typed, and shown by name, never as a ranking.
 */
export const LISTED_SERVERS = [
  'fosstodon.org',
  'hachyderm.io',
  'indieweb.social',
  'infosec.exchange',
  'mas.to',
  'mastodon.social',
  'social.vivaldi.net',
  'techhub.social',
] as const;

/** How long a server's answer (or its silence) is kept, so the tool cannot be used to make Builtiz call one host over and over. */
const LIMIT_KEPT_MS = 10 * 60_000;
/** The most lookups in flight at once, for everyone: each may hold a connection for up to 5 seconds. */
const LOOKUPS_AT_ONCE = 10;
const limitsRead = new Map<string, { limit: ServerLimit | undefined; until: number }>();
let lookups = 0;

/** How long a server that did not answer is kept as not answering: as long as the answer tells the person to wait. */
const MISS_KEPT_MS = 60_000;
/** The most lookups one caller may have in flight, so one caller cannot keep the tool busy for everyone. */
const LOOKUPS_PER_CALLER = 2;
const inFlight = new Map<string, Promise<ServerLimit | undefined>>();
const callerLookups = new Map<string, number>();

/**
 * A server's limit, kept for 10 minutes (a server that did not answer for 1 minute), or 'busy' when too many lookups
 * are in flight, for everyone or for this caller. Two calls for one host share one lookup.
 */
export async function readMastodonLimit(deps: { http: Http }, host: string, caller = '', now = Date.now()): Promise<ServerLimit | undefined | 'busy'> {
  const kept = limitsRead.get(host);
  if (kept && kept.until > now) return kept.limit;
  const sharing = inFlight.get(host);
  if (sharing) return sharing;
  const mine = callerLookups.get(caller) ?? 0;
  if (lookups >= LOOKUPS_AT_ONCE || mine >= LOOKUPS_PER_CALLER) return 'busy';
  lookups += 1;
  callerLookups.set(caller, mine + 1);
  const lookup = readServerLimit(deps.http, host);
  inFlight.set(host, lookup);
  try {
    const limit = await lookup;
    if (limitsRead.size >= 5_000) limitsRead.clear();
    limitsRead.set(host, { limit, until: now + (limit === undefined ? MISS_KEPT_MS : LIMIT_KEPT_MS) });
    return limit;
  } finally {
    lookups -= 1;
    inFlight.delete(host);
    const left = (callerLookups.get(caller) ?? 1) - 1;
    if (left <= 0) callerLookups.delete(caller);
    else callerLookups.set(caller, left);
  }
}

/** One lookup's time with a server, both addresses together, so a server that never answers holds a slot 5 seconds at most. */
const LOOKUP_BUDGET_MS = 5_000;
/** Less time than this left, and the older address is not asked. */
const LEAST_ASK_MS = 500;

/**
 * Asks the server once, with nothing kept: `/api/v2/instance` (Mastodon 4), else `/api/v1/instance` (older servers
 * and some forks), within 5 seconds in all. Undefined when it is not reachable or does not answer as a Mastodon server.
 */
export async function readServerLimit(http: Http, host: string, budgetMs = LOOKUP_BUDGET_MS): Promise<ServerLimit | undefined> {
  const deadline = Date.now() + budgetMs;
  for (const path of ['/api/v2/instance', '/api/v1/instance']) {
    const left = deadline - Date.now();
    if (left < LEAST_ASK_MS) break;
    try {
      const reply = await http.request({ method: 'GET', url: `https://${host}${path}`, headers: { accept: 'application/json' }, timeoutMs: left, maxBytes: 300_000 });
      if (reply.status !== 200) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(reply.body.toString('utf8'));
      } catch {
        continue;
      }
      // Only an answer shaped like Mastodon's counts: an object (never a list) that names its server or its version.
      // Any site answers some JSON, and one that is not Mastodon must never be shown as a server with Mastodon's limit.
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const body = parsed as { configuration?: { statuses?: { max_characters?: unknown } }; max_toot_chars?: unknown; uri?: unknown; domain?: unknown; version?: unknown };
      if (typeof body.version !== 'string' && typeof body.uri !== 'string' && typeof body.domain !== 'string') continue;
      const max = body.configuration?.statuses?.max_characters ?? body.max_toot_chars;
      if (typeof max === 'number' && Number.isInteger(max) && max > 0 && max <= 100_000) return { maxCharacters: max, stated: true };
      if (path === '/api/v1/instance') return { maxCharacters: RULES.mastodon.text.max, stated: false };
    } catch {
      // Not reachable, or not a Mastodon server: try the older address, then give up.
    }
  }
  return undefined;
}

/** A listed server is asked again once its limit is a day old, and one that did not answer an hour after it was asked. */
const READ_AGAIN = sql`interval '1 day'`;
const TRY_AGAIN = sql`interval '1 hour'`;
/** A refresh waits at most this long for the servers; a later answer is dropped. */
const REFRESH_CAP_MS = 30_000;

/**
 * Reads the listed servers that are due, at once, and stores each limit a server stated with the database's time.
 * A server that does not answer, or does not state its limit, keeps its last limit and date; only the time it was
 * asked moves. An answer that comes after `capMs` is dropped, and its server asked again at the next refresh.
 */
export async function refreshListedServers(
  db: Database,
  http: Http,
  options: { servers?: readonly string[]; capMs?: number } = {},
): Promise<{ read: number; notRead: number }> {
  const servers = options.servers ?? LISTED_SERVERS;
  if (servers.length === 0) return { read: 0, notRead: 0 };
  // Due by the database's clock: never asked, or a limit a day old (or none) and not asked in the last hour.
  const due = await db.execute(sql`
    select listed.server from unnest(array[${sql.join(
      servers.map((server) => sql`${server}`),
      sql`, `,
    )}]::text[]) as listed(server)
    left join mastodon_server_limits kept on kept.server = listed.server
    where kept.server is null
      or ((kept.read_at is null or kept.read_at < now() - ${READ_AGAIN}) and kept.tried_at < now() - ${TRY_AGAIN})`);
  const names = due.rows.map((row) => String((row as { server: unknown }).server));
  let open = true;
  let read = 0;
  let notRead = 0;
  const reads = names.map(async (server) => {
    const limit = await readServerLimit(http, server);
    if (!open) return;
    if (limit?.stated) {
      read += 1;
      await db.execute(sql`
        insert into mastodon_server_limits (server, max_characters, read_at, tried_at) values (${server}, ${limit.maxCharacters}, now(), now())
        on conflict (server) do update set max_characters = excluded.max_characters, read_at = excluded.read_at, tried_at = excluded.tried_at`);
    } else {
      notRead += 1;
      await db.execute(sql`
        insert into mastodon_server_limits (server, tried_at) values (${server}, now())
        on conflict (server) do update set tried_at = excluded.tried_at`);
    }
  });
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.capMs ?? REFRESH_CAP_MS);
  });
  let settled: PromiseSettledResult<void>[] | null;
  try {
    settled = await Promise.race([Promise.allSettled(reads), cap]);
  } finally {
    open = false;
    clearTimeout(timer);
  }
  // A limit that could not be saved is reported (the caller sends it to error reports), or the list would stay old unseen.
  const failed = (settled ?? []).filter((one): one is PromiseRejectedResult => one.status === 'rejected');
  if (failed.length > 0) throw new Error(`${failed.length} of ${names.length} Mastodon server limits were read but not saved.`, { cause: failed[0]!.reason });
  return { read, notRead };
}

/** The listed servers whose limit has been read, by name, as the page shows them. */
export async function listedServerLimits(db: Database, servers: readonly string[] = LISTED_SERVERS): Promise<ListedMastodonServers> {
  const rows = await db
    .select({ server: mastodonServerLimits.server, maxCharacters: mastodonServerLimits.maxCharacters, readAt: mastodonServerLimits.readAt })
    .from(mastodonServerLimits)
    .where(and(inArray(mastodonServerLimits.server, [...servers]), isNotNull(mastodonServerLimits.maxCharacters)))
    .orderBy(asc(mastodonServerLimits.server));
  return { servers: rows.map((row) => ({ server: row.server, maxCharacters: row.maxCharacters!, readAt: row.readAt!.toISOString() })) };
}
