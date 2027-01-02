import { connectors as realConnectors } from '@builtiz/connectors';
import { startThreadsStandIn, type ThreadsStandIn } from '@builtiz/connectors/testing';
import { connectStarts, drafts, media, posts, publishAttempts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { postImageAddress } from '../src/media/post-images.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { renewQuietSignIns, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

const DAY = 86_400_000;
const MAYA = '17841400000000001';
const SAM = '17841400000000002';
const RINA = '17841400000000003';

/**
 * Threads, against a stand-in Threads: the person allows Builtiz on its page, a post is a container then its publish,
 * and a lost reply is checked exactly by the container. Its tokens are two days old when the suite starts, so a
 * renewal (which Threads allows only for a token a day old) can be tried.
 */
async function threadsHarness(): Promise<Harness> {
  const stand = await startThreadsStandIn();
  stand.addPerson(MAYA, 'maya.builds', 'A builder');
  stand.tokenAgeMs = 2 * DAY;
  const connector = realConnectors({ threads: { appId: stand.appId, appSecret: stand.appSecret, authUrl: stand.url, apiUrl: stand.url, publishAfterMs: 0 } }).threads;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date(Date.now() - 2 * DAY) };
  const returnTo = 'https://app.builtiz.test/api/social-accounts/threads/return';
  return {
    network: 'threads',
    connector,
    async signIn() {
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: 'suite-challenge' }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: 'suite-verifier' }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step))),
    // The token ran out in the wait between the container and the publish: Threads still renews it.
    expirePass: () => stand.expirePasses(),
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => stand.refreshes,
    // By the container, which is the post's key; a post with no container yet has nothing on Threads.
    records: ({ postKey }) => (postKey ? stand.postsOf(MAYA, { containerId: postKey.split(':')[0]! }) : 0),
    // Threads fetches each image from Builtiz's address: its fetches are its uploads.
    images: {
      byAddress: true,
      uploads: () => stand.fetches.filter((one) => one.status === 200).length,
      descriptions: ({ postKey }) => stand.posts.find((one) => postKey && one.containerId === postKey.split(':')[0])?.images,
    },
    close: () => stand.close(),
  };
}

describeConnector('Threads', threadsHarness, { images: true });

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: ThreadsStandIn;
let files: StorageStandIn;
let storage: Storage;
let networks: Networks;
let deps: PublisherDeps;

async function storedImage(person: TestPerson): Promise<string> {
  const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#3366aa' } }).jpeg().toBuffer();
  const storageKey = `images/${randomUUID()}.jpg`;
  const etag = await storage.put(storageKey, bytes, 'image/jpeg');
  const [row] = await handle.db.insert(media).values({
    accountId: person.accountId,
    contentType: 'image/jpeg',
    bytes: bytes.length,
    width: 64,
    height: 48,
    etag,
    storageKey,
    receivedAt: sql`now()`,
    uploadedAt: sql`now()`,
  }).returning();
  return row!.id;
}

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startThreadsStandIn();
  stand.addPerson(MAYA, 'maya.builds', 'Maya Chen');
  stand.addPerson(SAM, 'sam.ships', 'Sam Lee', { private: true });
  stand.addPerson(RINA, 'rina.makes', 'Rina Rao');
  files = await startStorageStandIn();
  storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
  networks = { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url, THREADS_APP_ID: stand.appId, THREADS_APP_SECRET: stand.appSecret }), storage };
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks, storage });
  await new Promise<void>((resolve) => api.app.getHttpServer().listen(0, '127.0.0.1', resolve));
  networks.imageAddress = postImageAddress(`http://127.0.0.1:${(api.app.getHttpServer().address() as AddressInfo).port}`, networks.keys!);
});
beforeEach(async () => {
  stand.posts.length = 0;
  stand.creates = 0;
  stand.tokenAgeMs = 0;
  stand.signInAs(MAYA);
  await handle.db.execute(sql`truncate table ${posts}, ${drafts}, ${media}, ${socialAccounts}, ${connectStarts} cascade`);
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await files.stop();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}
/** Presses Connect Threads, and answers where Threads sends the browser back (the path and query on Builtiz). */
async function startAndAllow(person: TestPerson, body: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/threads/start').send(body), 200);
  const page = await fetch(started.body.address, { redirect: 'manual' });
  // The browser keeps Threads' `#_` to itself.
  const back = new URL(page.headers.get('location')!);
  return { address: new URL(started.body.address), back: `${back.pathname}${back.search}` };
}
async function comeBack(person: TestPerson, path: string) {
  const answer = expectStatus(await person.agent.get(path), 303);
  return new URL(answer.headers.location!);
}
async function connectThreads(person: TestPerson) {
  const { back } = await startAndAllow(person);
  const landed = await comeBack(person, back);
  expect(landed.searchParams.get('connected')).toBeTruthy();
  return landed.searchParams.get('connected')!;
}
const storedSecrets = async (id: string) => {
  const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
  return JSON.parse(networks.keys!.decrypt(stored!.secrets, `social_account_secrets:${id}:secrets`)) as Record<string, string>;
};
/** As if the sign-in was made and last renewed `ago` before now. */
async function ageSecrets(id: string, secrets: Record<string, string>, ago: number) {
  const aged = { ...secrets, issuedAt: String(Date.now() - ago), expiresAt: String(Date.now() + 60 * DAY - ago) };
  await handle.db
    .update(socialAccountSecrets)
    .set({ secrets: networks.keys!.encrypt(JSON.stringify(aged), `social_account_secrets:${id}:secrets`), renewedAt: new Date(Date.now() - ago) })
    .where(eq(socialAccountSecrets.socialAccountId, id));
}
async function schedule(person: TestPerson, socialAccountId: string, text: string, publishAt = new Date(Date.now() + 3_600_000)) {
  const made = (await person.agent.post('/api/drafts').send({ title: '', text })).body;
  return expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: publishAt.toISOString(), socialAccountId }), 201).body.posts[0].id as string;
}

