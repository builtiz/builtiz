import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startYoutubeStandIn, type YoutubeStandIn } from '@builtiz/connectors/testing';
import { accounts, media, postMedia, posts, publishAttempts, type DbHandle, type SocialAccountRow } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { cancel } from '../src/posts.js';
import { checkPost, MAX_RESUMES, publishPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { freshDb, seedPost, TEST_TOKEN_KEYS, testDatabaseUrl } from './helpers.js';

/**
 * YouTube, against a stand-in YouTube (`packages/connectors/src/testing/youtube-stand-in.ts`), through the real
 * publisher and real Postgres. A video goes up in one resumable upload: its address is saved before the first byte,
 * every later try and check asks that same upload, and no second one is opened while the first may still finish.
 */

const returnTo = 'https://app.builtiz.test/api/social-accounts/youtube/return';
const DETAILS = { videoTitle: 'Shipping day', visibility: 'public', madeForKids: false, madeWithAi: false };

/**
 * YouTube in the shared suite. Every post carries one video and YouTube's own choices. What the suite calls a create
 * is the start of an upload: each start counts one of Builtiz's day's uploads, and only a started upload can become a
 * video. A limit, a refusal and a channel that cannot post are answered at that start, before any byte; a lost reply
 * is the answer to the last byte. The suite counts the videos YouTube holds with the post's words as their description.
 */
async function youtubeHarness(): Promise<Harness> {
  const stand = await startYoutubeStandIn();
  const channel = stand.addChannel('Builder ships');
  stand.signInAs(channel.id);
  const connector = realConnectors({ youtube: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, tokenUrl: stand.url, apiUrl: stand.url } }).youtube;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const steps = { limited: 'channel_limit', refused: 'refused', takedown: 'forbidden' } as const;
  return {
    network: 'youtube',
    connector,
    post: { media: 'video', networkDetails: DETAILS },
    async signIn() {
      const verifier = 'youtube-verifier-0123456789-0123456789-0123456789';
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, base);
    },
    next: (...asked) => {
      for (const step of asked) {
        if (step === 'lost_reply') stand.nextBytes('lost_reply');
        else if (step === 'unknown_unsent') throw new Error('YouTube never answers that a video is not there: the case is named in `covered`');
        else stand.nextStart(steps[step]);
      }
    },
    expirePass: () => stand.expireAccess(),
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.starts,
    refreshes: () => stand.refreshes,
    records: ({ text }) => stand.videos.filter((video) => video.channelId === channel.id && video.description === text).length,
    close: () => stand.close(),
  };
}

describeConnector('YouTube', youtubeHarness, {
  covered: {
    // An unclear answer with no video made: the upload itself is asked, and it says how many bytes it holds. YouTube
    // never answers "not there", so the post is never failed for it: the rest is sent into the same upload, or, once
    // the upload has ended and no video carries the words, the person is asked.
    unclearNothingStored: { file: 'youtube.test.ts', test: 'sends only the rest into the same upload when the bytes were cut partway' },
  },
});

