import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  classifyInstagramAnswer,
  ConnectRefused,
  countText,
  HttpFailure,
  imageProblems,
  instagramConnector,
  barsFor,
  carouselRatio,
  INSTAGRAM_RATIO,
  instagramTags,
  instagramNames,
  instagramScheduleCheck,
  INSTAGRAM_DEFAULTS,
  overLimit,
  RULES,
  scrubInstagram,
  SignInEnded,
  tagsOver,
  type CallContext,
  type Connection,
  type Connector,
  type ContentMedia,
  type ContentVideo,
  type HttpAnswer,
  type HttpRequest,
} from '../src/index.js';
import { startInstagramStandIn, type InstagramStandIn } from '../src/testing/index.js';

const answer = (status: number, json: unknown = {}): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(json)) });
const graph = (status: number, code: number, extra: Record<string, unknown> = {}) => answer(status, { error: { message: 'words', type: 'OAuthException', code, ...extra } });
const now = new Date('2026-12-14T15:30:00Z');
const MAYA = '17841400000000001';

describe('Instagram rules', () => {
  it('takes 2,200 characters, 30 hashtags, 20 @mentions, 10 images, JPEG, and an image or a video in every post', () => {
    expect(RULES.instagram).toMatchObject({ name: 'Instagram', check: 'exact', signIn: 'network-page', renewal: 'builtiz', needsMedia: true, imagesOrVideo: true, linkPreview: 'none' });
    expect(RULES.instagram.images).toMatchObject({ max: 10, maxBytes: 8_000_000, descriptionMax: 1000, byAddress: true });
    expect(overLimit('instagram', 'a'.repeat(2200))).toBe(0);
    expect(overLimit('instagram', 'a'.repeat(2201))).toBe(1);
    expect(countText('instagram', 'café')).toBe(4);
  });

  it('white bars to the nearest shape Instagram takes, on the shorter sides only; none inside 4:5 to 1.91:1', () => {
    expect(barsFor(1000, 1000, INSTAGRAM_RATIO)).toEqual({ across: 0, down: 0 });
    expect(barsFor(1080, 1350, INSTAGRAM_RATIO)).toEqual({ across: 0, down: 0 });
    // A tall phone screenshot: bars left and right, to 4:5.
    expect(barsFor(1000, 2000, INSTAGRAM_RATIO)).toEqual({ across: 600, down: 0 });
    // A wide banner: bars above and below, to 1.91:1, rounded up so it never lands past the edge.
    expect(barsFor(3000, 1000, INSTAGRAM_RATIO)).toEqual({ across: 0, down: 571 });
    expect(3000 / (1000 + 571)).toBeLessThanOrEqual(1.91);
    // No shape rule, or no size known: no bars.
    expect(barsFor(1000, 2000, undefined)).toEqual({ across: 0, down: 0 });
    expect(barsFor(0, 0, INSTAGRAM_RATIO)).toEqual({ across: 0, down: 0 });
  });

  it("pads a carousel's pictures to the first one's shape, as Meta cuts them all to it; one picture keeps its own range", () => {
    // One picture: Instagram's own range.
    expect(carouselRatio([{ width: 900, height: 1600 }], INSTAGRAM_RATIO)).toEqual(INSTAGRAM_RATIO);
    // A square first: every item to 1:1.
    expect(carouselRatio([{ width: 1000, height: 1000 }, { width: 900, height: 1600 }], INSTAGRAM_RATIO)).toEqual({ min: 1, max: 1 });
    // A first picture outside the range: its nearest edge, the shape it is sent at.
    expect(carouselRatio([{ width: 900, height: 1600 }, { width: 1000, height: 1000 }], INSTAGRAM_RATIO)).toEqual({ min: 0.8, max: 0.8 });
    expect(carouselRatio([{ width: 3000, height: 1000 }, { width: 1000, height: 1000 }], INSTAGRAM_RATIO)).toEqual({ min: 1.91, max: 1.91 });
    // The second item, tall, gets bars left and right to the square; a wide one, above and below.
    expect(barsFor(900, 1600, { min: 1, max: 1 })).toEqual({ across: 700, down: 0 });
    expect(barsFor(1600, 900, { min: 1, max: 1 })).toEqual({ across: 0, down: 700 });
    // No shape rule: none.
    expect(carouselRatio([{ width: 1, height: 1 }, { width: 2, height: 1 }], undefined)).toBeUndefined();
  });

  it('counts hashtags and @mentions as Instagram does: the same one twice is twice, an email is no mention', () => {
    expect(instagramTags('#a #b #a, and #c')).toBe(4);
    // Run together, each still counts: Builtiz never counts fewer than Instagram might.
    expect(instagramTags('#ship#build ##launch')).toBe(3);
    expect(instagramTags('no tags, or a # alone, or issue#1')).toBe(0);
    expect(instagramNames('@maya and @sam.ships, mail me at a@b.dev')).toBe(2);
    const thirty = Array.from({ length: 30 }, (_, i) => `#t${i}`).join(' ');
    expect(tagsOver('instagram', thirty)).toBeNull();
    expect(tagsOver('instagram', `${thirty} #one_more`)).toMatchObject({ kind: 'tags', max: 30, count: 31 });
    const mentions = Array.from({ length: 21 }, (_, i) => `@p${i}`).join(' ');
    expect(tagsOver('instagram', mentions)).toMatchObject({ kind: 'names', max: 20, count: 21 });
    // Networks without tag rules have nothing over.
    expect(tagsOver('bluesky', `${thirty} #one_more`)).toBeNull();
  });

  it('a post has images or one video, never both, and a video within 3 seconds and 15 minutes', () => {
    const image = { id: 'i', description: '', contentType: 'image/jpeg', bytes: 1_000, width: 1080, height: 1080 } as const;
    const video = { id: 'v', description: '', contentType: 'video/mp4', bytes: 1_000_000, width: 1080, height: 1920, durationMs: 20_000 } as const;
    expect(imageProblems('instagram', [image], '')).toEqual([]);
    expect(imageProblems('instagram', [video], '')).toEqual([]);
    expect(imageProblems('instagram', [video, video], '').map((problem) => problem.kind)).toContain('images_and_video');
    expect(imageProblems('instagram', [image, video], '').map((problem) => problem.kind)).toContain('images_and_video');
    expect(imageProblems('instagram', [{ ...video, durationMs: 2_000 }], '').map((problem) => problem.kind)).toContain('video_too_short');
    expect(imageProblems('instagram', [{ ...video, durationMs: 16 * 60_000 }], '').map((problem) => problem.kind)).toContain('video_too_long');
    expect(imageProblems('instagram', [{ ...video, bytes: 301_000_000 }], '').map((problem) => problem.kind)).toContain('video_too_large');
  });
});

