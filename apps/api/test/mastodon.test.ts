import { createHash, randomUUID } from 'node:crypto';
import { connectors as realConnectors, MASTODON_SCOPES, type Connector } from '@builtiz/connectors';
import { startMastodonStandIn, type MastodonStandIn } from '@builtiz/connectors/testing';
import { accounts, connectStarts, drafts, media, postMedia, posts, serverApps, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startStorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage } from '../src/media/storage.js';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { settlePlanPosts } from '../src/billing/billing-job.js';
import { readBilling } from '../src/billing/plans.js';
import { createNetworks } from '../src/networks/networks.js';
import { type Networks } from '../src/networks/social-accounts.js';
import { cancel, cancelDraft, schedule } from '../src/posts.js';
import { READ_FIRST_MS, readBeforeNewPost } from '../src/read-before-new-post.js';
import { checkPost, claimPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, queuedJobs, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Mastodon, against a stand-in Mastodon (`packages/connectors/src/testing/mastodon-stand-in.ts`): the shared suite,
 * then the whole connect by address through the API, and posting once through the engine.
 */

const returnTo = 'https://app.builtiz.test/api/social-accounts/mastodon/return';

/** Mastodon for the shared suite: the person allows Builtiz on their server's page; a lost reply is read back by its words. */
async function mastodonHarness(): Promise<Harness> {
  const stand = await startMastodonStandIn();
  stand.autoAllow = true;
  const real = realConnectors({ mastodon: { standInUrl: stand.url } }).mastodon;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  let refreshes = 0;
  // The connector as it is, with its renewals counted.
  const connector: Connector = { ...real, refresh: async (...args) => ((refreshes += 1), real.refresh(...args)) };
  return {
    network: 'mastodon',
    connector,
    async signIn() {
      const serverUrl = await real.findServer!('@builder@social.example', base);
      const app = { serverUrl, ...(await real.registerApp!(serverUrl, returnTo, base)) };
      const verifier = 'suite-verifier-0123456789-0123456789-0123456789';
      const page = await fetch(real.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), app }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return real.finishConnect!({ code, returnTo, codeVerifier: verifier, app }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'disabled' : step))),
    // Mastodon's sign-ins do not end with time; this is the stand-in refusing until the sign-in is checked again.
    expirePass: () => stand.next('expired'),
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => refreshes,
    records: ({ text }) => stand.postsOf('social.example', 'builder', text),
    images: {
      uploads: () => stand.uploads,
      // The post's own attachments, each with its description, in the post's order.
      descriptions: ({ text }) => {
        const post = stand.posts.find((one) => !one.deleted && one.text === text);
        return post ? post.mediaIds.map((id) => stand.media.get(id)?.description ?? `no upload ${id}`) : undefined;
      },
      failNextUpload: () => stand.failUploads(1, 500),
      // Mastodon deletes an upload no post uses after a day: the create answers "not found or already attached".
      forgetUploads: () => stand.next('media_gone'),
    },
    close: () => stand.close(),
  };
}

describeConnector('Mastodon', mastodonHarness, { images: true });

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: MastodonStandIn;
let networks: Networks;
let deps: PublisherDeps;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startMastodonStandIn();
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, MASTODON_DEV_URL: stand.url });
  api = await testApp(handle, queue, { networks });
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts}, ${serverApps} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
  stand.forgetRegistrations();
  stand.posts.length = 0;
  stand.autoAllow = false;
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

/**
 * Starts a connect by address and uses the server's page as a person would: Authorize as `as` (the name in the
 * page's form), or Deny; then back to Builtiz. Answers where Builtiz sent the browser.
 */
async function connectByAddress(person: TestPerson, address: string, press: { as: string } | 'Deny' = { as: address.replace(/^@/, '').split('@')[0]! }, more: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address, ...more }), 200);
  const page = await (await fetch(started.body.address)).text();
  let back: URL;
  if (press === 'Deny') {
    back = new URL(/<a href="([^"]+)">Deny<\/a>/.exec(page)![1]!.replaceAll('&#38;', '&'));
  } else {
    const action = /<form action="([^"]+)"/.exec(page)![1]!;
    const fields = [...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(([, name, value]) => [name!, value!.replaceAll('&#38;', '&')]);
    const allow = new URL(action);
    for (const [name, value] of fields) allow.searchParams.set(name!, value!);
    allow.searchParams.set('username', press.as);
    const answer = await fetch(allow, { redirect: 'manual' });
    back = new URL(answer.headers.get('location')!);
  }
  return new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test');
}

