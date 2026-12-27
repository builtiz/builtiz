import { connectors as realConnectors } from '@builtiz/connectors';
import { startXStandIn, type XStandIn } from '@builtiz/connectors/testing';
import { connectStarts, drafts, heldNetworks, posts, publishAttempts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { CHECK_QUEUE, createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter, ownerTold } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { UNREADABLE } from '../src/networks/social-accounts.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, sendClaimed, type PublisherDeps } from '../src/publisher.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, queuedJobs, seedInFlight, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/** X, against a stand-in X: the person allows Builtiz on its page (PKCE), and a lost reply is found by its words. */
async function xHarness(): Promise<Harness> {
  const stand = await startXStandIn();
  stand.addPerson('4242', 'builder', 'A builder');
  const connector = realConnectors({ x: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url } }).x;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const returnTo = 'http://127.0.0.1:3551/api/social-accounts/x/return';
  const { createHash } = await import('node:crypto');
  return {
    network: 'x',
    connector,
    async signIn() {
      const verifier = 'suite-verifier-0123456789-0123456789-0123456789';
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'suspended' : step))),
    expirePass: () => stand.expirePasses(),
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => stand.refreshes,
    records: ({ text }) => stand.postsOf('4242', text),
    images: {
      uploads: () => stand.uploads,
      // Each image's alt text as X holds it; an image sent without a description holds none.
      descriptions: ({ text }) => {
        const post = stand.posts.find((one) => one.authorId === '4242' && one.text === text);
        return post ? (post.mediaIds ?? []).map((id) => stand.media.get(id)?.altText ?? '') : undefined;
      },
      failNextUpload: () => stand.failUploads(1, 503),
      // No `forgetUploads`: X answers a gone upload as it answers a refused one, and the post fails (below).
    },
    close: () => stand.close(),
  };
}

describeConnector('X', xHarness, { images: true });

// ---------------------------------------------------------------------------------------------------------------
// Through the API and the worker
// ---------------------------------------------------------------------------------------------------------------

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: XStandIn;
let networks: Networks;
let deps: PublisherDeps;

