import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for TikTok, for tests and local demos: its sign-in page (Allow and Cancel, to press by hand), the
 * token exchange and its renewal (each renewal answers a new refresh token and refuses the old one, as TikTok says),
 * the revoke, the creator info, the video and photo creates by address, and the status read, in the shapes read from
 * TikTok's developer pages on 13 and 14 Dec 2026. It keeps a ledger of every create, so a test counts what "TikTok"
 * really took; with `fetchMedia` it fetches each address as TikTok's servers would, and finishes the post only once
 * every file came back. Never used in production.
 *
 * What TikTok does not document is a switch here: a second create of the same post (a second post), and an answer
 * lost after TikTok took a post.
 */

/** What the next create does. */
export type TikTokCreateStep =
  | 'ok'
  /** Taken, and the connection is cut before the answer. */
  | 'lost_reply'
  /** A server error, after TikTok took the post (not ruled out by TikTok's pages). */
  | 'error_taken'
  /** Refused before anything was taken, with TikTok's own code. */
  | { code: string; status: number };

export interface TikTokCreator {
  openId: string;
  username: string;
  nickname: string;
  /** A private account's options are `FOLLOWER_OF_CREATOR`, `MUTUAL_FOLLOW_FRIENDS`, `SELF_ONLY`. */
  private: boolean;
  commentsOff: boolean;
  duetOff: boolean;
  stitchOff: boolean;
  maxVideoSeconds: number;
  /** TikTok says this account cannot post more today. */
  capped: boolean;
}

export interface TikTokCreate {
  publishId: string;
  openId: string;
  kind: 'video' | 'photos';
  body: Record<string, unknown>;
  status: 'PROCESSING_DOWNLOAD' | 'PUBLISH_COMPLETE' | 'FAILED';
  failReason?: string;
  /** What came back from each address, when the stand-in fetched them. */
  fetched: number[];
}

export interface TikTokStandIn {
  url: string;
  clientKey: string;
  clientSecret: string;
  creator: TikTokCreator;
  creates: TikTokCreate[];
  /** Calls that arrived, by path. */
  calls: string[];
  /** Refresh tokens TikTok still accepts; a used one is gone. */
  liveRefreshTokens: Set<string>;
  /** Renewals TikTok answered with a new pair of tokens. */
  refreshes: number;
  /** Fetch each media address after a create, and finish the post (or fail it as a pull that failed). */
  fetchMedia: boolean;
  /**
   * Where the media addresses are really served, when it is not where their host name points (a test's own server on
   * this machine): each address is fetched there, with its own host name and path, as TikTok's servers would reach it.
   */
  mediaOrigin?: string;
  /** Lifetimes answered (seconds). */
  expiresIn: number;
  refreshExpiresIn: number;
  /** The scopes the next sign-in grants (a person can untick posting). */
  grantScopes: string;
  /** The error code the account read answers with, when set (`spam_risk_user_banned_from_posting`, `internal_error`). */
  creatorRefusal: string | null;
  /** Access tokens given back with a revoke. */
  revoked: string[];
  next(...steps: TikTokCreateStep[]): void;
  /** Sets a post's status as TikTok moves on. */
  finish(publishId: string, status: TikTokCreate['status'], failReason?: string): void;
  /** Finishes when every fetch of the last create has come back. */
  fetches(): Promise<void>;
  /** The token TikTok accepts now (a test refuses it by changing this). */
  validAccessTokens: Set<string>;
  stop(): Promise<void>;
}