describe('connecting Mastodon through the API', () => {
  it('is offered with no app values of ours', () => {
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).offered).toContain('mastodon');
    expect(networks.offered).toContain('mastodon');
  });

  it('connects by address: the server is registered once, the person is saved with their address and the server\'s limit', async () => {
    const person = await api.person();
    const landed = await connectByAddress(person, '@maya@big.example');
    expect(landed.pathname).toBe('/social-accounts');
    const id = landed.searchParams.get('connected')!;
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ network: 'mastodon', handle: 'maya@big.example', name: 'Maya', textMax: 1000, serverUrl: `${stand.url}/s/big.example`, status: 'connected', signInEndsAt: null });
    // A second person from the same server uses the same app.
    const other = await api.person();
    await connectByAddress(other, '@sam@big.example');
    expect(stand.registrations.get('big.example')).toBe(1);
    const apps = await handle.db.select().from(serverApps);
    expect(apps).toHaveLength(1);
    // The secret and the sign-in are stored encrypted.
    const [secrets] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
    expect(secrets!.secrets).not.toMatch(/token/);
    expect(apps[0]!.clientSecret).not.toBe('');
  });

  it('registers again on a server whose app was registered with other scopes (before images), and the person connects', async () => {
    const person = await api.person();
    await connectByAddress(person, '@maya@social.example');
    const [first] = await handle.db.select().from(serverApps);
    expect(first!.scopes).toBe(MASTODON_SCOPES);
    // The app as it was registered before images: without `write:media`, and with no scopes kept.
    const old = (await (
      await fetch(`${first!.serverUrl}/api/v1/apps`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Builtiz', redirect_uris: first!.returnTo, scopes: 'read:accounts read:statuses write:statuses' }),
      })
    ).json()) as { client_id: string; client_secret: string };
    const secret = networks.keys!.encrypt(old.client_secret, `server_apps:mastodon:${first!.serverUrl}:client_secret`);
    await handle.db.update(serverApps).set({ clientId: old.client_id, clientSecret: secret, scopes: null });
    const registered = stand.registrations.get('social.example') ?? 0;
    const other = await api.person();
    const landed = await connectByAddress(other, '@sam@social.example');
    expect(landed.searchParams.get('connected')).toBeTruthy();
    expect(stand.registrations.get('social.example')).toBe(registered + 1);
    const apps = await handle.db.select().from(serverApps);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ scopes: MASTODON_SCOPES });
    expect(apps[0]!.clientId).not.toBe(old.client_id);
    expect(MASTODON_SCOPES.split(' ')).toContain('write:media');
  });

  it('leaves the limit empty on a server with the default 500', async () => {
    const person = await api.person();
    const id = (await connectByAddress(person, 'maya@social.example')).searchParams.get('connected')!;
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ handle: 'maya@social.example', textMax: null });
  });

  it('Deny on the server\'s page connects nothing and says so', async () => {
    const person = await api.person();
    const landed = await connectByAddress(person, '@maya@social.example', 'Deny');
    expect(landed.searchParams.get('problem')).toBe('canceled');
    expect(await handle.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it('refuses an address it cannot use, in plain words', async () => {
    const person = await api.person();
    for (const [address, problem] of [['maya', 'address_shape'], ['@nobody@social.example', 'address_not_found']] as const) {
      const answer = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address }), 400);
      expect(answer.body.problem).toBe(problem);
    }
  });

  it('a reconnect as someone else on that server is refused, and the account stays as it was', async () => {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@social.example')).searchParams.get('connected')!;
    const again = await connectByAddress(person, '', { as: 'sam' }, { socialAccountId: id });
    expect(again.searchParams.get('problem')).toBe('other_account');
    const same = await connectByAddress(person, '', { as: 'maya' }, { socialAccountId: id });
    expect(same.searchParams.get('connected')).toBe(id);
  });

  it('keeps a later disconnect during address discovery for a generic Connect', async () => {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@social.example')).searchParams.get('connected')!;
    const post = await seedPost(handle, {
      text: 'Keep this scheduled post on hold',
      publishAt: new Date(Date.now() + 60_000),
      accountId: person.accountId,
      socialAccountId: id,
      network: 'mastodon',
    });
    const connector = networks.connectors.mastodon;
    const findServer = connector.findServer!.bind(connector);
    const discovery = vi.spyOn(connector, 'findServer').mockImplementationOnce(async (...args) => {
      const server = await findServer(...args);
      // Finish Disconnect before address discovery returns and the earlier Connect stores its start.
      expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
      expectStatus(await person.agent.delete(`/api/social-accounts/${id}`), 200);
      return server;
    });
    try {
      const landed = await connectByAddress(person, '@maya@social.example');
      expect(discovery).toHaveBeenCalledTimes(1);
      expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'mastodon', problem: 'connection_changed' });
      const [profile] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(profile?.status).toBe('disconnected');
      expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id))).toHaveLength(0);
      const [held] = await handle.db.select().from(posts).where(eq(posts.id, post.id));
      expect(held).toMatchObject({ status: 'on_hold', problem: 'disconnected' });
    } finally {
      discovery.mockRestore();
    }
    const fresh = await connectByAddress(person, '@maya@social.example');
    expect(fresh.searchParams.get('connected')).toBe(id);
  });

  it('Disconnect ends the sign-in on the server too', async () => {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@social.example')).searchParams.get('connected')!;
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    const verifies = stand.verifies;
    expectStatus(await person.agent.delete(`/api/social-accounts/${id}`), 200);
    // The token no longer works: a post through it would answer 401.
    const connector = networks.connectors.mastodon;
    await expect(connector.refresh({ networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: row!.serverUrl }, { token: 'gone' }, networks.base)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
    expect(stand.verifies).toBe(verifies + 1);
  });
});

