import { ASSISTANT_SIGN_IN_MINUTES, ON_THIS_COMPUTER } from '@builtiz/contracts';
import { reportAssistantConnected, reportAssistantsDisconnected } from './analytics-events.js';
import { assistantPostsToday } from './assistant-posting.js';
import {
  accounts,
  assistants,
  assistantSocialAccounts,
  authDeviceCodes,
  authOauthAccessTokens,
  authOneTimeCodes,
  authOauthClients,
  authOauthConsents,
  authOauthRefreshTokens,
  authUsers,
  inTransaction,
  memberships,
  socialAccounts,
  type Database,
} from '@builtiz/db';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { ASSISTANT_SCOPES, COMMAND_LINE_CLIENT_ID, DEVICE_CODE_GRANT, scopesFor } from './sign-in/assistant-sign-in.js';
import type { SignInConfig } from './sign-in/config.js';
import { emails, type Mailer } from './sign-in/mailer.js';

/**
 * AI assistants: the one place that says what an assistant a person allowed may do (docs/architecture.md, "AI
 * assistants"). Every way in (the MCP server, later the command-line tool and the plugin) goes through here, and
 * none trusts the assistant's token beyond who it is: the row is read on every call, so Disconnect and a change in
 * Settings take effect at the assistant's next call.
 */

/** The longest name kept for an assistant. An app's own name can be anything; this is what fits a row in Settings. */
export const ASSISTANT_NAME_MAX = 100;

/**
 * Whether the assistant's app may hold a key from this Allow: marked connected, it called Builtiz, or it holds a live
 * token made since its row. Only the worker's sweep and Allow read this, so that a row whose key Builtiz did not mark
 * (an API from before `connected_at`, or a mark that failed) is never deleted or restarted under a working app. Settings
 * reads `connected_at` alone. An earlier connection's tokens do not count: Disconnect and a password change revoke its
 * refresh tokens, and its access tokens were made before the row (more than the few seconds of slack below, unless the
 * person allowed it again within seconds of its last token).
 *
 * The library stamps a token in whole seconds from the API's clock, and the row has the database's milliseconds, so a
 * token collected in the same second as Allow reads as older than its row: tokens are compared from the row's second,
 * less `TOKEN_CLOCK_SLACK` for an API clock a little behind the database's (found by the review of 9 Dec).
 */
// Written with the table's name: inside a select, update or delete on one table the query builder leaves it out, and a
// bare "client_id" in the subqueries would then be the token's own column, matching every token.
const TOKEN_CLOCK_SLACK_SECONDS = 5;
const madeSinceAllow = (alias: 't' | 'r') =>
  sql.raw(`${alias}.client_id = "assistants"."client_id" and ${alias}.user_id = "assistants"."user_id" and ${alias}.revoked_at is null
    and ${alias}.created_at >= date_trunc('second', "assistants"."created_at") - interval '${TOKEN_CLOCK_SLACK_SECONDS} seconds'`);

/** The same rule for a key in hand: whether it was made before its row's Allow (its `iat`, in seconds), past the slack. */
export function madeBeforeAllow(issuedAt: unknown, allowedAt: Date): boolean {
  if (typeof issuedAt !== 'number') return true;
  return issuedAt < Math.floor(allowedAt.getTime() / 1000) - TOKEN_CLOCK_SLACK_SECONDS;
}
const mayHoldKey = sql<boolean>`("assistants"."connected_at" is not null or "assistants"."last_used_at" is not null
  or exists (select 1 from ${authOauthAccessTokens} t where ${madeSinceAllow('t')})
  or exists (select 1 from ${authOauthRefreshTokens} r where ${madeSinceAllow('r')}))`;

/** An assistant as Builtiz answers it: its own written shape, never the row (packages/contracts `Assistant`). */
export interface AssistantView {
  id: string;
  name: string;
  /** Where its sign-in came from, shown beside the name so a look-alike name is visible. */
  address: string;
  canPost: boolean;
  canReadSavedContent?: boolean;
  socialAccountIds: string[];
  /** When its app first collected a key after Allow. Only connected assistants are answered. */
  connectedAt: string;
  /** When it last called Builtiz, to within an hour, or null if it has not yet. */
  lastUsedAt: string | null;
  /** Posts the account's assistants, all together, scheduled or posted today. */
  postsToday: number;
  /** Social accounts it may post to that are disconnected now; reconnecting one lets it post there again. */
  disconnectedSocialAccounts: number;
}

/** The live assistant a token speaks for, or nothing: disconnected, or never allowed on this person's account. */
export interface LiveAssistant {
  id: string;
  accountId: string;
  userId: string;
  name: string;
  canPost: boolean;
  canReadSavedContent?: boolean;
  /** False when Builtiz has not yet marked its app connected (its key was given before the mark, or the mark failed). */
  connected: boolean;
}

/**
 * The assistant a verified token speaks for. A token says who the person is (`sub`) and which app it was given to
 * (`azp`); the answer is the live row for that app on that person's account. One indexed read; at most once an
 * hour it also writes when, so Settings can say when it was last used.
 *
 * A row its app has not yet connected answers only a key made since its Allow (`issuedAt`, the token's `iat`). An older
 * key is from an earlier connection, disconnected since and still within its 15 minutes: it must not mark this Allow
 * connected, email the person or keep the row from the sweep (reviews, 9 Dec). A connected row answers a second
 * computer's key, which survives the person allowing the same app again.
 *
 * No row answers a key made before the app was last disconnected on this account (Disconnect, or a password change):
 * such a key cannot be taken back and lives 15 minutes, so without this it would speak for the next Allow of the same
 * app, with what that Allow permits (audit, 13 Dec). A key's time is in whole seconds from the API's clock, which may
 * run a little ahead of the database's, so a key made in the Disconnect's own second or the few after it
 * (`TOKEN_CLOCK_SLACK`) is refused too: an app renewing its key every second would otherwise hold one that passes
 * (review, 13 Dec). The cost: an app allowed again and connected within those seconds waits for its next renewal.
 */
