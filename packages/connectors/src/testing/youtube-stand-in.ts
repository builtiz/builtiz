import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for YouTube and Google's sign-in, for tests and local demos: the sign-in page (Allow at once, or
 * one permission left unticked), the token exchange with PKCE, renewals and revokes, the channel read, the resumable
 * upload (the session's start, the bytes in one PUT or resumed from a byte, the session's status with an empty PUT:
 * 201 again once finished, 308 with the bytes it holds, 404 once ended), and the channel's uploads list, in the shapes
 * read from Google's pages on 13 and 14 Dec 2026. It keeps a ledger of every video it made, so a test counts what
 * "YouTube" really has. Never used in production.
 */

/** What the next session start does. */
export type YoutubeStartStep =
  | 'ok'
  /** A session is opened, and the connection is cut before the answer. */
  | 'lost_reply'
  /** 500, and nothing opened. */
  | 'error'
  /** Builtiz's project is out of its day's uploads (403 `quotaExceeded`). */
  | 'quota'
  /** The channel's own daily limit (400 `uploadLimitExceeded`). */
  | 'channel_limit'
  /** 401: the access ran out. */
  | 'expired'
  /** 403 `forbidden`: the channel cannot upload. */
  | 'forbidden'
  /** 400 `invalidTitle`. */
  | 'refused';

/** What the next PUT of bytes does. */
export type YoutubeBytesStep =
  | 'ok'
  /** All bytes are kept and the video made, and the connection is cut before the answer. */
  | 'lost_reply'
  /** Half of the bytes are kept, then the connection is cut: the session waits for the rest. */
  | 'cut'
  /** 503 before any byte is kept. */
  | 'error'
  /** The session ends before the bytes arrive (404 from then on), and none is kept. */
  | 'session_ends'
  /**
   * Every byte is kept and no video is made yet: the session answers 308 with the whole range until `finishHeld`.
   * Not seen from real YouTube, and Google's pages do not rule it out.
   */
  | 'held'
  /**
   * Every byte is kept and the upload ends refused for Builtiz's quota (403 `quotaExceeded`), with no video. A finished
   * session answers "the same response that it sent when the upload originally completed", so every ask gets the same.
   */
  | 'quota_after';

export interface YoutubeChannel {
  id: string;
  title: string;
  customUrl: string;
  uploads: string;
  longUploads: 'allowed' | 'eligible' | 'disallowed';
}

export interface YoutubeVideo {
  id: string;
  channelId: string;
  title: string;
  description: string;
  privacyStatus: string;
  madeForKids: boolean;
  madeWithAi: boolean;
  bytes: number;
  /** A hash of the bytes received, to prove a resumed upload put them together in order. */
  sha256: string;
  publishedAt: string;
}

