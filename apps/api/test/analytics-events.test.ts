import { createAnalytics, eventId, fakeTransport, useAnalytics, type Analytics, type FakeTransport } from '@builtiz/analytics';
import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { accounts, authSignInMethods, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { markNeedsReconnecting, type Networks } from '../src/networks/social-accounts.js';
import { refreshNetworksConnected, retryable } from '../src/analytics-events.js';
import { reportAccountCreated } from '../src/sign-in/accounts.js';
import { checkPost, publishPost, type NetworkAdapter, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, queuedJobs, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * The app's events, end to end on real Postgres with PostHog as the fake transport (the measurement slice, part 2).
 * Each event is sent once its change has committed, keyed by the account, and never carries a person's words: the
 * canary typed into every text field reaches no event (stress case 1). A PostHog that throws or hangs never changes
 * a post (stress cases 19 and 20).
 */

const CANARY = `BUILTIZ-CANARY-${Math.random().toString(36).slice(2, 10)}`;
const APP_PASSWORD = 'cana-ryap-ppas-swrd';

let handle: DbHandle;
let queue: Queue;
let stand: BlueskyStandIn;
let networks: Networks;
let api: TestApp;
let transport: FakeTransport;
let analytics: Analytics;
let before: Analytics;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startBlueskyStandIn();
  stand.addAccount('builder.test', APP_PASSWORD, `Bea ${CANARY}`);
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
  api = await testApp(handle, queue, { networks });
});

beforeEach(async () => {
  stand.records.length = 0;
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
  transport = fakeTransport();
  analytics = createAnalytics({ transport, log: () => undefined });
  before = useAnalytics(analytics);
});

afterAll(async () => {
  useAnalytics(before);
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

/** Waits for the gates already started, then answers what reached PostHog. */
async function sent(): Promise<FakeTransport> {
  await analytics.shutdown(5_000);
  return transport;
}

const named = (name: string) => transport.events.filter((e) => e.event === name);

async function connectBluesky(person: TestPerson): Promise<string> {
  const answer = await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD }).expect(200);
  return answer.body.account.id as string;
}

async function scheduleWithCanary(person: TestPerson, at: Date | 'now' = new Date(Date.now() + 3 * 3_600_000)): Promise<string> {
  const draft = await person.agent.post('/api/drafts').send({ title: `Title ${CANARY}`, text: `Words ${CANARY} https://example.com/${CANARY}` }).expect(201);
  const answer = await person.agent
    .post(`/api/drafts/${draft.body.id}/schedule`)
    .send(at === 'now' ? { revision: draft.body.revision, now: true } : { revision: draft.body.revision, publishAt: at.toISOString() });
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return answer.body.posts[0].id as string;
}

/** A post due now on the person's Bluesky account, written straight in the table, with the canary in its words. */
async function duePost(person: TestPerson, socialAccountId: string, attempts = 0): Promise<string> {
  const post = await seedPost(handle, { accountId: person.accountId, text: `Due ${CANARY}`, publishAt: new Date(Date.now() - 2 * 60_000), socialAccountId, network: 'bluesky', attempts });
  return post.id;
}

const deps = (network: NetworkAdapter): PublisherDeps => ({ db: handle.db, network, queue });

/** A network that refuses our sign-in, as one whose sign-in was revoked. */
const refusesSignIn: NetworkAdapter = {
  name: 'refuses',
  async publish() {
    throw new SendError('auth', `refused for ${CANARY}`, undefined, { problem: 'needs_reconnecting' });
  },
};

