import { randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  PassExpired,
  RenewalDeferred,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type CheckAnswer,
  type Connection,
  type Connector,
  type ContentMedia,
  type HttpAnswer,
  type HttpRequest,
  type Outcome,
  type Renewal,
  type Secrets,
} from '../contract.js';
import { pictureOf, refreshedPicture } from '../picture.js';
import { overLimit } from '../rules.js';
import { isPublicAccount, readTikTokDetails, tiktokChoiceProblem, visibilitiesOffered, TIKTOK_VISIBILITIES, type TikTokCreator, type TikTokVisibility } from './details.js';
import { TIKTOK_PHOTOS_MAX, TIKTOK_RULES, TIKTOK_VIDEO } from './rules.js';

/**
 * TikTok, posting to a person's own account through Builtiz's TikTok app with the Content Posting API ("Direct Post"),
 * read 13 and 14 Dec 2026 (docs/research/2026-12-14-media-and-networks/5-tiktok.md; the brief:
 * docs/research/2026-12-14-yt-tiktok-ig/tiktok.md).
 *
 * At posting the account is read again (`creator_info`) and compared with what the person chose: anything TikTok no
 * longer allows holds the post, and nothing is sent. Then one create (`init`) hands TikTok the post with the address
 * of its video or photos (`PULL_FROM_URL`); TikTok answers its name for it (`publish_id`), then fetches, processes
 * and moderates it. The post is Checking under that name until TikTok's status says it is up (`checkProcessing`).
 * TikTok takes no key against a second post, so a create whose answer was lost is never sent again: the person looks.
 *
 * The token goes in a header, never in an address; no answer, detail or log line here holds a token, a secret or a
 * media address.
 */
export interface TikTokConfig {
  /** Builtiz's TikTok app (`TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`). Empty: TikTok is not offered. */
  clientKey: string;
  clientSecret: string;
  /** TikTok's sign-in page and its API. Tests and local demos: a stand-in on this machine. */
  authUrl: string;
  apiUrl: string;
  /** TikTok's audit has passed (`TIKTOK_AUDITED=on`): the account's own choices of who can see it are offered. */
  audited: boolean;
}

export const TIKTOK_DEFAULTS: Omit<TikTokConfig, 'clientKey' | 'clientSecret' | 'audited'> = { authUrl: 'https://www.tiktok.com', apiUrl: 'https://open.tiktokapis.com' };

/** `user.info.basic` names the account; `video.publish` posts to it ("Direct Post"). Nothing else. */
export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish'] as const;

const CALL_TIMEOUT_MS = 10_000;
const CREATE_TIMEOUT_MS = 20_000;
/** A token is renewed when it has less than this left. */
const RENEW_WHEN_LEFT_MS = 10 * 60_000;
/** A sign-in end a renewal moved by more than this was moved on; a smaller change is the clock, and the date stays. */
const END_MOVED_MS = 86_400_000;
/** TikTok's limit answers name no time: "6 requests per minute" for a create. */
const LIMIT_WAIT_MS = 60_000;
/** Builtiz's own account at TikTok: a setup to fix (the address not verified), tried again in an hour. */
const SETUP_WAIT_MS = 60 * 60_000;
/** Builtiz's key, until TikTok names the post. */
const OWN_KEY = /^builtiz-[0-9a-f-]{36}$/;
/** A `publish_id`: "at most 64 characters", such as `v_pub_url~v2-1.7123456789`. */
const isPublishId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64 && !OWN_KEY.test(value) && /^[\w.~:-]+$/.test(value);