export interface YoutubeStandIn {
  url: string;
  clientId: string;
  clientSecret: string;
  videos: YoutubeVideo[];
  /** Session starts that arrived (each counts one of the project's day's uploads at YouTube), and bytes PUTs. */
  starts: number;
  bytePuts: number;
  /** Status asks (empty PUTs). */
  asks: number;
  /**
   * What a DELETE of an upload's address does. `works`: the upload is ended (499, as Google documents for its older
   * upload APIs and Cloud Storage; the YouTube v3 page names no way to cancel one), and every later ask answers 404.
   * `ignored`: 405, and the upload goes on as it was. Unknown on real YouTube until the live check measures it.
   */
  cancels: 'works' | 'ignored';
  /** DELETE calls received. */
  deletes: number;
  /** The next asks of an upload's state are refused with these, whatever the upload holds: a refusal of the ask itself (a limit), not the upload's own answer. */
  nextAsks(...refusals: Array<{ status: number; reason: string }>): void;
  /** Renewals Google answered with a new access. */
  refreshes: number;
  addChannel(title: string): YoutubeChannel;
  signInAs(channelId: string): void;
  nextStart(...steps: YoutubeStartStep[]): void;
  nextBytes(...steps: YoutubeBytesStep[]): void;
  /** Every session ends (as after YouTube's unstated lifetime): each answers 404 from now on. */
  endSessions(): void;
  /** YouTube finishes every upload that holds all its bytes and has no video yet (after a `held` step). */
  finishHeld(): void;
  /** Every access and refresh token stops working, as when the person removes Builtiz at Google. */
  revokeAll(): void;
  /** The next revokes answer these statuses (a 503: Google failed; a 400: a request Google refuses, not an unknown token; 0: no answer at all), one each, before the token is touched. */
  nextRevokes(...statuses: number[]): void;
  /** Revokes asked so far, answered or not. */
  revokes: number;
  /** Whether any refresh token is still good (false once every sign-in was revoked). */
  knowsToken(): boolean;
  /** Every access token runs out now; refresh tokens still work. */
  expireAccess(): void;
  /** The next sign-in leaves `youtube.readonly` unticked. */
  denyReadOnce(): void;
  /** The next channel reads answer as said, one step each: `quota`, a 403 `quotaExceeded`; `{ as }`, that channel. */
  nextChannels(...steps: Array<'quota' | { as: string }>): void;
  /** New uploads show in the uploads list only after this long, in ms (default 0). */
  listDelayMs: number;
  videosOf(channelId: string, title?: string): number;
  /** The session addresses handed out, for a test that checks none is written anywhere. */
  sessions(): string[];
  close(): Promise<void>;
}

const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

interface Session {
  id: string;
  channelId: string;
  total: number;
  contentType: string;
  meta: { title: string; description: string; privacyStatus: string; madeForKids: boolean; madeWithAi: boolean };
  chunks: Buffer[];
  received: number;
  ended: boolean;
  video: YoutubeVideo | null;
  /** The reason the upload ended refused with, answered again at every ask. */
  refused?: string;
}

