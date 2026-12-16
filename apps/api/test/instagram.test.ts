import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startInstagramStandIn, type InstagramStandIn } from '@builtiz/connectors/testing';
import { accounts, media, postMedia, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { postImageAddress } from '../src/media/post-images.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks, readGate } from '../src/networks/networks.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { refuseText } from '../src/posts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * Instagram through the API: its gate (INSTAGRAM_OFFERED, off when unset), the words it refuses before Schedule, and
 * the whole send of a post with images, which Meta fetches from the API's own address while the post is sent, with
 * the files in the storage stand-in and real Postgres.
 */

const MAYA = '17841400000000001';
const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
const jpeg = async (width: number, height: number) => new Uint8Array(await sharp({ create: { width, height, channels: 3, background: '#3366aa' } }).jpeg().toBuffer());

/**
 * Instagram in the shared suite, against a stand-in Instagram: the person allows Builtiz on Meta's page, a post is a
 * container then its publish, and a lost reply is checked exactly by the container. Every post carries one image, since
 * Instagram takes no words alone; Meta fetches it from the suite's own address.
 *
 * The stand-in publishes a container a second time when asked (`secondPublish: 'duplicate'`; Meta does not say what
 * it does): a second `media_publish` for one post would then be a second record, and every case counts the records.
 */
async function instagramHarness(): Promise<Harness> {
  const stand = await startInstagramStandIn();
  stand.addAccount(MAYA, 'maya.builds', 'A builder');
  stand.secondPublish = 'duplicate';
  const connector = realConnectors({ instagram: { appId: stand.appId, appSecret: stand.appSecret, configId: stand.configId, authUrl: stand.url, apiUrl: stand.url, uploadUrl: stand.url, pollMs: 20 } }).instagram;
  const returnTo = 'https://app.builtiz.test/api/social-accounts/instagram/return';
  // A publish whose answer was unclear may still be running at Meta, so for 2 minutes after a try the check reads its
  // container again before it says the post is not there, and a new try waits for that answer. The suite's cases try
  // again at once, so here Instagram's clock runs 3 minutes ahead: every check is the one made after the wait. Both
  // sides of the 2 minutes have tests of their own below.
  const ahead = 3 * 60_000;
  return {
    network: 'instagram',
    connector,
    post: { media: 'image' },
    now: () => new Date(Date.now() + ahead),
    async signIn() {
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: 'suite-challenge' }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: 'suite-verifier' }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'blocked' : step))),
    // The token does not end (Builtiz's configuration), so no pass runs out early: the renewal cases are named below.
    expirePass: () => undefined,
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => 0,
    // By the words, which no two of the suite's posts share: a second container published for one post counts too.
    records: ({ text }) => stand.posts.filter((one) => one.userId === MAYA && one.caption === text).length,
    // Meta fetches each image from Builtiz's address: its fetches are its uploads.
    images: {
      byAddress: true,
      uploads: () => stand.fetches.filter((one) => one.status === 200).length,
      descriptions: ({ text }) => stand.posts.find((one) => one.caption === text)?.images,
    },
    close: () => stand.close(),
  };
}

describeConnector('Instagram', instagramHarness, {
  images: true,
  covered: {
    renewal: { never: 'as Builtiz is set up with Meta its sign-in is a token with no end, so there is no pass to renew' },
    renewalRace: { never: 'as Builtiz is set up with Meta its sign-in is a token with no end, so there is no pass to renew' },
  },
});