describe('what each Instagram answer means', () => {
  it('190 and a missing permission are a refused sign-in; an account switched to personal too; 368 cannot post', () => {
    expect(classifyInstagramAnswer(graph(400, 190, { error_subcode: 460 }), 'publish', now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(classifyInstagramAnswer(graph(403, 10), 'container', now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyInstagramAnswer(graph(400, 200), 'container', now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyInstagramAnswer(answer(400, { error: { code: 10, message: '(#10) Access is denied because the instagram account type is not business or creator.' } }), 'publish', now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyInstagramAnswer(graph(400, 368), 'publish', now)).toMatchObject({ kind: 'auth', problem: 'account_cannot_post' });
  });

  it('the day\'s posts used, and every rate limit, wait an hour', () => {
    for (const reply of [graph(400, 9, { error_subcode: 2207042 }), graph(400, 4), graph(400, 17), graph(400, 32), graph(400, 613), graph(400, 80002), answer(429)]) {
      const outcome = classifyInstagramAnswer(reply, 'publish', now);
      expect(outcome).toMatchObject({ kind: 'limited' });
      if (outcome.kind === 'limited') expect(outcome.retryAt.getTime()).toBe(now.getTime() + 3_600_000);
    }
  });

  it('names refused media: too big, its shape or type, a video, the carousel', () => {
    expect(classifyInstagramAnswer(graph(400, 36001, { error_subcode: 2207004 }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'image_too_large' });
    expect(classifyInstagramAnswer(graph(400, 36003, { error_subcode: 2207009 }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(classifyInstagramAnswer(graph(400, 36000, { error_subcode: 2207005 }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(classifyInstagramAnswer(graph(400, 352, { error_subcode: 2207026 }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'video_refused' });
    expect(classifyInstagramAnswer(graph(400, 100, { error_subcode: 2207028 }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'images_not_taken' });
  });

  it('a fetch Meta could not make, a container not ready or expired: not sent; a server error unclear only at the publish', () => {
    expect(classifyInstagramAnswer(graph(400, 9004, { error_subcode: 2207052 }), 'container', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyInstagramAnswer(graph(400, -2, { error_subcode: 2207003 }), 'container', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyInstagramAnswer(graph(400, 9007, { error_subcode: 2207027 }), 'publish', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyInstagramAnswer(graph(400, 100, { error_subcode: 2207020 }), 'publish', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyInstagramAnswer(graph(500, 2), 'container', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyInstagramAnswer(graph(500, 2), 'publish', now)).toMatchObject({ kind: 'unknown' });
    expect(classifyInstagramAnswer(graph(400, 1, { error_subcode: 2207001 }), 'publish', now)).toMatchObject({ kind: 'unknown' });
    expect(classifyInstagramAnswer(answer(408, ''), 'publish', now)).toMatchObject({ kind: 'unknown' });
    expect(classifyInstagramAnswer(graph(400, 100), 'publish', now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });

  it('never keeps a token, the app token, a secret or an address in its words', () => {
    const words = 'token EAAFAKEFAKEnotARealToken1234567890abcd app 1680000000000001|abcdefghijklmnopqrstuvwx secret 0123456789abcdef0123456789abcdef at https://app.builtiz.com/m/x and post-images/abc';
    const scrubbed = scrubInstagram(words);
    for (const part of ['EAAFAKEFAKEnotARealToken', 'abcdefghijklmnopqrstuvwx', '0123456789abcdef0123456789abcdef', 'https://', 'post-images']) expect(scrubbed).not.toContain(part);
    expect(classifyInstagramAnswer(answer(400, { error: { code: 190, message: words } }), 'publish', now).detail).not.toContain('EAAFAKEFAKEnotARealToken');
  });

  it('tells a token from a name in capitals', () => {
    const name = 'IG-'.repeat(60_000);
    const started = performance.now();
    expect(scrubInstagram(name)).toBe(name);
    expect(scrubInstagram(`${name}a`)).toBe('[token]');
    expect(scrubInstagram('IG_API__MEDIA_NOT_READY EAA_IG-ABCDEFGHIJKLMNOPQRS IGshort1 at IG_ABCDEFGHIJKLMNO1.')).toBe('IG_API__MEDIA_NOT_READY EAA_IG-ABCDEFGHIJKLMNOPQRS IGshort1 at [token].');
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('cuts the whole word that holds an address', () => {
    const long = 'a'.repeat(60_000);
    const started = performance.now();
    expect(scrubInstagram(long)).toBe(long);
    expect(scrubInstagram(`see ${long}/m/0123abcd-0123-0123-0123-0123456789ab/${long} or ${long}post-images/1 now`)).toBe('see [address] or [address] now');
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('the Instagram sign-in address', () => {
  it('opens Meta\'s page with Builtiz\'s configuration, and asks for no scope of its own', () => {
    const connector = instagramConnector({ appId: '42', appSecret: 's', configId: '900', ...INSTAGRAM_DEFAULTS });
    const url = new URL(connector.signInAddress!({ state: 'abc', returnTo: 'https://app.builtiz.com/api/social-accounts/instagram/return', codeChallenge: 'x' }));
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '42',
      redirect_uri: 'https://app.builtiz.com/api/social-accounts/instagram/return',
      config_id: '900',
      response_type: 'code',
      override_default_response_type: 'true',
      state: 'abc',
    });
  });
});

describe('the day\'s count before Schedule', () => {
  const at = new Date('2026-12-20T12:00:00Z');
  const posts = (count: number, start: number) => Array.from({ length: count }, (_, i) => ({ publishAt: new Date(start + i * 60_000) }));
  it('fits 50 posts in any 24 hours, and leaves out the 51st until the first is a day old', async () => {
    const before = at.getTime() - 3_600_000;
    expect(await instagramScheduleCheck({ publishAt: at, postsSince: async () => posts(49, before) } as never)).toEqual({ kind: 'fits' });
    const full = await instagramScheduleCheck({ publishAt: at, postsSince: async () => posts(50, before) } as never);
    expect(full).toMatchObject({ kind: 'left_out', problem: 'daily_cap' });
    if (full.kind === 'left_out') expect(full.until?.getTime()).toBe(before + 86_400_000);
    // Fifty a day earlier are out of the window.
    expect(await instagramScheduleCheck({ publishAt: at, postsSince: async () => posts(50, at.getTime() - 86_400_000 - 3_600_000) } as never)).toEqual({ kind: 'fits' });
  });
  it('counts posts in the 24 hours starting at the new post as well', async () => {
    const later = at.getTime() + 60_000;
    expect(await instagramScheduleCheck({ publishAt: at, postsSince: async () => posts(49, later) } as never)).toEqual({ kind: 'fits' });
    const full = await instagramScheduleCheck({ publishAt: at, postsSince: async () => posts(50, later) } as never);
    expect(full).toMatchObject({ kind: 'left_out', problem: 'daily_cap', until: new Date(later + 86_400_000) });
    // A post exactly a day later cannot share a 24-hour window with the new post.
    expect(await instagramScheduleCheck({ publishAt: at, postsSince: async () => [...posts(49, later), { publishAt: new Date(at.getTime() + 86_400_000) }] } as never)).toEqual({ kind: 'fits' });
  });

});

/** An Http for a stand-in on this machine, that records every call and sends streamed bodies whole. */
function recordingHttp() {
  const calls: HttpRequest[] = [];
  return {
    calls,
    http: {
      async request(request: HttpRequest): Promise<HttpAnswer> {
        calls.push(request);
        let body: Buffer | undefined = request.bytes ? Buffer.from(request.bytes) : undefined;
        if (request.stream) {
          const chunks: Buffer[] = [];
          for await (const chunk of request.stream.body) chunks.push(Buffer.from(chunk));
          body = Buffer.concat(chunks);
        }
        try {
          const reply = await fetch(request.url, { method: request.method, headers: request.headers ?? {}, ...(body ? { body: new Uint8Array(body) } : {}), ...(request.signal ? { signal: request.signal } : {}) });
          return { status: reply.status, headers: {}, body: Buffer.from(await reply.arrayBuffer()) };
        } catch (error) {
          throw new HttpFailure(true, error instanceof Error ? error.message : String(error));
        }
      },
    },
  };
}

/** A smallest JPEG (its first bytes are enough for the stand-in, which reads the type from the answer). */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

describe('the Instagram connector, against a stand-in Instagram', () => {
  let stand: InstagramStandIn;
  let files: Server;
  let filesUrl: string;
  let connector: Connector;
  let net: ReturnType<typeof recordingHttp>;
  let clock: number;
  const returnTo = 'https://app.builtiz.test/api/social-accounts/instagram/return';
  const base = () => ({ http: net.http, resolveTxt: async () => [], now: () => new Date(clock) });
  const ctxOf = (connection: Connection): CallContext => ({ ...base(), account: connection.account, secrets: connection.secrets });
  const image = (id: string, description = '', type = 'image/jpeg'): ContentMedia => ({ id, contentType: type, width: 1080, height: 1080, description, url: `${filesUrl}/${id}.${type === 'image/jpeg' ? 'jpg' : 'png'}` });
  const video = (bytes = 2_048): ContentVideo => ({
    id: 'video-1',
    contentType: 'video/mp4',
    bytes,
    width: 1080,
    height: 1920,
    durationMs: 12_000,
    async open() {
      return (async function* () {
        yield new Uint8Array(bytes).fill(7);
      })();
    },
  });
  async function connect(here: { accountsHere?: string[]; reconnecting?: string } = {}): Promise<Connection> {
    const page = await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    // The browser drops Meta's `#_`; a code that kept it still works.
    return connector.finishConnect!({ code: `${back.searchParams.get('code')!}#_`, returnTo, codeVerifier: 'v', ...here }, base());
  }
  async function send(connection: Connection, text: string, media: ContentMedia[] = [image('one')], clip?: ContentVideo) {
    const ctx = ctxOf(connection);
    const content = clip ? { text, video: clip } : { text, media };
    const ready = await connector.prepare(ctx, content, undefined, connector.newPostKey());
    if ('kind' in ready) return { outcome: ready, key: undefined };
    const key = ready.postKey!;
    const waited = await connector.waitUntilReady!(ctx, ready.prepared, key, AbortSignal.timeout(10_000));
    if (waited) return { outcome: waited, key };
    return { outcome: await connector.publish(ctx, ready.prepared, key), key, prepared: ready.prepared };
  }
  const prepare = async (connection: Connection, text: string, media: ContentMedia[] = [image('one')]) => {
    const ready = await connector.prepare(ctxOf(connection), { text, media }, undefined, connector.newPostKey());
    if ('kind' in ready) throw new Error(`not prepared: ${ready.kind}`);
    return ready;
  };

  beforeAll(async () => {
    stand = await startInstagramStandIn();
    stand.addAccount(MAYA, 'maya.builds', 'Maya Chen');
    stand.addAccount('17841400000000002', 'sam.ships', 'Sam Lee');
    stand.addAccount('17841400000000003', 'kim.personal', 'Kim', { personal: true });
    files = createServer((req, res) => {
      const png = req.url?.endsWith('.png');
      res.writeHead(req.url?.includes('missing') ? 404 : 200, { 'content-type': png ? 'image/png' : 'image/jpeg' });
      res.end(JPEG);
    });
    await new Promise<void>((resolve) => files.listen(0, '127.0.0.1', resolve));
    filesUrl = `http://127.0.0.1:${(files.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    net = recordingHttp();
    clock = Date.now();
    stand.share(MAYA);
    stand.containerReadyMs = 0;
    stand.skipFetch = false;
    stand.debugTokenDown = false;
    stand.statusDown = false;
    stand.secondPublish = 'refuse';
    connector = instagramConnector({ appId: stand.appId, appSecret: stand.appSecret, configId: stand.configId, authUrl: stand.url, apiUrl: stand.url, uploadUrl: stand.url, pollMs: 50 });
  });
  afterAll(async () => {
    await stand.close();
    await new Promise<void>((resolve) => files.close(() => resolve()));
  });

  it('connects: the shared account\'s id, @name, name and picture; a token that does not end, with its portfolio', async () => {
    const connection = await connect();
    expect(connection.account).toEqual({ networkAccountId: MAYA, handle: 'maya.builds', name: 'Maya Chen', serverUrl: '', avatarUrl: `https://scontent.cdninstagram.example/${MAYA}.jpg` });
    expect(connection.signInEndsAt).toBeNull();
    expect(connection.secrets).toMatchObject({ userId: MAYA, clientBusinessId: '2370000000000001' });
    expect(connection.secrets.expiresAt).toBeUndefined();
    expect(connection.secrets.accessToken).toMatch(/^EAA/);
    expect(connector.needsRefresh(connection.secrets, new Date(clock + 365 * 86_400_000))).toBe(false);
    expect(await connector.refresh(connection.account, connection.secrets, base())).toBe(connection.secrets);
    await expect(connector.refresh(connection.account, { ...connection.secrets, expiresAt: String(clock - 1) }, base())).rejects.toBeInstanceOf(SignInEnded);
  });

  it('with several accounts shared: the one being reconnected, else the only one not connected yet; two new ones are refused', async () => {
    const SAM = '17841400000000002';
    const LEE = '17841400000000004';
    stand.addAccount(LEE, 'lee.makes', 'Lee Park');
    // Meta may keep an account connected before in the portfolio's grant: the new one is the one not here yet.
    stand.share(MAYA, SAM);
    expect((await connect({ accountsHere: [MAYA] })).account.networkAccountId).toBe(SAM);
    // A reconnect keeps the account it was started for, whatever else is shared.
    expect((await connect({ accountsHere: [MAYA, SAM], reconnecting: MAYA })).account.networkAccountId).toBe(MAYA);
    // Everything shared is connected already, and no reconnect names one: nothing new was picked.
    await expect(connect({ accountsHere: [MAYA, SAM] })).rejects.toMatchObject({ problem: 'already_connected' });
    // Two not here yet: still the person's pick, one at a time.
    stand.share(MAYA, SAM, LEE);
    await expect(connect({ accountsHere: [MAYA] })).rejects.toMatchObject({ problem: 'several_accounts' });
    // A reconnect for an account Meta did not share is not taken for another.
    stand.share(SAM, LEE);
    await expect(connect({ accountsHere: [MAYA, SAM], reconnecting: MAYA })).rejects.toMatchObject({ problem: 'several_accounts' });
    stand.share(MAYA);
  });

  it('refuses a connect without publishing, with no account shared, or with two; and a code used twice', async () => {
    stand.denyPublishingOnce();
    await expect(connect()).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    stand.share();
    await expect(connect()).rejects.toMatchObject({ problem: 'no_professional_account' });
    // A personal account cannot be shared on Meta's page: the stand-in drops it, as Meta does.
    stand.share('17841400000000003');
    await expect(connect()).rejects.toMatchObject({ problem: 'no_professional_account' });
    stand.share(MAYA, '17841400000000002');
    await expect(connect()).rejects.toMatchObject({ problem: 'several_accounts' });
    stand.share(MAYA);
    const page = await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    await connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    const again = connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    await expect(again).rejects.toBeInstanceOf(ConnectRefused);
    await expect(again).rejects.toMatchObject({ problem: 'took_too_long' });
  });

  it('a wrong app secret or configuration is Builtiz\'s own setup, never the person being slow', async () => {
    const wrong = instagramConnector({ appId: stand.appId, appSecret: 'not-the-secret', configId: stand.configId, authUrl: stand.url, apiUrl: stand.url, uploadUrl: stand.url });
    const page = await fetch(wrong.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    await expect(wrong.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base())).rejects.toMatchObject({ problem: 'network_unreachable' });
    const noConfig = instagramConnector({ appId: stand.appId, appSecret: stand.appSecret, configId: 'nope', authUrl: stand.url, apiUrl: stand.url, uploadUrl: stand.url });
    const refused = await fetch(noConfig.signInAddress!({ state: 's', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    expect(refused.status).toBe(400);
  });

  it('the stand-in\'s sign-in page, pressed by hand, has a title, a language, Allow and Cancel', async () => {
    stand.autoAllow = false;
    try {
      const page = await (await fetch(connector.signInAddress!({ state: 's', returnTo, codeChallenge: 'c' }))).text();
      expect(page).toContain('<html lang="en">');
      expect(page).toMatch(/<title>[^<]+<\/title>/);
      expect(page).toContain('@maya.builds');
      expect(page).not.toContain('@kim.personal');
      expect(page).toMatch(/Allow[\s\S]*Cancel/);
    } finally {
      stand.autoAllow = true;
    }
  });

  it('posts one image in two steps, after Meta fetched it: the container\'s id with marks as the key, and the post\'s address', async () => {
    const connection = await connect();
    const fetched = stand.fetches.length;
    const { outcome, key } = await send(connection, 'shipping day 😀', [image('one', 'a cake')]);
    expect(outcome).toMatchObject({ kind: 'posted', url: expect.stringMatching(/^https:\/\/www\.instagram\.com\/p\//) });
    expect(key).toMatch(/^\d+:[0-9a-f]{12}:1x[0-9a-f]{12}$/);
    expect(stand.fetches.length).toBe(fetched + 1);
    expect(stand.posts.at(-1)).toMatchObject({ userId: MAYA, caption: 'shipping day 😀', mediaType: 'IMAGE', images: ['a cake'] });
  });

  it('posts a carousel: each image its own container, in order with its description, then the carousel', async () => {
    const connection = await connect();
    const creates = stand.containerCreates;
    const { outcome, key } = await send(connection, 'three of them', [image('a', 'first'), image('b', ''), image('c', 'third')]);
    expect(outcome).toMatchObject({ kind: 'posted' });
    expect(key).toMatch(/:3x[0-9a-f]{12}$/);
    expect(stand.containerCreates - creates).toBe(4);
    expect(stand.posts.at(-1)).toMatchObject({ mediaType: 'CAROUSEL_ALBUM', images: ['first', '', 'third'] });
  });

  it('posts a Reel: a container for an upload, the video\'s bytes in Builtiz\'s own call, then the publish once processed', async () => {
    const connection = await connect();
    stand.containerReadyMs = 200;
    const uploads = stand.uploads;
    const { outcome, key } = await send(connection, 'a short one', [], video(4_096));
    expect(outcome).toMatchObject({ kind: 'posted', url: expect.stringContaining('/reel/') });
    expect(key).toMatch(/:v[0-9a-f]{12}$/);
    expect(stand.uploads).toBe(uploads + 1);
    expect(stand.containers.get(key!.split(':')[0]!)!.uploaded).toBe(4_096);
    expect(stand.posts.at(-1)).toMatchObject({ mediaType: 'VIDEO', images: [] });
  });

  it('refuses before calling Meta: over the length, too many hashtags, no media, a PNG, a video too big', async () => {
    const connection = await connect();
    const calls = net.calls.length;
    expect((await send(connection, 'a'.repeat(2201))).outcome).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect((await send(connection, Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' '))).outcome).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect((await send(connection, 'no media', [])).outcome).toMatchObject({ kind: 'rejected', problem: 'images_not_taken' });
    expect((await send(connection, 'eleven', Array.from({ length: 11 }, (_, i) => image(`i${i}`)))).outcome).toMatchObject({ kind: 'rejected', problem: 'images_not_taken' });
    expect((await send(connection, 'a png', [image('p', '', 'image/png')])).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect((await send(connection, 'too big', [], video(300_000_001))).outcome).toMatchObject({ kind: 'rejected', problem: 'video_refused' });
    expect(net.calls.length).toBe(calls);
  });

  it('an image Meta could not fetch is not sent, never failed; a container Meta failed is refused; nothing is published', async () => {
    const connection = await connect();
    const before = stand.creates;
    expect((await send(connection, 'a missing file', [image('missing')])).outcome).toMatchObject({ kind: 'not_sent' });
    stand.nextContainer('error');
    expect((await send(connection, 'this one breaks')).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    stand.nextContainer('aspect');
    expect((await send(connection, 'a wrong shape')).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(stand.creates).toBe(before);
  });

  it('a carousel whose second image fails names that image, and makes no carousel', async () => {
    const connection = await connect();
    const creates = stand.containerCreates;
    const { outcome } = await send(connection, 'one bad', [image('a'), image('missing'), image('c')]);
    expect(outcome).toMatchObject({ kind: 'not_sent', detail: expect.stringContaining('image 2') });
    expect(stand.containerCreates - creates).toBe(3);
  });

  it('uses the container of an earlier try again only for the same words and media; a published one is never sent again', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await prepare(connection, 'tried twice');
    const containers = stand.containerCreates;
    expect(await connector.prepare(ctx, { text: 'tried twice', media: [image('one')] }, undefined, first.postKey)).toMatchObject({ postKey: first.postKey });
    expect(stand.containerCreates).toBe(containers);
    // Other words, or another description, get a container of their own.
    const edited = await connector.prepare(ctx, { text: 'tried twice, edited', media: [image('one')] }, undefined, first.postKey);
    if ('kind' in edited) throw new Error('not prepared');
    expect(edited.postKey).not.toBe(first.postKey);
    const described = await connector.prepare(ctx, { text: 'tried twice', media: [image('one', 'now described')] }, undefined, first.postKey);
    if ('kind' in described) throw new Error('not prepared');
    expect(described.postKey).not.toBe(first.postKey);
    expect(stand.containerCreates).toBe(containers + 2);
    // An expired container gets a new one; a published one is the engine's check to settle.
    stand.containers.get(first.postKey!.split(':')[0]!)!.status = 'EXPIRED';
    const fresh = await connector.prepare(ctx, { text: 'tried twice', media: [image('one')] }, undefined, first.postKey);
    if ('kind' in fresh) throw new Error('not prepared');
    expect(fresh.postKey).not.toBe(first.postKey);
    stand.containers.get(fresh.postKey!.split(':')[0]!)!.status = 'PUBLISHED';
    expect(await connector.prepare(ctx, { text: 'tried twice', media: [image('one')] }, undefined, fresh.postKey)).toMatchObject({ kind: 'unknown' });
  });

  it('a lost reply is settled by the container: published, the post is found in the list; not published, absent after 2 minutes', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    stand.next('lost_reply');
    const { outcome, key } = await send(connection, 'the reply was lost');
    expect(outcome).toMatchObject({ kind: 'unknown' });
    expect(await connector.findPost(ctx, { postKey: key!, text: 'the reply was lost', sentAfter })).toEqual({ externalId: stand.posts.at(-1)!.id, url: stand.posts.at(-1)!.permalink });
    stand.next('error_unsent');
    const unsent = await send(connection, 'nothing went out');
    expect(unsent.outcome).toMatchObject({ kind: 'unknown' });
    // Just tried: Meta may still be publishing it, so it is read again later.
    await expect(connector.findPost(ctx, { postKey: unsent.key!, text: 'x', sentAfter })).rejects.toThrow(/read again/);
    clock += 3 * 60_000;
    expect(await connector.findPost({ ...ctx, now: () => new Date(clock) }, { postKey: unsent.key!, text: 'x', sentAfter })).toBe('absent');
    // Builtiz's own key: no container was made under it.
    expect(await connector.findPost(ctx, { postKey: connector.newPostKey(), text: 'x', sentAfter })).toBe('absent');
    // A key that looks like a container's but does not read as one is never "nothing was made".
    await expect(connector.findPost(ctx, { postKey: '18000000000000001:', text: 'x', sentAfter })).rejects.toThrow();
  });

  it('finds a carousel by its words, else its number of images; two that could be it are read again, and 10 minutes on the profile stands in', async () => {
    // Sam's account, which the other tests leave empty.
    const SAM = '17841400000000002';
    stand.share(SAM);
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    stand.next('lost_reply');
    const { key } = await send(connection, 'three again', [image('a'), image('b'), image('c')]);
    // Posted by hand around the same time: a carousel of two, and an image. Neither is this post.
    stand.postedByHand(SAM, 'CAROUSEL_ALBUM', 2);
    stand.postedByHand(SAM, 'IMAGE');
    const ours = stand.posts.find((post) => post.containerId === key!.split(':')[0])!;
    expect(await connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).toMatchObject({ externalId: ours.id });
    // Instagram dropped the caption: found by its kind and number of images while it is the only such one.
    ours.caption = '';
    expect(await connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).toMatchObject({ externalId: ours.id });
    // A second carousel of three by hand: two could be it.
    stand.postedByHand(SAM, 'CAROUSEL_ALBUM', 3);
    await expect(connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).rejects.toThrow(/more than one/);
    clock += 11 * 60_000;
    expect(await connector.findPost({ ...ctx, now: () => new Date(clock) }, { postKey: key!, text: 'x', sentAfter })).toEqual({ externalId: key!.split(':')[0], url: 'https://www.instagram.com/sam.ships' });
  });

  it('a carousel is made on the images\' clock, even when the extras\' 30 seconds were spent while Meta fetched its items', async () => {
    const connection = await connect();
    const spent = new AbortController();
    spent.abort();
    const ready = await connector.prepare(ctxOf(connection), { text: 'slow items', media: [image('a'), image('b')] }, spent.signal, connector.newPostKey(), AbortSignal.timeout(10_000));
    expect(ready).toMatchObject({ prepared: { images: 2 } });
  });

  it('never takes a post with other words for this one; a container still publishing is read again, then absent', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    stand.next('lost_reply');
    const { key } = await send(connection, 'ours, not listed yet');
    // Published, but not in the list yet; the person posted another image by hand since the post's time.
    const ours = stand.posts.findIndex((post) => post.containerId === key!.split(':')[0]);
    const [listedLater] = stand.posts.splice(ours, 1);
    stand.postedByHand(MAYA, 'IMAGE', 1, 'a photo from the beach');
    await expect(connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).rejects.toThrow(/not in the list yet/);
    stand.posts.push(listedLater!);
    expect(await connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).toMatchObject({ externalId: listedLater!.id });
    // A container Meta is still publishing: read again for 2 minutes after the try, then absent.
    const waiting = await prepare(connection, 'still publishing');
    stand.containers.get(waiting.postKey!.split(':')[0]!)!.status = 'IN_PROGRESS';
    await expect(connector.findPost(ctx, { postKey: waiting.postKey!, text: 'x', sentAfter, triedAt: new Date(clock) })).rejects.toThrow(/read again/);
    clock += 3 * 60_000;
    expect(await connector.findPost({ ...ctx, now: () => new Date(clock) }, { postKey: waiting.postKey!, text: 'x', sentAfter })).toBe('absent');
  });

  it('a container Meta no longer has: its post found by its words, else the person is asked, never "absent"', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    // Published, then Meta dropped the container: the post is found among the account's newest by its words.
    stand.next('lost_reply');
    const { key } = await send(connection, 'published, then the container went');
    const containerId = key!.split(':')[0]!;
    const ours = stand.posts.find((post) => post.containerId === containerId)!;
    stand.containers.delete(containerId);
    expect(await connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).toMatchObject({ externalId: ours.id });
    // No post with its words (never published, or deleted by the person): Builtiz cannot tell, so the person is asked.
    // "absent" would send it again; reading again forever would leave it Checking with nobody told.
    expect(await connector.findPost(ctx, { postKey: `99999999999:${'a'.repeat(12)}:1x${'b'.repeat(12)}`, text: 'x', sentAfter })).toBe('cannot_check');
    // A post with no caption is never enough on its own once the container is gone.
    ours.caption = '';
    expect(await connector.findPost(ctx, { postKey: key!, text: 'x', sentAfter })).toBe('cannot_check');
  });

  it('a second publish of one container is unclear, never failed, whichever way Meta answers it', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await send(connection, 'published once');
    expect(first.outcome).toMatchObject({ kind: 'posted' });
    expect(await connector.publish(ctx, first.prepared!, first.key!)).toMatchObject({ kind: 'unknown' });
    expect(stand.posts.filter((post) => post.caption === 'published once')).toHaveLength(1);
  });

  it('a limit at the publish is a limit only when the container reads as not published; stored or unreadable, unclear', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    stand.next('stored_limited');
    const stored = await send(connection, 'stored, then a limit');
    expect(stored.outcome).toMatchObject({ kind: 'unknown' });
    expect(stand.posts.some((post) => post.containerId === stored.key?.split(':')[0])).toBe(true);
    const waiting = await prepare(connection, 'a limit, nothing stored');
    stand.next('limited');
    expect(await connector.publish(ctx, waiting.prepared, waiting.postKey!)).toMatchObject({ kind: 'limited' });
    const unread = await prepare(connection, 'a limit, then unreadable');
    stand.next('limited');
    stand.statusDown = true;
    expect(await connector.publish(ctx, unread.prepared, unread.postKey!)).toMatchObject({ kind: 'unknown' });
    stand.statusDown = false;
    const refused = await prepare(connection, 'refused, then unreadable');
    stand.next('refused');
    stand.statusDown = true;
    expect(await connector.publish(ctx, refused.prepared, refused.postKey!)).toMatchObject({ kind: 'unknown' });
    stand.statusDown = false;
    // Refused, and Meta no longer has the container: that says nothing about the post, so unclear, as the check says.
    const lapsed = await prepare(connection, 'refused, then gone');
    stand.next('refused');
    stand.containers.delete(lapsed.postKey!.split(':')[0]!);
    expect(await connector.publish(ctx, lapsed.prepared, lapsed.postKey!)).toMatchObject({ kind: 'unknown' });
  });

  it('an account switched to personal, or a sign-in removed, is a refused sign-in at the publish', async () => {
    const connection = await connect();
    stand.next('personal');
    expect((await send(connection, 'switched')).outcome).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    stand.next('revoked');
    expect((await send(connection, 'removed')).outcome).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(stand.posts.filter((post) => post.caption === 'switched' || post.caption === 'removed')).toHaveLength(0);
  });

  it('a sign-in refused at the container step is answered by the publish, without calling Meta', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    stand.nextContainer('revoked');
    const ready = await prepare(connection, 'refused early');
    expect(await connector.waitUntilReady!(ctx, ready.prepared, 'key', AbortSignal.timeout(1_000))).toBeUndefined();
    const creates = stand.creates;
    expect(await connector.publish(ctx, ready.prepared, 'key')).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(stand.creates).toBe(creates);
    // Reconnected in between: tried again, and builds its container then.
    expect(await connector.publish({ ...ctx, secrets: { ...ctx.secrets, accessToken: 'EAArenewed' } }, ready.prepared, 'key')).toMatchObject({ kind: 'not_sent' });
  });

  it('never puts a token or the app secret in an outcome, and never a token in an address it posts to', async () => {
    const connection = await connect();
    stand.next('revoked');
    const { outcome } = await send(connection, 'refused');
    const words = JSON.stringify(outcome);
    expect(words).not.toContain(connection.secrets.accessToken);
    expect(words).not.toContain(stand.appSecret);
    expect(words).not.toContain('http');
    for (const call of net.calls.filter((c) => c.method === 'POST')) expect(new URL(call.url).searchParams.has('access_token')).toBe(false);
  });
});
