import type { Http, HttpAnswer } from '@builtiz/connectors';
import { NAME_SEARCH_ACCOUNTS_MAX, NAME_SUGGESTIONS_PER_GROUP, type NameSuggestionGroup, type SuggestedPerson } from '@builtiz/contracts';
import { socialAccounts, type Database, type SocialAccountRow } from '@builtiz/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { CallLimits } from './call-limit.js';
import { readStoredSecrets, type Networks } from './networks/social-accounts.js';

/**
 * People to mention, suggested while a person types after `@`. Builtiz asks the network, so no sign-in reaches the
 * browser: Bluesky's public people search (no sign-in), or the person's own Mastodon server with their own sign-in
 * (`read:accounts`, which Builtiz already holds), with `resolve=false` so the server looks nobody up elsewhere.
 *
 * The letters typed are never logged, reported or kept: a failed search is swallowed whole, because a network's
 * failure names the address it called, and the address holds the letters.
 */

/** Bluesky's public people search: no sign-in, the same answer for everyone. */
export const BLUESKY_SEARCH_URL = 'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead';
/** The longest one search may take: the editor shows nothing rather than make the person wait. */
export const SEARCH_MS = 2_500;
/** The most bytes of a search's answer read. 5 people's details are far below it. */
const SEARCH_BYTES = 200_000;
/**
 * Mastodon counts a search against the same allowance as posting (300 calls in 5 minutes), and posting goes first:
 * below this many calls left, Builtiz stops searching that social account until the server's window ends.
 */
export const MASTODON_KEEP_FOR_POSTING = 60;
/** How long searching stops when the server does not say when its window ends: its usual window. */
const MASTODON_PAUSE_SECONDS = 300;
/** The longest a server's own end of window is believed. */
const MASTODON_PAUSE_MAX_SECONDS = 3_600;
/** The longest name kept, in characters. */
const NAME_MAX = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A Bluesky handle: a domain name. */
const BLUESKY_HANDLE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
/** A Mastodon `acct`: `name`, or `name@server` for someone on another server. */
const MASTODON_ACCT = /^[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?(?:@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)?$/i;

/** The key that stops searching one Mastodon social account, in this process, until its server's window ends. */
export const mastodonPauseKey = (socialAccountId: string) => `name-search-paused:${socialAccountId}`;

/** The ids worth asking the database about: uuids only (any other string would make Postgres refuse), each once, at most 20. */
export function searchableIds(ids: string[]): string[] {
  return [...new Set(ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))].slice(0, NAME_SEARCH_ACCOUNTS_MAX);
}

/** A name as shown: control characters out, spaces folded, cut at 100 characters; the handle when nothing is left. */
function shownName(name: unknown, handle: string): string {
  if (typeof name !== 'string') return handle;
  const plain = [...name.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/gu, ' ').trim()].slice(0, NAME_MAX).join('');
  return plain === '' ? handle : plain;
}

function parseJson(answer: HttpAnswer): unknown {
  if (answer.status !== 200) return undefined;
  try {
    return JSON.parse(answer.body.toString('utf8'));
  } catch {
    return undefined;
  }
}

const header = (answer: HttpAnswer, name: string): string | undefined => {
  for (const [key, value] of Object.entries(answer.headers)) if (key.toLowerCase() === name) return value;
  return undefined;
};

/** Bluesky's people for the letters, or none when the search failed, was slow or answered something odd. */
export async function searchBluesky(http: Http, query: string): Promise<SuggestedPerson[]> {
  try {
    const url = `${BLUESKY_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=${NAME_SUGGESTIONS_PER_GROUP}`;
    const answer = await http.request({ method: 'GET', url, headers: { accept: 'application/json' }, timeoutMs: SEARCH_MS, maxBytes: SEARCH_BYTES });
    const body = parseJson(answer) as { actors?: unknown } | undefined;
    if (!body || !Array.isArray(body.actors)) return [];
    const people: SuggestedPerson[] = [];
    for (const actor of body.actors as Array<{ handle?: unknown; displayName?: unknown }>) {
      if (people.length >= NAME_SUGGESTIONS_PER_GROUP) break;
      if (!actor || typeof actor.handle !== 'string' || !BLUESKY_HANDLE.test(actor.handle) || actor.handle.endsWith('.invalid')) continue;
      people.push({ name: shownName(actor.displayName, actor.handle), handle: actor.handle });
    }
    return people;
  } catch {
    // Never the error: it names the address, which holds the letters typed.
    return [];
  }
}