const VISIBILITY_PUBLIC = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];
const VISIBILITY_PRIVATE = ['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];

/**
 * What TikTok says of a photo it fetches: "WebP or JPEG", "Maximum 1080p" (read here as the longer side, the stricter
 * reading), "Maximum of 20MB". Read from the bytes, as TikTok would; anything else is refused.
 */
export function tiktokTakesPhoto(bytes: Buffer): { ok: true; width: number; height: number } | { ok: false; reason: 'file_format_check_failed' | 'picture_size_check_failed' } {
  const size = photoSize(bytes);
  if (!size) return { ok: false, reason: 'file_format_check_failed' };
  if (bytes.length > 20_000_000 || Math.max(size.width, size.height) > 1080) return { ok: false, reason: 'picture_size_check_failed' };
  return { ok: true, ...size };
}

function photoSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      const length = bytes.readUInt16BE(at + 2);
      // A frame header (SOF0 to SOF15, less DHT, JPG and DAC) holds the size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
      at += 2 + length;
    }
    return null;
  }
  if (bytes.length > 30 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = bytes.toString('latin1', 12, 16);
    if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') return { width: 1 + (bytes[21]! | ((bytes[22]! & 0x3f) << 8)), height: 1 + ((bytes[22]! >> 6) | (bytes[23]! << 2) | ((bytes[24]! & 0x0f) << 10)) };
    if (chunk === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  }
  return null;
}