describe('the Instagram gate (INSTAGRAM_OFFERED)', () => {
  const values = { TOKEN_KEYS: TEST_TOKEN_KEYS, INSTAGRAM_APP_ID: '1680000000000001', INSTAGRAM_APP_SECRET: 'secret', INSTAGRAM_CONFIG_ID: '900000000000001' };

  it('unset is off: Meta\'s review is pending, so nobody connects until it is switched on', () => {
    const built = createNetworks(values);
    expect(built.offered).not.toContain('instagram');
    expect(built.offeredOnlyTo?.instagram).toBeUndefined();
    // An account already connected can still be reconnected.
    expect(built.reconnectable).toContain('instagram');
  });

  it('"accounts" offers it to the accounts listed only; "on" to all; "off" to none', () => {
    const listed = randomUUID();
    const only = createNetworks({ ...values, INSTAGRAM_OFFERED: 'accounts', INSTAGRAM_ACCOUNTS: ` ${listed.toUpperCase()} ` });
    expect(only.offered).not.toContain('instagram');
    expect(only.offeredOnlyTo?.instagram).toEqual([listed]);
    expect(createNetworks({ ...values, INSTAGRAM_OFFERED: 'on' }).offered).toContain('instagram');
    expect(createNetworks({ ...values, INSTAGRAM_OFFERED: 'off' }).offered).not.toContain('instagram');
  });

  it('needs all three app values, the configuration too: without one it is offered to nobody and nobody reconnects', () => {
    const { INSTAGRAM_CONFIG_ID: _config, ...noConfig } = values;
    const built = createNetworks({ ...noConfig, INSTAGRAM_OFFERED: 'on' });
    expect(built.offered).not.toContain('instagram');
    expect(built.reconnectable ?? []).not.toContain('instagram');
  });

  it('a mistyped switch, an empty list or a value that is not an account id stops the start with a sentence', () => {
    expect(() => readGate({ INSTAGRAM_OFFERED: 'yes' }, 'instagram')).toThrow(/INSTAGRAM_OFFERED is on, off or accounts/);
    expect(() => readGate({ INSTAGRAM_OFFERED: 'accounts', INSTAGRAM_ACCOUNTS: ' , ' }, 'instagram')).toThrow(/INSTAGRAM_ACCOUNTS is empty/);
    expect(() => readGate({ INSTAGRAM_OFFERED: 'accounts', INSTAGRAM_ACCOUNTS: 'nope' }, 'instagram')).toThrow(/"nope" is not one/);
  });

  it('its stand-in address is refused in production and off this machine', () => {
    expect(() => createNetworks({ ...values, INSTAGRAM_DEV_URL: 'http://127.0.0.1:4690', NODE_ENV: 'production' })).toThrow(/Remove them in production/);
    expect(() => createNetworks({ ...values, INSTAGRAM_DEV_URL: 'https://graph.facebook.com' })).toThrow(/INSTAGRAM_DEV_URL must be an address on this machine/);
  });
});

describe('the words Instagram refuses before Schedule', () => {
  it('more than 30 tags or 20 @names, with a sentence that says how many to remove', () => {
    const tags = (count: number, mark = '#') => Array.from({ length: count }, (_, i) => `${mark}t${i}`).join(' ');
    expect(refuseText(tags(30), 'instagram')).toBeUndefined();
    expect(refuseText(tags(31), 'instagram')).toBe('Remove 1 tag to post this on Instagram.');
    expect(refuseText(tags(33), 'instagram')).toBe('Remove 3 tags to post this on Instagram.');
    expect(refuseText(tags(22, '@'), 'instagram')).toBe('Remove 2 @names to post this on Instagram.');
    // Other networks count no tags.
    expect(refuseText(tags(31), 'linkedin')).toBeUndefined();
    expect(refuseText('a'.repeat(2201), 'instagram')).toBe('Cut 1 character to post this on Instagram.');
  });
});

