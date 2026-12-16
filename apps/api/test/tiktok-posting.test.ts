import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startTikTokStandIn, type TikTokStandIn } from '@builtiz/connectors/testing';
import { media, postMedia, posts, publishAttempts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { mediaAddress, mediaHostRoute } from '../src/media/media-host.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * A TikTok photo post the whole way, as a person makes it: connect TikTok on its page, choose in TikTok's tab, press
 * Schedule in Builtiz's dialog (with TikTok's declaration, `consent`), then the real publisher sends it to a stand-in
 * TikTok, which takes it and processes it; the post shows Checking, then Posted, and TikTok took it once.
 */

const MEDIA_HOST = 'media.builtiz.test';
/** A post's TikTok choices as they are saved on it: only the person sees it, as before TikTok's audit. */
const CHOSEN = { visibility: 'SELF_ONLY', allow_comments: true, allow_duet: false, allow_stitch: false, disclose_your_brand: false, disclose_branded: false, made_with_ai: false, photo_title: 'From the suite', nickname_seen: 'Builtiz Test' };
const INIT = 'POST /v2/post/publish/content/init/';

/**
 * TikTok in the shared suite, against a stand-in TikTok. Every post carries one photo and the person's TikTok
 * choices. TikTok takes a post and finishes it afterwards, so a post it took is Checking until its status says it is
 * up (`finishLater`). What the suite calls a create is the call that asks TikTok to take the post, refused or not;
 * its records are the posts TikTok took with these words.
 */
async function tiktokHarness(): Promise<Harness> {
  const stand = await startTikTokStandIn();
  const connector = realConnectors({ tiktok: { clientKey: stand.clientKey, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url, audited: false } }).tiktok;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const returnTo = 'https://app.builtiz.test/api/social-accounts/tiktok/return';
  const refusals = {
    limited: { code: 'rate_limit_exceeded', status: 429 },
    refused: { code: 'invalid_params', status: 400 },
    takedown: { code: 'spam_risk_user_banned_from_posting', status: 403 },
  } as const;
  let mediaServer: Server | undefined;
  const took = ({ text }: { text: string }) => stand.creates.filter((one) => (one.body.post_info as { description?: string } | undefined)?.description === text);
  return {
    network: 'tiktok',
    connector,
    networkKey: true,
    limitFromSend: true,
    post: { media: 'image', networkDetails: CHOSEN },
    // The media address is served for real, by the API's own route on a server of this harness, and the stand-in
    // fetches each photo from it after taking the post, as TikTok does: a post is done only once its photos came.
    async setUp(networks, db) {
      networks.mediaAddress = mediaAddress(MEDIA_HOST, networks.keys!);
      mediaServer = createServer(express().use(mediaHostRoute({ db, storage: networks.storage ?? null, keys: networks.keys, host: MEDIA_HOST })));
      await new Promise<void>((resolve) => mediaServer!.listen(0, '127.0.0.1', resolve));
      stand.fetchMedia = true;
      stand.mediaOrigin = `http://127.0.0.1:${(mediaServer.address() as AddressInfo).port}`;
    },
    finishLater: () => stand.fetches(),
    async signIn() {
      const page = await (await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: 'suite-challenge' }))).text();
      const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&amp;', '&'));
      return connector.finishConnect!({ code: back.searchParams.get('code')!, returnTo, codeVerifier: 'suite-verifier' }, base);
    },
    next: (...steps) => {
      for (const step of steps) {
        if (step === 'lost_reply' || step === 'unknown_unsent') throw new Error('TikTok cannot be asked about a post it never named: the case is named in `covered`');
        stand.next(refusals[step]);
      }
    },
    // The access token stops working early; its refresh token still renews it.
    expirePass: () => stand.validAccessTokens.clear(),
    endSignIn: () => {
      stand.validAccessTokens.clear();
      stand.liveRefreshTokens.clear();
    },
    creates: () => stand.calls.filter((call) => call === INIT).length,
    refreshes: () => stand.refreshes,
    records: (post) => took(post).length,
    // TikTok fetches each photo from the address it is given in the create it takes: those addresses are its uploads.
    images: {
      byAddress: true,
      uploads: () => stand.creates.reduce((sum, one) => sum + ((one.body.source_info as { photo_images?: unknown[] } | undefined)?.photo_images?.length ?? 0), 0),
      descriptions: (post) => (took(post)[0]?.body.source_info as { photo_images?: unknown[] } | undefined)?.photo_images?.map(() => ''),
    },
    close: async () => {
      await stand.stop();
      await new Promise((resolve) => (mediaServer ? mediaServer.close(resolve) : resolve(undefined)));
    },
  };
}

