import { createHash, randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  RenewalDeferred,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type Connection,
  type Connector,
  type ContentMedia,
  type HttpAnswer,
  type Outcome,
  type Prepared,
  type Renewal,
  type Secrets,
} from '../contract.js';
import { isMetaUsername, pictureOf, refreshedPicture } from '../picture.js';
import { overLimit } from '../rules.js';
import { THREADS_LINK_MAX, THREADS_RULES, threadsLinks } from './rules.js';

/**
 * Threads, posting to a person's own profile through Builtiz's Meta app, read 25 Nov 2026 from Meta's Threads pages
 * (get access tokens, long-lived tokens, debug token, posts, publishing reference, troubleshooting, overview).
 * Until Meta's review passes, only the app's Threads testers can connect.
 *
 * A post is two calls: a container with the words, then the publish of that container. The container's id, with two
 * marks of its words (exactly as sent, and as Threads may keep them), is the post's key, saved before the publish, so a
 * lost reply is settled exactly by the container's own status (`PUBLISHED` or not). A container that is still good is
 * used again for the next try only with the very same words; a published one is never replaced, so a container
 * published late can never become a second post.
 *
 * Every call carries the token in its query or its form, as Meta documents: no answer, `detail` or log line here
 * ever holds a URL, so a token never leaves this file.
 */
export interface ThreadsConfig {
  /** Builtiz's Meta app for Threads (`THREADS_APP_ID`, `THREADS_APP_SECRET`). Empty: Threads is not offered. */
  appId: string;
  appSecret: string;
  /** Threads' sign-in page and its API. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
  /**
   * How long after a new container is made it may be published: Meta asks for "about 30 seconds", and real Threads
   * answered "cannot be found" to a publish 114 ms after one read FINISHED (29 Nov 2026). Tests and the stand-in: less.
   */
  publishAfterMs?: number;
}

export const THREADS_DEFAULTS: Omit<ThreadsConfig, 'appId' | 'appSecret'> = { authUrl: 'https://threads.com', apiUrl: 'https://graph.threads.com' };

/** `threads_basic` reads the profile and is required; `threads_content_publish` posts. Nothing else. */
export const THREADS_SCOPES = ['threads_basic', 'threads_content_publish'] as const;

const CALL_TIMEOUT_MS = 10_000;
const PUBLISH_TIMEOUT_MS = 20_000;
const DAY_MS = 86_400_000;
/** A token is renewed when it has less than this left (Builtiz renews every sign-in quietly after 30 days anyway). */
const RENEW_WHEN_LEFT_MS = 7 * DAY_MS;
/** "Refreshed as long as they are at least 24 hours old." */
const RENEWABLE_AFTER_MS = DAY_MS;
/** A permission end a renewal moved by more than this was moved on (a public profile); a private one stays put. */
const GRANT_MOVED_MS = 3_600_000;
/** A call that got no answer from the other side (as the HTTP client words it), unlike one Builtiz refused to make. */
const NO_ANSWER = /no reply within|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up/i;
/** How long a published container's post may be missing from the person's list before the profile stands in. */
const UNLISTED_GIVE_UP_MS = 10 * 60_000;
/** What Threads says a long-lived token lasts when its answer does not say: 60 days. */
const LONG_LIVED_SECONDS = 60 * 86_400;
/** Between two reads of a container that is still being built. */
const READY_POLL_MS = 2_000;
/** Between two reads of a carousel item whose image Threads is still fetching. */
const ITEM_POLL_MS = 1_000;
/** "Wait about 30 seconds before publishing a Threads media container" (Meta's posts page, read 29 Nov 2026). */
const PUBLISH_AFTER_MS = 30_000;
/** Threads has no documented time to come back after a limit; its quotas run over a rolling day. */
const LIMIT_WAIT_MS = 60 * 60_000;
/** A post's time is to the millisecond; Threads lists posts by whole seconds. */
const CLOCK_SLACK_S = 60;

/** A container's or a post's id at Threads: digits only, never one of Builtiz's own keys. */
const isThreadsId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,30}$/.test(value);
/** A short mark of words: 12 letters of their SHA-256. */
const markOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
/**
 * The post's key: the container's id, a mark of the words exactly as sent, and a mark of them as Threads may keep
 * them (`<id>:<exact>:<kept>`). A container is used again only for the very same words, line breaks and spaces
 * included; a post found under earlier words is matched by the kept mark. A key with no marks (an id alone) is still
 * read: its words are unknown, so its container is never used again.
 */
const keyOf = (containerId: string, text: string, media: readonly ContentMedia[] = []) =>
  `${containerId}:${markOf(text)}:${markOf(keptAs(text))}${media.length > 0 ? `:${imagesMark(media)}` : ''}`;
/**
 * A mark of a post's images: how many (`<n>x`), which files, in which order, with which descriptions. A post with images has it as a
 * fourth part of its key, so its container is used again only for the very same images; a key without it (every key
 * written before images) stands for a post with none.
 */