export async function liveAssistant(db: Database, userId: string, clientId: string, issuedAt: unknown): Promise<LiveAssistant | undefined> {
  const [row] = await db
    .select({
      id: assistants.id,
      accountId: assistants.accountId,
      userId: assistants.userId,
      name: assistants.name,
      canPost: assistants.canPost,
      canReadSavedContent: assistants.canReadSavedContent,
      connectedAt: assistants.connectedAt,
      allowedAt: assistants.createdAt,
      // Written with the table's name, as `madeSinceAllow` is: the second of this app's last disconnect on the account.
      disconnectedSecond: sql<string | null>`(select floor(extract(epoch from max(earlier.disconnected_at)))::text from "assistants" earlier
        where earlier.account_id = "assistants"."account_id" and earlier.client_id = "assistants"."client_id" and earlier.disconnected_at is not null)`,
    })
    .from(assistants)
    .innerJoin(memberships, and(eq(memberships.accountId, assistants.accountId), eq(memberships.userId, userId)))
    .where(and(eq(assistants.clientId, clientId), isNull(assistants.disconnectedAt)));
  if (!row) return undefined;
  if (row.disconnectedSecond !== null && (typeof issuedAt !== 'number' || issuedAt <= Number(row.disconnectedSecond) + TOKEN_CLOCK_SLACK_SECONDS)) return undefined;
  // Whether or not the row is marked connected (review, 13 Dec): a key from an earlier Allow whose row is gone has no
  // disconnect to be compared with, and would work again once the new connection's own key had marked the row.
  if (madeBeforeAllow(issuedAt, row.allowedAt)) return undefined;
  await db
    .update(assistants)
    .set({ lastUsedAt: sql`now()` })
    .where(and(eq(assistants.id, row.id), sql`(${assistants.lastUsedAt} is null or ${assistants.lastUsedAt} < now() - interval '1 hour')`));
  return { id: row.id, accountId: row.accountId, userId: row.userId, name: row.name, canPost: row.canPost, canReadSavedContent: row.canReadSavedContent, connected: row.connectedAt !== null };
}

/** Whether an assistant of this app is on the person's account now, connected or still collecting its first key. */
export async function hasLiveAssistant(db: Database, userId: string, clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: assistants.id })
    .from(assistants)
    .innerJoin(memberships, and(eq(memberships.accountId, assistants.accountId), eq(memberships.userId, userId)))
    .where(and(eq(assistants.clientId, clientId), isNull(assistants.disconnectedAt)))
    .limit(1);
  return row !== undefined;
}

/** What `markConnected` needs to tell the person: the mailer, and where Settings is. */
export interface ConnectedNoticeDeps {
  db: Database;
  mailer: Mailer;
  config: Pick<SignInConfig, 'appUrl' | 'mail'>;
  /** Where a mail failure is written. */
  log?: (line: string) => void;
}

/**
 * Marks an assistant connected the first time its app holds a key after Allow (Register, 9 Dec, 19): the token route's
 * hook calls this when the app exchanges its code, and the MCP server at a call whose row is not yet marked (a key from
 * an older API, or a mark that failed). One conditional update, so of calls that meet, one marks it; only that one
 * emails the person who allowed it and counts it. A row of another app, a disconnected one, or one already marked
 * changes nothing. Answers whether this call marked it. The email is not waited for.
 */
export async function markConnected(deps: ConnectedNoticeDeps, userId: string, clientId: string): Promise<boolean> {
  const { db } = deps;
  const people = db.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
  // One row today (a person is a member of one account); each marked row is told, should that change.
  const rows = await db
    .update(assistants)
    .set({ connectedAt: sql`now()` })
    .where(and(eq(assistants.clientId, clientId), inArray(assistants.accountId, people), isNull(assistants.disconnectedAt), isNull(assistants.connectedAt)))
    .returning({
      id: assistants.id,
      accountId: assistants.accountId,
      name: assistants.name,
      address: assistants.clientAddress,
      canPost: assistants.canPost,
      // Who allowed it, who is told: written with the table's name (see `madeSinceAllow`).
      email: sql<string | null>`(select u.email from ${authUsers} u where u.id = "assistants"."user_id")`,
    });
  for (const marked of rows) {
    reportAssistantConnected(db, marked.accountId, { id: marked.id, name: marked.name, canPost: marked.canPost });
    if (deps.config.mail && marked.email) {
      const email = emails.assistantConnected(marked.email, { name: marked.name, address: marked.address, canPost: marked.canPost, settingsLink: `${deps.config.appUrl}/settings#ai-assistants` });
      void deps.mailer.send(email).catch(() => deps.log?.(`[api] An email could not be sent: ${email.subject}`));
    }
  }
  return rows.length > 0;
}

/** The app that asks to be let in, as the permission screen shows it. */
export interface AssistantClient {
  clientId: string;
  name: string;
  address: string;
}

/**
 * The app behind a sign-in request. Its name is its own claim, so the address beside it is where the code goes: the
 * return address in this very request (signed, and matched by the library to the app's registered ones, a port on
 * 127.0.0.1 aside), never another one the app registered (it could list claude.ai first and send the code elsewhere).
 * An app on the person's computer (127.0.0.1, or its own scheme such as `cursor://`) is said in those words, since
 * the rest of such an address is the app's to choose. A described app's return addresses are kept on its host
 * (`originBoundFields` in auth.ts), so for it the two agree.
 */
export async function assistantClient(db: Database, clientId: string, redirectUri: string): Promise<AssistantClient | 'unsafe_return' | undefined> {
  const [row] = await db
    .select({ clientId: authOauthClients.clientId, name: authOauthClients.name, redirectUris: authOauthClients.redirectUris, disabled: authOauthClients.disabled })
    .from(authOauthClients)
    .where(eq(authOauthClients.clientId, clientId));
  if (!row || row.disabled) return undefined;
  const address = addressOf(redirectUri);
  if (address === undefined) return 'unsafe_return';
  // The app's own name, unless it could pass for something else; then its address, or a plain name. Claude Code
  // names an app after the name the person gave the server ("Claude Code (builtiz)"): that closing part is dropped.
  const own = cleanName(row.name)
    .replace(/\s*\(\s*builtiz\s*\)\s*$/i, '')
    .replace(/[\s\-–—:·,]+$/, '');
  const name = (own && trustworthyName(own) ? own : '') || (address.startsWith('an app ') ? '' : address) || 'this AI assistant';
  return { clientId: row.clientId, name, address };
}