describe('events', () => {
  it('counts only committed editor drafts once, without words or draft details', async () => {
    const person = await api.person();
    const draft = { id: crypto.randomUUID(), title: CANARY, text: CANARY };
    await person.agent.post('/api/drafts').send({ id: 'invalid' }).expect(400);
    const created = await person.agent.post('/api/drafts').send(draft).expect(201);
    await person.agent.post('/api/drafts').send(draft).expect(200);
    await sent();
    expect(named('draft_created')).toHaveLength(1);
    expect(named('draft_created')[0]).toMatchObject({
      distinctId: person.accountId, uuid: eventId('draft_created', draft.id), timestamp: new Date(created.body.createdAt),
    });
    expect(named('draft_created')[0]?.properties).toEqual({});
  });

  it('counts the new account, how it signed up, and the day', async () => {
    const person = await api.person();
    await sent();
    const created = named('account_created');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ distinctId: person.accountId, properties: { sign_in_method: 'email' }, uuid: eventId('account_created', person.accountId) });
    const [account] = await handle.db.select().from(accounts).where(eq(accounts.id, person.accountId));
    expect(created[0]!.timestamp).toEqual(account!.createdAt);
    expect(transport.persons).toEqual([
      { distinctId: person.accountId, properties: { signed_up_on: account!.createdAt.toISOString().slice(0, 10), sign_in_method: 'email' } },
    ]);
  });

  it('counts a connect, a reconnect, a refused connect and a disconnect, with the posts it put on hold', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: 'wron-gpas-swor-dxxx' }).expect(400);
    await connectBluesky(person);
    const scheduled = await scheduleWithCanary(person);
    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    // The count behind `networks_connected` is read in the background after each change.
    await vi.waitFor(() => expect(transport.persons.filter((p) => 'networks_connected' in p.properties)).toHaveLength(3));
    await sent();

    expect(named('social_account_connected').map((e) => e.properties)).toEqual([
      { network: 'bluesky', reconnected: false },
      { network: 'bluesky', reconnected: true },
    ]);
    expect(named('social_account_connect_failed').map((e) => e.properties)).toEqual([{ network: 'bluesky', reason: 'app_password_refused' }]);
    expect(named('social_account_disconnected').map((e) => e.properties)).toEqual([{ network: 'bluesky' }]);
    expect(named('post_on_hold').map((e) => e.properties)).toEqual([{ post_id: scheduled, network: 'bluesky', reason: 'disconnected' }]);
    expect(transport.persons.filter((p) => 'networks_connected' in p.properties).map((p) => p.properties.networks_connected)).toEqual([1, 1, 0]);
    expect(transport.events.every((e) => e.distinctId === person.accountId)).toBe(true);
  });

  it.each([
    ['posted', 'post_posted'],
    ['failed', 'post_failed'],
    ['unconfirmed', 'post_unconfirmed'],
  ] as const)('links the first schedule to the same account and post when delivery is %s', async (result, outcome) => {
    const person = await api.person();
    await connectBluesky(person);
    const postId = await scheduleWithCanary(person, 'now');
    // Only move this post past its undo window. Keep the API's approval and post identity.
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, postId));
    const network = new FakeNetwork();
    if (result !== 'posted') network.next(result === 'failed' ? 'rejected' : 'lost_reply');
    expect(await publishPost(deps(network), postId)).toBe(result);
    await sent();

    // The gates can finish out of order. The API and database clocks can also differ.
    expect(named('draft_created').map((event) => event.distinctId)).toEqual([person.accountId]);
    const steps = ['account_created', 'social_account_connected', 'post_scheduled', outcome];
    const journey = steps.map((step) => {
      const events = named(step);
      expect(events, step).toHaveLength(1);
      return events[0]!;
    });
    const [stored] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(journey.every((event) => Number.isFinite(event.timestamp.getTime()))).toBe(true);
    expect(journey[2]!.timestamp).toEqual(stored!.approvedAt);
    if (result === 'posted') expect(journey[3]!.timestamp).toEqual(stored!.postedAt);
    else expect(stored!.postedAt).toBeNull();
    expect(journey.every((event) => event.distinctId === person.accountId)).toBe(true);
    expect(journey[1]!.properties).toMatchObject({ network: 'bluesky', reconnected: false });
    expect(journey[2]!.properties).toMatchObject({ post_id: postId, network: 'bluesky', made_by: 'person', post_now: true });
    expect(journey[3]!.properties).toMatchObject({ post_id: postId, network: 'bluesky' });
    expect(transport.events.filter((e) => ['post_posted', 'post_failed', 'post_unconfirmed'].includes(e.event))).toHaveLength(1);
    expect(JSON.stringify(transport.events)).not.toContain(CANARY);
  });

  it('counts a schedule by the person, with how far ahead, and Post now', async () => {
    const person = await api.person();
    await connectBluesky(person);
    const later = await scheduleWithCanary(person, new Date(Date.now() + 3 * 24 * 3_600_000));
    const now = await scheduleWithCanary(person, 'now');
    await sent();
    const byPost = new Map(named('post_scheduled').map((e) => [e.properties.post_id, e]));
    expect(byPost.get(later)?.properties).toEqual({ post_id: later, network: 'bluesky', made_by: 'person', post_now: false, lead_time: '1d_to_7d' });
    expect(byPost.get(now)?.properties).toEqual({ post_id: now, network: 'bluesky', made_by: 'person', post_now: true, lead_time: 'under_1h' });
    const [row] = await handle.db.select().from(posts).where(eq(posts.id, later));
    expect(byPost.get(later)?.timestamp).toEqual(row!.approvedAt);
  });

  it('sends nothing for a post on the test network', async () => {
    const person = await api.person();
    await scheduleWithCanary(person);
    await sent();
    expect(named('post_scheduled')).toEqual([]);
  });

  it('counts each outcome of the publish path, keyed by its attempt', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);

    const posted = await duePost(person, id);
    expect(await publishPost(deps(new FakeNetwork()), posted)).toBe('posted');
    const rejected = await duePost(person, id);
    expect(await publishPost(deps(new FakeNetwork().next('rejected')), rejected)).toBe('failed');
    const held = await duePost(person, id);
    expect(await publishPost(deps(refusesSignIn), held)).toBe('on_hold');
    // A not-sent try is no outcome: the post is scheduled again.
    const notSent = await duePost(person, id);
    expect(await publishPost(deps(new FakeNetwork().next('not_sent')), notSent)).toBe('not_sent');
    // Leave the unresolved send last. Its destination must wait until the answer is known.
    const lost = await duePost(person, id);
    expect(await publishPost(deps(new FakeNetwork().next('lost_reply')), lost)).toBe('unconfirmed');
    await sent();

    const attemptOf = async (postId: string) => (await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, postId)))[0]!.id;
    const [p] = named('post_posted');
    expect(p).toMatchObject({ properties: { post_id: posted, network: 'bluesky', made_by: 'person', delay: '1m_to_5m', attempts: 1 }, uuid: eventId('post_posted', await attemptOf(posted)) });
    const [postedRow] = await handle.db.select().from(posts).where(eq(posts.id, posted));
    expect(p!.timestamp).toEqual(postedRow!.postedAt);
    expect(named('post_failed').map((e) => e.properties)).toEqual([{ post_id: rejected, network: 'bluesky', reason: 'refused', retryable: true }]);
    expect(named('post_unconfirmed')).toMatchObject([{ properties: { post_id: lost, network: 'bluesky' }, uuid: eventId('post_unconfirmed', await attemptOf(lost)) }]);
    expect(named('post_on_hold').map((e) => e.properties)).toEqual([{ post_id: held, network: 'bluesky', reason: 'needs_reconnecting' }]);
    expect(transport.events.some((e) => e.properties.post_id === notSent)).toBe(false);
  });

  it('counts a check that settles an unconfirmed post, either way', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    const found = await duePost(person, id);
    const network = new FakeNetwork();
    expect(await publishPost(deps(network.next('lost_reply')), found)).toBe('unconfirmed');
    const gone = await duePost(person, id);
    expect(await publishPost(deps(network), gone)).toBe('skipped');
    expect(await checkPost(deps(network), found)).toBe('posted');
    expect(await publishPost(deps(new FakeNetwork().next('unknown_unsent')), gone)).toBe('unconfirmed');
    expect(await checkPost(deps(new FakeNetwork()), gone)).toBe('failed');
    await sent();
    expect(named('post_posted')).toMatchObject([{ properties: { post_id: found }, uuid: eventId('post_posted', `check:${found}`) }]);
    expect(named('post_failed')).toMatchObject([{ properties: { post_id: gone, reason: 'not_found_after_check', retryable: true } }]);
  });

  it('counts a send the worker never finished, when the sweeper settles it', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    const stuck = await duePost(person, id);
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, stuck));
    const [attempt] = await handle.db
      .insert(publishAttempts)
      .values({ postId: stuck, phase: 'sending', armedAt: sql`now() - interval '20 minutes'` })
      .returning({ id: publishAttempts.id });
    await sweep(deps(new FakeNetwork()));
    await sent();
    expect(named('post_unconfirmed')).toMatchObject([{ distinctId: person.accountId, properties: { post_id: stuck, network: 'bluesky' }, uuid: eventId('post_unconfirmed', attempt!.id) }]);
  });

  it('counts the person\'s answer for an unclear post, either way', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    const unclear = async () => {
      const postId = await duePost(person, id);
      await handle.db.update(posts).set({ status: 'unconfirmed', problem: 'unclear' }).where(eq(posts.id, postId));
      return postId;
    };
    const there = await unclear();
    const gone = await unclear();
    await person.agent.post(`/api/posts/${there}/settle`).send({ posted: true });
    await person.agent.post(`/api/posts/${gone}/settle`).send({ posted: false });
    await sent();
    expect(named('post_posted')).toMatchObject([{ properties: { post_id: there }, uuid: eventId('post_posted', `settle:${there}`) }]);
    expect(named('post_failed')).toMatchObject([{ properties: { post_id: gone, reason: 'not_on_network', retryable: true }, uuid: eventId('post_failed', `settle:${gone}`) }]);
  });

  it('counts a post scheduled on an account that needs reconnecting as on hold too', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, id));
    const held = await scheduleWithCanary(person);
    await sent();
    expect(named('post_scheduled').map((e) => e.properties.post_id)).toEqual([held]);
    expect(named('post_on_hold').map((e) => e.properties)).toEqual([{ post_id: held, network: 'bluesky', reason: 'needs_reconnecting' }]);
  });

  it('counts an account that needs reconnecting once, with its posts put on hold', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    const scheduled = await scheduleWithCanary(person);
    await markNeedsReconnecting(handle.db, id, 'needs_reconnecting');
    await markNeedsReconnecting(handle.db, id, 'needs_reconnecting');
    await sent();
    expect(named('social_account_needs_reconnecting').map((e) => e.properties)).toEqual([{ network: 'bluesky', reason: 'needs_reconnecting' }]);
    expect(named('post_on_hold').map((e) => e.properties)).toEqual([{ post_id: scheduled, network: 'bluesky', reason: 'needs_reconnecting' }]);
  });

  it('a sign-in method being linked, its row still uncommitted, sends no second account_created', async () => {
    const person = await api.person();
    await sent();
    const fresh = () => {
      transport = fakeTransport();
      analytics = createAnalytics({ transport, log: () => undefined });
      useAnalytics(analytics);
    };
    // The library links GitHub inside its own transaction and calls the hook before it commits: the new row is
    // invisible to the read, which sees only the first method (a count of 1, which read as a first sign-up before).
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      const inserted = await client.query<{ id: string }>(
        `insert into auth_sign_in_methods (user_id, method, method_user_id) values ($1, 'github', $2) returning id`,
        [person.userId, `gh-${person.userId}`],
      );
      fresh();
      await reportAccountCreated(handle.db, person.userId, { id: inserted.rows[0]!.id, providerId: 'github' });
      await sent();
      expect(transport.events).toEqual([]);
      expect(transport.persons).toEqual([]);
    } finally {
      await client.query('rollback');
      client.release();
    }

    // A first sign-up whose own row is not visible yet still counts, once.
    const [first] = await handle.db.select({ id: authSignInMethods.id }).from(authSignInMethods).where(eq(authSignInMethods.userId, person.userId));
    fresh();
    await reportAccountCreated(handle.db, person.userId, { id: first!.id, providerId: 'credential' });
    await sent();
    expect(transport.events.map((e) => [e.event, e.properties])).toEqual([['account_created', { sign_in_method: 'email' }]]);
  });

  it('counts networks_connected inside the gated work: for an account turned off, only the gate reads', async () => {
    const person = await api.person();
    await connectBluesky(person);
    await sent();
    const counts = transport.persons.filter((p) => p.distinctId === person.accountId && 'networks_connected' in p.properties);
    expect(counts.at(-1)?.properties).toEqual({ networks_connected: 1 });

    // Every read the refresh makes, counted: the gate's, then the count's.
    let reads = 0;
    const counted = new Proxy(handle.db, {
      get(target, name) {
        const value = Reflect.get(target, name, target) as unknown;
        if (name === 'select') return (...args: unknown[]) => ((reads += 1), (value as (...a: unknown[]) => unknown).apply(target, args));
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    const refresh = async () => {
      reads = 0;
      transport = fakeTransport();
      analytics = createAnalytics({ transport, log: () => undefined });
      useAnalytics(analytics);
      refreshNetworksConnected(counted, person.accountId);
      await sent();
    };
    await refresh();
    expect(reads).toBe(2);
    expect(transport.persons.map((p) => p.properties)).toEqual([{ networks_connected: 1 }]);

    // Turned off: the gate reads the account and stops; the count is never read, and nothing is sent.
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, person.accountId));
    await refresh();
    expect(reads).toBe(1);
    expect(transport.persons).toEqual([]);
  });

  it('sends nothing for an account that turned sharing off', async () => {
    const person = await api.person();
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, person.accountId));
    const id = await connectBluesky(person);
    await scheduleWithCanary(person);
    await publishPost(deps(new FakeNetwork()), await duePost(person, id));
    await sent();
    // Only the account's creation, before sharing was turned off.
    expect(transport.events.filter((e) => e.distinctId === person.accountId).map((e) => e.event)).toEqual(['account_created']);
  });
});

