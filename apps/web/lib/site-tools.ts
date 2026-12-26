/**
 * The free tools on the public pages (docs/site-guide.md, "Free tool"), as plain rules with tests (site-tools.test.ts).
 * Today one: "Mastodon character limit by server". Its words, the one call the page makes from the browser, and the
 * list of servers the page reads from the API when it is drawn. The API keeps nothing a visitor types
 * (apps/api/src/tools.controller.ts).
 */

import { isListedMastodonServers, isMastodonLimit, MASTODON_LOOKUP_MAX, type ListedMastodonServer, type MastodonLimit } from '@builtiz/contracts';
import { countText, overLimit, RULES } from '@builtiz/connectors/rules';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

export const MASTODON_TOOL_HREF = '/tools/mastodon-character-limit';
/** The page's one call from the browser, passed on by the site host (lib/site-host.ts `siteApiPaths`). */
export const MASTODON_LOOKUP_PATH = '/api/tools/mastodon-limit';
/** Read by the server when it draws the page, never by the browser. */
export const LISTED_SERVERS_PATH = '/api/tools/mastodon-limits';
/** How often the page is drawn again with the newest limits: the API reads each listed server about once a day. */
export const LISTED_REDRAW_SECONDS = 600;

const MASTODON_MAX = RULES.mastodon.text.max;
/** The most a pasted post may hold: past the longest limits Mastodon servers set, and still quick to count. */
export const POST_CHECK_MAX = 70_000;

const number = (value: number) => value.toLocaleString('en-US');
const characters = (count: number) => `${number(count)} ${count === 1 ? 'character' : 'characters'}`;

/** Every word the page shows. "server" is Mastodon's own word, said only in a sentence that names Mastodon (docs/ui-copy.md, rule 11). */
export const MASTODON_TOOL_WORDS = {
  title: 'Mastodon character limit by server',
  lead: "Type a Mastodon server, or your Mastodon address, to see how many characters a post can have there. You don't need an account.",
  label: 'Mastodon server',
  placeholder: 'mastodon.social',
  button: 'Look up',
  looking: 'Looking up…',
  /** In the answer's place while another server's limit is looked up, so no other server's number shows meanwhile. */
  lookingFor: (server: string) => `Looking up ${server}…`,
  empty: 'Type a Mastodon server, like mastodon.social, or an address on it.',
  noScript: 'The lookup and the post check need JavaScript.',
  noScriptList: 'The list on this page still shows the limits of some Mastodon servers.',
  failed: "Builtiz couldn't look that up. Check your connection, or try again in 1 minute.",
  /** Under the number: what it counts. */
  counts: (server: string) => `characters in a post on ${server}`,
  readNow: 'Builtiz read this from the Mastodon server itself.',
  readOn: (day: string) => `Read from the Mastodon server itself on ${day}.`,
  notStated: `This Mastodon server doesn't say its limit, so this is Mastodon's own, ${MASTODON_MAX.toLocaleString('en-US')}.`,
  listTitle: 'Limits on some Mastodon servers',
  listColumns: { server: 'Mastodon server', limit: 'Characters', read: 'Read on' },
  listNote: 'Builtiz reads each limit from the Mastodon server itself, about once a day. The list is in alphabetical order.',
  countsTitle: 'How Mastodon counts a post',
  countsLines: [
    `Each Mastodon server sets its own limit. Mastodon's own is ${MASTODON_MAX.toLocaleString('en-US')} characters.`,
    'Every link counts as 23 characters, however long it is.',
    'A mention like @name@mastodon.social counts only as @name.',
    'Builtiz asks the Mastodon server for its public details, and shows the limit the server states.',
  ],
  questions: [
    {
      q: 'Why does my Mastodon server allow more than 500 characters?',
      a: `The people who run each Mastodon server can set a longer limit. Mastodon's own is ${MASTODON_MAX.toLocaleString('en-US')} characters.`,
    },
    {
      q: 'Does Builtiz keep what I type?',
      a: "Your post stays in this tab so you can return with Back. Builtiz receives the Mastodon server address to look up its limit and remembers the limit for 10 minutes.",
    },
    {
      q: 'What if my server does not run Mastodon?',
      a: "Builtiz reads any server that answers the way Mastodon does, which some other software does. If it can't read a limit, it says so.",
    },
    {
      q: 'Can I share what I looked up?',
      a: "Yes. After a lookup, the page's address ends with the Mastodon server's name. Anyone who opens it sees the same lookup.",
    },
  ],
  checkLabel: 'Check a post',
  checkPlaceholder: 'Paste a post to count it the way Mastodon does',
  checkHint: "Builtiz counts it here in your browser, and doesn't send it anywhere.",
  questionsTitle: 'Questions',
  builtizTitle: 'Builtiz counts to your limit',
  builtizLine: "When you connect Mastodon, Builtiz reads your Mastodon server's limit and counts each post to it.",
  mastodonPage: 'Mastodon in Builtiz',
  joinList: 'Email me at launch',
} as const;

/** The lookup's states: before any, while it asks, and what it found or why it could not. */
export type LookupState =
  | { kind: 'ready' }
  | { kind: 'looking' }
  | { kind: 'empty' }
  | { kind: 'found'; limit: MastodonLimit }
  | { kind: 'refused'; sentence: string }
  | { kind: 'failed' };

