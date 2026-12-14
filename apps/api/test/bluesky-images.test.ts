import { randomUUID } from 'node:crypto';
import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { drafts, media, posts, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Images on Bluesky, from the draft to the record Bluesky stores: each image is uploaded before the create and the
 * post names it with its description and its shape, once. Against a stand-in in the shapes of Bluesky's schema
 * (app.bsky.embed.images, read 13 Dec 2026).
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let bluesky: BlueskyStandIn;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let deps: PublisherDeps;
let me: TestPerson;
let accountId: string;

const APP_PASSWORD = 'cana-ryap-ppas-swrd';
const noise = (side: number) => sharp(Buffer.from(Array.from({ length: side * side * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: side, height: side, channels: 3 } });
const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 220 } } }).jpeg().toBuffer();

/** A checked image of the person, stored as the convert job leaves it. */
async function stored(bytes: Buffer, width: number, height: number, contentType = 'image/jpeg'): Promise<string> {
  const storageKey = `images/${randomUUID()}.jpg`;
  const etag = await storage.put(storageKey, bytes, contentType);
  const [row] = await handle.db.insert(media).values({ accountId: me.accountId, contentType, bytes: bytes.length, width, height, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!.id;
}

/** A draft with these images, scheduled on the Bluesky account through the API. Answers the schedule call. */
async function scheduled(text: string, images: Array<{ id: string; description: string }>) {
  const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
  const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: images }).expect(200)).body;
  return me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
}
const postId = (answer: { body: { posts: Array<{ id: string }> } }) => answer.body.posts[0]!.id;
/** Makes the post due now and runs the publisher on it, as the worker does. */
async function send(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
  return publishPost(deps, id);
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
type Embed = { $type: string; images: Array<{ alt: string; image: { ref: { $link: string }; mimeType: string; size: number }; aspectRatio: { width: number; height: number } }> };
const embedOf = (at = 0) => bluesky.records[at]!.record.embed as Embed;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  bluesky = await startBlueskyStandIn();
  bluesky.addAccount('builder.test', APP_PASSWORD, 'Bea Builder');
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: bluesky.url }), storage };
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks, storage });
});
beforeEach(async () => {
  bluesky.records.length = 0;
  bluesky.creates = 0;
  bluesky.uploads = 0;
  bluesky.refreshes = 0;
  bluesky.blobs.clear();
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${serverApps} cascade`);
  me = await api.person();
  accountId = (await me.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD }).expect(200)).body.account.id;
});
afterAll(async () => {
  await api.close();
  await bluesky.close();
  await files.stop();
  await queue.stop();
  await handle.pool.end();
});

describe('a post with images on Bluesky', () => {
  it('goes out with images and no words: the record has empty text and the images', async () => {
    const one = await stored(await flat(80, 80), 80, 80);
    const answer = await scheduled('', [{ id: one, description: 'A chart' }]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([1, 1, 1]);
    expect(bluesky.records[0]!.record.text).toBe('');
    expect(embedOf().images.map((image) => image.alt)).toEqual(['A chart']);
  });

  it('goes out once, each image with its description and its shape, in the draft\'s order', async () => {
    const [wide, tall] = [await stored(await flat(120, 80), 120, 80), await stored(await flat(60, 90), 60, 90)];
    const answer = await scheduled(`Shipped today. ${bluesky.pageUrl}`, [
      { id: tall, description: 'A tall one' },
      { id: wide, description: '' },
    ]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([1, 2, 1]);
    const embed = embedOf();
    expect(embed.$type).toBe('app.bsky.embed.images');
    expect(embed.images.map((one) => [one.alt, one.aspectRatio, one.image.mimeType])).toEqual([
      ['A tall one', { width: 60, height: 90 }, 'image/jpeg'],
      ['', { width: 120, height: 80 }, 'image/jpeg'],
    ]);
    expect(embed.images.map((one) => one.image.ref.$link)).toEqual(['bafkrei1', 'bafkrei2']);
    // One embed per post on Bluesky: with images there is no link preview, and the link is still marked as a link.
    expect(JSON.stringify(bluesky.records[0]!.record.facets)).toContain('app.bsky.richtext.facet#link');
    expect((await me.agent.get(`/api/posts/${postId(answer)}`).expect(200)).body).toMatchObject({ state: 'posted', media: [{ id: tall }, { id: wide }] });
  });

  it('takes 4 images, no GIF, and a description of 2,000 characters: Schedule says so before anything is sent', async () => {
    const five = [];
    for (let i = 0; i < 5; i += 1) five.push({ id: await stored(await flat(50 + i, 50), 50 + i, 50), description: '' });
    // A draft with more images than Bluesky takes sends it the first 4.
    const most = await scheduled('Five images', five);
    expect(most.status, JSON.stringify(most.body)).toBe(201);
    expect(await send(postId(most))).toBe('posted');
    expect(embedOf().images).toHaveLength(4);

    const gif = await stored(await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).gif().toBuffer(), 10, 10, 'image/gif');
    const refusedGif = await scheduled('A GIF', [{ id: gif, description: '' }]);
    expect(refusedGif.status).toBe(400);
    const long = await scheduled('A long description', [{ id: five[0]!.id, description: 'a'.repeat(2001) }]);
    expect(long.status).toBe(400);
    const fits = await scheduled('A description that fits', [{ id: five[0]!.id, description: 'a'.repeat(2000) }]);
    expect(fits.status, JSON.stringify(fits.body)).toBe(201);
    expect(bluesky.creates).toBe(1);
  });

  it('an image over 2,000,000 bytes is made smaller for Bluesky, with the shape it then has', async () => {
    const side = 2400;
    const big = await sharp(await noise(side / 2).png().toBuffer()).resize(side, side, { kernel: 'nearest' }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
    expect(big.length).toBeGreaterThan(2_000_000);
    const answer = await scheduled('A big one', [{ id: await stored(big, side, side), description: 'Big' }]);
    expect(await send(postId(answer))).toBe('posted');
    const [sent] = embedOf().images;
    expect(sent!.image.size).toBeLessThanOrEqual(2_000_000);
    expect(sent!.image.size).toBe(bluesky.blobs.get(sent!.image.ref.$link)!.size);
    expect(sent!.aspectRatio.width).toBe(sent!.aspectRatio.height);
  });

  it('an upload Bluesky does not take in sends nothing; the next try uploads again and posts once', async () => {
    const second = await scheduled('Two more', [
      { id: await stored(await flat(42, 40), 42, 40), description: 'One' },
      { id: await stored(await flat(43, 40), 43, 40), description: 'Two' },
    ]);
    // The first try's first upload fails.
    bluesky.failUploads(1, 502);
    expect(await send(postId(second))).toBe('not_sent');
    expect([bluesky.creates, bluesky.records.length]).toEqual([0, 0]);
    expect(await send(postId(second))).toBe('posted');
    expect([bluesky.creates, bluesky.records.length]).toEqual([1, 1]);
    expect(embedOf().images.map((one) => one.alt)).toEqual(['One', 'Two']);
  });

  it('a limit on an upload makes the post wait, and a refused file fails it: neither posts', async () => {
    const limited = await scheduled('Limited', [{ id: await stored(await flat(40, 40), 40, 40), description: '' }]);
    bluesky.failUploads(1, 429);
    expect(await send(postId(limited))).toBe('limited');
    expect(await read(postId(limited))).toMatchObject({ status: 'scheduled', problem: 'limited' });
    const refused = await scheduled('Refused', [{ id: await stored(await flat(41, 40), 41, 40), description: '' }]);
    bluesky.failUploads(1, 400);
    expect(await send(postId(refused))).toBe('failed');
    expect(await read(postId(refused))).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(bluesky.creates).toBe(0);
  });

  it('a pass that ended before the upload is renewed once, and the post goes out with its images', async () => {
    const answer = await scheduled('After the pass ended', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    bluesky.expirePasses();
    expect(await send(postId(answer))).toBe('posted');
    expect([bluesky.refreshes, bluesky.creates, bluesky.records.length]).toEqual([1, 1, 1]);
    expect(embedOf().images).toHaveLength(1);
  });

  it('an upload Bluesky deleted before the create sends nothing; the next try uploads again and posts once', async () => {
    const answer = await scheduled('Deleted upload', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    bluesky.next('blob_gone');
    expect(await send(postId(answer))).toBe('not_sent');
    expect(await read(postId(answer))).toMatchObject({ status: 'scheduled' });
    expect(bluesky.records).toHaveLength(0);
    expect(await send(postId(answer))).toBe('posted');
    expect([bluesky.uploads, bluesky.records.length]).toEqual([2, 1]);
    expect(embedOf().images[0]!.image.ref.$link).toBe('bafkrei2');
  });

  it('a lost reply after the create is settled by the key: one post, with its images, and nothing sent again', async () => {
    const answer = await scheduled('Lost reply', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    bluesky.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    expect(await checkPost(deps, postId(answer))).toBe('posted');
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([1, 1, 1]);
    expect(embedOf().images).toHaveLength(1);
  });

  it('an image that changed in storage fails the post before Bluesky is called', async () => {
    const id = await stored(await flat(40, 40), 40, 40);
    const answer = await scheduled('Changed', [{ id, description: '' }]);
    const [row] = await handle.db.select().from(media).where(eq(media.id, id));
    files.bucket('files').set(row!.storageKey!, { body: await flat(44, 44), contentType: 'image/jpeg', etag: 'another-mark' });
    expect(await send(postId(answer))).toBe('failed');
    expect(await read(postId(answer))).toMatchObject({ problem: 'image_changed' });
    expect([bluesky.uploads, bluesky.creates]).toEqual([0, 0]);
    const shown = (await me.agent.get(`/api/posts/${postId(answer)}`).expect(200)).body;
    expect(shown).toMatchObject({ state: 'failed', problem: 'image_changed' });
  });
});