/**
 * Where a return address leads, as a person can read it, or nothing when Builtiz will not send a code there: an https
 * host; "an app on this computer" for 127.0.0.1, localhost or [::1] (http or https); an app's own link only in a form that cannot reach another
 * computer. Any other scheme is refused: too many open a browser or fetch from the network (`googlechrome://`,
 * `webcal://`), so only an allowlist holds.
 *   - The private-use form of RFC 8252 (a reverse-domain scheme with no host, `com.example.app:/callback`).
 *   - A few apps' own schemes with a host, by name (`APP_SCHEMES`: Cursor's `cursor://anysphere.cursor-mcp/…`).
 */
export function addressOf(redirectUri: string): string | undefined {
  const web = webOf(redirectUri);
  if (web) {
    if (/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(web.host)) return ON_THIS_COMPUTER;
    // Plain http only to this computer: anywhere else, the code could be read on its way.
    return web.secure ? web.host : undefined;
  }
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return undefined;
  }
  const scheme = url.protocol.replace(/:$/, '').toLowerCase();
  const privateUse = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(scheme) && scheme.length <= 100 && url.host === '' && !redirectUri.slice(scheme.length + 1).startsWith('//');
  const named = APP_SCHEMES.get(scheme);
  if (!privateUse && !(named && url.host === named)) return undefined;
  return `${ON_THIS_COMPUTER} that opens ${scheme}: links`;
}

/** Apps' own schemes that carry a host, allowed by name with the one host checked for each (Cursor's sign-in return). */
const APP_SCHEMES = new Map([['cursor', 'anysphere.cursor-mcp']]);

/**
 * Whether every return address an app registers is one Builtiz sends codes to. An app may name several places (VS
 * Code: this computer and vscode.dev); each sign-in through another place than the one allowed asks again
 * (`samePlaceAsAllowed`).
 */
export function allPlacesAllowed(redirectUris: readonly string[]): boolean {
  return redirectUris.length > 0 && redirectUris.every((uri) => addressOf(uri) !== undefined);
}

/**
 * Whether an app already connected on this person's account is signing in again through the place the person saw
 * and allowed. When it is not, the permission screen must show again (`prompt=consent`).
 */
export async function samePlaceAsAllowed(db: Database, userId: string, clientId: string, redirectUri: string): Promise<boolean> {
  const [live] = await db
    .select({ address: assistants.clientAddress })
    .from(assistants)
    .innerJoin(memberships, and(eq(memberships.accountId, assistants.accountId), eq(memberships.userId, userId)))
    // The person who allowed it: another member who allowed another place does not speak for this one.
    .where(and(eq(assistants.clientId, clientId), eq(assistants.userId, userId), isNull(assistants.disconnectedAt)));
  return !live || live.address === addressOf(redirectUri);
}

function webOf(value: string): { host: string; secure: boolean } | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return { host: url.host, secure: url.protocol === 'https:' };
  } catch {
    return undefined;
  }
}

