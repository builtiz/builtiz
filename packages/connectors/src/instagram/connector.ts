import { createHash, randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type Connection,
  type Connector,
  type ContentMedia,
  type ContentVideo,
  type HttpAnswer,
  type HttpRequest,
  type Outcome,
  type Prepared,
  type ScheduleCheck,
  type ScheduleInput,
  type Secrets,
} from '../contract.js';
import { isMetaUsername, pictureOf, refreshedPicture } from '../picture.js';
import { overLimit, tagsOver } from '../rules.js';
import { INSTAGRAM_CAROUSEL_MAX, INSTAGRAM_POSTS_PER_DAY, INSTAGRAM_RULES, INSTAGRAM_VIDEO } from './rules.js';

/**
 * Instagram, posting to a person's professional account through Builtiz's Meta app with Unified Login (Register 14 Dec
 * 2026, networks 1): Facebook Login for Business with Builtiz's configuration, read 14 Dec 2026 from Meta's Unified
 * Login pages (get started, authentication, permissions, eligibility and troubleshooting) and Meta's content
 * publishing pages. Until Meta's App Review passes, only people with a role on the app (its Instagram Testers) connect.
 *
 * - **Sign-in.** Meta's page (`/dialog/oauth` with `config_id`): the person logs in with Facebook or Instagram, picks a
 *   business portfolio, then the Instagram account to share. The code becomes a token of that portfolio's system user,
 *   which by Builtiz's configuration does not end; it stops working when the person removes Builtiz from the portfolio.
 *   The account comes from `/me/assigned_instagram_accounts`; the portfolio's id is kept with the token.
 * - **A post is two calls:** a container, then its publish, as Threads. The container's id, with marks of the words and
 *   of the media sent, is the post's key, saved before the publish, so a lost answer is settled by the container's
 *   status (`PUBLISHED` or not). A container is used again only for the very same words and media.
 * - **Images by address:** Meta fetches each from Builtiz's own address while the post is sent. A carousel's items
 *   are each made and waited for, then the carousel.
 * - **A Reel by upload:** the container is made with `upload_type=resumable` and the video's bytes go to Meta's
 *   upload address in Builtiz's own call, read from storage as they are sent.
 *
 * Every call carries the token in its query or its form, as Meta documents: no answer, `detail` or log line here ever
 * holds a URL, so a token never leaves this file. Meta's own words are kept for support, scrubbed, and never shown.
 */
export interface InstagramConfig {
  /** Builtiz's Meta app for Instagram (`INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`). Empty: Instagram is not offered. */
  appId: string;
  appSecret: string;
  /** The Facebook Login for Business configuration (`INSTAGRAM_CONFIG_ID`): the token kind, the account and the permissions. */
  configId: string;
  /** Meta's sign-in page, its API and its upload host. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
  uploadUrl: string;
  /** Between two reads of a container that is still being made. Tests: less. */
  pollMs?: number;
}

export const INSTAGRAM_DEFAULTS: Omit<InstagramConfig, 'appId' | 'appSecret' | 'configId'> = {
  authUrl: 'https://www.facebook.com',
  apiUrl: 'https://graph.facebook.com',
  uploadUrl: 'https://rupload.facebook.com',
};

/** The Graph version the pages were read at (14 Dec 2026). */
export const INSTAGRAM_GRAPH_VERSION = 'v27.0';
/** What Builtiz's configuration asks for: `instagram_basic` reads the account, `instagram_content_publish` posts. */
export const INSTAGRAM_PERMISSIONS = ['instagram_basic', 'instagram_content_publish'] as const;

const CALL_TIMEOUT_MS = 10_000;
const PUBLISH_TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
/** Instagram has no documented time to come back after a limit; its counts run over a rolling day. */
const LIMIT_WAIT_MS = 60 * 60_000;
/** How long a published container's post may be missing from the account's list before the profile stands in. */
const UNLISTED_GIVE_UP_MS = 10 * 60_000;
/** Meta's times are whole seconds; a post's is to the millisecond. */
const CLOCK_SLACK_S = 60;
/** Between two reads of a container (Meta suggests once a minute for a video; an image is usually ready in seconds). */
const POLL_MS = 2_000;

/** A container's, a post's or an account's id at Meta: digits only, never one of Builtiz's own keys. */
const isMetaId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,30}$/.test(value);
const markOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/**
 * What a post is made of, as a mark: `<n>x<mark>` for images (which files, in which order, with which descriptions),
 * `v<mark>` for a video (which file). A container is used again only for the very same media.
 */
function mediaMark(media: readonly ContentMedia[], video?: ContentVideo): string {
  if (video) return `v${markOf(video.id)}`;
  return `${media.length}x${markOf(media.map((image) => `${image.id}\u0000${image.description}`).join('\u0001'))}`;
}

/** The post's key: `<container>:<mark of the words>:<media mark>`. */
const keyOf = (containerId: string, text: string, media: readonly ContentMedia[], video?: ContentVideo) => `${containerId}:${markOf(text)}:${mediaMark(media, video)}`;