function json(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const object = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** TikTok's error code in either of its shapes: `{ error: { code } }` (the API) or `{ error: "…" }` (sign-in). */
function codeOf(answer: HttpAnswer): string {
  const body = json(answer);
  if (typeof body.error === 'string') return body.error;
  const code = object(body.error).code;
  return typeof code === 'string' ? code : '';
}

/** TikTok's own words for an answer, for the log and support only: never shown to a person. */
function detail(answer: HttpAnswer): string {
  const body = json(answer);
  const error = object(body.error);
  const words = [answer.status, codeOf(answer), typeof error.message === 'string' ? error.message : typeof body.error_description === 'string' ? body.error_description : '', typeof error.log_id === 'string' ? `log ${error.log_id}` : ''];
  return `answered ${words.filter((part) => part !== '').join(' ')}`.replace(/https?:\/\/\S+/g, '[address]').slice(0, 500);
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/https?:\/\/\S+/g, '[address]').slice(0, 300);
/** The next midnight, UTC: when TikTok's daily count of people posting through an app starts again (inference). */
const nextUtcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

/**
 * What a refused create means, before TikTok wrote anything (the error tables of the direct post and photo post
 * pages, read 14 Dec 2026). Each refusal below names a reason TikTok checks before it takes a post.
 */
export function classifyTikTokCreate(answer: HttpAnswer, now: Date): Exclude<Outcome, { kind: 'posted' | 'processing' }> {
  const code = codeOf(answer);
  const text = detail(answer);
  if (code === 'access_token_invalid') return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  if (code === 'scope_not_authorized' || code === 'scope_permission_missed') return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  if (code === 'spam_risk_user_banned_from_posting') return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
  if (code === 'rate_limit_exceeded' || answer.status === 429) return { kind: 'limited', retryAt: new Date(now.getTime() + LIMIT_WAIT_MS), detail: text };
  // "API Clients must stop the current publishing attempt and prompt users to try again later."
  if (code === 'spam_risk_too_many_posts' || code === 'spam_risk_too_many_pending_share') return { kind: 'held', problem: 'cannot_post_now', detail: text };
  if (code === 'unaudited_client_can_only_post_to_private_accounts') return { kind: 'held', problem: 'account_not_private', detail: text };
  // A choice that was allowed when the person chose and no longer is: read again by them, never guessed.
  if (code === 'privacy_level_option_mismatch') return { kind: 'held', problem: 'network_choice_changed', detail: text };
  // Builtiz's own: the app's daily people (before the audit, 5) or its address not verified at TikTok.
  if (code === 'reached_active_user_cap') return { kind: 'held_by_builtiz', retryAt: nextUtcDay(now), detail: text };
  if (code === 'url_ownership_unverified') return { kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + SETUP_WAIT_MS), detail: text };
  // A server error may come after TikTok took the post: never sent again without the person.
  if (answer.status >= 500) return { kind: 'unknown', detail: text };
  if (answer.status >= 200 && answer.status < 300) return { kind: 'unknown', detail: `${text} without a publish id` };
  return { kind: 'rejected', problem: 'refused', detail: text };
}

/**
 * What a post TikTok holds reads as (`status/fetch`). Its fail reasons, from the status page: about the media, the
 * fetch, or the account. Anything not named is TikTok's own refusal.
 */
export function readTikTokStatus(data: Record<string, unknown>, url: (postId: string | null) => string, publishId: string): CheckAnswer {
  const status = data.status;
  if (status === 'PROCESSING_DOWNLOAD' || status === 'PROCESSING_UPLOAD' || status === 'SEND_TO_USER_INBOX') return 'pending';
  if (status === 'PUBLISH_COMPLETE') {
    const ids = Array.isArray(data.publicaly_available_post_id) ? data.publicaly_available_post_id : [];
    const first = ids.find((id) => (typeof id === 'string' || typeof id === 'number') && /^\d{1,30}$/.test(String(id)));
    // A private post ("Only you") gets no public id: the account's page stands in.
    return first !== undefined ? { externalId: String(first), url: url(String(first)) } : { externalId: publishId, url: url(null) };
  }
  if (status === 'FAILED') {
    const reason = typeof data.fail_reason === 'string' ? data.fail_reason : '';
    const said = `TikTok's status: FAILED ${reason}`.slice(0, 200);
    if (['file_format_check_failed', 'duration_check_failed', 'frame_rate_check_failed', 'picture_size_check_failed'].includes(reason)) return { failed: 'video_refused', detail: said };
    if (['video_pull_failed', 'photo_pull_failed', 'internal'].includes(reason)) return { failed: 'fetch_failed', detail: said };
    if (reason === 'spam_risk_user_banned_from_posting') return { failed: 'account_cannot_post', detail: said };
    return { failed: 'refused', detail: said };
  }
  throw new Error(`TikTok's status read as ${typeof status === 'string' ? status.slice(0, 40) : 'nothing'}`);
}