/** Latin letters outside ASCII that accents do not explain, read as the ASCII letter they pass for. */
const LATIN_FOLD: Record<string, string> = { ł: 'l', ƚ: 'l', ǀ: 'l', ı: 'i', ɨ: 'i', ø: 'o', đ: 'd', ð: 'd', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ƀ: 'b', ŧ: 't', ʉ: 'u', ƶ: 'z', ħ: 'h' };
/** Cyrillic and Greek letters that pass for Latin ones. */
const SCRIPT_FOLD: Record<string, string> = { а: 'a', в: 'b', е: 'e', з: 'z', і: 'i', ї: 'i', ј: 'j', к: 'k', л: 'l', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ь: 'b', β: 'b', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ζ: 'z' };
/** Scripts a name may be written in, alone; Han and the two kana count as one, as Japanese mixes them. */
const SCRIPTS: Array<[string, RegExp]> = [
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['greek', /\p{Script=Greek}/u],
  ['cjk', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u],
  ['hangul', /\p{Script=Hangul}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['thai', /\p{Script=Thai}/u],
];

/**
 * Whether an app's name can be shown as it is. It must be made only of letters of one allowed script (Latin read
 * through accents and `LATIN_FOLD`), ASCII digits, spaces and plain ASCII punctuation; it must not read as Builtiz
 * once look-alikes are folded; and it must not hold an address or the " · " the screens put between a name and its
 * address. Anything else falls back to the address, which is always shown beside the name.
 */
export function trustworthyName(raw: string): boolean {
  const name = [...raw].slice(0, 200).join('');
  const plain = name.normalize('NFKC');
  // A mark that encloses, or that sits on anything but a letter, changes how the name reads (a dot over a space
  // passes for " · "): the name is judged as stripped, so it must read as it is shown.
  if (/\p{Me}|(^|[^\p{L}\p{M}])\p{M}/u.test(plain.normalize('NFC'))) return false;
  const stripped = plain.normalize('NFKD').replace(/\p{M}/gu, '');
  const scripts = new Set<string>();
  let read = '';
  for (const c of stripped) {
    if (/[A-Za-z0-9 '\-_.,:;()&+/!?#’–—\[\]%]/.test(c)) {
      if (/[A-Za-z]/.test(c)) scripts.add('latin');
      read += c.toLowerCase();
      continue;
    }
    const lower = c.toLowerCase();
    if (LATIN_FOLD[lower]) {
      scripts.add('latin');
      read += LATIN_FOLD[lower];
      continue;
    }
    const script = SCRIPTS.find(([, test]) => test.test(c))?.[0];
    // A symbol, another script's digit, or a script not on the list: not shown.
    if (!script || script === 'latin') return false;
    scripts.add(script);
    read += SCRIPT_FOLD[lower] ?? '';
  }
  if (scripts.size > 1) return false;
  // Never Builtiz, however spaced, with digits or marks for letters.
  const letters = read
    .replace(/13/g, 'b')
    .replace(/8/g, 'b')
    .replace(/2/g, 'z')
    .replace(/[1!:;/]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[^a-z]/g, '');
  if (/bu[il][il]t[il]z/.test(letters)) return false;
  // Anything shaped like an address, or like the "name · address" the screens print.
  if (/:\/\/|@|on this computer|localhost|\d+\.\d+\.\d+\.\d+/i.test(plain)) return false;
  if (/[\p{L}\p{N}-]{1,64}[.\u3002\uff0e\uff61\u2024](ai|com|net|org|io|dev|app|co|so|sh|xyz|me|example|test)\b/iu.test(plain)) return false;
  return true;
}

/** An app's own name, on one line, without characters that hide or reorder text, cut to fit. */
export function cleanName(name: string | null | undefined): string {
  const plain = (name ?? '')
    // Control characters, and the ones that change the direction of text or hide (a name must read as it is).
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...plain].slice(0, ASSISTANT_NAME_MAX).join('');
}

export type AllowRefusal = 'unknown_social_account';

class ConsentDestinationChanged extends Error {}

type ConsentAccess = Pick<AssistantView, 'id' | 'name' | 'address' | 'canPost' | 'canReadSavedContent' | 'socialAccountIds'>;

export type ConsentReview = {
  version: string;
  access: ConsentAccess | null;
};

/** The latest connection lifecycle for this app, including an uncollected or disconnected one. */
async function consentVersion(db: Database, accountId: string, clientId: string): Promise<string> {
  const [latest] = await db
    .select({ id: assistants.id, connectedAt: assistants.connectedAt, disconnectedAt: assistants.disconnectedAt, revision: sql<string>`"assistants".xmin::text` })
    .from(assistants)
    .where(and(eq(assistants.accountId, accountId), eq(assistants.clientId, clientId)))
    .orderBy(desc(assistants.createdAt), desc(assistants.id))
    .limit(1);
  if (!latest) return 'new';
  const state = latest.disconnectedAt ? 'ended' : latest.connectedAt ? 'active' : 'pending';
  return state === 'pending' ? `${state}:${latest.id}:${latest.revision}` : `${state}:${latest.id}`;
}

export async function describeAssistantAccess(db: Database, accountId: string, clientId: string) {
  const accessVersion = await consentVersion(db, accountId, clientId);
  const connected = await connectedAssistant(db, accountId, clientId);
  return { accountId, accessVersion, connected: connected ?? null };
}

function sameConsentAccess(current: ConsentAccess | undefined, expected: ConsentAccess | null): boolean {
  if (!current || !expected) return !current && expected === null;
  const ids = new Set(expected.socialAccountIds);
  return current.id === expected.id && current.name === expected.name && current.address === expected.address &&
    current.canPost === expected.canPost &&
    (current.canReadSavedContent ?? false) === (expected.canReadSavedContent ?? false) && current.socialAccountIds.length === ids.size &&
    current.socialAccountIds.every((id) => ids.has(id));
}


/**
 * Allows an assistant on an account, or changes what an assistant already allowed may do. One live row per account
 * and app: allowing the same app again updates it, never adds a second. The social accounts must be this account's
 * and connected or waiting to be reconnected; anything else refuses the whole change. A new row is not connected yet:
 * its app connects when it collects its key (`markConnected`). Answers whether a connected assistant may now do more
 * than before, which applies at once, since the row is the setting.
 */
export async function allowAssistant(
  db: Database,
  input: {
    accountId: string;
    userId: string;
    client: AssistantClient;
    canPost: boolean;
    socialAccountIds: string[];
    assistantPostEmails?: boolean;
    review: ConsentReview;
    /** A drafts-only browser sign-in cannot edit posting settings shared by other sign-ins. */
    keepPostingAccess?: boolean;
    /** Both browser consent and device approval write on this transaction. */
    claim: (tx: Database) => Promise<boolean>;
  },
): Promise<{ id: string; widened: boolean; wasConnected: boolean } | AllowRefusal | 'request_ended' | 'access_changed'> {
  const selected = [...new Set(input.socialAccountIds)];
  return inTransaction(db, async ({ db: tx }): Promise<{ id: string; widened: boolean; wasConnected: boolean } | AllowRefusal | 'request_ended' | 'access_changed'> => {
    // Two Allows at the same moment (a double press) meet here: one waits for the other, then updates its row.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`builtiz.assistant:${input.accountId}:${input.client.clientId}`}))`);
    const [live] = await tx
      .select({ id: assistants.id, canPost: assistants.canPost, address: assistants.clientAddress, connected: sql<boolean>`${assistants.connectedAt} is not null` })
      .from(assistants)
      .where(and(eq(assistants.accountId, input.accountId), eq(assistants.clientId, input.client.clientId), isNull(assistants.disconnectedAt)))
      .for('update');
    const database = tx as unknown as Database;
    const version = await consentVersion(database, input.accountId, input.client.clientId);
    const [current] = live?.connected ? await listAssistants(database, input.accountId, live.id) : [];
    if (version !== input.review.version || !sameConsentAccess(current, input.review.access)) return 'access_changed';
    if (input.keepPostingAccess) {
      const saved = current?.socialAccountIds ?? [];
      if (input.canPost !== (current?.canPost ?? false) || selected.length !== saved.length ||
          saved.some((id) => !selected.includes(id))) return 'access_changed';
    }
    // Only a connected grant can be kept. An uncollected Allow must start over, with no posting access.
    const keepDestinations = !!input.keepPostingAccess && !!current;
    if (!(await ownedDestinations(database, input.accountId, selected))) return 'unknown_social_account';
    if (!(await input.claim(database))) return 'request_ended';
    // Recheck after claim as well. A failure must roll back any OAuth consent, code or approval written.
    const destinations = await ownedDestinations(database, input.accountId, selected);
    if (!destinations) throw new ConsentDestinationChanged();
    const wanted = destinations.filter(({ network }) => network !== 'tiktok').map(({ id }) => id);
    // A connected assistant allowed to do more than before (posting, or posting to a social account it could not use),
    // or through another place: told to the person at once. One whose app has not yet connected is told when it does.
    const before = live ? (await tx.select({ id: assistantSocialAccounts.socialAccountId }).from(assistantSocialAccounts).where(eq(assistantSocialAccounts.assistantId, live.id))).map((row) => row.id) : [];
    const widened = Boolean(live?.connected) && ((input.canPost && !live!.canPost) || live!.address !== input.client.address || (input.canPost && wanted.some((id) => !before.includes(id))));
    let id: string;
    if (live) {
      id = live.id;
      // An app that never collected its sign-in starts again from this Allow: its new code has the full time.
      const allowedAt = sql`case when ${mayHoldKey} then "assistants"."created_at" else now() end`;
      // Every explicit Allow starts optional saved-content access off. Migration 0056 also enforces this
      // for older writers that set created_at without the saved-content column. Keep created_at in this update
      // even when allowedAt is unchanged. Ordinary token renewal does not use this path.
      await tx
        .update(assistants)
        .set({ canPost: input.canPost, canReadSavedContent: false, name: input.client.name, clientAddress: input.client.address, userId: input.userId, createdAt: allowedAt })
        .where(eq(assistants.id, id));
      // Keep disconnected destinations too. They are absent from the review and cannot be used.
      if (!keepDestinations) await tx.delete(assistantSocialAccounts).where(eq(assistantSocialAccounts.assistantId, id));
    } else {
      const [made] = await tx
        .insert(assistants)
        .values({ accountId: input.accountId, userId: input.userId, clientId: input.client.clientId, name: input.client.name, clientAddress: input.client.address, canPost: input.canPost })
        .returning({ id: assistants.id });
      id = made!.id;
      // A new connection starts with no refresh token of an earlier one (review, 13 Dec): a renewal in flight at the
      // Disconnect can write its next token after the Disconnect revoked the rest, and that token would come back to
      // life here. Deleted, the revoked ones too, never marked: the library reads a revoked token sent again as a
      // stolen one and deletes every token of that person and app, the new connection's with them. This Allow's own
      // tokens are made after it, when the app collects its code.
      await tx
        .delete(authOauthRefreshTokens)
        .where(
          and(
            eq(authOauthRefreshTokens.clientId, input.client.clientId),
            inArray(authOauthRefreshTokens.userId, tx.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.accountId, input.accountId))),
          ),
        );
    }
    if (!keepDestinations && wanted.length > 0) await tx.insert(assistantSocialAccounts).values(wanted.map((socialAccountId) => ({ assistantId: id, socialAccountId })));
    // The screen's email box is the account's setting, kept with the yes or not at all.
    if (input.assistantPostEmails !== undefined) await tx.update(accounts).set({ assistantPostEmails: input.assistantPostEmails }).where(eq(accounts.id, input.accountId));
    return { id, widened, wasConnected: Boolean(live?.connected) };
  }).catch((error: unknown) => {
    if (error instanceof ConsentDestinationChanged) return 'unknown_social_account';
    throw error;
  });
}