export async function startYoutubeStandIn(options: { port?: number } = {}): Promise<YoutubeStandIn> {
  const channels = new Map<string, YoutubeChannel>();
  const codes = new Map<string, { channelId: string; redirectUri: string; challenge: string; scope: string }>();
  const access = new Map<string, string>();
  const refresh = new Map<string, string>();
  const sessions = new Map<string, Session>();
  const startScript: YoutubeStartStep[] = [];
  const bytesScript: YoutubeBytesStep[] = [];
  let current: string | undefined;
  let denyRead = false;
  const channelsScript: Array<'quota' | { as: string }> = [];
  const askScript: Array<{ status: number; reason: string }> = [];
  const revokeScript: number[] = [];
  let counter = 0;
  const token = (prefix: string) => `${prefix}-${randomBytes(12).toString('hex')}`;

  const stand: YoutubeStandIn = {
    url: '',
    clientId: 'stand-in-google-client',
    clientSecret: 'stand-in-google-secret',
    videos: [],
    starts: 0,
    bytePuts: 0,
    asks: 0,
    cancels: 'works',
    deletes: 0,
    nextAsks: (...refusals) => void askScript.push(...refusals),
    refreshes: 0,
    listDelayMs: 0,
    addChannel(title) {
      counter += 1;
      const id = `UC${String(counter).padStart(22, '0')}`;
      const channel: YoutubeChannel = { id, title, customUrl: `@${title.toLowerCase().replace(/[^a-z0-9]/g, '')}`, uploads: `UU${id.slice(2)}`, longUploads: 'allowed' };
      channels.set(id, channel);
      current ??= id;
      return channel;
    },
    signInAs: (channelId) => void (current = channelId),
    nextStart: (...steps) => void startScript.push(...steps),
    nextBytes: (...steps) => void bytesScript.push(...steps),
    endSessions: () => sessions.forEach((session) => (session.ended = true)),
    finishHeld: () => sessions.forEach((session) => void (session.total > 0 && session.received === session.total && !session.video && !session.refused && !session.ended && finish(session))),
    revokeAll: () => (access.clear(), refresh.clear()),
    nextRevokes: (...statuses) => void revokeScript.push(...statuses),
    revokes: 0,
    knowsToken: () => refresh.size > 0,
    expireAccess: () => access.clear(),
    denyReadOnce: () => void (denyRead = true),
    nextChannels: (...steps) => void channelsScript.push(...steps),
    videosOf: (channelId, title) => stand.videos.filter((video) => video.channelId === channelId && (title === undefined || video.title === title)).length,
    sessions: () => [...sessions.keys()].map((id) => `${stand.url}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}`),
    close: () => new Promise((done) => (server.close(() => done()), server.closeAllConnections())),
  };

  const error = (res: ServerResponse, status: number, reason: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...extra });
    res.end(JSON.stringify({ error: { code: status, message: `stand-in ${reason}`, errors: [{ reason, domain: 'youtube.video' }] } }));
  };
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) =>
    new Promise<Buffer>((done, fail) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => done(Buffer.concat(chunks)));
      req.on('error', fail);
    });
  const who = (req: IncomingMessage) => access.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const videoResource = (video: YoutubeVideo) => ({ kind: 'youtube#video', id: video.id, snippet: { title: video.title, description: video.description, channelId: video.channelId }, status: { uploadStatus: 'uploaded', privacyStatus: video.privacyStatus } });

  function finish(session: Session): YoutubeVideo {
    const bytes = Buffer.concat(session.chunks);
    counter += 1;
    const video: YoutubeVideo = {
      id: `vid${String(counter).padStart(8, '0')}`,
      channelId: session.channelId,
      ...session.meta,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      publishedAt: new Date().toISOString(),
    };
    stand.videos.push(video);
    session.video = video;
    return video;
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand-in');
      const path = url.pathname;

      if (req.method === 'GET' && path === '/o/oauth2/v2/auth') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const scope = denyRead ? SCOPES[0]! : (url.searchParams.get('scope') ?? '');
        denyRead = false;
        if (!current || url.searchParams.get('code_challenge_method') !== 'S256') return error(res, 400, 'invalid_request');
        const code = token('code');
        codes.set(code, { channelId: current, redirectUri, challenge: url.searchParams.get('code_challenge') ?? '', scope });
        const back = new URL(redirectUri);
        back.searchParams.set('code', code);
        back.searchParams.set('state', url.searchParams.get('state') ?? '');
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }

      if (req.method === 'POST' && path === '/token') {
        const form = new URLSearchParams((await readBody(req)).toString());
        if (form.get('client_id') !== stand.clientId || form.get('client_secret') !== stand.clientSecret) return send(res, 401, { error: 'invalid_client' });
        if (form.get('grant_type') === 'authorization_code') {
          const found = codes.get(form.get('code') ?? '');
          codes.delete(form.get('code') ?? '');
          const verifier = form.get('code_verifier') ?? '';
          if (!found || found.redirectUri !== form.get('redirect_uri') || createHash('sha256').update(verifier).digest('base64url') !== found.challenge) return send(res, 400, { error: 'invalid_grant' });
          const accessToken = token('ya29');
          const refreshToken = token('1//r');
          access.set(accessToken, found.channelId);
          refresh.set(refreshToken, found.channelId);
          return send(res, 200, { access_token: accessToken, expires_in: 3599, refresh_token: refreshToken, scope: found.scope, token_type: 'Bearer' });
        }
        if (form.get('grant_type') === 'refresh_token') {
          const channelId = refresh.get(form.get('refresh_token') ?? '');
          if (!channelId) return send(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
          const accessToken = token('ya29');
          access.set(accessToken, channelId);
          stand.refreshes += 1;
          return send(res, 200, { access_token: accessToken, expires_in: 3599, scope: SCOPES.join(' '), token_type: 'Bearer' });
        }
        return send(res, 400, { error: 'unsupported_grant_type' });
      }

      // Google's description of a token: what it may do. Read by the live check only.
      if (req.method === 'GET' && path === '/tokeninfo') {
        const value = url.searchParams.get('access_token') ?? '';
        return access.has(value) ? send(res, 200, { scope: SCOPES.join(' '), expires_in: 3599 }) : send(res, 400, { error: 'invalid_token' });
      }

      if (req.method === 'POST' && path === '/revoke') {
        stand.revokes += 1;
        const scripted = revokeScript.shift();
        if (scripted === 0) return; // Never answers: the caller's time runs out.
        if (scripted !== undefined) return send(res, scripted, { error: scripted === 400 ? 'invalid_request' : 'backend_error' });
        const form = new URLSearchParams((await readBody(req)).toString());
        const value = form.get('token') ?? '';
        const known = refresh.delete(value) || access.delete(value);
        return send(res, known ? 200 : 400, known ? {} : { error: 'invalid_token' });
      }

      if (req.method === 'GET' && path === '/youtube/v3/channels') {
        const signedIn = who(req);
        if (!signedIn) return error(res, 401, 'authError');
        const step = channelsScript.shift();
        if (step === 'quota') return error(res, 403, 'quotaExceeded');
        const channel = channels.get(step ? step.as : signedIn)!;
        return send(res, 200, {
          items: [
            {
              id: channel.id,
              snippet: { title: channel.title, customUrl: channel.customUrl, thumbnails: { default: { url: `https://yt3.example/${channel.id}.jpg` } } },
              contentDetails: { relatedPlaylists: { uploads: channel.uploads } },
              status: { longUploadsStatus: channel.longUploads },
            },
          ],
        });
      }

      if (req.method === 'GET' && path === '/youtube/v3/playlistItems') {
        const channelId = who(req);
        if (!channelId) return error(res, 401, 'authError');
        const channel = channels.get(channelId)!;
        if (url.searchParams.get('playlistId') !== channel.uploads) return error(res, 404, 'playlistNotFound');
        const shown = stand.videos.filter((video) => video.channelId === channelId && Date.parse(video.publishedAt) + stand.listDelayMs <= Date.now()).reverse();
        const items = shown.slice(0, Number(url.searchParams.get('maxResults') ?? 5)).map((video) => ({
          snippet: { title: video.title, description: video.description, publishedAt: video.publishedAt, resourceId: { kind: 'youtube#video', videoId: video.id } },
          contentDetails: { videoId: video.id, videoPublishedAt: video.publishedAt },
        }));
        return send(res, 200, { items });
      }

      if (req.method === 'POST' && path === '/upload/youtube/v3/videos' && url.searchParams.get('uploadType') === 'resumable') {
        const channelId = who(req);
        const body = JSON.parse((await readBody(req)).toString() || '{}') as { snippet?: Record<string, unknown>; status?: Record<string, unknown> };
        stand.starts += 1;
        const step = startScript.shift() ?? 'ok';
        if (step === 'expired' || !channelId) return error(res, 401, 'authError');
        if (step === 'error') return error(res, 500, 'backendError');
        if (step === 'quota') return error(res, 403, 'quotaExceeded');
        if (step === 'channel_limit') return error(res, 400, 'uploadLimitExceeded');
        if (step === 'forbidden') return error(res, 403, 'forbidden');
        if (step === 'refused') return error(res, 400, 'invalidTitle');
        const id = randomBytes(16).toString('base64url');
        sessions.set(id, {
          id,
          channelId,
          total: Number(req.headers['x-upload-content-length'] ?? 0),
          contentType: String(req.headers['x-upload-content-type'] ?? 'video/mp4'),
          meta: {
            title: String(body.snippet?.title ?? ''),
            description: String(body.snippet?.description ?? ''),
            privacyStatus: String(body.status?.privacyStatus ?? ''),
            madeForKids: body.status?.selfDeclaredMadeForKids === true,
            madeWithAi: body.status?.containsSyntheticMedia === true,
          },
          chunks: [],
          received: 0,
          ended: false,
          video: null,
        });
        if (step === 'lost_reply') return void req.socket.destroy();
        res.writeHead(200, { location: `${stand.url}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}`, 'content-length': '0' });
        return res.end();
      }

      if (req.method === 'DELETE' && path === '/upload/youtube/v3/videos') {
        stand.deletes += 1;
        const session = sessions.get(url.searchParams.get('upload_id') ?? '');
        if (!session || session.ended) return error(res, 404, 'notFound');
        if (stand.cancels === 'ignored') return error(res, 405, 'httpMethodNotAllowed');
        // A finished upload is what it is: its video stays.
        if (!session.video) session.ended = true;
        res.writeHead(499, { 'content-length': '0' });
        return res.end();
      }

      if (req.method === 'PUT' && path === '/upload/youtube/v3/videos') {
        const session = sessions.get(url.searchParams.get('upload_id') ?? '');
        const range = String(req.headers['content-range'] ?? '');
        // The session's status: an empty PUT, `bytes */TOTAL`.
        if (/^bytes \*\/\d+$/.test(range)) {
          stand.asks += 1;
          await readBody(req);
          const refusedAsk = askScript.shift();
          if (refusedAsk) return error(res, refusedAsk.status, refusedAsk.reason);
          if (!session || session.ended) return error(res, 404, 'notFound');
          if (Number(range.split('/')[1]) !== session.total) return error(res, 400, 'badRequest');
          if (session.refused) return error(res, 403, session.refused);
          if (session.video) return send(res, 201, videoResource(session.video));
          res.writeHead(308, session.received > 0 ? { range: `bytes=0-${session.received - 1}`, 'content-length': '0' } : { 'content-length': '0' });
          return res.end();
        }
        stand.bytePuts += 1;
        const step = bytesScript.shift() ?? (session?.ended ? 'session_ends' : 'ok');
        if (step === 'session_ends' && session) session.ended = true;
        if (!session || session.ended) {
          await readBody(req);
          return error(res, 404, 'notFound');
        }
        if (step === 'error') {
          await readBody(req);
          return error(res, 503, 'backendError');
        }
        if (session.refused) {
          await readBody(req);
          return error(res, 403, session.refused);
        }
        // A resumed PUT names where it starts; it must be the next byte the session wants, or none of it is kept.
        const startsAt = range ? Number(/^bytes (\d+)-\d+\/\d+$/.exec(range)?.[1] ?? NaN) : 0;
        const body = await readBody(req);
        if (startsAt !== session.received) return error(res, 400, 'badContent');
        if (step === 'cut') {
          const kept = body.subarray(0, Math.max(1, Math.floor(body.length / 2)));
          session.chunks.push(kept);
          session.received += kept.length;
          return void req.socket.destroy();
        }
        session.chunks.push(body);
        session.received += body.length;
        if (session.received !== session.total) {
          res.writeHead(308, { range: `bytes=0-${session.received - 1}`, 'content-length': '0' });
          return res.end();
        }
        if (step === 'held') {
          res.writeHead(308, { range: `bytes=0-${session.received - 1}`, 'content-length': '0' });
          return res.end();
        }
        if (step === 'quota_after') {
          session.refused = 'quotaExceeded';
          return error(res, 403, session.refused);
        }
        const video = finish(session);
        if (step === 'lost_reply') return void req.socket.destroy();
        return send(res, 201, videoResource(video));
      }

      error(res, 404, 'notFound');
    })().catch(() => {
      if (!res.headersSent) error(res, 500, 'backendError');
    });
  });

  await new Promise<void>((done) => server.listen(options.port ?? 0, '127.0.0.1', done));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}