describe('YouTube posting, exactly once', () => {
  let handle: DbHandle;
  let queue: Queue;
  let files: StorageStandIn;
  let storage: Storage;
  let yt: YoutubeStandIn;
  let networks: Networks;
  let deps: PublisherDeps;
  let fallback: FakeNetwork;
  let social: SocialAccountRow;
  let channelId: string;
  let logged: string[];
  let texts = 0;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    files = await startStorageStandIn();
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  });
  afterAll(async () => {
    await queue.stop();
    await files.stop();
    await handle.pool.end();
  });

  beforeEach(async () => {
    yt = await startYoutubeStandIn();
    const channel = yt.addChannel('Builder ships');
    channelId = channel.id;
    yt.signInAs(channel.id);
    const connector = realConnectors({ youtube: { clientId: yt.clientId, clientSecret: yt.clientSecret, authUrl: yt.url, tokenUrl: yt.url, apiUrl: yt.url } }).youtube;
    networks = {
      keys: readTokenKeys(TEST_TOKEN_KEYS),
      offered: ['youtube'],
      connectors: { ...realConnectors(), youtube: connector },
      base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
      storage,
    };
    fallback = new FakeNetwork();
    deps = { db: handle.db, network: networkRouter(handle.db, networks, fallback), queue };
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const verifier = 'youtube-verifier-0123456789-0123456789-0123456789';
    const page = await fetch(connector.signInAddress!({ state: 'youtube-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const connection = await connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, networks.base);
    const saved = await saveConnection(handle.db, queue, networks, account!.id, 'youtube', connection);
    if (saved.kind !== 'connected') throw new Error(`connect answered ${saved.kind}`);
    social = saved.row;
    logged = [];
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await yt.close();
  });

  /** A post due now with one stored video, as the convert job leaves it. */
  async function videoPost(size = 300_000, details = DETAILS) {
    const bytes = randomBytes(size);
    const storageKey = `videos/${randomUUID()}.mp4`;
    const etag = await storage.put(storageKey, bytes, 'video/mp4');
    const [file] = await handle.db
      .insert(media)
      .values({ accountId: social.accountId, kind: 'video', contentType: 'video/mp4', bytes: bytes.length, width: 1920, height: 1080, durationMs: 90_000, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const post = await seedPost(handle, { text: `A new release, notes inside ${(texts += 1)}`, publishAt: new Date(Date.now() - 1_000), accountId: social.accountId, socialAccountId: social.id, network: 'youtube', networkDetails: details });
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file!.id, position: 0 });
    return { id: post.id, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
  /** Nothing Builtiz wrote or logged holds the address of an upload: whoever has it can send bytes into it. */

function failMatchingUpdate(database: typeof handle.db, tableToFail: object, shouldFail: (values: Record<string, unknown>) => boolean, detail: string): typeof handle.db {
  const failAtExecution = (query: object): object =>
    new Proxy(query, {
      get(target, step) {
        if (step === 'then') return (fulfilled: (value: unknown) => unknown, rejected: (reason: unknown) => unknown) => Promise.reject(new Error(detail)).then(fulfilled, rejected);
        if (step === 'catch') return (rejected: (reason: unknown) => unknown) => Promise.reject(new Error(detail)).catch(rejected);
        const value = Reflect.get(target, step, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const next = value.apply(target, args);
          return typeof next === 'object' && next !== null ? failAtExecution(next) : next;
        };
      },
    });
  return new Proxy(database, {
    get(target, prop) {
      if (prop !== 'update') {
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (table: object) => {
        const update = target.update(table as never);
        if (table !== tableToFail) return update;
        return new Proxy(update, {
          get(builder, step) {
            const value = Reflect.get(builder, step, builder);
            if (step !== 'set') return typeof value === 'function' ? value.bind(builder) : value;
            return (values: Record<string, unknown>) => {
              const query = (value as (next: Record<string, unknown>) => object).call(builder, values);
              return shouldFail(values) ? failAtExecution(query) : query;
            };
          },
        });
      };
    },
  }) as typeof handle.db;
}

  async function noSessionShown(id: string) {
    const post = await row(id);
    const tries = await handle.db.select({ error: publishAttempts.error }).from(publishAttempts).where(eq(publishAttempts.postId, id));
    for (const session of yt.sessions()) {
      for (const one of tries) expect(one.error ?? '').not.toContain(new URL(session).search);
      const path = new URL(session).pathname + new URL(session).search;
      expect(post.lastError ?? '').not.toContain(path);
      expect(post.uploadSessionUrl ?? '').not.toContain(path);
      expect(JSON.stringify(post.networkDetails)).not.toContain(path);
      for (const line of logged) expect(line).not.toContain(path);
    }
  }

  it('posts a video once, with its title, visibility and description', async () => {
    const { id, sha256 } = await videoPost();
    expect(await publishPost(deps, id)).toBe('posted');
    const post = await row(id);
    expect(post).toMatchObject({ status: 'posted', problem: null, uploadSessionUrl: null });
    expect(post.url).toMatch(/^https:\/\/www\.youtube\.com\//);
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]).toMatchObject({ title: 'Shipping day', description: post.text, privacyStatus: 'public', madeForKids: false, sha256 });
    expect(fallback.calls).toBe(0);
    await noSessionShown(id);
  });

  it('keeps a private video private through the complete upload', async () => {
    const { id, sha256 } = await videoPost(300_000, { ...DETAILS, visibility: 'private', madeForKids: true });
    expect(await publishPost(deps, id)).toBe('posted');
    expect(await row(id)).toMatchObject({ status: 'posted', problem: null });
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]).toMatchObject({
      title: 'Shipping day',
      privacyStatus: 'private',
      madeForKids: true,
      sha256,
    });
    await noSessionShown(id);
  });

  it('saves the upload, encrypted, before its first byte is sent', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    const post = await row(id);
    expect(post.uploadSessionUrl).toBeTruthy();
    // Stored encrypted: neither the address nor its host is in the column.
    expect(post.uploadSessionUrl).not.toContain(new URL(yt.url).host);
    expect(networks.keys!.decrypt(post.uploadSessionUrl!, `posts:${id}:upload_session_url`)).toBe(yt.sessions()[0]);
    await noSessionShown(id);
  });

  it('sends the video again when the start of the upload went unanswered, and posts it once', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextStart('lost_reply');
    expect(await publishPost(deps, id)).toBe('not_sent');
    // Nothing was saved: the lost start's upload has no byte, and nothing can finish it.
    expect((await row(id)).uploadSessionUrl).toBeNull();
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('settles a lost answer to the last byte by asking the upload, never by sending again', async () => {
    const { id } = await videoPost();
    yt.nextBytes('lost_reply');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('posted');
    const post = await row(id);
    expect(post).toMatchObject({ status: 'posted', uploadSessionUrl: null });
    expect(post.url).toBe(`https://www.youtube.com/watch?v=${yt.videos[0]!.id}`);
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    await noSessionShown(id);
  });

  it('sends only the rest into the same upload when the bytes were cut partway', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    // The check finds the upload waiting for its rest: the post goes back to the queue.
    expect(await checkPost(deps, id)).toBe('resumed');
    expect((await row(id)).status).toBe('scheduled');
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    // The rest was put after the first half, in order: the video is the file.
    expect(yt.videos[0]!.sha256).toBe(sha256);
    expect((await row(id)).uploadSessionUrl).toBeNull();
    await noSessionShown(id);
  });

  it('finishes the same upload after the worker died mid-send, through the sweep and the check', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    // What a worker that died mid-send leaves: the post publishing, its try armed with no outcome, 11 minutes ago.
    await handle.db.update(posts).set({ status: 'publishing', problem: null }).where(eq(posts.id, id));
    await handle.db.update(publishAttempts).set({ phase: 'sending', outcome: null, finishedAt: null, error: null, armedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, id));
    await sweep(deps);
    expect((await row(id)).status).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('resumed');
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('uses the upload it opened when the worker died before the try was armed', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    // As if the worker died after saving the upload and before arming: the try is still preparing, and nothing armed.
    await handle.db.update(posts).set({ status: 'publishing', problem: null }).where(eq(posts.id, id));
    await handle.db.update(publishAttempts).set({ phase: 'preparing', outcome: null, finishedAt: null, armedAt: null, claimedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, id));
    await sweep(deps);
    expect((await row(id)).status).toBe('scheduled');
    expect(await publishPost(deps, id)).toBe('posted');
    // The saved upload was asked and finished: no second one.
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('holds a post back from a restore for the person, even when its upload waits for the rest', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await handle.db.update(posts).set({ restoredAt: sql`now() + interval '1 second'` }).where(eq(posts.id, id));
    expect(await checkPost(deps, id)).toBe('on_hold');
    expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(yt.bytePuts).toBe(1);
  });

  it('asks the person when the upload has ended and no video with its words is on the channel', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    yt.endSessions();
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await row(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(0);
  });

  it('fails a post whose upload stops partway on every try, instead of trying for ever', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await handle.db.update(posts).set({ attempts: MAX_RESUMES }).where(eq(posts.id, id));
    expect(await checkPost(deps, id)).toBe('failed');
    expect(await row(id)).toMatchObject({ status: 'failed', problem: 'network_unreachable', uploadSessionUrl: null });
  });

  it('keeps a failed ended-upload cleanup write private and leaves the post safe to retry', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example ended-upload-query@example.test';
    const broken = failMatchingUpdate(handle.db, posts, (values) => values.uploadSessionUrl === null, privateDetail);
    deps = { ...deps, network: networkRouter(broken, networks, fallback) };
    const { id } = await videoPost();
    yt.nextBytes('session_ends');
    expect(await publishPost(deps, id)).toBe('not_sent');
    expect(await row(id)).toMatchObject({ status: 'scheduled', uploadSessionUrl: expect.any(String) });
    expect(logged.join(' ')).toContain(`[publish] ${id}: the ended upload was not forgotten; private details omitted`);
    expect(logged.join(' ')).not.toContain(privateDetail);
  });

  it('never sends into an upload once the post was moved to drafts', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, id));
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await publishPost(deps, id)).toBe('skipped');
    expect((await row(id)).status).toBe('canceled');
    expect(yt.bytePuts).toBe(1);
    expect(yt.videos).toHaveLength(0);
  });

  it('tries again later when YouTube answers 503 before a byte is kept', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('error');
    const first = await publishPost(deps, id);
    expect(['not_sent', 'unconfirmed']).toContain(first);
    if (first === 'unconfirmed') expect(await checkPost(deps, id)).toBe('resumed');
    else await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('opens a new upload when the first ended before its bytes arrived, and posts once', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('session_ends');
    expect(await publishPost(deps, id)).toBe('not_sent');
    // The ended upload is forgotten: no video can come of it.
    expect((await row(id)).uploadSessionUrl).toBeNull();
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(2);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
    await noSessionShown(id);
  });

  it('opens a new upload with the new words after a cut upload was resumed and then changed, and posts once', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('resumed');
    // What Update post and a move to another channel do to the row (youtube-drafts.test.ts calls them for real):
    // the upload opened for the old words is forgotten.
    await handle.db.update(posts).set({ text: 'Changed after the cut', networkDetails: { ...DETAILS, videoTitle: 'A changed title' }, uploadSessionUrl: null, notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(2);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.title).toBe('A changed title');
    expect((await row(id)).problem).toBeNull();
  });

  it('forgets the upload once a try finds the video already there', async () => {
    const { id } = await videoPost();
    yt.nextBytes('lost_reply');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    // Put back to be sent, as a lost run is: the try reads the upload first and finds the video made.
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.videos).toHaveLength(1);
    expect((await row(id)).uploadSessionUrl).toBeNull();
  });

  it('two checks that both read the upload as waiting put the post back once, and it posts once', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    const answers = await Promise.all([checkPost(deps, id), checkPost(deps, id)]);
    expect(answers.sort()).toEqual(['resumed', 'skipped']);
    expect(await publishPost(deps, id)).toBe('posted');
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(yt.starts).toBe(1);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('keeps the upload when the post is moved to drafts: the post scheduled in its place ends it, forgets it, and uploads once', async () => {
    const { id } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('resumed');
    expect(await cancel(handle.db, social.accountId, id)).toMatchObject({ kind: 'done' });
    const moved = await row(id);
    expect(moved.uploadSessionUrl).toBeTruthy();
    // Scheduled again from the draft: a new post, with the same video.
    const [again] = await handle.db.insert(posts).values({ accountId: social.accountId, draftId: moved.draftId, socialAccountId: social.id, network: 'youtube', text: moved.text, networkDetails: DETAILS, publishAt: new Date(Date.now() - 1_000) }).returning();
    for (const one of await handle.db.select().from(postMedia).where(eq(postMedia.postId, id))) await handle.db.insert(postMedia).values({ postId: again!.id, mediaId: one.mediaId, position: one.position });
    expect(await publishPost(deps, again!.id)).toBe('posted');
    // The first upload waited for bytes nobody would send: asked to end, and forgotten. One video, from the new upload.
    expect([yt.deletes, yt.starts, yt.videos.length]).toEqual([1, 2, 1]);
    expect((await row(id)).uploadSessionUrl).toBeNull();
    await noSessionShown(again!.id);
  });

  it('opens a new upload when a resumed upload has ended, and posts once', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('cut');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('resumed');
    yt.nextBytes('session_ends');
    expect(await publishPost(deps, id)).toBe('not_sent');
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.starts).toBe(2);
    expect(yt.videos).toHaveLength(1);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it("holds the post until midnight Pacific when Builtiz's uploads for the day are spent", async () => {
    const { id } = await videoPost();
    yt.nextStart('quota');
    // A fixed clock, a minute before midnight Pacific: the hold ends at that midnight (and a minute), not a day later.
    networks.base.now = () => new Date('2026-12-15T07:59:00Z');
    await publishPost(deps, id);
    const post = await row(id);
    expect(post.problem).toBe('held_by_builtiz');
    expect(post.notBefore!.toISOString()).toBe('2026-12-15T08:01:00.000Z');
    expect(yt.videos).toHaveLength(0);
  });

  it("waits 23 hours when the channel's own upload limit is reached, so it is tried again before it is a day late", async () => {
    const { id } = await videoPost();
    yt.nextStart('channel_limit');
    const before = Date.now();
    await publishPost(deps, id);
    const post = await row(id);
    expect(post.status).toBe('scheduled');
    expect(post.notBefore!.getTime()).toBeGreaterThanOrEqual(before + 23 * 3_600_000 - 1_000);
    // The engine hands a post to the person 24 hours after its time: the retry must come first.
    expect(post.notBefore!.getTime()).toBeLessThan(post.publishAt.getTime() + 24 * 3_600_000);
    expect(yt.videos).toHaveLength(0);
  });

  it('an upload that holds every byte with no video yet is read again, and its video is found when YouTube finishes it', async () => {
    const { id, sha256 } = await videoPost();
    yt.nextBytes('held');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    // Nothing is left to send: the check says to read again (the queue does), and the post is not put back to be sent.
    await expect(checkPost(deps, id)).rejects.toThrow('read again');
    expect(await row(id)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(await publishPost(deps, id)).toBe('skipped');
    yt.finishHeld();
    expect(await checkPost(deps, id)).toBe('posted');
    expect(await row(id)).toMatchObject({ status: 'posted', uploadSessionUrl: null });
    expect([yt.starts, yt.bytePuts, yt.videos.length]).toEqual([1, 1, 1]);
    expect(yt.videos[0]!.sha256).toBe(sha256);
  });

  it('an upload that still holds every byte with no video after 10 minutes asks the person: never failed, never a second upload', async () => {
    const { id } = await videoPost();
    yt.nextBytes('held');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    const sentAt = Date.now();
    networks.base.now = () => new Date(sentAt + 10 * 60_000 - 5_000);
    await expect(checkPost(deps, id)).rejects.toThrow('read again');
    networks.base.now = () => new Date(Date.now() + 10 * 60_000 + 5_000);
    expect(await checkPost(deps, id)).toBe('skipped');
    // Checking, with the person asked to look. A failed post could be scheduled again while this upload can still
    // finish: that would be a second video.
    const asked = await row(id);
    expect(asked).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(asked.uploadSessionUrl).toBeTruthy();
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(await checkPost(deps, id)).toBe('skipped');
    expect([yt.starts, yt.bytePuts, yt.videos.length]).toEqual([1, 1, 0]);
    // A try that comes anyway (the post put back to be sent) reads the upload first and sends nothing.
    await handle.db.update(posts).set({ status: 'scheduled', problem: null, notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await row(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect([yt.starts, yt.bytePuts, yt.videos.length]).toEqual([1, 1, 0]);
    await noSessionShown(id);
  });

  for (const cancels of ['works', 'ignored'] as const) it(`a refusal for Builtiz's uploads on the last byte (YouTube ${cancels === 'works' ? 'ends an upload when asked' : 'will not end an upload'}): the post waits for the day's reset, the refused upload is let go, and the video goes out once`, async () => {
    const { id } = await videoPost();
    yt.cancels = cancels;
    yt.nextBytes('quota_after');
    networks.base.now = () => new Date('2026-12-15T07:59:00Z');
    await publishPost(deps, id);
    const held = await row(id);
    // Held for Builtiz's own limit, until midnight Pacific, with the words that limit already has.
    expect(held).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz', notBefore: new Date('2026-12-15T08:01:00Z') });
    expect(held.uploadSessionUrl).toBeTruthy();
    // The day turned. The saved upload is asked and answers the refusal it ended with (YouTube: a finished upload
    // answers the same again, "regardless of whether it succeeded or failed"): it made no video and never will, so it
    // is let go, with nothing sent into it.
    networks.base.now = () => new Date('2026-12-15T08:01:30Z');
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    await publishPost(deps, id);
    expect(await row(id)).toMatchObject({ status: 'scheduled', uploadSessionUrl: null });
    // Asked to end first, so it could not finish beside the new upload had the refusal been of the ask alone.
    expect([yt.starts, yt.bytePuts, yt.videos.length, yt.deletes]).toEqual([1, 1, 0, 1]);
    // The next try opens a new upload and the video is made: one video, never two.
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect([yt.starts, yt.videos.length]).toEqual([2, 1]);
    await noSessionShown(id);
  });

  it('renews an ended access before the upload and posts once', async () => {
    const { id } = await videoPost();
    yt.expireAccess();
    expect(await publishPost(deps, id)).toBe('posted');
    expect(yt.videos).toHaveLength(1);
  });
});
