import { randomUUID } from 'node:crypto';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startLinkedInStandIn, type LinkedInStandIn } from '@builtiz/connectors/testing';
import { connectStarts, drafts, media, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { animatedGif } from './animated-gif.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Images on LinkedIn, from the draft to the post LinkedIn stores: each image is started (`initializeUpload`), its
 * bytes PUT with the person's token, and waited for until LinkedIn has processed it; then the post names one image
 * (`content.media`) or 2 to 20 (`content.multiImage`), each with its description as `altText`. Against a stand-in in
 * the shapes read from LinkedIn's Images, Posts and MultiImage pages (docs/research/2026-12-14-media-and-networks/
 * slice-2-images-gaps.md).
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: LinkedInStandIn;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let deps: PublisherDeps;
let me: TestPerson;
let accountId: string;
const AUTHOR = 'urn:li:person:mayaC';
/**
 * LinkedIn's real waits, shortened so the tests take seconds, not two minutes: the fixed wait when the sign-in cannot
 * read an image's state (15 s in use) and the engine's wait for the images to be ready (`publishWaitSeconds`, 60 s).
 */
const UNREAD_WAIT_MS = 2_000;
const PUBLISH_WAIT_SECONDS = 3;

const flat = (width: number, height: number, shade = 120) => sharp({ create: { width, height, channels: 3, background: { r: 20, g: shade, b: 220 } } }).jpeg().toBuffer();
const noise = (side: number) => sharp(Buffer.from(Array.from({ length: side * side * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: side, height: side, channels: 3 } });

async function stored(bytes: Buffer, width: number, height: number, contentType = 'image/jpeg'): Promise<string> {
  const storageKey = `images/${randomUUID()}`;
  const etag = await storage.put(storageKey, bytes, contentType);
  const [row] = await handle.db.insert(media).values({ accountId: me.accountId, contentType, bytes: bytes.length, width, height, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!.id;
}
async function images(count: number, describe = (at: number) => `Image ${at + 1}`) {
  const list: Array<{ id: string; description: string }> = [];
  for (let at = 0; at < count; at += 1) list.push({ id: await stored(await flat(40 + at, 40), 40 + at, 40), description: describe(at) });
  return list;
}
async function scheduled(text: string, list: Array<{ id: string; description: string }>) {
  const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
  const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: list }).expect(200)).body;
  return me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
}
const postId = (answer: { body: { posts: Array<{ id: string }> } }) => answer.body.posts[0]!.id;
async function send(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
  return publishPost(deps, id);
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
/** LinkedIn's posts with these words: each image's `altText`, in the post's order. */
const held = (text: string) => stand.posts.filter((post) => post.author === AUTHOR && post.commentary === text).map((post) => (post.images ?? []).map((image) => image.altText));

async function connect(person: TestPerson): Promise<string> {
  const started = (await person.agent.post('/api/social-accounts/linkedin/start').send({}).expect(200)).body;
  const page = await fetch(started.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  const landed = await person.agent.get(`${back.pathname}${back.search}`).expect(303);
  return new URL(landed.headers.location!, 'http://builtiz.test').searchParams.get('connected')!;
}

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startLinkedInStandIn();
  stand.addPerson('mayaC', 'Maya Chen');
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  const built = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, LINKEDIN_DEV_URL: stand.url, LINKEDIN_POSTING_CLIENT_ID: stand.clientId, LINKEDIN_POSTING_CLIENT_SECRET: stand.clientSecret });
  const linkedin = realConnectors({ linkedin: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url, unreadWaitMs: UNREAD_WAIT_MS } }).linkedin;
  networks = { ...built, connectors: { ...built.connectors, linkedin: { ...linkedin, rules: { ...linkedin.rules, publishWaitSeconds: PUBLISH_WAIT_SECONDS } } }, storage };
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks, storage });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${connectStarts} cascade`);
  stand.posts.length = 0;
  stand.images.clear();
  stand.creates = 0;
  stand.uploads = 0;
  stand.processingMs = 300;
  stand.imageReadsRefused = false;
  stand.failProcessing = 0;
  stand.uploadTokens.with = 0;
  stand.uploadTokens.without = 0;
  me = await api.person();
  accountId = await connect(me);
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await files.stop();
  await queue.stop();
  await handle.pool.end();
});

describe('images on LinkedIn', () => {
  it('one image goes as content.media with its description, once, after LinkedIn processed it', async () => {
    const answer = await scheduled('One picture', await images(1));
    expect(await send(postId(answer))).toBe('posted');
    expect(held('One picture')).toEqual([['Image 1']]);
    expect([stand.creates, stand.uploads]).toEqual([1, 1]);
    // "The upload call requires a valid OAuth token in the 'Authorization' header."
    expect(stand.uploadTokens).toEqual({ with: 1, without: 0 });
  });

  it('sends one animated GIF with its description after LinkedIn processes it', async () => {
    const gif = await animatedGif();
    const moving = { id: await stored(gif, 40, 40, 'image/gif'), description: 'Two colors' };
    const [still] = await images(1);
    const refused = await scheduled('Mixed GIF and still', [moving, still!]);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain('On LinkedIn, a GIF must be the only image. Nothing was scheduled.');
    expect([stand.creates, stand.uploads]).toEqual([0, 0]);

    const answer = await scheduled('An animation', [moving]);
    expect(answer.status).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect(held('An animation')).toEqual([['Two colors']]);
    expect([stand.creates, stand.uploads]).toEqual([1, 1]);
    expect([...stand.images.values()]).toMatchObject([{ bytes: gif.length, status: 'AVAILABLE', postId: stand.posts[0]!.id }]);
  });

  it('2 to 20 images go as content.multiImage, in the draft\'s order; an empty description sends no altText', async () => {
    const answer = await scheduled('Three pictures', await images(3, (at) => (at === 1 ? '' : `Image ${at + 1}`)));
    expect(await send(postId(answer))).toBe('posted');
    // No altText at all for the empty one, not an empty string.
    expect(held('Three pictures')).toEqual([['Image 1', undefined, 'Image 3']]);
    // A draft holds 10 images (slice 1), inside LinkedIn's 20.
    const ten = await scheduled('Ten pictures', await images(10));
    expect(await send(postId(ten))).toBe('posted');
    expect(held('Ten pictures')[0]).toHaveLength(10);
  });

  it('a description as long as a draft takes (4,000 characters, inside LinkedIn\'s 4,086) goes as it is', async () => {
    const [one] = await images(1);
    const answer = await scheduled('Long', [{ id: one!.id, description: 'd'.repeat(4000) }]);
    expect(await send(postId(answer))).toBe('posted');
    expect(held('Long')[0]![0]).toHaveLength(4000);
  });

  it('waits while LinkedIn processes the images, and posts once they are ready', async () => {
    // Longer than one read of each image's state (1 s apart), well inside the engine's wait.
    stand.processingMs = 1_500;
    const started = Date.now();
    const answer = await scheduled('Slow pictures', await images(2));
    expect(await send(postId(answer))).toBe('posted');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_500);
    expect([stand.creates, held('Slow pictures')]).toEqual([1, [['Image 1', 'Image 2']]]);
  });

  it('when LinkedIn will not let the sign-in read an image\'s state, it waits a fixed time and then posts', async () => {
    // LinkedIn: "tokens with only w_member_social permissions would be unable to perform a GET call for rest/images".
    stand.imageReadsRefused = true;
    stand.processingMs = UNREAD_WAIT_MS / 2;
    const answer = await scheduled('Unread pictures', await images(1));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, held('Unread pictures')]).toEqual([1, [['Image 1']]]);
  });

  it('reads refused and processing longer than the wait: LinkedIn refuses the post, nothing is posted, the next try posts once', async () => {
    // What real LinkedIn does with a post naming an image still processing is not documented; the stand-in refuses it.
    stand.imageReadsRefused = true;
    stand.processingMs = UNREAD_WAIT_MS * 10;
    const answer = await scheduled('Slow and unread', await images(1));
    expect(await send(postId(answer))).toBe('not_sent');
    expect(stand.posts).toHaveLength(0);
    stand.processingMs = 300;
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, held('Slow and unread')]).toEqual([2, [['Image 1']]]);
  }, 30_000);

  it('an image LinkedIn could not process fails the post, naming the image, and nothing is posted', async () => {
    stand.failProcessing = 1;
    const answer = await scheduled('Broken picture', await images(2));
    expect(await send(postId(answer))).toBe('failed');
    expect(await read(postId(answer))).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(stand.creates).toBe(0);
  });

  it('a wait that runs out sends nothing; the next try uploads again and posts once', async () => {
    stand.processingMs = PUBLISH_WAIT_SECONDS * 1_000 * 10;
    const answer = await scheduled('Never ready', await images(1));
    expect(await send(postId(answer))).toBe('not_sent');
    expect([stand.creates, stand.posts.length]).toEqual([0, 0]);
    // The network's own wait, ended: said as such, never as an unexpected error (which would be reported).
    expect((await handle.db.select({ lastError: posts.lastError }).from(posts).where(eq(posts.id, postId(answer))))[0]!.lastError).toBe('the network took too long to get the post ready');
    stand.processingMs = 300;
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, stand.uploads, held('Never ready')]).toEqual([1, 2, [['Image 1']]]);
  }, 30_000);

  it('a limit on an upload makes the post wait; a file LinkedIn refuses at the upload fails it: neither posts', async () => {
    const limited = await scheduled('Limited', await images(1));
    stand.failUploads(1, 429);
    expect(await send(postId(limited))).toBe('limited');
    const refused = await scheduled('Too big', await images(1));
    stand.failUploads(1, 413);
    expect(await send(postId(refused))).toBe('failed');
    expect(await read(postId(refused))).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(stand.posts).toHaveLength(0);
  });

  it('an image over 5 MB is made smaller for LinkedIn before it is uploaded', async () => {
    const big = await noise(1800).png().toBuffer();
    expect(big.length).toBeGreaterThan(5_000_000);
    const answer = await scheduled('Big picture', [{ id: await stored(big, 1800, 1800, 'image/png'), description: 'Big' }]);
    expect(await send(postId(answer))).toBe('posted');
    expect([...stand.images.values()][0]!.bytes).toBeLessThanOrEqual(5_000_000);
  });
  it('posts a link card without its optional picture when the ready picture disappears at create', async () => {
    const answer = await scheduled(`Read ${stand.pageUrl}`, []);
    stand.next('image_gone');
    expect(await send(postId(answer))).toBe('posted');
    expect(stand.creates).toBe(2);
    expect(stand.uploads).toBe(1);
    expect(stand.posts).toHaveLength(1);
    expect(stand.posts[0]).toMatchObject({
      commentary: `Read ${stand.pageUrl}`,
      article: { source: stand.pageUrl, title: 'A page about Builtiz', description: 'What the page says.' },
    });
    expect(stand.posts[0]!.article).not.toHaveProperty('thumbnail');
  });

});