describe('the canary', () => {
  it('reaches no event and no person property, through connect, schedule, publish, fail, hold and disconnect', async () => {
    const person = await api.person();
    const id = await connectBluesky(person);
    await person.agent.post('/api/social-accounts/bluesky').send({ handle: `${CANARY}.test`, appPassword: APP_PASSWORD });
    await scheduleWithCanary(person);
    await scheduleWithCanary(person, 'now');
    await publishPost(deps(networkRouter(handle.db, networks, new FakeNetwork())), await duePost(person, id));
    await publishPost(deps(new FakeNetwork().next('rejected')), await duePost(person, id));
    expect(await publishPost(deps(refusesSignIn), await duePost(person, id))).toBe('on_hold');
    expect(await publishPost(deps(new FakeNetwork().next('lost_reply')), await duePost(person, id))).toBe('unconfirmed');
    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    await sent();

    const names = new Set(transport.events.map((e) => e.event));
    for (const name of ['account_created', 'social_account_connected', 'social_account_connect_failed', 'post_scheduled', 'post_posted', 'post_failed', 'post_unconfirmed', 'post_on_hold', 'social_account_disconnected']) {
      expect(names.has(name), name).toBe(true);
    }
    const everything = JSON.stringify({ events: transport.events, persons: transport.persons });
    expect(everything).not.toContain(CANARY);
    expect(everything).not.toContain(person.email);
    expect(everything).not.toContain('builder.test');
  });
});