const imagesMark = (media: readonly ContentMedia[]) => `${media.length}x${markOf(media.map((image) => `${image.id}\u0000${image.description}`).join('\u0001'))}`;
function containerOf(postKey: string | undefined): { id: string; exact?: string; kept?: string; images?: string } | undefined {
  const [id, exact, kept, images, ...rest] = (postKey ?? '').split(':');
  const mark = (value: string | undefined) => value === undefined || /^[0-9a-f]{12}$/.test(value);
  const imagesOk = images === undefined || /^\d{1,2}x[0-9a-f]{12}$/.test(images);
  if (!isThreadsId(id) || rest.length > 0 || !mark(exact) || !mark(kept) || !imagesOk || (images !== undefined && kept === undefined)) return undefined;
  // `<id>:<mark>`, written before the second mark: its mark is of the exact words.
  return exact === undefined ? { id } : kept === undefined ? { id, exact } : images === undefined ? { id, exact, kept } : { id, exact, kept, images };
}

function json(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The refusal in either of Meta's shapes: Graph's `{ error: {…} }`, or the token exchange's top-level fields. */
function refusal(answer: HttpAnswer): { code?: number; subcode?: number; message: string; transient: boolean } {
  const body = json(answer);
  const error = typeof body.error === 'object' && body.error !== null ? (body.error as Record<string, unknown>) : body;
  const code = typeof error.code === 'number' ? error.code : undefined;
  const subcode = typeof error.error_subcode === 'number' ? error.error_subcode : undefined;
  const words = [error.message, error.error_user_msg, error.error_message, error.type].filter((part) => typeof part === 'string' && part !== '');
  return { ...(code !== undefined ? { code } : {}), ...(subcode !== undefined ? { subcode } : {}), message: words.join(' '), transient: error.is_transient === true };
}

/**
 * Threads' own words for an answer, for the log and support only: never shown to a person, never a URL. Meta may
 * echo a token it could not read, so anything shaped like a token, an app token or an app secret is cut out.
 */
function detail(answer: HttpAnswer): string {
  const { code, subcode, message } = refusal(answer);
  const words = [answer.status, code, subcode, scrub(message)].filter((part) => part !== undefined && part !== '').join(' ');
  return `answered ${words}`.slice(0, 500);
}

/** Cuts tokens (`TH…`, `EAA…`), app tokens (`TH|id|secret`) and app secrets (32 hex) out of words Meta wrote. */
function scrub(words: string): string {
  return words
    .replace(/TH\|[^|\s]*\|\S+/g, '[app token]')
    // A token has small letters or digits; Meta's own error names (`THREADS_API__…`) have neither and stay.
    .replace(/\b(?:TH|EAA)([A-Za-z0-9_-]{16,})/g, (word, rest: string) => (/[a-z0-9]/.test(rest) ? '[token]' : word))
    .replace(/\b[0-9a-f]{32}\b/gi, '[secret]')
    // An image's address holds a mark that stands for a key (`ContentMedia.url`): Meta may repeat it in its words.
    .replace(/\bhttps?:\/\/\S+/gi, '[address]')
    // Also when repeated URL-encoded, or without its start (then the whole word goes).
    .replace(/\bhttps?%3A%2F%2F\S+/gi, '[address]')
    .replace(/(?<!\S)\S*post-images\S*/gi, '[address]');
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/**
 * What a refused call means (Meta's Graph error page and the Threads pages, read 25 Nov 2026). Threads documents
 * almost none of its codes, so they are read by what they do: a sign-in refused, a limit, a block, a refusal.
 * `step`: a refusal at the container step never wrote a post, so even a server error there is "not sent"; at the
 * publish it may come after the write, so it is unclear.
 */
export function classifyThreadsAnswer(answer: HttpAnswer, step: 'container' | 'publish', now: Date): Exclude<Outcome, { kind: 'posted' }> {
  const text = detail(answer);
  const { code, subcode, message, transient } = refusal(answer);
  // 190: the token is no good. 463: it ran out, so a renewal may help (if Threads still renews it).
  if (code === 190) return { kind: 'auth', expired: subcode === 463, problem: 'needs_reconnecting', detail: text };
  // 10 and 200-299: a permission is missing (the person unticked publishing, or removed Builtiz).
  if (code === 10 || (code !== undefined && code >= 200 && code <= 299)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // 368: blocked for a while for what Meta calls abuse; the person must look at their profile.
  if (code === 368) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
  if (answer.status === 429 || code === 4 || code === 17 || code === 32 || code === 613) return { kind: 'limited', retryAt: new Date(now.getTime() + LIMIT_WAIT_MS), detail: text };
  if (message.includes('THREADS_API__LINK_LIMIT_EXCEEDED')) return { kind: 'rejected', problem: 'refused', detail: text };
  // 9007: the container is not ready yet. Nothing was published; the next try uses the same container.
  if (code === 9007) return { kind: 'not_sent', detail: text };
  if (answer.status >= 500 || transient || code === 1 || code === 2) return step === 'container' ? { kind: 'not_sent', detail: text } : { kind: 'unknown', detail: text };
  if (answer.status >= 200 && answer.status < 300) return step === 'container' ? { kind: 'not_sent', detail: `${text} without an id` } : { kind: 'unknown', detail: `${text} without an id` };
  // A proxy's 403, 407 or 408 with no Graph error in it: Threads did not say no, so nothing is failed for good. Any
  // other 4xx with no Graph error (a bare 400, 401 or 404) is still a refusal, so a post is never retried without end.
  if (code === undefined && message === '' && [403, 407, 408].includes(answer.status)) return step === 'container' ? { kind: 'not_sent', detail: text } : { kind: 'unknown', detail: text };
  return { kind: 'rejected', problem: 'refused', detail: text };
}


/** Words as Threads may keep them (one form of each letter, runs of space as one), for matching a post Builtiz sent. */
function keptAs(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}
const sameWords = (a: string, b: string) => keptAs(a) === keptAs(b);

type Status = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

export function threadsConnector(config: ThreadsConfig): Connector {
  const api = (path: string, query: Record<string, string> = {}) => {
    const url = new URL(path, config.apiUrl);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return url.toString();
  };
  const form = (fields: Record<string, string>) => ({
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    bytes: Buffer.from(new URLSearchParams(fields).toString()),
  });
  const appToken = () => `TH|${config.appId}|${config.appSecret}`;

  /** The token's facts from `debug_token`: its permissions and the end of the person's permission. Best effort. */
  async function inspect(ctx: BaseContext, token: string): Promise<{ scopes?: string[]; grantEndsAt?: number; noEnd?: true } | undefined> {
    try {
      const answer = await ctx.http.request({ method: 'GET', url: api('/v1.0/debug_token', { access_token: appToken(), input_token: token }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      if (answer.status !== 200) return undefined;
      const data = json(answer).data as Record<string, unknown> | undefined;
      if (!data || data.is_valid === false || data.error !== undefined) return undefined;
      const scopes = Array.isArray(data.scopes) ? data.scopes.filter((scope): scope is string => typeof scope === 'string') : undefined;
      const ends = typeof data.data_access_expires_at === 'number' && data.data_access_expires_at > 0 ? data.data_access_expires_at * 1000 : undefined;
      // Only an explicit 0 says the permission has no end; a missing field says nothing.
      const noEnd = data.data_access_expires_at === 0;
      return { ...(scopes ? { scopes } : {}), ...(ends ? { grantEndsAt: ends } : {}), ...(noEnd ? { noEnd: true as const } : {}) };
    } catch {
      return undefined;
    }
  }

  /** A container's status; an `Outcome` when Threads refused the read itself. Throws when no answer came. */
  async function statusOf(ctx: CallContext, containerId: string, signal?: AbortSignal): Promise<{ status: Status | 'GONE'; error?: string } | Exclude<Outcome, { kind: 'posted' }>> {
    const answer = await ctx.http.request({
      method: 'GET',
      url: api(`/v1.0/${containerId}`, { fields: 'id,status,error_message', access_token: ctx.secrets.accessToken ?? '' }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 100_000,
      ...(signal ? { signal } : {}),
    });
    if (answer.status === 200) {
      const body = json(answer);
      const status = body.status;
      if (status === 'IN_PROGRESS' || status === 'FINISHED' || status === 'PUBLISHED' || status === 'ERROR' || status === 'EXPIRED') {
        return { status, ...(typeof body.error_message === 'string' ? { error: scrub(body.error_message).slice(0, 100) } : {}) };
      }
      throw new Error(`the container's status read ${detail(answer)}`);
    }
    const outcome = classifyThreadsAnswer(answer, 'container', ctx.now());
    if (outcome.kind === 'auth' || outcome.kind === 'limited') return outcome;
    // 100 with subcode 33: no such object for this person (Threads no longer has the container). A bare 100 says
    // nothing about the container, so it is never read as gone.
    const { code, subcode } = refusal(answer);
    if (code === 100 && subcode === 33) return { status: 'GONE' };
    throw new Error(`the container's status read ${detail(answer)}`);
  }

  /**
   * A refused sign-in found before the publish. It is handed to `publish`, which answers it without calling Threads,
   * so the engine marks the account the way it marks any refused sign-in. `with`: the token Threads refused; once the
   * engine has renewed it, the post is simply tried again and builds its container then.
   */
  const carry = (outcome: Extract<Outcome, { kind: 'auth' }>, token: string | undefined): Prepared => ({ refused: outcome, refusedWith: token ?? '' });

  /**
   * Reads a carousel item until Threads has its image: FINISHED, `ERROR <why>`, a sign-in refused or a limit, or why it
   * stopped (expired, gone, or out of time). A read that got no answer is tried again until the clock runs out.
   */
  async function untilFinished(ctx: CallContext, id: string, clock: AbortSignal | undefined): Promise<string | Exclude<Outcome, { kind: 'posted' }>> {
    const on = clock ?? AbortSignal.timeout(PUBLISH_AFTER_MS * 4);
    for (;;) {
      if (on.aborted) return 'out of time while Threads fetched it';
      try {
        const read = await statusOf(ctx, id, on);
        if ('kind' in read) return read;
        if (read.status === 'FINISHED') return 'FINISHED';
        if (read.status === 'ERROR') return `ERROR ${read.error ?? 'UNKNOWN'}`;
        if (read.status !== 'IN_PROGRESS') return `the container is ${read.status.toLowerCase()}`;
      } catch {
        if (on.aborted) return 'out of time while Threads fetched it';
      }
      try {
        await pause(ITEM_POLL_MS, on);
      } catch {
        return 'out of time while Threads fetched it';
      }
    }
  }

  async function readConnectedProfile(ctx: CallContext) {
    const id = ctx.account.networkAccountId;
    const { accessToken: token, userId } = ctx.secrets;
    if (!isThreadsId(id) || !token?.trim() || (userId !== undefined && userId !== id)) {
      throw new Error('the sign-in did not confirm the connected Threads account');
    }
    const who = await ctx.http.request({
      method: 'GET',
      url: api('/v1.0/me', { fields: 'id,username,threads_profile_picture_url', access_token: token }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 100_000,
    });
    if (who.status !== 200) throw new Error(`profile ${detail(who)}`);
    const person = json(who);
    if (Object.hasOwn(person, 'error') || person.id !== id || !isMetaUsername(person.username)) {
      throw new Error('the profile did not confirm the connected Threads account');
    }
    // The ID confirms whose photo this is. Only opening a profile depends on the saved username.
    return { person, usernameMatches: person.username.toLowerCase() === ctx.account.handle.toLowerCase() };
  }

  return {
    network: 'threads',
    rules: THREADS_RULES,
    sendsUnderEarlierKey: true,
    // Threads names each post itself (the container); this key only stands until the container is made.
    newPostKey: () => `builtiz-${randomUUID()}`,

    signInAddress({ state, returnTo }) {
      const url = new URL('/oauth/authorize', config.authUrl);
      url.searchParams.set('client_id', config.appId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('scope', THREADS_SCOPES.join(','));
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('state', state);
      return url.toString();
    },

    async finishConnect({ code, returnTo }, ctx): Promise<Connection> {
      const call = async (request: Parameters<typeof ctx.http.request>[0]) => {
        try {
          return await ctx.http.request(request);
        } catch (error) {
          throw new ConnectRefused('network_unreachable', failure(error));
        }
      };
      // "`#_` is appended to the end of the redirect URI, but it is not part of the code itself."
      const clean = code.replace(/#_$/, '');
      const short = await call({
        method: 'POST',
        url: api('/oauth/access_token'),
        ...form({ client_id: config.appId, client_secret: config.appSecret, code: clean, grant_type: 'authorization_code', redirect_uri: returnTo }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      // A code is good for an hour and once: a refusal means the person starts again.
      // A wrong app secret or return address is Builtiz's own setup, never the person being slow.
      if (short.status >= 400 && short.status < 500 && /client secret|redirect/i.test(refusal(short).message)) throw new ConnectRefused('network_unreachable', `code ${detail(short)}`);
      if (short.status >= 400 && short.status < 500) throw new ConnectRefused('took_too_long', `code ${detail(short)}`);
      const shortToken = json(short).access_token;
      if (short.status !== 200 || typeof shortToken !== 'string' || shortToken === '') throw new ConnectRefused('network_unreachable', `code ${detail(short)}`);

      // The short-lived token lasts an hour: it is exchanged at once for one that lasts 60 days.
      const long = await call({ method: 'GET', url: api('/access_token', { grant_type: 'th_exchange_token', client_secret: config.appSecret, access_token: shortToken }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      const granted = json(long);
      const accessToken = granted.access_token;
      if (long.status !== 200 || typeof accessToken !== 'string' || accessToken === '') throw new ConnectRefused(long.status >= 400 && long.status < 500 ? 'took_too_long' : 'network_unreachable', `exchange ${detail(long)}`);
      const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : LONG_LIVED_SECONDS;

      // The person can untick publishing on Threads' page. Without it Builtiz could only read their name.
      const facts = await inspect(ctx, accessToken);
      if (facts?.scopes && !facts.scopes.includes('threads_content_publish')) throw new ConnectRefused('posting_not_allowed', `granted ${facts.scopes.join(',')}`);

      const who = await call({
        method: 'GET',
        url: api('/v1.0/me', { fields: 'id,username,name,threads_profile_picture_url', access_token: accessToken }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (who.status !== 200) throw new ConnectRefused(classifyThreadsAnswer(who, 'container', ctx.now()).kind === 'auth' ? 'posting_not_allowed' : 'network_unreachable', `profile ${detail(who)}`);
      const person = json(who);
      // The id as Threads writes it, a string: as a number it is too large to keep exactly.
      if (!isThreadsId(person.id)) throw new ConnectRefused('network_unreachable', 'the profile named no person');
      const username = typeof person.username === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(person.username) ? person.username : '';
      const name = typeof person.name === 'string' ? Array.from(person.name.trim()).slice(0, 100).join('') : '';
      const picture = pictureOf(person.threads_profile_picture_url);
      const now = ctx.now().getTime();
      return {
        account: { networkAccountId: person.id, handle: username, name, serverUrl: '', avatarUrl: picture },
        secrets: {
          accessToken,
          userId: person.id,
          issuedAt: String(now),
          expiresAt: String(now + seconds * 1000),
          ...(facts?.grantEndsAt ? { grantEndsAt: String(facts.grantEndsAt) } : {}),
        },
        // Builtiz renews the token itself. A private profile's permission still ends after 90 days; Threads does not say
        // which profiles are private, so the end is known at the first renewal, which writes it (see `refresh`). A
        // reconnect of a profile already known to end shows its new end at once.
        signInEndsAt: null,
        verifiedCapabilities: capabilitiesFromScopes(facts?.scopes, { publish: ['threads_content_publish'], read_profile: ['threads_basic'] }),
        ...(facts?.grantEndsAt ? { possibleSignInEndsAt: new Date(facts.grantEndsAt) } : {}),
      };
    },

    needsRefresh(secrets, now) {
      const expiresAt = Number(secrets.expiresAt);
      return Number.isFinite(expiresAt) && expiresAt - now.getTime() < RENEW_WHEN_LEFT_MS;
    },

    async refresh(_account, secrets, ctx): Promise<Secrets | Renewal> {
      const now = ctx.now().getTime();
      const issuedAt = Number(secrets.issuedAt);
      const expiresAt = Number(secrets.expiresAt);
      if (Number.isFinite(expiresAt) && expiresAt <= now) throw new SignInEnded('needs_reconnecting', 'the Threads token ran out before it was renewed');
      // The end Builtiz stored is never enough to end the sign-in: a public profile's may be stale when its facts could
      // not be read. Threads is asked; a private profile's end is refused there, or read again below.
      const grantEndsAt = Number(secrets.grantEndsAt);
      // Threads renews a token only once it is a day old. A younger one is still good for weeks: keep it.
      if (Number.isFinite(issuedAt) && now - issuedAt < RENEWABLE_AFTER_MS) return secrets;
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'GET',
          url: api('/refresh_access_token', { grant_type: 'th_refresh_token', access_token: secrets.accessToken ?? '' }),
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        // No answer from Threads (a timeout, a cut connection): the token Builtiz has still works until its own end.
        // A call Builtiz refused to make (its own setup) or any other fault is not Threads asking to wait.
        if (error instanceof HttpFailure && (error.sent || NO_ANSWER.test(error.message))) throw new RenewalDeferred(`renewal ${failure(error)}`);
        throw error;
      }
      const body = json(answer);
      if (answer.status === 200 && typeof body.access_token === 'string' && body.access_token !== '') {
        const seconds = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : LONG_LIVED_SECONDS;
        const facts = await inspect(ctx, body.access_token);
        const before = Number.isFinite(grantEndsAt) ? grantEndsAt : undefined;
        const ends = facts?.grantEndsAt ?? before;
        // A private profile: the renewal did not move the end of the permission, and Threads says it has passed.
        if (facts?.grantEndsAt !== undefined && facts.grantEndsAt <= now) throw new SignInEnded('needs_reconnecting', "the person's Threads permission ended (a private profile's lasts 90 days)");
        const renewed = { ...secrets, accessToken: body.access_token, issuedAt: String(now), expiresAt: String(now + seconds * 1000), ...(ends !== undefined ? { grantEndsAt: String(ends) } : {}) };
        // Only facts read now, compared with an end known before, tell a private profile from a public one; without
        // both the date is left as it was. Unmoved (within an hour): a private profile, whose end is the sign-in's, so
        // the person is reminded a week before. Moved on: a public profile, whose sign-in has no end to remind of.
        // Facts that say the permission has no end, where one was known: the sign-in has none. The old end stays in the
        // secrets, so a later renewal that names one again can compare.
        if (facts?.noEnd && before !== undefined) return { secrets: renewed, signInEndsAt: null };
        if (facts?.grantEndsAt === undefined || before === undefined) return renewed;
        const moved = facts.grantEndsAt - before > GRANT_MOVED_MS;
        return { secrets: renewed, signInEndsAt: moved ? null : new Date(facts.grantEndsAt) };
      }
      const { code } = refusal(answer);
      // Only a refused token or a missing permission ends the sign-in. A limit or a server error is "renew later"; any
      // other refusal stops the post, to be tried again, and ends nothing.
      if (code === 190 || code === 10 || (code !== undefined && code >= 200 && code <= 299)) throw new SignInEnded('needs_reconnecting', `renewal ${detail(answer)}`);
      // A limit or a server error: the token Builtiz has still works until its own end (checked above), unless a
      // private profile's permission ended meanwhile; then Threads refuses the post before writing, and it waits.
      const limited = answer.status === 429 || code === 4 || code === 17 || code === 32 || code === 613;
      if (limited || answer.status >= 500 || code === 1 || code === 2) throw new RenewalDeferred(`renewal ${detail(answer)}`);
      throw new Error(`renewal ${detail(answer)}`);
    },

    async readPicture(ctx) {
      const { person } = await readConnectedProfile(ctx);
      if (!Object.hasOwn(person, 'threads_profile_picture_url')) return null;
      return refreshedPicture(person.threads_profile_picture_url);
    },

    async confirmProfile(ctx) {
      const { handle } = ctx.account;
      if (!isMetaUsername(handle)) return false;
      return (await readConnectedProfile(ctx)).usernameMatches;
    },

    // Threads documents no call to end a sign-in. Disconnect deletes Builtiz's copy; the person can remove Builtiz on
    // Threads too, under Settings, Account, Website permissions.
    async signOut() {},

    async prepare(ctx, content, signal, postKey, uploadSignal) {
      if (overLimit('threads', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length Threads takes' };
      if (threadsLinks(content.text) > THREADS_LINK_MAX) return { kind: 'rejected', problem: 'refused', detail: `more than ${THREADS_LINK_MAX} different links` };
      const media = content.media ?? [];
      if (media.length > 20) return { kind: 'rejected', problem: 'images_not_taken', detail: `${media.length} images, and Threads takes 20` };
      for (const [at, image] of media.entries()) {
        // The rules stop a GIF before the post is scheduled; one that comes anyway is refused here, never sent.
        if (image.contentType !== 'image/jpeg' && image.contentType !== 'image/png') return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1} is ${image.contentType}, and Threads takes JPEG and PNG` };
        if (!image.url) return { kind: 'not_sent', detail: `image ${at + 1} has no address for Threads to fetch it from` };
      }
      // A container from an earlier try that is still good is used again: never a second container for one post. Only
      // for the same words and the same images: a person who edited the post while it waited gets a new container,
      // and the old one, never published, lapses at Threads.
      const before = containerOf(postKey);
      if (before) {
        let earlier;
        try {
          earlier = await statusOf(ctx, before.id);
        } catch (error) {
          return { kind: 'not_sent', detail: `the earlier container could not be read: ${failure(error)}` };
        }
        if ('kind' in earlier) return earlier.kind === 'auth' ? { prepared: carry(earlier, ctx.secrets.accessToken) } : earlier;
        const same = before.exact === markOf(content.text) && (before.images ?? '') === (media.length > 0 ? imagesMark(media) : '');
        if ((earlier.status === 'FINISHED' || earlier.status === 'IN_PROGRESS') && same) return { prepared: { containerId: before.id, images: media.length }, postKey: postKey! };
        // Published already: the engine's check settles it, nothing is sent.
        if (earlier.status === 'PUBLISHED') return { kind: 'unknown', detail: 'the earlier container is already published' };
        // ERROR, EXPIRED, gone, or made for other words or images: a new container.
      }
      const token = ctx.secrets.accessToken ?? '';
      /** Makes one container; its id, or what Threads answered instead. A container is not a post, so a lost reply sends nothing. */
      const make = async (fields: Record<string, string>, on?: AbortSignal): Promise<{ id: string } | Exclude<Outcome, { kind: 'posted' }>> => {
        let answer: HttpAnswer;
        try {
          answer = await ctx.http.request({
            method: 'POST',
            url: api(`/v1.0/${ctx.secrets.userId ?? 'me'}/threads`),
            ...form({ ...fields, access_token: token }),
            timeoutMs: CALL_TIMEOUT_MS,
            maxBytes: 100_000,
            ...(on ? { signal: on } : {}),
          });
        } catch (error) {
          return { kind: 'not_sent', detail: `the container: ${failure(error)}` };
        }
        const id = json(answer).id;
        if (answer.status === 200 && isThreadsId(id)) return { id };
        return classifyThreadsAnswer(answer, 'container', ctx.now());
      };
      /** What a refusal at one image's container means: that image's, unless it is the sign-in, a limit or no answer. */
      const ofImage = (outcome: Exclude<Outcome, { kind: 'posted' }>, at: number): Exclude<Outcome, { kind: 'posted' }> | { prepared: Prepared } => {
        if (outcome.kind === 'auth') return { prepared: carry(outcome, token) };
        if (outcome.kind === 'rejected' && outcome.problem === 'refused') return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1}: ${outcome.detail}` };
        return outcome;
      };
      const textFields: Record<string, string> = content.text !== '' ? { text: content.text } : {};
      const imageFields = (image: ContentMedia): Record<string, string> => ({ media_type: 'IMAGE', image_url: image.url!, ...(image.description !== '' ? { alt_text: image.description } : {}) });

      if (media.length === 1) {
        const made = await make({ ...imageFields(media[0]!), ...textFields }, uploadSignal);
        if (!('id' in made)) return ofImage(made, 0);
        return { prepared: { containerId: made.id, madeAt: Date.now(), images: 1 }, postKey: keyOf(made.id, content.text, media) };
      }
      if (media.length > 1) {
        // A carousel: each image its own container, made at once on the images' clock; each is then waited for, so a
        // failed fetch names its image, and only then is the carousel made of them (whether Threads takes items that
        // are still being fetched is not documented).
        const clock = uploadSignal ?? signal;
        const items = await Promise.all(media.map((image) => make({ ...imageFields(image), is_carousel_item: 'true' }, clock)));
        for (const [at, item] of items.entries()) if (!('id' in item)) return ofImage(item, at);
        const ids = items.map((item) => (item as { id: string }).id);
        const waited = await Promise.all(ids.map((id) => untilFinished(ctx, id, clock)));
        for (const [at, read] of waited.entries()) {
          if (read === 'FINISHED') continue;
          if (typeof read === 'object') return ofImage(read, at);
          if (read.startsWith('ERROR ')) return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1}: the container failed: ${read.slice(6)}` };
          return { kind: 'not_sent', detail: `image ${at + 1}: ${read}` };
        }
        const made = await make({ media_type: 'CAROUSEL', children: ids.join(','), ...textFields });
        if (!('id' in made)) return made.kind === 'auth' ? { prepared: carry(made, token) } : made;
        return { prepared: { containerId: made.id, madeAt: Date.now(), images: media.length }, postKey: keyOf(made.id, content.text, media) };
      }
      const made = await make({ media_type: 'TEXT', text: content.text });
      if (!('id' in made)) return made.kind === 'auth' ? { prepared: carry(made, token) } : made;
      // When it was made, so the publish waits Threads' time after it (`waitUntilReady`).
      return { prepared: { containerId: made.id, madeAt: Date.now() }, postKey: keyOf(made.id, content.text) };
    },

    async waitUntilReady(ctx, prepared, postKey, signal) {
      if (prepared.refused) return;
      for (;;) {
        let read;
        try {
          read = await statusOf(ctx, typeof prepared.containerId === 'string' ? prepared.containerId : (containerOf(postKey)?.id ?? postKey), signal);
        } catch (error) {
          if (signal.aborted) throw error;
          // A read that got no answer is tried again until the wait runs out.
          await pause(READY_POLL_MS, signal);
          continue;
        }
        if ('kind' in read) {
          if (read.kind !== 'auth') return read;
          Object.assign(prepared, carry(read, ctx.secrets.accessToken));
          return;
        }
        if (read.status === 'FINISHED') {
          // Ready is not yet publishable: Threads wants its time after the container was made (a reused one is older).
          const left = typeof prepared.madeAt === 'number' ? prepared.madeAt + (config.publishAfterMs ?? PUBLISH_AFTER_MS) - Date.now() : 0;
          if (left > 0) await pause(left, signal);
          return;
        }
        // One image that failed (Threads could not fetch it, or refused it) is that image's problem; a carousel's
        // items were each waited for before it was made, so a carousel that fails says no image.
        const images = typeof prepared.images === 'number' ? prepared.images : Number(containerOf(postKey)?.images?.split('x')[0] ?? 0);
        // A container with images from an earlier try (no `madeAt`): Threads may have fetched while that post was not
        // being sent, and found nothing. Not the image's fault, so the next try makes a new container.
        if (read.status === 'ERROR' && images > 0 && typeof prepared.madeAt !== 'number') return { kind: 'not_sent', detail: `the earlier container failed: ${read.error ?? 'UNKNOWN'}` };
        if (read.status === 'ERROR') return { kind: 'rejected', problem: images === 1 ? 'image_refused' : 'refused', detail: `${images === 1 ? 'image 1: ' : ''}the container failed: ${read.error ?? 'UNKNOWN'}` };
        if (read.status === 'EXPIRED' || read.status === 'GONE') return { kind: 'not_sent', detail: `the container is ${read.status.toLowerCase()}` };
        if (read.status === 'PUBLISHED') return { kind: 'unknown', detail: 'the container is already published' };
        await pause(READY_POLL_MS, signal);
      }
    },

    async publish(ctx, prepared, postKey, signal): Promise<Outcome> {
      const refused = prepared.refused as Extract<Outcome, { kind: 'auth' }> | undefined;
      if (refused) {
        // The engine renewed the sign-in Threads refused: nothing was built with the new one, so the post is tried
        // again, and builds its container then.
        if (ctx.secrets.accessToken !== prepared.refusedWith) return { kind: 'not_sent', detail: 'the sign-in was renewed after the container step' };
        return refused;
      }
      const containerId = typeof prepared.containerId === 'string' ? prepared.containerId : (containerOf(postKey)?.id ?? postKey);
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api(`/v1.0/${ctx.secrets.userId ?? 'me'}/threads_publish`),
          ...form({ creation_id: containerId, access_token: ctx.secrets.accessToken ?? '' }),
          timeoutMs: PUBLISH_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: failure(error) } : { kind: 'unknown', detail: failure(error) };
      }
      const id = json(answer).id;
      if (answer.status === 200 && isThreadsId(id)) return { kind: 'posted', externalId: id, url: await permalink(ctx, id) };
      const outcome = classifyThreadsAnswer(answer, 'publish', ctx.now());
      // 24 with 4279009, "The media with id … cannot be found": Threads cannot see the container yet (published too
      // soon after it was made, 29 Nov 2026). Nothing was published unless the container says so; tried again later.
      const { code: refusedCode, subcode: refusedSub } = refusal(answer);
      if (refusedCode === 24 && refusedSub === 4279009) {
        try {
          const read = await statusOf(ctx, containerId);
          if ('kind' in read || read.status === 'PUBLISHED') return { kind: 'unknown', detail: `${outcome.detail}; the container is ${'kind' in read ? 'unreadable' : 'published'}` };
          return { kind: 'not_sent', detail: `${outcome.detail}; the container is ${read.status.toLowerCase()}` };
        } catch {
          return { kind: 'unknown', detail: `${outcome.detail}; the container could not be read` };
        }
      }
      if (outcome.kind === 'unknown') return outcome;
      // A refusal of a container that is published after all (a second publish, which Meta does not document): the
      // engine's check settles it as posted, never as failed.
      // Refused when the container reads clearly as not published, or is gone; a published or unreadable one is unclear.
      // A limit is read the same way (audit, 13 Dec): "limited" puts the post back to Scheduled as unsent, where Move
      // to drafts and Schedule again would send it a second time under a new key. So it is a limit only when the
      // container says it was not published. That Threads stores a post and still answers a limit is not seen, only
      // not ruled out. "Not ready" (9007) and a refused sign-in are read the same way (review, 13 Dec): both leave the
      // post as unsent too. A sign-in refused at the read as well is the same answer twice, so it stands and the post
      // waits for the person to reconnect.
      try {
        const read = await statusOf(ctx, containerId);
        if (outcome.kind === 'auth' && 'kind' in read && read.kind === 'auth') return outcome;
        if ('kind' in read || read.status === 'PUBLISHED') return { kind: 'unknown', detail: `${outcome.detail}; the container is ${'kind' in read ? 'unreadable' : read.status.toLowerCase()}` };
      } catch {
        return { kind: 'unknown', detail: `${outcome.detail}; the container could not be read` };
      }
      return outcome;
    },

    async findPost(ctx, { postKey, text, sentAfter, triedAt }) {
      const container = containerOf(postKey);
      // A key that starts like a container's but does not read as one was never written by Builtiz: never "absent".
      if (!container && /^\d/.test(postKey)) throw new Error('the post key does not read as a container');
      // Builtiz's own key: no container was made under it, so nothing was published.
      if (!container) return 'absent';
      const read = await statusOf(ctx, container.id);
      if ('kind' in read) {
        // Threads no longer accepts the sign-in: it cannot be asked, so the person looks.
        if (read.kind === 'auth') return 'cannot_check';
        throw new Error(`the container could not be read: ${read.detail}`);
      }
      // Gone: Threads no longer has the container, so it cannot say whether it was published. Tried again later.
      if (read.status === 'GONE') throw new Error('the container is no longer at Threads');
      if (read.status !== 'PUBLISHED') return 'absent';
      // Published. The status names no post, so the post is found among the person's newest: by its words, or, when
      // the person changed them after this container was made, by the mark of the words the container holds.
      const answer = await ctx.http.request({
        method: 'GET',
        url: api(`/v1.0/${ctx.secrets.userId ?? 'me'}/threads`, {
          fields: 'id,text,permalink,timestamp,media_type',
          since: String(Math.floor(sentAfter.getTime() / 1000) - CLOCK_SLACK_S),
          limit: '100',
          access_token: ctx.secrets.accessToken ?? '',
        }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 1_000_000,
      });
      if (answer.status !== 200) throw new Error(`the posts list ${detail(answer)}`);
      const data = Array.isArray(json(answer).data) ? (json(answer).data as Array<Record<string, unknown>>) : [];
      const edited = container.exact !== undefined && container.exact !== markOf(text);
      // A post of one image is listed as IMAGE, of more as CAROUSEL_ALBUM, of words as TEXT_POST; a post with no words
      // may be listed with no `text` (not documented), read as empty.
      const count = container.images !== undefined ? Number(container.images.split('x')[0]) : 0;
      const kinds = count === 0 ? ['TEXT_POST'] : count === 1 ? ['IMAGE'] : ['CAROUSEL_ALBUM'];
      const wordsOf = (post: Record<string, unknown>) => (typeof post.text === 'string' ? post.text : '');
      const matches = data.filter((post) => {
        if (!isThreadsId(post.id) || (typeof post.media_type === 'string' && !kinds.includes(post.media_type))) return false;
        const words = wordsOf(post);
        return edited ? (container.kept !== undefined ? markOf(keptAs(words)) === container.kept : markOf(words) === container.exact || markOf(keptAs(words)) === container.exact) : sameWords(words, text);
      });
      // Posts of the same words and kind (most often images with no words): which is this one cannot be told, so it
      // is asked again later, and after 10 minutes the profile stands in, as for a post not listed yet.
      const match = matches.length === 1 || (matches.length > 1 && keptAs(text) !== '' && container.images === undefined) ? matches[0] : undefined;
      if (match) {
        const url = typeof match.permalink === 'string' && match.permalink.startsWith('https://') ? match.permalink : profileOf(ctx);
        return { externalId: match.id as string, url, ...(edited ? { text: wordsOf(match) } : {}) };
      }
      // Published but not yet listed: thrown, so the check is tried again later, never answered "absent". The status
      // already proves it is out, so 10 minutes after the last send (deleted or changed on Threads) the profile
      // stands in.
      const since = Math.max(sentAfter.getTime(), triedAt?.getTime() ?? 0);
      if (ctx.now().getTime() - since > UNLISTED_GIVE_UP_MS) return { externalId: container.id, url: profileOf(ctx) };
      throw new Error(matches.length > 1 ? 'the container is published, and more than one post in the list could be it' : 'the container is published, but its post is not in the list yet');
    },
  };

  /** The post's address, read once it is published; the profile's when Threads does not say. Never fails the post. */
  async function permalink(ctx: CallContext, id: string): Promise<string> {
    try {
      const answer = await ctx.http.request({ method: 'GET', url: api(`/v1.0/${id}`, { fields: 'permalink', access_token: ctx.secrets.accessToken ?? '' }), timeoutMs: 5_000, maxBytes: 100_000 });
      const link = json(answer).permalink;
      if (answer.status === 200 && typeof link === 'string' && link.startsWith('https://') && link.length <= 2_000) return link;
    } catch {
      // The post is out; only its address is missing.
    }
    return profileOf(ctx);
  }
}

const profileOf = (ctx: CallContext) => `https://www.threads.com/@${ctx.account.handle || ''}`;

/** Waits `ms`, or rejects when `signal` aborts first. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    }, { once: true });
  });
}
