import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { classifyThreadsAnswer, connectors as realConnectors, type CallContext, type Connector, type Content, type ContentMedia, type Outcome } from '@builtiz/connectors';
import { startThreadsStandIn, type ThreadsStandIn } from '@builtiz/connectors/testing';
import { accounts, media, postMedia, posts, socialAccounts, type DbHandle } from '@builtiz/db';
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
import { createNetworks } from '../src/networks/networks.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * Images on Threads: Threads fetches each image from an address Builtiz gives it, which answers only while the post
 * is sent. First the connector against the stand-in, which really fetches each address (here from a small server);
 * then the whole send, through the API's own address, with the files in the storage stand-in and real Postgres.
 */

const MAYA = '17841400000000001';
const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };

const jpeg = async (width: number, height: number) => new Uint8Array(await sharp({ create: { width, height, channels: 3, background: '#3366aa' } }).jpeg().toBuffer());

async function signedIn(stand: ThreadsStandIn, connector: Connector) {
  const returnTo = 'https://app.builtiz.test/api/social-accounts/threads/return';
  const page = await fetch(connector.signInAddress!({ state: 'images-state-0123456789', returnTo, codeChallenge: 'images-challenge' }), { redirect: 'manual' });
  const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
  return connector.finishConnect!({ code, returnTo, codeVerifier: 'images-verifier' }, base);
}