describe('connecting Threads', () => {
  it('is offered only when its app values are set', async () => {
    const person = await api.person();
    expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).toContain('threads');
    const without = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url }) });
    try {
      const other = await without.person();
      expect((await other.agent.get('/api/social-accounts')).body.offered).not.toContain('threads');
      expect(expectStatus(await other.agent.post('/api/social-accounts/threads/start').send({}), 503).body.message).toContain('not set up');
    } finally {
      await without.close();
    }
  });

  it('sends the person to Threads, and connects them when Threads sends them back; the sign-in is never shown or logged', async () => {
    const logs = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const person = await api.person();
    const { address, back } = await startAndAllow(person);
    expect(address.searchParams.get('redirect_uri')).toBe(`${api.config.appUrl}/api/social-accounts/threads/return`);
    expect(address.searchParams.get('scope')).toBe('threads_basic,threads_content_publish');
    const landed = await comeBack(person, back);
    expect(landed.pathname).toBe('/social-accounts');
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts).toHaveLength(1);
    const account = listed.accounts[0];
    expect(account).toMatchObject({ network: 'threads', handle: 'maya.builds', name: 'Maya Chen', state: 'connected', signInEndsAt: null });
    const secrets = await storedSecrets(account.id);
    expect(secrets.userId).toBe(MAYA);
    const written = [...logs.mock.calls, ...errors.mock.calls].flat().map(String).join('\n');
    expect(JSON.stringify(listed)).not.toContain(secrets.accessToken);
    expect(written).not.toContain(secrets.accessToken);
    expect(written).not.toContain(stand.appSecret);
    logs.mockRestore();
    errors.mockRestore();
  });

  it('says so when the person pressed Cancel on Threads, or left publishing unticked', async () => {
    const person = await api.person();
    const started = (await person.agent.post('/api/social-accounts/threads/start').send({})).body.address as string;
    const state = new URL(started).searchParams.get('state')!;
    // Threads' own words for a Cancel.
    const canceled = await comeBack(person, `/api/social-accounts/threads/return?error=access_denied&error_reason=user_denied&error_description=The+user+denied+your+request&state=${encodeURIComponent(state)}`);
    expect(canceled.searchParams.get('problem')).toBe('canceled');
    stand.denyPublishingOnce();
    const { back } = await startAndAllow(person);
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('posting_not_allowed');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it('a reconnect signed in as someone else changes nothing', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    stand.signInAs(SAM);
    const { back } = await startAndAllow(person, { socialAccountId: id });
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('other_account');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toEqual([expect.objectContaining({ id, handle: 'maya.builds' })]);
  });
});

