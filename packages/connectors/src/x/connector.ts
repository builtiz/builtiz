import { randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  PassExpired,
  SignInEnded,
  type CallContext,
  type Connection,
  type Connector,
  type HttpAnswer,
  type Outcome,
  type ScheduleCheck,
  type ScheduleInput,
} from '../contract.js';
import { imageFilename, multipart } from '../multipart.js';
import { overLimit } from '../rules.js';
import { xCountsAsLinkPost, xLinks } from './count.js';
import { X_FIRST_WEEK, X_RULES } from './rules.js';

/**
 * X, posting as a person through Builtiz's own X app (OAuth 2.0 with PKCE), read from docs.x.com on 25 Nov 2026
 * (OAuth 2.0 authorization code and user access token, create post, user posts, rate limits, response codes,
 * pricing). The posting app is apart from the app for signing in to Builtiz: X keeps one live grant per person per
 * app, so a sign-in to one would end the other.
 *
 * What shapes it: X bills Builtiz for every post ($0.015, $0.20 with a link) and every post read ($0.005), so a
 * lost reply is checked with as few reads as can settle it, and the allowance and the daily cap are counted before
 * Schedule. X takes no key of ours: a post is found again by its words among the account's newest posts.
 */
export interface XConfig {
  /** Builtiz's X app for posting (`X_POSTING_CLIENT_ID`, `X_POSTING_CLIENT_SECRET`). Empty: X is not offered. */
  clientId: string;
  clientSecret: string;
  /** X's sign-in page and its API. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
  /**
   * Posts with a link an account may schedule a month, where no plan counts them (billing off, or an account billing
   * does not cover yet): Builder's 25 (decided 27 Nov 2026). With a plan, `ScheduleInput.plan` says the number.
   */
  linkPostsPerMonth: number;
  /** Posts an account may schedule for one day, and in its first week on Builtiz (decided 25 Nov 2026: 25 and 10). */
  postsPerDay: number;
  postsPerDayFirstWeek: number;
  /**
   * The allowance and the daily cap apply: on for the hosted copy, where Builtiz pays X; off on a self-hosted copy,
   * whose owner pays their own X app (decided 28 Nov 2026). Off, X has no check before Schedule.
   */
  caps?: boolean;
}

export const X_DEFAULTS: Omit<XConfig, 'clientId' | 'clientSecret'> = {
  authUrl: 'https://x.com',
  apiUrl: 'https://api.x.com',
  linkPostsPerMonth: 25,
  postsPerDay: 25,
  postsPerDayFirstWeek: X_FIRST_WEEK.postsPerDay,
};

/**
 * Always the same set. `tweet.write`, `tweet.read` and `users.read` post and read back; `offline.access` gives the
 * refresh token; `media.write` is for images, asked now so adding them later needs no new sign-in.
 */
export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media.write'] as const;
/** Without these Builtiz cannot post or keep the sign-in: the connect is refused. */
const NEEDED_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access'];

const CREATE_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 10_000;
/** Renew a little before the 2 hours X gives an access token run out. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** A lost reply is looked for among at most this many of the account's posts ($0.005 each): three pages of 10. */
const CHECK_PAGE = 10;
const CHECK_PAGES = 3;
/** X writes a post's time in whole seconds: look from a few seconds before the post's own time. */
const CHECK_SLACK_MS = 5_000;
/** Without a time to come back from X, a limit is waited out for one window of its per-user limit. */
const LIMIT_WAIT_MS = 15 * 60_000;
/** X's own account problem (no credit, a cap) is looked at again after an hour. */
const HELD_WAIT_MS = 60 * 60_000;
const FIRST_WEEK_MS = X_FIRST_WEEK.days * 86_400_000;
/** One image's upload (`POST /2/media/upload`, the bytes in the request). */
const UPLOAD_MS = 60_000;
/** The longest X is waited on between two reads of a GIF's processing, whatever `check_after_secs` says. */
const STATUS_WAIT_MAX_MS = 5_000;
/** How far back X refuses the same words as a duplicate. */
const DUPLICATE_WINDOW_MS = 86_400_000;