/** The selected social accounts, if all belong to this account and can be used or reconnected. */
async function ownedDestinations(db: Database, accountId: string, ids: string[]) {
  if (ids.length === 0) return [];
  if (ids.some((id) => !UUID.test(id))) return undefined;
  const rows = await db
    .select({ id: socialAccounts.id, network: socialAccounts.network })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, ids), ne(socialAccounts.status, 'disconnected')));
  return rows.length === ids.length ? rows : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The account's connected assistants, newest first, as Settings lists them, or the one named. An assistant whose app has
 * not yet collected its key is not connected and is never answered: it can do nothing yet, and the worker deletes it
 * once its code has run out (`forgetUnfinishedSignIns`).
 */
export async function listAssistants(db: Database, accountId: string, onlyId?: string): Promise<AssistantView[]> {
  const rows = await db
    .select({
      id: assistants.id,
      name: assistants.name,
      address: assistants.clientAddress,
      canPost: assistants.canPost,
      canReadSavedContent: assistants.canReadSavedContent,
      connectedAt: assistants.connectedAt,
      lastUsedAt: assistants.lastUsedAt,
      // A social account disconnected since is not one it can post to, so it is not answered (nor sent back).
      socialAccountIds: sql<string[]>`coalesce(array(select x.social_account_id::text from assistant_social_accounts x join social_accounts s on s.id = x.social_account_id where x.assistant_id = "assistants"."id" and s.status <> 'disconnected' order by x.created_at, x.social_account_id), '{}')`,
      disconnectedSocialAccounts: sql<number>`(select count(*)::int from assistant_social_accounts x join social_accounts s on s.id = x.social_account_id where x.assistant_id = "assistants"."id" and s.status = 'disconnected')`,
    })
    .from(assistants)
    .where(and(eq(assistants.accountId, accountId), isNull(assistants.disconnectedAt), isNotNull(assistants.connectedAt), onlyId ? eq(assistants.id, onlyId) : undefined))
    .orderBy(desc(assistants.connectedAt), asc(assistants.id));
  const postsToday = rows.length > 0 ? await assistantPostsToday(db, accountId) : 0;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    canPost: row.canPost,
    canReadSavedContent: row.canReadSavedContent,
    socialAccountIds: row.socialAccountIds,
    connectedAt: row.connectedAt!.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    postsToday,
    disconnectedSocialAccounts: Number(row.disconnectedSocialAccounts),
  }));
}

/** The assistant connected on the account for one app, if any. One whose app has not yet collected its key is not. */
export async function connectedAssistant(db: Database, accountId: string, clientId: string): Promise<AssistantView | undefined> {
  const [live] = await db
    .select({ id: assistants.id })
    .from(assistants)
    .where(and(eq(assistants.accountId, accountId), eq(assistants.clientId, clientId), isNull(assistants.disconnectedAt), isNotNull(assistants.connectedAt)));
  if (!live) return undefined;
  const [view] = await listAssistants(db, accountId, live.id);
  return view;
}

