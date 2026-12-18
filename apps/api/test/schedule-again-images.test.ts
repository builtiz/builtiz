import { randomUUID } from 'node:crypto';
import { connectors as realConnectors, type ImageRules } from '@builtiz/connectors';
import { FakeConnector, startBlueskyStandIn, type BlueskyStandIn, type FakeCreate, type FakeOptions, type StandInAccount } from '@builtiz/connectors/testing';
import { accounts, drafts, media, postMedia, posts, publishAttempts, serverApps, socialAccounts, type DbHandle, type Post } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, claimPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * "Schedule again" with images (the slice plan's rule, from the exactly-once audit of 13 Dec 2026): Schedule again
 * sets the failed post aside and writes a new one, with a key of its own and no try. Before the new post's images go
 * out, the network is read once for the post it replaces, by that post's own key, words and time, where a try of
 * it may have reached the network. A post that landed after all is taken as posted; it is never posted twice.
 */

let handle: DbHandle;
let queue: Queue;
let files: StorageStandIn;
let storage: Storage;

const picture = (side: number) => sharp({ create: { width: side, height: side, channels: 3, background: { r: 20, g: 120, b: side % 255 } } }).jpeg().toBuffer();
async function stored(accountId: string, side = 40) {
  const bytes = await picture(side);
  const storageKey = `images/${randomUUID()}.jpg`;
  const etag = await storage.put(storageKey, bytes, 'image/jpeg');
  const [row] = await handle.db.insert(media).values({ accountId, contentType: 'image/jpeg', bytes: bytes.length, width: side, height: side, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
  return row!;
}
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
const reads = () => files.calls.filter((line) => line.startsWith('GET ')).length;
/** Every try of the post was armed long ago: no late answer can still arrive, so the post may be set aside. */
const longAgo = (id: string) => handle.db.update(publishAttempts).set({ claimedAt: sql`now() - interval '20 minutes'`, armedAt: sql`case when ${publishAttempts.armedAt} is null then null else now() - interval '20 minutes' end` }).where(eq(publishAttempts.postId, id));

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
});
afterAll(async () => {
  await queue.stop();
  await files.stop();
  await handle.pool.end();
});

describe('Schedule again on Bluesky, pressed by a person', () => {
  let api: TestApp;
  let bluesky: BlueskyStandIn;
  let builder: StandInAccount;
  let deps: PublisherDeps;
  let me: TestPerson;
  let accountId: string;
  const APP_PASSWORD = 'cana-ryap-ppas-swrd';

  beforeAll(async () => {
    bluesky = await startBlueskyStandIn();
    builder = bluesky.addAccount('builder.test', APP_PASSWORD, 'Bea Builder');
    const networks: Networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: bluesky.url }), storage };
    deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
    api = await testApp(handle, queue, { networks, storage });
  });
  beforeEach(async () => {
    bluesky.records.length = 0;
    bluesky.creates = 0;
    bluesky.uploads = 0;
    await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${serverApps} cascade`);
    me = await api.person();
    accountId = (await me.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD }).expect(200)).body.account.id;
  });
  afterAll(async () => {
    await api.close();
    await bluesky.close();
  });

  const press = (draftId: string, revision: number) => me.agent.post(`/api/drafts/${draftId}/schedule`).send({ revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId] });
  async function send(id: string) {
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id));
    return publishPost(deps, id);
  }
  /** A post with one image whose send got an unclear answer, and that Bluesky did not have when it was checked: failed. */
  async function failedAfterCheck() {
    const file = await stored(me.accountId);
    const draft = (await me.agent.post('/api/drafts').send({ text: 'Shipped today.' }).expect(201)).body;
    const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: file.id, description: 'A chart' }] }).expect(200)).body;
    const first = await press(draft.id, saved.revision);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const id: string = first.body.posts[0].id;
    bluesky.next('error_unsent');
    expect(await send(id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    await longAgo(id);
    return { draftId: draft.id as string, revision: saved.revision as number, earlier: await read(id) };
  }
  /** The person presses Schedule again: the failed post is set aside and a new one written. Answers the new post. */
  async function scheduleAgain(failed: { draftId: string; revision: number; earlier: Post }): Promise<string> {
    const answer = await press(failed.draftId, failed.revision);
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    // The draft's live posts: the one set aside is no longer among them.
    expect(answer.body.posts).toHaveLength(1);
    const id: string = answer.body.posts[0].id;
    expect(id).not.toBe(failed.earlier.id);
    expect(await read(failed.earlier.id)).toMatchObject({ status: 'canceled' });
    return id;
  }

  it('a post whose create landed after the check said it had not is found there, and never posted twice', async () => {
    const failed = await failedAfterCheck();
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([1, 1, 0]);
    // The create went through after all: Bluesky now holds the record, under the first post's key.
    const [link, info] = [...bluesky.blobs.entries()][0]!;
    const image = { $type: 'blob', ref: { $link: link }, ...info };
    const embed = { $type: 'app.bsky.embed.images', images: [{ alt: 'A chart', image }] };
    bluesky.records.push({ did: builder.did, rkey: failed.earlier.postKey!, record: { $type: 'app.bsky.feed.post', text: 'Shipped today.', createdAt: new Date().toISOString(), embed } });
    const again = await scheduleAgain(failed);
    const before = reads();
    expect(await send(again)).toBe('posted');
    // Nothing went to Bluesky for the new post: no file read, no upload, no create.
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length, reads()]).toEqual([1, 1, 1, before]);
    const posted = await read(again);
    expect(posted).toMatchObject({ status: 'posted', problem: null });
    expect(posted.externalId).toContain(failed.earlier.postKey!);
    expect((await me.agent.get(`/api/posts/${again}`).expect(200)).body).toMatchObject({ state: 'posted' });
  });

  it('a record at the earlier key without the approved image needs a person to check, with no second send', async () => {
    const failed = await failedAfterCheck();
    bluesky.records.push({ did: builder.did, rkey: failed.earlier.postKey!, record: { $type: 'app.bsky.feed.post', text: 'Shipped today.', createdAt: new Date().toISOString() } });
    const again = await scheduleAgain(failed);
    expect(await send(again)).toBe('unconfirmed');
    expect(await read(again)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await checkPost(deps, again)).toBe('skipped');
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([1, 1, 1]);
  });

  it('a post Bluesky still does not have goes out once, with its image', async () => {
    const failed = await failedAfterCheck();
    const again = await scheduleAgain(failed);
    expect(await send(again)).toBe('posted');
    expect([bluesky.creates, bluesky.uploads, bluesky.records.length]).toEqual([2, 2, 1]);
    expect(bluesky.records[0]!.rkey).toBe((await read(again)).postKey);
  });
});

describe('the read before an image post goes again', () => {
  const TAKES: ImageRules = { max: 4, maxBytes: 1_000_000, descriptionMax: 1000, gif: 'no' };
  let fake: FakeConnector;
  let deps: PublisherDeps;
  let social: { id: string; accountId: string };

  beforeEach(async () => {
    await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${media} cascade`);
    files.calls.length = 0;
  });

  async function connected(check: 'exact' | 'words' | 'none', options: FakeOptions = {}) {
    fake = new FakeConnector(check, { images: TAKES, ...options });
    const routed: Networks = {
      keys: readTokenKeys(TEST_TOKEN_KEYS),
      offered: ['bluesky'],
      connectors: { ...realConnectors(), bluesky: fake },
      base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
      storage,
    };
    deps = { db: handle.db, network: networkRouter(handle.db, routed, new FakeNetwork()), queue };
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const result = await saveConnection(handle.db, queue, routed, account!.id, 'bluesky', await fake.connect({ handle: 'fake.test' }));
    if (result.kind !== 'connected') throw new Error(result.kind);
    social = result.row;
  }
  const images = (id: string) => handle.db.select().from(postMedia).where(eq(postMedia.postId, id)).orderBy(asc(postMedia.position));

  /** A post due now with this many images, sent once with the network answering `step`. */
  async function tried(step: FakeCreate | 'upload_fails', count = 2, text = 'Shipped today.') {
    const post = await seedPost(handle, { text, publishAt: new Date(Date.now() - 1_000), accountId: social.accountId, socialAccountId: social.id, network: 'bluesky' });
    for (let position = 0; position < count; position += 1) {
      const file = await stored(social.accountId, 40 + position);
      await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file.id, position, description: `Image ${position + 1}` });
    }
    if (step === 'upload_fails') fake.uploadFailsOnce = true;
    else fake.next(step);
    const result = await publishPost(deps, post.id);
    if (result === 'unconfirmed') await checkPost(deps, post.id);
    return read(post.id);
  }
  /**
   * What Schedule again leaves (posts.ts, `schedule`), or Move to drafts and then Schedule: the earlier post set
   * aside, and a new post of the same draft on the same account, due now, with the same images.
   */
  async function scheduledAgain(earlier: Post, text = earlier.text) {
    await handle.db.update(posts).set({ status: 'canceled', canceledAt: sql`now()` }).where(eq(posts.id, earlier.id));
    const [post] = await handle.db.insert(posts).values({ accountId: earlier.accountId, draftId: earlier.draftId, text, publishAt: new Date(Date.now() - 1_000), socialAccountId: earlier.socialAccountId, network: earlier.network }).returning();
    const kept = await images(earlier.id);
    if (kept.length > 0) await handle.db.insert(postMedia).values(kept.map((one) => ({ postId: post!.id, mediaId: one.mediaId, position: one.position, description: one.description })));
    fake.lastLookup = undefined;
    return post!.id;
  }
  /** The earlier create went through after all: the network holds it now, with its images. */
  const landsLate = (earlier: Post, count = 2) => {
    fake.stored.push(earlier.postKey!);
    fake.posts.push({ key: earlier.postKey!, text: earlier.text, at: new Date(), images: Array.from({ length: count }, (_, at) => `late-${at}`) });
  };

  it('finds by its key a post that landed after it was failed as not found: nothing is read, uploaded or sent again', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    expect(earlier).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    landsLate(earlier);
    const again = await scheduledAgain(earlier);
    const [uploads, files_] = [fake.uploads.length, reads()];
    expect(await publishPost(deps, again)).toBe('posted');
    expect(fake.lastLookup).toMatchObject({ postKey: earlier.postKey, text: earlier.text, imageCount: 2 });
    expect(fake.lastLookup!.sentAfter.getTime()).toBe(earlier.publishAt.getTime());
    expect([fake.creates, fake.uploads.length, reads(), fake.posts.length]).toEqual([1, uploads, files_, 1]);
    expect(await read(again)).toMatchObject({ status: 'posted', externalId: `fake:${earlier.postKey}` });
  });

  it('a post found there takes the earlier post\'s key, words and images, changed since: it shows what is on the network', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    landsLate(earlier);
    // Before pressing Schedule again the person changed the words, took out the second image and added another.
    const again = await scheduledAgain(earlier, 'Shipped today, at last.');
    const [, second] = await images(again);
    await handle.db.delete(postMedia).where(eq(postMedia.mediaId, second!.mediaId));
    const added = await stored(social.accountId, 90);
    await handle.db.insert(postMedia).values({ postId: again, mediaId: added.id, position: 1, description: 'A new one' });
    const before = await images(earlier.id);
    expect(await publishPost(deps, again)).toBe('posted');
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
    const posted = await read(again);
    expect(posted).toMatchObject({ status: 'posted', postKey: earlier.postKey, text: earlier.text, externalId: `fake:${earlier.postKey}` });
    // Its images are the earlier post's, as the network holds them: not the ones it never sent.
    expect((await images(again)).map((one) => [one.mediaId, one.position, one.description])).toEqual(before.map((one) => [one.mediaId, one.position, one.description]));
    // The earlier post is left as it was: set aside, never moved to posted.
    expect(await read(earlier.id)).toMatchObject({ status: 'canceled', externalId: null });
    expect(await images(earlier.id)).toHaveLength(before.length);
  });

  it('a stop after the try was armed and before "posted" was recorded: the check finds the earlier post, never fails it', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    landsLate(earlier);
    const again = await scheduledAgain(earlier);
    const claimed = await claimPost(deps, again);
    if (typeof claimed === 'string') throw new Error(claimed);
    await deps.network.prepare!(claimed.post);
    // Armed, then the worker stopped before recording: the sweeper marks the try unknown and the post unconfirmed.
    await handle.db.update(publishAttempts).set({ phase: 'done', outcome: 'unknown', armedAt: sql`now()`, finishedAt: sql`now()` }).where(eq(publishAttempts.id, claimed.attemptId));
    await handle.db.update(posts).set({ status: 'unconfirmed' }).where(eq(posts.id, again));
    expect(await checkPost(deps, again)).toBe('posted');
    expect(await read(again)).toMatchObject({ status: 'posted', externalId: `fake:${earlier.postKey}` });
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('a stop before the try was armed: the next try finds the earlier post again and sends nothing', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    landsLate(earlier);
    const again = await scheduledAgain(earlier, 'Shipped today, at last.');
    const claimed = await claimPost(deps, again);
    if (typeof claimed === 'string') throw new Error(claimed);
    await deps.network.prepare!(claimed.post);
    // The worker stopped before arming: the sweeper puts the post back, as for any try left preparing.
    await handle.db.update(publishAttempts).set({ phase: 'abandoned', finishedAt: sql`now()` }).where(eq(publishAttempts.id, claimed.attemptId));
    await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, again));
    expect(await publishPost(deps, again)).toBe('posted');
    expect(await read(again)).toMatchObject({ status: 'posted', postKey: earlier.postKey, text: earlier.text });
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('a post found there that another post here already holds: nothing is sent, and the person is asked', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    landsLate(earlier);
    // Another post of this account already holds that post on the network.
    const other = await seedPost(handle, { text: 'Something else.', publishAt: new Date(Date.now() - 60_000), accountId: social.accountId, socialAccountId: social.id, network: 'bluesky' });
    await handle.db.update(posts).set({ status: 'posted', externalId: `fake:${earlier.postKey}` }).where(eq(posts.id, other.id));
    const again = await scheduledAgain(earlier);
    await publishPost(deps, again);
    expect(await read(again)).toMatchObject({ problem: 'unclear', externalId: null });
    expect((await read(again)).postKey).not.toBe(earlier.postKey);
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('reads once and then sends, once, a post the network does not have', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    const again = await scheduledAgain(earlier);
    expect(await publishPost(deps, again)).toBe('posted');
    expect(fake.lastLookup).toMatchObject({ postKey: earlier.postKey });
    expect([fake.creates, fake.posts.length]).toEqual([2, 1]);
    expect(fake.posts[0]!.images).toHaveLength(2);
  });

  it('on a network read by its words, nothing is read here: the read at the press covers it, and no "cannot say" can loop', async () => {
    await connected('words');
    const earlier = await tried('unknown_unsent');
    expect(earlier).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    const again = await scheduledAgain(earlier);
    expect(await publishPost(deps, again)).toBe('posted');
    expect(fake.lastLookup).toBeUndefined();
  });

  it('finds a post the network stored and still answered with a limit, after Move to drafts and Schedule', async () => {
    await connected('exact');
    const earlier = await tried('stored_limited');
    expect(earlier).toMatchObject({ status: 'scheduled', problem: 'limited' });
    const again = await scheduledAgain(earlier);
    expect(await publishPost(deps, again)).toBe('posted');
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
    expect(await read(again)).toMatchObject({ status: 'posted', externalId: `fake:${earlier.postKey}` });
  });

  it('a read that fails sends nothing; the next try reads again before anything goes out', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    landsLate(earlier);
    const again = await scheduledAgain(earlier);
    const find = fake.findPost.bind(fake);
    let failing = true;
    fake.findPost = async (...args) => {
      if (failing) throw new Error('read answered 503');
      return find(...args);
    };
    expect(await publishPost(deps, again)).toBe('not_sent');
    expect(fake.creates).toBe(1);
    failing = false;
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, again));
    expect(await publishPost(deps, again)).toBe('posted');
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('does not read for an earlier post no try of which reached the network', async () => {
    await connected('exact');
    const earlier = await tried('upload_fails');
    expect(earlier).toMatchObject({ status: 'scheduled' });
    const again = await scheduledAgain(earlier);
    expect(await publishPost(deps, again)).toBe('posted');
    expect(fake.lastLookup).toBeUndefined();
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('on a network that refuses before it writes, reads only for a try that may have reached it', async () => {
    await connected('exact', { refusesBeforeWriting: true });
    const refused = await tried('refused');
    expect(refused).toMatchObject({ status: 'failed', problem: 'refused' });
    const second = await scheduledAgain(refused);
    expect(await publishPost(deps, second)).toBe('posted');
    // A refusal wrote nothing there: no read (on X each one is paid).
    expect(fake.lastLookup).toBeUndefined();
    await connected('exact', { refusesBeforeWriting: true });
    const unclear = await tried('unknown_unsent', 2, 'Another one.');
    landsLate(unclear);
    const third = await scheduledAgain(unclear);
    expect(await publishPost(deps, third)).toBe('posted');
    expect(fake.lastLookup).toMatchObject({ postKey: unclear.postKey, text: 'Another one.', imageCount: 2 });
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
  });

  it('reads for the earlier post only until the new post has a try of its own', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent');
    const again = await scheduledAgain(earlier);
    fake.next('limited');
    expect(await publishPost(deps, again)).toBe('limited');
    expect(fake.lastLookup).toMatchObject({ postKey: earlier.postKey });
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, again));
    expect(await publishPost(deps, again)).toBe('posted');
    // The second try asks about the new post's own key, as any second try does.
    expect(fake.lastLookup).toMatchObject({ postKey: (await read(again)).postKey });
    expect(fake.posts).toHaveLength(1);
  });

  it('a post with no images is read for too: words alone are never posted twice', async () => {
    await connected('exact');
    const earlier = await tried('unknown_unsent', 0);
    landsLate(earlier, 0);
    const again = await scheduledAgain(earlier);
    expect(await publishPost(deps, again)).toBe('posted');
    expect(fake.lastLookup).toMatchObject({ postKey: earlier.postKey });
    expect([fake.creates, fake.posts.length]).toEqual([1, 1]);
    expect(await read(again)).toMatchObject({ status: 'posted', postKey: earlier.postKey });
  });

  it('an earlier post read as absent after its last try could still land is not read for again', async () => {
    await connected('exact');
    const first = await tried('unknown_unsent');
    // Long after its try: nothing of it can land any more (as Schedule again requires before setting it aside).
    await longAgo(first.id);
    const second = await scheduledAgain(first);
    fake.next('unknown_unsent');
    expect(await publishPost(deps, second)).toBe('unconfirmed');
    expect(await checkPost(deps, second)).toBe('failed');
    expect((await read(first.id)).foundAbsentAt).not.toBeNull();
    await longAgo(second);
    const asked: string[] = [];
    const find = fake.findPost.bind(fake);
    fake.findPost = async (ctx, lookup) => {
      asked.push(lookup.postKey);
      return find(ctx, lookup);
    };
    const third = await scheduledAgain(await read(second));
    expect(await publishPost(deps, third)).toBe('posted');
    // Only the second post is read for; the first was found absent once, when nothing of it could still land.
    expect(asked).toEqual([(await read(second)).postKey]);
  });

  it('an earlier post the person said is not on the network is not read for: their answer settles it', async () => {
    await connected('exact');
    const first = await tried('unknown_unsent');
    // "It's not there", pressed by the person (posts.ts `settle`).
    await handle.db.update(posts).set({ status: 'failed', problem: 'not_on_network' }).where(eq(posts.id, first.id));
    const second = await scheduledAgain(await read(first.id));
    expect(await publishPost(deps, second)).toBe('posted');
    expect(fake.lastLookup).toBeUndefined();
  });

  it('an earlier post read as absent while its try could still land is read for again', async () => {
    await connected('exact');
    const first = await tried('unknown_unsent');
    const second = await scheduledAgain(first);
    fake.next('limited');
    expect(await publishPost(deps, second)).toBe('limited');
    expect((await read(first.id)).foundAbsentAt).toBeNull();
  });
});