describe('a gate per account (THREADS_OFFERED=accounts)', () => {
  const gated = (accounts: string) =>
    createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url, THREADS_APP_ID: stand.appId, THREADS_APP_SECRET: stand.appSecret, THREADS_OFFERED: 'accounts', THREADS_ACCOUNTS: accounts });
  /** The same person, signed in to a copy of Builtiz built from `built`. */
  async function onCopy<T>(built: Networks, person: TestPerson, run: (person: TestPerson) => Promise<T>): Promise<T> {
    const copy = await testApp(handle, queue, { networks: built });
    try {
      const agent = copy.browser();
      expectStatus(await agent.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }), 200);
      return await run({ ...person, agent });
    } finally {
      await copy.close();
    }
  }

  it('offers Threads to the accounts listed, and to nobody else; Connect refuses the others with a sentence', async () => {
    const listed = await api.person();
    const other = await api.person();
    // An id is read without its case: an address copied in capitals still names the account.
    const built = gated(` ${listed.accountId.toUpperCase()} `);
    expect(built.offered).not.toContain('threads');
    await onCopy(built, listed, async (person) => {
      expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).toContain('threads');
      const id = await connectThreads(person);
      expect((await person.agent.get('/api/social-accounts')).body.accounts).toEqual([expect.objectContaining({ id, network: 'threads', state: 'connected' })]);
    });
    await onCopy(built, other, async (person) => {
      expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).not.toContain('threads');
      expect(expectStatus(await person.agent.post('/api/social-accounts/threads/start').send({}), 503).body.message).toContain('unavailable for this workspace');
    });
  });

  it('returns to the original page without starting a new connection when testing ends during sign-in', async () => {
    const person = await api.person();
    const { back } = await startAndAllow(person, { returnPath: '/calendar?view=week' });
    const offList = gated(randomUUID());
    const finish = vi.spyOn(offList.connectors.threads, 'finishConnect');
    await onCopy(offList, person, async (signedIn) => {
      const landed = await comeBack(signedIn, back);
      expect(landed.pathname).toBe('/calendar');
      expect(Object.fromEntries(landed.searchParams)).toEqual({ view: 'week', network: 'threads', problem: 'not_offered' });
      expect(finish).not.toHaveBeenCalled();
      expect((await signedIn.agent.get('/api/social-accounts')).body.accounts).toEqual([]);
      expect((await comeBack(signedIn, back)).searchParams.get('problem')).toBe('took_too_long');
    });
  });

  it('respects a disconnect while away on a repair-only sign-in page', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const offList = gated(randomUUID());
    const finish = vi.spyOn(offList.connectors.threads, 'finishConnect');
    await onCopy(offList, person, async (signedIn) => {
      const { back } = await startAndAllow(signedIn, { socialAccountId: id });
      await signedIn.agent.delete(`/api/social-accounts/${id}`).expect(200);
      const landed = await comeBack(signedIn, back);
      expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'threads', problem: 'not_offered' });
      expect(finish).not.toHaveBeenCalled();
    });
  });

  it('does not reopen a profile disconnected while Threads completes a repair-only sign-in', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const offList = gated(randomUUID());
    await onCopy(offList, person, async (signedIn) => {
      const { back } = await startAndAllow(signedIn, { socialAccountId: id });
      const connector = offList.connectors.threads;
      const finish = connector.finishConnect!.bind(connector);
      const signOut = vi.spyOn(connector, 'signOut');
      connector.finishConnect = async (...args) => {
        const answer = await finish(...args);
        await signedIn.agent.delete(`/api/social-accounts/${id}`).expect(200);
        signOut.mockClear();
        return answer;
      };
      const landed = await comeBack(signedIn, back);
      expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'threads', problem: 'not_offered' });
      const [row] = await handle.db.select({ status: socialAccounts.status }).from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(row?.status).toBe('disconnected');
      expect(await handle.db.select({ id: socialAccountSecrets.socialAccountId }).from(socialAccountSecrets)).toEqual([]);
      expect(signOut).toHaveBeenCalled();
    });
  });

  it('keeps a deliberate disconnect made after an ordinary reconnect began, then allows a fresh start', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const { back } = await startAndAllow(person, { socialAccountId: id });
    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    expect(Object.fromEntries((await comeBack(person, back)).searchParams)).toEqual({ network: 'threads', problem: 'connection_changed' });
    const again = await startAndAllow(person, { socialAccountId: id });
    expect((await comeBack(person, again.back)).searchParams.get('connected')).toBe(id);
  });

  it('keeps a later disconnect when a generic Connect returns for the same profile', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'Keep this scheduled post on hold');
    const { back } = await startAndAllow(person);

    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    const post = async () => (await handle.db.select().from(posts).where(eq(posts.id, postId)))[0];
    const profile = async () => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0];
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'disconnected' });

    const landed = await comeBack(person, back);
    expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'threads', problem: 'connection_changed' });
    expect(await profile()).toMatchObject({ status: 'disconnected' });
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id))).toHaveLength(0);
    expect(await post()).toMatchObject({ status: 'on_hold', problem: 'disconnected' });

    const again = await startAndAllow(person);
    expect((await comeBack(person, again.back)).searchParams.get('connected')).toBe(id);
    expect(await profile()).toMatchObject({ status: 'connected' });
    expect(await post()).toMatchObject({ status: 'scheduled', problem: null });
  });

  it.each([true, false])('preserves a disconnect during the network exchange (explicit reconnect: %s)', async (explicit) => {
    const person = await api.person();
    const id = await connectThreads(person);
    const { back } = await startAndAllow(person, explicit ? { socialAccountId: id } : {});
    const listed = gated(person.accountId);
    await onCopy(listed, person, async (signedIn) => {
      const connector = listed.connectors.threads;
      const finish = connector.finishConnect!.bind(connector);
      connector.finishConnect = async (...args) => {
        const answer = await finish(...args);
        await signedIn.agent.delete(`/api/social-accounts/${id}`).expect(200);
        return answer;
      };
      const landed = await comeBack(signedIn, back);
      expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'threads', problem: 'connection_changed' });
      const [row] = await handle.db.select({ status: socialAccounts.status }).from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(row?.status).toBe('disconnected');
    });
  });

  it('an account taken off the list keeps posting and can reconnect, but cannot connect again once disconnected', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'Still going out after the list changed');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    const offList = gated(randomUUID());
    // The worker of a copy whose list no longer names the account still posts what it scheduled.
    expect(await publishPost({ ...deps, network: networkRouter(handle.db, offList, new FakeNetwork()) }, postId)).toBe('posted');
    await onCopy(offList, person, async (signedIn) => {
      expect((await signedIn.agent.get('/api/social-accounts')).body.offered).not.toContain('threads');
      const { back } = await startAndAllow(signedIn, { socialAccountId: id });
      expect((await comeBack(signedIn, back)).searchParams.get('connected')).toBe(id);
      expectStatus(await signedIn.agent.delete(`/api/social-accounts/${id}`), 200);
      expect(expectStatus(await signedIn.agent.post('/api/social-accounts/threads/start').send({ socialAccountId: id }), 503).body.message).toContain('unavailable for this workspace');
    });
  });

  it('a listed account can bring back a Threads account it disconnected', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    expectStatus(await person.agent.delete(`/api/social-accounts/${id}`), 200);
    await onCopy(gated(person.accountId), person, async (signedIn) => {
      const { back } = await startAndAllow(signedIn, { socialAccountId: id });
      expect((await comeBack(signedIn, back)).searchParams.get('connected')).toBe(id);
    });
  });

  it('leaves hosted Threads out of new connections when only the app values are configured, but keeps reconnect', async () => {
    const owner = await api.person();
    const id = await connectThreads(owner);
    const built = createNetworks({
      TOKEN_KEYS: TEST_TOKEN_KEYS, APP_URL: 'https://app.builtiz.com',
      THREADS_DEV_URL: stand.url, THREADS_APP_ID: stand.appId, THREADS_APP_SECRET: stand.appSecret,
    });
    await onCopy(built, owner, async (person) => {
      const list = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
      expect(list.offered).not.toContain('threads');
      expect(list.accounts).toContainEqual(expect.objectContaining({ id, network: 'threads' }));
      expectStatus(await person.agent.post('/api/social-accounts/threads/start').send({}), 503);
      const { back } = await startAndAllow(person, { socialAccountId: id });
      expect((await comeBack(person, back)).searchParams.get('connected')).toBe(id);
    });
  });

  it('requires an explicit hosted choice, including for a blank switch, and keeps the self-hosted default', () => {
    const hosted = { APP_URL: 'https://APP.BUILTIZ.COM.:443', THREADS_APP_ID: 'id', THREADS_APP_SECRET: 'secret' };
    const account = randomUUID();
    expect(createNetworks({ ...hosted, THREADS_OFFERED: '  ', THREADS_ACCOUNTS: account }).offered).not.toContain('threads');
    const listed = createNetworks({ ...hosted, THREADS_OFFERED: 'accounts', THREADS_ACCOUNTS: account });
    expect(listed.offered).not.toContain('threads');
    expect(listed.offeredOnlyTo?.threads).toEqual([account]);
    expect(createNetworks({ ...hosted, THREADS_OFFERED: ' on ' }).offered).toContain('threads');
    expect(createNetworks({ ...hosted, APP_URL: 'https://app.builtiz.com.example' }).offered).toContain('threads');
  });

  it('keeps the old self-hosted behavior and still requires app values', () => {
    const values = { TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url, THREADS_APP_ID: stand.appId, THREADS_APP_SECRET: stand.appSecret };
    expect(createNetworks({ ...values, THREADS_OFFERED: 'on' }).offered).toContain('threads');
    expect(createNetworks(values).offered).toContain('threads');
    expect(createNetworks({ ...values, THREADS_OFFERED: 'off' }).offered).not.toContain('threads');
    // Without its app values the list offers nothing, and nobody can reconnect.
    const without = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_DEV_URL: stand.url, THREADS_OFFERED: 'accounts', THREADS_ACCOUNTS: randomUUID() });
    expect(without.offered).not.toContain('threads');
    expect(without.reconnectable ?? []).not.toContain('threads');
    expect(without.offeredOnlyTo?.threads).toBeUndefined();
  });

  it('a value that is not an account id, an empty list or a mistyped switch stops the start with a sentence', () => {
    expect(() => gated('not-an-id')).toThrow(/THREADS_ACCOUNTS holds account ids/);
    expect(() => gated(`${randomUUID()},nope`)).toThrow(/"nope" is not one/);
    expect(() => gated(' , ')).toThrow(/THREADS_ACCOUNTS is empty/);
    // A mistyped switch would take Threads from everyone without a word: it stops the start too. Capitals are read.
    expect(() => createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_OFFERED: 'yes' })).toThrow(/THREADS_OFFERED is on, off or accounts/);
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, THREADS_APP_ID: 'id', THREADS_APP_SECRET: 'secret', THREADS_OFFERED: 'ON' }).offered).toContain('threads');
  });
});