describe('Threads images, the connector against the stand-in', () => {
  let stand: ThreadsStandIn;
  let connector: Connector;
  let ctx: CallContext;
  let server: Server;
  let files: Map<string, { bytes: Uint8Array; contentType: string }>;
  let served: string[];
  /** Answers a path's file once, or 404 (`missing`). */
  let missing: Set<string>;
  let at: string;

  beforeAll(async () => {
    stand = await startThreadsStandIn();
    stand.addPerson(MAYA, 'maya.builds', 'Maya Chen');
    connector = realConnectors({ threads: { appId: stand.appId, appSecret: stand.appSecret, authUrl: stand.url, apiUrl: stand.url, publishAfterMs: 0 } }).threads;
    const connection = await signedIn(stand, connector);
    ctx = { ...base, account: connection.account, secrets: connection.secrets };
    files = new Map();
    missing = new Set();
    served = [];
    server = createServer((req, res) => {
      const path = req.url ?? '';
      served.push(path);
      const file = files.get(path);
      if (!file || missing.has(path)) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end('{}');
      }
      res.writeHead(200, { 'content-type': file.contentType, 'content-length': file.bytes.length });
      res.end(file.bytes);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    stand.fetchDelayMs = 0;
    stand.childrenMustBeFinished = false;
    stand.echoAddress = false;
    missing.clear();
  });
  afterAll(async () => {
    await stand.close();
    await new Promise((resolve) => server.close(resolve));
  });

  /** An image at its own address, with a description. */
  const image = async (description = 'A blue square', width = 400, height = 300): Promise<ContentMedia> => {
    const id = randomUUID();
    const path = `/post-images/${id}/mark-${randomUUID()}`;
    files.set(path, { bytes: await jpeg(width, height), contentType: 'image/jpeg' });
    return { id, contentType: 'image/jpeg', width, height, description, url: `${at}${path}` };
  };
  const pathOf = (one: ContentMedia) => new URL(one.url!).pathname;

  /** As the engine does: prepare, wait until ready, publish. Answers the outcome and the key it saved. */
  async function send(content: Content, postKey = `builtiz-key-${randomUUID()}`, clocks: { uploadMs?: number } = {}): Promise<{ outcome: Outcome; postKey: string }> {
    const upload = AbortSignal.timeout(clocks.uploadMs ?? 150_000);
    const prepared = await connector.prepare(ctx, content, AbortSignal.timeout(30_000), postKey, upload);
    if ('kind' in prepared) return { outcome: prepared as Outcome, postKey };
    const key = prepared.postKey ?? postKey;
    const waited = await connector.waitUntilReady!(ctx, prepared.prepared, key, AbortSignal.timeout(60_000));
    if (waited) return { outcome: waited, postKey: key };
    return { outcome: await connector.publish(ctx, prepared.prepared, key), postKey: key };
  }
  const latest = () => stand.posts.at(-1)!;

  it('one image goes as one IMAGE post, fetched once from its address, with its description and the words', async () => {
    const one = await image('A chart of signups');
    const { outcome, postKey } = await send({ text: 'Launch day', media: [one] });
    expect(outcome).toMatchObject({ kind: 'posted' });
    expect(latest()).toMatchObject({ text: 'Launch day', mediaType: 'IMAGE', images: ['A chart of signups'] });
    expect(served.filter((path) => path === pathOf(one))).toHaveLength(1);
    // The key says which images it was made for: a fourth part.
    expect(postKey.split(':')).toHaveLength(4);
  });

  it('three images go as one carousel, in order, each with its own description, the words on the carousel', async () => {
    const three = [await image('First'), await image('Second'), await image('Third')];
    const before = stand.posts.length;
    const { outcome } = await send({ text: 'Three of them', media: three });
    expect(outcome).toMatchObject({ kind: 'posted' });
    expect(stand.posts.length - before).toBe(1);
    expect(latest()).toMatchObject({ text: 'Three of them', mediaType: 'CAROUSEL_ALBUM', images: ['First', 'Second', 'Third'] });
    for (const one of three) expect(served.filter((path) => path === pathOf(one))).toHaveLength(1);
  });

  it('images with no words go with no words; an empty description sends no alt text', async () => {
    expect((await send({ text: '', media: [await image(''), await image('Only this one')] })).outcome).toMatchObject({ kind: 'posted' });
    expect(latest()).toMatchObject({ text: '', mediaType: 'CAROUSEL_ALBUM', images: ['', 'Only this one'] });
  });

  it('a carousel waits for each image to be fetched first, so it goes when Threads takes only finished items', async () => {
    stand.childrenMustBeFinished = true;
    stand.fetchDelayMs = 300;
    expect((await send({ text: 'Slow fetch', media: [await image(), await image()] })).outcome).toMatchObject({ kind: 'posted' });
  });

  it("an image Threads cannot fetch fails the post naming that image, and nothing is posted", async () => {
    const three = [await image(), await image(), await image()];
    missing.add(pathOf(three[1]!));
    const before = stand.posts.length;
    const { outcome } = await send({ text: 'One is missing', media: three });
    expect(outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused', detail: expect.stringMatching(/^image 2: /) });
    expect(stand.posts.length).toBe(before);
  });

  it('one image Threads cannot fetch fails the post as that image, found while waiting to publish', async () => {
    const one = await image();
    missing.add(pathOf(one));
    const before = stand.posts.length;
    expect((await send({ text: 'Missing', media: [one] })).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused', detail: expect.stringMatching(/^image 1: /) });
    expect(stand.posts.length).toBe(before);
  });

  it('an earlier container that fails is not blamed on the image: that try sends nothing, the next makes a new container', async () => {
    const one = await image();
    missing.add(pathOf(one));
    stand.fetchDelayMs = 300;
    const first = await connector.prepare(ctx, { text: 'Fetched late', media: [one] }, undefined, 'builtiz-key-late', AbortSignal.timeout(30_000));
    if ('kind' in first) throw new Error(first.kind);
    // The next try finds it still being fetched, and uses it again.
    const again = await connector.prepare(ctx, { text: 'Fetched late', media: [one] }, undefined, first.postKey!, AbortSignal.timeout(30_000));
    if ('kind' in again) throw new Error(again.kind);
    expect(again.postKey).toBe(first.postKey);
    expect(await connector.waitUntilReady!(ctx, again.prepared, again.postKey!, AbortSignal.timeout(10_000))).toMatchObject({ kind: 'not_sent' });
    // A container of its own that fails is the image's.
    const before = stand.posts.length;
    expect((await send({ text: 'Fetched late', media: [one] }, first.postKey!)).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(stand.posts.length).toBe(before);
  });

  it("an image's address never reaches a detail, even when Threads repeats it", async () => {
    stand.echoAddress = true;
    const one = await image();
    missing.add(pathOf(one));
    const { outcome } = await send({ text: 'Echoed', media: [one] });
    expect(outcome.kind).toBe('rejected');
    expect(JSON.stringify(outcome)).not.toContain(pathOf(one));
    expect(JSON.stringify(outcome)).not.toContain('http');
    const long = await image('x'.repeat(1001));
    const refused = (await send({ text: 'Too long', media: [long, await image()] })).outcome;
    expect(refused).toMatchObject({ kind: 'rejected', problem: 'image_refused', detail: expect.stringMatching(/^image 1: /) });
    expect(JSON.stringify(refused)).not.toContain(pathOf(long));
    // Repeated URL-encoded, or without its start.
    const scrubbed = classifyThreadsAnswer({ status: 400, headers: {}, body: Buffer.from(JSON.stringify({ error: { code: 100, message: `bad ${encodeURIComponent(long.url!)} and ${pathOf(long)}` } })) }, 'container', new Date());
    expect(scrubbed.detail).not.toContain('mark-');
  });

  it('a GIF, or an image with no address, is never sent', async () => {
    const creates = stand.containerCreates;
    const gif = { ...(await image()), contentType: 'image/gif' };
    expect((await send({ text: 'Moving', media: [gif] })).outcome).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    const { url: _url, ...nowhere } = await image();
    expect((await send({ text: 'Nowhere', media: [nowhere] })).outcome).toMatchObject({ kind: 'not_sent' });
    expect(stand.containerCreates).toBe(creates);
  });

  it('a container from an earlier try is used again only for the same words and the same images', async () => {
    const two = [await image('One'), await image('Two')];
    const first = await connector.prepare(ctx, { text: 'Again', media: two }, undefined, 'builtiz-key-again', AbortSignal.timeout(30_000));
    if ('kind' in first) throw new Error(first.kind);
    const key = first.postKey!;
    let creates = stand.containerCreates;
    // The same: no new container, and no fetch again.
    const fetched = served.length;
    const same = await connector.prepare(ctx, { text: 'Again', media: two }, undefined, key, AbortSignal.timeout(30_000));
    expect(same).toMatchObject({ postKey: key });
    expect(stand.containerCreates).toBe(creates);
    expect(served.length).toBe(fetched);
    // A description changed: a new carousel (its items too).
    const changed = await connector.prepare(ctx, { text: 'Again', media: [two[0]!, { ...two[1]!, description: 'Two, said better' }] }, undefined, key, AbortSignal.timeout(30_000));
    expect('postKey' in changed && changed.postKey).not.toBe(key);
    expect(stand.containerCreates).toBe(creates + 3);
    creates = stand.containerCreates;
    // The images taken off: a new text container.
    const words = await connector.prepare(ctx, { text: 'Again' }, undefined, key, AbortSignal.timeout(30_000));
    expect('postKey' in words && words.postKey!.split(':')).toHaveLength(3);
    expect(stand.containerCreates).toBe(creates + 1);
    creates = stand.containerCreates;
    // A key written before images (three parts) on a post that now has one: a new image container.
    const text = await connector.prepare(ctx, { text: 'Again' }, undefined, 'builtiz-key-old');
    if ('kind' in text) throw new Error(text.kind);
    const pictured = await connector.prepare(ctx, { text: 'Again', media: [two[0]!] }, undefined, text.postKey!, AbortSignal.timeout(30_000));
    expect('postKey' in pictured && pictured.postKey).not.toBe(text.postKey);
    expect(stand.containerCreates).toBe(creates + 2);
  });

  it('twenty images, each fetched slowly, go within the images clock', async () => {
    stand.fetchDelayMs = 2_000;
    const twenty = await Promise.all(Array.from({ length: 20 }, (_, n) => image(`Image ${n + 1}`)));
    const started = Date.now();
    const { outcome } = await send({ text: 'Twenty', media: twenty });
    const took = Date.now() - started;
    expect(outcome).toMatchObject({ kind: 'posted' });
    expect(latest().images).toHaveLength(20);
    // Made at once, so twenty slow fetches take about one (plus a read each second), never twenty.
    expect(took).toBeLessThan(10_000);
    console.log(`[measure] 20 images, each fetch 2 s: ${took} ms from prepare to posted`);
  }, 30_000);

  it('a post of images alone is found after a lost reply; two alike cannot be told apart, so the check asks again', async () => {
    const one = await image();
    stand.next('lost_reply');
    const { outcome, postKey } = await send({ text: '', media: [one] });
    expect(outcome.kind).toBe('unknown');
    const found = await connector.findPost!(ctx, { postKey, text: '', sentAfter: new Date(Date.now() - 60_000) });
    expect(found).toMatchObject({ externalId: latest().id });
    // A second post of one image and no words: the list has two alike.
    const again = await send({ text: '', media: [await image()] });
    expect(again.outcome).toMatchObject({ kind: 'posted' });
    await expect(connector.findPost!(ctx, { postKey, text: '', sentAfter: new Date(Date.now() - 60_000) })).rejects.toThrow('more than one');
  });
});

describe('Threads images, the whole send through the API', () => {
  let handle: DbHandle;
  let queue: Queue;
  let stand: ThreadsStandIn;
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
    stand = await startThreadsStandIn();
    stand.addPerson(MAYA, 'maya.builds', 'Maya Chen');
    files = await startStorageStandIn();
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url, THREADS_APP_ID: stand.appId, THREADS_APP_SECRET: stand.appSecret });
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
  });
  afterAll(async () => {
    await api.close();
    await stand.close();
    await files.stop();
    await queue.stop();
    await handle.pool.end();
  });

  async function connected() {
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const result = await saveConnection(handle.db, queue, networks, account!.id, 'threads', await signedIn(stand, networks.connectors.threads));
    if (result.kind !== 'connected') throw new Error(result.kind);
    return result.row;
  }
  async function postWith(row: { id: string; accountId: string }, images: Uint8Array[], text = `words ${Math.random()}`) {
    const post = await seedPost(handle, { text, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'threads' });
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

  it('a post with two images goes out once; Threads fetched each from the API while it was sent, and the address is closed after', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(400, 300), await jpeg(300, 400)]);
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect(stand.posts.filter((one) => one.text === post.text)).toHaveLength(1);
    expect(stand.posts.at(-1)).toMatchObject({ mediaType: 'CAROUSEL_ALBUM', images: ['Image 1', 'Image 2'] });
    // Threads fetches the carousel's images at once, so they arrive in either order: each is found by its file.
    const fetchOf = (file: { id: string }) => stand.fetches.find((one) => one.url.includes(`/${file.id}/`));
    expect(stand.fetches).toHaveLength(post.files.length);
    expect(post.files.map((file) => fetchOf(file)).map((one) => one && [one.status, one.contentType, one.bytes])).toEqual(post.files.map((file) => [200, 'image/jpeg', Number(file.bytes)]));
    // The worker held no file: nothing was read from storage but by the address.
    const address = fetchOf(post.files[0]!)!.url;
    expect(address).toMatch(new RegExp(`^${apiUrl}/api/post-images/${post.id}/${post.files[0]!.id}/[A-Za-z0-9_-]{43}$`));
    // Sent: the same address now answers what any wrong one does, and nobody keeps it.
    const after = await fetch(address);
    expect(after.status).toBe(404);
    expect(after.headers.get('cache-control')).toBe('no-store');
    const wrong = await fetch(address.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A')));
    expect([wrong.status, await wrong.text()]).toEqual([404, await after.text()]);
    // The post's key names the carousel and its images.
    expect((await read(post.id)).postKey!.split(':')).toHaveLength(4);
  });

  it('the address answers only while the post is being sent, only with its own mark, and a HEAD too', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(400, 300)]);
    const address = networks.imageAddress!(post.id, post.files[0]!.id);
    expect((await fetch(address)).status).toBe(404);
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const open = await fetch(address);
    expect([open.status, open.headers.get('content-type'), open.headers.get('cache-control')]).toEqual([200, 'image/jpeg', 'no-store']);
    expect((await open.arrayBuffer()).byteLength).toBe(Number(post.files[0]!.bytes));
    const head = await fetch(address, { method: 'HEAD' });
    expect([head.status, head.headers.get('content-length')]).toEqual([200, String(post.files[0]!.bytes)]);
    // Another image's mark, another post's image, a mark made with other keys: all the same miss.
    const other = await postWith(row, [await jpeg(200, 200)]);
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, other.id));
    const mark = address.split('/').at(-1)!;
    expect((await fetch(`${apiUrl}/api/post-images/${other.id}/${other.files[0]!.id}/${mark}`)).status).toBe(404);
    expect((await fetch(`${apiUrl}/api/post-images/${post.id}/${other.files[0]!.id}/${mark}`)).status).toBe(404);
    expect((await fetch(`${apiUrl}/api/post-images/${post.id}/${post.files[0]!.id}/not-a-mark`)).status).toBe(404);
    // A file changed in storage since it was checked: not served.
    await storage.put(post.files[0]!.storageKey!, Buffer.from(await jpeg(10, 10)), 'image/jpeg');
    expect((await fetch(address)).status).toBe(404);
  });

  it('a file over 8 MB is fitted when Threads fetches it; one that cannot be fitted fails in the worker as too large', async () => {
    const row = await connected();
    const noise = (side: number) => sharp(Buffer.from(Array.from({ length: side * side * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: side, height: side, channels: 3 } });
    const big = new Uint8Array(await noise(2400).png().toBuffer());
    expect(big.length).toBeGreaterThan(8_000_000);
    const post = await postWith(row, [big]);
    // Stored as PNG: say so.
    await handle.db.update(media).set({ contentType: 'image/png' }).where(eq(media.id, post.files[0]!.id));
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect(stand.fetches).toHaveLength(1);
    expect(stand.fetches[0]).toMatchObject({ status: 200, contentType: 'image/jpeg' });
    expect(stand.fetches[0]!.bytes).toBeLessThanOrEqual(8_000_000);
  }, 60_000);

  it("a fetch that fails fails the post naming the image, and the post's row never holds the address, even when Threads repeats it", async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(400, 300)]);
    const real = networks.imageAddress!;
    // A mark that does not open the file: the route answers its 404, and Threads repeats the address in its words.
    networks.imageAddress = (postId, mediaId) => real(postId, mediaId).replace(/.$/, (last) => (last === 'A' ? 'B' : 'A'));
    stand.echoAddress = true;
    try {
      expect(await publishPost(deps, post.id)).toBe('failed');
    } finally {
      networks.imageAddress = real;
      stand.echoAddress = false;
    }
    const after = await read(post.id);
    expect(after).toMatchObject({ status: 'failed', problem: 'image_refused' });
    expect(after.lastError).toMatch(/image 1/);
    expect(after.lastError).not.toMatch(/post-images|http/);
    expect(stand.fetches.map((one) => one.status)).toEqual([404]);
  });

  it('a GIF that reaches the send (the schedule check stops one first) fails as an image Threads cannot take, before any call', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(200, 200)]);
    await handle.db.update(media).set({ contentType: 'image/gif' }).where(eq(media.id, post.files[0]!.id));
    const creates = stand.containerCreates;
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'image_refused' });
    expect([stand.containerCreates - creates, stand.fetches.length]).toEqual([0, 0]);
  });

  it('the worst case: ten files over the cap fetched at once are fitted one at a time, the last well inside the proxy\'s 15 seconds', async () => {
    const row = await connected();
    // A draft holds at most 10 images, so a post never has more (Threads would take 20).
    // The largest a stored image is (4,096 px a side), with nothing to compress: the slowest to fit.
    const noise = sharp(randomBytes(4096 * 3072 * 3), { raw: { width: 4096, height: 3072, channels: 3 } });
    const big = new Uint8Array(await noise.jpeg({ quality: 92 }).toBuffer());
    expect(big.length).toBeGreaterThan(8_000_000);
    const post = await postWith(row, Array.from({ length: 10 }, () => big));
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const started = Date.now();
    const done = await Promise.all(post.files.map(async (file) => {
      const answer = await fetch(networks.imageAddress!(post.id, file.id));
      const bytes = (await answer.arrayBuffer()).byteLength;
      return { status: answer.status, bytes, at: Date.now() - started };
    }));
    const last = Math.max(...done.map((one) => one.at));
    expect(done.every((one) => one.status === 200 && one.bytes <= 8_000_000)).toBe(true);
    console.log(`[measure] ten ${big.length}-byte JPEGs fetched at once: first ${Math.min(...done.map((one) => one.at))} ms, last ${last} ms`);
    expect(last).toBeLessThan(15_000);
  }, 120_000);

  it('a lost reply on a post of images alone is settled as posted by the check, never sent twice', async () => {
    const row = await connected();
    const post = await postWith(row, [await jpeg(400, 300)], '');
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(stand.posts.filter((one) => one.containerId === (stand.posts.at(-1)!.containerId))).toHaveLength(1);
    expect(stand.fetches).toHaveLength(1);
  });
});