// TikTok names a post only in the answer that takes it, and lists no post to look for. So when that answer is lost,
// or is an error, there is nothing to read the post back by: the person is asked, and it is never sent again. The
// suite's cases that settle such a post by reading it back cannot run; the tests below prove what holds instead.
const LOST = { file: 'tiktok-posting.test.ts', test: 'a lost answer after TikTok took the post: the person is asked, and no later try sends it again' };
const ERROR = { file: 'tiktok-posting.test.ts', test: 'a server error after TikTok took the post: the person is asked, and the post is never failed or sent again' };
describeConnector('TikTok', tiktokHarness, {
  images: true,
  covered: { lostReply: LOST, secondTry: LOST, imagesLostReply: LOST, imagesSecondTry: LOST, unclearNothingStored: ERROR, imagesUnclearNothingStored: ERROR },
});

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

  /**
   * A photo post scheduled through the API with the TikTok tab's choices, due now; `press` is the Schedule press in
   * the dialog again, through the same route.
   */
  async function scheduledByRoute(text: string) {
    const me = await api.person();
    const accountId = await connect(me);
    const storageKey = `images/${me.accountId}-${Math.random()}.jpg`;
    const jpeg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#e4572e' } }).jpeg().toBuffer();
    const etag = await storage.put(storageKey, jpeg, 'image/jpeg');
    const [photo] = await handle.db
      .insert(media)
      .values({ accountId: me.accountId, kind: 'image', contentType: 'image/jpeg', bytes: jpeg.length, width: 1080, height: 1350, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const created = await me.agent.post('/api/drafts').send({ title: '', text }).expect(201);
    const withPhoto = await me.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, media: [{ id: photo!.id, description: '' }] }).expect(200);
    const choices = (await me.agent.get(`/api/social-accounts/${accountId}/choices`).expect(200)).body;
    const tab = { visibility: 'SELF_ONLY', allowComments: true, madeWithAi: false, photoTitle: 'Launch day', nicknameSeen: choices.nickname, seenFor: [accountId] };
    await me.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: withPhoto.body.revision, networkDetails: { tiktok: tab } }).expect(200);
    const press = async () => {
      const draft = (await me.agent.get(`/api/drafts/${created.body.id}`).expect(200)).body;
      return me.agent.post(`/api/drafts/${created.body.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [accountId], consent: ['tiktok'] });
    };
    const due = async (id: string) => void (await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id)));
    const first = await press();
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const id = first.body.posts[0].id as string;
    await due(id);
    return { me, id, draftId: created.body.id as string, press, due };
  }

  it("Schedule again, pressed in the dialog after a lost answer: nothing new is written while the person is asked, and \"It's on TikTok\" settles it with the one post TikTok took", async () => {
    const text = `Pressed again ${Math.random()}`;
    const { me, id, draftId, press } = await scheduledByRoute(text);
    stand.next('lost_reply');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await checkPost(deps, id);
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // TikTok names a post only in the answer that was lost and lists none to look for: only the person can say.
    const pressed = await press();
    expect(pressed.status).not.toBe(201);
    expect(await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.draftId, draftId))).toHaveLength(1);
    await me.agent.post(`/api/posts/${id}/settle`).send({ posted: true }).expect(200);
    expect(await read(id)).toMatchObject({ status: 'posted' });
    // Settled as posted: the press has nothing to send again.
    await press();
    for (const one of await handle.db.select().from(posts).where(eq(posts.draftId, draftId))) if (one.status === 'scheduled') expect(await publishPost(deps, one.id)).not.toBe('posted');
    expect(took(text)).toHaveLength(1);
  });

  it("Schedule again after the person answered \"It's not there\": their answer is the only one TikTok allows, and the new post is sent once", async () => {
    const text = `Not there ${Math.random()}`;
    const { me, id, press, due } = await scheduledByRoute(text);
    // TikTok refused this one with a server error before taking anything; Builtiz cannot tell that from one it took.
    stand.next({ status: 500, code: 'internal_error' });
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await checkPost(deps, id);
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(took(text)).toHaveLength(0);
    await me.agent.post(`/api/posts/${id}/settle`).send({ posted: false }).expect(200);
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [id]);
    const pressed = await press();
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(201);
    const again = (pressed.body.posts as Array<{ id: string }>).find((one) => one.id !== id)!.id;
    await due(again);
    expect(await publishPost(deps, again)).toBe('unconfirmed');
    stand.finish((await read(again)).postKey!, 'PUBLISH_COMPLETE');
    expect(await checkPost(deps, again)).toBe('posted');
    expect(took(text)).toHaveLength(1);
  });

  /** A photo post of a connected account, due now, with the person's TikTok choices on it. */
  async function duePhotoPost() {
    const me = await api.person();
    const socialAccountId = await connect(me);
    const jpeg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#3366aa' } }).jpeg().toBuffer();
    const storageKey = `images/${me.accountId}.jpg`;
    const etag = await storage.put(storageKey, jpeg, 'image/jpeg');
    const [photo] = await handle.db
      .insert(media)
      .values({ accountId: me.accountId, kind: 'image', contentType: 'image/jpeg', bytes: jpeg.length, width: 1080, height: 1350, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const post = await seedPost(handle, { text: `A photo post ${Math.random()}`, publishAt: new Date(Date.now() - 1_000), accountId: me.accountId, socialAccountId, network: 'tiktok', networkDetails: CHOSEN });
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: photo!.id, position: 0 });
    return post;
  }
  const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
  /** The posts TikTok took with these words, and the calls that asked it to take one, refused or not. */
  const took = (text: string) => stand.creates.filter((one) => (one.body.post_info as { description?: string }).description === text);
  const asked = () => stand.calls.filter((call) => call === INIT).length;
  /** Something puts the post back to be sent, without a check (it should never happen; if it does, no second post). */
  const putBack = (id: string) => handle.db.update(posts).set({ status: 'scheduled', problem: null, notBefore: null }).where(eq(posts.id, id));

  it('a lost answer after TikTok took the post: the person is asked, and no later try sends it again', async () => {
    const post = await duePhotoPost();
    const calls = asked();
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(took(post.text)).toHaveLength(1);
    // TikTok's name for the post was in the answer that never came: the post keeps Builtiz's own key, which TikTok
    // cannot be asked about. The check asks the person at once.
    expect(await checkPost(deps, post.id)).toBe('skipped');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await publishPost(deps, post.id)).toBe('skipped');
    await putBack(post.id);
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // One call asked TikTok to take it, and TikTok holds it once.
    expect(asked() - calls).toBe(1);
    expect(took(post.text)).toHaveLength(1);
  });

  it('a server error after TikTok took the post: the person is asked, and the post is never failed or sent again', async () => {
    const post = await duePhotoPost();
    const calls = asked();
    stand.next('error_taken');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('skipped');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    await putBack(post.id);
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(asked() - calls).toBe(1);
    expect(took(post.text)).toHaveLength(1);
  });

  it('a worker stopped after the create left: the sweep hands the post to the check, the person is asked, and nothing is sent again', async () => {
    const post = await duePhotoPost();
    const calls = asked();
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    // What a worker that stopped mid-send leaves: the post publishing, its try armed with no outcome, 11 minutes ago.
    await handle.db.update(posts).set({ status: 'publishing', problem: null }).where(eq(posts.id, post.id));
    await handle.db.update(publishAttempts).set({ phase: 'sending', outcome: null, finishedAt: null, error: null, armedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, post.id));
    // The queue delivers the job again while the post is still marked as being sent: it finds nothing to claim.
    expect(await publishPost(deps, post.id)).toBe('skipped');
    await sweep(deps);
    expect((await read(post.id)).status).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('skipped');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(asked() - calls).toBe(1);
    expect(took(post.text)).toHaveLength(1);
  });

  it('a post TikTok named, handed to the check by the sweep, is read by that name and settled, never sent again', async () => {
    const post = await duePhotoPost();
    const calls = asked();
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    const named = await read(post.id);
    expect(named.postKey).toBe(took(post.text)[0]!.publishId);
    await handle.db.update(posts).set({ status: 'publishing', problem: null }).where(eq(posts.id, post.id));
    await handle.db.update(publishAttempts).set({ phase: 'sending', outcome: null, finishedAt: null, error: null, armedAt: sql`now() - interval '11 minutes'` }).where(eq(publishAttempts.postId, post.id));
    await sweep(deps);
    expect((await read(post.id)).status).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('pending');
    stand.finish(named.postKey!, 'PUBLISH_COMPLETE');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(asked() - calls).toBe(1);
    expect(took(post.text)).toHaveLength(1);
  });

  /** The media address served for real while `run` runs, by the API's own route as `host`; the stand-in fetches each photo from it. */
  async function withMediaServed<T>(host: string, run: () => Promise<T>): Promise<T> {
    const server = createServer(express().use(mediaHostRoute({ db: handle.db, storage, keys: networks.keys, host })));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    stand.fetchMedia = true;
    stand.mediaOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      return await run();
    } finally {
      stand.fetchMedia = false;
      delete stand.mediaOrigin;
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it('TikTok fetches the photo from the media address after taking the post, and the post is done once the photo came', async () => {
    await withMediaServed(MEDIA_HOST, async () => {
      const post = await duePhotoPost();
      expect(await publishPost(deps, post.id)).toBe('unconfirmed');
      await stand.fetches();
      // Fetched for real, from the address Builtiz gave, while the post was Checking; nobody told the stand-in to finish.
      expect(took(post.text)[0]!.fetched).toEqual([200]);
      expect(await checkPost(deps, post.id)).toBe('posted');
      expect(took(post.text)).toHaveLength(1);
    });
  });

  it('a photo TikTok really cannot fetch (the media address answers nothing there): the post fails with that reason, and is never sent again', async () => {
    // The route is served under another name, so it answers the address TikTok was given with a 404, as it fails closed.
    await withMediaServed('elsewhere.builtiz.test', async () => {
      const post = await duePhotoPost();
      const calls = asked();
      expect(await publishPost(deps, post.id)).toBe('unconfirmed');
      await stand.fetches();
      expect(took(post.text)[0]!.fetched).toEqual([404]);
      expect(await checkPost(deps, post.id)).toBe('failed');
      expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'fetch_failed' });
      expect(await publishPost(deps, post.id)).toBe('skipped');
      expect(asked() - calls).toBe(1);
      expect(took(post.text)).toHaveLength(1);
    });
  });

  it('TikTok took the post and then could not fetch its photo: failed with that reason, and never sent again', async () => {
    const post = await duePhotoPost();
    const calls = asked();
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    stand.finish((await read(post.id)).postKey!, 'FAILED', 'photo_pull_failed');
    expect(await checkPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'fetch_failed' });
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(await checkPost(deps, post.id)).not.toBe('posted');
    expect(asked() - calls).toBe(1);
    expect(took(post.text)).toHaveLength(1);
  });
});