function body(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** X's own words for an answer, for the log and support only: never shown to a person. */
function detail(answer: HttpAnswer): string {
  const json = body(answer);
  const first = Array.isArray(json.errors) && typeof json.errors[0] === 'object' && json.errors[0] !== null ? (json.errors[0] as Record<string, unknown>).message : undefined;
  const parts = [answer.status, json.title, json.error, json.detail ?? json.error_description ?? json.message ?? first].filter((part) => part !== undefined && part !== '');
  return `answered ${parts.join(' ')}`.slice(0, 500);
}

/** The address of a post on X. X redirects `/i/web/status/` to the post under the account's name. */
export function xPostAddress(id: string, username: string): string {
  return username ? `https://x.com/${encodeURIComponent(username)}/status/${id}` : `https://x.com/i/web/status/${id}`;
}

/** Spacing folded and characters composed alike, as X keeps them. */
function folded(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

const T_CO = /https:\/\/t\.co\/[A-Za-z0-9]+/g;
/** The media link X may write after a post's words: one t.co link at the very end, after a space or alone. */
const MEDIA_LINK_AT_END = /(^|\s)https:\/\/t\.co\/[A-Za-z0-9]+$/;

/**
 * Whether X's text of a post is the words Builtiz sent. X writes every link it finds as a t.co link and escapes `&`,
 * `<` and `>`; only X's side is unescaped, so a person's own `&amp;` stays as written. Each t.co link stands for one
 * run of ours without spaces that holds a dot (every link X makes has one), so the match never depends on Builtiz
 * finding the same links as X: a link X sees and Builtiz does not (a rare ending, Japanese right before it) still
 * matches. Everything else must be the same. No pattern is built from X's text: the pieces are compared in turn,
 * each run of ours at most once per piece.
 */
export function matchesXText(ours: string, xText: string): boolean {
  const theirs = folded(xText.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  const mine = folded(ours);
  const pieces = theirs.split(T_CO);
  if (!mine.startsWith(pieces[0]!)) return false;
  // Every end a run of ours can reach from a later start in it, it reaches from an earlier one too (a dot seen
  // before still counts): each run is tried once per piece, from the earliest start, so the work grows with the length
  // times the number of t.co links.
  const earliest = new Map<string, number>();
  // Where the run without spaces that holds each place ends.
  const runEnds = new Array<number>(mine.length + 1);
  runEnds[mine.length] = mine.length;
  for (let at = mine.length - 1; at >= 0; at -= 1) runEnds[at] = /\s/.test(mine[at]!) ? at : runEnds[at + 1]!;
  const rest = (index: number, at: number): boolean => {
    if (index === pieces.length) return at === mine.length;
    const runEnd = runEnds[at]!;
    const place = `${index}:${runEnd}`;
    const before = earliest.get(place);
    if (before !== undefined && before <= at) return false;
    earliest.set(place, at);
    const piece = pieces[index]!;
    let dot = false;
    for (let end = at + 1; end <= runEnd; end += 1) {
      if (mine[end - 1] === '.') dot = true;
      if (dot && mine.startsWith(piece, end) && rest(index + 1, end + piece.length)) return true;
    }
    return false;
  };
  return rest(1, pieces[0]!.length);
}

export function xConnector(config: XConfig): Connector {
  const api = (path: string) => `${config.apiUrl}${path}`;
  const basic = `Basic ${Buffer.from(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`).toString('base64')}`;
  const form = (values: Record<string, string>) => ({
    headers: { authorization: basic, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    bytes: Buffer.from(new URLSearchParams(values).toString()),
  });
  const bearer = (ctx: Pick<CallContext, 'secrets'>) => ({ authorization: `Bearer ${ctx.secrets.accessToken ?? ''}` });

  /** The sign-in to keep, from a token answer: the refresh token is single-use, so the new one replaces it. */
  function secretsFrom(answer: HttpAnswer, now: Date): Record<string, string> {
    const granted = body(answer);
    const accessToken = granted.access_token;
    const refreshToken = granted.refresh_token;
    if (typeof accessToken !== 'string' || accessToken === '' || typeof refreshToken !== 'string' || refreshToken === '') throw new Error('the token answer held no sign-in');
    const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : 7200;
    return { accessToken, refreshToken, expiresAt: new Date(now.getTime() + seconds * 1000).toISOString() };
  }

  const connector: Connector = {
    network: 'x',
    rules: X_RULES,
    // X takes no key of ours: this one only ties a post's tries together on our side.
    newPostKey: () => randomUUID(),

    signInAddress({ state, returnTo, codeChallenge }) {
      const url = new URL('/i/oauth2/authorize', config.authUrl);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('scope', X_SCOPES.join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },

    async finishConnect({ code, returnTo, codeVerifier }, ctx): Promise<Connection> {
      let token: HttpAnswer;
      try {
        token = await ctx.http.request({
          method: 'POST',
          url: api('/2/oauth2/token'),
          ...form({ grant_type: 'authorization_code', code, redirect_uri: returnTo, code_verifier: codeVerifier, client_id: config.clientId }),
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      // A code is good for 30 seconds and once: a refusal means the person must start again.
      // X's code lasts 30 seconds and is used once.
      if (token.status === 400) throw new ConnectRefused('took_too_long', `token ${detail(token)}`);
      if (token.status === 429) throw new ConnectRefused('limited', `token ${detail(token)}`);
      if (token.status !== 200) throw new ConnectRefused('network_unreachable', `token ${detail(token)}`);
      const granted = body(token);
      // Fails closed: an answer that names no scopes is taken as granting none.
      const scopes = typeof granted.scope === 'string' ? granted.scope.split(/\s+/) : [];
      if (NEEDED_SCOPES.some((scope) => !scopes.includes(scope))) throw new ConnectRefused('posting_not_allowed', `granted ${typeof granted.scope === 'string' ? granted.scope : 'no scope'}`);
      let secrets: Record<string, string>;
      try {
        secrets = secretsFrom(token, ctx.now());
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }

      let who: HttpAnswer;
      try {
        who = await ctx.http.request({ method: 'GET', url: api('/2/users/me?user.fields=profile_image_url'), headers: bearer({ secrets }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      // Only a suspended or locked account is the person's; any other 403 is Builtiz's own app, tried again later.
      if (who.status === 403) {
        const said = detail(who);
        const personal = /suspended|locked/i.test(said) && !/\b(app|client|project)\b/i.test(said);
        throw new ConnectRefused(personal ? 'account_cannot_post' : 'network_unreachable', `users/me ${said}`);
      }
      if (who.status !== 200) throw new ConnectRefused('network_unreachable', `users/me ${detail(who)}`);
      const person = (body(who).data ?? {}) as Record<string, unknown>;
      const id = person.id;
      if (typeof id !== 'string' || !/^[0-9]{1,25}$/.test(id)) throw new ConnectRefused('network_unreachable', 'users/me named no account');
      const username = typeof person.username === 'string' && /^[A-Za-z0-9_]{1,50}$/.test(person.username) ? person.username : '';
      const name = typeof person.name === 'string' ? Array.from(person.name.trim()).slice(0, 100).join('') : '';
      const picture = typeof person.profile_image_url === 'string' && person.profile_image_url.startsWith('https://') && person.profile_image_url.length <= 2_000 ? person.profile_image_url : null;
      return {
        account: { networkAccountId: id, handle: username, name, serverUrl: '', avatarUrl: picture },
        secrets,
        // Builtiz renews X's sign-in itself, for about 6 months from each renewal.
        signInEndsAt: null,
        verifiedCapabilities: capabilitiesFromScopes(scopes, { publish: ['tweet.write'], read_profile: ['users.read'], read_posts: ['tweet.read'], upload_media: ['media.write'] }),
        // X Premium's longer posts through the API are not documented: every account counts to 280 until checked live.
        textMax: null,
      };
    },

    needsRefresh(secrets, now) {
      const ends = Date.parse(secrets.expiresAt ?? '');
      return !Number.isFinite(ends) || ends - now.getTime() < RENEW_BEFORE_MS;
    },

    async refresh(_account, secrets, ctx) {
      const answer = await ctx.http.request({
        method: 'POST',
        url: api('/2/oauth2/token'),
        ...form({ grant_type: 'refresh_token', refresh_token: secrets.refreshToken ?? '', client_id: config.clientId }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (answer.status === 200) return secretsFrom(answer, ctx.now());
      // Only a refresh token X no longer takes ends the sign-in for good. A refused app (`invalid_client`, a wrong
      // secret of Builtiz's), a limit or a server error is Builtiz's or X's, tried again later: never every account
      // marked "needs reconnecting" at once.
      const error = body(answer).error;
      if (answer.status === 400 && (error === 'invalid_grant' || error === 'invalid_request')) throw new SignInEnded('needs_reconnecting', `refresh ${detail(answer)}`);
      throw new Error(`refresh ${detail(answer)}`);
    },

    async signOut(_account, secrets, ctx) {
      const token = secrets.refreshToken || secrets.accessToken;
      if (!token) return;
      const answer = await ctx.http.request({
        method: 'POST',
        url: api('/2/oauth2/revoke'),
        ...form({ token, token_type_hint: secrets.refreshToken ? 'refresh_token' : 'access_token', client_id: config.clientId }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (answer.status !== 200) throw new Error(`revoke ${detail(answer)}`);
    },


    async prepare(ctx, content, signal, _postKey, uploadSignal) {
      if (overLimit('x', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length X takes' };
      const images = content.media ?? [];
      // X builds the card for a link itself, from the page: nothing to prepare but the words.
      if (images.length === 0) return { prepared: { post: { text: content.text } } };
      // Each image goes up before the post is armed; one that does not stops the post, which never goes without an
      // image the person approved. Its description goes as alt text only when it has one: X bills each call
      // ($0.005). Nothing is kept for a retry: every try uploads again (X's "Your media IDs are invalid." cannot say
      // whether an upload is gone or refused, so a kept one could not be told apart).
      const mediaIds: string[] = [];
      const processing: string[] = [];
      for (const [at, image] of images.entries()) {
        if (!image.bytes) return { kind: 'not_sent', detail: `image ${at + 1} came without its bytes` };
        const uploaded = await uploadXImage(ctx, api, image, at + 1, uploadSignal ?? signal);
        if ('kind' in uploaded) return uploaded;
        mediaIds.push(uploaded.id);
        if (uploaded.processing) processing.push(uploaded.id);
        if (image.description) {
          const described = await describeXImage(ctx, api, uploaded.id, image.description, at + 1, uploadSignal ?? signal);
          if (described) return described;
        }
      }
      // With images, words may be left out; X takes a post of images alone without `text`.
      const post = { ...(content.text === '' ? {} : { text: content.text }), media: { media_ids: mediaIds } };
      return { prepared: { post, ...(processing.length > 0 ? { processing } : {}) } };
    },

    /**
     * A GIF is processed after it arrives (`processing_info` in the upload's answer): its state is read until it
     * succeeded, on the engine's wait clock, as long as X asks between reads (`check_after_secs`, at most 5 seconds).
     */
    async waitUntilReady(ctx, prepared, _postKey, signal) {
      const ids = Array.isArray(prepared.processing) ? (prepared.processing as string[]) : [];
      for (const id of ids) {
        for (;;) {
          let answer: HttpAnswer;
          try {
            const url = new URL(api('/2/media/upload'));
            url.searchParams.set('command', 'STATUS');
            url.searchParams.set('media_id', id);
            answer = await ctx.http.request({ method: 'GET', url: url.toString(), headers: bearer(ctx), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000, signal });
          } catch (error) {
            if (signal.aborted) throw error;
            await pause(1_000, signal);
            continue;
          }
          const position = (prepared.post as { media?: { media_ids?: string[] } }).media?.media_ids?.indexOf(id) ?? -1;
          const which = `image ${position + 1}`;
          if (answer.status === 429) return { kind: 'limited', retryAt: new Date(ctx.now().getTime() + LIMIT_WAIT_MS), detail: `${which}: ${detail(answer)}` };
          // Nothing was posted: the next try renews the pass, or uploads again. X does not know the upload (400, 404).
          if (answer.status === 400 || answer.status === 401 || answer.status === 404) return { kind: 'not_sent', detail: `${which}: ${detail(answer)}` };
          const info = answer.status === 200 ? ((body(answer).data as Record<string, unknown> | undefined)?.processing_info as Record<string, unknown> | undefined) : undefined;
          // No `processing_info` left: the upload is ready ("If not, the media is ready to use").
          if (answer.status === 200 && (!info || info.state === 'succeeded')) break;
          if (info?.state === 'failed') return { kind: 'rejected', problem: 'refused', detail: `${which}: X could not process it` };
          const after = typeof info?.check_after_secs === 'number' ? info.check_after_secs * 1000 : 1_000;
          await pause(Math.min(Math.max(after, 500), STATUS_WAIT_MAX_MS), signal);
        }
      }
    },

    async publish(ctx, prepared): Promise<Outcome> {
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api('/2/tweets'),
          headers: { ...bearer(ctx), 'content-type': 'application/json' },
          json: prepared.post,
          timeoutMs: CREATE_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: message } : { kind: 'unknown', detail: message };
      }
      // X's one answer for media it will not post ("Your media IDs are invalid.", seen for a gone upload, a file too
      // large and one still processing) is a 400: refused as it is (classifyXCreate), never sent again every try.
      return classifyXCreate(answer, ctx.now(), ctx.account.handle);
    },

    async deletePost(ctx, externalId) {
      const answer = await ctx.http.request({ method: 'DELETE', url: api(`/2/tweets/${encodeURIComponent(externalId)}`), headers: bearer(ctx), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      if (answer.status !== 200 && answer.status !== 404) throw new Error(`delete ${detail(answer)}`);
    },

    /**
     * The account's posts from a few seconds before the post's time, newest first, looked through for the same
     * words. "Absent" only once every post since then was read; past the read budget, Builtiz cannot say, and the
     * person is asked. A read that failed throws, so the check is tried again.
     *
     * A post with images is ours only when X lists as many images on it (`attachments`). X may write a media link
     * (`https://t.co/…`) after its words (not stated in X's v2 pages): the words match with or without it. The same
     * words with another number of images, or a post of images alone, cannot be told apart: the person is asked.
     */
    async findPost(ctx, { text, sentAfter, imageCount = 0 }) {
      const wordless = imageCount > 0 && text.trim() === '';
      let otherImages = false;
      const since = new Date(Math.floor((sentAfter.getTime() - CHECK_SLACK_MS) / 1000) * 1000).toISOString().replace('.000Z', 'Z');
      let next: string | undefined;
      for (let page = 0; page < CHECK_PAGES; page += 1) {
        const url = new URL(api(`/2/users/${encodeURIComponent(ctx.account.networkAccountId)}/tweets`));
        url.searchParams.set('max_results', String(CHECK_PAGE));
        url.searchParams.set('start_time', since);
        url.searchParams.set('tweet.fields', imageCount > 0 ? 'created_at,attachments' : 'created_at');
        if (next) url.searchParams.set('pagination_token', next);
        const answer = await ctx.http.request({ method: 'GET', url: url.toString(), headers: bearer(ctx), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 500_000 });
        // A pass that ran out early: the engine renews and reads again. Never "cannot check": before a retry that sends.
        if (answer.status === 401) throw new PassExpired(`posts ${detail(answer)}`);
        if (answer.status !== 200) throw new Error(`posts ${detail(answer)}`);
        const json = body(answer);
        const meta = (json.meta ?? {}) as Record<string, unknown>;
        // Only X's list of posts can say a post is not there: an error, a page of HTML or an empty body is tried again.
        const listed = typeof meta.result_count === 'number' ? meta.result_count : -1;
        if (listed < 0 || (listed > 0 && !Array.isArray(json.data))) throw new Error(`posts ${detail(answer)}: not a list`);
        const data = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : [];
        // A page listing fewer posts than X counted, or a post without its id or words, cannot prove anything absent.
        if (data.length < listed || data.some((post) => typeof post.id !== 'string' || typeof post.text !== 'string')) throw new Error(`posts ${detail(answer)}: list incomplete`);
        for (const post of data) {
          if (typeof post.id !== 'string' || typeof post.text !== 'string') continue;
          if (imageCount === 0) {
            if (matchesXText(text, post.text)) return { externalId: post.id, url: xPostAddress(post.id, ctx.account.handle) };
            continue;
          }
          const keys = (post.attachments as { media_keys?: unknown } | undefined)?.media_keys;
          const count = Array.isArray(keys) ? keys.length : 0;
          // X's media link is the one t.co more than our words hold links: only then is the last one taken off. With no
          // extra t.co, a link of ours could be matched by X's media link on a post without it: not certain, so asked.
          const extra = (post.text.match(T_CO) ?? []).length > xLinks(text).length;
          const bare = extra ? post.text.replace(MEDIA_LINK_AT_END, '') : post.text;
          // Images alone: any post of as many images and no words may be another; never taken as ours. An X post with no
          // words can only be a post of images, so one listed with none, or with X's media link alone, may be ours with
          // its images withheld; one with other images may be ours with an image removed on X since: never "not there".
          if (wordless) {
            if (bare.trim() !== '') continue;
            if (count === imageCount || count === 0) return 'cannot_check';
            otherImages = true;
            continue;
          }
          if (!matchesXText(text, bare)) continue;
          if (count === imageCount && (extra || xLinks(text).length === 0)) return { externalId: post.id, url: xPostAddress(post.id, ctx.account.handle) };
          otherImages = true;
        }
        // A page X answered only in part cannot prove the post is not there.
        if (json.errors !== undefined) throw new Error(`posts ${detail(answer)}: answered in part`);
        next = typeof meta.next_token === 'string' && meta.next_token !== '' ? meta.next_token : undefined;
        if (!next) return otherImages ? 'cannot_check' : 'absent';
      }
      return 'cannot_check';
    },
  };
  // Only where the caps are on: without a check, a self-hosted copy schedules X like any network.
  if (config.caps) connector.beforeSchedule = (input: ScheduleInput): Promise<ScheduleCheck> => xScheduleCheck(config, input);
  return connector;
}