/** Changes what a connected assistant may do. Another account's, a disconnected one, or one not yet connected answers nothing. */
export async function changeAssistant(
  db: Database,
  accountId: string,
  id: string,
  change: { canPost?: boolean; canReadSavedContent?: boolean; socialAccountIds?: string[]; expectedAccess?: Pick<AssistantView, 'canPost' | 'canReadSavedContent' | 'socialAccountIds' | 'address' | 'name'> },
): Promise<AssistantView | AllowRefusal | 'access_changed' | undefined> {
  if (!UUID.test(id)) return undefined;
  return inTransaction(db, async ({ db: tx }) => {
    const [live] = await tx
      .select({ id: assistants.id })
      .from(assistants)
      .where(and(eq(assistants.id, id), eq(assistants.accountId, accountId), isNull(assistants.disconnectedAt), isNotNull(assistants.connectedAt)))
      .for('update');
    if (!live) return undefined;
    // The new permission must be explicitly reviewed, never inferred from an old posting grant.
    if (change.canReadSavedContent !== undefined && change.expectedAccess?.canReadSavedContent === undefined) return 'access_changed';
    // Compare the same visible accounts as Settings after locking the assistant. An older
    // dialog must never re-grant an account removed by another tab.
    if (change.expectedAccess) {
      const [current] = await listAssistants(tx as unknown as Database, accountId, id);
      const expected = new Set(change.expectedAccess.socialAccountIds);
      if (!current || current.address !== change.expectedAccess.address || current.name !== change.expectedAccess.name ||
          current.canPost !== change.expectedAccess.canPost ||
          (change.expectedAccess.canReadSavedContent !== undefined && current.canReadSavedContent !== change.expectedAccess.canReadSavedContent) ||
          current.socialAccountIds.length !== expected.size ||
          current.socialAccountIds.some((account) => !expected.has(account))) return 'access_changed';
    }
    if (change.socialAccountIds) {
      const destinations = await ownedDestinations(tx as unknown as Database, accountId, [...new Set(change.socialAccountIds)]);
      if (!destinations) return 'unknown_social_account';
      // The dialog does not list disconnected destinations. Preserve their existing
      // selection on a posting edit, but never restore them when enabling posting anew.
      const keepHidden = change.expectedAccess?.canPost && change.canPost !== false;
      const prior = keepHidden ? change.expectedAccess!.socialAccountIds : [];
      // Old clients may still include every destination. Keep an existing TikTok selection only on a posting edit.
      const wanted = destinations.filter(({ id, network }) => network !== 'tiktok' || prior.includes(id)).map(({ id }) => id);
      const removed = prior.filter((account) => !wanted.includes(account));
      const added = wanted.filter((account) => !prior.includes(account));
      if (!keepHidden || removed.length) {
        await tx.delete(assistantSocialAccounts).where(and(
          eq(assistantSocialAccounts.assistantId, id),
          keepHidden ? inArray(assistantSocialAccounts.socialAccountId, removed) : undefined,
        ));
      }
      if (added.length) await tx.insert(assistantSocialAccounts).values(added.map((socialAccountId) => ({ assistantId: id, socialAccountId })));
    }
    if (change.canPost !== undefined || change.canReadSavedContent !== undefined) {
      await tx.update(assistants).set({
        ...(change.canPost !== undefined ? { canPost: change.canPost } : {}),
        ...(change.canReadSavedContent !== undefined ? { canReadSavedContent: change.canReadSavedContent } : {}),
      }).where(eq(assistants.id, id));
    }
    const [view] = await listAssistants(tx as unknown as Database, accountId, id);
    return view;
  });
}

/**
 * Disconnects one assistant: its row is marked at once, so its next call is refused whatever its token says; its
 * refresh tokens are revoked, so it cannot get a new one; and the person's yes to the app is forgotten, so
 * connecting it again shows the permission screen. False when it is not this account's, is already disconnected, or
 * is not yet connected (Settings never shows it).
 */
export async function disconnectAssistant(db: Database, accountId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const gone = await inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx
      .update(assistants)
      .set({ disconnectedAt: sql`now()` })
      .where(and(eq(assistants.id, id), eq(assistants.accountId, accountId), isNull(assistants.disconnectedAt), isNotNull(assistants.connectedAt)))
      .returning({ id: assistants.id, clientId: assistants.clientId, name: assistants.name, disconnectedAt: assistants.disconnectedAt });
    if (!row) return undefined;
    await forgetSignIn(tx as unknown as Database, accountId, row.clientId);
    return row;
  });
  if (!gone) return false;
  reportAssistantsDisconnected(db, accountId, [gone]);
  return true;
}

/**
 * Disconnects every assistant on the person's account, also one whose app has not yet collected its key (so it never
 * will). Run when the password is changed or reset, as the person's other devices are signed out then: an assistant
 * someone else connected does not outlive a new password. Answers how many were connected, as the email says.
 */
export async function disconnectEveryAssistant(db: Database, userId: string): Promise<number> {
  const done = await inTransaction(db, ({ db: tx }) => endEveryAssistantIn(tx as unknown as Database, userId));
  return reportEnded(db, done);
}

/** The assistants `endEveryAssistantIn` ended, for `reportEnded` once the transaction is committed. */
export type EndedAssistants = { accountId: string; gone: Array<{ id: string; clientId: string; name: string; disconnectedAt: Date | null; connected: boolean }> } | undefined;

/** Tells analytics which assistants ended; answers how many were connected. Run after the commit. */
export function reportEnded(db: Database, done: EndedAssistants): number {
  if (!done) return 0;
  reportAssistantsDisconnected(db, done.accountId, done.gone);
  return done.gone.length;
}

/** `disconnectEveryAssistant` inside a transaction the caller holds, so the assistants end with whatever else it does. */
export async function endEveryAssistantIn(tx: Database, userId: string): Promise<EndedAssistants> {
  {
    const [membership] = await tx.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
    if (!membership) return undefined;
    const gone = await tx
      .update(assistants)
      .set({ disconnectedAt: sql`now()` })
      .where(and(eq(assistants.accountId, membership.accountId), isNull(assistants.disconnectedAt)))
      .returning({ id: assistants.id, clientId: assistants.clientId, name: assistants.name, disconnectedAt: assistants.disconnectedAt, connected: sql<boolean>`${assistants.connectedAt} is not null` });
    for (const { clientId } of gone) await forgetSignIn(tx as unknown as Database, membership.accountId, clientId);
    // An app the person allowed whose row was already gone still holds the library's tokens and codes: those end too.
    await forgetPendingCodes(tx as unknown as Database, [userId]);
    await tx.update(authOauthRefreshTokens).set({ revoked: sql`now()` }).where(and(eq(authOauthRefreshTokens.userId, userId), isNull(authOauthRefreshTokens.revoked)));
    await tx.delete(authOauthConsents).where(eq(authOauthConsents.userId, userId));
    return { accountId: membership.accountId, gone: gone.filter((one) => one.connected) };
  }
}