describe('engine safety', () => {
  for (const broken of ['throws', 'hangs', 'throws inside the library'] as const) {
    it(`posts each post exactly once when PostHog ${broken}`, async () => {
      if (broken === 'throws') transport.failing = true;
      if (broken === 'hangs') transport.hanging = true;
      if (broken === 'throws inside the library') {
        useAnalytics({
          on: true,
          sendEvent() {
            throw new Error('analytics broke');
          },
          setPerson() {
            throw new Error('analytics broke');
          },
          setPersonFrom() {
            throw new Error('analytics broke');
          },
          shutdown: () => new Promise(() => {}),
        });
      }
      const person = await api.person();
      const id = await connectBluesky(person);
      const network = new FakeNetwork();
      const due = await Promise.all(Array.from({ length: 10 }, () => duePost(person, id)));
      const results = await Promise.all(due.flatMap((postId) => [publishPost(deps(network), postId), publishPost(deps(network), postId)]));
      // Simulate the worker picking up the deferred jobs. A post can proceed only if a real job was written for it.
      const ordered = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, person.accountId)).orderBy(posts.publishAt, posts.id);
      expect(ordered).toHaveLength(10);
      expect(results.filter((r) => r === 'posted').length).toBeGreaterThan(0);
      for (const post of ordered) {
        if (network.records(post.id)) continue;
        expect(await queuedJobs(handle, PUBLISH_QUEUE, post.id)).toContainEqual(expect.objectContaining({ lane: id, state: 'created' }));
        results.push(await publishPost(deps(network), post.id));
      }
      expect(network.published.map((p) => p.postId)).toEqual(ordered.map((p) => p.id));
      expect(results.filter((r) => r === 'posted')).toHaveLength(10);
      expect(network.calls).toBe(10);
      const rows = await handle.db.select().from(posts).where(eq(posts.accountId, person.accountId));
      expect(rows.filter((r) => due.includes(r.id)).every((r) => r.status === 'posted')).toBe(true);
      for (const postId of due) expect(await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, postId))).toHaveLength(1);
      // Across independent destinations all ten must still post in the original concurrent wave without a pickup.
      const independent = new FakeNetwork();
      const other = await api.person();
      const lanes = await handle.db.insert(socialAccounts).values(Array.from({ length: 10 }, (_, i) => ({
        accountId: other.accountId, network: 'bluesky' as const, networkAccountId: `independent-${i}`, handle: `independent-${i}.test`,
      }))).returning({ id: socialAccounts.id });
      const batch = await Promise.all(lanes.map((lane) => duePost(other, lane.id)));
      const wave = await Promise.all(batch.flatMap((postId) => [publishPost(deps(independent), postId), publishPost(deps(independent), postId)]));
      expect(wave.filter((r) => r === 'posted')).toHaveLength(10);
      expect(independent.calls).toBe(10);
      for (const postId of batch) expect(independent.records(postId)).toBe(1);
      // Failed and held posts settle too.
      expect(await publishPost(deps(new FakeNetwork().next('rejected')), await duePost(person, id))).toBe('failed');
      expect(await publishPost(deps(refusesSignIn), await duePost(person, id))).toBe('on_hold');
      // A schedule answers as usual.
      await scheduleWithCanary(person);
      // Shutdown is bounded however PostHog behaves.
      const started = Date.now();
      await Promise.race([analytics.shutdown(300), new Promise((resolve) => setTimeout(resolve, 2_000))]);
      expect(Date.now() - started).toBeLessThan(1_500);
    });
  }
});

