import { randomUUID } from 'node:crypto';
import { startMastodonStandIn, type MastodonStandIn } from '@builtiz/connectors/testing';
import { connectStarts, drafts, media, posts, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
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
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Images on Mastodon, from the draft to the post the server stores: each image is uploaded with its description
 * before the create (`POST /api/v2/media`), and the post names them once (`media_ids`). Against a stand-in in the
 * shapes of Mastodon's server code (read 13 Dec 2026, docs/research/2026-12-14-media-and-networks/slice-2-images-gaps.md).
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: MastodonStandIn;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let deps: PublisherDeps;
let me: TestPerson;
let accountId: string;

const noise = (side: number) => sharp(Buffer.from(Array.from({ length: side * side * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: side, height: side, channels: 3 } });
const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 220 } } }).jpeg().toBuffer();

/** A checked image of the person, stored as the convert job leaves it. */
async function stored(bytes: Buffer, width: number, height: number, contentType = 'image/jpeg'): Promise<string> {
  const storageKey = `images/${randomUUID()}`;
  const etag = await storage.put(storageKey, bytes, contentType);
  const [row] = await handle.db.insert(media).values({ accountId: me.accountId, contentType, bytes: bytes.length, width, height, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!.id;
}

/** A draft with these images, scheduled on the Mastodon account through the API. Answers the draft and the schedule call. */
async function scheduled(text: string, images: Array<{ id: string; description: string }>) {
  const draft = (await me.agent.post('/api/drafts').send({ text }).expect(201)).body;
  const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: images }).expect(200)).body;
  const answer = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
  return Object.assign(answer, { draftId: draft.id as string });
}
const postId = (answer: { body: { posts: Array<{ id: string }> } }) => answer.body.posts[0]!.id;
/** Makes the post due now and runs the publisher on it, as the worker does. */
async function send(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
  return publishPost(deps, id);
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
/** The descriptions of the images of the server's posts with these words, post by post. */
const held = (text: string) => stand.posts.filter((post) => !post.deleted && post.text === text).map((post) => post.mediaIds.map((id) => stand.media.get(id)!.description));

/** Connects @maya@social.example through the API, the server's page answering Authorize at once. */
async function connect(person: TestPerson): Promise<string> {
  const started = (await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@social.example' }).expect(200)).body;
  const page = await fetch(started.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  const landed = await person.agent.get(`${back.pathname}${back.search}`).expect(303);
  return new URL(landed.headers.location!, 'http://builtiz.test').searchParams.get('connected')!;
}

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startMastodonStandIn();
  stand.autoAllow = true;
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, MASTODON_DEV_URL: stand.url }), storage };
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks, storage });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${connectStarts}, ${serverApps} cascade`);
  stand.posts.length = 0;
  stand.media.clear();
  stand.creates = 0;
  stand.uploads = 0;
  stand.forgetRegistrations();
  stand.before43 = false;
  stand.advance(-stand.now().getTime() + Date.now());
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

describe('a post with images on Mastodon', () => {
  it('goes out once, each image uploaded with its description, in the draft\'s order', async () => {
    const [wide, tall] = [await stored(await flat(120, 80), 120, 80), await stored(await flat(60, 90), 60, 90)];
    const answer = await scheduled('Shipped today', [
      { id: tall, description: 'A tall one' },
      { id: wide, description: '' },
    ]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, stand.uploads]).toEqual([1, 2]);
    expect(held('Shipped today')).toEqual([['A tall one', '']]);
    expect((await me.agent.get(`/api/posts/${postId(answer)}`).expect(200)).body).toMatchObject({ state: 'posted', media: [{ id: tall }, { id: wide }] });
  });

  it('goes out with images and no words', async () => {
    const answer = await scheduled('', [{ id: await stored(await flat(80, 80), 80, 80), description: 'A chart' }]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect(held('')).toEqual([['A chart']]);
  });

  it('takes 4 images and a description of 1,500 characters: a draft with more sends the first 4, and a longer description is refused at Schedule', async () => {
    const five = [];
    for (let i = 0; i < 5; i += 1) five.push({ id: await stored(await flat(50 + i, 50), 50 + i, 50), description: `Image ${i + 1}` });
    const most = await scheduled('Five images', five);
    expect(most.status, JSON.stringify(most.body)).toBe(201);
    expect(await send(postId(most))).toBe('posted');
    expect(held('Five images')).toEqual([['Image 1', 'Image 2', 'Image 3', 'Image 4']]);

    const long = await scheduled('A long description', [{ id: five[0]!.id, description: 'a'.repeat(1501) }]);
    expect(long.status).toBe(400);
    const fits = await scheduled('A description that fits', [{ id: five[0]!.id, description: 'a'.repeat(1500) }]);
    expect(fits.status, JSON.stringify(fits.body)).toBe(201);
    expect(stand.creates).toBe(1);
  });

  it('a GIF, which the server processes after the upload, is waited for and then posted once', async () => {
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).gif().toBuffer();
    const answer = await scheduled('A GIF', [{ id: await stored(gif, 10, 10, 'image/gif'), description: 'Moving' }]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, stand.uploads]).toEqual([1, 1]);
    expect(held('A GIF')).toEqual([['Moving']]);
  });

  it('waits for an animated GIF before posting it with a still, in order', async () => {
    const gif = await animatedGif();
    const still = { id: await stored(await flat(40, 40), 40, 40), description: 'Still' };
    const answer = await scheduled('A GIF and a still', [{ id: await stored(gif, 40, 40, 'image/gif'), description: 'Moving' }, still]);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, stand.uploads]).toEqual([1, 2]);
    expect(held('A GIF and a still')).toEqual([['Moving', still.description]]);
    const [gifId, stillId] = stand.posts[0]!.mediaIds;
    expect(stand.media.get(gifId!)).toMatchObject({ bytes: gif.length, contentType: 'image/gif', processing: 0 });
    expect(stand.media.get(stillId!)).toMatchObject({ contentType: 'image/jpeg' });
  });

  it('an image over 10 MB is made smaller for Mastodon before it is uploaded', async () => {
    const side = 2700;
    const big = await sharp(await noise(side / 3).png().toBuffer()).resize(side, side, { kernel: 'nearest' }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
    expect(big.length).toBeGreaterThan(10_000_000);
    expect(big.length).toBeLessThan(25_000_000);
    const answer = await scheduled('A big one', [{ id: await stored(big, side, side), description: 'Big' }]);
    expect(await send(postId(answer))).toBe('posted');
    const [sent] = [...stand.media.values()];
    expect(sent!.bytes).toBeLessThanOrEqual(10_000_000);
  });

  it('a sign-in from before images (no write:media) uploads nothing, posts nothing, and asks the person to connect again', async () => {
    stand.dropScope('write:media');
    const answer = await scheduled('Old sign-in', [{ id: await stored(await flat(40, 40), 40, 40), description: '' }]);
    expect(await send(postId(answer))).toBe('on_hold');
    expect(await read(postId(answer))).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
    expect([stand.creates, stand.media.size]).toEqual([0, 0]);
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, accountId));
    expect(account).toMatchObject({ status: 'needs_reconnecting' });
    // Connecting again asks for write:media; a held post whose time is still ahead then goes out with its image.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() + 3_600_000) }).where(eq(posts.id, postId(answer)));
    await connect(me);
    expect(await read(postId(answer))).toMatchObject({ status: 'scheduled', problem: null });
    expect(await send(postId(answer))).toBe('posted');
    expect(held('Old sign-in')).toEqual([['']]);
  });

  it('a sign-in from before images still posts words; once an image post holds the account, its waiting word posts wait too', async () => {
    stand.dropScope('write:media');
    const words = await scheduled('Words only', []);
    expect(await send(postId(words))).toBe('posted');
    const later = await scheduled('Words, later', []);
    const image = await scheduled('With an image', [{ id: await stored(await flat(40, 40), 40, 40), description: '' }]);
    expect(await send(postId(image))).toBe('on_hold');
    expect(await read(postId(later))).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
    expect(held('Words only')).toEqual([[]]);
    expect(stand.posts).toHaveLength(1);
  });

  it('a lost reply, put back and tried again, is found by its words and images: one post, nothing uploaded again', async () => {
    const answer = await scheduled('Put back', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.creates, stand.uploads]).toEqual([1, 1]);
    expect(held('Put back')).toEqual([['One']]);
  });

  it('a retry inside 50 minutes uses the saved uploads and gets the first post back by its key, also on a server before 4.3 whose words were edited', async () => {
    stand.before43 = true;
    const answer = await scheduled('Edited by hand', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    // The post landed; the person edited its words on Mastodon, so the read by words cannot find it.
    stand.posts[0]!.text = 'Edited on Mastodon';
    stand.advance(45 * 60_000);
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.uploads, stand.posts.length, stand.posts[0]!.mediaIds.length]).toEqual([1, 1, 1]);
  });

  it('an upload saved more than 50 minutes ago is not used again: the image is uploaded again', async () => {
    const answer = await scheduled('Later', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('limited');
    expect(await send(postId(answer))).toBe('limited');
    await handle.db.execute(sql`update post_media set network_media_saved_at = now() - interval '51 minutes' where post_id = ${postId(answer)}`);
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    expect(await send(postId(answer))).toBe('posted');
    expect([stand.uploads, stand.posts.length]).toEqual([2, 1]);
  });

  it('an upload saved by an earlier try that the server calls "already attached" is never uploaded again: the earlier post may be up', async () => {
    const answer = await scheduled('Edited by hand', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    // The post landed; the person then edited its words on Mastodon, and the server lost its keys (a restart).
    stand.posts[0]!.text = 'Edited on Mastodon';
    stand.advance(30 * 60_000);
    stand.forgetKeys();
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, postId(answer)));
    // The read finds no post with these words; the create names the saved upload, which the edited post holds.
    expect(await send(postId(answer))).toBe('unconfirmed');
    expect([stand.creates, stand.uploads, stand.posts.length]).toEqual([2, 1, 1]);
    // Not sent again on its own: the post waits for the check, never for a new upload.
    expect(await read(postId(answer))).toMatchObject({ status: 'unconfirmed' });
    expect(await send(postId(answer))).not.toBe('posted');
    expect(stand.posts).toHaveLength(1);
  });

  it('a post of images with no words that the server limited at the create is read as clearly not there, and posts once', async () => {
    const answer = await scheduled('', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('limited');
    expect(await send(postId(answer))).toBe('limited');
    expect(await send(postId(answer))).toBe('posted');
    expect(held('')).toEqual([['One']]);
    expect(stand.uploads).toBe(1);
  });

  it('a limit on an upload makes the post wait, and a file the server refuses fails it: neither posts', async () => {
    const limited = await scheduled('Limited', [{ id: await stored(await flat(40, 40), 40, 40), description: '' }]);
    stand.failUploads(1, 429);
    expect(await send(postId(limited))).toBe('limited');
    expect(await read(postId(limited))).toMatchObject({ status: 'scheduled', problem: 'limited' });
    const refused = await scheduled('Refused', [{ id: await stored(await flat(41, 40), 41, 40), description: '' }]);
    stand.failUploads(1, 422);
    expect(await send(postId(refused))).toBe('failed');
    expect(await read(postId(refused))).toMatchObject({ status: 'failed', problem: 'refused' });
    expect(stand.creates).toBe(0);
  });

  it('a lost reply is settled by the words and the number of images: the same words with other images go to the person', async () => {
    const answer = await scheduled('Same words', [
      { id: await stored(await flat(40, 40), 40, 40), description: 'One' },
      { id: await stored(await flat(41, 40), 41, 40), description: 'Two' },
    ]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    // The server lost the post after all; the person then posts the same words with one image by hand.
    const ours = stand.posts.splice(0);
    for (const id of ours[0]!.mediaIds) stand.media.get(id)!.statusId = null;
    const token = [...stand.media.values()][0]!;
    stand.posts.push({ ...ours[0]!, id: '9', mediaIds: [token.id], key: null });
    // Ours with an image removed on Mastodon since, or the person's own: never "not there", which could post twice.
    expect(await checkPost(deps, postId(answer))).toBe('skipped');
    expect(await read(postId(answer))).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // With ours back on the server, the person can confirm it before releasing the next send.
    stand.posts.push(...ours);
    const again = await scheduled('Same words', [
      { id: await stored(await flat(42, 40), 42, 40), description: 'One' },
      { id: await stored(await flat(43, 40), 43, 40), description: 'Two' },
    ]);
    expect(await send(postId(again))).toBe('skipped');
    expect(await read(postId(again))).toMatchObject({ status: 'scheduled', attempts: 0 });
    await me.agent.post(`/api/posts/${postId(answer)}/settle`).send({ posted: true }).expect(200);
    expect(await read(postId(answer))).toMatchObject({ status: 'posted' });
    stand.next('lost_reply');
    expect(await send(postId(again))).toBe('unconfirmed');
    expect(await checkPost(deps, postId(again))).toBe('posted');
  });

  it('a lost reply to a post of images with no words goes to the person: it cannot be told from one posted by hand', async () => {
    const answer = await scheduled('', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    await checkPost(deps, postId(answer));
    expect(await read(postId(answer))).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('a lost reply to a post of images with no words, listed now with other images or none, is never "not there"', async () => {
    const answer = await scheduled('', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }, { id: await stored(await flat(40, 40), 40, 40), description: 'Two' }]);
    stand.next('lost_reply');
    expect(await send(postId(answer))).toBe('unconfirmed');
    // A post with no words is a post of images: one listed with fewer may be ours with an image removed since.
    stand.posts[0]!.mediaIds = stand.posts[0]!.mediaIds.slice(0, 1);
    expect(await checkPost(deps, postId(answer))).toBe('skipped');
    stand.posts[0]!.mediaIds = [];
    expect(await checkPost(deps, postId(answer))).toBe('skipped');
    expect(await read(postId(answer))).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.creates).toBe(1);
  });

  it('Schedule again on an image post that failed as not found reads Mastodon once more: a post the server stored late is Posted, and nothing is sent again', async () => {
    const answer = await scheduled('Stored late', [{ id: await stored(await flat(40, 40), 40, 40), description: 'One' }]);
    const id = postId(answer);
    stand.next('lost_reply');
    expect(await send(id)).toBe('unconfirmed');
    const late = stand.posts.splice(0);
    expect(await checkPost(deps, id)).toBe('failed');
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [id]);
    stand.posts.push(...late);
    const draft = (await me.agent.get(`/api/drafts/${answer.draftId}`)).body;
    const pressed = await me.agent.post(`/api/drafts/${answer.draftId}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, answer.draftId))).map((row) => row.status)).toEqual(['posted']);
    expect([stand.creates, stand.uploads]).toEqual([1, 1]);
  });
});