describe('posting to Mastodon once', () => {
  async function connected() {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@social.example')).searchParams.get('connected')!;
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    const [account] = await handle.db.select().from(accounts).where(eq(accounts.id, row!.accountId));
    return { row: row!, account: account! };
  }
  const postRow = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  it('posts with the post\'s key as Idempotency-Key, and keeps the server\'s link', async () => {
    const { row } = await connected();
    const post = await seedPost(handle, { text: 'Shipped dark mode https://example.com', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    expect(await publishPost(deps, post.id)).toBe('posted');
    const done = await postRow(post.id);
    expect(stand.posts).toHaveLength(1);
    expect(stand.posts[0]!.key).toBe(done.postKey);
    expect(done.url).toBe(`https://social.example/@maya/${stand.posts[0]!.id}`);
  });

  it.each(['wrong author', 'missing media'])('a Mastodon receipt with %s waits for the person without another send or check', async (problem) => {
    const { row } = await connected();
    const words = 'Delivered with a picture';
    const post = await seedPost(handle, { text: words, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    const files = await startStorageStandIn();
    try {
      const storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
      const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#883366' } }).jpeg().toBuffer();
      const storageKey = `media/${row.accountId}/${randomUUID()}`;
      const etag = await storage.put(storageKey, picture, 'image/jpeg');
      const [file] = await handle.db.insert(media).values({
        accountId: row.accountId, kind: 'image', contentType: 'image/jpeg', bytes: picture.length, width: 64, height: 48,
        etag, storageKey, uploadedAt: new Date(),
      }).returning();
      await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file!.id, position: 0 });

      const http = guardedHttp({ allowLocal: true });
      const routed = networkRouter(handle.db, { ...networks, storage, base: { ...networks.base, http: {
        async request(request) {
          const answer = await http.request(request);
          if (request.method !== 'POST' || !new URL(request.url).pathname.endsWith('/api/v1/statuses') || answer.status !== 200) return answer;
          const receipt = JSON.parse(answer.body.toString('utf8'));
          const changed = problem === 'wrong author' ? { account: { ...receipt.account, id: 'another-account' } } : { media_attachments: [] };
          return { ...answer, body: Buffer.from(JSON.stringify({ ...receipt, ...changed })) };
        },
      } } }, new FakeNetwork());
      const publisher = { ...deps, network: routed };
      const creates = stand.creates;

      expect(await publishPost(publisher, post.id)).toBe('unconfirmed');
      expect(await postRow(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      expect(await queuedJobs(handle, 'check-post', post.id)).toEqual([]);
      expect(await checkPost(publisher, post.id)).toBe('skipped');
      expect(await publishPost(publisher, post.id)).toBe('skipped');
      expect(stand.creates - creates).toBe(1);
      expect(stand.posts).toHaveLength(1);
      expect(stand.posts[0]!.mediaIds).toHaveLength(1);
    } finally {
      await files.stop();
    }
  });

  it('a lost reply checked after the hour, when the server forgot the key, is found by its words: one post', async () => {
    const { row } = await connected();
    const post = await seedPost(handle, { text: 'A lost reply, found later', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    const creates = stand.creates;
    stand.next('lost_reply');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    stand.advance(2 * 3_600_000);
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(await postRow(post.id)).toMatchObject({ status: 'posted', externalId: stand.posts[0]!.id });
    expect(stand.postsOf('social.example', 'maya', 'A lost reply, found later')).toBe(1);
    expect(stand.creates).toBe(creates + 1);
  });

  it('a 500 after the server stored the post is found by its words, never sent twice', async () => {
    const { row } = await connected();
    const post = await seedPost(handle, { text: 'Stored, then an error', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    stand.next('error_after');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(stand.postsOf('social.example', 'maya', 'Stored, then an error')).toBe(1);
  });

  it('a busy server (503) is checked, found absent, and the post fails with our own reason', async () => {
    const { row } = await connected();
    const post = await seedPost(handle, { text: 'Server busy', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    stand.next('unavailable');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post.id)).toBe('failed');
    expect(await postRow(post.id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    expect(stand.posts).toHaveLength(0);
  });

  /** A draft scheduled on Mastodon through the API, due now, whose send was lost and whose first read found nothing. */
  async function failedAsNotFound(text: string) {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@social.example')).searchParams.get('connected')!;
    const made = (await person.agent.post('/api/drafts').send({ title: '', text })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }), 201).body;
    const postId = scheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.next('lost_reply');
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    // The server has it, but does not show it yet: the read a minute later finds nothing.
    const late = stand.posts.splice(0);
    expect(await checkPost(deps, postId)).toBe('failed');
    expect(await postRow(postId)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    // Long enough ago that no late answer of the send itself can still arrive (`nothingCanStillPost`).
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`, [postId]);
    const again = async () => {
      const draft = (await person.agent.get(`/api/drafts/${made.id}`)).body;
      return person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id });
    };
    return { person, draftId: made.id as string, postId, late, again };
  }

  it('Schedule again on a post that failed as not found reads Mastodon once more: a post the server stored late is Posted, and nothing new is sent (Register 13 Dec, 27)', async () => {
    const { draftId, postId, late, again } = await failedAsNotFound('Stored late by the server');
    stand.posts.push(...late);
    const creates = stand.creates;
    const answer = await again();
    expect(answer.status).toBe(200);
    expect(answer.body.posts).toEqual([expect.objectContaining({ id: postId, state: 'posted' })]);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, draftId))).map((row) => row.status)).toEqual(['posted']);
    expect(await postRow(postId)).toMatchObject({ status: 'posted', externalId: late[0]!.id, problem: null });
    expect(stand.creates).toBe(creates);
    expect(stand.postsOf('social.example', 'maya', 'Stored late by the server')).toBe(1);
  });

  it("Post now when Mastodon cannot be read describes only what this attempt sent", async () => {
    const { person, draftId, postId } = await failedAsNotFound('Delivery is unclear');
    stand.readsDown = true;
    try {
      const draft = await person.agent.get(`/api/drafts/${draftId}`).expect(200);
      const answer = await person.agent.post(`/api/drafts/${draftId}/schedule`)
        .send({ revision: draft.body.revision, now: true }).expect(400);
      expect(answer.body.message).toContain('Nothing new was posted.');
      expect(await postRow(postId)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    } finally {
      stand.readsDown = false;
    }
  });

  it('Schedule again when Mastodon cannot be read asks the person without logging the provider answer: "It\'s not there" lets it go ahead with no more reads (Register 13 Dec, 42)', async () => {
    const { person, draftId, postId, again } = await failedAsNotFound('Never stored');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stand.readsDown = true;
    try {
      const refused = await again();
      expect(refused.status).toBe(400);
      expect(log).toHaveBeenCalledWith('[schedule] the read before a new Mastodon post failed');
      expect(log.mock.calls.flat().join(' ')).not.toContain('503');
      expect(refused.body.message).toBe('Builtiz couldn\'t check whether the post that failed is on Mastodon. Nothing was scheduled. That post now waits for you under Scheduled. Look for it on Mastodon, then press "It\'s on Mastodon" or "It\'s not there".');
      // Handed to the person, as any post Builtiz cannot settle; nothing new was written.
      expect((await handle.db.select().from(posts).where(eq(posts.draftId, draftId))).map((row) => [row.status, row.problem])).toEqual([['unconfirmed', 'unclear']]);
      // While it waits for the answer, neither press makes a second post.
      expect((await again()).status).toBe(200);
      expect((await person.agent.post(`/api/posts/${postId}/cancel`).send({})).status).toBe(409);
      expect((await handle.db.select().from(posts).where(eq(posts.draftId, draftId))).map((row) => row.status)).toEqual(['unconfirmed']);
      // "It's not there": the person has looked, so Schedule again goes ahead, with Mastodon still unreadable.
      expectStatus(await person.agent.post(`/api/posts/${postId}/settle`).send({ posted: false }), 200);
      expect((await again()).status).toBe(201);
    } finally {
      stand.readsDown = false;
      log.mockRestore();
    }
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draftId));
    expect(rows.map((row) => row.status).sort()).toEqual(['canceled', 'scheduled']);
    expect(rows.find((row) => row.status === 'canceled')!.id).toBe(postId);
  });

  it('Schedule again when Mastodon clearly does not have the post goes ahead; "It\'s on Mastodon" after a failed read marks it Posted', async () => {
    const absent = await failedAsNotFound('Never stored, read fine');
    expect((await absent.again()).status).toBe(201);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, absent.draftId))).map((row) => row.status).sort()).toEqual(['canceled', 'scheduled']);

    const there = await failedAsNotFound('Stored late, unreadable');
    stand.readsDown = true;
    try {
      expect((await there.again()).status).toBe(400);
    } finally {
      stand.readsDown = false;
    }
    expectStatus(await there.person.agent.post(`/api/posts/${there.postId}/settle`).send({ posted: true }), 200);
    expect((await there.again()).status).toBe(200);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, there.draftId))).map((row) => row.status)).toEqual(['posted']);
  });

  /**
   * Two presses at once (review, 13 Dec): the second press reads Mastodon while the first one, which read "not there",
   * sets the old post aside; then the server shows the old post, and the second read finds it.
   */
  type Failed = Awaited<ReturnType<typeof failedAsNotFound>>;
  // Pause only the competing status lookup. A fixed delay can expire before the
  // other transaction has finished, which tests a different order of events.
  async function withPendingStatusRead<T>(start: () => Promise<T>, intervene: () => Promise<void>): Promise<T> {
    const http = networks.base.http;
    const request = http.request.bind(http);
    let waiting = false;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(http, 'request').mockImplementation(async input => {
      if (!waiting && input.method === 'GET' && new URL(input.url).pathname.endsWith('/statuses')) {
        waiting = true;
        await gate;
      }
      return request(input);
    });
    try {
      const result = start();
      await expect.poll(() => waiting, { timeout: 5_000 }).toBe(true);
      await intervene();
      release();
      return await result;
    } finally {
      release();
      spy.mockRestore();
    }
  }

  async function foundAfterAnotherPress(text: string, first: (failed: Failed) => Promise<unknown>, second: (failed: Failed) => Promise<{ status: number; body: { message?: string } }> = (failed) => failed.again(), before?: (failed: Failed) => Promise<unknown>) {
    const failed = await failedAsNotFound(text);
    await before?.(failed);
    const answer = await withPendingStatusRead(() => second(failed), async () => {
      await first(failed);
      stand.posts.push(...failed.late);
    });
    return { failed, second: answer };
  }
  const statuses = async (draftId: string) => (await handle.db.select().from(posts).where(eq(posts.draftId, draftId))).map((row) => row.status).sort();
  /** The first press's new post, as the second press finds it. */
  const replacement = async (failed: Failed) => (await handle.db.select().from(posts).where(and(eq(posts.draftId, failed.draftId), sql`${posts.id} <> ${failed.postId}`)))[0]!;
  const scheduledAgain = async (failed: Failed) => {
    const answer = await failed.again();
    expect(answer.status, JSON.stringify(answer.body)).toBe(201);
    return replacement(failed);
  };
  const FOUND = "Builtiz found the post that failed on Mastodon, after it had been scheduled again.";
  const LOOK = 'Look on Mastodon: if the post is there twice, delete one. Do not schedule this draft there again.';

  it('Move to drafts and Schedule again at once, and the post shows up on Mastodon between their reads: nothing new is written', async () => {
    const { failed, second } = await foundAfterAnotherPress('Stored late, two presses', (one) => one.person.agent.post(`/api/posts/${one.postId}/cancel`).send({}).expect(200));
    expect(second.status).toBe(400);
    expect(second.body.message).toBe('Builtiz found the post that failed on Mastodon, after it was moved or scheduled again somewhere else. Nothing was scheduled. It is on Mastodon already: do not schedule this draft there again.');
    expect(await statuses(failed.draftId)).toEqual(['canceled']);
    expect(stand.postsOf('social.example', 'maya', 'Stored late, two presses')).toBe(1);
  });

  it('two Schedule again presses at once, and the post shows up between their reads: the new post is stopped, so nothing waits to post twice', async () => {
    const { failed, second } = await foundAfterAnotherPress('Stored late, pressed twice', scheduledAgain);
    expect(second.status).toBe(400);
    expect(second.body.message).toBe(`${FOUND} Nothing new was scheduled or posted. Builtiz stopped the new post, so the post is on Mastodon once. Do not schedule this draft there again.`);
    expect(await statuses(failed.draftId)).toEqual(['canceled', 'canceled']);
    expect(stand.postsOf('social.example', 'maya', 'Stored late, pressed twice')).toBe(1);
  });

  it('Schedule again, then Move to drafts on the old post at once: the second press says it stopped the new post, never "nothing was moved"', async () => {
    const { failed, second } = await foundAfterAnotherPress('Stored late, then moved', scheduledAgain, (one) => one.person.agent.post(`/api/posts/${one.postId}/cancel`).send({}).then((answer) => answer));
    expect(second.status).toBe(409);
    expect(second.body.message).toBe(`${FOUND} Nothing new was scheduled or posted. Builtiz stopped the new post, so the post is on Mastodon once. Do not schedule this draft there again.`);
    expect(await statuses(failed.draftId)).toEqual(['canceled', 'canceled']);
  });

  it('the same, when the new post was claimed for sending: it cannot be stopped, and the person is told to look', async () => {
    const { failed, second } = await foundAfterAnotherPress('Stored late, new one sending', async (one) => {
      const fresh = await scheduledAgain(one);
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, fresh.id));
      expect(await claimPost(deps, fresh.id)).toMatchObject({ post: expect.objectContaining({ id: fresh.id }) });
    });
    expect(second.status).toBe(400);
    expect(second.body.message).toBe(`${FOUND} Nothing was scheduled. Builtiz was posting the new one and could not stop it. ${LOOK}`);
    expect(await statuses(failed.draftId)).toEqual(['canceled', 'publishing']);
  });

  it('the same, when the new post already went out: the person is told it is there twice', async () => {
    const { failed, second } = await foundAfterAnotherPress('Stored late, new one posted', async (one) => {
      const fresh = await scheduledAgain(one);
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, fresh.id));
      expect(await publishPost(deps, fresh.id)).toBe('posted');
    });
    expect(second.status).toBe(400);
    expect(second.body.message).toBe(`${FOUND} Nothing was scheduled. Builtiz had already posted the new one, so the post is on Mastodon twice. Delete one there.`);
    expect(await statuses(failed.draftId)).toEqual(['canceled', 'posted']);
    expect(stand.postsOf('social.example', 'maya', 'Stored late, new one posted')).toBe(2);
  });

  it('the same, when the new post was sent and is being checked, or was tried and failed: each says what is true', async () => {
    const checking = await foundAfterAnotherPress('Stored late, new one checking', async (one) => {
      const fresh = await scheduledAgain(one);
      await handle.db.update(posts).set({ status: 'unconfirmed' }).where(eq(posts.id, fresh.id));
    });
    expect(checking.second.body.message).toBe(`${FOUND} Nothing was scheduled. Builtiz had sent the new one and is still checking whether it went out. ${LOOK}`);
    expect(await statuses(checking.failed.draftId)).toEqual(['canceled', 'unconfirmed']);

    const tried = await foundAfterAnotherPress('Stored late, new one tried', async (one) => {
      const fresh = await scheduledAgain(one);
      await handle.db.update(posts).set({ status: 'failed', problem: 'network_unreachable' }).where(eq(posts.id, fresh.id));
      await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, armed_at, finished_at) values ($1, 'done', 'not_sent', now(), now(), now())`, [fresh.id]);
    });
    expect(tried.second.body.message).toBe(`${FOUND} Nothing was scheduled. Builtiz had already tried to post the new one. ${LOOK}`);
    expect(await statuses(tried.failed.draftId)).toEqual(['canceled', 'failed']);
  });

  /**
   * Plans on (Free: 15 posts a plan month off X), signed up a day ago so every post below is in the first plan month:
   * `posted` posts already posted, and `later`, scheduled after the failed post's new time. Answers `later`'s id and
   * `full`, which posts one more and runs the plan's settle, so the month's latest post waits for the plan.
   */
  async function planNearlyFull(failed: Failed, posted = 14) {
    const [old] = await handle.db.select().from(posts).where(eq(posts.id, failed.postId));
    await handle.db.execute(sql`update accounts set created_at = now() - interval '1 day' where id = ${old!.accountId}::uuid`);
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${old!.accountId}=free` });
    const write = async (status: 'posted' | 'scheduled', hours: number) => {
      const [draft] = await handle.db.insert(drafts).values({ accountId: old!.accountId }).returning();
      const [row] = await handle.db.insert(posts).values({ accountId: old!.accountId, draftId: draft!.id, text: `other ${hours}`, publishAt: new Date(Date.now() + hours * 3_600_000), socialAccountId: old!.socialAccountId, network: 'mastodon', status }).returning();
      return row!.id;
    };
    for (let i = 0; i < posted; i += 1) await write('posted', (i + 1) / 1000);
    const later = await write('scheduled', 3);
    const full = async () => {
      await write('posted', 0.02);
      await settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, old!.accountId);
    };
    return { later, full };
  }
  const statusOf = async (id: string) => (await handle.db.select({ status: posts.status, problem: posts.problem }).from(posts).where(eq(posts.id, id)))[0]!;

  it('a press that stops the new post frees its place in the plan month: a post held for the plan behind it goes back to waiting (review, 13 Dec)', async () => {
    let later = '';
    let plan: Awaited<ReturnType<typeof planNearlyFull>>;
    try {
      const { failed, second } = await foundAfterAnotherPress(
        'Stored late, a plan behind it',
        async (one) => {
          await scheduledAgain(one);
          // One more post takes the month's last place: the post after the new one waits for the plan.
          await plan.full();
          expect(await statusOf(later)).toEqual({ status: 'on_hold', problem: 'needs_plan' });
        },
        undefined,
        async (one) => ((plan = await planNearlyFull(one, 13)), (later = plan.later)),
      );
      expect(second.status).toBe(400);
      expect(await statuses(failed.draftId)).toEqual(['canceled', 'canceled']);
      expect(await statusOf(later)).toEqual({ status: 'scheduled', problem: null });
    } finally {
      networks.billing = undefined;
    }
  });

  it('the same when the second press is Move to drafts', async () => {
    let later = '';
    let plan: Awaited<ReturnType<typeof planNearlyFull>>;
    try {
      const { second } = await foundAfterAnotherPress(
        'Stored late, moved, a plan behind it',
        async (one) => {
          await scheduledAgain(one);
          await plan.full();
          expect(await statusOf(later)).toEqual({ status: 'on_hold', problem: 'needs_plan' });
        },
        (one) => one.person.agent.post(`/api/posts/${one.postId}/cancel`).send({}).then((answer) => answer),
        async (one) => ((plan = await planNearlyFull(one, 13)), (later = plan.later)),
      );
      expect(second.status).toBe(409);
      expect(await statusOf(later)).toEqual({ status: 'scheduled', problem: null });
    } finally {
      networks.billing = undefined;
    }
  });

  it('a failed post handed to the person takes a place in the plan month again: the post after it waits for the plan', async () => {
    const failed = await failedAsNotFound('Unreadable, a plan behind it');
    try {
      // Its new time only puts it in the plan month; the read decides what happens to it.
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() + 60_000) }).where(eq(posts.id, failed.postId));
      const { later } = await planNearlyFull(failed);
      expect(await statusOf(later)).toEqual({ status: 'scheduled', problem: null });
      stand.readsDown = true;
      expect((await failed.again()).status).toBe(400);
      expect(await statusOf(failed.postId)).toEqual({ status: 'unconfirmed', problem: 'unclear' });
      expect(await statusOf(later)).toEqual({ status: 'on_hold', problem: 'needs_plan' });
    } finally {
      stand.readsDown = false;
      networks.billing = undefined;
    }
  });

  /** The read itself, as an AI assistant's press makes it, with `change` made while Mastodon is read. */
  async function assistantRead(text: string, change: (failed: Failed) => Promise<unknown>) {
    const failed = await failedAsNotFound(text);
    const [mine] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, failed.postId));
    return withPendingStatusRead(
      () => readBeforeNewPost(networks, READ_FIRST_MS, 'assistant')(handle.db, mine!.accountId, { draftId: failed.draftId }),
      async () => {
        await change(failed);
        stand.posts.push(...failed.late);
      },
    );
  }

  it("an AI assistant's press that finds the post after another press is told what to tell or ask the person", async () => {
    expect(await assistantRead('Assistant, moved meanwhile', (one) => one.person.agent.post(`/api/posts/${one.postId}/cancel`).send({}).expect(200))).toEqual({
      refusal: { reason: 'Builtiz found the post that failed on Mastodon, after it was moved or scheduled again somewhere else.', more: 'It is on Mastodon already: tell the person, and do not schedule this draft there again.' },
    });
    expect(await assistantRead('Assistant, scheduled meanwhile', scheduledAgain)).toEqual({
      refusal: { reason: FOUND, outcome: 'Nothing new was scheduled or posted.', more: 'Builtiz stopped the new post, so the post is on Mastodon once. Tell the person, and do not schedule this draft there again.' },
    });
    expect(
      await assistantRead('Assistant, sending meanwhile', async (one) => {
        const fresh = await scheduledAgain(one);
        await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, fresh.id));
        await claimPost(deps, fresh.id);
      }),
    ).toEqual({
      refusal: { reason: FOUND, more: 'Builtiz was posting the new one and could not stop it. Ask the person to look on Mastodon: if the post is there twice, they delete one. Do not schedule this draft there again.' },
    });
  });

  it('a press that names other social accounts reads nothing: the failed post on this one is not its to replace', async () => {
    const other = await failedAsNotFound('Failed here, pressed elsewhere');
    const [mine] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, other.postId));
    const reads = stand.reads;
    expect(await readBeforeNewPost(networks)(handle.db, mine!.accountId, { draftId: other.draftId, socialAccountIds: ['00000000-0000-4000-8000-000000000000'] })).toEqual({ absent: [] });
    expect(stand.reads).toBe(reads);
    // Named, it is read.
    expect(await readBeforeNewPost(networks)(handle.db, mine!.accountId, { draftId: other.draftId })).toEqual({ absent: [other.postId] });
    expect(stand.reads).toBeGreaterThan(reads);
  });

  it("an AI assistant's refusal says what to ask the person, and names no button", async () => {
    const unread = await failedAsNotFound('Stored late, an assistant schedules');
    const [mine] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, unread.postId));
    stand.readsDown = true;
    try {
      const answer = await readBeforeNewPost(networks, READ_FIRST_MS, 'assistant')(handle.db, mine!.accountId, { postId: unread.postId });
      expect(answer).toEqual({
        refusal: {
          reason: "Builtiz couldn't check whether the post that failed is on Mastodon.",
          more: 'That post now waits for the person under Scheduled in Builtiz. Ask them to look for it on Mastodon, then to say in Builtiz whether it is there.',
        },
      });
    } finally {
      stand.readsDown = false;
    }
  });

  it('a read that takes too long asks the person; when it then finds the post, the post is Posted all the same', async () => {
    const slow = await failedAsNotFound('Stored late, read slowly');
    stand.posts.push(...slow.late);
    const [mine] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, slow.postId));
    // The server takes longer than the read is given.
    stand.readDelayMs = 2_500;
    try {
      const answer = await readBeforeNewPost(networks, 50)(handle.db, mine!.accountId, { postId: slow.postId });
      expect(answer).toMatchObject({ refusal: { reason: "Builtiz couldn't check whether the post that failed is on Mastodon." } });
      expect(await postRow(slow.postId)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      // The read was left to finish, and it found the post.
      await expect.poll(async () => (await postRow(slow.postId)).status, { timeout: 10_000 }).toBe('posted');
    } finally {
      stand.readDelayMs = 0;
    }
    expect(await postRow(slow.postId)).toMatchObject({ problem: null });
  });

  it('Move to drafts reads Mastodon first too, for one post and for the whole draft, so Move to drafts then Schedule cannot post twice (Register 13 Dec, 42)', async () => {
    // Stored late: the post is Posted, and it is too late to move it.
    const late = await failedAsNotFound('Stored late, then Move to drafts');
    stand.posts.push(...late.late);
    expect((await late.person.agent.post(`/api/posts/${late.postId}/cancel`).send({})).status).toBe(409);
    expect(await postRow(late.postId)).toMatchObject({ status: 'posted' });
    const whole = await failedAsNotFound('Stored late, then the whole draft moved');
    stand.posts.push(...whole.late);
    expect((await whole.person.agent.post(`/api/drafts/${whole.draftId}/cancel`).send({})).status).toBe(409);
    expect(await postRow(whole.postId)).toMatchObject({ status: 'posted' });
    expect(stand.postsOf('social.example', 'maya', 'Stored late, then the whole draft moved')).toBe(1);

    // Unreadable: refused in plain words, and the person is asked.
    const unread = await failedAsNotFound('Unreadable, then Move to drafts');
    stand.readsDown = true;
    try {
      const refused = await unread.person.agent.post(`/api/posts/${unread.postId}/cancel`).send({});
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe('Builtiz couldn\'t check whether the post that failed is on Mastodon. Nothing was moved to drafts. That post now waits for you under Scheduled. Look for it on Mastodon, then press "It\'s on Mastodon" or "It\'s not there".');
      expect(await postRow(unread.postId)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    } finally {
      stand.readsDown = false;
    }

    // Clearly not there: moved to drafts.
    const gone = await failedAsNotFound('Not there, then Move to drafts');
    expectStatus(await gone.person.agent.post(`/api/posts/${gone.postId}/cancel`).send({}), 200);
    expect(await postRow(gone.postId)).toMatchObject({ status: 'canceled' });

    // A post that failed as not found only after the press's read began was not read: a read that names no post, or
    // other posts, sets nothing aside, by Move to drafts or by Schedule again (the race, made to happen).
    const raced = await failedAsNotFound('Failed after the read began');
    const [mine] = await handle.db.select({ accountId: posts.accountId, socialAccountId: posts.socialAccountId }).from(posts).where(eq(posts.id, raced.postId));
    expect(await cancel(handle.db, mine!.accountId, raced.postId, [unread.postId])).toEqual({ kind: 'needs_read', network: 'mastodon' });
    const draft = (await raced.person.agent.get(`/api/drafts/${raced.draftId}`)).body;
    const pressed = await schedule(handle.db, queue, mine!.accountId, raced.draftId, { revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000), socialAccountIds: [mine!.socialAccountId!] }, undefined, undefined, async () => ({ absent: [] }));
    expect(pressed).toEqual({ kind: 'not_yet' });
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, raced.draftId))).map((row) => [row.status, row.problem])).toEqual([['failed', 'not_found_after_check']]);

    // A caller that did not read (an assistant's unschedule, any later one) cannot set such a post aside.
    const unasked = await failedAsNotFound('Not read first');
    const [owner] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, unasked.postId));
    expect(await cancel(handle.db, owner!.accountId, unasked.postId)).toEqual({ kind: 'needs_read', network: 'mastodon' });
    expect(await cancelDraft(handle.db, owner!.accountId, unasked.draftId)).toMatchObject({ kind: 'nothing' });
    expect(await postRow(unasked.postId)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
  });

  it('a post over the server\'s limit is refused by the server as too long', async () => {
    const { row } = await connected();
    // Written straight in: the API refuses it at Schedule; this is the server's own check, as a last guard.
    const post = await seedPost(handle, { text: 'a'.repeat(501), publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    expect(await publishPost(deps, post.id)).toBe('failed');
    expect(await postRow(post.id)).toMatchObject({ status: 'failed', problem: 'too_long' });
  });

  it('a sign-in the person removed on their server puts the posts on hold, after one check', async () => {
    const { row } = await connected();
    const post = await seedPost(handle, { text: 'Removed', publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'mastodon' });
    stand.revokeAll('social.example');
    const verifies = stand.verifies;
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(stand.verifies).toBe(verifies + 1);
    expect(await postRow(post.id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
  });
});