describe('X through the API', () => {
  beforeAll(async () => {
    handle = await freshDb();
    await forgetEveryone(handle);
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    stand = await startXStandIn();
    stand.addPerson('1001', 'maya_builds', 'Maya Chen');
    stand.addPerson('1002', 'sam_ships', 'Sam Lee');
    // As the hosted copy: X's caps on.
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, X_DEV_URL: stand.url, X_POSTING_CLIENT_ID: stand.clientId, X_POSTING_CLIENT_SECRET: stand.clientSecret, X_POST_CAPS: 'on' });
    deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
    api = await testApp(handle, queue, { networks });
  });
  beforeEach(async () => {
    stand.posts.length = 0;
    stand.creates = 0;
    stand.refreshes = 0;
    stand.autoAllow = true;
    stand.failNextRead = false;
    stand.listLagMs = 0;
    stand.signInAs('1001');
    await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts}, ${heldNetworks} cascade`);
    await handle.db.execute(sql`delete from pgboss.job where name in ('publish-post', 'check-post')`);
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

  /** Presses Connect X, and answers where X sends the browser back (the path and query on Builtiz). */
  async function startAndAllow(person: TestPerson, body: Record<string, unknown> = {}) {
    const started = expectStatus(await person.agent.post('/api/social-accounts/x/start').send(body), 200);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    return { address: new URL(started.body.address), back: `${back.pathname}${back.search}` };
  }
  async function comeBack(person: TestPerson, path: string) {
    return new URL(expectStatus(await person.agent.get(path), 303).headers.location!);
  }
  async function connectX(person: TestPerson) {
    const { back } = await startAndAllow(person);
    const landed = await comeBack(person, back);
    expect(landed.searchParams.get('connected')).toBeTruthy();
    return landed.searchParams.get('connected')!;
  }
  async function draft(person: TestPerson, text: string) {
    return expectStatus(await person.agent.post('/api/drafts').send({ title: '', text }), 201).body as { id: string; revision: number };
  }

  it("counts X's posts before Schedule only where the caps are on (the hosted copy); a self-hosted copy has none", async () => {
    const env = { TOKEN_KEYS: TEST_TOKEN_KEYS, X_DEV_URL: stand.url, X_POSTING_CLIENT_ID: stand.clientId, X_POSTING_CLIENT_SECRET: stand.clientSecret };
    expect(createNetworks({ ...env, X_POST_CAPS: 'on' }).connectors.x.beforeSchedule).toBeDefined();
    // A self-hosted copy pays its own X app: no allowance and no daily cap (decided 28 Nov 2026).
    expect(createNetworks(env).connectors.x.beforeSchedule).toBeUndefined();
    const selfHosted = await testApp(handle, queue, { networks: createNetworks(env) });
    try {
      const person = await selfHosted.person();
      expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.counted).not.toContain('x');
    } finally {
      await selfHosted.close();
    }
  });

  it('is offered only with its app values set', async () => {
    const person = await api.person();
    expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).toContain('x');
    const without = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }) });
    try {
      const other = await without.person();
      expect((await other.agent.get('/api/social-accounts')).body.offered).not.toContain('x');
    } finally {
      await without.close();
    }
  });

  it("sends the person to X's page with PKCE, and connects them on the way back; no sign-in in an answer or a log", async () => {
    const logs = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const person = await api.person();
    const { address, back } = await startAndAllow(person);
    expect(address.searchParams.get('redirect_uri')).toBe(`${api.config.appUrl}/api/social-accounts/x/return`);
    expect(address.searchParams.get('scope')).toBe('tweet.read tweet.write users.read offline.access media.write');
    expect(address.searchParams.get('code_challenge_method')).toBe('S256');
    expect(address.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const landed = await comeBack(person, back);
    expect(landed.pathname).toBe('/social-accounts');
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts).toHaveLength(1);
    expect(listed.accounts[0]).toMatchObject({ network: 'x', handle: 'maya_builds', name: 'Maya Chen', state: 'connected', signInEndsAt: null });
    expect(listed.accounts[0].permissions).toEqual({
      posting: 'checked_at_connect',
      destinationOnly: false,
      verified: ['publish', 'read_profile', 'read_posts', 'upload_media'],
      verifiedAt: expect.any(String),
    });
    expect(JSON.stringify(listed)).not.toMatch(/tweet\.write|users\.read|offline\.access|media\.write/);
    const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, listed.accounts[0].id));
    const secrets = JSON.parse(networks.keys!.decrypt(stored!.secrets, `social_account_secrets:${listed.accounts[0].id}:secrets`)) as Record<string, string>;
    expect(Object.keys(secrets).sort()).toEqual(['accessToken', 'expiresAt', 'refreshToken']);
    for (const value of [secrets.accessToken!, secrets.refreshToken!, stand.clientSecret]) {
      expect(stored!.secrets).not.toContain(value);
      expect(JSON.stringify(listed)).not.toContain(value);
      for (const call of [...logs.mock.calls, ...errors.mock.calls]) expect(JSON.stringify(call)).not.toContain(value);
    }
    logs.mockRestore();
    errors.mockRestore();
  });

  it('Cancel on X\'s page, or posting not allowed, connects nothing and says why', async () => {
    const person = await api.person();
    stand.denyPostingOnce();
    const { back } = await startAndAllow(person);
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('posting_not_allowed');
    stand.autoAllow = false;
    const started = expectStatus(await person.agent.post('/api/social-accounts/x/start').send({}), 200);
    const page = await (await fetch(started.body.address)).text();
    expect(page).toContain('Authorize app');
    const state = new URL(started.body.address).searchParams.get('state')!;
    const canceled = await comeBack(person, `/api/social-accounts/x/return?error=access_denied&state=${encodeURIComponent(state)}`);
    expect(canceled.searchParams.get('problem')).toBe('canceled');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it('posts once, renews a sign-in that ran out on the way, and saves the new single-use refresh token before using it', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Shipped the X connector today');
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [id] }), 201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, id));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, post!.id));
    stand.expirePasses();
    expect(await publishPost(deps, post!.id)).toBe('posted');
    const [done] = await handle.db.select().from(posts).where(eq(posts.id, post!.id));
    expect(done).toMatchObject({ status: 'posted', url: `https://x.com/maya_builds/status/${stand.posts[0]!.id}` });
    expect(stand.postsOf('1001', 'Shipped the X connector today')).toBe(1);
    expect(stand.refreshes).toBe(1);
    // The refresh token X answered is the one stored: the old one no longer works, and the next renewal uses the new.
    stand.expirePasses();
    const second = await draft(person, 'A second post');
    expectStatus(await person.agent.post(`/api/drafts/${second.id}/schedule`).send({ revision: second.revision, publishAt: at, socialAccountIds: [id] }), 201);
    const [next] = await handle.db.select().from(posts).where(eq(posts.draftId, second.id));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, next!.id));
    expect(await publishPost(deps, next!.id)).toBe('posted');
    expect(stand.refreshes).toBe(2);
  });

  it('two posts already in flight renew the sign-in once: the row lock keeps the single-use refresh token from being spent twice', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const ids: string[] = [];
    for (const words of ['first of two', 'second of two']) {
      const made = await draft(person, words);
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
      const [row] = await handle.db.select().from(posts).where(eq(posts.draftId, made.id));
      ids.push(row!.id);
    }
    await handle.db.execute(sql`update ${posts} set publish_at = now() - interval '1 second'`);
    const attempts = await Promise.all(ids.map(one => seedInFlight(handle, one)));
    stand.expirePasses();
    expect(await Promise.all(attempts.map(one => sendClaimed(deps, one)))).toEqual(['posted', 'posted']);
    expect(stand.refreshes).toBe(1);
    expect(stand.posts).toHaveLength(2);
  });

  it("X's 402 holds the post, scheduled, and holds X: Builtiz's own problem, never the person's", async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Waiting on credit');
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, id));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, post!.id));
    stand.next('credits');
    expect(await publishPost(deps, post!.id)).toBe('held');
    await ownerTold();
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, post!.id));
    expect(after).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
    expect(stand.posts).toHaveLength(0);
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(account!.status).toBe('connected');
  });

  it('a lost reply is settled by the words: found once X lists it, never sent again', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Lost reply, kept post https://builtiz.com');
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, id));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, post!.id));
    stand.next('lost_reply');
    expect(await publishPost(deps, post!.id)).toBe('unconfirmed');
    expect(await checkPost(deps, post!.id)).toBe('posted');
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, post!.id));
    expect(after!.url).toBe(`https://x.com/maya_builds/status/${stand.posts[0]!.id}`);
    expect(stand.postsOf('1001')).toBe(1);
    expect(stand.creates).toBe(1);
  });

  it('a check that missed a post that went out, then scheduling it again past the window: X refuses the duplicate, nothing posts twice', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Exactly once &amp; for all, 詳細はbuiltiz.com/docs');
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, id));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, post!.id));
    // The reply is lost, and X has not listed the post yet when the check reads: the check calls it failed.
    stand.next('lost_reply');
    stand.listLagMs = 3_600_000;
    try {
      expect(await publishPost(deps, post!.id)).toBe('unconfirmed');
      expect(await checkPost(deps, post!.id)).toBe('failed');
    } finally {
      stand.listLagMs = 0;
    }
    // Builtiz refuses to schedule it again while the earlier try could still post; past that window, the person does.
    // In production that is over 15 minutes later, so the post on X is older than the new check's window.
    stand.posts[0]!.createdAt = new Date(Date.now() - 20 * 60_000);
    await handle.db.update(publishAttempts).set({ armedAt: sql`armed_at - interval '1 day'`, claimedAt: sql`claimed_at - interval '1 day'` }).where(eq(publishAttempts.postId, post!.id));
    // The person schedules it again: a new post with a new key. X refuses the same words, so the answer is unclear
    // and the check reads again: the earlier post is found, or the person is told; never a second post on X.
    const again = expectStatus(await person.agent.get(`/api/drafts/${made.id}`), 200).body as { revision: number };
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: again.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
    const live = (await handle.db.select().from(posts).where(eq(posts.socialAccountId, id))).find((one) => one.id !== post!.id)!;
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, live.id));
    // X refuses the same words: Builtiz looks back over X's duplicate window and finds the post the first try made.
    expect(await publishPost(deps, live.id)).toBe('posted');
    expect(stand.creates).toBe(2);
    expect(stand.postsOf('1001')).toBe(1);
    const [settled] = await handle.db.select().from(posts).where(eq(posts.id, live.id));
    expect(settled).toMatchObject({ status: 'posted', url: `https://x.com/maya_builds/status/${stand.posts[0]!.id}` });
  });

  /** A post of the person's on X, scheduled and due now. */
  async function due(person: TestPerson, id: string, text: string) {
    const made = await draft(person, text);
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
    const [post] = await handle.db.select().from(posts).where(and(eq(posts.socialAccountId, id), eq(posts.draftId, made.id)));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, post!.id));
    return post!.id;
  }

  it('a retry after an armed try with no answer that X cannot rule out sends nothing: the person is asked to look', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const postId = await due(person, id, 'Maybe already up');
    stand.next('limited');
    expect(await publishPost(deps, postId)).toBe('limited');
    // As if the worker had stopped after arming, before any answer came back.
    await handle.db.update(publishAttempts).set({ outcome: null }).where(eq(publishAttempts.postId, postId));
    // More posts since the post's time than the check reads.
    for (let i = 0; i < 31; i += 1) stand.postByHand('1001', `by hand ${i}`);
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
    const creates = stand.creates;
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    expect(stand.creates).toBe(creates);
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(after).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });

  it('a retry after X refused before writing is sent, even when X cannot say what came since', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const postId = await due(person, id, 'Refused, then sent');
    stand.next('limited');
    expect(await publishPost(deps, postId)).toBe('limited');
    for (let i = 0; i < 31; i += 1) stand.postByHand('1001', `busy ${i}`);
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.postsOf('1001', 'Refused, then sent')).toBe(1);
  });

  it('a check renews a pass that ran out, and a check and a send at once renew it once', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const lost = await due(person, id, 'Lost while the pass ran out');
    stand.next('lost_reply');
    expect(await publishPost(deps, lost)).toBe('unconfirmed');
    const next = await due(person, id, 'Sent while the check renews');
    const attempt = await seedInFlight(handle, next);
    stand.expirePasses();
    const refreshes = stand.refreshes;
    expect(await Promise.all([checkPost(deps, lost), sendClaimed(deps, attempt)])).toEqual(['posted', 'posted']);
    expect(stand.refreshes).toBe(refreshes + 1);
  });

  it('defers the next send until a lost reply is settled and reuses the renewed pass', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const lost = await due(person, id, 'Read this one back');
    stand.next('lost_reply');
    expect(await publishPost(deps, lost)).toBe('unconfirmed');
    const next = await due(person, id, 'Send this one second');
    stand.expirePasses();
    const refreshes = stand.refreshes;
    expect(await publishPost(deps, next)).toBe('skipped');
    expect(stand.posts).toHaveLength(1);
    expect(stand.refreshes).toBe(refreshes);
    expect(await checkPost(deps, lost)).toBe('posted');
    expect(await publishPost(deps, next)).toBe('posted');
    expect(stand.posts).toHaveLength(2);
    expect(stand.refreshes).toBe(refreshes + 1);
  });

  it('a check on an account that was disconnected asks the person, instead of reading every hour for ever', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const postId = await due(person, id, 'Lost, then disconnected');
    stand.next('lost_reply');
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    expectStatus(await person.agent.delete(`/api/social-accounts/${id}`), 200);
    expect(await checkPost(deps, postId)).toBe('skipped');
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(after).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });

  it('a reconnect refused as someone else keeps that someone else posting, and ends a sign-in nobody connected', async () => {
    const person = await api.person();
    const maya = await connectX(person);
    stand.signInAs('1002');
    const sam = await connectX(person);
    // Reconnect Sam, but sign in on X as Maya: refused, and X has just replaced Maya's sign-in with the new one.
    stand.signInAs('1001');
    const { back } = await startAndAllow(person, { socialAccountId: sam });
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('other_account');
    const postId = await due(person, maya, 'Maya still posts');
    expect(await publishPost(deps, postId)).toBe('posted');
    // Reconnect Maya, but sign in as someone not connected here: that sign-in is ended at X.
    stand.addPerson('1003', 'nobody_here', 'Nobody');
    stand.signInAs('1003');
    const again = await startAndAllow(person, { socialAccountId: maya });
    expect((await comeBack(person, again.back)).searchParams.get('problem')).toBe('other_account');
    expect(stand.hasGrant('1003')).toBe(false);
  });

  it('words X refuses as a duplicate of a post Builtiz cannot find are failed with their own reason, never sent again', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const postId = await due(person, id, 'Posted long ago by hand');
    stand.next('duplicate');
    expect(await publishPost(deps, postId)).toBe('failed');
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(after).toMatchObject({ status: 'failed', problem: 'duplicate' });
    expect(stand.creates).toBe(1);
  });

  it('a duplicate of words posted by hand, or by another post here, is failed as a duplicate, never taken as this post', async () => {
    const person = await api.person();
    const id = await connectX(person);
    stand.postByHand('1001', 'Said by hand this morning', new Date(Date.now() - 3 * 3_600_000));
    const byHand = await due(person, id, 'Said by hand this morning');
    expect(await publishPost(deps, byHand)).toBe('failed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, byHand)))[0]).toMatchObject({ status: 'failed', problem: 'duplicate', externalId: null });
    // A post here that went out with these words, then the same words again in another draft.
    const first = await due(person, id, 'Twice from Builtiz');
    expect(await publishPost(deps, first)).toBe('posted');
    const second = await due(person, id, 'Twice from Builtiz');
    expect(await publishPost(deps, second)).toBe('failed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, second)))[0]).toMatchObject({ problem: 'duplicate' });
    expect(stand.postsOf('1001', 'Twice from Builtiz')).toBe(1);
  });

  it('words on X by hand stay a duplicate when the same draft is scheduled again: never taken as this post', async () => {
    const person = await api.person();
    const id = await connectX(person);
    stand.postByHand('1001', 'Posted by hand, then scheduled twice', new Date(Date.now() - 3_600_000));
    const made = await draft(person, 'Posted by hand, then scheduled twice');
    const schedule = async () => {
      const now = expectStatus(await person.agent.get(`/api/drafts/${made.id}`), 200).body as { revision: number };
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: now.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
      const [live] = await handle.db.select().from(posts).where(and(eq(posts.draftId, made.id), eq(posts.status, 'scheduled')));
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, live!.id));
      return live!.id;
    };
    const first = await schedule();
    expect(await publishPost(deps, first)).toBe('failed');
    // Scheduled again: the failed post is set aside, a new one is tried, and the hand post is still not ours.
    const second = await schedule();
    expect(await publishPost(deps, second)).toBe('failed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, second)))[0]).toMatchObject({ problem: 'duplicate', externalId: null });
  });

  it('after an earlier post of the draft may be up, a duplicate whose read fails asks the person, never fails it', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Up, then refused, then unreadable');
    const schedule = async () => {
      const now = expectStatus(await person.agent.get(`/api/drafts/${made.id}`), 200).body as { revision: number };
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: now.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
      const [live] = await handle.db.select().from(posts).where(and(eq(posts.draftId, made.id), eq(posts.status, 'scheduled')));
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, live!.id));
      return live!.id;
    };
    const first = await schedule();
    stand.next('lost_reply');
    stand.listLagMs = 3_600_000;
    try {
      expect(await publishPost(deps, first)).toBe('unconfirmed');
      expect(await checkPost(deps, first)).toBe('failed');
    } finally {
      stand.listLagMs = 0;
    }
    await handle.db.update(publishAttempts).set({ armedAt: sql`armed_at - interval '1 day'`, claimedAt: sql`claimed_at - interval '1 day'` }).where(eq(publishAttempts.postId, first));
    const second = await schedule();
    stand.failNextRead = true;
    expect(await publishPost(deps, second)).toBe('unconfirmed');
    const [asked] = await handle.db.select().from(posts).where(eq(posts.id, second));
    expect(asked).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // Left with the person: no check is queued, and a check cannot fail it with a narrower window.
    expect(asked!.lastError).not.toBe(UNREADABLE);
    expect(await queuedJobs(handle, CHECK_QUEUE, second)).toHaveLength(0);
    expect(await checkPost(deps, second)).toBe('skipped');
    // Even once the sign-in ends and the person reconnects, the question stays theirs: a reconnect re-reads only posts
    // that could not be read for want of a sign-in.
    stand.revokeAll();
    expect(await checkPost(deps, second)).toBe('skipped');
    const { back } = await startAndAllow(person, { socialAccountId: id });
    await comeBack(person, back);
    const [after] = await handle.db.select().from(posts).where(eq(posts.id, second));
    expect(after).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(after!.lastError).not.toBe(UNREADABLE);
    expect(await queuedJobs(handle, CHECK_QUEUE, second)).toHaveLength(0);
    expect(stand.postsOf('1001', 'Up, then refused, then unreadable')).toBe(1);
  });

  it('after an earlier post of the draft may be up, a database fault while checking who holds the found post asks the person', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Found, then the database stumbled');
    const schedule = async () => {
      const now = expectStatus(await person.agent.get(`/api/drafts/${made.id}`), 200).body as { revision: number };
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: now.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
      const [live] = await handle.db.select().from(posts).where(and(eq(posts.draftId, made.id), eq(posts.status, 'scheduled')));
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, live!.id));
      return live!.id;
    };
    const first = await schedule();
    stand.next('lost_reply');
    stand.listLagMs = 3_600_000;
    expect(await publishPost(deps, first)).toBe('unconfirmed');
    expect(await checkPost(deps, first)).toBe('failed');
    stand.listLagMs = 0;
    await handle.db.update(publishAttempts).set({ armedAt: sql`armed_at - interval '1 day'`, claimedAt: sql`claimed_at - interval '1 day'` }).where(eq(publishAttempts.postId, first));
    const second = await schedule();
    // The look-back read finds the words; asking which post holds them fails.
    const stumbling = { ...deps, network: networkRouter(handle.db, networks, new FakeNetwork(), { heldElsewhere: async () => Promise.reject(new Error('the database stumbled')) }) };
    expect(await publishPost(stumbling, second)).toBe('unconfirmed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, second)))[0]).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.postsOf('1001', 'Found, then the database stumbled')).toBe(1);
  });

  it('a check that finds the words held by another post here asks the person, never calls this one absent', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const sent = await due(person, id, 'Same words, two drafts');
    expect(await publishPost(deps, sent)).toBe('posted');
    // Another draft with the same words, its reply lost (on Mastodon both can be up; X refuses the second).
    const other = await due(person, id, 'Same words, two drafts');
    await handle.db.update(posts).set({ status: 'unconfirmed', postKey: 'lost-key', attempts: 1 }).where(eq(posts.id, other));
    expect(await checkPost(deps, other)).toBe('skipped');
    expect((await handle.db.select().from(posts).where(eq(posts.id, other)))[0]).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });

  it('a first try X refuses as a duplicate fails at once, without a paid read: nothing of ours can be up', async () => {
    const person = await api.person();
    const id = await connectX(person);
    for (let i = 0; i < 31; i += 1) stand.postByHand('1001', `busy ${i}`);
    const postId = await due(person, id, 'Refused on the first try');
    stand.next('duplicate');
    const reads = stand.reads;
    expect(await publishPost(deps, postId)).toBe('failed');
    expect(stand.reads).toBe(reads);
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'failed', problem: 'duplicate' });
  });

  it('after a lost reply, a duplicate X cannot look far enough back for asks the person', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const made = await draft(person, 'Lost, then busy');
    const schedule = async () => {
      const now = expectStatus(await person.agent.get(`/api/drafts/${made.id}`), 200).body as { revision: number };
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: now.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [id] }), 201);
      const [live] = await handle.db.select().from(posts).where(and(eq(posts.draftId, made.id), eq(posts.status, 'scheduled')));
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, live!.id));
      return live!.id;
    };
    const first = await schedule();
    stand.next('lost_reply');
    stand.listLagMs = 3_600_000;
    try {
      expect(await publishPost(deps, first)).toBe('unconfirmed');
      expect(await checkPost(deps, first)).toBe('failed');
    } finally {
      stand.listLagMs = 0;
    }
    await handle.db.update(publishAttempts).set({ armedAt: sql`armed_at - interval '1 day'`, claimedAt: sql`claimed_at - interval '1 day'` }).where(eq(publishAttempts.postId, first));
    for (let i = 0; i < 31; i += 1) stand.postByHand('1001', `busy ${i}`);
    const second = await schedule();
    expect(await publishPost(deps, second)).toBe('unconfirmed');
    expect((await handle.db.select().from(posts).where(eq(posts.id, second)))[0]).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(stand.postsOf('1001', 'Lost, then busy')).toBe(1);
  });

  it('a check whose sign-in X ended asks the person and marks the account; reconnecting reads it again', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const postId = await due(person, id, 'Lost, then signed out on X');
    stand.next('lost_reply');
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    stand.revokeAll();
    expect(await checkPost(deps, postId)).toBe('skipped');
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ problem: 'unclear' });
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.status).toBe('needs_reconnecting');
    // Reconnecting clears the question and reads again: the post went out, so it is settled without the person.
    const { back } = await startAndAllow(person, { socialAccountId: id });
    await comeBack(person, back);
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(await checkPost(deps, postId)).toBe('posted');
  });

  it('before Schedule: a post with a link says which of the 25 it uses, and the 26th is left out by name', async () => {
    const person = await api.person();
    const id = await connectX(person);
    const at = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 10, 12));
    const made = await draft(person, 'see builtiz.com');
    const fits = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'see builtiz.com' }], publishAt: at.toISOString() }), 200);
    expect(fits.body.places).toEqual([{ socialAccountId: id, leftOut: null, uses: { kind: 'link_posts', used: 1, of: 25 }, monthUntil: expect.any(String) }]);
    // The month it counts in is the person's own, from the sign-up: it ends after the post, within a month of it.
    const until = Date.parse(fits.body.places[0].monthUntil);
    expect(until).toBeGreaterThan(at.getTime());
    expect(until - at.getTime()).toBeLessThanOrEqual(31 * 86_400_000);
    // 25 posts with a link that month, spread over days so the day's cap is not what stops it.
    for (let i = 0; i < 25; i += 1) {
      // Each its own draft: a draft has one live post per account, and the check leaves out the draft's own.
      const [other] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: person.accountId, draftId: other!.id, text: `link ${i} https://builtiz.com`, publishAt: new Date(at.getTime() - (i + 1) * 3_600_000 * 7), socialAccountId: id, network: 'x', status: 'posted' });
    }
    const full = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'see builtiz.com' }], publishAt: at.toISOString() }), 200);
    expect(full.body.places[0].leftOut).toMatchObject({ problem: 'allowance_used' });
    // A post without a link still fits.
    const plain = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'no link today' }], publishAt: at.toISOString() }), 200);
    expect(plain.body.places[0]).toMatchObject({ leftOut: null, uses: null });
  });

  it('before Schedule: past its first week, the 26th post of a day is left out, with no first-week reason', async () => {
    const person = await api.person();
    const id = await connectX(person);
    await handle.db.update(socialAccounts).set({ connectedAt: sql`now() - interval '8 days'` }).where(eq(socialAccounts.id, id));
    const now = new Date();
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 12));
    for (let i = 0; i < 25; i += 1) {
      const [other] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: person.accountId, draftId: other!.id, text: `day post ${i}`, publishAt: new Date(at.getTime() - (i + 1) * 60_000), socialAccountId: id, network: 'x', status: 'scheduled' });
    }
    const made = await draft(person, 'the twenty-sixth');
    const full = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'the twenty-sixth' }], publishAt: at.toISOString() }), 200);
    expect(full.body.places[0].leftOut).toMatchObject({ problem: 'daily_cap' });
    expect(full.body.places[0].leftOut.firstWeekPerDay).toBeUndefined();
    // The 25th of the day still fits: one fewer post that day.
    await handle.db.delete(posts).where(and(eq(posts.socialAccountId, id), eq(posts.text, 'day post 0')));
    const fits = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'the twenty-sixth' }], publishAt: at.toISOString() }), 200);
    expect(fits.body.places[0].leftOut).toBeNull();
  });

  it("before Schedule: in the account's first week the 11th post of a day is left out, with the first week as the reason", async () => {
    const person = await api.person();
    const id = await connectX(person);
    // Tomorrow at noon UTC: inside the first week of an account connected now.
    const now = new Date();
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 12));
    for (let i = 0; i < 10; i += 1) {
      const [other] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      await handle.db.insert(posts).values({ accountId: person.accountId, draftId: other!.id, text: `post ${i}`, publishAt: new Date(at.getTime() - (i + 1) * 60_000), socialAccountId: id, network: 'x', status: 'scheduled' });
    }
    const made = await draft(person, 'the eleventh');
    const full = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: id, text: 'the eleventh' }], publishAt: at.toISOString() }), 200);
    expect(full.body.places[0].leftOut).toMatchObject({ problem: 'daily_cap', firstWeekPerDay: 10 });
    // Scheduling it anyway leaves it out, with the reason in the API's own words.
    const refused = await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [id] });
    expect(JSON.stringify(refused.body)).toContain('In its first week on Builtiz, this account posts at most 10 times a day on X.');
  });
});