/**
 * Takes back the library's yes for one app and person, and the tokens it gave since: run when Builtiz could not keep
 * its own row after Allow, so the app is asked again next time instead of skipping the screen into a refusal.
 */
export async function forgetYes(db: Database, userId: string, clientId: string, { keepTokens = false } = {}): Promise<void> {
  if (!keepTokens) await db
    .update(authOauthRefreshTokens)
    .set({ revoked: sql`now()` })
    .where(and(eq(authOauthRefreshTokens.clientId, clientId), eq(authOauthRefreshTokens.userId, userId), isNull(authOauthRefreshTokens.revoked)));
  await db.delete(authOauthConsents).where(and(eq(authOauthConsents.clientId, clientId), eq(authOauthConsents.userId, userId)));
}

/** Ends the library's hold for one app on an account's people: refresh tokens revoked, the yes forgotten, pending sign-in codes deleted. */
async function forgetSignIn(db: Database, accountId: string, clientId: string): Promise<void> {
  const people = db.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.accountId, accountId));
  const members = await db.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.accountId, accountId));
  await forgetPendingCodes(db, members.map((member) => member.userId), clientId);
  await db
    .update(authOauthRefreshTokens)
    .set({ revoked: sql`now()` })
    .where(and(eq(authOauthRefreshTokens.clientId, clientId), inArray(authOauthRefreshTokens.userId, people), isNull(authOauthRefreshTokens.revoked)));
  await db.delete(authOauthConsents).where(and(eq(authOauthConsents.clientId, clientId), inArray(authOauthConsents.userId, people)));
}

/**
 * Deletes the sign-in codes these people's apps have not collected yet: of one app, or of every app. A code lives 10
 * minutes and would otherwise become a key for the next Allow of the same app (audit, 13 Dec). The library keeps a
 * code as JSON text beside its other one-time codes, with whatever the app sent in it. It is read here and never by
 * the database, which refuses some JSON (a NUL) and would fail everyone's Disconnect on one such row (review, 13
 * Dec); a row that does not read is not a code Builtiz can name, and is left to end by itself.
 */
const CODE_START = '{"type":"authorization_code",';
async function forgetPendingCodes(db: Database, userIds: string[], clientId?: string): Promise<void> {
  if (userIds.length === 0) return;
  // A terminal's code allowed and not yet collected (`builtiz login`) ends the same way.
  await db.delete(authDeviceCodes).where(and(inArray(authDeviceCodes.userId, userIds), clientId === undefined ? undefined : eq(authDeviceCodes.oauthClientId, clientId)));
  const pending = await db
    .select({ id: authOneTimeCodes.id, value: authOneTimeCodes.value })
    .from(authOneTimeCodes)
    .where(sql`left(${authOneTimeCodes.value}, ${CODE_START.length}) = ${CODE_START}`);
  const theirs = pending.filter(({ value }) => {
    try {
      const code = JSON.parse(value) as { userId?: unknown; query?: { client_id?: unknown } };
      return typeof code.userId === 'string' && userIds.includes(code.userId) && (clientId === undefined || code.query?.client_id === clientId);
    } catch {
      return false;
    }
  });
  if (theirs.length > 0) await db.delete(authOneTimeCodes).where(inArray(authOneTimeCodes.id, theirs.map((code) => code.id)));
}

/**
 * Deletes the library's rows that can no longer do anything: refresh tokens a day past their end or their
 * revocation, access tokens past their end, and used client proofs past theirs. Without this, an assistant that
 * refreshes every 15 minutes adds about 96 rows a day. Answers how many went.
 */
export async function forgetSpentTokens(db: Database): Promise<number> {
  const access = await db.execute(sql`delete from auth_oauth_access_tokens where expires_at < now() - interval '1 day'`);
  const refresh = await db.execute(
    sql`delete from auth_oauth_refresh_tokens r where (r.expires_at < now() - interval '1 day' or r.revoked_at < now() - interval '1 day')
        and not exists (select 1 from auth_oauth_access_tokens a where a.refresh_token_id = r.id)`,
  );
  const proofs = await db.execute(sql`delete from auth_oauth_client_assertions where expires_at < now()`);
  // A terminal's code past its 10 minutes can no longer be allowed or collected.
  const codes = await db.execute(sql`delete from auth_device_codes where expires_at < now()`);
  return (access.rowCount ?? 0) + (refresh.rowCount ?? 0) + (proofs.rowCount ?? 0) + (codes.rowCount ?? 0);
}

/**
 * Deletes the assistants whose app never collected its key after Allow (it closed or failed, or the person allowed
 * after it stopped waiting), once `ASSISTANT_SIGN_IN_MINUTES` have passed and its code can no longer be used, and forgets
 * that yes so the app's next sign-in shows the permission screen. Settings never showed such a row. It has no key, so it
 * never wrote a draft or a post. A row not marked connected whose app may still hold a key (`mayHoldKey`) is kept: its
 * next call marks it. Also forgets any yes left with no live assistant. Answers how many assistants went.
 */
