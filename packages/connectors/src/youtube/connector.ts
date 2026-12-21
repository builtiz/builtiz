import { randomUUID } from 'node:crypto';
import {
  capabilitiesFromScopes,
  ConnectRefused,
  HttpFailure,
  PassExpired,
  RenewalDeferred,
  SignInEnded,
  type CallContext,
  type Connection,
  type Connector,
  type Found,
  type HttpAnswer,
  type Outcome,
  type PostLookup,
  type Secrets,
} from '../contract.js';
import { overLimit, RULES } from '../rules.js';
import { youtubeDetailsToSend } from './details.js';

/**
 * YouTube, posting one video to a person's channel through the YouTube Data API v3 (read 13 to 14 Dec 2026:
 * videos.insert, resumable uploads, channels.list, playlistItems.list, OAuth 2.0 for web server apps, the errors
 * page; `docs/research/2026-12-14-yt-tiktok-ig/youtube.md`).
 *
 * Exactly once: YouTube takes no key of ours, and one upload session can make at most one video. So the session is
 * opened in `prepare` (a lost answer there made no video: none exists before its bytes are in), saved by the engine,
 * encrypted, before the first byte, and every later try and check asks that same session: 201 is the video, 308 means
 * the bytes are not all in and the same session is resumed from where it stopped, 404 means it ended and the
 * channel's uploads are read by the video's title and words. A second session is never opened while the first may
 * still finish.
 *
 * The session's address is a capability (anyone holding it may send bytes into that upload): it is never put in a
 * detail, a log line or an error.
 */
export interface YoutubeConfig {
  clientId: string;
  clientSecret: string;
  /** Google's sign-in page. */
  authUrl: string;
  /** Google's token and revoke endpoints. */
  tokenUrl: string;
  /** The YouTube Data API, and where uploads go. */
  apiUrl: string;
}

export const YOUTUBE_DEFAULTS: Omit<YoutubeConfig, 'clientId' | 'clientSecret'> = {
  authUrl: 'https://accounts.google.com',
  tokenUrl: 'https://oauth2.googleapis.com',
  apiUrl: 'https://www.googleapis.com',
};

/** Upload videos, and read the channel and its uploads (to name it at connect and to check a lost answer). */
export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'] as const;

const CALL_TIMEOUT_MS = 15_000;
/**
 * A revoke at Disconnect: asked at most 3 times, 0.25 then 0.5 seconds apart, all within 5 seconds, so Disconnect never
 * waits longer for Google.
 */
const REVOKE_TRIES = 3;
const REVOKE_BUDGET_MS = 5_000;
const REVOKE_WAIT_MS = 250;
/** A try is made again only if it would still have this long: one with less cannot be answered. */
const REVOKE_LEAST_MS = 1_000;
/** A whole video's bytes in one PUT, up to the post's job clock: the job's own signal ends it first. */
const UPLOAD_TIMEOUT_MS = 290_000;
/** Renewed when less than this is left of the hour an access token lasts. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** The newest uploads read for a post by its words: one page. */
const UPLOADS_READ = 50;
/** YouTube's times are whole seconds; a post's time is to the millisecond. */
const CLOCK_SLACK_MS = 5_000;
/** How long an upload that holds every byte is read again for its video before the person is asked. */
const HELD_GIVE_UP_MS = 10 * 60_000;
/**
 * How long Builtiz waits after the channel's own daily limit (`uploadLimitExceeded`): YouTube names no time. Under a
 * day, so a post refused at its time is tried once more before it is 24 hours late (the engine then asks the person).
 */
const CHANNEL_LIMIT_MS = 23 * 3_600_000;