describe('posting to Threads', () => {
  it('posts a scheduled post once, with its address, and keeps the container as its key', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'Shipped the Threads connector today 🧵 https://builtiz.com');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    expect(await publishPost(deps, postId)).toBe('posted');
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(post!.postKey).toMatch(/^\d+:[0-9a-f]{12}:[0-9a-f]{12}$/);
    expect(post!.url).toMatch(/^https:\/\/www\.threads\.com\/@maya\.builds\/post\//);
    expect(stand.postsOf(MAYA, { containerId: post!.postKey!.split(':')[0]! })).toBe(1);
    expect(stand.posts.at(-1)!.text).toBe('Shipped the Threads connector today 🧵 https://builtiz.com');
  });

  it('a refused publish with a confirmed unpublished container stays failed without a second send', async () => {
    const person = await api.person();
    const socialAccountId = await connectThreads(person);
    const text = 'The Saturday sketch walk starts by the fountain.';
    const id = await schedule(person, socialAccountId, text);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
    stand.next('refused');
    expect(await publishPost(deps, id)).toBe('failed');
    const [failed] = await handle.db.select().from(posts).where(eq(posts.id, id));
    expect(failed).toMatchObject({ status: 'failed', problem: 'refused', url: null });
    expect(stand.postsOf(MAYA, { text })).toBe(0);
    // A redelivered job and a late check must not send the post again.
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(stand.creates).toBe(1);
    expect(stand.postsOf(MAYA, { text })).toBe(0);
  });

  it('a lost reply is settled by the check, and the container is never published twice even when Threads would allow it', async () => {
    stand.secondPublish = 'duplicate';
    try {
      const person = await api.person();
      const id = await connectThreads(person);
      const postId = await schedule(person, id, 'the reply gets lost');
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
      stand.next('lost_reply');
      expect(await publishPost(deps, postId)).toBe('unconfirmed');
      // Put back to scheduled by mistake: the earlier container is read first, and nothing is sent again.
      await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, postId));
      expect(await publishPost(deps, postId)).toBe('posted');
      expect(stand.creates).toBe(1);
      expect(stand.postsOf(MAYA, { text: 'the reply gets lost' })).toBe(1);
      expect(await checkPost(deps, postId)).toBe('skipped');
    } finally {
      stand.secondPublish = 'refuse';
    }
  });

  it('a publish Threads cannot see yet ("cannot be found", too soon) is tried again with the same container, and posts once', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'published too soon');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.publishableAfterMs = 60_000;
    try {
      expect(await publishPost(deps, postId)).toBe('not_sent');
      expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'scheduled' });
      expect(stand.postsOf(MAYA, { text: 'published too soon' })).toBe(0);
      const containers = stand.containerCreates;
      // Threads' time has passed: the next try uses the same container and posts.
      stand.publishableAfterMs = 0;
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
      expect(await publishPost(deps, postId)).toBe('posted');
      expect(stand.containerCreates).toBe(containers);
      expect(stand.postsOf(MAYA, { text: 'published too soon' })).toBe(1);
    } finally {
      stand.publishableAfterMs = 0;
    }
  });

  it('a post that waits for a limit is sent later with the same container', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'limited, then fine');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.next('limited');
    const containers = stand.containerCreates;
    expect(await publishPost(deps, postId)).toBe('limited');
    const key = (await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]!.postKey;
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
    expect(await publishPost(deps, postId)).toBe('posted');
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]!.postKey).toBe(key);
    expect(stand.containerCreates).toBe(containers + 1);
  });

  it('keeps a Threads container when a person tries to change accounts or move it to drafts after posting started', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);
    const postId = await schedule(person, first, 'keep the first account container');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.next('limited');
    const containers = stand.containerCreates;

    expect(await publishPost(deps, postId)).toBe('limited');
    const [before] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(before).toMatchObject({ status: 'scheduled', socialAccountId: first });
    expect(before!.postKey).toBeTruthy();

    const moved = await person.agent.patch(`/api/posts/${postId}`).send({ socialAccountId: second });
    expectStatus(moved, 400);
    expect(moved.body.message).toBe(
      'Builtiz has already started posting this. Nothing was changed. Leave it scheduled until Builtiz confirms what happened.',
    );
    const movedToDrafts = await person.agent.post(`/api/posts/${postId}/cancel`).send({});
    expectStatus(movedToDrafts, 400);
    expect(movedToDrafts.body.message).toBe(
      'Builtiz has already started posting this. Nothing was moved to drafts. Leave it scheduled until Builtiz confirms what happened.',
    );
    const wholeMovedToDrafts = await person.agent.post(`/api/drafts/${before!.draftId}/cancel`).send({});
    expectStatus(wholeMovedToDrafts, 400);
    expect(wholeMovedToDrafts.body.message).toBe(
      'Builtiz has already started posting this. Nothing was moved to drafts. Leave it scheduled until Builtiz confirms what happened.',
    );
    const draft = (await person.agent.get(`/api/drafts/${before!.draftId}`)).body;
    const scheduledElsewhere = await person.agent.post(`/api/drafts/${before!.draftId}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    expectStatus(scheduledElsewhere, 400);
    expect(scheduledElsewhere.body.message).toBe(
      'Builtiz has already started posting this. Nothing was scheduled. Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
    );
    const keptRows = await handle.db.select().from(posts).where(eq(posts.draftId, before!.draftId));
    expect(keptRows).toHaveLength(1);
    expect(keptRows[0]).toMatchObject({ id: postId, status: 'scheduled', socialAccountId: first, postKey: before!.postKey });
    expect(stand.containerCreates).toBe(containers + 1);

    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.containerCreates).toBe(containers + 1);
    expect(stand.postsOf(MAYA, { text: 'keep the first account container' })).toBe(1);
    expect(stand.postsOf(SAM, { text: 'keep the first account container' })).toBe(0);
  });


  it('refuses whole-draft Move to drafts atomically when one Threads container has started', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);

    const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'atomic whole-draft move' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second],
    }), 201).body;
    const started = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === first);
    const waiting = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === second);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, started.id));
    stand.next('limited');
    expect(await publishPost(deps, started.id)).toBe('limited');

    const moved = await person.agent.post(`/api/drafts/${draft.id}/cancel`).send({});
    expectStatus(moved, 400);
    expect(moved.body.message).toBe(
      'Builtiz has already started posting this. Nothing was moved to drafts. Leave it scheduled until Builtiz confirms what happened.',
    );
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === started.id)).toMatchObject({
      status: 'scheduled',
      socialAccountId: first,
      postKey: expect.any(String),
    });
    expect(rows.find((row) => row.id === waiting.id)).toMatchObject({
      status: 'scheduled',
      socialAccountId: second,
      postKey: null,
    });
  });

  it('keeps the original accounts when one Threads container has started and refuses a new destination', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(RINA);
    const third = await connectThreads(person);
    stand.signInAs(MAYA);
    const containers = stand.containerCreates;

    const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'same Threads accounts' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second],
    }), 201).body;
    const firstPost = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === first);
    const secondPost = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === second);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, firstPost.id));
    stand.next('limited');
    expect(await publishPost(deps, firstPost.id)).toBe('limited');

    const unchanged = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second],
    });
    expectStatus(unchanged, 200);
    expect(unchanged.body.posts.map((post: { id: string }) => post.id).sort()).toEqual([firstPost.id, secondPost.id].sort());
    const same = await person.agent.patch(`/api/posts/${secondPost.id}`).send({ socialAccountId: second });
    expectStatus(same, 200);
    const transferred = await person.agent.patch(`/api/posts/${secondPost.id}`).send({ socialAccountId: third });
    expectStatus(transferred, 400);
    expect(transferred.body.message).toBe(
      'Builtiz has already started posting this. Nothing was changed. Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
    );

    const added = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second, third],
    });
    expectStatus(added, 400);
    expect(added.body.message).toBe(
      'Builtiz has already started posting this. Nothing was scheduled. Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
    );
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === secondPost.id)).toMatchObject({ status: 'scheduled', socialAccountId: second, postKey: null });
    expect(stand.containerCreates - containers).toBe(1);
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, firstPost.id));
    expect(await publishPost(deps, firstPost.id)).toBe('posted');
    expect(stand.postsOf(MAYA, { text: 'same Threads accounts' })).toBe(1);
    expect(stand.postsOf(RINA, { text: 'same Threads accounts' })).toBe(0);
  });

  it('refuses adding or moving to another Threads account while a worker is creating its first container', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(RINA);
    const third = await connectThreads(person);
    const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'Threads first container in flight' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second, third],
    }), 201).body;
    const thirdPost = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === third);
    expectStatus(await person.agent.post(`/api/posts/${thirdPost.id}/cancel`).send({}), 200);
    const firstPost = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === first);
    const secondPost = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === second);
    // The claimed row is publishing even before the generated key or provider container is written.
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, firstPost.id));
    const added = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountIds: [first, second, third],
    });
    expectStatus(added, 400);
    expectStatus(await person.agent.patch(`/api/posts/${secondPost.id}`).send({ socialAccountId: third }), 400);
    expectStatus(await person.agent.post(`/api/posts/${thirdPost.id}/restore`).send({}), 400);
    expectStatus(await person.agent.post(`/api/drafts/${draft.id}/cancel`).send({}), 400);
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.id === thirdPost.id)).toMatchObject({ status: 'canceled', socialAccountId: third, postKey: null });
    expect(rows.find((row) => row.id === firstPost.id)).toMatchObject({ status: 'publishing', socialAccountId: first, postKey: null });
    expect(rows.find((row) => row.id === secondPost.id)).toMatchObject({ status: 'scheduled', socialAccountId: second, postKey: null });
  });

  it('lets a person change accounts or move a Threads post to drafts when preparation never created a provider container', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);

    // A rate limit on container creation leaves the local per-attempt UUID. A real container has a numeric key.
    const postId = await schedule(person, first, 'container creation refused');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.nextContainer('limited');
    expect(await publishPost(deps, postId)).toBe('limited');
    const [before] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(before).toMatchObject({ status: 'scheduled', socialAccountId: first, postKey: expect.stringMatching(/^builtiz-/) });
    expectStatus(await person.agent.patch(`/api/posts/${postId}`).send({ socialAccountId: second }), 200);
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({
      socialAccountId: second, postKey: null,
    });

    const nextId = await schedule(person, first, 'move before container creation');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, nextId));
    stand.nextContainer('limited');
    expect(await publishPost(deps, nextId)).toBe('limited');
    const [pending] = await handle.db.select().from(posts).where(eq(posts.id, nextId));
    expect(pending!.postKey).toMatch(/^builtiz-/);
    // Undo requires a future publish time, so move this local fixture's next attempt into the future.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() + 3_600_000) }).where(eq(posts.id, nextId));
    expectStatus(await person.agent.post(`/api/posts/${nextId}/cancel`).send({}), 200);
    expectStatus(await person.agent.post(`/api/posts/${nextId}/restore`).send({}), 200);
    expect((await handle.db.select().from(posts).where(eq(posts.id, nextId)))[0]).toMatchObject({ status: 'scheduled', postKey: pending!.postKey });
    expectStatus(await person.agent.post(`/api/posts/${nextId}/cancel`).send({}), 200);
    expect((await handle.db.select().from(posts).where(eq(posts.id, nextId)))[0]).toMatchObject({ status: 'canceled', postKey: pending!.postKey });
    const draft = (await person.agent.get(`/api/drafts/${pending!.draftId}`)).body;
    expectStatus(await person.agent.post(`/api/drafts/${pending!.draftId}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    }), 201);

    const wholeId = await schedule(person, first, 'whole draft before container creation');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, wholeId));
    stand.nextContainer('limited');
    expect(await publishPost(deps, wholeId)).toBe('limited');
    const [wholeRow] = await handle.db.select().from(posts).where(eq(posts.id, wholeId));
    expect(wholeRow!.postKey).toMatch(/^builtiz-/);
    expectStatus(await person.agent.post(`/api/drafts/${wholeRow!.draftId}/cancel`).send({}), 200);
    expect((await handle.db.select().from(posts).where(eq(posts.id, wholeId)))[0]).toMatchObject({ status: 'canceled' });
    expect(stand.posts).toHaveLength(0);
  });

  it.each(['failed', 'on_hold'] as const)(
    'rechecks a canceled Threads container before replacing a %s destination and refuses once the earlier post is found',
    async (retryState) => {
      const person = await api.person();
      const first = await connectThreads(person);
      stand.signInAs(SAM);
      const second = await connectThreads(person);
      stand.signInAs(MAYA);

      const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'older Threads delivery before retry' })).body;
      const when = new Date(Date.now() + 3_600_000).toISOString();
      const request = { revision: draft.revision, publishAt: when, socialAccountIds: [first, second] };
      const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send(request), 201).body;
      const original = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === first);
      const retry = scheduled.posts.find((post: { socialAccount: { id: string } }) => post.socialAccount.id === second);
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, original.id));
      stand.next('stored_limited');
      expect(await publishPost(deps, original.id)).toBe('unconfirmed');
      await handle.db.update(posts).set({ status: 'canceled', canceledAt: new Date() }).where(eq(posts.id, original.id));
      await handle.db.update(posts).set({ status: retryState }).where(eq(posts.id, retry.id));

      // The retry to the already chosen second account needs a new delivery, so it must settle the old key first.
      const retryRequest = { revision: draft.revision, publishAt: when, socialAccountId: second };
      const refused = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send(retryRequest);
      expectStatus(refused, 400);
      expect(refused.body.message).toBe(
        'Builtiz found the earlier post on Threads after it was moved to drafts. Nothing was scheduled. It is on Threads already. Do not schedule this draft on another Threads account.',
      );
      // A repeated retry after the old row became posted must remain refused.
      expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send(retryRequest), 400);
      const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.id === original.id)).toMatchObject({ status: 'posted', socialAccountId: first });
      expect(rows.find((row) => row.id === retry.id)).toMatchObject({ status: retryState, socialAccountId: second });
      expect(stand.postsOf(MAYA, { text: 'older Threads delivery before retry' })).toBe(1);
      expect(stand.postsOf(SAM, { text: 'older Threads delivery before retry' })).toBe(0);
    },
  );

  it('settles a Threads container canceled by an older server before another account is scheduled', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);

    const absentDraft = (await person.agent.post('/api/drafts').send({ title: '', text: 'older canceled Threads container' })).body;
    const absentScheduled = expectStatus(await person.agent.post(`/api/drafts/${absentDraft.id}/schedule`).send({
      revision: absentDraft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: first,
    }), 201).body;
    const absentId = absentScheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, absentId));
    stand.next('limited');
    expect(await publishPost(deps, absentId)).toBe('limited');
    await handle.db.update(posts).set({ status: 'canceled', canceledAt: new Date() }).where(eq(posts.id, absentId));

    const moved = expectStatus(await person.agent.post(`/api/drafts/${absentDraft.id}/schedule`).send({
      revision: absentDraft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    }), 201).body;
    const movedId = moved.posts[0].id as string;
    const [cleared] = await handle.db.select().from(posts).where(eq(posts.id, absentId));
    expect(cleared).toMatchObject({ status: 'canceled', postKey: null, socialAccountId: first });
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, movedId));
    expect(await publishPost(deps, movedId)).toBe('posted');
    expect(stand.postsOf(MAYA, { text: 'older canceled Threads container' })).toBe(0);
    expect(stand.postsOf(SAM, { text: 'older canceled Threads container' })).toBe(1);

    stand.signInAs(MAYA);
    const foundDraft = (await person.agent.post('/api/drafts').send({ title: '', text: 'older canceled Threads post that arrived' })).body;
    const foundScheduled = expectStatus(await person.agent.post(`/api/drafts/${foundDraft.id}/schedule`).send({
      revision: foundDraft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: first,
    }), 201).body;
    const foundId = foundScheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, foundId));
    stand.next('stored_limited');
    expect(await publishPost(deps, foundId)).toBe('unconfirmed');
    await handle.db.update(posts).set({ status: 'canceled', canceledAt: new Date() }).where(eq(posts.id, foundId));

    const refused = await person.agent.post(`/api/drafts/${foundDraft.id}/schedule`).send({
      revision: foundDraft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    expectStatus(refused, 400);
    expect(refused.body.message).toBe(
      'Builtiz found the earlier post on Threads after it was moved to drafts. Nothing was scheduled. It is on Threads already. Do not schedule this draft on another Threads account.',
    );
    const foundRows = await handle.db.select().from(posts).where(eq(posts.draftId, foundDraft.id));
    expect(foundRows).toHaveLength(1);
    expect(foundRows[0]).toMatchObject({ id: foundId, status: 'posted', socialAccountId: first });
    expect(stand.postsOf(MAYA, { text: 'older canceled Threads post that arrived' })).toBe(1);
    expect(stand.postsOf(SAM, { text: 'older canceled Threads post that arrived' })).toBe(0);

    const refusedAgain = await person.agent.post(`/api/drafts/${foundDraft.id}/schedule`).send({
      revision: foundDraft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    expectStatus(refusedAgain, 400);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, foundDraft.id)))).toHaveLength(1);
  });

  it('asks the person about an unreadable canceled Threads post 24 hours after cancellation', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);

    const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'expired canceled Threads container' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: first,
    }), 201).body;
    const oldId = scheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, oldId));
    stand.next('limited_reads_too');
    expect(await publishPost(deps, oldId)).toBe('unconfirmed');
    await handle.db.update(publishAttempts).set({
      armedAt: new Date(Date.now() - 26 * 3_600_000),
    }).where(eq(publishAttempts.postId, oldId));
    await handle.db.update(posts).set({
      status: 'canceled',
      canceledAt: new Date(Date.now() - 23 * 3_600_000),
    }).where(eq(posts.id, oldId));

    const stillLive = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    expectStatus(stillLive, 400);
    expect(stillLive.body.message).toBe(
      "Builtiz couldn't confirm whether the earlier Threads post went out. Nothing was scheduled. Check the original Threads account before trying another one.",
    );
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(1);

    await handle.db.update(posts).set({
      canceledAt: new Date(Date.now() - 25 * 3_600_000),
    }).where(eq(posts.id, oldId));

    const needsAnswer = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    stand.statusLimited = false;
    expectStatus(needsAnswer, 400);
    expect(needsAnswer.body.message).toBe(
      'Builtiz couldn\'t confirm whether the earlier Threads post went out. Nothing was scheduled. That post now waits for you under Scheduled. Look for it on Threads, then press "It\'s on Threads" or "It\'s not there".',
    );
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toEqual([
      expect.objectContaining({ id: oldId, status: 'unconfirmed', problem: 'unclear', socialAccountId: first }),
    ]);

    const retryBeforeAnswer = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    });
    expectStatus(retryBeforeAnswer, 400);
    expect((await handle.db.select().from(posts).where(eq(posts.draftId, draft.id)))).toHaveLength(1);

    expectStatus(await person.agent.post(`/api/posts/${oldId}/settle`).send({ posted: false }), 200);
    const moved = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: second,
    }), 201).body;
    // Schedule answers every non-canceled row of the draft, so the settled failed row remains beside the
    // one new active delivery. Prove the response and storage each contain exactly that pair.
    expect(moved.posts).toHaveLength(2);
    expect(moved.posts.find((post: { id: string }) => post.id === oldId)).toMatchObject({
      state: 'failed',
      problem: 'not_on_network',
      socialAccount: { id: first },
    });
    expect(moved.posts.filter((post: { state: string }) => post.state === 'scheduled')).toEqual([
      expect.objectContaining({ socialAccount: expect.objectContaining({ id: second }) }),
    ]);
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === oldId)).toMatchObject({ status: 'failed', problem: 'not_on_network', socialAccountId: first });
    expect(rows.filter((row) => row.status === 'scheduled')).toEqual([
      expect.objectContaining({ socialAccountId: second }),
    ]);
  });

  it('settles an older canceled Threads key before omitted-account fallback uses a new default', async () => {
    const person = await api.person();
    const first = await connectThreads(person);
    stand.signInAs(SAM);
    const second = await connectThreads(person);
    stand.signInAs(MAYA);

    const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'default Threads recovery' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
      socialAccountId: first,
    }), 201).body;
    const oldId = scheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, oldId));
    stand.next('limited_reads_too');
    expect(await publishPost(deps, oldId)).toBe('unconfirmed');
    await handle.db.update(publishAttempts).set({
      armedAt: new Date(Date.now() - 26 * 3_600_000),
    }).where(eq(publishAttempts.postId, oldId));
    await handle.db.update(posts).set({
      status: 'canceled',
      canceledAt: new Date(Date.now() - 25 * 3_600_000),
    }).where(eq(posts.id, oldId));
    expectStatus(await person.agent.delete(`/api/social-accounts/${first}`), 200);

    const fallback = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision,
      publishAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    stand.statusLimited = false;
    expectStatus(fallback, 400);
    expect(fallback.body.message).toBe(
      'Builtiz couldn\'t confirm whether the earlier Threads post went out. Nothing was scheduled. That post now waits for you under Scheduled. Look for it on Threads, then press "It\'s on Threads" or "It\'s not there".',
    );
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toEqual([
      expect.objectContaining({ id: oldId, status: 'unconfirmed', problem: 'unclear', socialAccountId: first }),
    ]);
    expect(second).not.toBe(first);
  });

  it('a post Threads stored and still answered with a limit is never sent twice: not by Move to drafts and Schedule again, not by choosing the account again (audit, 13 Dec)', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'stored, then a limit' })).body;
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }), 201).body;
    const postId = scheduled.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.next('stored_limited');
    // Not back to Scheduled as if unsent: Checking, so nothing a person presses can send it again.
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    // The person chooses the same account again, then moves it to drafts and schedules again.
    // Each is refused, and no second post row is written.
    const picked = await person.agent.patch(`/api/posts/${postId}`).send({ socialAccountId: id });
    const moved = await person.agent.post(`/api/posts/${postId}/cancel`).send({});
    const draft = (await person.agent.get(`/api/drafts/${made.id}`)).body;
    const again = await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id });
    expect([picked.status, moved.status]).toEqual([409, 409]);
    // Schedule again answers the post that is already there, in Checking: nothing new.
    expect(again.status).toBe(200);
    expect(again.body.posts).toEqual([expect.objectContaining({ id: postId, state: 'checking' })]);
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, made.id));
    expect(rows.map((row) => ({ id: row.id, status: row.status }))).toEqual([{ id: postId, status: 'unconfirmed' }]);
    // The check finds the one post Threads has.
    expect(await checkPost(deps, postId)).toBe('posted');
    expect(stand.postsOf(MAYA, { text: 'stored, then a limit' })).toBe(1);
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'posted' });
  });

  it('a limit whose container cannot be read is checked, not sent again: once Threads says nothing was published, the post is Failed and the person schedules it again (audit, 13 Dec)', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'a limit, read limited too');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    // The limit covers the publish and, from then on, the read of the container.
    stand.next('limited_reads_too');
    try {
      expect(await publishPost(deps, postId)).toBe('unconfirmed');
      // While Threads still limits the read, the check has no answer: tried again, never failed on a guess.
      await expect(checkPost(deps, postId)).rejects.toThrow();
      expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'unconfirmed' });
    } finally {
      stand.statusLimited = false;
    }
    // The known cost of never guessing "unsent": it does not go out by itself an hour later.
    expect(await checkPost(deps, postId)).toBe('failed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    expect(stand.postsOf(MAYA, { text: 'a limit, read limited too' })).toBe(0);
  });

  it('Schedule again reuses the earlier container after an unclear publish was called absent', async () => {
    const person = await api.person();
    const socialAccountId = await connectThreads(person);
    const text = `Late Threads container ${Math.random()}`;
    const made = (await person.agent.post('/api/drafts').send({ title: '', text })).body;
    const imageId = await storedImage(person);
    await person.agent.patch(`/api/drafts/${made.id}`).send({
      revision: made.revision,
      media: [{ id: imageId, description: 'Build graph' }],
    }).expect(200);
    const press = async () => {
      const draft = (await person.agent.get(`/api/drafts/${made.id}`)).body;
      return person.agent.post(`/api/drafts/${made.id}/schedule`).send({
        revision: draft.revision,
        publishAt: new Date(Date.now() + 3_600_000).toISOString(),
        socialAccountId,
      });
    };
    const due = async (id: string) => {
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
    };

    const first = expectStatus(await press(), 201).body.posts[0].id as string;
    await due(first);
    stand.next('error_unsent');
    expect(await publishPost(deps, first)).toBe('unconfirmed');
    expect(await checkPost(deps, first)).toBe('failed');
    const [failed] = await handle.db.select().from(posts).where(eq(posts.id, first));
    expect(failed).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });

    await handle.pool.query(
      `update publish_attempts set claimed_at = now() - interval '20 minutes', armed_at = now() - interval '20 minutes' where post_id = $1`,
      [first],
    );
    const pressed = expectStatus(await press(), 201);
    const again = (pressed.body.posts as Array<{ id: string }>).find((one) => one.id !== first)!.id;
    await due(again);
    const containers = stand.containerCreates;
    expect(await publishPost(deps, again)).toBe('posted');
    const [posted] = await handle.db.select().from(posts).where(eq(posts.id, again));
    expect(posted).toMatchObject({ status: 'posted', postKey: failed!.postKey });
    expect(stand.containerCreates).toBe(containers);
    expect(stand.postsOf(MAYA, { text })).toBe(1);
    expect(stand.posts.find((one) => one.text === text)?.images).toEqual(['Build graph']);
  });

  it('more than 5 different links is refused at Schedule, with what to do, and Threads is never called', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'https://a0.example https://a1.example https://a2.example https://a3.example https://a4.example https://a5.example' })).body;
    const containers = stand.containerCreates;
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }), 400);
    expect(refused.body.message).toBe('Remove 1 link to post this on Threads. Nothing was scheduled.');
    expect(stand.containerCreates).toBe(containers);
  });

  it('an edit that adds a 6th link to a scheduled post is refused at Update post, and the post keeps its words', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'one link https://a0.example');
    const draftId = (await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]!.draftId;
    const draft = expectStatus(await person.agent.get(`/api/drafts/${draftId}`), 200).body;
    const saved = expectStatus(await person.agent.patch(`/api/drafts/${draftId}`).send({ title: '', text: 'https://a0.example https://a1.example https://a2.example https://a3.example https://a4.example https://a5.example', revision: draft.revision }), 200).body;
    const refused = expectStatus(await person.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: id }], revision: saved.revision }), 400);
    expect(refused.body.message).toBe('Remove 1 link to post this on Threads. The post was not changed.');
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]!.text).toBe('one link https://a0.example');
  });

  it('a post edited while it waits for a limit goes out once, with the new words', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const postId = await schedule(person, id, 'the words before the edit');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.next('limited');
    expect(await publishPost(deps, postId)).toBe('limited');
    // The person changes the words while it waits (what saving the post does to a scheduled one).
    await handle.db.update(posts).set({ text: 'the words after the edit', notBefore: null }).where(eq(posts.id, postId));
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.postsOf(MAYA, { text: 'the words after the edit' })).toBe(1);
    expect(stand.postsOf(MAYA, { text: 'the words before the edit' })).toBe(0);
  });

  it('a sign-in refused at the container step marks the account and holds its posts, and Threads gets no publish', async () => {
    const person = await api.person();
    const id = await connectThreads(person);
    const later = await schedule(person, id, 'later');
    const postId = await schedule(person, id, 'refused at the container');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    stand.nextContainer('revoked');
    expect(await publishPost(deps, postId)).toBe('on_hold');
    expect(stand.creates).toBe(0);
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ status: 'needs_reconnecting', problem: 'needs_reconnecting' });
    expect((await handle.db.select().from(posts).where(eq(posts.id, later)))[0]).toMatchObject({ status: 'on_hold' });
  });
});

