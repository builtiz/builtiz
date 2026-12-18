import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  classifyTikTokCreate,
  ConnectRefused,
  countText,
  HttpFailure,
  imageProblems,
  overLimit,
  PassExpired,
  readTikTokDetails,
  readTikTokStatus,
  renewalOf,
  RULES,
  TIKTOK_VIDEO,
  SignInEnded,
  tiktokChoiceProblem,
  tiktokConnector,
  visibilitiesOffered,
  type CallContext,
  type Connection,
  type Connector,
  type ContentMedia,
  type HttpAnswer,
  type HttpRequest,
  type TikTokCreator,
  type TikTokDetails,
} from '../src/index.js';
import { startTikTokStandIn, tiktokTakesPhoto, type TikTokStandIn } from '../src/testing/index.js';

/** A JPEG as far as its frame header: enough for a size to be read from its bytes. */
function jpegOf(height: number, width: number): Buffer {
  const out = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  out.writeUInt16BE(height, 7);
  out.writeUInt16BE(width, 9);
  return out;
}

const answer = (status: number, json: unknown = {}): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(json)) });
const refusal = (status: number, code: string) => answer(status, { data: {}, error: { code, message: 'words', log_id: 'log1' } });
const now = new Date('2026-12-14T15:30:00Z');

const chosen: TikTokDetails = { visibility: 'SELF_ONLY', allow_comments: false, allow_duet: false, allow_stitch: false, disclose_your_brand: false, disclose_branded: false, made_with_ai: false, photo_title: '', nickname_seen: 'Builtiz Test' };
const privateAccount: TikTokCreator = { nickname: 'N', username: 'n', avatarUrl: null, visibilities: ['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], commentsOff: false, duetOff: false, stitchOff: false, maxVideoSeconds: 180 };
const publicAccount: TikTokCreator = { ...privateAccount, visibilities: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'] };

describe('TikTok rules', () => {
  it('counts UTF-16 units, to 2,200, as TikTok counts a video title', () => {
    expect(RULES.tiktok).toMatchObject({ name: 'TikTok', check: 'exact', signIn: 'network-page', renewal: 'builtiz', onePerPost: true, needsMedia: true, imagesOrVideo: true });
    expect(countText('tiktok', 'hello')).toBe(5);
    // An emoji outside the basic plane is two UTF-16 units.
    expect(countText('tiktok', '😀')).toBe(2);
    expect(overLimit('tiktok', 'a'.repeat(2_200))).toBe(0);
    expect(overLimit('tiktok', 'a'.repeat(2_201))).toBe(1);
  });

  it('posts no words alone, and never a video with images or two videos', () => {
    const photo = { id: 'p', contentType: 'image/jpeg', description: '' };
    const video = { id: 'v', contentType: 'video/mp4', description: '' };
    expect(imageProblems('tiktok', [], 'words')).toEqual([{ kind: 'media_needed' }]);
    // Until the engine sends videos, a video is left out of TikTok.
    expect(imageProblems('tiktok', [video], 'words')).toEqual([{ kind: 'video_not_taken' }]);
    // Once TikTok's rules take a video: one video, or only images.
    const rules = RULES.tiktok as { video?: unknown };
    rules.video = TIKTOK_VIDEO;
    try {
      expect(imageProblems('tiktok', [video, photo], 'words')).toEqual([{ kind: 'images_and_video' }]);
      expect(imageProblems('tiktok', [video, { ...video, id: 'w' }], 'words')).toEqual([{ kind: 'images_and_video' }]);
      expect(imageProblems('tiktok', [video], 'words')).toEqual([]);
    } finally {
      delete rules.video;
    }
    expect(imageProblems('tiktok', [photo, { ...photo, id: 'q' }], 'words')).toEqual([]);
    // Another network is unchanged: words alone are fine there.
    expect(imageProblems('bluesky', [], 'words')).toEqual([]);
  });
});

describe('what the person chose, against the account as TikTok describes it', () => {
  it('reads only TikTok\'s shape: who can see it is required, never filled in', () => {
    expect(readTikTokDetails(chosen)).toEqual(chosen);
    expect(readTikTokDetails({ ...chosen, visibility: undefined })).toBeNull();
    expect(readTikTokDetails({ ...chosen, visibility: 'EVERYONE' })).toBeNull();
    expect(readTikTokDetails({ ...chosen, allow_duet: 'yes' })).toBeNull();
    expect(readTikTokDetails({ ...chosen, photo_title: 'a'.repeat(91) })).toBeNull();
    expect(readTikTokDetails(null)).toBeNull();
  });

  it('before the audit offers only "Only you", and nothing to a public account', () => {
    expect(visibilitiesOffered(privateAccount, false)).toEqual(['SELF_ONLY']);
    expect(visibilitiesOffered(publicAccount, false)).toEqual([]);
    expect(visibilitiesOffered(publicAccount, true)).toEqual(publicAccount.visibilities);
  });

  it('holds what TikTok no longer allows, and lets the rest through', () => {
    const video = { kind: 'video' as const, videoMs: 60_000, audited: false };
    expect(tiktokChoiceProblem(chosen, privateAccount, video)).toBeNull();
    expect(tiktokChoiceProblem(chosen, publicAccount, video)).toBe('account_not_private');
    expect(tiktokChoiceProblem(null, privateAccount, video)).toBe('network_choice_changed');
    expect(tiktokChoiceProblem({ ...chosen, visibility: 'FOLLOWER_OF_CREATOR' }, privateAccount, video)).toBe('network_choice_changed');
    expect(tiktokChoiceProblem({ ...chosen, visibility: 'FOLLOWER_OF_CREATOR' }, privateAccount, { ...video, audited: true })).toBeNull();
    expect(tiktokChoiceProblem({ ...chosen, allow_comments: true }, { ...privateAccount, commentsOff: true }, video)).toBe('network_choice_changed');
    expect(tiktokChoiceProblem({ ...chosen, allow_duet: true }, { ...privateAccount, duetOff: true }, video)).toBe('network_choice_changed');
    // Duet and Stitch are a video's only: a photo post ignores them.
    expect(tiktokChoiceProblem({ ...chosen, allow_duet: true }, { ...privateAccount, duetOff: true }, { kind: 'photos', audited: false })).toBeNull();
    expect(tiktokChoiceProblem(chosen, privateAccount, { ...video, videoMs: 180_001 })).toBe('video_too_long');
    expect(tiktokChoiceProblem(chosen, privateAccount, { ...video, videoMs: 180_000 })).toBeNull();
    // "Branded content visibility cannot be set to private."
    expect(tiktokChoiceProblem({ ...chosen, disclose_branded: true }, privateAccount, video)).toBe('network_choice_changed');
  });
});

describe('TikTok\'s answers', () => {
  it('reads each refusal of a create, made before anything was taken', () => {
    expect(classifyTikTokCreate(refusal(401, 'access_token_invalid'), now)).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
    expect(classifyTikTokCreate(refusal(401, 'scope_not_authorized'), now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(classifyTikTokCreate(refusal(403, 'spam_risk_user_banned_from_posting'), now)).toMatchObject({ kind: 'auth', problem: 'account_cannot_post' });
    expect(classifyTikTokCreate(refusal(429, 'rate_limit_exceeded'), now)).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 60_000) });
    expect(classifyTikTokCreate(refusal(403, 'spam_risk_too_many_posts'), now)).toMatchObject({ kind: 'held', problem: 'cannot_post_now' });
    expect(classifyTikTokCreate(refusal(403, 'unaudited_client_can_only_post_to_private_accounts'), now)).toMatchObject({ kind: 'held', problem: 'account_not_private' });
    expect(classifyTikTokCreate(refusal(400, 'privacy_level_option_mismatch'), now)).toMatchObject({ kind: 'held', problem: 'network_choice_changed' });
    expect(classifyTikTokCreate(refusal(403, 'reached_active_user_cap'), now)).toMatchObject({ kind: 'held_by_builtiz', retryAt: new Date('2026-12-15T00:00:00Z') });
    expect(classifyTikTokCreate(refusal(403, 'url_ownership_unverified'), now)).toMatchObject({ kind: 'held_by_builtiz' });
    expect(classifyTikTokCreate(refusal(400, 'invalid_params'), now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
    // A server error may come after TikTok took the post: never "not sent".
    expect(classifyTikTokCreate(refusal(500, 'internal_error'), now)).toMatchObject({ kind: 'unknown' });
    expect(classifyTikTokCreate(answer(200, { data: {}, error: { code: 'ok' } }), now)).toMatchObject({ kind: 'unknown' });
  });

  it('reads each status of a post TikTok took', () => {
    const url = (id: string | null) => (id ? `https://www.tiktok.com/@n/video/${id}` : 'https://www.tiktok.com/@n');
    expect(readTikTokStatus({ status: 'PROCESSING_DOWNLOAD' }, url, 'p1')).toBe('pending');
    expect(readTikTokStatus({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] }, url, 'p1')).toEqual({ externalId: 'p1', url: 'https://www.tiktok.com/@n' });
    expect(readTikTokStatus({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7123456789] }, url, 'p1')).toEqual({ externalId: '7123456789', url: 'https://www.tiktok.com/@n/video/7123456789' });
    expect(readTikTokStatus({ status: 'FAILED', fail_reason: 'duration_check_failed' }, url, 'p1')).toMatchObject({ failed: 'video_refused' });
    expect(readTikTokStatus({ status: 'FAILED', fail_reason: 'video_pull_failed' }, url, 'p1')).toMatchObject({ failed: 'fetch_failed' });
    expect(readTikTokStatus({ status: 'FAILED', fail_reason: 'spam_risk_text' }, url, 'p1')).toMatchObject({ failed: 'refused' });
    expect(() => readTikTokStatus({ status: 'SOMETHING_NEW' }, url, 'p1')).toThrow();
  });
});

/** An Http for a stand-in on this machine, that records every request. Sends `json` as TikTok's API takes it. */
function recordingHttp() {
  const calls: HttpRequest[] = [];
  return {
    calls,
    http: {
      async request(request: HttpRequest): Promise<HttpAnswer> {
        calls.push(request);
        const body = request.json !== undefined ? JSON.stringify(request.json) : request.bytes ? Buffer.from(request.bytes) : undefined;
        try {
          const reply = await fetch(request.url, { method: request.method, headers: request.headers ?? {}, ...(body !== undefined ? { body } : {}), ...(request.signal ? { signal: request.signal } : {}) });
          return { status: reply.status, headers: {}, body: Buffer.from(await reply.arrayBuffer()) };
        } catch (error) {
          throw new HttpFailure(true, error instanceof Error ? error.message : String(error));
        }
      },
    },
  };
}

describe('the TikTok connector, against a stand-in TikTok', () => {
  let stand: TikTokStandIn;
  let connector: Connector;
  let net: ReturnType<typeof recordingHttp>;
  let files: Server;
  let filesUrl: string;
  let clock: number;
  const returnTo = 'https://app.builtiz.test/api/social-accounts/tiktok/return';
  const base = () => ({ http: net.http, resolveTxt: async () => [], now: () => new Date(clock) });
  const ctxOf = (connection: Connection, details: unknown = chosen): { ctx: CallContext; details: unknown } => ({ ctx: { ...base(), account: connection.account, secrets: connection.secrets }, details });
  const video = (path = 'video.mp4', durationMs = 30_000): ContentMedia => ({ id: 'v1', contentType: 'video/mp4', width: 1080, height: 1920, description: '', url: `${filesUrl}/${path}`, durationMs });
  const photo = (n: number): ContentMedia => ({ id: `p${n}`, contentType: 'image/jpeg', width: 1080, height: 1080, description: '', url: `${filesUrl}/photo${n}.jpg` });
  async function connect(): Promise<Connection> {
    const page = await (await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }))).text();
    const allow = /href="([^"]+)">Allow/.exec(page)![1]!.replaceAll('&amp;', '&');
    const back = new URL(allow);
    return connector.finishConnect!({ code: back.searchParams.get('code')!, returnTo, codeVerifier: 'v' }, base());
  }
  async function send(connection: Connection, media: ContentMedia[], details: unknown = chosen, text = 'A first TikTok from Builtiz') {
    const { ctx } = ctxOf(connection);
    const ready = await connector.prepare(ctx, { text, media, networkDetails: details as Record<string, unknown> }, undefined, connector.newPostKey());
    if ('kind' in ready) return ready;
    return connector.publish(ctx, ready.prepared, connector.newPostKey());
  }

  beforeAll(async () => {
    files = createServer((request, response) => {
      // A missing file is a 404, never a redirect: TikTok follows none.
      if (request.url?.includes('missing')) return void response.writeHead(404).end();
      response.writeHead(200, { 'content-type': request.url?.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg' });
      // A photo is a JPEG's frame header: 1080 on a side, or the size the name gives (`tall.jpg`: 1080 by 1920).
      if (request.url?.endsWith('.jpg')) return void response.end(jpegOf(1080, request.url.includes('tall') ? 1920 : 1080));
      if (request.url?.endsWith('.png')) return void response.end(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
      response.end(Buffer.alloc(1024, 7));
    });
    await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve));
    filesUrl = `http://127.0.0.1:${(files.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await stand?.stop();
    stand = await startTikTokStandIn({ fetchMedia: true });
    connector = tiktokConnector({ clientKey: stand.clientKey, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url, audited: false });
    net = recordingHttp();
    clock = now.getTime();
  });
  afterAll(async () => {
    await stand.stop();
    await new Promise((resolve) => files.close(resolve));
  });

  it('asks for the two scopes only, on TikTok\'s own page, with no PKCE on the web', () => {
    const url = new URL(connector.signInAddress!({ state: 'abc', returnTo, codeChallenge: 'challenge' }));
    expect(url.pathname).toBe('/v2/auth/authorize/');
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_key: stand.clientKey, response_type: 'code', scope: 'user.info.basic,video.publish', redirect_uri: returnTo, state: 'abc' });
  });

  it('connects: the account\'s open id, handle and nickname, its tokens, and when the sign-in ends', async () => {
    const connection = await connect();
    expect(connection.account).toMatchObject({ networkAccountId: stand.creator.openId, handle: 'builtiz.test', name: 'Builtiz Test' });
    expect(connection.secrets).toMatchObject({ openId: stand.creator.openId });
    expect(Number(connection.secrets.expiresAt)).toBe(now.getTime() + 86_400_000);
    expect(connection.signInEndsAt?.getTime()).toBe(now.getTime() + 31_536_000_000);
  });

  it('refuses a connect where the person unticked posting, and a code used twice', async () => {
    stand.grantScopes = 'user.info.basic';
    await expect(connect()).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    stand.grantScopes = 'user.info.basic,video.publish';
    const page = await (await fetch(connector.signInAddress!({ state: 's', returnTo, codeChallenge: 'c' }))).text();
    const code = new URL(/href="([^"]+)">Allow/.exec(page)![1]!.replaceAll('&amp;', '&')).searchParams.get('code')!;
    await connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    const again = connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    await expect(again).rejects.toBeInstanceOf(ConnectRefused);
    await expect(again).rejects.toMatchObject({ problem: 'took_too_long' });
  });

  it('gives TikTok its grant back when it refuses a connect for good after the sign-in', async () => {
    stand.grantScopes = 'user.info.basic';
    await expect(connect()).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    expect(stand.revoked).toHaveLength(1);
    expect(stand.validAccessTokens.size).toBe(0);
    stand.grantScopes = 'user.info.basic,video.publish';
    for (const [refusal, problem] of [['spam_risk_user_banned_from_posting', 'account_cannot_post'], ['scope_not_authorized', 'posting_not_allowed']] as const) {
      stand.creatorRefusal = refusal;
      stand.revoked = [];
      await expect(connect()).rejects.toMatchObject({ problem });
      expect(stand.revoked).toHaveLength(1);
      expect(stand.validAccessTokens.size).toBe(0);
    }
  });

  it('gives nothing back where a TikTok account is already connected: a revoke would end its working sign-in too', async () => {
    const working = await connect();
    stand.grantScopes = 'user.info.basic';
    const page = await (await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }))).text();
    const code = new URL(/href="([^"]+)">Allow/.exec(page)![1]!.replaceAll('&amp;', '&')).searchParams.get('code')!;
    await expect(connector.finishConnect!({ code, returnTo, codeVerifier: 'v', alreadyHere: true }, base())).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    expect(stand.revoked).toHaveLength(0);
    expect(stand.validAccessTokens.has(working.secrets.accessToken!)).toBe(true);
    stand.grantScopes = 'user.info.basic,video.publish';
  });

  it('gives nothing back when TikTok did not answer the account read: on a reconnect, that may be the working grant', async () => {
    stand.creatorRefusal = 'internal_error';
    await expect(connect()).rejects.toMatchObject({ problem: 'network_unreachable' });
    expect(stand.revoked).toHaveLength(0);
    expect(stand.validAccessTokens.size).toBe(1);
  });

  it('links no profile for an account whose name TikTok did not give', async () => {
    const http = { request: async () => ({ status: 200, headers: {}, body: Buffer.from(JSON.stringify({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] }, error: { code: 'ok' } })) }) };
    const answer = await connector.checkProcessing!({ ...base(), http, secrets: { accessToken: 't' }, account: { handle: '' } } as never, { postKey: 'pub-1' } as never);
    expect(answer).toMatchObject({ externalId: 'pub-1', url: '' });
  });

  it('renews with the new refresh token each time; the old one is refused, so a renewal never reuses it', async () => {
    const connection = await connect();
    const first = renewalOf(await connector.refresh(connection.account, connection.secrets, base()));
    expect(first.secrets.refreshToken).not.toBe(connection.secrets.refreshToken);
    // The end of the sign-in did not move: the date stays, so no second reminder goes out.
    expect(first.signInEndsAt).toBeUndefined();
    const second = renewalOf(await connector.refresh(connection.account, first.secrets, base()));
    expect(second.secrets.accessToken).not.toBe(first.secrets.accessToken);
    // The replaced refresh token: TikTok refuses it, and the person signs in again.
    await expect(connector.refresh(connection.account, first.secrets, base())).rejects.toBeInstanceOf(SignInEnded);
  });

  it('refuses a renewal that returns credentials for another TikTok account', async () => {
    const connection = await connect();
    stand.creator.openId = 'different-test-account';

    const error = await connector.refresh(connection.account, connection.secrets, base()).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(SignInEnded);
    expect(error).toMatchObject({ problem: 'needs_reconnecting' });
    expect(stand.refreshes).toBe(1);
  });

  it('does not renew a stored sign-in for a different TikTok account', async () => {
    const connection = await connect();
    const error = await connector.refresh(connection.account, { ...connection.secrets, openId: 'different-test-account' }, base())
      .catch((error: unknown) => error);

    expect(error).toBeInstanceOf(SignInEnded);
    expect(error).toMatchObject({ problem: 'needs_reconnecting' });
    expect(stand.refreshes).toBe(0);
  });

  it('ends the sign-in once the refresh token has run out, without asking TikTok', async () => {
    const connection = await connect();
    clock = now.getTime() + 31_536_000_000 + 1;
    const calls = stand.calls.length;
    await expect(connector.refresh(connection.account, connection.secrets, base())).rejects.toBeInstanceOf(SignInEnded);
    expect(stand.calls.length).toBe(calls);
  });

  it("a renewal TikTok refuses for Builtiz's own app (a wrong secret) ends nobody's sign-in", async () => {
    const connection = await connect();
    const wrong = tiktokConnector({ clientKey: stand.clientKey, clientSecret: 'not-the-secret', authUrl: stand.url, apiUrl: stand.url, audited: false });
    const refused = await wrong.refresh(connection.account, connection.secrets, base()).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(SignInEnded);
    // The person's refresh token still works with the right secret.
    expect(await connector.refresh(connection.account, connection.secrets, base())).toBeTruthy();
  });

  it('a video goes by address, once, as the person chose: then TikTok fetches it and says it is up', async () => {
    const connection = await connect();
    const outcome = await send(connection, [video()], { ...chosen, allow_comments: true, made_with_ai: true });
    expect(outcome).toMatchObject({ kind: 'processing' });
    expect(stand.creates).toHaveLength(1);
    const create = stand.creates[0]!;
    expect(create.kind).toBe('video');
    expect(create.body).toEqual({
      post_info: { title: 'A first TikTok from Builtiz', privacy_level: 'SELF_ONLY', disable_comment: false, disable_duet: true, disable_stitch: true, is_aigc: true, brand_content_toggle: false, brand_organic_toggle: false },
      source_info: { source: 'PULL_FROM_URL', video_url: `${filesUrl}/video.mp4` },
    });
    // The creator's details were read again first, at posting.
    expect(stand.calls.filter((call) => call.endsWith('creator_info/query/'))).toHaveLength(2);
    const { ctx } = ctxOf(connection);
    const key = (outcome as { postKey: string }).postKey;
    expect(await connector.checkProcessing!(ctx, { postKey: key, text: '', sentAfter: now })).toBe('pending');
    await stand.fetches();
    expect(create.fetched).toEqual([200]);
    expect(await connector.checkProcessing!(ctx, { postKey: key, text: '', sentAfter: now })).toEqual({ externalId: key, url: 'https://www.tiktok.com/@builtiz.test' });
  });

  it('photos go by address with their title, the words as the description, and the AI label at the top', async () => {
    const connection = await connect();
    const outcome = await send(connection, [photo(1), photo(2)], { ...chosen, photo_title: 'Two photos' }, 'The words');
    expect(outcome).toMatchObject({ kind: 'processing' });
    expect(stand.creates[0]!.body).toMatchObject({
      post_info: { title: 'Two photos', description: 'The words', privacy_level: 'SELF_ONLY', disable_comment: true, auto_add_music: false },
      source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: [`${filesUrl}/photo1.jpg`, `${filesUrl}/photo2.jpg`] },
      post_mode: 'DIRECT_POST',
      media_type: 'PHOTO',
      is_aigc: false,
    });
  });

  it('a photo TikTok fetches and would not take (over 1080p, or not JPEG or WebP) fails the post as TikTok says', async () => {
    const connection = await connect();
    const { ctx } = ctxOf(connection);
    const tall = { ...photo(1), url: `${filesUrl}/tall.jpg` };
    const png = { ...photo(2), url: `${filesUrl}/photo.png` };
    for (const [file, failed] of [[tall, 'picture_size_check_failed'], [png, 'file_format_check_failed']] as const) {
      const outcome = await send(connection, [file], { ...chosen, photo_title: 'One' });
      await stand.fetches();
      expect(stand.creates.at(-1)!.failReason).toBe(failed);
      expect(await connector.checkProcessing!(ctx, { postKey: (outcome as { postKey: string }).postKey, text: '', sentAfter: now })).toMatchObject({ failed: 'video_refused' });
    }
  });

  it('reads a photo the way TikTok checks it: JPEG and WebP sizes from their bytes', () => {
    expect(tiktokTakesPhoto(jpegOf(1080, 720))).toEqual({ ok: true, width: 720, height: 1080 });
    expect(tiktokTakesPhoto(jpegOf(1081, 10))).toEqual({ ok: false, reason: 'picture_size_check_failed' });
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(1079, 24, 3);
    webp.writeUIntLE(607, 27, 3);
    expect(tiktokTakesPhoto(webp)).toEqual({ ok: true, width: 1080, height: 608 });
    expect(tiktokTakesPhoto(Buffer.from('89504e470d0a1a0a', 'hex'))).toEqual({ ok: false, reason: 'file_format_check_failed' });
  });

  it('a file TikTok could not fetch fails the post as nothing posted', async () => {
    const connection = await connect();
    const outcome = await send(connection, [video('missing.mp4')]);
    await stand.fetches();
    const { ctx } = ctxOf(connection);
    expect(await connector.checkProcessing!(ctx, { postKey: (outcome as { postKey: string }).postKey, text: '', sentAfter: now })).toMatchObject({ failed: 'fetch_failed' });
  });

  it("TikTok not saying the account's longest video is not a limit of 0: the most any account may post holds", async () => {
    const connection = await connect();
    stand.creator.maxVideoSeconds = 0;
    expect(await send(connection, [video('video.mp4', 601_000)])).toMatchObject({ kind: 'held', problem: 'video_too_long' });
    expect(await send(connection, [video('video.mp4', 300_000)])).toMatchObject({ kind: 'processing' });
    stand.creator.maxVideoSeconds = 600;
  });

  it('sends nothing when what the person chose is no longer allowed, or the account went public', async () => {
    const connection = await connect();
    stand.creator.duetOff = true;
    expect(await send(connection, [video()], { ...chosen, allow_duet: true })).toMatchObject({ kind: 'held', problem: 'network_choice_changed' });
    stand.creator.duetOff = false;
    expect(await send(connection, [video('video.mp4', 601_000)])).toMatchObject({ kind: 'held', problem: 'video_too_long' });
    expect(await send(connection, [video()], { visibility: 'SELF_ONLY' })).toMatchObject({ kind: 'held', problem: 'network_choice_changed' });
    stand.creator.private = false;
    expect(await send(connection, [video()])).toMatchObject({ kind: 'held', problem: 'account_not_private' });
    stand.creator.private = true;
    stand.creator.capped = true;
    expect(await send(connection, [video()])).toMatchObject({ kind: 'held', problem: 'cannot_post_now' });
    expect(stand.creates).toHaveLength(0);
  });

  it('before the audit, a stored visibility other than Only you sends nothing and holds the post, on a private account too (review, 15 Dec)', async () => {
    const connection = await connect();
    // A private account offers Followers and Friends in creator_info; before the audit Builtiz offers only Only you.
    for (const visibility of ['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'PUBLIC_TO_EVERYONE']) {
      expect(await send(connection, [photo(1)], { ...chosen, visibility })).toMatchObject({ kind: 'held', problem: 'network_choice_changed' });
    }
    expect(stand.creates).toHaveLength(0);
    // The same post as Only you goes, once.
    expect(await send(connection, [photo(1)], { ...chosen, visibility: 'SELF_ONLY' })).not.toMatchObject({ kind: 'held' });
    expect(stand.creates).toHaveLength(1);
    expect(stand.creates[0]!.body).toMatchObject({ post_info: { privacy_level: 'SELF_ONLY' } });
  });

  it('sends nothing for words alone, a video with photos, or a file with no address', async () => {
    const connection = await connect();
    expect(await send(connection, [])).toMatchObject({ kind: 'rejected', problem: 'images_not_taken' });
    expect(await send(connection, [video(), photo(1)])).toMatchObject({ kind: 'rejected', problem: 'images_not_taken' });
    const { url: _url, ...noAddress } = video();
    expect(await send(connection, [noAddress])).toMatchObject({ kind: 'not_sent' });
    expect(stand.creates).toHaveLength(0);
  });

  it('sends no photo TikTok would refuse: only JPEG or WebP, at most 1080 pixels on a side (review, 14 Dec)', async () => {
    const connection = await connect();
    expect(await send(connection, [{ ...photo(1), contentType: 'image/png' }])).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(await send(connection, [photo(1), { ...photo(2), width: 1081 }])).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(await send(connection, [{ ...photo(1), height: 4032, width: 3024 }])).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(stand.creates).toHaveLength(0);
    expect(await send(connection, [{ ...photo(1), contentType: 'image/webp', width: 1080, height: 720 }], { ...chosen, photo_title: 'One' })).toMatchObject({ kind: 'processing' });
  });

  it('a lost answer is unknown, and TikTok\'s name for the post is never learned: the check cannot read it', async () => {
    const connection = await connect();
    stand.next('lost_reply');
    expect(await send(connection, [video()])).toMatchObject({ kind: 'unknown' });
    expect(stand.creates).toHaveLength(1);
    const { ctx } = ctxOf(connection);
    expect(await connector.checkProcessing!(ctx, { postKey: connector.newPostKey(), text: '', sentAfter: now })).toBe('cannot_check');
    expect(await connector.findPost(ctx, { postKey: connector.newPostKey(), text: '', sentAfter: now })).toBe('cannot_check');
  });

  it('a server error after TikTok took the post is unknown, never "not sent"', async () => {
    const connection = await connect();
    stand.next('error_taken');
    expect(await send(connection, [video()])).toMatchObject({ kind: 'unknown' });
  });

  it('a refused token at a status read asks the engine to renew and read again', async () => {
    const connection = await connect();
    const outcome = await send(connection, [video()]);
    stand.validAccessTokens.clear();
    const { ctx } = ctxOf(connection);
    await expect(connector.checkProcessing!(ctx, { postKey: (outcome as { postKey: string }).postKey, text: '', sentAfter: now })).rejects.toBeInstanceOf(PassExpired);
  });

  it("reads the account's choices for TikTok's tab: the nickname, what Builtiz offers before the audit, what is turned off", async () => {
    const connection = await connect();
    const { ctx } = ctxOf(connection);
    stand.creator.commentsOff = true;
    expect(await connector.accountChoices!(ctx)).toEqual({ nickname: 'Builtiz Test', visibilities: ['SELF_ONLY'], commentsOff: true, duetOff: false, stitchOff: false, maxVideoSeconds: 600, mustBePrivate: false });
    // A public account before the audit: TikTok takes none of its posts, so nothing is offered and the tab says why.
    stand.creator.private = false;
    expect(await connector.accountChoices!(ctx)).toMatchObject({ visibilities: [], mustBePrivate: true });
  });

  it("asks the engine to renew when TikTok refuses the token at the choices' read, and throws when TikTok fails", async () => {
    const connection = await connect();
    const { ctx } = ctxOf(connection);
    stand.validAccessTokens.clear();
    await expect(connector.accountChoices!(ctx)).rejects.toBeInstanceOf(PassExpired);
    const again = await connect();
    stand.creatorRefusal = 'internal_error';
    await expect(connector.accountChoices!(ctxOf(again).ctx)).rejects.toThrow(/creator_info/);
  });

  it('never puts a media address or a token in what it answers', async () => {
    const connection = await connect();
    stand.next({ code: 'invalid_params', status: 400 });
    const outcome = await send(connection, [video()]);
    expect(JSON.stringify(outcome)).not.toContain(filesUrl);
    expect(JSON.stringify(outcome)).not.toContain(connection.secrets.accessToken!);
    // The token goes in a header, never in an address.
    for (const call of net.calls) expect(call.url).not.toContain(connection.secrets.accessToken!);
  });
});