const dayStart = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

/**
 * X's counts before Schedule (decided 25 Nov 2026): posts with a link a month, and posts a day (fewer in the
 * account's first week on Builtiz). Counted by the post's own time: the month is the person's own (`input.month`, the
 * plan's month or months from the sign-up, Register 11 Dec 2026, 8 and 12); the day is the UTC day (a daily cap).
 * With a plan (`input.plan`, billing on for the person): the plan's X posts a month and its posts with a link, both
 * counted across every X account of the plan, in place of the 25 per account. A plan has no posts a day past the
 * first week (decided 11 Dec 2026): its month already bounds what X bills Builtiz. The first week's fewer posts a
 * day stay, per account, with or without a plan (`X_FIRST_WEEK`).
 */
export async function xScheduleCheck(config: Pick<XConfig, 'linkPostsPerMonth' | 'postsPerDay' | 'postsPerDayFirstWeek'>, input: ScheduleInput): Promise<ScheduleCheck> {
  const { text, publishAt, postsSince, plan, imageCount = 0 } = input;
  const day = dayStart(publishAt);
  const nextDay = new Date(day.getTime() + 86_400_000);
  const { start: month, next: nextMonth } = input.month(publishAt);
  const inMonth = (post: { publishAt: Date }) => post.publishAt >= month && post.publishAt < nextMonth;
  // Without a plan, one read covers the day and the month; with one, the month is the plan's own read.
  const since = plan ? day : new Date(Math.min(day.getTime(), month.getTime()));
  const firstWeek = publishAt.getTime() < input.connectedAt.getTime() + FIRST_WEEK_MS;
  // The day is counted in the first week, and without a plan; a plan past its first week has only its month.
  const countsDay = firstWeek || !plan;
  const all = countsDay ? await postsSince(since) : [];
  const perDay = firstWeek ? config.postsPerDayFirstWeek : config.postsPerDay;
  const thatDay = all.filter((post) => post.publishAt >= day && post.publishAt < nextDay).length;
  if (countsDay && thatDay >= perDay) return { kind: 'left_out', problem: 'daily_cap', until: nextDay, ...(firstWeek ? { firstWeekPerDay: perDay } : {}) };
  const monthPosts = plan ? (await plan.postsSince(month)).filter(inMonth) : all.filter(inMonth);
  let planUses: { used: number; of: number } | undefined;
  if (plan) {
    if (monthPosts.length >= plan.postsPerMonth) return { kind: 'left_out', problem: 'plan_used', from: month, until: nextMonth };
    planUses = { used: monthPosts.length + 1, of: plan.postsPerMonth };
  }
  const withPlan = planUses ? { planUses, monthUntil: nextMonth } : {};
  if (!xCountsAsLinkPost(text, imageCount)) return { kind: 'fits', ...withPlan };
  const allowance = plan ? plan.linkPostsPerMonth : config.linkPostsPerMonth;
  const linked = monthPosts.filter((post) => xCountsAsLinkPost(post.text, post.imageCount)).length;
  // With images, the fix must name them: alone (no link to remove), or beside a link (removing the link alone is not enough).
  const pictured = imageCount > 0 ? (xLinks(text).length === 0 ? 'alone' : 'and_link') : undefined;
  if (linked >= allowance) return { kind: 'left_out', problem: 'allowance_used', from: month, until: nextMonth, ...(pictured ? { images: pictured } : {}) };
  return { kind: 'fits', uses: { kind: 'link_posts', used: linked + 1, of: allowance, ...(pictured === 'alone' ? { images: true } : {}) }, ...withPlan, monthUntil: nextMonth };
}