export async function forgetUnfinishedSignIns(db: Database): Promise<number> {
  const answer = await db.execute<{ gone: number }>(sql`
    with gone as (
      delete from ${assistants}
      where "assistants"."disconnected_at" is null
        and "assistants"."connected_at" is null
        and "assistants"."created_at" < now() - make_interval(mins => ${ASSISTANT_SIGN_IN_MINUTES})
        and not ${mayHoldKey}
      returning "assistants"."client_id", "assistants"."user_id"
    ), forgotten as (
      -- A yes given within the time is an Allow in progress: the library writes it before Builtiz's row, and that Allow
      -- then writes the row again. Taking it would leave the new row without its yes.
      delete from ${authOauthConsents} c using gone
      where c.client_id = gone.client_id and c.user_id = gone.user_id
        and c.updated_at < now() - make_interval(mins => ${ASSISTANT_SIGN_IN_MINUTES})
    ), left_over as (
      -- A yes past its time whose person's account has no live assistant for that app: one spared above while its row
      -- went (the yes is stamped by the API's clock, the row by the database's), or one whose row Builtiz could not
      -- write. Kept, the app's next sign-in would skip the permission screen into a token every call refuses. Matched by
      -- account, like \`forgetSignIn\`: the row names only whoever allowed it last. Rows deleted above still count as
      -- live here (one statement sees one snapshot); \`forgotten\` takes their yes.
      delete from ${authOauthConsents} c
      where c.updated_at < now() - make_interval(mins => ${ASSISTANT_SIGN_IN_MINUTES})
        and not exists (select 1 from ${assistants} a join ${memberships} m on m.account_id = a.account_id
          where a.client_id = c.client_id and m.user_id = c.user_id and a.disconnected_at is null)
    )
    select count(*)::int as gone from gone`);
  return answer.rows[0]?.gone ?? 0;
}

/**
 * Deletes apps that registered themselves and that nobody allowed within a day, so registering cannot fill the
 * table. An app any assistant row names, live or disconnected, is kept: a post it scheduled still names it.
 */
export async function forgetUnallowedClients(db: Database): Promise<number> {
  const gone = await db
    .delete(authOauthClients)
    .where(
      and(
        sql`${authOauthClients.createdAt} < now() - interval '1 day'`,
        // Builtiz's own command line is not an app that registered itself.
        ne(authOauthClients.clientId, COMMAND_LINE_CLIENT_ID),
        sql`not exists (select 1 from ${assistants} where ${assistants.clientId} = "auth_oauth_clients"."client_id")`,
        sql`not exists (select 1 from ${authOauthConsents} where ${authOauthConsents.clientId} = "auth_oauth_clients"."client_id")`,
      ),
    )
    .returning({ id: authOauthClients.id });
  return gone.length;
}

/**
 * Builtiz's own command line, as the permission screen and Settings show it. Its address says where a sign-in with a
 * code starts, since a code has no return address: the person compares the code instead.
 */
export const COMMAND_LINE: Omit<AssistantClient, 'clientId'> = { name: 'Command line', address: 'builtiz login, in a terminal' };

/**
 * Makes Builtiz's own command-line app if it is not there yet (a new copy, or a database emptied by tests). Public, with
 * no secret and no return address: it signs in only with a code the person allows, and renews its key. Run before each
 * code is asked for; inserts that do nothing once the app and its link exist.
 */
export async function ensureCommandLineClient(db: Database, mcpUrl: string): Promise<void> {
  await db
    .insert(authOauthClients)
    .values({
      clientId: COMMAND_LINE_CLIENT_ID,
      name: COMMAND_LINE.name,
      redirectUris: [],
      tokenEndpointAuthMethod: 'none',
      grantTypes: [DEVICE_CODE_GRANT, 'refresh_token'],
      responseTypes: [],
      scopes: [...ASSISTANT_SCOPES],
      applicationType: 'native',
      requirePKCE: false,
      disabled: false,
    })
    .onConflictDoNothing({ target: authOauthClients.clientId });
  // Its keys are for the MCP server alone: the library gives a key only for a place the app is linked to.
  await db.execute(sql`insert into auth_oauth_client_resources (client_id, resource_address)
    select ${COMMAND_LINE_CLIENT_ID}, r.address from auth_oauth_resources r
    where r.address = ${mcpUrl}
      and not exists (select 1 from auth_oauth_client_resources l where l.client_id = ${COMMAND_LINE_CLIENT_ID} and l.resource_address = r.address)`);
}

/** A code as a person may type it: any case, with a dash or spaces. The library's codes are 8 of `A-Z` without I and O, and `2-9`. */
export function readUserCode(typed: unknown): string | undefined {
  if (typeof typed !== 'string' || typed.length > 40) return undefined;
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? code : undefined;
}

/** A terminal's code that can still be allowed: Builtiz's command line's, waiting, within its 10 minutes. */
const codeWaiting = (userCode: string) =>
  and(eq(authDeviceCodes.userCode, userCode), eq(authDeviceCodes.status, 'pending'), eq(authDeviceCodes.oauthClientId, COMMAND_LINE_CLIENT_ID), sql`${authDeviceCodes.expiresAt} > now()`);

/** Whether a code can still be allowed. */
export async function codeIsWaiting(db: Database, userCode: string): Promise<boolean> {
  const [row] = await db.select({ id: authDeviceCodes.id }).from(authDeviceCodes).where(codeWaiting(userCode));
  return row !== undefined;
}

/**
 * The person's yes to a terminal's code, given to the library's row: approved, for this person, with the scopes asked
 * for that their choice allows ("Drafts only" grants no `posts`). One conditional update, so a code is allowed once.
 */
export async function approveCode(db: Database, userCode: string, userId: string, canPost: boolean): Promise<boolean> {
  const allowed = scopesFor(canPost);
  const [row] = await db
    .select({ scope: authDeviceCodes.scope })
    .from(authDeviceCodes)
    .where(codeWaiting(userCode))
    .for('update');
  if (!row) return false;
  const asked = row.scope?.split(' ').filter(Boolean) ?? allowed;
  const scope = asked.filter((name) => allowed.includes(name)).join(' ');
  const done = await db.update(authDeviceCodes).set({ status: 'approved', userId, scope }).where(codeWaiting(userCode)).returning({ id: authDeviceCodes.id });
  return done.length === 1;
}

/** Not now, for a terminal's code: the command line is told no. */
export async function denyCode(db: Database, userCode: string, userId: string): Promise<boolean> {
  const done = await db.update(authDeviceCodes).set({ status: 'denied', userId }).where(codeWaiting(userCode)).returning({ id: authDeviceCodes.id });
  return done.length === 1;
}