export function tiktokConnector(config: TikTokConfig): Connector {
  const api = (path: string) => new URL(path, config.apiUrl).toString();
  const form = (fields: Record<string, string>): Pick<HttpRequest, 'headers' | 'bytes'> => ({
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'cache-control': 'no-cache' },
    bytes: Buffer.from(new URLSearchParams(fields).toString()),
  });
  const bearer = (secrets: Secrets) => ({ authorization: `Bearer ${secrets.accessToken ?? ''}`, 'content-type': 'application/json; charset=UTF-8' });
  const profileOf = (handle: string) => `https://www.tiktok.com/@${handle}`;

  const askCreatorInfo = (ctx: BaseContext, secrets: Secrets) =>
    ctx.http.request({ method: 'POST', url: api('/v2/post/publish/creator_info/query/'), headers: bearer(secrets), json: {}, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });

  /** The account as TikTok describes it now: its options, what it turned off, its longest video. */
  async function creatorInfo(ctx: BaseContext, secrets: Secrets): Promise<{ creator: TikTokCreator } | { answer: HttpAnswer }> {
    const answer = await askCreatorInfo(ctx, secrets);
    const data = object(json(answer).data);
    if (answer.status !== 200 || (codeOf(answer) !== 'ok' && codeOf(answer) !== '')) return { answer };
    const visibilities = (Array.isArray(data.privacy_level_options) ? data.privacy_level_options : []).filter((one): one is TikTokVisibility => (TIKTOK_VISIBILITIES as readonly unknown[]).includes(one));
    const avatar = pictureOf(data.creator_avatar_url);
    // Not said: the most any account may post, never 0 (which would hold every video).
    const seconds = typeof data.max_video_post_duration_sec === 'number' && data.max_video_post_duration_sec > 0 ? data.max_video_post_duration_sec : TIKTOK_VIDEO.maxDurationMs / 1000;
    return {
      creator: {
        nickname: typeof data.creator_nickname === 'string' ? Array.from(data.creator_nickname.trim()).slice(0, 100).join('') : '',
        username: typeof data.creator_username === 'string' && /^[\w.]{1,40}$/.test(data.creator_username) ? data.creator_username : '',
        avatarUrl: avatar,
        visibilities,
        commentsOff: data.comment_disabled === true,
        duetOff: data.duet_disabled === true,
        stitchOff: data.stitch_disabled === true,
        maxVideoSeconds: seconds,
      },
    };
  }

  /** The secrets of a token answer, with when the sign-in ends (the refresh token's end). Null: not a token answer. */
  function tokensOf(answer: HttpAnswer, now: number): { secrets: Secrets; endsAt: number | null; scopes: string[] } | null {
    const body = json(answer);
    if (answer.status !== 200 || typeof body.access_token !== 'string' || body.access_token === '' || typeof body.refresh_token !== 'string' || body.refresh_token === '' || typeof body.open_id !== 'string' || body.open_id === '') return null;
    // "use expires_in and refresh_expires_in rather than hard-coding the lifetimes"
    const expires = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 2 * 3600;
    const refreshExpires = typeof body.refresh_expires_in === 'number' && body.refresh_expires_in > 0 ? body.refresh_expires_in : null;
    const endsAt = refreshExpires === null ? null : now + refreshExpires * 1000;
    return {
      secrets: {
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        openId: body.open_id,
        expiresAt: String(now + expires * 1000),
        ...(endsAt !== null ? { refreshExpiresAt: String(endsAt) } : {}),
        scope: typeof body.scope === 'string' ? body.scope.slice(0, 200) : '',
      },
      endsAt,
      scopes: typeof body.scope === 'string' ? body.scope.split(',').map((scope) => scope.trim()) : [],
    };
  }

  /** Gives TikTok's grant back (`/v2/oauth/revoke/` with the access token; whether the refresh token ends too, TikTok's page does not say). */
  async function revoke(ctx: BaseContext, secrets: Secrets): Promise<void> {
    await ctx.http.request({
      method: 'POST',
      url: api('/v2/oauth/revoke/'),
      ...form({ client_key: config.clientKey, client_secret: config.clientSecret, token: secrets.accessToken ?? '' }),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 100_000,
    });
  }

  /** A read of TikTok's status for a post it named, as a check answers. */
  async function statusOf(ctx: CallContext, publishId: string): Promise<CheckAnswer> {
    const answer = await ctx.http.request({ method: 'POST', url: api('/v2/post/publish/status/fetch/'), headers: bearer(ctx.secrets), json: { publish_id: publishId }, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
    const code = codeOf(answer);
    if (code === 'access_token_invalid') throw new PassExpired(`status ${detail(answer)}`);
    // The person took Builtiz's access away: TikTok cannot be asked, so the person looks.
    if (code === 'scope_not_authorized' || code === 'scope_permission_missed') return 'cannot_check';
    if (answer.status !== 200 || (code !== 'ok' && code !== '')) throw new Error(`status ${detail(answer)}`);
    // No name from TikTok (its account read failed at connect): no link, never one to a page that is not the account's.
    const handle = ctx.account.handle;
    return readTikTokStatus(object(json(answer).data), (postId) => (!handle ? '' : postId ? `${profileOf(handle)}/video/${postId}` : profileOf(handle)), publishId);
  }

  async function readConnectedProfile(ctx: CallContext): Promise<Record<string, unknown>> {
    const { handle, networkAccountId } = ctx.account;
    const { accessToken, openId } = ctx.secrets;
    if (!accessToken?.trim() || !openId || openId !== networkAccountId || !/^[\w.]{1,40}$/.test(handle) || !/\w/.test(handle)) {
      throw new Error('the sign-in did not confirm the connected TikTok account');
    }
    const answer = await askCreatorInfo(ctx, ctx.secrets);
    if (answer.status !== 200 || codeOf(answer) !== 'ok') throw new Error(`creator info ${detail(answer)}`);
    // Creator info does not normally return an ID. The stored grant binds this read to the account.
    const person = object(json(answer).data);
    if ((Object.hasOwn(person, 'open_id') && person.open_id !== openId) ||
      typeof person.creator_username !== 'string' || !/^[\w.]{1,40}$/.test(person.creator_username) ||
      person.creator_username.toLowerCase() !== handle.toLowerCase()) {
      throw new Error('creator info did not confirm the connected TikTok account');
    }
    return person;
  }

  return {
    network: 'tiktok',
    rules: TIKTOK_RULES,
    // TikTok names each post itself (`publish_id`); this key only stands until it does.
    newPostKey: () => `builtiz-${randomUUID()}`,

    signInAddress({ state, returnTo }) {
      const url = new URL('/v2/auth/authorize/', config.authUrl);
      url.searchParams.set('client_key', config.clientKey);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('state', state);
      return url.toString();
    },

    async finishConnect({ code, returnTo, alreadyHere }, ctx): Promise<Connection> {
      const call = async (request: HttpRequest) => {
        try {
          return await ctx.http.request(request);
        } catch (error) {
          throw new ConnectRefused('network_unreachable', failure(error));
        }
      };
      const answer = await call({
        method: 'POST',
        url: api('/v2/oauth/token/'),
        ...form({ client_key: config.clientKey, client_secret: config.clientSecret, code, grant_type: 'authorization_code', redirect_uri: returnTo }),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      const now = ctx.now().getTime();
      const tokens = tokensOf(answer, now);
      if (!tokens) {
        // A wrong key, secret or return address is Builtiz's own setup, never the person being slow.
        const error = codeOf(answer);
        if (error === 'invalid_client' || (error === 'invalid_request' && /redirect/i.test(detail(answer)))) throw new ConnectRefused('network_unreachable', `code ${detail(answer)}`);
        if ((answer.status >= 400 && answer.status < 500) || error === 'invalid_grant') throw new ConnectRefused('took_too_long', `code ${detail(answer)}`);
        throw new ConnectRefused('network_unreachable', `code ${detail(answer)}`);
      }
      // Refused for good after TikTok gave its grant (posting unticked, an account TikTok bars from posting): on a
      // first connect the grant is given back, so TikTok holds no access for Builtiz the person did not end up with. Its
      // answer does not change the refusal. Nothing is given back where a TikTok account is already here (a reconnect,
      // or Connect pressed again), since a revoke may end that account's working sign-in too, nor for a refusal that
      // may pass (TikTok not answering).
      const refuse = async (refusal: ConnectRefused): Promise<never> => {
        if (!alreadyHere) await revoke(ctx, tokens.secrets).catch(() => undefined);
        throw refusal;
      };
      // The person can untick posting on TikTok's page. Without it Builtiz could only read their name.
      if (!tokens.scopes.includes('video.publish')) return refuse(new ConnectRefused('posting_not_allowed', `granted ${tokens.scopes.join(',')}`));
      let read;
      try {
        read = await creatorInfo(ctx, tokens.secrets);
      } catch (error) {
        throw new ConnectRefused('network_unreachable', `creator info ${failure(error)}`);
      }
      if ('answer' in read) {
        const refused = codeOf(read.answer);
        if (refused === 'spam_risk_user_banned_from_posting') return refuse(new ConnectRefused('account_cannot_post', `creator info ${detail(read.answer)}`));
        // An account that cannot post more today still connects: its posts wait at their time.
        if (refused.startsWith('scope')) return refuse(new ConnectRefused('posting_not_allowed', `creator info ${detail(read.answer)}`));
        if (refused !== 'spam_risk_too_many_posts') throw new ConnectRefused('network_unreachable', `creator info ${detail(read.answer)}`);
      }
      const creator = 'creator' in read ? read.creator : null;
      return {
        account: { networkAccountId: tokens.secrets.openId!, handle: creator?.username ?? '', name: creator?.nickname ?? '', serverUrl: '', avatarUrl: creator?.avatarUrl ?? null },
        secrets: tokens.secrets,
        // Builtiz renews the access token; the refresh token has its own end, after which the person signs in again.
        signInEndsAt: tokens.endsAt === null ? null : new Date(tokens.endsAt),
        verifiedCapabilities: capabilitiesFromScopes(tokens.scopes, { publish: ['video.publish'], read_profile: ['user.info.basic'] }),
      };
    },

    needsRefresh(secrets, now) {
      const expiresAt = Number(secrets.expiresAt);
      return Number.isFinite(expiresAt) && expiresAt - now.getTime() < RENEW_WHEN_LEFT_MS;
    },

    async refresh(account, secrets, ctx): Promise<Secrets | Renewal> {
      if (secrets.openId !== undefined && secrets.openId !== account.networkAccountId) {
        throw new SignInEnded('needs_reconnecting', 'the stored TikTok sign-in belongs to a different account');
      }
      const now = ctx.now().getTime();
      const refreshEnds = Number(secrets.refreshExpiresAt);
      if (Number.isFinite(refreshEnds) && refreshEnds <= now) throw new SignInEnded('needs_reconnecting', "the TikTok sign-in's refresh token ran out");
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api('/v2/oauth/token/'),
          ...form({ client_key: config.clientKey, client_secret: config.clientSecret, grant_type: 'refresh_token', refresh_token: secrets.refreshToken ?? '' }),
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        // No answer: the token Builtiz has still works until its own end. The refresh token it sent may have been
        // used up at TikTok all the same; if so, the next renewal is refused and the person reconnects.
        const expiresAt = Number(secrets.expiresAt);
        if (error instanceof HttpFailure && Number.isFinite(expiresAt) && expiresAt > now) throw new RenewalDeferred(`renewal ${failure(error)}`);
        throw error;
      }
      const tokens = tokensOf(answer, now);
      if (tokens) {
        if (tokens.secrets.openId !== account.networkAccountId) {
          throw new SignInEnded('needs_reconnecting', 'TikTok renewed the sign-in for a different account');
        }
        // "A refresh request will return a different refresh_token": saved by the engine before it is used.
        const before = Number.isFinite(refreshEnds) ? refreshEnds : undefined;
        if (tokens.endsAt === null || (before !== undefined && Math.abs(tokens.endsAt - before) <= END_MOVED_MS)) {
          return { ...tokens.secrets, ...(before !== undefined ? { refreshExpiresAt: String(before) } : {}) };
        }
        return { secrets: tokens.secrets, signInEndsAt: new Date(tokens.endsAt) };
      }
      const code = codeOf(answer);
      // Only a refresh token TikTok no longer takes ends the person's sign-in. A refused app (`invalid_client`: a wrong key or
      // secret on this copy) is Builtiz's own setup: an error, so no one's account is marked for it.
      if (code === 'invalid_grant') throw new SignInEnded('needs_reconnecting', `renewal ${detail(answer)}`);
      const expiresAt = Number(secrets.expiresAt);
      if ((answer.status === 429 || answer.status >= 500) && Number.isFinite(expiresAt) && expiresAt > now) throw new RenewalDeferred(`renewal ${detail(answer)}`);
      throw new Error(`renewal ${detail(answer)}`);
    },

    async readPicture(ctx) {
      const person = await readConnectedProfile(ctx);
      if (!Object.hasOwn(person, 'creator_avatar_url') && typeof person.creator_nickname === 'string' && Array.isArray(person.privacy_level_options)) return null;
      return refreshedPicture(person.creator_avatar_url);
    },

    async confirmProfile(ctx) {
      if (!ctx.account.handle) return false;
      await readConnectedProfile(ctx);
      return true;
    },

    async signOut(_account, secrets, ctx) {
      await revoke(ctx, secrets);
    },

    async prepare(ctx, content) {
      const media = content.media ?? [];
      const videos = media.filter((one) => one.contentType.startsWith('video/'));
      const photos = media.filter((one) => !one.contentType.startsWith('video/'));
      // A video alone, or photos alone: Builtiz's own rule, a backstop behind scheduling.
      if ((videos.length === 0 && photos.length === 0) || (videos.length > 0 && photos.length > 0) || videos.length > 1 || photos.length > TIKTOK_PHOTOS_MAX) {
        return { kind: 'rejected', problem: 'images_not_taken', detail: `${videos.length} videos and ${photos.length} photos` };
      }
      // TikTok takes photos as "WebP or JPEG", "Maximum 1080p": the engine fits any other (the media address serves it
      // fitted), and says the fitted size here. One that comes anyway is refused before anything is sent.
      const fit = TIKTOK_RULES.images!.fit!;
      for (const [at, photo] of photos.entries()) {
        if (!fit.types.includes(photo.contentType)) return { kind: 'rejected', problem: 'image_refused', detail: `photo ${at + 1} is ${photo.contentType}, and TikTok takes JPEG and WebP` };
        if (Math.max(photo.width, photo.height) > fit.maxSide) return { kind: 'rejected', problem: 'image_refused', detail: `photo ${at + 1} is over ${fit.maxSide} pixels on a side, and TikTok takes up to 1080p` };
      }
      if (media.some((one) => !one.url)) return { kind: 'not_sent', detail: 'a file has no address for TikTok to fetch' };
      if (overLimit('tiktok', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length TikTok takes' };

      let read;
      try {
        read = await creatorInfo(ctx, ctx.secrets);
      } catch (error) {
        return { kind: 'not_sent', detail: `creator info: ${failure(error)}` };
      }
      if ('answer' in read) {
        const outcome = classifyTikTokCreate(read.answer, ctx.now());
        // A read sent nothing: whatever TikTok said, no post was made.
        return outcome.kind === 'unknown' || outcome.kind === 'rejected' ? { kind: 'not_sent', detail: `creator info ${outcome.detail}` } : outcome;
      }
      const video = videos[0];
      const kind = video ? 'video' : 'photos';
      const details = readTikTokDetails(content.networkDetails);
      const problem = tiktokChoiceProblem(details, read.creator, { kind, videoMs: video?.durationMs, audited: config.audited });
      if (problem || !details) return { kind: 'held', problem: problem ?? 'network_choice_changed', detail: `at posting: ${problem ?? 'no choice'}` };

      const brand = { brand_content_toggle: details.disclose_branded, brand_organic_toggle: details.disclose_your_brand };
      if (video) {
        return {
          prepared: {
            path: '/v2/post/publish/video/init/',
            body: {
              post_info: { title: content.text, privacy_level: details.visibility, disable_comment: !details.allow_comments, disable_duet: !details.allow_duet, disable_stitch: !details.allow_stitch, is_aigc: details.made_with_ai, ...brand },
              source_info: { source: 'PULL_FROM_URL', video_url: video.url },
            },
          },
        };
      }
      return {
        prepared: {
          path: '/v2/post/publish/content/init/',
          body: {
            post_info: { title: details.photo_title, description: content.text, privacy_level: details.visibility, disable_comment: !details.allow_comments, auto_add_music: false, ...brand },
            source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: photos.map((photo: ContentMedia) => photo.url) },
            post_mode: 'DIRECT_POST',
            media_type: 'PHOTO',
            // "the photo will be labeled with an AI-generated tag": at the top of the body for photos.
            is_aigc: details.made_with_ai,
          },
        },
      };
    },

    async publish(ctx, prepared, _postKey, signal): Promise<Outcome> {
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: api(String(prepared.path)),
          headers: bearer(ctx.secrets),
          json: prepared.body,
          timeoutMs: CREATE_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: failure(error) } : { kind: 'unknown', detail: failure(error) };
      }
      const publishId = object(json(answer).data).publish_id;
      if (answer.status === 200 && (codeOf(answer) === 'ok' || codeOf(answer) === '') && isPublishId(publishId)) return { kind: 'processing', postKey: publishId, detail: detail(answer) };
      return classifyTikTokCreate(answer, ctx.now());
    },

    async accountChoices(ctx) {
      const read = await creatorInfo(ctx, ctx.secrets);
      if ('answer' in read) {
        if (codeOf(read.answer) === 'access_token_invalid') throw new PassExpired(`creator_info ${detail(read.answer)}`);
        throw new Error(`creator_info ${detail(read.answer)}`);
      }
      const { creator } = read;
      return {
        nickname: creator.nickname,
        visibilities: visibilitiesOffered(creator, config.audited),
        commentsOff: creator.commentsOff,
        duetOff: creator.duetOff,
        stitchOff: creator.stitchOff,
        maxVideoSeconds: creator.maxVideoSeconds,
        mustBePrivate: !config.audited && isPublicAccount(creator),
      };
    },

    async checkProcessing(ctx, { postKey }) {
      // Builtiz's own key: TikTok never named this post, and lists no private post to look for it.
      if (!isPublishId(postKey)) return 'cannot_check';
      return statusOf(ctx, postKey);
    },

    async findPost(ctx, { postKey }) {
      if (!isPublishId(postKey)) return 'cannot_check';
      const read = await statusOf(ctx, postKey);
      if (read === 'pending') throw new Error('TikTok is still processing the post');
      if (typeof read === 'object' && 'failed' in read) return 'absent';
      return read;
    },
  };
}