/** Seconds until the server's window ends, from its `X-RateLimit-Reset` (a date), else its usual 5 minutes. */
function pauseSeconds(answer: HttpAnswer, now: number): number {
  const reset = Date.parse(header(answer, 'x-ratelimit-reset') ?? '');
  if (Number.isNaN(reset) || reset <= now) return MASTODON_PAUSE_SECONDS;
  return Math.min(MASTODON_PAUSE_MAX_SECONDS, Math.ceil((reset - now) / 1000));
}

/**
 * A Mastodon server's people for the letters, with the person's own sign-in. A server that says little allowance is
 * left (or 429) stops this social account's searches until its window ends, so posting keeps its allowance.
 */
export async function searchMastodon(http: Http, limits: CallLimits, row: SocialAccountRow, token: string, query: string): Promise<SuggestedPerson[]> {
  const key = mastodonPauseKey(row.id);
  if (limits.refused(key)) return [];
  try {
    const url = `${row.serverUrl}/api/v1/accounts/search?q=${encodeURIComponent(query)}&limit=${NAME_SUGGESTIONS_PER_GROUP}&resolve=false`;
    const answer = await http.request({
      method: 'GET',
      url,
      headers: { accept: 'application/json', authorization: `Bearer ${token}` },
      timeoutMs: SEARCH_MS,
      maxBytes: SEARCH_BYTES,
    });
    const left = Number(header(answer, 'x-ratelimit-remaining') ?? 'NaN');
    if (answer.status === 429 || (Number.isFinite(left) && left < MASTODON_KEEP_FOR_POSTING)) {
      limits.remember(key, pauseSeconds(answer, Date.now()));
    }
    const body = parseJson(answer);
    if (!Array.isArray(body)) return [];
    const people: SuggestedPerson[] = [];
    for (const account of body as Array<{ acct?: unknown; display_name?: unknown }>) {
      if (people.length >= NAME_SUGGESTIONS_PER_GROUP) break;
      if (!account || typeof account.acct !== 'string' || !MASTODON_ACCT.test(account.acct)) continue;
      people.push({ name: shownName(account.display_name, account.acct), handle: account.acct });
    }
    return people;
  } catch {
    // Never the error: it names the address, which holds the letters typed.
    return [];
  }
}

/**
 * The people to suggest for the letters on each named social account that is the account's own, connected, and on
 * Bluesky or Mastodon; any other id is skipped without a word. Groups come in the order the ids were named. Bluesky
 * is searched once, under the first Bluesky account named.
 */
export async function suggestNames(
  deps: { db: Database; networks: Networks; limits: CallLimits },
  accountId: string,
  query: string,
  socialAccountIds: string[],
): Promise<NameSuggestionGroup[]> {
  const ids = searchableIds(socialAccountIds);
  if (ids.length === 0) return [];
  const rows = await deps.db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, ids), eq(socialAccounts.status, 'connected'), inArray(socialAccounts.network, ['bluesky', 'mastodon'])));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const http = deps.networks.base.http;
  let blueskyAsked = false;
  const searches: Array<Promise<NameSuggestionGroup>> = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    if (row.network === 'bluesky') {
      if (blueskyAsked) continue;
      blueskyAsked = true;
      searches.push(searchBluesky(http, query).then((people) => ({ socialAccountId: row.id, network: 'bluesky', people })));
    } else {
      searches.push(
        (async (): Promise<NameSuggestionGroup> => {
          const token = deps.limits.refused(mastodonPauseKey(row.id)) ? undefined : (await readStoredSecrets(deps.db, deps.networks, row.id).catch(() => undefined))?.token;
          const people = token ? await searchMastodon(http, deps.limits, row, token, query) : [];
          return { socialAccountId: row.id, network: 'mastodon', people };
        })(),
      );
    }
  }
  return Promise.all(searches);
}