function json(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Google's reason for an error (`quotaExceeded`, `uploadLimitExceeded`, `invalidTitle`…), when it gave one. */
function reasonOf(answer: HttpAnswer): string {
  const error = json(answer).error;
  if (typeof error !== 'object' || error === null) return typeof error === 'string' ? error : '';
  const errors = (error as { errors?: unknown }).errors;
  const first = Array.isArray(errors) ? (errors[0] as { reason?: unknown } | undefined) : undefined;
  if (typeof first?.reason === 'string') return first.reason;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'string' ? status : '';
}

/** YouTube's own words for an answer, for the log and support only: never shown to a person, never an address. */
function detail(step: string, answer: HttpAnswer): string {
  const error = json(answer).error;
  const message = typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string' ? (error as { message: string }).message : '';
  return `${step} answered ${[answer.status, reasonOf(answer), message].filter((part) => part !== '').join(' ')}`.slice(0, 500);
}

/** The next midnight in California, when YouTube's daily quota starts again ("midnight Pacific Time", quota page). */
export function nextPacificMidnight(now: Date): Date {
  const wall = (at: Date) =>
    Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(at)
        .map((part) => [part.type, part.value]),
    ) as Record<string, string>;
  // How far Pacific clocks are from UTC at a moment: -8 hours in winter, -7 in summer.
  const offsetAt = (at: Date) => {
    const parts = wall(at);
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - Math.floor(at.getTime() / 1000) * 1000;
  };
  const today = wall(now);
  const midnightAsUtc = Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day) + 1);
  // The offset at that midnight, not now's: a clock change at 2 a.m. today means tomorrow's midnight has the other one.
  const guess = new Date(midnightAsUtc - offsetAt(now));
  return new Date(midnightAsUtc - offsetAt(guess) + 60_000);
}