describe('whether a failed post can be tried again as it is', () => {
  it('an image problem needs a change first: a smaller image, fewer images, or the image added again', () => {
    for (const problem of ['image_too_large', 'images_not_taken', 'image_changed'] as const) expect(retryable(problem)).toBe(false);
    expect(retryable('network_unreachable')).toBe(true);
  });
});

describe('checkout observations', () => {
  it('requires sign-in and rejects arbitrary fields or conversion claims', async () => {
    const path = '/api/analytics/checkout';
    await api.browser().post(path).send({ stage: 'opened' }).expect(401);
    const person = await api.person();
    await person.agent.post(path).send({ stage: 'opened', email: CANARY }).expect(400);
    await person.agent.post(path).send({ stage: 'activated' }).expect(400);
    await person.agent.post(path).send({ stage: 'opened' }).expect(204);
    await sent();
    expect(named('checkout_stage')).toHaveLength(0);
  });

  it('keeps sandbox stages out, respects sharing and never equates completion with activation', async () => {
    const person = await api.person();
    const optedOut = await api.person();
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, optedOut.accountId));
    const original = networks.billing;
    try {
      networks.billing = { mode: 'sandbox', accounts: [person.accountId], planOf: async () => null };
      const path = '/api/analytics/checkout';
      await person.agent.post(path).send({ stage: 'opened' }).expect(204);
      networks.billing = { mode: 'live', accounts: null, planOf: async () => null };
      await optedOut.agent.post(path).send({ stage: 'failed' }).expect(204);
      const stages = ['attempted', 'opened', 'failed', 'closed', 'awaiting_confirmation'];
      for (const stage of stages) await person.agent.post(path).send({ stage }).expect(204);
      await sent();
      const events = named('checkout_stage');
      expect(events).toHaveLength(stages.length);
      expect(events.map(e => e.properties)).toEqual(expect.arrayContaining(stages.map(stage => ({ stage }))));
      expect(events.every(e => e.distinctId === person.accountId)).toBe(true);
      expect(named('subscription_started')).toHaveLength(0);
    } finally {
      networks.billing = original;
    }
  });
});
