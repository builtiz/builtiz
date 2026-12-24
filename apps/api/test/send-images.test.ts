import { randomUUID } from 'node:crypto';
import { connectors as realConnectors, type ImageRules } from '@builtiz/connectors';
import { FakeConnector, type FakeOptions } from '@builtiz/connectors/testing';
import { accounts, media, postMedia, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { fitImage } from '../src/media/send-media.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, seedPost, testDatabaseUrl, TEST_TOKEN_KEYS } from './helpers.js';

/**
 * A post with images goes out once (docs/architecture.md, "Images"): its files are read and compared with what was
 * checked before any call to the network, an upload happens before the post is armed, and an upload the network
 * keeps is used again by a retry while it is fresh. Proven on the fake network, whose shape every real one fills.
 */

let handle: DbHandle;
let queue: Queue;
let stand: StorageStandIn;
let storage: Storage;
let deps: PublisherDeps;
let fake: FakeConnector;

const TAKES: ImageRules = { max: 4, maxBytes: 1_000_000, descriptionMax: 1000, gif: 'no' };
const KEEPS: ImageRules = { ...TAKES, keptSeconds: 3600 };

async function connected(check: 'exact' | 'words' | 'none', options: FakeOptions, more: Partial<Networks> = {}, routerDb: typeof handle.db = handle.db) {
  fake = new FakeConnector(check, options);
  const routed: Networks = {
    keys: readTokenKeys(TEST_TOKEN_KEYS),
    offered: ['bluesky'],
    connectors: { ...realConnectors(), bluesky: fake },
    base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
    storage,
    ...more,
  };
  deps = { db: handle.db, network: networkRouter(routerDb, routed, new FakeNetwork()), queue };
  const [account] = await handle.db.insert(accounts).values({}).returning();
  const result = await saveConnection(handle.db, queue, routed, account!.id, 'bluesky', await fake.connect({ handle: 'fake.test' }));
  if (result.kind !== 'connected') throw new Error(result.kind);
  return result.row;
}

const noise = (side: number, channels: 3 | 4) => sharp(Buffer.from(Array.from({ length: side * side * channels }, () => Math.floor(Math.random() * 256))), { raw: { width: side, height: side, channels } });
/** A flat square, or with `busy` one with detail everywhere, as a photo has: random dots drawn four times larger. */
const picture = async (side = 40, busy = false) =>
  busy
    ? sharp(await noise(side / 4, 3).png().toBuffer()).resize(side, side).jpeg({ quality: 97 }).toBuffer()
    : sharp({ create: { width: side, height: side, channels: 3, background: { r: 200, g: 30, b: side % 255 } } }).jpeg().toBuffer();

/** A checked image of the account, stored as the convert job leaves it. */
async function stored(accountId: string, bytes: Buffer, contentType = 'image/jpeg', side = 40) {
  const storageKey = `images/${randomUUID()}.jpg`;
  const etag = await storage.put(storageKey, bytes, contentType);
  const [row] = await handle.db.insert(media).values({ accountId, contentType, bytes: bytes.length, width: side, height: side, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!;
}

/** A post due now with this many images on it. */
async function postWith(row: { id: string; accountId: string }, count: number, text = `words ${Math.random()}`) {
  const post = await seedPost(handle, { text, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' });
  const files = [];
  for (let position = 0; position < count; position += 1) {
    const file = await stored(row.accountId, await picture(40 + position));
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file.id, position, description: `Image ${position + 1}` });
    files.push(file);
  }
  return { id: post.id, text, files };
}

const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
const saved = (id: string) => handle.db.select().from(postMedia).where(eq(postMedia.postId, id)).orderBy(asc(postMedia.position));
const tries = (id: string) => handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id)).orderBy(asc(publishAttempts.claimedAt));
/** The next try, now: what the queue does when the wait is over. */
const again = async (id: string) => {
  await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
  return publishPost(deps, id);
};
const reads = () => stand.calls.filter((line) => line.startsWith('GET ')).length;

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

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startStorageStandIn();
  storage = createStorage({ endpoint: stand.url, bucket: 'files', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${media} cascade`);
  stand.calls.length = 0;
});
afterAll(async () => {
  await queue.stop();
  await stand.stop();
  await handle.pool.end();
});

describe('a post with images', () => {
  it('goes out once, with its images in order, each with its description', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 3);
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect(fake.creates).toBe(1);
    expect(fake.uploads.map((one) => [one.mediaId, one.description, one.bytes, one.contentType])).toEqual(post.files.map((file, at) => [file.id, `Image ${at + 1}`, file.bytes, 'image/jpeg']));
    expect(fake.posts[0]!.images).toEqual(['fake-media-1', 'fake-media-2', 'fake-media-3']);
  });

  it('an upload that fails sends nothing: the try was never armed, and the next try posts once', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 2);
    fake.uploadFailsOnce = true;
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect(fake.creates).toBe(0);
    expect((await tries(post.id)).map((one) => one.armedAt)).toEqual([null]);
    expect(await again(post.id)).toBe('posted');
    expect(fake.creates).toBe(1);
    expect(fake.posts[0]!.images).toHaveLength(2);
  });

  it('a file that changed in storage fails the post in words before any call to the network', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 2);
    const key = post.files[1]!.storageKey!;
    const other = await picture(41);
    stand.bucket('files').set(key, { body: other, contentType: 'image/jpeg', etag: 'another-mark' });
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'image_changed' });
    expect([fake.prepares, fake.uploads.length, fake.creates]).toEqual([0, 0, 0]);
  });

  it('a file with the same mark and another size fails it too', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 1);
    await handle.db.update(media).set({ bytes: post.files[0]!.bytes! + 1 }).where(eq(media.id, post.files[0]!.id));
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ problem: 'image_changed' });
    expect(fake.prepares).toBe(0);
  });

  it('a file gone from storage, or deleted here, fails it the same way', async () => {
    const row = await connected('exact', { images: TAKES });
    const gone = await postWith(row, 1);
    stand.bucket('files').delete(gone.files[0]!.storageKey!);
    expect(await publishPost(deps, gone.id)).toBe('failed');
    expect(await read(gone.id)).toMatchObject({ problem: 'image_changed' });
    const deleted = await postWith(row, 1);
    await handle.db.update(media).set({ deletedAt: sql`now()` }).where(eq(media.id, deleted.files[0]!.id));
    expect(await publishPost(deps, deleted.id)).toBe('failed');
    expect(await read(deleted.id)).toMatchObject({ problem: 'image_changed' });
    expect([fake.prepares, fake.creates]).toEqual([0, 0]);
  });

  it('storage that cannot be read sends nothing, and the post is tried again', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 1);
    stand.failNext(/^GET /, 500, 3);
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect(fake.prepares).toBe(0);
    expect(await again(post.id)).toBe('posted');
    expect(fake.creates).toBe(1);
  });

  it('a wrong bucket name is not "the file is gone": nothing is sent, and the post is tried again', async () => {
    const wrong = createStorage({ endpoint: stand.url, bucket: 'no-such-bucket', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
    const row = await connected('exact', { images: TAKES }, { storage: wrong });
    const post = await postWith(row, 1);
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect(await read(post.id)).toMatchObject({ status: 'scheduled' });
    expect(fake.prepares).toBe(0);
  });

  it('an image that cannot be made small enough for the network fails the post with its own problem, so the person is told to use a smaller one', async () => {
    // No picture fits in 50 bytes, however small it is made.
    const row = await connected('exact', { images: { ...TAKES, maxBytes: 50 } });
    const post = await seedPost(handle, { text: 'too large', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' });
    const file = await stored(row.accountId, await picture(64, true), 'image/jpeg', 64);
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file.id, position: 0, description: '' });
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'image_too_large' });
    expect(fake.prepares).toBe(0);
  });

  it('a checked file that cannot be opened fails the post, since trying again would not help', async () => {
    const row = await connected('exact', { images: { ...TAKES, maxBytes: 500 } });
    const post = await seedPost(handle, { text: 'broken', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' });
    const file = await stored(row.accountId, Buffer.alloc(2000, 7));
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file.id, position: 0, description: '' });
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ problem: 'image_changed' });
    expect(fake.prepares).toBe(0);
  });

  it('with no image storage set up, nothing is sent', async () => {
    const row = await connected('exact', { images: TAKES }, { storage: null });
    const post = await postWith(row, 1);
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect([fake.prepares, fake.creates]).toEqual([0, 0]);
  });

  it('never goes to a network Builtiz sends no images to, even if a row got that far', async () => {
    const row = await connected('exact', {});
    const post = await postWith(row, 1);
    expect(await publishPost(deps, post.id)).toBe('failed');
    // Builtiz's own rule, not the network's refusal: said as such.
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'images_not_taken' });
    expect([fake.prepares, fake.creates, reads()]).toEqual([0, 0, 0]);
  });

  it('never goes with more images than the network takes, even if a row got that far', async () => {
    const row = await connected('exact', { images: { ...TAKES, max: 1 } });
    const post = await postWith(row, 2);
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'images_not_taken' });
    expect([fake.prepares, fake.creates]).toEqual([0, 0]);
  });

  it('with more images than the network takes, nothing is sent', async () => {
    const row = await connected('exact', { images: { ...TAKES, max: 1 } });
    const post = await postWith(row, 2);
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect([fake.prepares, fake.creates]).toEqual([0, 0]);
  });

  it('an image over the network\'s size is made smaller to fit, and the stored file stays as it was', async () => {
    const big = await picture(900, true);
    const most = Math.floor(big.length * 0.6);
    const row = await connected('exact', { images: { ...TAKES, maxBytes: most } });
    const post = await seedPost(handle, { text: 'big', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' });
    const file = await stored(row.accountId, big, 'image/jpeg', 900);
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file.id, position: 0, description: '' });
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect(fake.uploads[0]!.bytes).toBeLessThanOrEqual(most);
    expect(fake.uploads[0]!.bytes).toBeGreaterThan(0);
    expect(stand.bucket('files').get(file.storageKey!)!.body.length).toBe(big.length);
  });

  it('a post that is already on the network reads no file and uploads nothing', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 2);
    fake.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(fake.uploads).toHaveLength(2);
    const before = reads();
    // Put back to be sent again, as a try that was taken back is.
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, post.id));
    expect(await publishPost(deps, post.id)).toBe('posted');
    expect([fake.creates, fake.uploads.length, reads()]).toEqual([1, 2, before]);
  });

  it('an upload runs on the job\'s clock, not on the 30 seconds the extras get', async () => {
    const row = await connected('exact', { images: TAKES }, { prepareMs: 20 });
    const post = await postWith(row, 1);
    const job = new AbortController();
    expect(await publishPost(deps, post.id, job.signal)).toBe('posted');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(fake.lastSignals.extras!.aborted).toBe(true);
    expect(fake.lastSignals.uploads).toBeDefined();
    expect(fake.lastSignals.uploads!.aborted).toBe(false);
  });
});

describe('the clocks and the sign-in', () => {
  it('images that take longer than they may send nothing: the try is never armed, and the next one posts once', async () => {
    const row = await connected('exact', { images: TAKES, uploadMs: 150 }, { imagesMs: 60 });
    const post = await postWith(row, 2);
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect(fake.creates).toBe(0);
    expect((await tries(post.id)).map((one) => one.armedAt)).toEqual([null]);
    const quick = await connected('exact', { images: TAKES });
    const next = await postWith(quick, 2);
    expect(await publishPost(deps, next.id)).toBe('posted');
  });

  it('a sign-in the network refuses at an upload marks the account, so the person is told to reconnect', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 1);
    fake.nextPrepare('takedown');
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(await read(post.id)).toMatchObject({ status: 'on_hold', problem: 'account_cannot_post' });
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, row.id));
    expect(account).toMatchObject({ status: 'needs_reconnecting', problem: 'account_cannot_post' });
    expect(fake.creates).toBe(0);
  });
});

describe('an upload the network keeps', () => {
  it('is saved before the create and used again by the next try: no image is uploaded twice', async () => {
    const row = await connected('exact', { images: KEEPS });
    const post = await postWith(row, 2);
    fake.next('not_sent');
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect((await saved(post.id)).map((one) => [one.networkMediaId, one.networkMediaSavedAt !== null])).toEqual([
      ['fake-media-1', true],
      ['fake-media-2', true],
    ]);
    const before = reads();
    expect(await again(post.id)).toBe('posted');
    expect([fake.uploads.length, fake.creates, reads()]).toEqual([2, 2, before]);
    expect(fake.posts).toHaveLength(1);
    expect(fake.posts[0]!.images).toEqual(['fake-media-1', 'fake-media-2']);
  });

  it('a lost reply after the uploads is settled by the check: one post, with its images', async () => {
    const row = await connected('exact', { images: KEEPS });
    const post = await postWith(row, 2);
    fake.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect([fake.creates, fake.uploads.length, fake.posts.length]).toEqual([1, 2, 1]);
  });

  it('is uploaded again once it is older than the network keeps it, and only that one', async () => {
    const row = await connected('exact', { images: KEEPS });
    const post = await postWith(row, 2);
    fake.next('not_sent');
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    await handle.db.update(postMedia).set({ networkMediaSavedAt: sql`now() - interval '61 minutes'` }).where(sql`${postMedia.postId} = ${post.id} and ${postMedia.position} = 0`);
    expect(await again(post.id)).toBe('posted');
    expect(fake.uploads.map((one) => one.mediaId)).toEqual([post.files[0]!.id, post.files[1]!.id, post.files[0]!.id]);
    expect(fake.posts[0]!.images).toEqual(['fake-media-3', 'fake-media-2']);
  });

  it('a create refused for an upload the network forgot sends nothing; the next try uploads once more and posts once', async () => {
    const row = await connected('exact', { images: KEEPS });
    const post = await postWith(row, 2);
    fake.next('stale_media');
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect(await read(post.id)).toMatchObject({ status: 'scheduled' });
    expect((await saved(post.id)).map((one) => [one.networkMediaId, one.networkMediaSavedAt])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(await again(post.id)).toBe('posted');
    expect([fake.uploads.length, fake.posts.length]).toEqual([4, 1]);
    expect(fake.posts[0]!.images).toEqual(['fake-media-3', 'fake-media-4']);
  });

  it('keeps a stale-image cleanup database failure private and leaves the post safe to retry', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example stale-image-query@example.test';
    const broken = failMatchingUpdate(
      handle.db,
      postMedia,
      (values) => values.networkMediaId === null && values.networkMediaSavedAt === null,
      privateDetail,
    );
    const row = await connected('exact', { images: KEEPS }, {}, broken);
    const post = await postWith(row, 2);
    fake.next('stale_media');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps, post.id)).toBe('not_sent');
      expect(await read(post.id)).toMatchObject({ status: 'scheduled' });
      expect((await saved(post.id)).every((one) => one.networkMediaId !== null)).toBe(true);
      const written = errors.mock.calls.flat().join(' ');
      expect(written).toContain(`[publish] ${post.id}: the saved uploads were not forgotten; private details omitted`);
      expect(written).not.toContain(privateDetail);
    } finally {
      errors.mockRestore();
    }
  });

  it('where the network states no time, nothing is saved and every try uploads again', async () => {
    const row = await connected('exact', { images: TAKES });
    const post = await postWith(row, 1);
    fake.next('not_sent');
    expect(await publishPost(deps, post.id)).toBe('not_sent');
    expect((await saved(post.id))[0]).toMatchObject({ networkMediaId: null, networkMediaSavedAt: null });
    expect(await again(post.id)).toBe('posted');
    expect([fake.uploads.length, fake.posts.length]).toEqual([2, 1]);
  });
});

describe('reading a post back by its words', () => {
  it('takes one as ours only when it has as many images', async () => {
    const row = await connected('words', { images: TAKES });
    const post = await postWith(row, 2, 'Shipped today.');
    // The person posted the same words by hand, with no image.
    fake.postedByHand('Shipped today.', new Date());
    fake.next('unknown_unsent');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(fake.lastLookup).toBeUndefined();
    await checkPost(deps, post.id);
    expect(fake.lastLookup).toMatchObject({ text: 'Shipped today.', imageCount: 2 });
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
  });

  it('and finds ours among them', async () => {
    const row = await connected('words', { images: TAKES });
    const post = await postWith(row, 2, 'Shipped today.');
    fake.postedByHand('Shipped today.', new Date());
    fake.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect((await read(post.id)).externalId).toBe(`fake:${(await read(post.id)).postKey}`);
  });
});

describe('making an image fit', () => {
  it('leaves one within the size alone', async () => {
    const bytes = await picture(60);
    const image = { bytes, contentType: 'image/jpeg', width: 60, height: 60 };
    expect(await fitImage(image, bytes.length)).toBe(image);
  });

  it('turns a see-through PNG over the size into a JPEG that fits', async () => {
    const side = 700;
    const png = await sharp(await noise(side / 4, 4).png().toBuffer()).resize(side, side).png().toBuffer();
    const most = Math.floor(png.length / 4);
    const fitted = await fitImage({ bytes: png, contentType: 'image/png', width: side, height: side }, most);
    expect(fitted).toMatchObject({ contentType: 'image/jpeg' });
    expect(fitted!.bytes.length).toBeLessThanOrEqual(most);
    expect((await sharp(fitted!.bytes).metadata()).width).toBe(fitted!.width);
  });

  it('gives a shape the network does not take white bars to the nearest one it does, keeping the whole picture (Instagram)', async () => {
    const rules = realConnectors({}).instagram.rules.images!;
    const make = async (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
    // A tall phone screenshot, 9:16: bars left and right to 4:5.
    const tall = await fitImage({ bytes: await make(900, 1600), contentType: 'image/jpeg', width: 900, height: 1600 }, rules.maxBytes, rules.fit);
    expect(tall).toMatchObject({ contentType: 'image/jpeg', height: 1440, width: Math.ceil(1440 * 0.8) });
    const pixels = await sharp(tall!.bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => Array.from(pixels.data.subarray((y * pixels.info.width + x) * 3, (y * pixels.info.width + x) * 3 + 3));
    expect(at(2, 700).every((value) => value > 240)).toBe(true);
    expect(at(Math.floor(pixels.info.width / 2), 700)[0]).toBeGreaterThan(200);
    expect(at(Math.floor(pixels.info.width / 2), 700)[1]).toBeLessThan(60);
    // A wide banner, 3:1: bars above and below to 1.91:1; its longest side stays.
    const wide = await fitImage({ bytes: await make(1200, 400), contentType: 'image/jpeg', width: 1200, height: 400 }, rules.maxBytes, rules.fit);
    expect(wide).toMatchObject({ width: 1200, height: Math.ceil(1200 / 1.91) });
    // Exactly 1.91:1 in its stored size, just past it once resized to 1200 (628.3 rounds to 628): bars, never a shape
    // Instagram refuses.
    const edge = await fitImage({ bytes: await make(1910, 1000), contentType: 'image/jpeg', width: 1910, height: 1000 }, rules.maxBytes, { ...rules.fit!, maxSide: 1200 });
    expect(edge!.width / edge!.height).toBeLessThanOrEqual(1.91);
    // A square within the size and shape goes as it is.
    const square = { bytes: await make(1000, 1000), contentType: 'image/jpeg', width: 1000, height: 1000 };
    expect(await fitImage(square, rules.maxBytes, rules.fit)).toBe(square);
  });

  it('answers nothing for a GIF over the size, and for a picture that fits at no step', async () => {
    expect(await fitImage({ bytes: Buffer.alloc(2000), contentType: 'image/gif', width: 10, height: 10 }, 1000)).toBeNull();
    expect(await fitImage({ bytes: await picture(900, true), contentType: 'image/jpeg', width: 900, height: 900 }, 2000)).toBeNull();
  });
});