/** What a key says, or undefined for one Builtiz wrote before a container was made. */
function containerOf(postKey: string | undefined): { id: string; words: string; images: number; video: boolean } | undefined {
  const [id, words, media, ...rest] = (postKey ?? '').split(':');
  if (!isMetaId(id) || rest.length > 0 || !/^[0-9a-f]{12}$/.test(words ?? '') || !/^(\d{1,2}x|v)[0-9a-f]{12}$/.test(media ?? '')) return undefined;
  const video = media!.startsWith('v');
  return { id, words: words!, images: video ? 0 : Number(media!.split('x')[0]), video };
}

function json(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Meta's refusal: its code, its subcode, its words. */
function refusal(answer: HttpAnswer): { code?: number; subcode?: number; message: string; transient: boolean } {
  const body = json(answer);
  const error = typeof body.error === 'object' && body.error !== null ? (body.error as Record<string, unknown>) : body;
  const code = typeof error.code === 'number' ? error.code : undefined;
  const subcode = typeof error.error_subcode === 'number' ? error.error_subcode : undefined;
  const words = [error.message, error.error_user_title, error.error_user_msg, error.type].filter((part) => typeof part === 'string' && part !== '');
  return { ...(code !== undefined ? { code } : {}), ...(subcode !== undefined ? { subcode } : {}), message: words.join(' '), transient: error.is_transient === true };
}

/** Cuts tokens (`EAA…`, `IG…`), app tokens (`id|secret`), app secrets (32 hex) and addresses out of Meta's words. */
export function scrubInstagram(words: string): string {
  return words
    .replace(/\b\d{5,30}\|[A-Za-z0-9_-]{16,}/g, '[app token]')
    // A token has small letters or digits; a name all in capitals has neither and stays.
    .replace(/\b(?:EAA|IG)([A-Za-z0-9_-]{16,})/g, (word, rest: string) => (/[a-z0-9]/.test(rest) ? '[token]' : word))
    .replace(/\b[0-9a-f]{32}\b/gi, '[secret]')
    .replace(/\bhttps?:\/\/\S+/gi, '[address]')
    .replace(/\bhttps?%3A%2F%2F\S+/gi, '[address]')
    // The whole word that holds one of our own addresses.
    .replace(/(?<!\S)\S*\/m\/[0-9a-f-]{36}\/\S*/gi, '[address]')
    .replace(/(?<!\S)\S*post-images\S*/gi, '[address]');
}

function detail(answer: HttpAnswer): string {
  const { code, subcode, message } = refusal(answer);
  return `answered ${[answer.status, code, subcode, scrubInstagram(message)].filter((part) => part !== undefined && part !== '').join(' ')}`.slice(0, 500);
}

const failure = (error: unknown) => scrubInstagram(error instanceof Error ? error.message : String(error)).slice(0, 300);

type Refused = Exclude<Outcome, { kind: 'posted' }>;

/**
 * What a refused call means (Meta's Graph errors and the content publishing error codes, read 14 Dec 2026). `step`:
 * a refusal while the container is made never wrote a post, so even a server error there is "not sent"; at the
 * publish it may come after the write, so it is unclear.
 */
export function classifyInstagramAnswer(answer: HttpAnswer, step: 'container' | 'publish', now: Date): Refused {
  const text = detail(answer);
  const { code, subcode, message, transient } = refusal(answer);
  // 190: the token is no good (the person removed Builtiz from the portfolio, or moved the account).
  if (code === 190) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // (#10) "not business or creator": the account was switched back to a personal one; the person switches and reconnects.
  if (code === 10 && /business or creator/i.test(message)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // 10 and 200-299: a permission is missing.
  if (code === 10 || (code !== undefined && code >= 200 && code <= 299)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  // 368: blocked for a while for what Meta calls abuse.
  if (code === 368) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
  // 2207042: the account's posts for the day are used. 4, 17, 32, 613, 80002: rate limits.
  if (subcode === 2207042 || answer.status === 429 || code === 4 || code === 17 || code === 32 || code === 613 || code === 80002) return { kind: 'limited', retryAt: new Date(now.getTime() + LIMIT_WAIT_MS), detail: text };
  // Media Meta refused. Each wrote nothing.
  if (subcode === 2207004) return { kind: 'rejected', problem: 'image_too_large', detail: text };
  if (subcode === 2207009 || subcode === 2207005 || subcode === 2207023) return { kind: 'rejected', problem: 'image_refused', detail: text };
  if (subcode === 2207026 || subcode === 2207076) return { kind: 'rejected', problem: 'video_refused', detail: text };
  if (subcode === 2207028) return { kind: 'rejected', problem: 'images_not_taken', detail: text };
  // 2207003 too slow, 2207052 could not fetch: Meta could not read the file from Builtiz. Nothing was written; tried again.
  if (subcode === 2207003 || subcode === 2207052) return { kind: 'not_sent', detail: text };
  // 9007 / 2207027: the container is not ready yet; 2207020: it expired. Nothing was published; tried again.
  if (code === 9007 || subcode === 2207027 || subcode === 2207020) return { kind: 'not_sent', detail: text };
  // 2207001 / 2207032 and server errors: Meta's own trouble.
  if (answer.status >= 500 || transient || code === 1 || code === 2 || subcode === 2207001 || subcode === 2207032) return step === 'container' ? { kind: 'not_sent', detail: text } : { kind: 'unknown', detail: text };
  if (answer.status >= 200 && answer.status < 300) return step === 'container' ? { kind: 'not_sent', detail: `${text} without an id` } : { kind: 'unknown', detail: `${text} without an id` };
  // A proxy's refusal with no Graph error in it: Meta did not say no.
  if (code === undefined && message === '' && [403, 407, 408].includes(answer.status)) return step === 'container' ? { kind: 'not_sent', detail: text } : { kind: 'unknown', detail: text };
  return { kind: 'rejected', problem: 'refused', detail: text };
}

type Status = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

/** The day's count before Schedule: at most `INSTAGRAM_POSTS_PER_DAY` in any 24 hours around the post. */
export async function instagramScheduleCheck(input: ScheduleInput): Promise<ScheduleCheck> {
  const at = input.publishAt.getTime();
  const posts = await input.postsSince(new Date(at - DAY_MS));
  // The day before the post, and each window of 24 hours that holds it: the post fits only where every one has room.
  const times = posts.map((post) => post.publishAt.getTime()).filter((time) => time > at - DAY_MS && time < at + DAY_MS).sort((a, b) => a - b);
  for (const start of [at - DAY_MS + 1, ...times.filter((time) => time < at), at]) {
    const inside = times.filter((time) => time >= start && time < start + DAY_MS).length;
    if (inside >= INSTAGRAM_POSTS_PER_DAY) {
      // The window frees once its first post is 24 hours old.
      const first = times.find((time) => time >= start)!;
      return { kind: 'left_out', problem: 'daily_cap', until: new Date(Math.max(first + DAY_MS, at)) };
    }
  }
  return { kind: 'fits' };
}

export function instagramConnector(config: InstagramConfig): Connector {
  const api = (path: string, query: Record<string, string> = {}) => {
    const url = new URL(`/${INSTAGRAM_GRAPH_VERSION}${path}`, config.apiUrl);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return url.toString();
  };
  const form = (fields: Record<string, string>) => ({
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    bytes: Buffer.from(new URLSearchParams(fields).toString()),
  });
  const appToken = () => `${config.appId}|${config.appSecret}`;
  const pollMs = config.pollMs ?? POLL_MS;
  const tokenOf = (ctx: CallContext) => ctx.secrets.accessToken ?? '';
  const userOf = (ctx: CallContext) => ctx.secrets.userId ?? ctx.account.networkAccountId;

  /** The token's permissions from `debug_token`. Best effort: undefined when they could not be read. */
  async function permissionsOf(ctx: BaseContext, token: string): Promise<string[] | undefined> {
    try {
      const answer = await ctx.http.request({ method: 'GET', url: api('/debug_token', { input_token: token, access_token: appToken() }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      const data = json(answer).data as Record<string, unknown> | undefined;
      if (answer.status !== 200 || !data || data.is_valid === false) return undefined;
      return Array.isArray(data.scopes) ? data.scopes.filter((scope): scope is string => typeof scope === 'string') : undefined;
    } catch {
      return undefined;
    }
  }

  /** A container's status; an `Outcome` when Meta refused the read itself. Throws when no answer came. */
  async function statusOf(ctx: CallContext, containerId: string, signal?: AbortSignal): Promise<{ status: Status | 'GONE'; error?: string } | Refused> {
    const answer = await ctx.http.request({
      method: 'GET',
      url: api(`/${containerId}`, { fields: 'id,status_code,status', access_token: tokenOf(ctx) }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 100_000,
      ...(signal ? { signal } : {}),
    });
    if (answer.status === 200) {
      const body = json(answer);
      const status = body.status_code;
      if (status === 'IN_PROGRESS' || status === 'FINISHED' || status === 'PUBLISHED' || status === 'ERROR' || status === 'EXPIRED') {
        return { status, ...(typeof body.status === 'string' ? { error: scrubInstagram(body.status).slice(0, 100) } : {}) };
      }
      throw new Error(`the container's status read ${detail(answer)}`);
    }
    const outcome = classifyInstagramAnswer(answer, 'container', ctx.now());
    if (outcome.kind === 'auth' || outcome.kind === 'limited') return outcome;
    // 100 with subcode 33: no such object for this token (Meta no longer has the container).
    const { code, subcode } = refusal(answer);
    if (code === 100 && subcode === 33) return { status: 'GONE' };
    throw new Error(`the container's status read ${detail(answer)}`);
  }

  /** A refused sign-in found before the publish, handed to `publish`, which answers it without calling Meta (as Threads). */
  const carry = (outcome: Extract<Outcome, { kind: 'auth' }>, token: string): Prepared => ({ refused: outcome, refusedWith: token });

  /** Makes one container: its id, or what Meta answered instead. A container is not a post, so a lost answer sends nothing. */
  async function make(ctx: CallContext, fields: Record<string, string>, signal?: AbortSignal): Promise<{ id: string; uri?: string } | Refused> {
    let answer: HttpAnswer;
    try {
      answer = await ctx.http.request({ method: 'POST', url: api(`/${userOf(ctx)}/media`), ...form({ ...fields, access_token: tokenOf(ctx) }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000, ...(signal ? { signal } : {}) });
    } catch (error) {
      return { kind: 'not_sent', detail: `the container: ${failure(error)}` };
    }
    const body = json(answer);
    if (answer.status === 200 && isMetaId(body.id)) return { id: body.id, ...(typeof body.uri === 'string' ? { uri: body.uri } : {}) };
    return classifyInstagramAnswer(answer, 'container', ctx.now());
  }

  /** Reads a container until it is FINISHED, or why it stopped: `ERROR <why>`, expired, gone, a refusal, or out of time. */
  async function untilFinished(ctx: CallContext, id: string, clock: AbortSignal): Promise<'FINISHED' | 'PUBLISHED' | string | Refused> {
    for (;;) {
      if (clock.aborted) return 'out of time while Instagram made it';
      try {
        const read = await statusOf(ctx, id, clock);
        if ('kind' in read) return read;
        if (read.status === 'FINISHED' || read.status === 'PUBLISHED') return read.status;
        if (read.status === 'ERROR') return `ERROR ${read.error ?? 'UNKNOWN'}`;
        if (read.status !== 'IN_PROGRESS') return `the container is ${read.status.toLowerCase()}`;
      } catch {
        if (clock.aborted) return 'out of time while Instagram made it';
      }
      try {
        await pause(pollMs, clock);
      } catch {
        return 'out of time while Instagram made it';
      }
    }
  }

  /** Sends a Reel's bytes to Meta's upload address for its container. */
  async function upload(ctx: CallContext, containerId: string, video: ContentVideo, signal?: AbortSignal): Promise<true | Refused> {
    let answer: HttpAnswer;
    try {
      const body = await video.open(0, signal);
      const request: HttpRequest = {
        method: 'POST',
        url: new URL(`/ig-api-upload/${INSTAGRAM_GRAPH_VERSION}/${containerId}`, config.uploadUrl).toString(),
        headers: { authorization: `OAuth ${tokenOf(ctx)}`, offset: '0', file_size: String(video.bytes), 'content-type': 'application/octet-stream' },
        stream: { length: video.bytes, body },
        // The bytes stream at the worker's pace; the job's own clock stops it.
        timeoutMs: 280_000,
        maxBytes: 100_000,
        ...(signal ? { signal } : {}),
      };
      answer = await ctx.http.request(request);
    } catch (error) {
      return { kind: 'not_sent', detail: `the video upload: ${failure(error)}` };
    }
    if (answer.status === 200 && json(answer).success !== false) return true;
    const outcome = classifyInstagramAnswer(answer, 'container', ctx.now());
    return outcome.kind === 'rejected' && outcome.problem === 'refused' ? { kind: 'rejected', problem: 'video_refused', detail: outcome.detail } : outcome;
  }

  async function readConnectedProfile(ctx: CallContext) {
    const id = ctx.account.networkAccountId;
    const { accessToken: token, userId } = ctx.secrets;
    if (!isMetaId(id) || !token?.trim() || (userId !== undefined && userId !== id)) {
      throw new Error('the sign-in did not confirm the connected Instagram account');
    }
    const who = await ctx.http.request({
      method: 'GET',
      url: api(`/${id}`, { fields: 'id,username,profile_picture_url', access_token: token }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 100_000,
    });
    if (who.status !== 200) throw new Error(`profile ${detail(who)}`);
    const person = json(who);
    if (Object.hasOwn(person, 'error') || person.id !== id || !isMetaUsername(person.username)) {
      throw new Error('the profile did not confirm the connected Instagram account');
    }
    // The ID confirms whose photo this is. Only opening a profile depends on the saved username.
    return { person, usernameMatches: person.username.toLowerCase() === ctx.account.handle.toLowerCase() };
  }

  return {
    network: 'instagram',
    rules: INSTAGRAM_RULES,
    sendsUnderEarlierKey: true,
    // Instagram names each post itself (the container); this key only stands until the container is made.
    newPostKey: () => `builtiz-${randomUUID()}`,

    signInAddress({ state, returnTo }) {
      const url = new URL(`/${INSTAGRAM_GRAPH_VERSION}/dialog/oauth`, config.authUrl);
      url.searchParams.set('client_id', config.appId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('config_id', config.configId);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('override_default_response_type', 'true');
      url.searchParams.set('state', state);
      return url.toString();
    },

    async finishConnect({ code, returnTo, accountsHere = [], reconnecting }, ctx): Promise<Connection> {
      const call = async (request: HttpRequest) => {
        try {
          return await ctx.http.request(request);
        } catch (error) {
          throw new ConnectRefused('network_unreachable', failure(error));
        }
      };
      const exchange = await call({
        method: 'GET',
        url: api('/oauth/access_token', { client_id: config.appId, client_secret: config.appSecret, redirect_uri: returnTo, code: code.replace(/#_$/, '') }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      // A code is good once: a refusal means the person starts again; a wrong secret or return address is Builtiz's own setup.
      if (exchange.status >= 400 && exchange.status < 500 && /client secret|redirect|app secret/i.test(refusal(exchange).message)) throw new ConnectRefused('network_unreachable', `code ${detail(exchange)}`);
      if (exchange.status >= 400 && exchange.status < 500) throw new ConnectRefused('took_too_long', `code ${detail(exchange)}`);
      const granted = json(exchange);
      const accessToken = granted.access_token;
      if (exchange.status !== 200 || typeof accessToken !== 'string' || accessToken === '') throw new ConnectRefused('network_unreachable', `code ${detail(exchange)}`);
      // Builtiz's configuration asks for a token that does not end. A configuration changed to one that does names its
      // end here: the person is reminded before it and connects again then.
      const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : undefined;

      const permissions = await permissionsOf(ctx, accessToken);
      if (permissions && !permissions.includes('instagram_content_publish')) throw new ConnectRefused('posting_not_allowed', `granted ${permissions.join(',')}`);

      const business = await call({ method: 'GET', url: api('/me', { fields: 'client_business_id', access_token: accessToken }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      const clientBusinessId = business.status === 200 && isMetaId(json(business).client_business_id) ? (json(business).client_business_id as string) : '';

      const assigned = await call({ method: 'GET', url: api('/me/assigned_instagram_accounts', { fields: 'id,username', access_token: accessToken }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 200_000 });
      if (assigned.status !== 200) throw new ConnectRefused(classifyInstagramAnswer(assigned, 'container', ctx.now()).kind === 'auth' ? 'posting_not_allowed' : 'network_unreachable', `accounts ${detail(assigned)}`);
      const shared = (Array.isArray(json(assigned).data) ? (json(assigned).data as Array<Record<string, unknown>>) : []).filter((one) => isMetaId(one.id));
      // A personal account cannot be shared on Meta's page, so none shared is the person's account type (or no pick).
      if (shared.length === 0) throw new ConnectRefused('no_professional_account', 'no Instagram account was shared');
      // Meta may hand back accounts shared on an earlier connect too: the one a reconnect names, else the only one this
      // Builtiz account does not have connected yet. Anything else is the person's pick, one account at a time.
      const chosen = shared.length === 1 ? shared : reconnecting ? shared.filter((one) => one.id === reconnecting) : shared.filter((one) => !accountsHere.includes(one.id as string));
      // Every one handed back is connected already: nothing new was picked, and Builtiz cannot tell which one was.
      if (chosen.length === 0 && !reconnecting) throw new ConnectRefused('already_connected', `${shared.length} Instagram accounts were shared, all connected already`);
      if (chosen.length !== 1) throw new ConnectRefused('several_accounts', `${shared.length} Instagram accounts were shared`);
      const pick = chosen[0]!;
      const igId = pick.id as string;

      const who = await call({ method: 'GET', url: api(`/${igId}`, { fields: 'id,username,name,profile_picture_url', access_token: accessToken }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      if (who.status !== 200) {
        const outcome = classifyInstagramAnswer(who, 'container', ctx.now());
        // (#10) "not business or creator": the account was personal after all.
        if (/business or creator/i.test(refusal(who).message)) throw new ConnectRefused('no_professional_account', `profile ${detail(who)}`);
        throw new ConnectRefused(outcome.kind === 'auth' ? 'posting_not_allowed' : 'network_unreachable', `profile ${detail(who)}`);
      }
      const person = json(who);
      const username = typeof person.username === 'string' && /^[A-Za-z0-9._]{1,30}$/.test(person.username) ? person.username : typeof pick.username === 'string' ? (pick.username as string) : '';
      const name = typeof person.name === 'string' ? Array.from(person.name.trim()).slice(0, 100).join('') : '';
      const picture = pictureOf(person.profile_picture_url);
      const now = ctx.now().getTime();
      return {
        account: { networkAccountId: igId, handle: username, name, serverUrl: '', avatarUrl: picture },
        secrets: { accessToken, userId: igId, clientBusinessId, issuedAt: String(now), ...(seconds ? { expiresAt: String(now + seconds * 1000) } : {}) },
        signInEndsAt: seconds ? new Date(now + seconds * 1000) : null,
        verifiedCapabilities: capabilitiesFromScopes(permissions, { publish: ['instagram_content_publish'], read_profile: ['instagram_basic'] }),
      };
    },

    // The token does not end (Builtiz's configuration); one that does is the person's to renew, by connecting again.
    needsRefresh: () => false,

    async refresh(_account, secrets, ctx) {
      const expiresAt = Number(secrets.expiresAt);
      if (Number.isFinite(expiresAt) && expiresAt <= ctx.now().getTime()) throw new SignInEnded('needs_reconnecting', 'the Instagram sign-in reached its end');
      return secrets;
    },

    async readPicture(ctx) {
      const { person } = await readConnectedProfile(ctx);
      if (!Object.hasOwn(person, 'profile_picture_url')) return null;
      return refreshedPicture(person.profile_picture_url);
    },

    async confirmProfile(ctx) {
      const { handle } = ctx.account;
      if (!isMetaUsername(handle)) return false;
      return (await readConnectedProfile(ctx)).usernameMatches;
    },

    // Meta documents no call that ends this sign-in for the app. Disconnect deletes Builtiz's copy; the person removes
    // Builtiz in Meta Business (Settings, Integrations, Connected apps), as the Disconnect dialog says.
    async signOut() {},

    beforeSchedule: instagramScheduleCheck,

    async prepare(ctx, content, signal, postKey, uploadSignal) {
      if (overLimit('instagram', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length Instagram takes' };
      const tags = tagsOver('instagram', content.text);
      if (tags) return { kind: 'rejected', problem: 'refused', detail: `${tags.count} ${tags.kind}, and Instagram takes ${tags.max}` };
      const media = content.media ?? [];
      const video = content.video;
      if (video && media.length > 0) return { kind: 'rejected', problem: 'images_not_taken', detail: 'images and a video in one post' };
      if (!video && media.length === 0) return { kind: 'rejected', problem: 'images_not_taken', detail: 'Instagram needs an image or a video' };
      if (media.length > INSTAGRAM_CAROUSEL_MAX) return { kind: 'rejected', problem: 'images_not_taken', detail: `${media.length} images, and Instagram takes ${INSTAGRAM_CAROUSEL_MAX}` };
      if (video && video.bytes > INSTAGRAM_VIDEO.maxBytes) return { kind: 'rejected', problem: 'video_refused', detail: `a video of ${video.bytes} bytes, and Instagram takes ${INSTAGRAM_VIDEO.maxBytes}` };
      for (const [at, image] of media.entries()) {
        if (image.contentType !== 'image/jpeg') return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1} is ${image.contentType}, and Instagram takes JPEG` };
        if (!image.url) return { kind: 'not_sent', detail: `image ${at + 1} has no address for Instagram to fetch it from` };
      }
      const token = tokenOf(ctx);
      // A container from an earlier try that is still good is used again, only for the same words and media: never a
      // second container for one post. A published one is settled by the engine's check, never sent again.
      const before = containerOf(postKey);
      if (before) {
        let earlier;
        try {
          earlier = await statusOf(ctx, before.id);
        } catch (error) {
          return { kind: 'not_sent', detail: `the earlier container could not be read: ${failure(error)}` };
        }
        if ('kind' in earlier) return earlier.kind === 'auth' ? { prepared: carry(earlier, token) } : earlier;
        if (earlier.status === 'PUBLISHED') return { kind: 'unknown', detail: 'the earlier container is already published' };
        const same = postKey === keyOf(before.id, content.text, media, video);
        if ((earlier.status === 'FINISHED' || earlier.status === 'IN_PROGRESS') && same) return { prepared: { containerId: before.id, video: Boolean(video), images: media.length }, postKey: postKey! };
        // ERROR, EXPIRED, gone, or made for other words or media: a new container.
      }
      const caption: Record<string, string> = content.text !== '' ? { caption: content.text } : {};
      const imageFields = (image: ContentMedia): Record<string, string> => ({ image_url: image.url!, ...(image.description !== '' ? { alt_text: image.description } : {}) });
      const ofImage = (outcome: Refused, at: number): Refused | { prepared: Prepared } => {
        if (outcome.kind === 'auth') return { prepared: carry(outcome, token) };
        if (outcome.kind === 'rejected' && outcome.problem === 'refused') return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1}: ${outcome.detail}` };
        return outcome;
      };

      if (video) {
        const made = await make(ctx, { media_type: 'REELS', upload_type: 'resumable', share_to_feed: 'true', ...caption }, signal);
        if (!('id' in made)) return made.kind === 'auth' ? { prepared: carry(made, token) } : made;
        const sent = await upload(ctx, made.id, video, uploadSignal ?? signal);
        if (sent !== true) return sent.kind === 'auth' ? { prepared: carry(sent, token) } : sent;
        return { prepared: { containerId: made.id, video: true, images: 0 }, postKey: keyOf(made.id, content.text, media, video) };
      }
      if (media.length === 1) {
        const made = await make(ctx, { ...imageFields(media[0]!), ...caption }, uploadSignal ?? signal);
        if (!('id' in made)) return ofImage(made, 0);
        return { prepared: { containerId: made.id, video: false, images: 1 }, postKey: keyOf(made.id, content.text, media) };
      }
      // A carousel: each image its own container, each waited for so a failed fetch names its image, then the carousel.
      const clock = uploadSignal ?? signal ?? AbortSignal.timeout(120_000);
      const items = await Promise.all(media.map((image) => make(ctx, { ...imageFields(image), is_carousel_item: 'true' }, clock)));
      for (const [at, item] of items.entries()) if (!('id' in item)) return ofImage(item, at);
      const ids = items.map((item) => (item as { id: string }).id);
      const waited = await Promise.all(ids.map((id) => untilFinished(ctx, id, clock)));
      for (const [at, read] of waited.entries()) {
        if (read === 'FINISHED') continue;
        if (typeof read === 'object') return ofImage(read, at);
        // Meta could not fetch it from Builtiz (2207003, 2207052): nothing posted, tried again.
        if (read.startsWith('ERROR ') && /2207003|2207052/.test(read)) return { kind: 'not_sent', detail: `image ${at + 1}: the container failed: ${read.slice(6)}` };
        if (read.startsWith('ERROR ')) return { kind: 'rejected', problem: 'image_refused', detail: `image ${at + 1}: the container failed: ${read.slice(6)}` };
        return { kind: 'not_sent', detail: `image ${at + 1}: ${read}` };
      }
      // On the images' clock, as its items: the extras' 30 seconds may be spent by the time Meta finished them.
      const made = await make(ctx, { media_type: 'CAROUSEL', children: ids.join(','), ...caption }, clock);
      if (!('id' in made)) return made.kind === 'auth' ? { prepared: carry(made, token) } : made;
      return { prepared: { containerId: made.id, video: false, images: media.length }, postKey: keyOf(made.id, content.text, media) };
    },

    async waitUntilReady(ctx, prepared, postKey, signal) {
      if (prepared.refused) return;
      const containerId = typeof prepared.containerId === 'string' ? prepared.containerId : (containerOf(postKey)?.id ?? postKey);
      const read = await untilFinished(ctx, containerId, signal);
      if (read === 'FINISHED') return;
      if (read === 'PUBLISHED') return { kind: 'unknown', detail: 'the container is already published' };
      if (typeof read === 'object') {
        if (read.kind !== 'auth') return read;
        Object.assign(prepared, carry(read, tokenOf(ctx)));
        return;
      }
      const isVideo = prepared.video === true || containerOf(postKey)?.video === true;
      if (read.startsWith('ERROR ')) {
        const why = read.slice(6);
        // Meta could not fetch an image from Builtiz (2207003, 2207052): nothing posted, a new container next time.
        if (/2207003|2207052/.test(why)) return { kind: 'not_sent', detail: `the container failed: ${why}` };
        return { kind: 'rejected', problem: isVideo ? 'video_refused' : prepared.images === 1 ? 'image_refused' : 'refused', detail: `the container failed: ${why}` };
      }
      // Out of time (a Reel still processing) or expired: nothing was published; the next try uses or replaces it.
      return { kind: 'not_sent', detail: read };
    },

    async publish(ctx, prepared, postKey, signal): Promise<Outcome> {
      const refused = prepared.refused as Extract<Outcome, { kind: 'auth' }> | undefined;
      if (refused) {
        if (tokenOf(ctx) !== prepared.refusedWith) return { kind: 'not_sent', detail: 'the sign-in changed after the container step' };
        return refused;
      }
      const containerId = typeof prepared.containerId === 'string' ? prepared.containerId : (containerOf(postKey)?.id ?? postKey);
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api(`/${userOf(ctx)}/media_publish`),
          ...form({ creation_id: containerId, access_token: tokenOf(ctx) }),
          timeoutMs: PUBLISH_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: failure(error) } : { kind: 'unknown', detail: failure(error) };
      }
      const id = json(answer).id;
      // "Always returned". `config_issue` and `caption_add_on_attachment_status` are "a signal to reconcile rather than
      // an error": posted, with what Meta said kept in the log by the engine's detail.
      if (answer.status === 200 && isMetaId(id)) return { kind: 'posted', externalId: id, url: await permalink(ctx, id) };
      const outcome = classifyInstagramAnswer(answer, 'publish', ctx.now());
      if (outcome.kind === 'unknown') return outcome;
      // Any refusal of a container that reads published after all, or is gone, is unclear, never failed or put back as unsent: a
      // "not sent" post may be sent again under a new key (Threads' rule, review 13 Dec).
      try {
        const read = await statusOf(ctx, containerId);
        if (outcome.kind === 'auth' && 'kind' in read && read.kind === 'auth') return outcome;
        // Gone says nothing either way (it may have published before it lapsed), as in `findPost`.
        if ('kind' in read || read.status === 'PUBLISHED' || read.status === 'GONE') {
          return { kind: 'unknown', detail: `${outcome.detail}; the container is ${'kind' in read ? 'unreadable' : read.status === 'GONE' ? 'gone' : 'published'}` };
        }
      } catch {
        return { kind: 'unknown', detail: `${outcome.detail}; the container could not be read` };
      }
      return outcome;
    },

    async findPost(ctx, { postKey, sentAfter, triedAt }) {
      const container = containerOf(postKey);
      if (!container && /^\d/.test(postKey)) throw new Error('the post key does not read as a container');
      // Builtiz's own key: no container was made under it, so nothing was published.
      if (!container) return 'absent';
      const read = await statusOf(ctx, container.id);
      if ('kind' in read) {
        if (read.kind === 'auth') return 'cannot_check';
        throw new Error(`the container could not be read: ${read.detail}`);
      }
      // Meta no longer has the container, so its status says nothing. The post is found by its words among the account's
      // newest; without them Builtiz cannot tell, so the person is asked: "absent" would send it again, and reading again
      // would leave it Checking with nobody told.
      if (read.status === 'GONE') {
        const { worded } = await listed(ctx, container, sentAfter);
        return worded.length === 1 ? foundOf(ctx, worded[0]!) : 'cannot_check';
      }
      // Not published. A publish whose answer was lost may still be running at Meta (FINISHED, or IN_PROGRESS, which
      // Meta calls "still in the publishing process"): read again for 2 minutes after the last try before "absent".
      if (read.status !== 'PUBLISHED') {
        const since = Math.max(sentAfter.getTime(), triedAt?.getTime() ?? 0);
        const mayStillPublish = read.status === 'FINISHED' || read.status === 'IN_PROGRESS';
        if (mayStillPublish && ctx.now().getTime() - since < 2 * 60_000) throw new Error('the container is not published yet; read again');
        return 'absent';
      }
      // Published. The status names no post, so the post is found among the account's newest. Its words tell it apart
      // from posts made around it (the key holds their mark). A post with no caption (Instagram dropped it, or the post had
      // no words) is this one only when it is the only one of its kind and time; a post with other words is someone
      // else's, so this one is not listed yet.
      const { worded, uncaptioned } = await listed(ctx, container, sentAfter);
      const found = worded.length > 0 ? worded : uncaptioned;
      if (found.length === 1) return foundOf(ctx, found[0]!);
      // Published but not listed yet, or more than one could be it: read again later, never "absent". The container
      // already proves it is out, so 10 minutes on the profile stands in.
      const since = Math.max(sentAfter.getTime(), triedAt?.getTime() ?? 0);
      if (ctx.now().getTime() - since > UNLISTED_GIVE_UP_MS) return { externalId: container.id, url: profileOf(ctx) };
      throw new Error(found.length > 1 ? 'the container is published, and more than one post in the list could be it' : 'the container is published, but its post is not in the list yet');
    },
  };

  /**
   * The account's posts made since the post's time that could be this one: of the right kind and, for a carousel, the
   * right number of images; split into those carrying its words' mark and those with no caption. Throws on a failed read.
   */
  async function listed(ctx: CallContext, container: NonNullable<ReturnType<typeof containerOf>>, sentAfter: Date) {
    const answer = await ctx.http.request({
      method: 'GET',
      url: api(`/${userOf(ctx)}/media`, { fields: 'id,caption,media_type,timestamp,permalink,children{id}', since: String(Math.floor(sentAfter.getTime() / 1000) - CLOCK_SLACK_S), limit: '50', access_token: tokenOf(ctx) }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 1_000_000,
    });
    if (answer.status !== 200) throw new Error(`the posts list ${detail(answer)}`);
    const data = Array.isArray(json(answer).data) ? (json(answer).data as Array<Record<string, unknown>>) : [];
    const kind = container.video ? 'VIDEO' : container.images > 1 ? 'CAROUSEL_ALBUM' : 'IMAGE';
    const from = sentAfter.getTime() - CLOCK_SLACK_S * 1000;
    const matches = data.filter((post) => {
      if (!isMetaId(post.id) || post.media_type !== kind) return false;
      const at = typeof post.timestamp === 'string' ? Date.parse(post.timestamp) : NaN;
      if (Number.isFinite(at) && at < from) return false;
      if (kind !== 'CAROUSEL_ALBUM') return true;
      const children = (post.children as { data?: unknown[] } | undefined)?.data;
      return !Array.isArray(children) || children.length === container.images;
    });
    return {
      worded: matches.filter((post) => typeof post.caption === 'string' && markOf(post.caption) === container.words),
      uncaptioned: matches.filter((post) => typeof post.caption !== 'string' || post.caption === ''),
    };
  }

  /** A listed post as the check's answer, with its address (the profile's when Meta gives none). */
  function foundOf(ctx: CallContext, post: Record<string, unknown>): { externalId: string; url: string } {
    const url = typeof post.permalink === 'string' && post.permalink.startsWith('https://') ? post.permalink : profileOf(ctx);
    return { externalId: post.id as string, url };
  }

  /** The post's address, read once it is published; the profile's when Meta does not say. Never fails the post. */
  async function permalink(ctx: CallContext, id: string): Promise<string> {
    try {
      const answer = await ctx.http.request({ method: 'GET', url: api(`/${id}`, { fields: 'permalink', access_token: tokenOf(ctx) }), timeoutMs: 5_000, maxBytes: 100_000 });
      const link = json(answer).permalink;
      if (answer.status === 200 && typeof link === 'string' && link.startsWith('https://') && link.length <= 2_000) return link;
    } catch {
      // The post is out; only its address is missing.
    }
    return profileOf(ctx);
  }
}

const profileOf = (ctx: CallContext) => `https://www.instagram.com/${ctx.account.handle || ''}`;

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

/** A secrets bag as the connector writes it, for the live check. */
export type InstagramSecrets = Secrets & { accessToken: string; userId: string };