/**
 * What each answer to a create means for the post (docs.x.com response codes, read 25 Nov 2026; the 402 and the
 * duplicate 403 from X's developer forum; the duplicate 403 seen live on 29 Nov 2026, the 402 still to confirm).
 * X answers a refused sign-in, a refused post, a limit
 * and an empty account before it writes anything. Anything that may come after the write is unknown, and the post
 * is looked for by its words before any second try.
 */
export function classifyXCreate(answer: HttpAnswer, now: Date, username = ''): Outcome {
  const text = detail(answer);
  const json = body(answer);
  const said = `${json.title ?? ''} ${json.detail ?? ''} ${json.type ?? ''}`.toLowerCase();
  if (answer.status === 201 || answer.status === 200) {
    const id = (json.data as Record<string, unknown> | undefined)?.id;
    if (typeof id !== 'string' || !/^[0-9]{1,25}$/.test(id)) return { kind: 'unknown', detail: `posted without an id (${text})` };
    return { kind: 'posted', externalId: id, url: xPostAddress(id, username) };
  }
  // Builtiz's X app is out of credit or past its spending limit: Builtiz's problem, never the person's.
  if (answer.status === 402) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
  if (answer.status === 429) {
    // The app's own cap for the period is Builtiz's; a person's 100 posts in 15 minutes is a wait.
    if (said.includes('usage-capped') || said.includes('usagecap')) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    const reset = Number(answer.headers['x-rate-limit-reset']);
    const at = Number.isFinite(reset) && reset * 1000 > now.getTime() ? new Date(reset * 1000 + 1000) : new Date(now.getTime() + LIMIT_WAIT_MS);
    return { kind: 'limited', retryAt: at, detail: text };
  }
  // The access token ended or was revoked: one renewal, then one more send.
  if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  if (answer.status === 403) {
    // The same words are already on the account: maybe an earlier try of ours. Looked for before anything else.
    // X refuses the same words on an account for about a day (to confirm live): looked back that far.
    if (said.includes('duplicate')) return { kind: 'unknown', detail: text, alreadyThere: { lookBackMs: DUPLICATE_WINDOW_MS } };
    if (said.includes('suspended') || said.includes('locked')) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
    // Builtiz's app lacks the access it needs: Builtiz's to fix.
    if (said.includes('client-forbidden') || said.includes('not enrolled')) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    // X's anti-spam protection on the posting account: X says to pause, and retrying while it holds does not help.
    if (said.includes('not permitted to perform this action')) return { kind: 'limited', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    // Anything else (an @mention X refuses, a reply not allowed): refused as it is, never the account's sign-in.
    return { kind: 'rejected', problem: 'refused', detail: text };
  }
  // A timeout or a server error can come after X took the post.
  if (answer.status >= 500 || answer.status === 408 || answer.status === 409) return { kind: 'unknown', detail: text };
  // 400 (too long, invalid), 404 and the rest: refused, nothing written. Support reads `detail`.
  return { kind: 'rejected', problem: 'refused', detail: text };
}

/** One image to X: its bytes in one request, as `tweet_image` or `tweet_gif`. Answers its id, or what stops the post. */
async function uploadXImage(ctx: CallContext, api: (path: string) => string, image: { bytes?: Uint8Array; contentType: string }, position: number, signal?: AbortSignal): Promise<{ id: string; processing: boolean } | Exclude<Outcome, { kind: 'posted' }>> {
  const category = image.contentType === 'image/gif' ? 'tweet_gif' : 'tweet_image';
  const form = await multipart({ media_category: category }, [{ name: 'media', filename: imageFilename(position - 1, image.contentType), contentType: image.contentType, bytes: image.bytes! }]);
  let answer: HttpAnswer;
  try {
    answer = await ctx.http.request({ method: 'POST', url: api('/2/media/upload'), headers: { authorization: `Bearer ${ctx.secrets.accessToken ?? ''}`, 'content-type': form.contentType }, bytes: form.bytes, timeoutMs: UPLOAD_MS, maxBytes: 100_000, ...(signal ? { signal } : {}) });
  } catch (error) {
    return { kind: 'not_sent', detail: `image ${position}: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (answer.status === 200 || answer.status === 201) {
    const data = body(answer).data as Record<string, unknown> | undefined;
    const id = data?.id;
    if (typeof id !== 'string' || !/^[0-9]{1,19}$/.test(id)) return { kind: 'not_sent', detail: `image ${position}: uploaded without an id (${detail(answer)})` };
    const info = data?.processing_info as Record<string, unknown> | undefined;
    return { id, processing: Boolean(info && info.state !== 'succeeded') };
  }
  return classifyXUpload(answer, ctx.now(), position);
}

/** An image's description as X's alt text (`POST /2/media/metadata`). Answers nothing when it went, or what stops the post. */
async function describeXImage(ctx: CallContext, api: (path: string) => string, id: string, text: string, position: number, signal?: AbortSignal): Promise<Exclude<Outcome, { kind: 'posted' }> | undefined> {
  let answer: HttpAnswer;
  try {
    answer = await ctx.http.request({ method: 'POST', url: api('/2/media/metadata'), headers: { authorization: `Bearer ${ctx.secrets.accessToken ?? ''}`, 'content-type': 'application/json' }, json: { id, metadata: { alt_text: { text } } }, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000, ...(signal ? { signal } : {}) });
  } catch (error) {
    return { kind: 'not_sent', detail: `image ${position} description: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (answer.status === 200 || answer.status === 201) return undefined;
  return classifyXUpload(answer, ctx.now(), position);
}

/** What each answer to an image's upload or alt text means for the post. Nothing is posted. */
export function classifyXUpload(answer: HttpAnswer, now: Date, position: number): Exclude<Outcome, { kind: 'posted' }> {
  const text = `image ${position}: ${detail(answer)}`;
  const json = body(answer);
  const said = `${json.title ?? ''} ${json.detail ?? ''} ${json.type ?? ''}`.toLowerCase();
  // The pass ended: renewed once, and the post prepared again.
  if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  if (answer.status === 402) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
  if (answer.status === 429) {
    if (said.includes('usage-capped') || said.includes('usagecap')) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    const reset = Number(answer.headers['x-rate-limit-reset']);
    const at = Number.isFinite(reset) && reset * 1000 > now.getTime() ? new Date(reset * 1000 + 1000) : new Date(now.getTime() + LIMIT_WAIT_MS);
    return { kind: 'limited', retryAt: at, detail: text };
  }
  // As the create's 403s: Builtiz's app lacking access is Builtiz's to fix, never each person's sign-in; a suspended
  // or locked account cannot post; anything else is refused as it is. What X answers for a sign-in without the media
  // permission is not read yet (to check live).
  if (answer.status === 403) {
    if (said.includes('client-forbidden') || said.includes('not enrolled')) return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    if (said.includes('suspended') || said.includes('locked')) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
    // X's anti-spam pause on the account, as at the create: a wait, never a failure.
    if (said.includes('not permitted to perform this action')) return { kind: 'limited', retryAt: new Date(now.getTime() + HELD_WAIT_MS), detail: text };
    return { kind: 'rejected', problem: 'refused', detail: text };
  }
  // Too large, a type X does not take, or a file it cannot read: refused as it is.
  if (answer.status === 400 || answer.status === 413 || answer.status === 415 || answer.status === 422) return { kind: 'rejected', problem: 'refused', detail: text };
  return { kind: 'not_sent', detail: text };
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('stopped'));
    const stop = () => (clearTimeout(timer), reject(new Error('stopped')));
    const timer = setTimeout(() => (signal.removeEventListener('abort', stop), resolve()), ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