describe('keeping a Threads sign-in alive', () => {
  it('the worker renews a Threads sign-in after 30 days, quietly', async () => {
    stand.tokenAgeMs = 31 * DAY;
    const person = await api.person();
    const id = await connectThreads(person);
    // As if it was connected 31 days ago.
    const old = await storedSecrets(id);
    const aged = { ...old, issuedAt: String(Date.now() - 31 * DAY), expiresAt: String(Date.now() + 29 * DAY) };
    await handle.db.update(socialAccountSecrets).set({ secrets: networks.keys!.encrypt(JSON.stringify(aged), `social_account_secrets:${id}:secrets`), renewedAt: new Date(Date.now() - 31 * DAY) });
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    const fresh = await storedSecrets(id);
    expect(fresh.accessToken).not.toBe(old.accessToken);
    expect(Number(fresh.expiresAt) - Date.now()).toBeGreaterThan(59 * DAY);
  });

  it('a token with under 7 days left is renewed once before the container, and the post goes out with the new one', async () => {
    stand.tokenAgeMs = 55 * DAY;
    const person = await api.person();
    const id = await connectThreads(person);
    const old = await storedSecrets(id);
    // Connected 55 days ago: 5 days left.
    const aged = { ...old, issuedAt: String(Date.now() - 55 * DAY), expiresAt: String(Date.now() + 5 * DAY) };
    await handle.db.update(socialAccountSecrets).set({ secrets: networks.keys!.encrypt(JSON.stringify(aged), `social_account_secrets:${id}:secrets`) });
    const postId = await schedule(person, id, 'renewed first');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, postId));
    const refreshes = stand.refreshes;
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.refreshes).toBe(refreshes + 1);
    const fresh = await storedSecrets(id);
    expect(fresh.accessToken).not.toBe(old.accessToken);
    expect(Number(fresh.expiresAt) - Date.now()).toBeGreaterThan(59 * DAY);
    expect(stand.postsOf(MAYA, { text: 'renewed first' })).toBe(1);
  });

  it('a private profile: the renewal writes the end of its 90 days, the person is reminded a week before, and it ends on the date', async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const { endLapsedSignIns } = await import('../src/networks/social-accounts.js');
    stand.signInAs(SAM);
    // Allowed 31 days ago: the permission ends in 59 days.
    stand.tokenAgeMs = 31 * DAY;
    const person = await api.person();
    const id = await connectThreads(person);
    // Threads does not say at connect which profiles are private: no end yet.
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.signInEndsAt).toBeNull();
    const old = await storedSecrets(id);
    await ageSecrets(id, old, 31 * DAY);
    // A reminder already sent for an earlier date is cleared, so the new date gets its own.
    await handle.db.update(socialAccounts).set({ signInReminder: 'week' }).where(eq(socialAccounts.id, id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row!.signInEndsAt?.getTime()).toBe(Number(old.grantEndsAt));
    expect(row!.signInReminder).toBeNull();
    expect(row!.status).toBe('connected');
    // The API says it, as for LinkedIn.
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body.accounts.find((one: { id: string }) => one.id === id);
    expect(listed.signInEndsAt).toBe(new Date(Number(old.grantEndsAt)).toISOString());

    // A week before (noon UTC on that day, inside 9:00 to 21:00): one email that says 90 days, never 60.
    const ends = row!.signInEndsAt!;
    const weekBefore = new Date(Date.UTC(ends.getUTCFullYear(), ends.getUTCMonth(), ends.getUTCDate() - 6, 12));
    const mailer = memoryMailer();
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', weekBefore)).toBe(1);
    const email = mailer.sent.at(-1)!;
    expect(email.subject).toMatch(/^Reconnect Threads by /);
    expect(email.text).toContain('Threads asks you to sign in again every 90 days.');
    expect(email.text).toContain('Builtiz can post as @sam.ships until');
    expect(email.text).not.toMatch(/60 days|token|expire/i);
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', new Date(weekBefore.getTime() + 3_600_000))).toBe(0);

    // On the date: on hold before any post is sent into a refusal.
    const later = await schedule(person, id, 'after the private end', new Date(ends.getTime() + DAY));
    await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, id));
    expect(await endLapsedSignIns(handle.db, networks)).toBeGreaterThanOrEqual(1);
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]).toMatchObject({ status: 'needs_reconnecting' });
    expect((await handle.db.select().from(posts).where(eq(posts.id, later)))[0]).toMatchObject({ status: 'on_hold' });
  });

  it('reconnecting a private profile shows its new end at once; a public one stays with no end', async () => {
    stand.signInAs(SAM);
    const person = await api.person();
    const id = await connectThreads(person);
    // A renewal found the private profile's end a while ago, and the reminder went out.
    await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() + 3 * DAY), signInReminder: 'week' }).where(eq(socialAccounts.id, id));
    const { back } = await startAndAllow(person, { socialAccountId: id });
    expect((await comeBack(person, back)).searchParams.get('connected')).toBe(id);
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    // The person allowed Builtiz again just now: 90 days from now, and the reminder is to come again.
    expect(row!.signInEndsAt!.getTime() - Date.now()).toBeGreaterThan(89 * DAY);
    expect(row!.signInReminder).toBeNull();
    // A public profile reconnected (no end known before) still shows no end.
    stand.signInAs(MAYA);
    const other = await connectThreads(person);
    const again = await startAndAllow(person, { socialAccountId: other });
    await comeBack(person, again.back);
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, other)))[0]!.signInEndsAt).toBeNull();
  });

  it('a public profile: the renewal moves its permission on, so the sign-in shows no end', async () => {
    stand.tokenAgeMs = 31 * DAY;
    const person = await api.person();
    const id = await connectThreads(person);
    await ageSecrets(id, await storedSecrets(id), 31 * DAY);
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.signInEndsAt).toBeNull();
    expect(Number((await storedSecrets(id)).grantEndsAt) - Date.now()).toBeGreaterThan(89 * DAY);
  });

  it('a private profile whose 90 days have passed needs reconnecting, and its posts wait', async () => {
    stand.signInAs(SAM);
    stand.tokenAgeMs = 31 * DAY;
    const person = await api.person();
    const id = await connectThreads(person);
    const later = await schedule(person, id, 'after the 90 days');
    const old = await storedSecrets(id);
    const ended = { ...old, issuedAt: String(Date.now() - 31 * DAY), grantEndsAt: String(Date.now() - 1_000) };
    await handle.db.update(socialAccountSecrets).set({ secrets: networks.keys!.encrypt(JSON.stringify(ended), `social_account_secrets:${id}:secrets`), renewedAt: new Date(Date.now() - 31 * DAY) });
    // Past the 90 days, Threads refuses the renewal (Builtiz's stored end alone ends nothing).
    stand.revokeAll();
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 1, unread: 0 });
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]).toMatchObject({ status: 'needs_reconnecting' });
    expect((await handle.db.select().from(posts).where(eq(posts.id, later)))[0]).toMatchObject({ status: 'on_hold' });
  });
});
