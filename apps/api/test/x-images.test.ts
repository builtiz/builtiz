import { randomUUID } from 'node:crypto';
import { startXStandIn, type XStandIn } from '@builtiz/connectors/testing';
import { connectStarts, drafts, heldNetworks, media, postMedia, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { RULES } from '@builtiz/connectors/rules';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Images on X, from the draft to the post X stores: each image goes up by `POST /2/media/upload` (one request,
 * `tweet_image` or `tweet_gif`), its description by `POST /2/media/metadata` only when it has one ($0.005 a call), a
 * GIF is waited for while X processes it, and the post names them in `media.media_ids`. Against a stand-in X in the
 * shapes read from X's media and post pages (docs/research/2026-12-14-media-and-networks/slice-2-images-gaps.md).
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: XStandIn;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let deps: PublisherDeps;
let me: TestPerson;
let accountId: string;
const AUTHOR = '1001';

const flat = (width: number, height: number, shade = 120) => sharp({ create: { width, height, channels: 3, background: { r: 20, g: shade, b: 220 } } }).jpeg().toBuffer();
const moving = async () => {
  const frame = (colour: string) => sharp({ create: { width: 40, height: 40, channels: 3, background: colour } }).raw().toBuffer();
  return sharp(Buffer.concat([await frame('#ff0000'), await frame('#0000ff')]), { raw: { width: 40, height: 80, channels: 3, pageHeight: 40 } }).gif({ loop: 0 }).toBuffer();
};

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
async function gif(description = 'A moving square') {
  return [{ id: await stored(await moving(), 40, 40, 'image/gif'), description }];
}
async function scheduled(text: string, list: Array<{ id: string; description: string }>) {
  const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
  const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: list }).expect(200)).body;
  return me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
}
const postId = (answer: { status: number; body: { posts?: Array<{ id: string }> } }) => {
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.posts![0]!.id;
};
async function send(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
  return publishPost(deps, id);
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
/** X's posts with these words: each image's alt text, in the post's order ('' where none was sent). */
const held = (text: string) => stand.posts.filter((post) => post.authorId === AUTHOR && post.text === text).map((post) => (post.mediaIds ?? []).map((id) => stand.media.get(id)?.altText ?? ''));

async function connect(person: TestPerson): Promise<string> {
  const started = (await person.agent.post('/api/social-accounts/x/start').send({}).expect(200)).body;
  const page = await fetch(started.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  const landed = await person.agent.get(`${back.pathname}${back.search}`).expect(303);
  return new URL(landed.headers.location!, 'http://builtiz.test').searchParams.get('connected')!;
}

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startXStandIn();
  stand.addPerson(AUTHOR, 'maya_builds', 'Maya Chen');
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  // As the hosted copy: X's caps on.
  networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, X_DEV_URL: stand.url, X_POSTING_CLIENT_ID: stand.clientId, X_POSTING_CLIENT_SECRET: stand.clientSecret, X_POST_CAPS: 'on' }), storage };
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks, storage });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${connectStarts}, ${heldNetworks} cascade`);
  stand.posts.length = 0;
  stand.media.clear();
  stand.creates = 0;
  stand.uploads = 0;
  stand.metadataCalls = 0;
  stand.processingMs = 300;
  stand.failProcessing = 0;
  stand.mediaLinkInText = true;
  stand.listLagMs = 0;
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

describe('images on X', () => {
  it('one image: uploaded, its description sent as alt text, then the post names it, once', async () => {
    const id = postId(await scheduled('One picture', await images(1)));
    expect(await send(id)).toBe('posted');
    expect(held('One picture')).toEqual([['Image 1']]);
    expect([stand.creates, stand.uploads, stand.metadataCalls]).toEqual([1, 1, 1]);
  });

  it('up to 4 images, in the draft\'s order; an image with no description costs no alt-text call', async () => {
    const id = postId(await scheduled('Four pictures', await images(4, (at) => (at === 2 ? '' : `Image ${at + 1}`))));
    expect(await send(id)).toBe('posted');
    expect(held('Four pictures')).toEqual([['Image 1', 'Image 2', '', 'Image 4']]);
    // Alt text is billed ($0.005 a call): none for the empty one.
    expect([stand.uploads, stand.metadataCalls]).toEqual([4, 3]);
  });

  it('a draft of 5 images sends X its first 4', async () => {
    const id = postId(await scheduled('Five pictures', await images(5)));
    expect(await send(id)).toBe('posted');
    expect(held('Five pictures')).toEqual([['Image 1', 'Image 2', 'Image 3', 'Image 4']]);
  });

  it('a description longer than X takes (1,000) is refused at Schedule, and nothing is sent', async () => {
    const [one] = await images(1);
    const refused = await scheduled('Long', [{ id: one!.id, description: 'd'.repeat(1001) }]);
    expect(refused.status).toBe(400);
    expect(stand.uploads).toBe(0);
  });

  it('a GIF goes as tweet_gif and is waited for while X processes it, then posts once', async () => {
    stand.processingMs = 2_500;
    const started = Date.now();
    const id = postId(await scheduled('A moving picture', await gif()));
    expect(await send(id)).toBe('posted');
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_500);
    expect([...stand.media.values()].map((one) => one.category)).toEqual(['tweet_gif']);
    expect([stand.creates, held('A moving picture')]).toEqual([1, [['A moving square']]]);
  });

  it('a GIF X could not process fails the post, and nothing is posted', async () => {
    stand.failProcessing = 1;
    const id = postId(await scheduled('A broken GIF', await gif()));
    expect(await send(id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(stand.creates).toBe(0);
  });

  it('while a GIF is processed, X limiting the state reads makes the post wait, and nothing is posted', async () => {
    stand.processingMs = 2_000;
    const id = postId(await scheduled('A limited wait', await gif()));
    stand.failStatusReads(1, 429);
    expect(await send(id)).toBe('limited');
    expect(await read(id)).toMatchObject({ status: 'scheduled' });
    expect(stand.creates).toBe(0);
  });

  it('while a GIF is processed, X not knowing the upload (400, 404) or the pass ending (401) sends nothing: tried again later', async () => {
    for (const status of [400, 404, 401]) {
      stand.processingMs = 2_000;
      const id = postId(await scheduled(`Unknown upload ${status}`, await gif()));
      stand.failStatusReads(1, status);
      expect(await send(id), String(status)).toBe('not_sent');
      expect(await read(id), String(status)).toMatchObject({ status: 'scheduled' });
    }
    expect(stand.creates).toBe(0);
  });

  it('X failing every state read until the wait clock ends sends nothing: tried again later', async () => {
    const rules = RULES.x as { publishWaitSeconds?: number };
    const kept = rules.publishWaitSeconds;
    rules.publishWaitSeconds = 2;
    try {
      // The GIF is ready at once: only X's 503s keep the wait going.
      stand.processingMs = 0;
      const id = postId(await scheduled('A wait that never ends', await gif()));
      stand.failStatusReads(100, 503);
      const started = Date.now();
      expect(await send(id)).toBe('not_sent');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(await read(id)).toMatchObject({ status: 'scheduled' });
      expect(stand.creates).toBe(0);
    } finally {
      rules.publishWaitSeconds = kept;
    }
  });

  it('an image uploaded well whose description X limits makes the post wait; one X refuses fails the post: neither posts', async () => {
    const limited = postId(await scheduled('Description limited', await images(1)));
    stand.failMetadata(1, 429);
    expect(await send(limited)).toBe('limited');
    const refused = postId(await scheduled('Description refused', await images(1)));
    stand.failMetadata(1, 400);
    expect(await send(refused)).toBe('failed');
    expect(await read(refused)).toMatchObject({ status: 'failed', problem: 'refused' });
    expect([stand.uploads, stand.metadataCalls, stand.creates]).toEqual([2, 2, 0]);
  });

  it('a lost answer to the description call sends nothing: tried again later, and the post goes once', async () => {
    const id = postId(await scheduled('Description lost', await images(1)));
    stand.failMetadata(1, 500);
    expect(await send(id)).toBe('not_sent');
    expect(stand.creates).toBe(0);
    expect(await send(id)).toBe('posted');
    expect([stand.creates, held('Description lost')]).toEqual([1, [['Image 1']]]);
  });

  it('an upload X limits makes the post wait; one it refuses fails the post: neither posts', async () => {
    const limited = postId(await scheduled('Limited', await images(1)));
    stand.failUploads(1, 429);
    expect(await send(limited)).toBe('limited');
    const refused = postId(await scheduled('Refused', await images(1)));
    stand.failUploads(1, 400);
    expect(await send(refused)).toBe('failed');
    expect(await read(refused)).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(stand.posts).toHaveLength(0);
  });

  it('"Your media IDs are invalid." fails the post: X gives it for a gone, too large or unready upload alike, so it is not tried again', async () => {
    const id = postId(await scheduled('Invalid media', await images(1)));
    stand.next('media_invalid');
    expect(await send(id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'refused' });
    expect([stand.creates, stand.posts.length]).toEqual([1, 0]);
  });

  it('a lost reply is read back by the words and the number of images, with the media link X adds to the text', async () => {
    const id = postId(await scheduled('Lost picture', await images(2)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('posted');
    expect(await read(id)).toMatchObject({ status: 'posted' });
    expect([stand.creates, stand.posts.length]).toEqual([1, 1]);
  });

  it('X\'s media link never stands in for a link of ours: a post by hand without our link is not taken as ours', async () => {
    const id = postId(await scheduled('Ship day https://x.dev', await images(1)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    // Ours never reached X; the person posted the words without the link, with one image (listed with X's media link).
    stand.posts.splice(0);
    stand.postByHand(AUTHOR, 'Ship day', new Date(), ['1']);
    expect(await checkPost(deps, id)).not.toBe('posted');
    expect(await read(id)).not.toMatchObject({ status: 'posted' });
    // Where X lists no media link, one t.co cannot say whose link it is: the person is asked, never told it posted.
    stand.mediaLinkInText = false;
    const other = postId(await scheduled('Launch https://x.dev', await images(1)));
    stand.next('lost_reply');
    expect(await send(other)).toBe('unconfirmed');
    expect(await checkPost(deps, other)).toBe('skipped');
    expect(await read(other)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });

  it('our own link and X\'s media link after it: read back as ours', async () => {
    const id = postId(await scheduled('Ship day https://x.dev', await images(1)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('posted');
  });

  it('the same words with another number of images go to the person: an image may have been removed on X', async () => {
    const id = postId(await scheduled('Two or one', await images(2)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    // The post X holds lost an image since (as a person can edit a post's media on X).
    const post = stand.posts.find((one) => one.text === 'Two or one')!;
    post.mediaIds = post.mediaIds!.slice(0, 1);
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('images and no words, and X now holds fewer: the person is asked, never told it was not sent', async () => {
    const id = postId(await scheduled('', await images(2)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    // An image removed on X since: "not found" here would let Schedule again post it a second time.
    const post = stand.posts.find((one) => (one.mediaIds ?? []).length === 2)!;
    post.mediaIds = post.mediaIds!.slice(0, 1);
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('images and no words, listed by X with its media link but no images (withheld): the person is asked, never told it was not sent', async () => {
    const id = postId(await scheduled('', await images(1)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    stand.posts.find((one) => (one.mediaIds ?? []).length === 1)!.attachmentsHidden = true;
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('a lost reply of a post with images and no words, listed with no words, no images and no media link, is never "not there"', async () => {
    const id = postId(await scheduled('', await images(1)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    // An X post with no words can only be a post of images: one listed empty may be ours with its images withheld.
    stand.posts.find((one) => (one.mediaIds ?? []).length === 1)!.attachmentsHidden = true;
    stand.mediaLinkInText = false;
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('a lost reply of a post with images and no words is never matched to another such post: the person is asked', async () => {
    stand.postByHand(AUTHOR, '', new Date(), ['1']);
    const id = postId(await scheduled('', await images(1)));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('the worst case, measured: 4 images over 5 MB each are made smaller, uploaded and described well inside the 150-second clock', async () => {
    const list: Array<{ id: string; description: string }> = [];
    for (let at = 0; at < 4; at += 1) {
      const big = await sharp(Buffer.from(Array.from({ length: 1800 * 1800 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 1800, height: 1800, channels: 3 } }).png().toBuffer();
      list.push({ id: await stored(big, 1800, 1800, 'image/png'), description: 'd'.repeat(1000) });
    }
    const id = postId(await scheduled('Worst case', list));
    const started = Date.now();
    expect(await send(id)).toBe('posted');
    const took = Date.now() - started;
    expect(took).toBeLessThan(30_000);
    expect([stand.uploads, stand.metadataCalls, stand.creates]).toEqual([4, 4, 1]);
  }, 120_000);

  it('an image over 5 MB is made smaller for X before it is uploaded', async () => {
    const noise = sharp(Buffer.from(Array.from({ length: 1800 * 1800 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 1800, height: 1800, channels: 3 } });
    const big = await noise.png().toBuffer();
    expect(big.length).toBeGreaterThan(5_000_000);
    const id = postId(await scheduled('Big picture', [{ id: await stored(big, 1800, 1800, 'image/png'), description: 'Big' }]));
    expect(await send(id)).toBe('posted');
    expect([...stand.media.values()][0]!.bytes).toBeLessThanOrEqual(5_000_000);
  });
});

// Until X's price for a post with images is read, X counts it as a post with a link (coordinator's call, 14 Dec 2026,
// founder confirmed 14 Dec): the 25 a month without a plan, and a plan's posts with links.
describe('an X post with images counts as a post with a link', () => {
  let seeded = 0;
  beforeEach(() => {
    seeded = 0;
  });
  /** `n` posts with one image each and no link, scheduled on the account this month, one a day from the day after tomorrow (no day is full). */
  async function used(n: number) {
    const file = await stored(await flat(10, 10), 10, 10);
    for (let at = 0; at < n; at += 1) {
      const [other] = await handle.db.insert(drafts).values({ accountId: me.accountId }).returning();
      const [made] = await handle.db.insert(posts).values({ accountId: me.accountId, draftId: other!.id, text: `photo ${at}`, publishAt: new Date(Date.now() + (2 + (seeded += 1)) * 86_400_000), socialAccountId: accountId, network: 'x', status: 'scheduled' }).returning();
      await handle.db.insert(postMedia).values({ postId: made!.id, mediaId: file, position: 0 });
    }
  }
  const sent = (draftId: string, revision: number, text: string) => me.agent.post(`/api/drafts/${draftId}/schedule-check`).send({ places: [{ socialAccountId: accountId, text }], publishAt: new Date(Date.now() + 3_600_000).toISOString() });

  it('with 25 used, Schedule leaves out a post with images and no link, saying to post it without them; words alone still go', async () => {
    await used(25);
    const refused = await scheduled('One more photo', await images(1));
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain('You have no X posts with links or images left until');
    expect(refused.body.message).toContain('Post it on X without images');
    expect(refused.body.message).not.toContain('Remove the link');
    const both = await scheduled('See https://builtiz.com', await images(1));
    expect(both.status).toBe(400);
    expect(both.body.message).toContain('You have no X posts with links or images left until');
    expect(both.body.message).toContain('Remove the link and post it on X without images');
    const draft = (await me.agent.post('/api/drafts').send({ text: 'Words alone' }).expect(201)).body;
    await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] }).expect(201);
  });

  it('the check before the press reads the draft\'s images as Schedule does', async () => {
    await used(24);
    const draft = (await me.agent.post('/api/drafts').send({ text: 'A photo' }).expect(201)).body;
    const pictured = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: await images(1) }).expect(200)).body;
    expect((await sent(draft.id, pictured.revision, 'A photo').expect(200)).body.places[0]).toMatchObject({ leftOut: null, uses: { kind: 'link_posts', used: 25, of: 25 } });
    await used(1);
    expect((await sent(draft.id, pictured.revision, 'A photo').expect(200)).body.places[0]).toMatchObject({ leftOut: { problem: 'allowance_used', images: 'alone' } });
    // The screen says what goes there, as it says the words: "Post on X without images" fits before it is saved.
    const ask = (imageCount: unknown) => me.agent.post(`/api/drafts/${draft.id}/schedule-check`).send({ places: [{ socialAccountId: accountId, text: 'A photo', imageCount }], publishAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect((await ask(0).expect(200)).body.places[0]).toMatchObject({ leftOut: null, uses: null });
    expect((await ask(1).expect(200)).body.places[0]).toMatchObject({ leftOut: { images: 'alone' } });
    for (const wrong of [-1, 1.5, 21, '1']) await ask(wrong).expect(400);
  });

  it('Update post for the whole draft that adds an image to a waiting post, with 25 used, is refused and changes nothing', async () => {
    const draft = (await me.agent.post('/api/drafts').send({ text: 'Words first' }).expect(201)).body;
    const [post] = (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] }).expect(201)).body.posts;
    await used(25);
    const pictured = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: await images(1) }).expect(200)).body;
    const refused = await me.agent.post(`/api/drafts/${draft.id}/update`).send({ revision: pictured.revision });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.message).toContain('X posts with links or images');
    expect(refused.body.message).toContain('Post it on X without images');
    expect(await handle.db.select().from(postMedia).where(eq(postMedia.postId, post.id))).toHaveLength(0);
  });

  it('Update post that adds an image to a waiting post, with 25 used, is refused and changes nothing', async () => {
    const draft = (await me.agent.post('/api/drafts').send({ text: 'Words first' }).expect(201)).body;
    const [post] = (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] }).expect(201)).body.posts;
    await used(25);
    const pictured = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: await images(1) }).expect(200)).body;
    const refused = await me.agent.post(`/api/posts/${post.id}/update`).send({ revision: pictured.revision });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.message).toContain('X posts with links or images');
    expect(refused.body.message).toContain('Post it on X without images');
    expect(await handle.db.select().from(postMedia).where(eq(postMedia.postId, post.id))).toHaveLength(0);
  });
});

// Coordinator's call, 14 Dec 2026, founder confirmed 14 Dec: X with images is read once more before a post that failed as
// not found is replaced (`readAgainBeforeNewPost: 'with_images'`), as Mastodon is: a post of images may be listed late.
describe('a post with images that failed as not found on X', () => {
  async function failedAsNotFound(text: string, list: Array<{ id: string; description: string }>) {
    const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
    const saved = list.length > 0 ? (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: list }).expect(200)).body : draft;
    const id = postId(await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] }));
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    // X has it, but does not list it yet: the read finds nothing.
    const late = stand.posts.splice(0);
    expect(await checkPost(deps, id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [id]);
    const again = async () => {
      const now = (await me.agent.get(`/api/drafts/${draft.id}`)).body;
      return me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: now.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
    };
    return { id, draftId: draft.id as string, late, again };
  }

  it('Schedule again reads X once more: a post X listed late is Posted, and nothing new is sent', async () => {
    const { id, late, again } = await failedAsNotFound('Listed late', await images(2));
    stand.posts.push(...late);
    const creates = stand.creates;
    const answer = await again();
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body.posts).toEqual([expect.objectContaining({ id, state: 'posted' })]);
    expect(stand.creates).toBe(creates);
  });

  it('words alone on X are not read again: Schedule again goes ahead, as before', async () => {
    const { late, again } = await failedAsNotFound('Words alone, listed late', []);
    stand.posts.push(...late);
    expect((await again()).status).toBe(201);
  });
});