export async function startTikTokStandIn(options: { fetchMedia?: boolean; port?: number } = {}): Promise<TikTokStandIn> {
  const codes = new Map<string, { scope: string; redirect: string }>();
  const script: TikTokCreateStep[] = [];
  const pending: Array<Promise<void>> = [];
  const pairs = new Map<string, string>();
  const stand: TikTokStandIn = {
    url: '',
    clientKey: `key${randomBytes(6).toString('hex')}`,
    clientSecret: randomBytes(16).toString('hex'),
    creator: { openId: `open-${randomBytes(6).toString('hex')}`, username: 'builtiz.test', nickname: 'Builtiz Test', private: true, commentsOff: false, duetOff: false, stitchOff: false, maxVideoSeconds: 600, capped: false },
    creates: [],
    calls: [],
    liveRefreshTokens: new Set(),
    validAccessTokens: new Set(),
    refreshes: 0,
    fetchMedia: options.fetchMedia ?? false,
    expiresIn: 86_400,
    refreshExpiresIn: 31_536_000,
    grantScopes: 'user.info.basic,video.publish',
    creatorRefusal: null,
    revoked: [],
    next: (...steps) => void script.push(...steps),
    finish(publishId, status, failReason) {
      const create = stand.creates.find((one) => one.publishId === publishId);
      if (!create) throw new Error(`no create ${publishId}`);
      create.status = status;
      if (failReason) create.failReason = failReason;
    },
    fetches: async () => {
      await Promise.all(pending);
    },
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const tokens = () => {
    const accessToken = `act.${randomBytes(12).toString('hex')}`;
    const refreshToken = `rft.${randomBytes(12).toString('hex')}`;
    stand.validAccessTokens.add(accessToken);
    stand.liveRefreshTokens.add(refreshToken);
    pairs.set(accessToken, refreshToken);
    return { access_token: accessToken, expires_in: stand.expiresIn, open_id: stand.creator.openId, refresh_expires_in: stand.refreshExpiresIn, refresh_token: refreshToken, scope: stand.grantScopes, token_type: 'Bearer' };
  };
  const apiError = (code: string, message = code) => ({ data: {}, error: { code, message, log_id: `log${randomBytes(4).toString('hex')}` } });
  const ok = (data: unknown) => ({ data, error: { code: 'ok', message: '', log_id: `log${randomBytes(4).toString('hex')}` } });

  /** GET `asked`'s path from `origin`, with `asked`'s own host name as Host. */
  const getAs = (origin: string, asked: URL) =>
    new Promise<{ status: number; arrayBuffer: () => Promise<ArrayBuffer> }>((resolve, reject) => {
      const to = new URL(origin);
      httpRequest({ host: to.hostname, port: to.port, path: `${asked.pathname}${asked.search}`, headers: { host: asked.host, 'user-agent': 'TikTok-Downloader-StandIn' } }, (answer) => {
        const chunks: Buffer[] = [];
        answer.on('data', (chunk: Buffer) => chunks.push(chunk));
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, arrayBuffer: async () => new Uint8Array(Buffer.concat(chunks)).buffer }));
        answer.on('error', reject);
      })
        .on('error', reject)
        .end();
    });

  async function fetchAll(create: TikTokCreate, urls: string[]): Promise<void> {
    for (const url of urls) {
      try {
        const asked = new URL(url);
        // To a server on this machine the request is written by hand: `fetch` sets Host itself, from the address.
        const answer = stand.mediaOrigin ? await getAs(stand.mediaOrigin, asked) : await fetch(url, { headers: { 'user-agent': 'TikTok-Downloader-StandIn' }, redirect: 'manual' });
        const bytes = Buffer.from(await answer.arrayBuffer());
        // A photo TikTok would not take fails the post as TikTok's status says it (its check of the fetched file).
        const photo = create.kind === 'photos' && answer.status === 200 ? tiktokTakesPhoto(bytes) : null;
        if (photo && !photo.ok && create.status === 'PROCESSING_DOWNLOAD') {
          create.status = 'FAILED';
          create.failReason = photo.reason;
        }
        create.fetched.push(answer.status);
      } catch {
        create.fetched.push(0);
      }
    }
    if (create.status !== 'PROCESSING_DOWNLOAD') return;
    // "Redirections are not followed. URLs that return HTTP 3xx are considered invalid."
    if (create.fetched.every((status) => status === 200)) create.status = 'PUBLISH_COMPLETE';
    else {
      create.status = 'FAILED';
      create.failReason = create.kind === 'video' ? 'video_pull_failed' : 'photo_pull_failed';
    }
  }

  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://stand-in');
      const raw = Buffer.concat(chunks).toString('utf8');
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      stand.calls.push(`${request.method} ${url.pathname}`);
      const signedIn = () => {
        const token = (request.headers.authorization ?? '').replace(/^Bearer /, '');
        return stand.validAccessTokens.has(token);
      };

      // What it was asked to post, for a demo: no tokens.
      if (request.method === 'GET' && url.pathname === '/ledger') return send(200, stand.creates.map(({ publishId, kind, status, failReason, body }) => ({ publishId, kind, status, failReason, postInfo: body.post_info })));
      // The sign-in page: Allow or Cancel, as a person presses them.
      if (request.method === 'GET' && url.pathname === '/v2/auth/authorize/') {
        const state = url.searchParams.get('state') ?? '';
        const redirect = url.searchParams.get('redirect_uri') ?? '';
        if (url.searchParams.get('client_key') !== stand.clientKey) return send(400, { error: 'invalid_client' });
        const code = randomBytes(10).toString('hex');
        codes.set(code, { scope: url.searchParams.get('scope') ?? '', redirect });
        const allow = `${redirect}?code=${code}&scopes=${encodeURIComponent(stand.grantScopes)}&state=${encodeURIComponent(state)}`;
        const cancel = `${redirect}?error=access_denied&error_description=${encodeURIComponent('The user denied the request')}&state=${encodeURIComponent(state)}`;
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end(`<!doctype html><title>TikTok stand-in</title><h1>Allow Builtiz to post to TikTok?</h1><a href="${allow}">Allow</a> <a href="${cancel}">Cancel</a>`);
        return;
      }
      if (request.method === 'POST' && url.pathname === '/v2/oauth/token/') {
        const form = new URLSearchParams(raw);
        if (form.get('client_key') !== stand.clientKey || form.get('client_secret') !== stand.clientSecret) return send(401, { error: 'invalid_client', error_description: 'Client key or secret is incorrect.' });
        if (form.get('grant_type') === 'authorization_code') {
          const code = codes.get(form.get('code') ?? '');
          codes.delete(form.get('code') ?? '');
          if (!code || code.redirect !== form.get('redirect_uri')) return send(400, { error: 'invalid_grant', error_description: 'Authorization code is expired.' });
          return send(200, tokens());
        }
        if (form.get('grant_type') === 'refresh_token') {
          const refresh = form.get('refresh_token') ?? '';
          // "If you keep using a refresh token that has been replaced, later refresh requests fail."
          if (!stand.liveRefreshTokens.delete(refresh)) return send(400, { error: 'invalid_grant', error_description: 'Refresh token is invalid or expired.' });
          stand.refreshes += 1;
          return send(200, tokens());
        }
        return send(400, { error: 'unsupported_grant_type' });
      }
      if (request.method === 'POST' && url.pathname === '/v2/oauth/revoke/') {
        const token = new URLSearchParams(raw).get('token') ?? '';
        stand.revoked.push(token);
        stand.validAccessTokens.delete(token);
        // The stricter reading (TikTok's page does not say which): the person's whole grant to the app ends, every
        // token given to them, so a test catches a revoke that would end a working sign-in.
        for (const [access, refresh] of pairs) {
          stand.validAccessTokens.delete(access);
          stand.liveRefreshTokens.delete(refresh);
        }
        return send(200, {});
      }
      if (request.method !== 'POST' || !url.pathname.startsWith('/v2/post/publish/')) return send(404, apiError('not_found'));
      if (!signedIn()) return send(401, apiError('access_token_invalid', 'The access token is invalid or not found in the request.'));
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw || '{}') as Record<string, unknown>;
      } catch {
        return send(400, apiError('invalid_params'));
      }
      const c = stand.creator;

      if (url.pathname === '/v2/post/publish/creator_info/query/') {
        if (stand.creatorRefusal) return send(stand.creatorRefusal.startsWith('spam') ? 200 : 500, apiError(stand.creatorRefusal));
        if (c.capped) return send(200, apiError('spam_risk_too_many_posts', 'The user has reached the daily post cap.'));
        return send(200, ok({ creator_avatar_url: 'https://p16.tiktokcdn.test/avatar.jpeg', creator_username: c.username, creator_nickname: c.nickname, privacy_level_options: c.private ? VISIBILITY_PRIVATE : VISIBILITY_PUBLIC, comment_disabled: c.commentsOff, duet_disabled: c.duetOff, stitch_disabled: c.stitchOff, max_video_post_duration_sec: c.maxVideoSeconds }));
      }

      if (url.pathname === '/v2/post/publish/video/init/' || url.pathname === '/v2/post/publish/content/init/') {
        const step = script.shift() ?? 'ok';
        if (typeof step === 'object') return send(step.status, apiError(step.code));
        const info = (body.post_info ?? {}) as Record<string, unknown>;
        // Before the audit, TikTok takes posts only from a private account.
        if (!c.private) return send(403, apiError('unaudited_client_can_only_post_to_private_accounts'));
        const options = c.private ? VISIBILITY_PRIVATE : VISIBILITY_PUBLIC;
        if (!options.includes(String(info.privacy_level))) return send(400, apiError('privacy_level_option_mismatch'));
        const kind = url.pathname.includes('video') ? 'video' : 'photos';
        const source = (body.source_info ?? {}) as Record<string, unknown>;
        const urls = kind === 'video' ? [String(source.video_url ?? '')] : Array.isArray(source.photo_images) ? source.photo_images.map(String) : [];
        const create: TikTokCreate = { publishId: `v_pub_url~v2-1.${Date.now()}${stand.creates.length}`, openId: c.openId, kind, body, status: 'PROCESSING_DOWNLOAD', fetched: [] };
        stand.creates.push(create);
        if (stand.fetchMedia) pending.push(fetchAll(create, urls));
        if (step === 'lost_reply') {
          request.socket.destroy();
          return;
        }
        if (step === 'error_taken') return send(500, apiError('internal_error'));
        return send(200, ok({ publish_id: create.publishId }));
      }

      if (url.pathname === '/v2/post/publish/status/fetch/') {
        const create = stand.creates.find((one) => one.publishId === body.publish_id);
        if (!create) return send(400, apiError('invalid_publish_id'));
        return send(200, ok({ status: create.status, ...(create.failReason ? { fail_reason: create.failReason } : {}), publicaly_available_post_id: [], uploaded_bytes: 0, downloaded_bytes: 0 }));
      }
      return send(404, apiError('not_found'));
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}
