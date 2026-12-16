import { randomBytes, randomUUID } from 'node:crypto';
import { startYoutubeStandIn, type YoutubeStandIn } from '@builtiz/connectors/testing';
import { media, posts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * Schedule again on YouTube, pressed in the dialog (the API's own route), after an upload that held every byte and
 * made no video in time: the person was asked and answered "It's not there". The upload they answered about may still
 * finish, so the new post asks it before it sends anything. Against the stand-in YouTube, the real publisher and real
 * Postgres.
 */
describe('YouTube, Schedule again after an upload that held every byte', () => {
  let handle: DbHandle;
  let queue: Queue;
  let files: StorageStandIn;
  let storage: Storage;
  let yt: YoutubeStandIn;
  let networks: Networks;
  let deps: PublisherDeps;
  let api: TestApp;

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
  beforeEach(async () => {
    yt = await startYoutubeStandIn();
    yt.signInAs(yt.addChannel('Builder ships').id);
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, YOUTUBE_DEV_URL: yt.url, YOUTUBE_CLIENT_ID: yt.clientId, YOUTUBE_CLIENT_SECRET: yt.clientSecret, YOUTUBE_OFFERED: 'on' });
    networks.storage = storage;
    api = await testApp(handle, queue, { networks, storage });
    deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  });
  afterEach(async () => {
    await api.close();
    await yt.close();
  });

  const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  /** A person's video post, scheduled through the API and due now; `press` is Schedule in the dialog, by the same route. */
  async function scheduledVideo() {
    const me = await api.person();
    const started = await me.agent.post('/api/social-accounts/youtube/start').send({}).expect(200);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    const landed = await me.agent.get(`${back.pathname}${back.search}`).expect(303);
    const channel = new URL(landed.headers.location!, 'https://app.builtiz.test').searchParams.get('connected')!;
    const bytes = randomBytes(300_000);
    const storageKey = `videos/${randomUUID()}.mp4`;
    const etag = await storage.put(storageKey, bytes, 'video/mp4');
    const [file] = await handle.db
      .insert(media)
      .values({ accountId: me.accountId, kind: 'video', contentType: 'video/mp4', bytes: bytes.length, width: 1920, height: 1080, durationMs: 90_000, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const text = `Release notes ${randomUUID()}`;
    const made = (await me.agent.post('/api/drafts').send({ title: '', text }).expect(201)).body;
    const withVideo = (await me.agent.patch(`/api/drafts/${made.id}`).send({ revision: made.revision, media: [{ id: file!.id, description: '' }] }).expect(200)).body;
    await me.agent.patch(`/api/drafts/${made.id}`).send({ revision: withVideo.revision, networkDetails: { youtube: { videoTitle: 'Shipping day', visibility: 'private', madeForKids: false } } }).expect(200);
    const press = async () => {
      const draft = (await me.agent.get(`/api/drafts/${made.id}`).expect(200)).body;
      return me.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [channel] });
    };
    const due = async (id: string) => void (await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, id)));
    const first = await press();
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const id = first.body.posts[0].id as string;
    await due(id);
    /** Schedule pressed again once no late answer of the first send can still arrive: the new post, due now. */
    const again = async () => {
      await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [id]);
      const pressed = await press();
      expect(pressed.status, JSON.stringify(pressed.body)).toBe(201);
      const next = (pressed.body.posts as Array<{ id: string }>).find((one) => one.id !== id)!.id;
      await due(next);
      return next;
    };
    return { me, id, text, draftId: made.id as string, press, due, again };
  }

  /**
   * That post sent: YouTube kept every byte and made no video, the check asked the person 10 minutes later, and they
   * answered "It's not there".
   */
  async function answeredNotThere() {
    const { me, id, text, draftId, press, again } = await scheduledVideo();
    yt.nextBytes('held');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    networks.base.now = () => new Date(Date.now() + 11 * 60_000);
    await checkPost(deps, id);
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect((await me.agent.get(`/api/posts/${id}`).expect(200)).body).not.toHaveProperty('earlierMayPost');
    // Not settled yet: the press writes nothing new.
    expect((await press()).status).not.toBe(201);
    expect(await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.draftId, draftId))).toHaveLength(1);
    await me.agent.post(`/api/posts/${id}/settle`).send({ posted: false }).expect(200);
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'not_on_network' });
    return { me, id, text, again };
  }
  const videosOf = (text: string) => yt.videos.filter((video) => video.description === text);

  it('the upload finished after the answer: the new post is that video, and nothing is uploaded again', async () => {
    const { text, again } = await answeredNotThere();
    yt.finishHeld();
    const next = await again();
    expect(await publishPost(deps, next)).toBe('posted');
    expect([yt.starts, videosOf(text).length]).toEqual([1, 1]);
    expect(await read(next)).toMatchObject({ status: 'posted', externalId: videosOf(text)[0]!.id });
  });

  it('the upload still holds every byte, and YouTube ends it when asked: the new post uploads once, and the old upload can never make a second video', async () => {
    const { text, again } = await answeredNotThere();
    const next = await again();
    expect(await publishPost(deps, next)).toBe('posted');
    expect(yt.deletes).toBe(1);
    // Whatever was left of the first upload: it is ended, so finishing it now makes nothing.
    yt.finishHeld();
    expect([yt.starts, videosOf(text).length]).toEqual([2, 1]);
  });

  it('the worker stops right after the new post took the finished video: the next try finds it by the same upload, now its own, and uploads nothing', async () => {
    const { id, text, again } = await answeredNotThere();
    yt.finishHeld();
    const next = await again();
    // The try's first half, as the publisher runs it, and then nothing more: the worker is gone.
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, next));
    await deps.network.prepare!(await read(next));
    expect((await read(id)).uploadSessionUrl).toBeNull();
    expect((await read(next)).uploadSessionUrl).toBeTruthy();
    await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, next));
    expect(await publishPost(deps, next)).toBe('posted');
    expect([yt.starts, videosOf(text).length]).toEqual([1, 1]);
    expect(await read(next)).toMatchObject({ status: 'posted', externalId: videosOf(text)[0]!.id, uploadSessionUrl: null });
  });

  it('YouTube refuses the ask about the earlier upload (a limit): nothing is uploaded on that try, and the next try asks again', async () => {
    const { text, again } = await answeredNotThere();
    const next = await again();
    // A refusal of the ask says nothing of the upload, which still holds every byte.
    yt.nextAsks({ status: 429, reason: 'rateLimitExceeded' });
    expect(await publishPost(deps, next)).not.toBe('posted');
    expect([yt.starts, yt.deletes]).toEqual([1, 0]);
    expect((await read(next)).status).toBe('scheduled');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000), notBefore: null }).where(eq(posts.id, next));
    expect(await publishPost(deps, next)).toBe('posted');
    yt.finishHeld();
    expect([yt.starts, yt.deletes, videosOf(text).length]).toEqual([2, 1, 1]);
  });

  for (const cancels of ['works', 'ignored'] as const) {
    it(`an upload refused for the day's limit on its last byte, then moved to drafts and scheduled again (YouTube ${cancels === 'works' ? 'ends an upload when asked' : 'will not end an upload'}): the new post is not held up by it, and the video goes out once`, async () => {
      const { me, id, text, again } = await scheduledVideo();
      yt.cancels = cancels;
      yt.nextBytes('quota_after');
      await publishPost(deps, id);
      expect(await read(id)).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
      // Moved to drafts by the API's own route: the post keeps its upload, which answers its refusal each time.
      await me.agent.post(`/api/posts/${id}/cancel`).send({}).expect((answer) => expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300));
      expect(await read(id)).toMatchObject({ status: 'canceled' });
      expect((await read(id)).uploadSessionUrl).toBeTruthy();
      const next = await again();
      expect(await publishPost(deps, next)).toBe('posted');
      expect([yt.starts, yt.deletes, videosOf(text).length]).toEqual([2, 1, 1]);
      expect((await read(id)).uploadSessionUrl).toBeNull();
    });
  }

  it('the upload still holds every byte, and YouTube will not end it: nothing is uploaded, and the person is asked again and told why', async () => {
    const { me, id, text, again } = await answeredNotThere();
    yt.cancels = 'ignored';
    const next = await again();
    expect(await publishPost(deps, next)).toBe('unconfirmed');
    expect(await read(next)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // The API says why the person is asked again, so the screen can: only of this post, never of the first one.
    expect((await me.agent.get(`/api/posts/${next}`).expect(200)).body).toMatchObject({ state: 'checking', problem: 'unclear', earlierMayPost: true });
    // Only beside an earlier post of the same draft on the same account: were that post another draft's, or on no
    // account, this one would not say so.
    const first = await read(id);
    const other = (await me.agent.post('/api/drafts').send({ title: '', text: 'Another post' }).expect(201)).body;
    for (const moved of [{ draftId: other.id as string }, { socialAccountId: null }]) {
      await handle.db.update(posts).set(moved).where(eq(posts.id, id));
      expect((await me.agent.get(`/api/posts/${next}`).expect(200)).body).not.toHaveProperty('earlierMayPost');
      await handle.db.update(posts).set({ draftId: first.draftId, socialAccountId: first.socialAccountId }).where(eq(posts.id, id));
    }
    expect((await me.agent.get(`/api/posts/${next}`).expect(200)).body).toHaveProperty('earlierMayPost', true);
    yt.finishHeld();
    expect([yt.starts, videosOf(text).length]).toEqual([1, 1]);
  });
});