/** Asks the API for one server's limit. What was typed goes in the body, never the address, so no log holds it. */
export async function lookUpMastodon(typed: string, send: typeof fetch = fetch): Promise<LookupState> {
  const server = typed.trim().slice(0, MASTODON_LOOKUP_MAX);
  if (server === '') return { kind: 'empty' };
  let response: Response;
  try {
    response = await send(MASTODON_LOOKUP_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE },
      body: JSON.stringify({ server }),
      cache: 'no-store',
    });
  } catch {
    return { kind: 'failed' };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return isMastodonLimit(body) ? { kind: 'found', limit: body } : { kind: 'failed' };
  // The API's refusals are plain sentences (docs/ui-copy.md): an address it can't read, a server that did not answer, too many lookups.
  const sentence = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : null;
  if ([400, 422, 429].includes(response.status) && typeof sentence === 'string' && sentence !== '') return { kind: 'refused', sentence };
  return { kind: 'failed' };
}

/**
 * The line under "Check a post": the post counted the way Mastodon does (each link as 23, a mention as its @name, by
 * the shared rules), against the server's limit when one is shown. Null for an empty box.
 */
export function postCheck(text: string, limit: { server: string; maxCharacters: number } | null): { words: string; over: boolean } | null {
  if (text.trim() === '') return null;
  const used = countText('mastodon', text);
  if (!limit) return { words: `${characters(used)}. Look up a Mastodon server to see if it fits.`, over: false };
  const over = overLimit('mastodon', text, limit.maxCharacters);
  const of = `${number(used)} of ${characters(limit.maxCharacters)}.`;
  if (over > 0) return { words: `${of} Cut ${characters(over)} to post it on ${limit.server}.`, over: true };
  return { words: `${of} It fits on ${limit.server}.`, over: false };
}

/** The line under the field, if any, and whether it is a problem (read at once). A result is drawn on its own. */
export function lookupLine(state: LookupState): { words: string; problem: boolean } | null {
  switch (state.kind) {
    case 'ready':
    case 'looking':
    case 'found':
      return null;
    case 'empty':
      return { words: MASTODON_TOOL_WORDS.empty, problem: true };
    case 'refused':
      return { words: state.sentence, problem: true };
    case 'failed':
      return { words: MASTODON_TOOL_WORDS.failed, problem: true };
  }
}

/**
 * A shared lookup: the page's address ends with `#server={name}`. After `#`, so the name never reaches a server's
 * log or the site's analytics (lib/site-analytics.ts keeps only the page's path).
 */
export function hashOf(server: string): string {
  return `#server=${encodeURIComponent(server)}`;
}

/** The server named after `#server=`, or null. */
export function serverInHash(hash: string): string | null {
  const match = /^#server=([^&]*)$/.exec(hash);
  if (!match) return null;
  let server: string;
  try {
    server = decodeURIComponent(match[1]!).trim();
  } catch {
    return null;
  }
  return server !== '' && server.length <= MASTODON_LOOKUP_MAX ? server : null;
}

/** A date the page shows, from an ISO time: "December 9, 2026", or "Dec 9, 2026" in short (UTC). */
export function dayWords(iso: string, short = false): string {
  return new Date(iso).toLocaleDateString('en-US', { month: short ? 'short' : 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** The lookup the page shows filled in before anyone types: the listed server with the longest limit, so it shows why the tool exists. */
export function exampleOf(servers: readonly ListedMastodonServer[]): ListedMastodonServer | null {
  return [...servers].sort((a, b) => b.maxCharacters - a.maxCharacters || a.server.localeCompare(b.server))[0] ?? null;
}

/**
 * The listed servers, read from the API when the page is drawn: with the proxy's secret, as the build's own check
 * does (next.config.ts). A copy without public pages (no `SITE_HOST`: CI, a self-hosted copy) never asks, so its API
 * never reads a Mastodon server for this page. When the API does
 * not answer well, the build draws the page with no list; a later redraw throws instead, so Next keeps the last page
 * it drew, list and all, and tries again on the next visit.
 */
export async function readListedServers(env: Record<string, string | undefined> = process.env, send: typeof fetch = fetch): Promise<ListedMastodonServer[]> {
  // The same API the proxy calls (app/api/[[...path]]/route.ts): `API_URL`, or the local one in development.
  const api = env.API_URL ?? (env.NODE_ENV === 'development' ? 'http://localhost:3000' : undefined);
  if (!api || !env.SITE_HOST) return [];
  const headers: Record<string, string> = {};
  if (env.PROXY_SECRET) headers['x-builtiz-proxy-secret'] = env.PROXY_SECRET;
  let servers: ListedMastodonServer[] | null = null;
  try {
    const response = await send(new URL(LISTED_SERVERS_PATH, api), { headers, signal: AbortSignal.timeout(5_000), next: { revalidate: LISTED_REDRAW_SECONDS } } as RequestInit);
    const body: unknown = await response.json().catch(() => null);
    if (response.ok && isListedMastodonServers(body)) servers = body.servers;
  } catch {
    // Counted below, the same as an answer that is not the list.
  }
  if (servers) return servers;
  // At build, and on a local copy, there is no earlier page to keep: the page is drawn without the list.
  if (env.NEXT_PHASE === 'phase-production-build' || env.NODE_ENV === 'development') return [];
  throw new Error(`The API did not answer ${LISTED_SERVERS_PATH} with the list, so the last page drawn stays.`);
}