/** The address of a video on YouTube. */
export function videoAddress(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/** What `prepare` hands `publish`: the session, and whether an earlier try may have sent part of the file to it. */
interface YoutubePrepared {
  session: string;
  /** True when the session may hold bytes already: ask it before sending anything. */
  resume: boolean;
  total: number;
  contentType: string;
  open: (start: number, signal?: AbortSignal) => Promise<AsyncIterable<Uint8Array>>;
}

/** What asking a session answered. */
type SessionState = { kind: 'done'; videoId: string } | { kind: 'incomplete'; next: number } | { kind: 'gone' } | { kind: 'refused'; answer: HttpAnswer } | { kind: 'auth' };

export function youtubeConnector(config: YoutubeConfig): Connector {
  const uploadOrigin = new URL(config.apiUrl).origin;
  const bearer = (ctx: CallContext) => ({ authorization: `Bearer ${ctx.secrets.accessToken ?? ''}` });

  /** A session address YouTube answered: only an https address on YouTube's own upload host is ever saved or called. */
  function usableSession(location: string | undefined): string | null {
    if (!location) return null;
    try {
      const url = new URL(location);
      return url.origin === uploadOrigin && url.pathname.startsWith('/upload/youtube/v3/videos') ? url.toString() : null;
    } catch {
      return null;
    }
  }

  /** The video's id from a finished upload's answer (a videos resource). */
  function videoIdOf(answer: HttpAnswer): string | null {
    const id = json(answer).id;
    return typeof id === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
  }

  /**
   * Asks a session what it holds, with an empty PUT (`Content-Range: bytes *\/TOTAL`). It writes nothing: "If the upload
   * already completed, regardless of whether it succeeded or failed, the API will return the same response that it
   * sent when the upload originally completed" (resumable uploads, step 4.1). Throws `HttpFailure` when no answer came.
   */
  async function askSession(ctx: CallContext, session: string, total: number, signal?: AbortSignal): Promise<SessionState> {
    const answer = await ctx.http.request({
      method: 'PUT',
      url: session,
      headers: { ...bearer(ctx), 'content-range': `bytes */${total}`, 'content-length': '0' },
      timeoutMs: CALL_TIMEOUT_MS,
      maxBytes: 200_000,
      ...(signal ? { signal } : {}),
    });
    if (answer.status === 200 || answer.status === 201) {
      const videoId = videoIdOf(answer);
      return videoId ? { kind: 'done', videoId } : { kind: 'refused', answer };
    }
    if (answer.status === 308) {
      // "Range: bytes=0-N": bytes 0 to N are in, and the next is N+1. With no Range, none is in yet (Google's resumable
      // uploads say so of every upload API; the YouTube page does not say): the same session is resumed from byte 0.
      const range = /^bytes=0-(\d+)$/.exec(answer.headers.range ?? '');
      return { kind: 'incomplete', next: range ? Number(range[1]) + 1 : 0 };
    }
    if (answer.status === 404 || answer.status === 410) return { kind: 'gone' };
    if (answer.status === 401) return { kind: 'auth' };
    return { kind: 'refused', answer };
  }

  /**
   * Asks YouTube to end an upload, so it can never become a video. Google's older upload pages and Cloud Storage end
   * an upload with a DELETE of its address (499); the YouTube v3 page names no way. So the answer is never trusted:
   * whoever needs to know asks the upload again.
   */
  async function endUpload(ctx: CallContext, session: string): Promise<void> {
    await ctx.http.request({ method: 'DELETE', url: session, headers: { ...bearer(ctx), 'content-length': '0' }, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 200_000 }).catch(() => undefined);
  }

  /** What a finished upload, or a refusal of it, means for the post. */
  function settled(answer: HttpAnswer, step: string, now: Date): Outcome {
    if (answer.status === 200 || answer.status === 201) {
      const videoId = videoIdOf(answer);
      if (videoId) return { kind: 'posted', externalId: videoId, url: videoAddress(videoId) };
      return { kind: 'unknown', detail: `${step} answered ${answer.status} without a video id` };
    }
    return refusal(answer, step, now, true);
  }

  /**
   * A refusal. `mayHaveWritten`: the answer came after bytes were sent, so a server error there leaves the upload in
   * doubt; before any byte (the session's start) nothing can have been made.
   */
  function refusal(answer: HttpAnswer, step: string, now: Date, mayHaveWritten: boolean): Outcome {
    const reason = reasonOf(answer);
    const said = detail(step, answer);
    if (answer.status === 401) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: said };
    // Builtiz's own 100 uploads a day for every channel together: Builtiz's to wait for, never the person's.
    if (reason === 'quotaExceeded' || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
      return reason === 'quotaExceeded' ? { kind: 'held_by_builtiz', retryAt: nextPacificMidnight(now), detail: said } : { kind: 'limited', retryAt: new Date(now.getTime() + 15 * 60_000), detail: said };
    }
    // The channel's own daily limit: tried again in a day.
    if (reason === 'uploadLimitExceeded') return { kind: 'limited', retryAt: new Date(now.getTime() + CHANNEL_LIMIT_MS), detail: said };
    if (answer.status === 403 && (reason === 'forbidden' || reason === 'youtubeSignupRequired' || reason === 'insufficientPermissions')) {
      return { kind: 'auth', expired: false, problem: reason === 'insufficientPermissions' ? 'needs_reconnecting' : 'account_cannot_post', detail: said };
    }
    if (answer.status === 429) return { kind: 'limited', retryAt: new Date(now.getTime() + 15 * 60_000), detail: said };
    if (answer.status >= 500 || answer.status === 0) return mayHaveWritten ? { kind: 'unknown', detail: said } : { kind: 'not_sent', detail: said };
    return { kind: 'rejected', problem: 'refused', detail: said };
  }

  /** Sends the file from byte `start` to the end, to the same session. */
  async function sendBytes(ctx: CallContext, prepared: YoutubePrepared, start: number, signal?: AbortSignal): Promise<Outcome> {
    // Every byte is there and the upload is not finished yet: there is no range left to send, so it is asked again later.
    if (start >= prepared.total) return { kind: 'unknown', detail: 'the upload holds every byte and is not finished yet' };
    const length = prepared.total - start;
    let body: AsyncIterable<Uint8Array>;
    try {
      body = await prepared.open(start, signal);
    } catch (error) {
      // The stored file is not the one that was checked, or is gone: no byte left, and none ever will.
      const said = `the video could not be read: ${error instanceof Error ? error.message : String(error)}`;
      if ((error as { problem?: unknown }).problem === 'image_changed') return { kind: 'rejected', problem: 'image_changed', detail: said };
      return { kind: 'not_sent', detail: said };
    }
    let answer: HttpAnswer;
    try {
      answer = await ctx.http.request({
        method: 'PUT',
        url: prepared.session,
        headers: {
          ...bearer(ctx),
          'content-type': prepared.contentType,
          ...(start > 0 ? { 'content-range': `bytes ${start}-${prepared.total - 1}/${prepared.total}` } : {}),
        },
        stream: { length, body },
        timeoutMs: UPLOAD_TIMEOUT_MS,
        maxBytes: 200_000,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // Nothing reached YouTube: the next try asks the session first, so nothing is sent twice.
      if (error instanceof HttpFailure && !error.sent) return { kind: 'not_sent', detail: `the bytes did not leave: ${error.message}` };
      // Some bytes may be in, or the upload may even have finished: the check asks the session.
      return { kind: 'unknown', detail: `the bytes' answer was lost: ${error instanceof Error ? error.message : String(error)}` };
    }
    // The upload ended before these bytes: it was just opened or just asked, so no video came of it. Nothing is on
    // YouTube, and the engine forgets the upload, so the next try opens a new one.
    if (answer.status === 404 || answer.status === 410) return { kind: 'not_sent', detail: 'the upload ended before its bytes arrived', staleMedia: true };
    // Bytes are in, and more are wanted: the next try (after the check) resumes the same session.
    if (answer.status === 308) return { kind: 'unknown', detail: 'the upload stopped before its last byte' };
    return settled(answer, 'the upload', ctx.now());
  }

  /** The channel's newest uploads, read for a post by its title and words. */
  async function findByWords(ctx: CallContext, lookup: Pick<PostLookup, 'text' | 'sentAfter' | 'networkDetails'>): Promise<Found | 'cannot_check'> {
    const playlist = ctx.secrets.uploads;
    const title = youtubeDetailsToSend(lookup.networkDetails)?.videoTitle;
    if (!playlist || !title) return 'cannot_check';
    const url = new URL('/youtube/v3/playlistItems', config.apiUrl);
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('playlistId', playlist);
    url.searchParams.set('maxResults', String(UPLOADS_READ));
    const answer = await ctx.http.request({ method: 'GET', url: url.toString(), headers: bearer(ctx), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 2_000_000 });
    if (answer.status === 401) throw new PassExpired('YouTube refused the read for its sign-in');
    if (answer.status !== 200) throw new Error(detail('the uploads read', answer));
    const items = Array.isArray(json(answer).items) ? (json(answer).items as Array<Record<string, any>>) : [];
    const after = lookup.sentAfter.getTime() - CLOCK_SLACK_MS;
    for (const item of items) {
      const snippet = item.snippet ?? {};
      const videoId = item.contentDetails?.videoId ?? snippet.resourceId?.videoId;
      const at = Date.parse(item.contentDetails?.videoPublishedAt ?? snippet.publishedAt ?? '');
      if (typeof videoId !== 'string' || snippet.title !== title || snippet.description !== lookup.text) continue;
      if (!Number.isFinite(at) || at < after) continue;
      return { externalId: videoId, url: videoAddress(videoId) };
    }
    // Not among the newest: a private upload may not be listed at once, and the session that could say has ended. Only
    // the person can tell (unverified until the live check measures both).
    return 'cannot_check';
  }

  /** `channels.list mine=true`: the channel this sign-in uploads to, with its name, picture, uploads playlist and long uploads. */
  function channelRead(accessToken: string, ctx: { http: CallContext['http'] }): Promise<HttpAnswer> {
    const url = new URL('/youtube/v3/channels', config.apiUrl);
    url.searchParams.set('part', 'snippet,contentDetails,status');
    url.searchParams.set('mine', 'true');
    return ctx.http.request({ method: 'GET', url: url.toString(), headers: { authorization: `Bearer ${accessToken}` }, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 500_000 });
  }

  /** Confirm the channel at renewal. An unavailable read leaves the existing channel details alone. */
  async function readOwnChannel(accessToken: string, expectedId: string, ctx: { http: CallContext['http'] }): Promise<Record<string, any> | undefined> {
    const who = await channelRead(accessToken, ctx).catch(() => undefined);
    if (who?.status !== 200) return undefined;
    const { items, nextPageToken } = json(who);
    if (!Array.isArray(items)) return undefined;
    if (items.length > 1 || nextPageToken) throw new SignInEnded('needs_reconnecting', 'the renewal named more than one YouTube channel');
    const channel = items[0] as Record<string, any> | undefined;
    if (typeof channel?.id !== 'string' || !channel.id) return undefined;
    if (channel.id !== expectedId) throw new SignInEnded('needs_reconnecting', 'the renewal named a different YouTube channel');
    return channel;
  }

  return {
    network: 'youtube',
    rules: RULES.youtube,
    // YouTube takes no key of ours: this one only ties a post's tries together on our side.
    newPostKey: () => randomUUID(),

    signInAddress({ state, returnTo, codeChallenge }) {
      const url = new URL('/o/oauth2/v2/auth', config.authUrl);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', YOUTUBE_SCOPES.join(' '));
      // A refresh token at every connect, so Builtiz can renew the hour-long access quietly.
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },

    async finishConnect({ code, returnTo, codeVerifier }, ctx): Promise<Connection> {
      const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: returnTo, client_id: config.clientId, client_secret: config.clientSecret, code_verifier: codeVerifier });
      let token: HttpAnswer;
      try {
        token = await ctx.http.request({ method: 'POST', url: `${config.tokenUrl}/token`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, bytes: Buffer.from(form.toString()), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      if (token.status === 400 || token.status === 401) throw new ConnectRefused('took_too_long', detail('the token', token));
      if (token.status !== 200) throw new ConnectRefused('network_unreachable', detail('the token', token));
      const granted = json(token);
      const accessToken = granted.access_token;
      const refreshToken = granted.refresh_token;
      if (typeof accessToken !== 'string' || accessToken === '' || typeof refreshToken !== 'string' || refreshToken === '') throw new ConnectRefused('network_unreachable', 'the token answer held no renewable sign-in');
      // A person may untick one permission on Google's page ("users may not grant your app access to all of them").
      const scopes = typeof granted.scope === 'string' ? granted.scope.split(/\s+/) : [];
      if (!YOUTUBE_SCOPES.every((scope) => scopes.includes(scope))) throw new ConnectRefused('posting_not_allowed', `granted ${scopes.length} of the ${YOUTUBE_SCOPES.length} permissions`);
      const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : 3600;

      let who: HttpAnswer;
      try {
        who = await channelRead(accessToken, ctx);
      } catch (error) {
        throw new ConnectRefused('network_unreachable', error instanceof Error ? error.message : String(error));
      }
      if (who.status === 401 || who.status === 403) throw new ConnectRefused('posting_not_allowed', detail('the channel read', who));
      if (who.status !== 200) throw new ConnectRefused('network_unreachable', detail('the channel read', who));
      const { items, nextPageToken } = json(who);
      if (Array.isArray(items) && (items.length > 1 || nextPageToken)) {
        throw new ConnectRefused('several_accounts', 'the sign-in named more than one YouTube channel');
      }
      const channel = Array.isArray(items) ? (items[0] as Record<string, any> | undefined) : undefined;
      // A Google account with no YouTube channel cannot upload; YouTube asks the person to make one first.
      if (!channel || typeof channel.id !== 'string' || !/^UC[A-Za-z0-9_-]{22}$/.test(channel.id)) throw new ConnectRefused('account_cannot_post', 'the Google account has no YouTube channel');
      return {
        account: { networkAccountId: channel.id, serverUrl: '', ...channelProfile(channel) },
        secrets: { accessToken, refreshToken, expiresAt: String(ctx.now().getTime() + seconds * 1000), ...channelSecrets(channel) },
        signInEndsAt: null,
        verifiedCapabilities: capabilitiesFromScopes(scopes, { publish: [YOUTUBE_SCOPES[0]], read_profile: [YOUTUBE_SCOPES[1]] }),
      };
    },

    needsRefresh(secrets, now) {
      const expiresAt = Number(secrets.expiresAt);
      return !Number.isFinite(expiresAt) || expiresAt - now.getTime() < RENEW_BEFORE_MS;
    },

    async refresh(account, secrets, ctx) {
      const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: secrets.refreshToken ?? '', client_id: config.clientId, client_secret: config.clientSecret });
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({ method: 'POST', url: `${config.tokenUrl}/token`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, bytes: Buffer.from(form.toString()), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new RenewalDeferred(`the renewal did not answer: ${error instanceof Error ? error.message : String(error)}`);
      }
      // `invalid_grant`: the person removed Builtiz at Google, the token went unused for six months, or (unverified
      // until the live check) a week passed while Google's check of Builtiz is not done.
      if (answer.status === 400 || answer.status === 401) throw new SignInEnded('needs_reconnecting', detail('the renewal', answer));
      if (answer.status !== 200) throw new RenewalDeferred(detail('the renewal', answer));
      const granted = json(answer);
      if (typeof granted.access_token !== 'string' || granted.access_token === '') throw new RenewalDeferred('the renewal held no access');
      const seconds = typeof granted.expires_in === 'number' && granted.expires_in > 0 ? granted.expires_in : 3600;
      const renewed: Secrets = { ...secrets, accessToken: granted.access_token, expiresAt: String(ctx.now().getTime() + seconds * 1000) };
      // The channel's name, handle and picture are read again with every renewal, so none is kept more than 30 days
      // unread (`profileDays`; YouTube's Developer Policies, III.E.4). A read that fails leaves them as they were: the
      // worker deletes them once 30 days old, and the renewal itself still counts.
      const channel = await readOwnChannel(granted.access_token, account.networkAccountId, ctx);
      if (!channel) return renewed;
      return { secrets: { ...renewed, ...channelSecrets(channel) }, profile: channelProfile(channel) };
    },

    // Disconnect revokes at once, as YouTube's Developer Policies ask. Revoking the refresh token ends its access too.
    async signOut(_account, secrets, ctx) {
      const token = secrets.refreshToken || secrets.accessToken;
      if (!token) return;
      // YouTube's Developer Policies (III.D.2) ask that access be revoked. A 400 `invalid_token`: Google no longer knows
      // the token (already revoked, or removed by the person), so nothing is left to end; any other 400 is a refusal. No answer, a 5xx or a 429 (busy) is asked again,
      // twice at most, a moment apart, within 5 seconds in all. Any other 4xx is Google's firm refusal: never asked
      // again, and thrown, so the token left open is logged and reported, never counted as ended.
      const ends = Date.now() + REVOKE_BUDGET_MS;
      for (let tries = 1; ; tries += 1) {
        let answer: HttpAnswer | undefined;
        try {
          answer = await ctx.http.request({
            method: 'POST',
            url: `${config.tokenUrl}/revoke`,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            bytes: Buffer.from(new URLSearchParams({ token }).toString()),
            timeoutMs: Math.max(1, ends - Date.now()),
            maxBytes: 10_000,
          });
        } catch (error) {
          if (tries >= REVOKE_TRIES || Date.now() + REVOKE_WAIT_MS * tries + REVOKE_LEAST_MS >= ends) throw error;
        }
        if (answer && (answer.status === 200 || (answer.status === 400 && json(answer).error === 'invalid_token'))) return;
        if (answer && answer.status !== 429 && answer.status < 500) throw new Error(detail('the revoke', answer));
        if (tries >= REVOKE_TRIES || Date.now() + REVOKE_WAIT_MS * tries + REVOKE_LEAST_MS >= ends) throw new Error(answer ? detail('the revoke', answer) : 'the revoke had no answer');
        await new Promise((resolve) => setTimeout(resolve, REVOKE_WAIT_MS * tries));
      }
    },

    async prepare(ctx, content, signal) {
      const details = youtubeDetailsToSend(content.networkDetails);
      // Backstops behind Schedule, which refuses each in words: nothing is sent.
      if (!details) return { kind: 'rejected', problem: 'refused', detail: "YouTube's title, visibility or made for kids is missing" };
      if (overLimit('youtube', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the 5,000 bytes YouTube takes' };
      if (/[<>]/.test(content.text)) return { kind: 'rejected', problem: 'refused', detail: 'the description holds < or >' };
      const video = content.video;
      if (!video) return { kind: 'rejected', problem: 'refused', detail: 'a YouTube post needs a video' };
      const base = { total: video.bytes, contentType: video.contentType, open: video.open };
      // An earlier try opened a session: only that one may finish this post. `publish` asks it first.
      if (content.uploadSession) return { prepared: { session: content.uploadSession, resume: true, ...base } satisfies YoutubePrepared };

      const url = new URL('/upload/youtube/v3/videos', config.apiUrl);
      url.searchParams.set('uploadType', 'resumable');
      url.searchParams.set('part', 'snippet,status');
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: url.toString(),
          headers: { ...bearer(ctx), 'x-upload-content-length': String(video.bytes), 'x-upload-content-type': video.contentType },
          json: {
            snippet: { title: details.videoTitle, description: content.text },
            status: { privacyStatus: details.visibility, selfDeclaredMadeForKids: details.madeForKids, containsSyntheticMedia: details.madeWithAi },
          },
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 200_000,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        // No answer to the start: the session holds no bytes, so no video can come of it. A new one on the next try.
        return { kind: 'not_sent', detail: `the upload's start did not answer: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (answer.status !== 200 && answer.status !== 201) return refusal(answer, "the upload's start", ctx.now(), false) as Exclude<Outcome, { kind: 'posted' }>;
      const session = usableSession(answer.headers.location);
      if (!session) return { kind: 'not_sent', detail: "the upload's start answered no usable address" };
      return { prepared: { session, resume: false, ...base } satisfies YoutubePrepared, uploadSession: session };
    },

    async publish(ctx, preparedValue, _postKey, signal): Promise<Outcome> {
      const prepared = preparedValue as unknown as YoutubePrepared;
      let start = 0;
      if (prepared.resume) {
        let state: SessionState;
        try {
          state = await askSession(ctx, prepared.session, prepared.total, signal);
        } catch (error) {
          // The session could not be asked, and nothing was sent to it: tried again later, asking first again.
          return { kind: 'not_sent', detail: `the upload could not be asked: ${error instanceof Error ? error.message : String(error)}` };
        }
        if (state.kind === 'done') return { kind: 'posted', externalId: state.videoId, url: videoAddress(state.videoId) };
        if (state.kind === 'auth') return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: 'the upload asked for a renewed sign-in' };
        // The session ended: whether it made a video is read by words (the check), never by a second session.
        if (state.kind === 'gone') return { kind: 'unknown', detail: 'the upload session had ended' };
        if (state.kind === 'refused') {
          const outcome = settled(state.answer, 'the upload', ctx.now());
          // A finished upload answers again what it ended with, "regardless of whether it succeeded or failed"
          // (Google's resumable upload guide). A refusal for Builtiz's day of uploads is taken as that: the upload
          // made no video, so it is let go (`staleMedia`) and the next try opens a new one once the limit allows.
          // A refusal of the ask alone would read the same, so the upload is asked to end first and asked again:
          // one that then says it holds every byte may still finish, and is kept for the check to read.
          if (outcome.kind === 'held_by_builtiz') {
            await endUpload(ctx, prepared.session);
            const after = await askSession(ctx, prepared.session, prepared.total, signal).catch(() => undefined);
            if (after?.kind === 'done') return { kind: 'posted', externalId: after.videoId, url: videoAddress(after.videoId) };
            if (after?.kind === 'incomplete' && after.next >= prepared.total) return { kind: 'unknown', detail: 'the upload holds every byte and has made no video yet' };
            return { kind: 'not_sent', staleMedia: true, detail: `the earlier upload ended refused and is let go: ${outcome.detail}` };
          }
          return outcome;
        }
        start = state.next;
      }
      const outcome = await sendBytes(ctx, prepared, start, signal);
      // From now on the session may hold bytes: a renewal's second call asks it first.
      prepared.resume = true;
      return outcome;
    },

    async findPost(ctx, lookup) {
      if (lookup.uploadSession) {
        if (lookup.videoBytes === undefined) throw new Error('the upload cannot be asked without the size of its video');
        const state = await askSession(ctx, lookup.uploadSession, lookup.videoBytes);
        if (state.kind === 'done') return { externalId: state.videoId, url: videoAddress(state.videoId) };
        // Every byte is in and YouTube has not made the video yet: there is nothing left to send, and only this upload
        // can make it. Read again for 10 minutes after the last try, then the person is asked. Never "resume": tries
        // that can send nothing would run out and fail the post, and the upload, forgotten with it, could still
        // finish, beside a second video from Schedule again. (Not seen from real YouTube; its pages do not rule it out.)
        if (state.kind === 'incomplete' && state.next >= lookup.videoBytes) {
          const since = Math.max(lookup.sentAfter.getTime(), lookup.triedAt?.getTime() ?? 0);
          if (ctx.now().getTime() - since < HELD_GIVE_UP_MS) throw new Error('the upload holds every byte and is not finished yet; read again');
          return 'cannot_check';
        }
        // Bytes are missing and the session waits for them: nothing but the same session can make this video.
        if (state.kind === 'incomplete') return 'resume';
        if (state.kind === 'auth') throw new PassExpired('YouTube refused the read for its sign-in');
        if (state.kind === 'refused') throw new Error(detail('the upload check', state.answer));
      }
      return findByWords(ctx, lookup);
    },

    async earlierUpload(ctx, { uploadSession, videoBytes }) {
      const became = async (): Promise<Found | 'none' | 'open' | 'refused'> => {
        const state = await askSession(ctx, uploadSession, videoBytes);
        if (state.kind === 'done') return { externalId: state.videoId, url: videoAddress(state.videoId) };
        if (state.kind === 'auth') throw new PassExpired('YouTube refused the read for its sign-in');
        if (state.kind === 'gone') return 'none';
        if (state.kind === 'refused') {
          // A refusal for a rate, or a server error, is of this ask and says nothing of the upload: it is asked
          // again on the next try, and nothing is sent meanwhile.
          if (state.answer.status === 429 || state.answer.status >= 500 || /^(userR|r)ateLimitExceeded$/.test(reasonOf(state.answer) ?? '')) throw new Error(detail('the earlier upload', state.answer));
          return 'refused';
        }
        return 'open';
      };
      const first = await became();
      if (typeof first === 'object' || first === 'none') return first;
      // Still open, or refused: asked to end, so it cannot finish beside the new post's upload. Google's older
      // upload pages and Cloud Storage end an upload with a DELETE of its address (499); the YouTube v3 page names
      // no way, so the answer is not trusted: the upload is asked again.
      await endUpload(ctx, uploadSession);
      const second = await became();
      if (typeof second === 'object' || second === 'none') return second;
      // Refused both times, around a request to end it: taken as the answer the upload itself ended with (a finished
      // upload answers the same again "regardless of whether it succeeded or failed", Google's resumable upload
      // guide), so it made no video. Not known from real YouTube: a refusal of the ask alone would read the same.
      if (second === 'refused') return 'none';
      // It goes on. Missing bytes: nobody will send them, so it makes nothing. Every byte in: it may still finish.
      const state = await askSession(ctx, uploadSession, videoBytes);
      return state.kind === 'incomplete' && state.next < videoBytes ? 'none' : 'may_finish';
    },

    async findPostByWords(ctx, lookup) {
      return findByWords(ctx, lookup);
    },
  };
}

/** The channel's name, handle and picture, as Builtiz keeps them (`social_accounts`). */
function channelProfile(channel: Record<string, any>): { name: string; handle: string; avatarUrl: string | null } {
  const name = typeof channel.snippet?.title === 'string' ? Array.from(channel.snippet.title.trim() as string).slice(0, 100).join('') : '';
  const handle = typeof channel.snippet?.customUrl === 'string' ? (channel.snippet.customUrl as string).replace(/^@/, '').slice(0, 100) : '';
  const picture = channel.snippet?.thumbnails?.default?.url;
  return { name, handle, avatarUrl: typeof picture === 'string' && picture.startsWith('https://') && picture.length <= 2_000 ? picture : null };
}

/** What Builtiz keeps of the channel with the sign-in: its uploads playlist (for the check) and whether long uploads are allowed. */
function channelSecrets(channel: Record<string, any>): { uploads: string; longUploads: string } {
  const uploads = channel.contentDetails?.relatedPlaylists?.uploads;
  return { uploads: typeof uploads === 'string' ? uploads : '', longUploads: typeof channel.status?.longUploadsStatus === 'string' ? channel.status.longUploadsStatus : '' };
}
