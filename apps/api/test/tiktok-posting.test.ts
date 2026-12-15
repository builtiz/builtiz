import { startTikTokStandIn, type TikTokStandIn } from '@builtiz/connectors/testing';
import { media, posts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { mediaAddress } from '../src/media/media-host.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * A TikTok photo post the whole way, as a person makes it: connect TikTok on its page, choose in TikTok's tab, press
 * Schedule in Builtiz's dialog (with TikTok's declaration, `consent`), then the real publisher sends it to a stand-in
 * TikTok, which takes it and processes it; the post shows Checking, then Posted, and TikTok took it once.
 */

const MEDIA_HOST = 'media.builtiz.test';

describe('a TikTok photo post, from the Schedule dialog to Posted, once', () => {
  let handle: DbHandle;
  let queue: Queue;
  let stand: TikTokStandIn;
  let networks: Networks;
  let api: TestApp;
  let deps: PublisherDeps;
  let fallback: FakeNetwork;
  let files: StorageStandIn;
  let storage: Storage;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    stand = await startTikTokStandIn();
    files = await startStorageStandIn();
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_DEV_URL: stand.url, TIKTOK_CLIENT_KEY: stand.clientKey, TIKTOK_CLIENT_SECRET: stand.clientSecret, TIKTOK_OFFERED: 'on' });
    // As the worker sets it from MEDIA_HOST: TikTok fetches each photo from this address after taking the post.
    networks.mediaAddress = mediaAddress(MEDIA_HOST, networks.keys!);
    networks.storage = storage;
    api = await testApp(handle, queue, { networks });
    fallback = new FakeNetwork();
    deps = { db: handle.db, network: networkRouter(handle.db, networks, fallback), queue };
  });
  afterAll(async () => {
    await api.close();
    await stand.stop();
    await files.stop();
    await queue.stop();
    await handle.pool.end();
  });

  /** Connect TikTok, pressing Allow on its page; answers the social account's id. */
  async function connect(person: TestPerson): Promise<string> {
    const started = await person.agent.post('/api/social-accounts/tiktok/start').send({}).expect(200);
    const page = await (await fetch(started.body.address)).text();
    const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&amp;', '&'));
    const landed = await person.agent.get(`${back.pathname}${back.search}`).expect(303);
    return new URL(landed.headers.location!).searchParams.get('connected')!;
  }

  it('is taken by TikTok once, with the choices made in its tab, and moves from Checking to Posted', async () => {
    const me = await api.person();
    const accountId = await connect(me);
    const storageKey = `images/${me.accountId}.jpg`;
    const jpeg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#e4572e' } }).jpeg().toBuffer();
    const etag = await storage.put(storageKey, jpeg, 'image/jpeg');
    const [photo] = await handle.db
      .insert(media)
      .values({ accountId: me.accountId, kind: 'image', contentType: 'image/jpeg', bytes: jpeg.length, width: 1080, height: 1350, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const created = await me.agent.post('/api/drafts').send({ title: '', text: 'The new editor is out' }).expect(201);
    const withPhoto = await me.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, media: [{ id: photo!.id, description: '' }] }).expect(200);
    // What the tab writes: the nickname it showed, read from TikTok, and the person's own choices.
    const choices = (await me.agent.get(`/api/social-accounts/${accountId}/choices`).expect(200)).body;
    const tab = { visibility: 'SELF_ONLY', allowComments: true, madeWithAi: true, photoTitle: 'Launch day', nicknameSeen: choices.nickname, seenFor: [accountId] };
    const chosen = await me.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: withPhoto.body.revision, networkDetails: { tiktok: tab } }).expect(200);
    const scheduled = await me.agent
      .post(`/api/drafts/${created.body.id}/schedule`)
      .send({ revision: chosen.body.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId], consent: ['tiktok'] })
      .expect(201);
    const id = scheduled.body.posts[0].id as string;
    // Its time came.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));

    const sent = await publishPost(deps, id);
    expect(sent).toBe('unconfirmed');
    expect(stand.creates).toHaveLength(1);
    const [create] = stand.creates;
    expect(create!.kind).toBe('photos');
    expect(create!.body).toMatchObject({
      post_info: { title: 'Launch day', description: 'The new editor is out', privacy_level: 'SELF_ONLY', disable_comment: false },
      // A photo's AI label is at the top of the body, as TikTok's photo page says.
      is_aigc: true,
    });
    const urls = (create!.body.source_info as { photo_images: string[] }).photo_images;
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]!).host).toBe(MEDIA_HOST);
    const [checking] = await handle.db.select().from(posts).where(eq(posts.id, id));
    expect(checking!.status).toBe('unconfirmed');

    // Still processing: the check waits and sends nothing again.
    expect(await checkPost(deps, id)).toBe('pending');
    expect(await publishPost(deps, id)).not.toBe('posted');
    stand.finish(create!.publishId, 'PUBLISH_COMPLETE');
    expect(await checkPost(deps, id)).toBe('posted');
    const [posted] = await handle.db.select().from(posts).where(eq(posts.id, id));
    expect(posted!.status).toBe('posted');
    expect(stand.creates).toHaveLength(1);
    expect(fallback.calls).toBe(0);
  });
});