describe('Instagram, the whole send through the API', () => {
  let handle: DbHandle;
  let queue: Queue;
  let stand: InstagramStandIn;
  let files: StorageStandIn;
  let storage: Storage;
  let networks: Networks;
  let deps: PublisherDeps;
  let api: TestApp;
  let apiUrl: string;

  beforeAll(async () => {
    handle = await freshDb();
    await forgetEveryone(handle);
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    stand = await startInstagramStandIn();
    stand.addAccount(MAYA, 'maya.builds', 'Maya Chen');
    files = await startStorageStandIn();
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, INSTAGRAM_DEV_URL: stand.url, INSTAGRAM_APP_ID: stand.appId, INSTAGRAM_APP_SECRET: stand.appSecret, INSTAGRAM_CONFIG_ID: stand.configId, INSTAGRAM_OFFERED: 'on' });
    networks.storage = storage;
    api = await testApp(handle, queue, { networks, storage });
    await new Promise<void>((resolve) => api.app.getHttpServer().listen(0, '127.0.0.1', resolve));
    apiUrl = `http://127.0.0.1:${(api.app.getHttpServer().address() as AddressInfo).port}`;
    networks.imageAddress = postImageAddress(apiUrl, networks.keys!);
    deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  });
  beforeEach(async () => {
    await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${media} cascade`);
    stand.fetches.length = 0;
    stand.secondPublish = 'refuse';
    networks.base.now = () => new Date();
  });
  afterAll(async () => {
    await api.close();
    await stand.close();
    await files.stop();
    await queue.stop();
    await handle.pool.end();
  });

  async function connected() {
    const connector = networks.connectors.instagram;
    const returnTo = 'https://app.builtiz.test/api/social-accounts/instagram/return';
    const page = await fetch(connector.signInAddress!({ state: 'instagram-state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const result = await saveConnection(handle.db, queue, networks, account!.id, 'instagram', await connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base));
    if (result.kind !== 'connected') throw new Error(result.kind);
    return result.row;
  }
  async function postWith(row: { id: string; accountId: string }, images: Uint8Array[], text = `words ${Math.random()}`) {
    const post = await seedPost(handle, { text, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'instagram' });
    const stored = [];
    for (const [position, bytes] of images.entries()) {
      const storageKey = `images/${randomUUID()}.jpg`;
      const etag = await storage.put(storageKey, Buffer.from(bytes), 'image/jpeg');
      const meta = await sharp(bytes).metadata();
      const [file] = await handle.db.insert(media).values({ accountId: row.accountId, contentType: 'image/jpeg', bytes: bytes.length, width: meta.width!, height: meta.height!, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
      await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file!.id, position, description: `Image ${position + 1}` });
      stored.push(file!);
    }
    return { id: post.id, text, files: stored };
  }
  const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  it('connects: the account is saved under Instagram, with its @name and no end to its sign-in', async () => {
    const row = await connected();
    expect(row).toMatchObject({ network: 'instagram', networkAccountId: MAYA, handle: 'maya.builds', signInEndsAt: null });
  });

  it('a second account from one portfolio: Meta hands back both, and the one not connected yet is the one saved', async () => {
    const SAM = '17841400000000002';
    stand.addAccount(SAM, 'sam.ships', 'Sam Lee');
    const person = await api.person();
    const connectOnce = async (body: Record<string, unknown> = {}) => {
      const started = await person.agent.post('/api/social-accounts/instagram/start').send(body);
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const page = await fetch(started.body.address, { redirect: 'manual' });
      const back = new URL(page.headers.get('location')!);
      const landed = await person.agent.get(`${back.pathname}${back.search}`);
      expect(landed.status).toBe(303);
      return new URL(landed.headers.location!);
    };
    try {
      stand.share(MAYA);
      const first = (await connectOnce()).searchParams.get('connected')!;
      expect(first).toBeTruthy();
      // The portfolio's grant keeps Maya: Meta now answers both, and Sam is the one Builtiz does not have.
      stand.share(MAYA, SAM);
      expect((await connectOnce()).searchParams.get('connected')).toBeTruthy();
      const rows = (await person.agent.get('/api/social-accounts')).body.accounts as Array<{ id: string; handle: string }>;
      expect(rows.map((row) => row.handle).sort()).toEqual(['maya.builds', 'sam.ships']);
      // A reconnect of Maya keeps Maya, though Sam is shared too.
      const again = await connectOnce({ socialAccountId: first });
      expect(again.searchParams.get('problem')).toBeNull();
      expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(2);
      // Both connected, no reconnect named: nothing new was picked, and the person is told so.
      expect((await connectOnce()).searchParams.get('problem')).toBe('already_connected');
      // Maya disconnected in Builtiz: a plain Connect picks her again, though Meta still hands back Sam too.
      expect((await person.agent.delete(`/api/social-accounts/${first}`)).status).toBe(200);
      expect((await connectOnce()).searchParams.get('connected')).toBeTruthy();
      const states = (await person.agent.get('/api/social-accounts')).body.accounts as Array<{ handle: string; state: string }>;
      expect(states.filter((row) => row.state === 'connected').map((row) => row.handle).sort()).toEqual(['maya.builds', 'sam.ships']);
    } finally {
      stand.share(MAYA);
    }
  });

  it('a post with two images goes out once as a carousel; Meta fetched each from the API while it was sent', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(500, 500), await jpeg(400, 500)]);
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect(stand.posts.filter((one) => one.caption === post.text)).toHaveLength(1);
    expect(stand.posts.at(-1)).toMatchObject({ mediaType: 'CAROUSEL_ALBUM', images: ['Image 1', 'Image 2'] });
    expect(stand.fetches.map((one) => [one.status, one.contentType])).toEqual([[200, 'image/jpeg'], [200, 'image/jpeg']]);
    const after = await read(post.id);
    expect(after).toMatchObject({ status: 'posted', url: expect.stringMatching(/^https:\/\/www\.instagram\.com\/p\//) });
    expect(after.postKey).toMatch(/^\d+:[0-9a-f]{12}:2x[0-9a-f]{12}$/);
  });

  /** A post due now with one stored Reel, as the convert job leaves it. */
  async function reelWith(row: { id: string; accountId: string }, text = `a reel ${Math.random()}`) {
    const bytes = randomBytes(64_000);
    const storageKey = `videos/${randomUUID()}.mp4`;
    const etag = await storage.put(storageKey, bytes, 'video/mp4');
    const [file] = await handle.db
      .insert(media)
      .values({ accountId: row.accountId, kind: 'video', contentType: 'video/mp4', bytes: bytes.length, width: 1080, height: 1920, durationMs: 12_000, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const post = await seedPost(handle, { text, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'instagram' });
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file!.id, position: 0 });
    return { id: post.id, text, bytes: bytes.length };
  }

  it('a Reel goes out once: its bytes in one upload, then the publish once Meta has processed it', async () => {
    const row = await connected();
    stand.containerReadyMs = 300;
    const uploads = stand.uploads;
    const reel = await reelWith(row);
    expect(await publishPost(deps, reel.id)).toBe('posted');
    expect(stand.uploads - uploads).toBe(1);
    expect(stand.posts.filter((one) => one.caption === reel.text)).toEqual([expect.objectContaining({ mediaType: 'VIDEO' })]);
    const after = await read(reel.id);
    expect(after).toMatchObject({ status: 'posted', url: expect.stringContaining('/reel/') });
    expect(after.postKey).toMatch(/^\d+:[0-9a-f]{12}:v[0-9a-f]{12}$/);
    expect(stand.containers.get(after.postKey!.split(':')[0]!)!.uploaded).toBe(reel.bytes);
  });

  it('a Reel still processing when the wait runs out is not sent; the next try publishes the same container, uploaded once', async () => {
    const row = await connected();
    stand.containerReadyMs = 60 * 60_000;
    const uploads = stand.uploads;
    const creates = stand.containerCreates;
    const reel = await reelWith(row);
    expect(await publishPost(deps, reel.id, AbortSignal.timeout(3_000))).toBe('not_sent');
    const waiting = await read(reel.id);
    expect(waiting.status).toBe('scheduled');
    expect(stand.posts.filter((one) => one.caption === reel.text)).toHaveLength(0);
    // Meta finishes processing; the next try finds the container by the key and publishes it.
    const container = stand.containers.get(waiting.postKey!.split(':')[0]!)!;
    container.readyAt = 0;
    stand.containerReadyMs = 300;
    // The retry's wait, skipped (the engine sets it; its length is not what this test is about).
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, reel.id));
    expect(await publishPost(deps, reel.id)).toBe('posted');
    expect(stand.posts.filter((one) => one.caption === reel.text)).toHaveLength(1);
    expect(stand.uploads - uploads).toBe(1);
    expect(stand.containerCreates - creates).toBe(1);
    expect((await read(reel.id)).postKey).toBe(waiting.postKey);
  });

  it('a tall screenshot is sent with white bars to 4:5, never cut and never refused', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(900, 1600)]);
    expect(await publishPost(deps, post.id)).toBe('posted');
    // The address served the fitted picture: the stand-in fetched a JPEG.
    expect(stand.fetches).toHaveLength(1);
    expect(stand.fetches[0]).toMatchObject({ status: 200, contentType: 'image/jpeg' });
    // And the same address, opened as Meta does while the post is sent, is 4:5 within 1440 px.
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const served = Buffer.from(await (await fetch(networks.imageAddress!(post.id, post.files[0]!.id))).arrayBuffer());
    const meta = await sharp(served).metadata();
    expect([meta.width, meta.height]).toEqual([1152, 1440]);
  });

  it("a carousel's pictures are all sent at the first one's shape, with white bars, since Meta cuts every item to it", async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(1000, 1000), await jpeg(900, 1600), await jpeg(1600, 900)]);
    expect(await publishPost(deps, post.id)).toBe('posted');
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const shapes = await Promise.all(
      post.files.map(async (file) => {
        const meta = await sharp(Buffer.from(await (await fetch(networks.imageAddress!(post.id, file.id))).arrayBuffer())).metadata();
        return [meta.width, meta.height];
      }),
    );
    // The square goes as it is; the tall and the wide pictures are padded to squares, never cut.
    expect(shapes).toEqual([[1000, 1000], [1440, 1440], [1440, 1440]]);
  });

  it('a lost reply is settled as posted by the check, never sent twice', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(500, 500)]);
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(stand.posts.filter((one) => one.caption === post.text)).toHaveLength(1);
    expect(await read(post.id)).toMatchObject({ status: 'posted', url: stand.posts.at(-1)!.permalink });
  });

  it('a token Meta gave an end, past that end: the post goes on hold, the account asks to reconnect, and nothing is made or published', async () => {
    // Not how Builtiz is set up with Meta (its token has no end): a configuration whose tokens do end.
    stand.tokenSeconds = 3_600;
    const row = await connected().finally(() => delete stand.tokenSeconds);
    expect(row.signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 3_000_000);
    const post = await postWith(row, [await jpeg(500, 500)]);
    const [containers, publishes] = [stand.containerCreates, stand.creates];
    // The hour passed (the end is compared by the database's clock too, so the saved end is moved, not the test's clock).
    await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 60_000) }).where(eq(socialAccounts.id, row.id));
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(await read(post.id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, row.id)))[0]).toMatchObject({ status: 'needs_reconnecting' });
    expect([stand.containerCreates - containers, stand.creates - publishes, onInstagram(post.text).length]).toEqual([0, 0, 0]);
    // A later try sends nothing either.
    expect(await publishPost(deps, post.id)).not.toBe('posted');
    expect(stand.creates - publishes).toBe(0);
  });

  /** What a worker that stopped while a publish was on its way leaves: the post publishing, its try armed with no outcome, 11 minutes ago. */
  async function asIfTheWorkerStopped(id: string) {
    await handle.db.update(posts).set({ status: 'publishing', problem: null }).where(eq(posts.id, id));
    await handle.db.update(publishAttempts).set({ phase: 'sending', outcome: null, finishedAt: null, error: null, armedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, id));
  }
  const onInstagram = (text: string) => stand.posts.filter((one) => one.caption === text);
  /** The person presses Schedule again on a failed post: it is set aside, and a new one written in its place, due now. */
  async function scheduledAgain(row: { id: string; accountId: string }, earlierId: string) {
    const earlier = await read(earlierId);
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, earlierId));
    const [again] = await handle.db.insert(posts).values({ accountId: row.accountId, draftId: earlier.draftId, socialAccountId: row.id, network: 'instagram', text: earlier.text, publishAt: new Date(Date.now() - 1_000) }).returning();
    for (const one of await handle.db.select().from(postMedia).where(eq(postMedia.postId, earlierId))) await handle.db.insert(postMedia).values({ postId: again!.id, mediaId: one.mediaId, position: one.position, description: one.description });
    return again!.id;
  }

  it('a worker stopped after the publish left: the sweep hands the post to the check, which reads the container and never publishes again', async () => {
    const row = await connected();
    // A second publish of one container would make a second post here (Meta does not say what it does).
    stand.secondPublish = 'duplicate';
    const post = await postWith(row, [await jpeg(500, 500)]);
    const publishes = stand.creates;
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    await asIfTheWorkerStopped(post.id);
    // The queue delivers the job again while the post is still marked as being sent: it finds nothing to claim.
    expect(await publishPost(deps, post.id)).toBe('skipped');
    const reads = stand.statusReads;
    await sweep(deps);
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(await checkPost(deps, post.id)).toBe('posted');
    // The check read the container; it never called the publish.
    expect(stand.statusReads).toBeGreaterThan(reads);
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(stand.creates - publishes).toBe(1);
    expect(onInstagram(post.text)).toHaveLength(1);
    expect(await read(post.id)).toMatchObject({ status: 'posted', url: onInstagram(post.text)[0]!.permalink });
  });

  it('a worker stopped before the publish reached Instagram: the container reads as not published, the post is failed, and nothing is published', async () => {
    const row = await connected();
    stand.secondPublish = 'duplicate';
    const post = await postWith(row, [await jpeg(500, 500)]);
    const publishes = stand.creates;
    // The call never arrives: the worker stops between arming the try and sending it.
    const connector = networks.connectors.instagram;
    const publish = connector.publish.bind(connector);
    connector.publish = () => new Promise(() => undefined);
    try {
      void publishPost(deps, post.id).catch(() => undefined);
      await expect.poll(async () => (await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, post.id)))[0]?.armedAt ?? null, { timeout: 10_000 }).not.toBeNull();
    } finally {
      connector.publish = publish;
    }
    expect(await read(post.id)).toMatchObject({ status: 'publishing' });
    await handle.db.update(publishAttempts).set({ armedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, post.id));
    await sweep(deps);
    expect((await read(post.id)).status).toBe('unconfirmed');
    // Past the 2 minutes in which a publish could still be running at Meta (the next test is about them).
    networks.base.now = () => new Date(Date.now() + 3 * 60_000);
    expect(await checkPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(stand.creates - publishes).toBe(0);
    expect(onInstagram(post.text)).toHaveLength(0);
  });

  it('for 2 minutes after an unclear publish, a container not yet published is read again and never called absent; after them the post is failed', async () => {
    const row = await connected();
    stand.secondPublish = 'duplicate';
    const post = await postWith(row, [await jpeg(500, 500)]);
    const publishes = stand.creates;
    stand.next('error_unsent');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    const sentAt = Date.now();
    // Just inside the 2 minutes: Meta may still be publishing it, so the check says to read again (the queue does),
    // the post stays Checking and nothing is sent.
    networks.base.now = () => new Date(sentAt + 2 * 60_000 - 5_000);
    await expect(checkPost(deps, post.id)).rejects.toThrow('read again');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(await publishPost(deps, post.id)).toBe('skipped');
    // Just past them, and still not published: it is not there.
    networks.base.now = () => new Date(Date.now() + 2 * 60_000 + 5_000);
    expect(await checkPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    expect(stand.creates - publishes).toBe(1);
    expect(onInstagram(post.text)).toHaveLength(0);
  });

  it('a publish that lands after the check called it absent is found by Schedule again, by its container, and never published twice', async () => {
    const row = await connected();
    stand.secondPublish = 'duplicate';
    const post = await postWith(row, [await jpeg(500, 500)]);
    const publishes = stand.creates;
    stand.next('error_unsent');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    networks.base.now = () => new Date(Date.now() + 3 * 60_000);
    expect(await checkPost(deps, post.id)).toBe('failed');
    const failed = await read(post.id);
    // Meta finishes the publish it had answered with an error.
    const late = stand.publishLate(failed.postKey!.split(':')[0]!);
    const again = await scheduledAgain(row, post.id);
    const containers = stand.containerCreates;
    expect(await publishPost(deps, again)).toBe('posted');
    // Nothing was made or published for the new post: it is the earlier one, found by its container.
    expect([stand.creates - publishes, stand.containerCreates - containers]).toEqual([1, 0]);
    expect(onInstagram(post.text)).toHaveLength(1);
    expect(await read(again)).toMatchObject({ status: 'posted', externalId: late.id, url: late.permalink, postKey: failed.postKey });
  });

  /**
   * A person's draft with one image, scheduled for Instagram through the API and due now; `again` is the person
   * pressing Schedule again in the dialog, through the same route.
   */
  async function scheduledByRoute(text: string) {
    const me = await api.person();
    const connector = networks.connectors.instagram;
    const returnTo = 'https://app.builtiz.test/api/social-accounts/instagram/return';
    const page = await fetch(connector.signInAddress!({ state: 'instagram-state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const saved = await saveConnection(handle.db, queue, networks, me.accountId, 'instagram', await connector.finishConnect!({ code: new URL(page.headers.get('location')!).searchParams.get('code')!, returnTo, codeVerifier: 'v' }, base));
    if (saved.kind !== 'connected') throw new Error(saved.kind);
    const bytes = await jpeg(500, 500);
    const storageKey = `images/${randomUUID()}.jpg`;
    const etag = await storage.put(storageKey, Buffer.from(bytes), 'image/jpeg');
    const [file] = await handle.db.insert(media).values({ accountId: me.accountId, contentType: 'image/jpeg', bytes: bytes.length, width: 500, height: 500, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
    const made = (await me.agent.post('/api/drafts').send({ title: '', text }).expect(201)).body;
    await me.agent.patch(`/api/drafts/${made.id}`).send({ revision: made.revision, media: [{ id: file!.id, description: 'One image' }] }).expect(200);
    const press = async () => {
      const draft = (await me.agent.get(`/api/drafts/${made.id}`).expect(200)).body;
      return me.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [saved.row.id] });
    };
    const due = async (id: string) => void (await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id)));
    const first = await press();
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const id = first.body.posts[0].id as string;
    await due(id);
    return { me, id, draftId: made.id as string, press, due };
  }
  /** Long enough ago that no late answer of the send itself can still arrive: only then may a failed post be replaced. */
  const longAgo = (id: string) => handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [id]);

  // What Meta does with a second publish of one container is not in its pages. Where it publishes a container once,
  // the late publish adds nothing; where it would publish it again, there are two posts, and nothing Builtiz sends
  // can prevent that: the second case pins what remains open.
  for (const [secondPublish, postsThen] of [['refuse', 1], ['duplicate', 2]] as const) it(`Schedule again, pressed in the dialog after an unclear publish: refused for 15 minutes, then the new post publishes the same container and makes none of its own (a container published ${secondPublish === 'refuse' ? 'once: a late publish adds nothing' : 'again when asked: a late publish is a second post'})`, async () => {
    stand.secondPublish = secondPublish;
    const text = `Pressed again ${Math.random()}`;
    const { id, press, due } = await scheduledByRoute(text);
    const publishes = stand.creates;
    stand.next('error_unsent');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    networks.base.now = () => new Date(Date.now() + 3 * 60_000);
    expect(await checkPost(deps, id)).toBe('failed');
    const failed = await read(id);
    // While the send's own late answer could still arrive, the press writes nothing new.
    const early = await press();
    expect(early.status).not.toBe(201);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, failed.draftId))).map((one) => one.status)).toEqual(['failed']);
    await longAgo(id);
    const pressed = await press();
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(201);
    const again = (pressed.body.posts as Array<{ id: string }>).find((one) => one.id !== id)!.id;
    await due(again);
    const containers = stand.containerCreates;
    expect(await publishPost(deps, again)).toBe('posted');
    // The earlier container was still ready to publish, with the same words and image: the new post published it, and
    // made none of its own. The earlier publish lands now.
    expect(stand.containerCreates - containers).toBe(0);
    expect((await read(again)).postKey).toBe(failed.postKey);
    stand.publishLate(failed.postKey!.split(':')[0]!);
    expect(onInstagram(text)).toHaveLength(postsThen);
    // Builtiz itself asked Meta to publish twice in all: the try that got no clear answer, and the new post.
    expect(stand.creates - publishes).toBe(2);
  });

  it('Schedule again on a post Instagram still does not have, with other words: the new post makes a container of its own and publishes once', async () => {
    const row = await connected();
    stand.secondPublish = 'duplicate';
    const post = await postWith(row, [await jpeg(500, 500)]);
    const publishes = stand.creates;
    stand.next('error_unsent');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    networks.base.now = () => new Date(Date.now() + 3 * 60_000);
    expect(await checkPost(deps, post.id)).toBe('failed');
    const again = await scheduledAgain(row, post.id);
    // The person changed the words before pressing: the earlier container holds the old ones, so it is not published.
    await handle.db.update(posts).set({ text: `${post.text}, edited` }).where(eq(posts.id, again));
    expect(await publishPost(deps, again)).toBe('posted');
    expect(stand.creates - publishes).toBe(2);
    expect([onInstagram(post.text).length, onInstagram(`${post.text}, edited`).length]).toEqual([0, 1]);
    expect((await read(again)).postKey).not.toBe((await read(post.id)).postKey);
  });

  it('a sign-in the person removed in Meta Business puts the post on hold for a reconnect, and nothing is posted', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(500, 500)]);
    stand.revokeAll();
    const outcome = await publishPost(deps, post.id);
    expect(['on_hold', 'failed']).toContain(outcome);
    expect(stand.posts.filter((one) => one.caption === post.text)).toHaveLength(0);
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, row.id));
    expect(account!.status).toBe('needs_reconnecting');
  });
});
