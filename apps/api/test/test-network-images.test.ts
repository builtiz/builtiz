import { randomUUID } from 'node:crypto';
import { drafts, media, postMedia, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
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
 * Images on Builtiz's test network (a post with no social account): the post goes out once with its images, read
 * and checked by the same steps as on a real network, so a copy of Builtiz with no network connected can try an
 * image post from the draft to "posted".
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let test: FakeNetwork;
let deps: PublisherDeps;
let me: TestPerson;

const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 220 } } }).jpeg().toBuffer();

/** A checked image of the person, stored as the convert job leaves it. */
async function stored(width: number, height: number) {
  const bytes = await flat(width, height);
  const storageKey = `images/${randomUUID()}.jpg`;
  const etag = await storage.put(storageKey, bytes, 'image/jpeg');
  const [row] = await handle.db.insert(media).values({ accountId: me.accountId, contentType: 'image/jpeg', bytes: bytes.length, width, height, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!;
}

/** A draft with these images, scheduled through the API by a person with no social account: on the test network. */
async function scheduled(text: string, images: Array<{ id: string; description: string }>): Promise<string> {
  const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
  const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: images }).expect(200)).body;
  const answer = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: null });
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.posts[0].id;
}
/** Makes the post due now and runs the publisher on it, as the worker does. */
async function send(id: string, with_: PublisherDeps = deps) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
  return publishPost(with_, id);
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
const reads = () => files.calls.filter((line) => line.startsWith('GET ')).length;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), storage };
  api = await testApp(handle, queue, { networks, storage });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts} cascade`);
  files.calls.length = 0;
  test = new FakeNetwork();
  deps = { db: handle.db, network: networkRouter(handle.db, networks, test), queue };
  me = await api.person();
});
afterAll(async () => {
  await api.close();
  await files.stop();
  await queue.stop();
  await handle.pool.end();
});

describe('a post with images on the test network', () => {
  it('is posted once, with its images in the draft\'s order, each with its description', async () => {
    const [wide, tall, square] = [await stored(120, 80), await stored(60, 90), await stored(50, 50)];
    const id = await scheduled('Shipped today.', [
      { id: tall.id, description: 'A tall one' },
      { id: wide.id, description: '' },
      { id: square.id, description: 'A square' },
    ]);
    expect(await send(id)).toBe('posted');
    // A second delivery of the same job finds nothing to claim.
    expect(await publishPost(deps, id)).toBe('skipped');
    expect([test.calls, test.records(id)]).toEqual([1, 1]);
    // What the test network was given: the three files as stored, in order.
    expect(test.published[0]!.images).toEqual([
      { id: tall.id, description: 'A tall one', contentType: 'image/jpeg', bytes: tall.bytes },
      { id: wide.id, description: '', contentType: 'image/jpeg', bytes: wide.bytes },
      { id: square.id, description: 'A square', contentType: 'image/jpeg', bytes: square.bytes },
    ]);
    expect(reads()).toBe(3);
    // What the post keeps: the same images, in the same order.
    const kept = await handle.db.select().from(postMedia).where(eq(postMedia.postId, id)).orderBy(asc(postMedia.position));
    expect(kept.map((one) => [one.position, one.mediaId, one.description])).toEqual([
      [0, tall.id, 'A tall one'],
      [1, wide.id, ''],
      [2, square.id, 'A square'],
    ]);
    expect((await me.agent.get(`/api/posts/${id}`).expect(200)).body).toMatchObject({ state: 'posted', media: [{ id: tall.id }, { id: wide.id }, { id: square.id }] });
  });

  it('a post with no images goes out as before, and reads no file', async () => {
    const id = await scheduled('Words alone.', []);
    expect(await send(id)).toBe('posted');
    expect([test.calls, reads()]).toEqual([1, 0]);
    expect(test.published[0]!.images).toBeUndefined();
  });

  it('a file that changed in storage fails the post in words, and the test network is never called', async () => {
    const file = await stored(40, 40);
    const id = await scheduled('Changed', [{ id: file.id, description: '' }]);
    files.bucket('files').set(file.storageKey!, { body: await flat(44, 44), contentType: 'image/jpeg', etag: 'another-mark' });
    expect(await send(id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'image_changed' });
    expect(test.calls).toBe(0);
  });

  it('storage that cannot be read sends nothing; the next try posts once, with the image', async () => {
    const file = await stored(40, 40);
    const id = await scheduled('Later', [{ id: file.id, description: 'One' }]);
    files.failNext(/^GET /, 500, 3);
    expect(await send(id)).toBe('not_sent');
    expect(test.calls).toBe(0);
    expect(await send(id)).toBe('posted');
    expect([test.calls, test.records(id)]).toEqual([1, 1]);
    expect(test.published[0]!.images).toMatchObject([{ id: file.id, description: 'One' }]);
  });

  it('with no image storage set up, nothing is sent', async () => {
    const file = await stored(40, 40);
    const id = await scheduled('No storage', [{ id: file.id, description: '' }]);
    const bare: PublisherDeps = { ...deps, network: networkRouter(handle.db, { ...networks, storage: null }, test) };
    expect(await send(id, bare)).toBe('not_sent');
    expect(await read(id)).toMatchObject({ status: 'scheduled' });
    expect(test.calls).toBe(0);
  });
});
