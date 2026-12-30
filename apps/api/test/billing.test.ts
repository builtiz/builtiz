import { PLANS } from '@builtiz/contracts';
import { startXStandIn, type XStandIn } from '@builtiz/connectors/testing';
import { accounts, assistants, authOauthClients, connectStarts, createDb, draftMedia, drafts, inTransaction, media, postMedia, posts, publishAttempts, socialAccounts, subscriptions, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMonths, CHECKOUT_READY, lockPlan, planHold, readBilling } from '../src/billing/plans.js';
import { settlePlanPosts } from '../src/billing/billing-job.js';
import { ProviderError } from '../src/billing/provider.js';
import { leftOutReason, placeChecker, type CheckPlace } from '../src/networks/schedule-checks.js';
import { schedule, updateDraftPosts, type ScheduledBy } from '../src/posts.js';
import { planHoldRefusal } from '../src/posts.controller.js';
import { cityTime, dayTime } from '../src/city-time.js';
import { FakeNetwork } from '../src/fake-network.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { planRefusesConnect, releasePlanHolds, saveConnection, UNREADABLE, type Networks } from '../src/networks/social-accounts.js';
import { publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, queuedJobs, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Plans and limits (the billing slice, pull request 1; `docs/research/2026-12-08-billing/stress-cases.md` 11 to 15).
 * Against real Postgres and a stand-in X. Times are fixed: posts go in a month at least one ahead, never "now".
 */

const ID = '00000000-0000-4000-8000-000000000001';

/** The first instant of the UTC month after `at`: a month counted from a sign-up on 1 January at midnight UTC. */
const utcNext = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));

describe('BILLING and BILLING_ACCOUNTS at start-up', () => {
  it('is off by default and when set to off: no plan counts anything', () => {
    expect(readBilling({})).toBeUndefined();
    expect(readBilling({ BILLING: 'off', BILLING_ACCOUNTS: ID })).toBeUndefined();
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).billing).toBeUndefined();
  });

  it('refuses a value that is not a mode, a sandbox without X caps, and a list that is not account ids', () => {
    expect(() => readBilling({ BILLING: 'on' })).toThrow('BILLING must be off, free, sandbox or live');
    expect(() => readBilling({ BILLING: 'sandbox' })).toThrow('BILLING needs X_POST_CAPS=on');
    expect(() => readBilling({ BILLING: 'free' })).toThrow('BILLING=free needs X_POST_CAPS=on');
    expect(() => readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: 'maya@example.com' })).toThrow('BILLING_ACCOUNTS holds account ids');
    expect(() => readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${ID}=enterprise` })).toThrow('is not a plan');
    expect(() => readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${ID}=pro=pro` })).toThrow('BILLING_ACCOUNTS holds account ids');
  });

  it('never lets an address grant a paid plan on live', () => {
    expect(() => readBilling({ BILLING: 'live', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${ID}=pro` })).toThrow('cannot name a plan with BILLING=live');
  });

  it('refuses live until checkout exists, so no paying person is put on Free', () => {
    expect(CHECKOUT_READY).toBe(false);
    const SENTRY_DSN = 'https://key@errors.example/1';
    expect(() => readBilling({ BILLING: 'live', X_POST_CAPS: 'on', SENTRY_DSN })).toThrow('BILLING=live needs checkout enabled in this release. Use off or sandbox.');
    expect(() => readBilling({ BILLING: 'LIVE', X_POST_CAPS: 'on', BILLING_ACCOUNTS: ID, SENTRY_DSN })).toThrow('BILLING=live needs checkout');
  });

  it("refuses live without error reports: billing's alarms reach a person only through them; the sandbox runs without", () => {
    for (const SENTRY_DSN of [undefined, '', '  ']) {
      expect(() => readBilling({ BILLING: 'live', X_POST_CAPS: 'on', SENTRY_DSN })).toThrow('BILLING=live needs SENTRY_DSN: billing alarms reach a person only through error reports.');
    }
    expect(readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on' })).toBeDefined();
  });

  it('PLANS holds the 2 Dec numbers', () => {
    expect(PLANS).toEqual({
      free: { xPostsPerMonth: 0, xLinkPostsPerMonth: 0, postsPerMonth: 15, socialAccountsPerNetwork: 1 },
      builder: { xPostsPerMonth: 150, xLinkPostsPerMonth: 25, postsPerMonth: null, socialAccountsPerNetwork: 2 },
      pro: { xPostsPerMonth: 300, xLinkPostsPerMonth: 60, postsPerMonth: null, socialAccountsPerNetwork: 5 },
    });
  });
});

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: XStandIn;
let networks: Networks;
let deps: PublisherDeps;

describe('plans through the API and the worker', () => {
  beforeAll(async () => {
    handle = await freshDb();
    await forgetEveryone(handle);
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    stand = await startXStandIn();
    stand.addPerson('1001', 'maya_builds', 'Maya Chen');
    stand.addPerson('1002', 'sam_ships', 'Sam Lee');
    networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, X_DEV_URL: stand.url, X_POSTING_CLIENT_ID: stand.clientId, X_POSTING_CLIENT_SECRET: stand.clientSecret, X_POST_CAPS: 'on' });
    deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
    api = await testApp(handle, queue, { networks });
  });
  beforeEach(async () => {
    stand.posts.length = 0;
    stand.creates = 0;
    stand.autoAllow = true;
    stand.signInAs('1001');
    networks.billing = undefined;
    delete deps.holdFor;
    await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts}, ${subscriptions} cascade`);
    await handle.db.execute(sql`delete from pgboss.job where name in ('publish-post', 'check-post')`);
  });
  afterAll(async () => {
    await api.close();
    await stand.close();
    await queue.stop();
    await handle.pool.end();
  });

  it('on the sandbox, plans apply only to the listed accounts, on Free unless one names its plan', async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    const third = '00000000-0000-4000-8000-000000000003';
    const billing = readBilling({ BILLING: 'Sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: ` ${ID} , ${other.toUpperCase()}=Builder,,` })!;
    const db = handle.db;
    // No account row for these ids: months from 1970, which nothing reads (an account that is gone schedules nothing).
    expect(await billing.planOf(db, ID)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: new Date(0) });
    expect(await billing.planOf(db, other)).toEqual({ name: 'builder', limits: PLANS.builder, monthFrom: new Date(0) });
    expect(await billing.planOf(db, third)).toBeNull();
  });

  /**
   * Puts accounts on plans, as BILLING=sandbox with BILLING_ACCOUNTS would; the claim asks the plan too. Each person
   * signed up on 1 Jan 2026 at midnight UTC unless a test says otherwise, so their months are the calendar's.
   */
  async function onPlans(entries: Array<[TestPerson, 'free' | 'builder' | 'pro' | undefined]>, signedUp = '2026-01-01T00:00:00.000Z') {
    for (const [person] of entries) await signedUpAt(person, signedUp);
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: entries.map(([person, plan]) => (plan ? `${person.accountId}=${plan}` : person.accountId)).join(',') });
    deps.holdFor = planHold(networks.billing)!;
  }

  /** The settle a plan change runs (`applyState`): the list above changes the plan without one. */
  const settleAs = (person: TestPerson) => settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, person.accountId);
  /** The account's posts held for the plan, latest first. */
  const heldForPlan = (person: TestPerson) =>
    handle.db.select({ id: posts.id, publishAt: posts.publishAt, network: posts.network }).from(posts).where(and(eq(posts.accountId, person.accountId), eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'))).orderBy(sql`${posts.publishAt} desc`);

  /** When the person signed up (`accounts.created_at`): the instant their months count from. */
  async function signedUpAt(person: TestPerson, at: string) {
    await handle.db.execute(sql`update accounts set created_at = ${at}::timestamptz where id = ${person.accountId}::uuid`);
  }

  function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
    expect(answer.status, JSON.stringify(answer.body)).toBe(status);
    return answer;
  }

  /** A month ahead, at noon UTC on the 10th: never "now". */
  const ahead = (months = 1, day = 10, hour = 12) => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, day, hour));
  };

  /** A time as the API says it to an account with no zone yet: "Mon, Feb 1, 2027, 12:00 AM (universal time)". */
  const said = (at: Date) => cityTime(at, null);

  /** A connected social account written straight to the table (no network asked): for counts before Schedule. */
  async function account(person: TestPerson, network: 'bluesky' | 'mastodon' | 'linkedin' | 'x', name: string, status: 'connected' | 'needs_reconnecting' | 'disconnected' = 'connected') {
    const [row] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network, networkAccountId: `${network}-${name}`, handle: name, status }).returning();
    return row!.id;
  }

  /** `n` posts of the person on a social account, each its own draft, at `at` (or spread back from it by `stepMs`). */
  async function seed(person: TestPerson, socialAccountId: string, network: string, n: number, at: Date, values: { status?: 'scheduled' | 'posted' | 'on_hold' | 'failed' | 'canceled'; text?: (i: number) => string; stepMs?: number; problem?: string; images?: number } = {}) {
    const file = values.images ? await picture(person) : undefined;
    for (let i = 0; i < n; i += 1) {
      const [other] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      const [made] = await handle.db.insert(posts).values({
        accountId: person.accountId,
        draftId: other!.id,
        text: values.text ? values.text(i) : `seeded ${i}`,
        publishAt: new Date(at.getTime() - i * (values.stepMs ?? 0)),
        socialAccountId,
        network,
        status: values.status ?? 'posted',
        ...(values.problem ? { problem: values.problem } : {}),
      }).returning();
      for (let position = 0; position < (values.images ?? 0); position += 1) await handle.db.insert(postMedia).values({ postId: made!.id, mediaId: file!, position });
    }
  }

  /** A stored image of the person, for posts that go with one (no bytes: the counts read only that it is there). */
  async function picture(person: TestPerson) {
    const [row] = await handle.db.insert(media).values({ accountId: person.accountId, contentType: 'image/png', bytes: 100, width: 10, height: 10, etag: 'e', storageKey: `images/${crypto.randomUUID()}`, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
    return row!.id;
  }

  async function draft(person: TestPerson, text: string) {
    return expectStatus(await person.agent.post('/api/drafts').send({ title: '', text }), 201).body as { id: string; revision: number };
  }

  async function check(person: TestPerson, draftId: string, places: Array<{ socialAccountId: string; text: string }>, at: Date) {
    return expectStatus(await person.agent.post(`/api/drafts/${draftId}/schedule-check`).send({ places, publishAt: at.toISOString() }), 200).body.places as Array<Record<string, unknown>>;
  }

  async function connectX(person: TestPerson) {
    const started = expectStatus(await person.agent.post('/api/social-accounts/x/start').send({}), 200);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    const landed = new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!);
    return landed;
  }

  /** An X post of the person on `socialAccountId` that is due now, scheduled through the API and moved back 5 s. */
  async function dueOnX(person: TestPerson, socialAccountId: string, text: string) {
    const made = await draft(person, text);
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [socialAccountId] }), 201);
    const [post] = await handle.db.select().from(posts).where(and(eq(posts.socialAccountId, socialAccountId), eq(posts.draftId, made.id)));
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '5 seconds'` }).where(eq(posts.id, post!.id));
    return (await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0]!;
  }

  // ---- Billing off, or the account not in it: exactly as before plans ------------------------------------------

  it('an account billing does not cover keeps X at 25 posts with links per X account, with no plan words', async () => {
    const maya = await api.person();
    const sam = await api.person();
    await onPlans([[sam, 'builder']]);
    const id = await account(maya, 'x', 'maya');
    const other = await account(maya, 'x', 'maya2');
    const at = ahead();
    await seed(maya, other, 'x', 25, at, { text: (i) => `link ${i} https://builtiz.com`, stepMs: 7 * 3_600_000 });
    const made = await draft(maya, 'see builtiz.com');
    // 25 links on the other X account do not touch this one: per account, as before.
    expect(await check(maya, made.id, [{ socialAccountId: id, text: 'see builtiz.com' }], at)).toEqual([{ socialAccountId: id, leftOut: null, uses: { kind: 'link_posts', used: 1, of: 25 }, monthUntil: expect.any(String) }]);
    // And the claim asks nothing: a due post goes out.
    const listed = await account(maya, 'bluesky', 'maya');
    await seed(maya, listed, 'bluesky', 40, at, { stepMs: 3_600_000 });
    const sent = await dueOnX(maya, (await connectedX(maya)).id, 'unlisted goes out');
    expect(await publishPost(deps, sent.id)).toBe('posted');
  });

  async function connectedX(person: TestPerson) {
    const landed = await connectX(person);
    expect(landed.searchParams.get('connected'), landed.toString()).toBeTruthy();
    return (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, landed.searchParams.get('connected')!)))[0]!;
  }

  // ---- Connecting -----------------------------------------------------------------------------------------------

  it('a Free account pressing Connect X is told X needs a plan, before it leaves for X', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const refused = expectStatus(await maya.agent.post('/api/social-accounts/x/start').send({}), 400);
    expect(refused.body).toMatchObject({ problem: 'needs_plan', message: 'X needs a plan. Nothing was connected.' });
    expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
  });

  it('a return from X on Free (the plan changed after the start) saves nothing, and says X needs a plan', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const started = expectStatus(await maya.agent.post('/api/social-accounts/x/start').send({}), 200);
    await onPlans([[maya, 'free']]);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    const landed = new URL(expectStatus(await maya.agent.get(`${back.pathname}${back.search}`), 303).headers.location!);
    expect(landed.searchParams.get('problem')).toBe('needs_plan');
    expect(await handle.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it("a new social account past the plan's accounts on a network is refused; a reconnect of one already here is not", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const connection = (id: string) => ({ account: { networkAccountId: id, handle: id, name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null });
    const first = await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:one'));
    expect(first.kind).toBe('connected');
    const marker = 'private-provider-token';
    const failure = new Error('provider refusal');
    failure.name = marker;
    const ended = vi.spyOn(networks.connectors.bluesky, 'signOut').mockRejectedValueOnce(failure);
    const lines: string[] = [];
    const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    try {
      expect(await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:two'))).toEqual({ kind: 'refused', problem: 'plan_accounts_used' });
      expect(ended).toHaveBeenCalledTimes(1);
    } finally {
      said.mockRestore();
      ended.mockRestore();
    }
    expect(lines.join(' ')).toContain('a bluesky sign-in from a refused connect was not ended');
    expect(lines.join(' ')).not.toContain(marker);
    expect(lines.join(' ')).not.toContain('did:plc:two');
    // The same Bluesky account again is a reconnect, never a new one.
    expect((await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:one'))).kind).toBe('connected');
    // Another network has its own count.
    expect((await saveConnection(handle.db, queue, networks, maya.accountId, 'mastodon', { ...connection('109'), account: { ...connection('109').account, serverUrl: 'https://social.example' } })).kind).toBe('connected');
    // A disconnected account frees its place; connecting it again counts as new.
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.networkAccountId, 'did:plc:one'));
    expect((await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:two'))).kind).toBe('connected');
    expect(await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:one'))).toEqual({ kind: 'refused', problem: 'plan_accounts_used' });
    // The API says it in a sentence.
    expect(await handle.db.select().from(socialAccounts).where(eq(socialAccounts.network, 'bluesky'))).toHaveLength(2);
  });

  it('two connects at once take turns: only one takes the last place on the network', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    await account(maya, 'bluesky', 'first');
    const connection = (id: string) => ({ account: { networkAccountId: id, handle: id, name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null });
    const both = await Promise.all([
      saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:a')),
      saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection('did:plc:b')),
    ]);
    expect(both.map((one) => one.kind).sort()).toEqual(['connected', 'refused']);
    expect(await handle.db.select().from(socialAccounts).where(and(eq(socialAccounts.accountId, maya.accountId), eq(socialAccounts.network, 'bluesky')))).toHaveLength(2);
  });

  // ---- Before Schedule: Free's 15 off X -------------------------------------------------------------------------

  it("Free's 16th post of a UTC month is left out; the month's edge is midnight UTC; the check says which post it is", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const start = ahead(2, 1, 0);
    // 14 in the month on two networks, 5 just before it (the last millisecond of the month before), 3 that do not count.
    await seed(maya, sky, 'bluesky', 9, new Date(start.getTime() + 86_400_000), { stepMs: 60_000 });
    await seed(maya, masto, 'mastodon', 5, new Date(start.getTime() + 86_400_000));
    await seed(maya, sky, 'bluesky', 5, new Date(start.getTime() - 1));
    await seed(maya, sky, 'bluesky', 1, new Date(start.getTime() + 3_600_000), { status: 'failed' });
    await seed(maya, sky, 'bluesky', 1, new Date(start.getTime() + 3_600_000), { status: 'canceled' });
    await seed(maya, sky, 'bluesky', 1, new Date(start.getTime() + 3_600_000), { status: 'on_hold', problem: 'needs_plan' });
    const made = await draft(maya, 'number fifteen');
    // At the first millisecond of the month, the 15th fits and says so.
    expect(await check(maya, made.id, [{ socialAccountId: sky, text: 'number fifteen' }], start)).toEqual([{ socialAccountId: sky, leftOut: null, uses: null, planUses: { used: 15, of: 15 }, monthUntil: utcNext(start).toISOString() }]);
    // The month before is full of its own (5 plus these): still a month apart.
    await seed(maya, sky, 'bluesky', 1, start);
    const full = await check(maya, made.id, [{ socialAccountId: sky, text: 'number fifteen' }], start);
    expect(full[0]).toMatchObject({ leftOut: { problem: 'plan_used', until: ahead(3, 1, 0).toISOString() }, uses: null });
    // A minute before the month began, there is room: that month has 5.
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'number fifteen' }], new Date(start.getTime() - 60_000)))[0]).toMatchObject({ leftOut: null, planUses: { used: 6, of: 15 } });
    // Scheduling it anyway is refused in the API's words.
    const refused = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: start.toISOString(), socialAccountIds: [sky] }), 400);
    // The month by its days: the post is two months ahead, so "until" would wrongly say the days before are full too.
    expect(refused.body.message).toBe(`Your plan does not cover more posts from ${dayTime(start, null)} to ${said(ahead(3, 1, 0))}. Nothing was scheduled. Schedule it for ${dayTime(ahead(3, 1, 0), null)} or later.`);
  });

  it('one press to two networks with one post left on Free: the first goes, the second is left out by name', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 14, at, { stepMs: 60_000 });
    const made = await draft(maya, 'last of the month');
    // The rail says the same as the press: the second account is left out, counting the first.
    const places = await check(maya, made.id, [{ socialAccountId: sky, text: 'last of the month' }, { socialAccountId: masto, text: 'last of the month' }], at);
    expect(places[0]).toMatchObject({ leftOut: null, planUses: { used: 15, of: 15 } });
    expect(places[1]).toMatchObject({ leftOut: { problem: 'plan_used' } });
    const pressed = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [sky, masto] }), 201);
    expect(pressed.body.leftOut).toEqual([expect.objectContaining({ socialAccountId: masto, problem: 'plan_used' })]);
    expect(await handle.db.select().from(posts).where(and(eq(posts.draftId, made.id), eq(posts.status, 'scheduled')))).toHaveLength(1);
  });

  it("two drafts pressed at once for Free's last post of the month: one is scheduled, the other refused", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 14, at, { stepMs: 60_000 });
    const one = await draft(maya, 'one');
    const two = await draft(maya, 'two');
    const answers = await Promise.all([
      maya.agent.post(`/api/drafts/${one.id}/schedule`).send({ revision: one.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }),
      maya.agent.post(`/api/drafts/${two.id}/schedule`).send({ revision: two.revision, publishAt: at.toISOString(), socialAccountIds: [masto] }),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 400]);
    const [month] = await handle.db.select({ n: sql<number>`count(*)::int` }).from(posts).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, sql`any(array['scheduled','posted'])`)));
    expect(month!.n).toBe(15);
  });

  it('moving a waiting post into a full month on Free is never refused: it waits for the plan there, and moved back it is scheduled again', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const full = ahead(2);
    await seed(maya, sky, 'bluesky', 15, full, { status: 'scheduled', stepMs: 60_000 });
    const made = await draft(maya, 'moving');
    const at = ahead(1);
    const scheduled = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }), 201);
    const postId = scheduled.body.posts[0].id as string;
    // Behind the 15 already there: the plan covers the month's earliest posts, so this one waits (13 Dec 2026).
    const behind = new Date(full.getTime() + 30 * 60_000);
    const moved = await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: sky, publishAt: behind.toISOString() });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan', publishAt: behind.toISOString(), planUntil: ahead(3, 1, 0).toISOString() });
    expect((await heldForPlan(maya)).map((row) => row.id)).toEqual([postId]);
    // The toast's Undo: back to its own month, where the plan covers it.
    const back = await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: sky, publishAt: at.toISOString(), ifPublishAt: behind.toISOString() });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body).toMatchObject({ state: 'scheduled', publishAt: at.toISOString() });
    expect(await heldForPlan(maya)).toEqual([]);
  });

  // ---- Before Schedule: X on a plan -----------------------------------------------------------------------------

  it('an X account on Free (kept after a smaller plan) is left out before Schedule: X needs a plan', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const id = await account(maya, 'x', 'maya');
    const made = await draft(maya, 'hello X');
    expect(await check(maya, made.id, [{ socialAccountId: id, text: 'hello X' }], ahead())).toEqual([{ socialAccountId: id, leftOut: { problem: 'needs_plan', until: null }, uses: null }]);
    const refused = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: ahead().toISOString(), socialAccountIds: [id] }), 400);
    expect(JSON.stringify(refused.body)).toContain('X needs a plan.');
  });

  it("Builder's X posts are counted across both X accounts: the 151st is left out, and the 25 posts with links are the plan's", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const one = await account(maya, 'x', 'one');
    const two = await account(maya, 'x', 'two');
    // The 28th, so every seeded post below falls in the same month.
    const at = ahead(1, 28);
    // 24 links on the first account, spread over days so the daily cap is not what counts.
    await seed(maya, one, 'x', 24, at, { text: (i) => `link ${i} https://builtiz.com`, stepMs: 7 * 3_600_000 });
    const made = await draft(maya, 'see builtiz.com');
    expect(await check(maya, made.id, [{ socialAccountId: two, text: 'see builtiz.com' }], at)).toEqual([
      { socialAccountId: two, leftOut: null, uses: { kind: 'link_posts', used: 25, of: 25 }, planUses: { used: 25, of: 150 }, monthUntil: utcNext(at).toISOString() },
    ]);
    await seed(maya, one, 'x', 1, at, { text: () => 'one more https://builtiz.com' });
    expect((await check(maya, made.id, [{ socialAccountId: two, text: 'see builtiz.com' }], at))[0]).toMatchObject({ leftOut: { problem: 'allowance_used', planCount: true } });
    // 150 posts in the month in all: the second account's next post is the plan's 151st.
    await seed(maya, one, 'x', 125, at, { stepMs: 3 * 3_600_000 });
    expect((await check(maya, made.id, [{ socialAccountId: two, text: 'no link' }], at))[0]).toMatchObject({ leftOut: { problem: 'plan_used' } });
    // Pro has room.
    await onPlans([[maya, 'pro']]);
    expect((await check(maya, made.id, [{ socialAccountId: two, text: 'see builtiz.com' }], at))[0]).toMatchObject({ leftOut: null, uses: { used: 26, of: 60 }, planUses: { used: 151, of: 300 } });
  });

  // ---- At publish -----------------------------------------------------------------------------------------------

  it('at publish, an X post the plan does not cover waits on hold as needs_plan, and nothing reaches X', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'past the month');
    // 150 went out this month, by their own time (the same instant as the post: never across a month's edge).
    await seed(maya, x.id, 'x', 150, post.publishAt);
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, post.id))).toHaveLength(0);
    expect(stand.creates).toBe(0);
    // A second delivery of the same job finds nothing to claim.
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(stand.creates).toBe(0);
  });

  it('at publish, a plan that became Free holds every X post; posts scheduled later in the month do not count', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const free = await dueOnX(maya, x.id, 'on free now');
    const goes = await dueOnX(maya, x.id, 'under the plan');
    // The first job created is due second. It waits its turn, then must check the changed plan at its own claim.
    await handle.db.update(posts).set({ publishAt: new Date(goes.publishAt.getTime() + 1) }).where(eq(posts.id, free.id));
    expect(await publishPost(deps, free.id)).toBe('skipped');
    expect(stand.creates).toBe(0);
    // 149 went this month; 20 more are scheduled after these: only what went counts.
    await seed(maya, x.id, 'x', 149, goes.publishAt);
    await seed(maya, x.id, 'x', 20, new Date(goes.publishAt.getTime() + 60_000), { status: 'scheduled' });
    expect(await publishPost(deps, goes.id)).toBe('posted');
    await onPlans([[maya, 'free']]);
    expect(await publishPost(deps, free.id)).toBe('on_hold');
    expect(stand.creates).toBe(1);
  });

  it("at publish, a smaller plan's posts with links: a link post past them waits; a post without a link still goes", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'pro']]);
    const x = await connectedX(maya);
    const link = await dueOnX(maya, x.id, 'read https://builtiz.com');
    const plain = await dueOnX(maya, x.id, 'no link here');
    await seed(maya, x.id, 'x', 25, link.publishAt, { text: (i) => `link ${i} https://builtiz.com` });
    await onPlans([[maya, 'builder']]);
    expect(await publishPost(deps, link.id)).toBe('on_hold');
    expect(await publishPost(deps, plain.id)).toBe('posted');
    expect(stand.creates).toBe(1);
  });

  // Until X's price for a post with images is read, it counts as a post with a link (coordinator's call, 14 Dec).
  it('at publish, X posts with images count among the plan\'s posts with links: a link post or an image post past them waits; words alone go', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const link = await dueOnX(maya, x.id, 'read https://builtiz.com');
    const plain = await dueOnX(maya, x.id, 'no link here');
    // 25 posts with an image and no link went this month: Builder's 25 posts with links.
    await seed(maya, x.id, 'x', 25, link.publishAt, { images: 1 });
    expect(await publishPost(deps, link.id)).toBe('on_hold');
    expect(await publishPost(deps, plain.id)).toBe('posted');
    // A post with an image and no link is held the same way: the claim counts its own image too.
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [pictured] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: 'a photo', publishAt: sql`now() - interval '5 seconds'`, socialAccountId: x.id, network: 'x', status: 'scheduled' }).returning();
    const held = () => handle.db.transaction((tx) => deps.holdFor!(tx as never, pictured!));
    expect(await held()).toBeUndefined();
    await handle.db.insert(postMedia).values({ postId: pictured!.id, mediaId: await picture(maya), position: 0 });
    expect(await held()).toBe('needs_plan');
    expect(stand.creates).toBe(1);
  });

  it('after a plan change, the settle counts X posts with images among the posts with links: the link post past them waits', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await account(maya, 'x', 'maya');
    await seed(maya, x, 'x', 25, ahead(1, 9), { status: 'scheduled', images: 1, stepMs: 60_000 });
    await seed(maya, x, 'x', 1, ahead(1, 10), { status: 'scheduled', text: () => 'later https://builtiz.com' });
    expect(await settleAs(maya)).toEqual({ released: 0, held: 1 });
    expect((await heldForPlan(maya)).length).toBe(1);
  });

  // Decided 11 Dec: the claim is the backstop for Free's 15 off X too, so no path (a reconnect sending posts held for
  // it after a plan ended) can post a 16th.
  it("at publish on Free, a post off X past the month's 15 that went waits as needs_plan; the 15th goes; a plan covers it", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [due] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: 'one too many', publishAt: sql`now() - interval '5 seconds'`, socialAccountId: masto, network: 'mastodon', status: 'scheduled' }).returning();
    const asked = () => handle.db.transaction((tx) => deps.holdFor!(tx as never, due!));
    // 14 went this month on Bluesky (every network but X counts together), and later ones scheduled do not count.
    await seed(maya, sky, 'bluesky', 14, due!.publishAt);
    await seed(maya, sky, 'bluesky', 5, new Date(due!.publishAt.getTime() + 60_000), { status: 'scheduled' });
    expect(await asked()).toBeUndefined();
    await seed(maya, sky, 'bluesky', 1, due!.publishAt);
    expect(await asked()).toBe('needs_plan');
    await onPlans([[maya, 'builder']]);
    expect(await asked()).toBeUndefined();
  });

  // Decided 11 Dec: Free starts when the plan ends. Schedule's count and the claim's both leave out what went before.
  it("after a plan ends, Free's 15 count from its end: Schedule and the claim leave out the posts sent under the plan", async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const sky = await account(maya, 'bluesky', 'maya');
    const ended = ahead(1, 10, 12);
    await handle.db.insert(subscriptions).values({
      accountId: maya.accountId,
      provider: 'paddle',
      providerEnv: 'sandbox',
      providerSubscriptionId: 'sub_01endedbeforethemonthsend',
      providerCustomerId: 'ctm_01endedbeforethemonthsend',
      plan: 'builder',
      billingInterval: 'month',
      status: 'canceled',
      providerUpdatedAt: ended,
    });
    // 15 went under the plan an hour before it ended, the same month.
    await seed(maya, sky, 'bluesky', 15, new Date(ended.getTime() - 3_600_000));
    const later = new Date(ended.getTime() + 3_600_000);
    const made = await draft(maya, 'first on free');
    expect(await check(maya, made.id, [{ socialAccountId: sky, text: 'first on free' }], later)).toEqual([{ socialAccountId: sky, leftOut: null, uses: null, planUses: { used: 1, of: 15 }, monthUntil: addMonths(ended, 1).toISOString() }]);
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [due] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text: 'claimed on free', publishAt: later, socialAccountId: sky, network: 'bluesky', status: 'scheduled' }).returning();
    const asked = () => handle.db.transaction((tx) => deps.holdFor!(tx as never, due!));
    expect(await asked()).toBeUndefined();
    // 15 after it ended: Free's month is used.
    await seed(maya, sky, 'bluesky', 15, new Date(ended.getTime() + 60_000));
    expect(await asked()).toBe('needs_plan');
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'first on free' }], later))[0]).toMatchObject({ leftOut: { problem: 'plan_used' } });
  });

  it("two X accounts claiming the plan's last X post at once: exactly one is sent, the other waits", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const one = await connectedX(maya);
    stand.signInAs('1002');
    const two = await connectedX(maya);
    const first = await dueOnX(maya, one.id, 'race one');
    const second = await dueOnX(maya, two.id, 'race two');
    await seed(maya, one.id, 'x', 149, first.publishAt);
    const results = await Promise.all([publishPost(deps, first.id), publishPost(deps, second.id)]);
    expect(results.sort()).toEqual(['on_hold', 'posted']);
    expect(stand.creates).toBe(1);
  });

  // ---- The two release paths ------------------------------------------------------------------------------------

  it('a reconnect never releases a needs_plan hold; the plan coming back releases those still ahead, sent once', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    // Builder first, to connect X; then Free.
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    await onPlans([[maya, 'free']]);
    const later = new Date(Date.now() + 2 * 3_600_000);
    const [d1] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [d2] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [d3] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [ahead1] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d1!.id, text: 'held, ahead', publishAt: later, socialAccountId: x.id, network: 'x', status: 'on_hold', problem: 'needs_plan' }).returning();
    const [passed] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d2!.id, text: 'held, passed', publishAt: new Date(Date.now() - 3_600_000), socialAccountId: x.id, network: 'x', status: 'on_hold', problem: 'needs_plan' }).returning();
    const [reconnect] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d3!.id, text: 'held for a reconnect', publishAt: later, socialAccountId: x.id, network: 'x', status: 'on_hold', problem: 'needs_reconnecting' }).returning();
    // Reconnecting X (allowed on Free: the account is here) schedules the reconnect's hold, never the plan's.
    const started = expectStatus(await maya.agent.post('/api/social-accounts/x/start').send({ socialAccountId: x.id }), 200);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    const landed = new URL(expectStatus(await maya.agent.get(`${back.pathname}${back.search}`), 303).headers.location!);
    expect(landed.searchParams.get('connected')).toBe(x.id);
    const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
    expect(await read(reconnect!.id)).toMatchObject({ status: 'scheduled', problem: null });
    expect(await read(ahead1!.id)).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    // The plan comes back: the hold still ahead is scheduled, in its account's lane; the one whose time passed waits.
    await onPlans([[maya, 'builder']]);
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(1);
    expect(await read(ahead1!.id)).toMatchObject({ status: 'scheduled', problem: null });
    expect(await read(passed!.id)).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect((await queuedJobs(handle, 'publish-post', ahead1!.id)).map((job) => job.lane)).toContain(x.id);
    // Released twice (a repeated webhook): nothing more happens.
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(0);
    // Due, and delivered twice: posted once.
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, ahead1!.id));
    const twice = await Promise.all([publishPost(deps, ahead1!.id), publishPost(deps, ahead1!.id)]);
    expect(twice.sort()).toEqual(['posted', 'skipped']);
    expect(stand.posts.filter((one) => one.text === 'held, ahead')).toHaveLength(1);
  });

  it('a plan coming back while the X account needs reconnecting moves its holds to wait for the reconnect', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await account(maya, 'x', 'maya', 'needs_reconnecting');
    const gone = await account(maya, 'x', 'gone', 'disconnected');
    const at = ahead();
    await seed(maya, x, 'x', 1, at, { status: 'on_hold', problem: 'needs_plan' });
    await seed(maya, gone, 'x', 1, at, { status: 'on_hold', problem: 'needs_plan' });
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(0);
    const held = await handle.db.select({ socialAccountId: posts.socialAccountId, status: posts.status, problem: posts.problem }).from(posts).where(eq(posts.accountId, maya.accountId));
    expect(held).toEqual(expect.arrayContaining([{ socialAccountId: x, status: 'on_hold', problem: 'needs_reconnecting' }, { socialAccountId: gone, status: 'on_hold', problem: 'disconnected' }]));
  });

  it('a held post shows on hold, with the plan as the reason, and is never changed as if a reconnect would fix it', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'shown on hold');
    await seed(maya, x.id, 'x', 150, post.publishAt);
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    const shown = expectStatus(await maya.agent.get(`/api/posts/${post.id}`), 200);
    expect(shown.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan' });
    const moved = await maya.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: x.id, publishAt: ahead().toISOString() });
    expect(moved.status).toBe(409);
    // On a paid plan whose month was full: the day it starts again, never "choose a plan".
    const next = new Date(Date.UTC(post.publishAt.getUTCFullYear(), post.publishAt.getUTCMonth() + 1, 1));
    expect(moved.body.message).toBe(`Your plan did not cover this X post in the month ending ${said(next)}. Nothing was posted. Schedule it for ${dayTime(next, null)} or later, or move it to drafts.`);
    // On a plan with no X, Schedule again would be refused by the same plan: what always works.
    await onPlans([[maya, 'free']]);
    const onFree = await maya.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: x.id, publishAt: ahead().toISOString() });
    expect(onFree.status).toBe(409);
    expect(onFree.body.message).toBe('Your plan did not cover this post at its time. Nothing was posted. Move it to drafts, or choose a plan.');
    // Move to drafts works for it.
    expect((await maya.agent.post(`/api/posts/${post.id}/cancel`)).status).toBe(200);
  });

  it("an edit of a post off X held ahead on Free says Free's 15 and the day its month ends, never 'at its time', which has not come", () => {
    const now = Date.UTC(2026, 11, 11, 12);
    // Signed up on 14 Nov at 23:32 UTC: the month holding 20 Dec ends on 14 Jan, said in the person's zone.
    const free = { name: 'free' as const, limits: PLANS.free, monthFrom: new Date('2026-11-14T23:32:00.000Z') };
    // No plan known: only what always works, never "choose a plan".
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-12-20T09:00:00.000Z' }, null, Date.parse('2026-12-10T09:00:00.000Z'))).toBe('Your plan does not cover this post. Nothing was changed. Move it to drafts.');
    expect(planHoldRefusal({ network: 'linkedin', publishAt: '2026-12-20T09:00:00.000Z' }, free, now, 'America/Los_Angeles')).toBe(
      'Free covers 15 posts a month on networks other than X. It does not cover this post in the month ending Thu, Jan 14, 2027, 3:32 PM (Los Angeles time). Nothing was changed. Change its time, move it to drafts, or choose a plan.',
    );
    // Its time passed: nothing was posted, and it is said so.
    expect(planHoldRefusal({ network: 'linkedin', publishAt: '2026-12-01T09:00:00.000Z' }, free, now)).toBe('Your plan did not cover this post at its time. Nothing was posted. Move it to drafts, or choose a plan.');
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-12-01T09:00:00.000Z' }, free, now)).toBe('Your plan did not cover this post at its time. Nothing was posted. Move it to drafts, or choose a plan.');
    // X on a plan with no X, still ahead: no time would be covered, and nothing is said to be posted or not.
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-12-20T09:00:00.000Z' }, free, now)).toBe('Your plan does not cover this post. Nothing was changed. Move it to drafts, or choose a plan.');
  });

  it("an X post held on a paid plan names the month's end while it is ahead, and never offers a time that has passed", () => {
    const now = Date.UTC(2026, 11, 11, 12);
    const builder = { name: 'builder' as const, limits: PLANS.builder, monthFrom: new Date('2026-11-14T23:32:00.000Z'), period: { startsAt: new Date('2026-11-14T23:32:00.000Z'), endsAt: new Date('2026-12-14T23:32:00.000Z'), interval: 'month' as const } };
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-12-10T09:00:00.000Z' }, builder, now, 'America/Los_Angeles')).toBe(
      'Your plan did not cover this X post in the month ending Mon, Dec 14, 3:32 PM (Los Angeles time). Nothing was posted. Schedule it for Mon, Dec 14, 3:32 PM or later, or move it to drafts.',
    );
    // Still ahead of its time: as its pane says it, with Change time, and nothing said to be posted or not.
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-12-12T09:00:00.000Z' }, builder, now, 'America/Los_Angeles')).toBe(
      'Your plan does not cover this X post in the month ending Mon, Dec 14, 3:32 PM (Los Angeles time). Nothing was changed. Change its time to Mon, Dec 14, 3:32 PM or later, or move it to drafts.',
    );
    // Its month is over: a new one has room, so no day is offered.
    expect(planHoldRefusal({ network: 'x', publishAt: '2026-11-10T09:00:00.000Z' }, builder, now, 'America/Los_Angeles')).toBe(
      'Your plan did not cover this X post at its time. Nothing was posted. Schedule it again, or move it to drafts.',
    );
  });

  it('a refusal before Schedule says the day the count starts again, in the zone, or no day without one', () => {
    const now = new Date('2026-12-10T18:00:00.000Z');
    const LA = 'America/Los_Angeles';
    const until = new Date('2026-12-14T17:30:00.000Z');
    expect(leftOutReason('x', { kind: 'left_out', problem: 'plan_used', until }, false, false, { timeZone: LA, now })).toEqual({
      reason: 'Your plan does not cover more X posts until Mon, Dec 14, 9:30 AM (Los Angeles time).',
      more: 'Schedule it for Mon, Dec 14, 9:30 AM or later.',
    });
    expect(leftOutReason('x', { kind: 'left_out', problem: 'allowance_used', until }, false, false, { timeZone: LA, now })).toEqual({
      reason: 'You have no X posts with links or images left until Mon, Dec 14, 9:30 AM (Los Angeles time).',
      more: 'Remove the link to post it on X, or schedule it for Mon, Dec 14, 9:30 AM or later.',
    });
    // The plan's count of posts with links (plans on): the plan's words, as for its posts.
    expect(leftOutReason('x', { kind: 'left_out', problem: 'allowance_used', until, planCount: true }, false, false, { timeZone: LA, now })).toEqual({
      reason: 'Your plan does not cover more X posts with links or images until Mon, Dec 14, 9:30 AM (Los Angeles time).',
      more: 'Remove the link to post it on X, or schedule it for Mon, Dec 14, 9:30 AM or later.',
    });
    expect(leftOutReason('x', { kind: 'left_out', problem: 'allowance_used', until: null, planCount: true }, false, false, { timeZone: LA, now }).reason).toBe("Your plan does not cover more X posts with links or images in this post's month.");
    expect(leftOutReason('x', { kind: 'left_out', problem: 'allowance_used', until: null, images: 'alone' })).toEqual({
      reason: "You used all your X posts with links or images for this post's month.",
      more: 'Post it on X without images, or choose a later time.',
    });
    expect(leftOutReason('x', { kind: 'left_out', problem: 'allowance_used', until, planCount: true, images: 'and_link' }, false, true, { timeZone: LA, now })).toEqual({
      reason: 'Your plan does not cover more X posts with links or images until Mon, Dec 14, 9:30 AM (Los Angeles time).',
      more: 'Remove the link and post it on X without images, or schedule it for Mon, Dec 14, 9:30 AM or later.',
    });
    // No zone yet (Register 11 Dec, 10): universal time, named.
    expect(leftOutReason('bluesky', { kind: 'left_out', problem: 'plan_used', until }, false, false, { timeZone: null, now }).reason).toBe('Your plan does not cover more posts until Mon, Dec 14, 5:30 PM (universal time).');
    // No day known: the post's own month, never "this month".
    expect(leftOutReason('bluesky', { kind: 'left_out', problem: 'plan_used', until: null }, false, false, { timeZone: LA, now })).toEqual({
      reason: "Your plan does not cover more posts in this post's month.",
      more: 'Choose a later time.',
    });
  });

  // ---- After the independent review (8 Dec) ---------------------------------------------------------------------

  it('a post the claim held waits for the person: the plan coming back leaves it, and Schedule again sends it once', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    // Connected while on Builder, then Free.
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'held at its time');
    await onPlans([[maya, 'free']]);
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    await onPlans([[maya, 'builder']]);
    // Its time passed: the plan coming back never sends it at a moment the person did not choose.
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(0);
    expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    // Try again: the same press as Schedule, with a new time.
    const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, post.draftId));
    const again = expectStatus(await maya.agent.post(`/api/drafts/${post.draftId}/schedule`).send({ revision: d!.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [x.id] }), 201);
    const fresh = (again.body.posts as Array<{ id: string; state: string }>).find((one) => one.state === 'scheduled')!;
    await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, fresh.id));
    expect((await Promise.all([publishPost(deps, fresh.id), publishPost(deps, fresh.id)])).sort()).toEqual(['posted', 'skipped']);
    expect(stand.posts.filter((one) => one.text === 'held at its time')).toHaveLength(1);
  });

  it("at the claim, the month is the post's own UTC month: 150 X posts the month before do not count", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'first of its month');
    const monthStart = new Date(Date.UTC(post.publishAt.getUTCFullYear(), post.publishAt.getUTCMonth(), 1));
    // The last millisecond of the month before.
    await seed(maya, x.id, 'x', 150, new Date(monthStart.getTime() - 1));
    expect(await publishPost(deps, post.id)).toBe('posted');
  });

  it("a reconnect while Schedule holds the account's row and then takes the plan's lock never deadlocks", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const connection = { account: { networkAccountId: 'did:plc:race', handle: 'race', name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null };
    const first = await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection);
    if (first.kind !== 'connected') throw new Error('not connected');
    // The order Schedule takes: the account's row shared, then (a moment later) the plan's lock. The reconnect starts
    // in between, so the old order (the plan's lock, then the row) is made to cross it.
    let reconnect: ReturnType<typeof saveConnection> | undefined;
    await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(socialAccounts).where(eq(socialAccounts.id, first.row.id)).for('share');
      reconnect = saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await lockPlan(tx, maya.accountId);
    });
    expect((await reconnect!).kind).toBe('connected');
  });

  it('two connects at once of the same new account at the limit: the second is a reconnect, never refused', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const connection = { account: { networkAccountId: 'did:plc:twice', handle: 'twice', name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null };
    const both = await Promise.all([1, 2].map(() => saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection)));
    expect(both.map((one) => one.kind)).toEqual(['connected', 'connected']);
  });

  it("moving a waiting post to another account is not counted against itself: Free at 15, Bluesky to Mastodon", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 14, at, { status: 'scheduled', stepMs: 60_000 });
    const made = await draft(maya, 'moving over');
    const scheduled = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }), 201);
    const postId = scheduled.body.posts[0].id as string;
    const moved = await maya.agent.patch(`/api/posts/${postId}`).send({ socialAccountId: masto });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  });

  it("the rail does not count twice a place where the draft already has its post", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 13, at, { stepMs: 60_000 });
    const made = await draft(maya, 'add to this post');
    expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }), 201);
    // 14 now; adding Mastodon makes 15, which fits, as Schedule itself says.
    const places = await check(maya, made.id, [{ socialAccountId: sky, text: 'add to this post' }, { socialAccountId: masto, text: 'add to this post' }], at);
    expect(places[1]).toMatchObject({ leftOut: null, planUses: { used: 15, of: 15 } });
    const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    const added = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: d!.revision, publishAt: at.toISOString(), socialAccountIds: [sky, masto] }), 201);
    expect(added.body.leftOut).toEqual([]);
  });

  it('after a smaller plan, a change to a waiting post is never refused for the plan: the posts past it wait; new words that add a link past the plan are still refused', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await account(maya, 'x', 'maya');
    const sky = await account(maya, 'bluesky', 'maya');
    const at = ahead(1, 10);
    const madeX = await draft(maya, 'on X before the downgrade');
    const onX = expectStatus(await maya.agent.post(`/api/drafts/${madeX.id}/schedule`).send({ revision: madeX.revision, publishAt: at.toISOString(), socialAccountIds: [x] }), 201).body.posts[0].id as string;
    await seed(maya, sky, 'bluesky', 20, at, { status: 'scheduled', stepMs: 60_000 });
    const madeSky = await draft(maya, 'the 21st');
    const onSky = expectStatus(await maya.agent.post(`/api/drafts/${madeSky.id}/schedule`).send({ revision: madeSky.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }), 201).body.posts[0].id as string;
    await onPlans([[maya, 'free']]);
    // Same month: an X post and the 21st Bluesky post both move, and wait for the plan (Free has no X, and 15 posts
    // elsewhere: this one is now the latest of 21).
    const movedX = await maya.agent.patch(`/api/posts/${onX}`).send({ ifSocialAccountId: x, publishAt: ahead(1, 12).toISOString() });
    expect(movedX.status, JSON.stringify(movedX.body)).toBe(200);
    expect(movedX.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan' });
    const movedSky = await maya.agent.patch(`/api/posts/${onSky}`).send({ ifSocialAccountId: sky, publishAt: ahead(1, 12).toISOString() });
    expect(movedSky.status, JSON.stringify(movedSky.body)).toBe(200);
    expect(movedSky.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan' });
    expect((await heldForPlan(maya)).filter((row) => row.network === 'bluesky').length).toBe(6);
    // New words that add a link, on Builder's 25 of 25 with links: still counted.
    await onPlans([[maya, 'builder']]);
    expect(await settleAs(maya)).toEqual({ released: 7, held: 0 });
    await seed(maya, x, 'x', 25, ahead(1, 11), { text: (i) => `link ${i} https://builtiz.com`, stepMs: 3_600_000 });
    const [dX] = await handle.db.select().from(drafts).where(eq(drafts.id, madeX.id));
    expect((await maya.agent.patch(`/api/drafts/${madeX.id}`).send({ title: '', text: 'now with https://builtiz.com', revision: dX!.revision })).status).toBe(200);
    const [dX2] = await handle.db.select().from(drafts).where(eq(drafts.id, madeX.id));
    const linked = await maya.agent.post(`/api/posts/${onX}/update`).send({ reviewed: [{ postId: onX, socialAccountId: x }], revision: dX2!.revision });
    expect(linked.status, JSON.stringify(linked.body)).toBe(400);
    expect(JSON.stringify(linked.body)).toContain('X posts with links or images');
    await onPlans([[maya, 'free']]);
    // Into another month that is full: moved, and it waits for the plan there.
    await seed(maya, sky, 'bluesky', 15, ahead(2, 10), { status: 'scheduled', stepMs: 60_000 });
    const across = await maya.agent.patch(`/api/posts/${onSky}`).send({ ifSocialAccountId: sky, publishAt: ahead(2, 12).toISOString() });
    expect(across.status, JSON.stringify(across.body)).toBe(200);
    expect(across.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan', publishAt: ahead(2, 12).toISOString() });
  });

  it('a reconnect does not count posts held for a plan among the posts that need a new time', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const connection = { account: { networkAccountId: 'did:plc:held', handle: 'held', name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null };
    const first = await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection);
    if (first.kind !== 'connected') throw new Error('not connected');
    await seed(maya, first.row.id, 'bluesky', 1, new Date(Date.now() - 3_600_000), { status: 'on_hold', problem: 'needs_plan' });
    await seed(maya, first.row.id, 'bluesky', 1, new Date(Date.now() - 3_600_000), { status: 'on_hold', problem: 'needs_reconnecting' });
    const again = await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection);
    expect(again).toMatchObject({ kind: 'connected', stillOnHold: 1 });
  });

  it('after Pro to Builder, new words that add a link past 25 are still refused, and with more than 150 X posts waiting an edit leaves the latest waiting for the plan', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'pro']]);
    const x = await account(maya, 'x', 'maya');
    const at = ahead(1, 28);
    await seed(maya, x, 'x', 100, at, { status: 'scheduled', stepMs: 3 * 3_600_000 });
    await seed(maya, x, 'x', 25, new Date(at.getTime() - 30 * 60_000), { text: (i) => `link ${i} https://builtiz.com`, stepMs: 3 * 3_600_000, status: 'scheduled' });
    const made = await draft(maya, 'plain words');
    const postId = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(at.getTime() - 3 * 86_400_000).toISOString(), socialAccountIds: [x] }), 201).body.posts[0].id as string;
    await onPlans([[maya, 'builder']]);
    const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    // New words without a link: never refused for the plan's count of posts.
    expect((await maya.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'other plain words', revision: d!.revision })).status).toBe(200);
    const [d2] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    expect((await maya.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: x }], revision: d2!.revision })).status).toBe(200);
    // With a link, past Builder's 25: refused, before the month's count is asked.
    const [d2b] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    expect((await maya.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'see https://builtiz.com', revision: d2b!.revision })).status).toBe(200);
    const [d3] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    const linked = await maya.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: x }], revision: d3!.revision });
    expect(linked.status, JSON.stringify(linked.body)).toBe(400);
    expect(JSON.stringify(linked.body)).toContain('X posts with links or images');
    // 30 more waiting, later than all: 156 on Builder's 150. The next edit is saved, and the latest 6 wait for the plan.
    const lateFrom = new Date(at.getTime() + 2 * 3_600_000);
    await seed(maya, x, 'x', 30, lateFrom, { status: 'scheduled', stepMs: 60_000 });
    const [d4] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    expect((await maya.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'plain again', revision: d4!.revision })).status).toBe(200);
    const [d5] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    const edited = await maya.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: x }], revision: d5!.revision });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ state: 'scheduled', text: 'plain again' });
    expect((await heldForPlan(maya)).map((row) => row.publishAt.toISOString())).toEqual([0, 1, 2, 3, 4, 5].map((i) => new Date(lateFrom.getTime() - i * 60_000).toISOString()));
  });

  it("a post held for a plan is not among an account's posts on hold, in the list or the reconnect email's count", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const sky = await account(maya, 'bluesky', 'maya', 'needs_reconnecting');
    await seed(maya, sky, 'bluesky', 1, ahead(), { status: 'on_hold', problem: 'needs_plan' });
    await seed(maya, sky, 'bluesky', 2, ahead(), { status: 'on_hold', problem: 'needs_reconnecting' });
    const listed = expectStatus(await maya.agent.get('/api/social-accounts'), 200).body.accounts as Array<{ id: string; onHold: number }>;
    expect(listed.find((one) => one.id === sky)?.onHold).toBe(2);
  });

  // ---- Found in the independent review of pull request 1 -------------------------------------------------------

  for (const waiting of ['on_hold', 'unconfirmed'] as const) {
  it(`Update post against a reconnect of a disconnected account with a post ${waiting === 'on_hold' ? 'on hold' : 'to check'} on the same draft never deadlocks: both finish`, async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const masto = await account(maya, 'mastodon', 'maya', 'disconnected');
    const made = await draft(maya, 'first words');
    const at = ahead();
    const reviewed = await handle.db.insert(posts).values([
      { accountId: maya.accountId, draftId: made.id, text: 'first words', publishAt: at, socialAccountId: sky, network: 'bluesky', status: 'scheduled' },
      waiting === 'on_hold'
        ? { accountId: maya.accountId, draftId: made.id, text: 'first words', publishAt: at, socialAccountId: masto, network: 'mastodon', status: 'on_hold' as const, problem: 'disconnected' }
        : // Its answer lost while the account could not be read: the reconnect asks Mastodon again.
          { accountId: maya.accountId, draftId: made.id, text: 'first words', publishAt: at, socialAccountId: masto, network: 'mastodon', status: 'unconfirmed' as const, problem: 'unclear', lastError: UNREADABLE },
    ]).returning({ postId: posts.id, socialAccountId: posts.socialAccountId });
    const saved = expectStatus(await maya.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'new words', revision: made.revision }), 200).body as { revision: number };
    const connection = { account: { networkAccountId: 'mastodon-maya', handle: 'maya', name: '', serverUrl: 'https://mastodon.example' }, secrets: { token: 'x' }, signInEndsAt: null };
    // The plan's lock is held, so the reconnect queues for it first, holding its account and posts on hold or to
    // check. Update post then waits for the reconnect. In the old lock order the reconnect would wait for the post
    // held by Update post, which itself waited for the plan.
    const blocker = await handle.pool.connect();
    let reconnect: ReturnType<typeof saveConnection> | undefined;
    let update: ReturnType<typeof updateDraftPosts> | undefined;
    try {
      await blocker.query('begin');
      const { rows: [owner] } = await blocker.query<{ pid: number }>('select pg_backend_pid() as pid');
      const plan = `plan:${maya.accountId}`;
      await blocker.query('select pg_advisory_xact_lock(hashtext($1))', [plan]);
      reconnect = saveConnection(handle.db, queue, networks, maya.accountId, 'mastodon', connection);
      reconnect.catch(() => undefined);
      let reconnectPid: number | undefined;
      await vi.waitFor(async () => {
        const { rows } = await handle.pool.query<{ pid: number }>(
          `select pid from pg_locks where locktype = 'advisory' and not granted and objsubid = 1
            and database = (select oid from pg_database where datname = current_database())
            and classid::bigint = ((hashtext($1)::bigint >> 32) & 4294967295)
            and objid::bigint = (hashtext($1)::bigint & 4294967295)
            and $2 = any(pg_blocking_pids(pid))`,
          [plan, owner!.pid],
        );
        expect(rows).toHaveLength(1);
        reconnectPid = rows[0]!.pid;
      }, { timeout: 4_000, interval: 25 });
      update = updateDraftPosts(handle.db, maya.accountId, made.id, saved.revision, reviewed, placeChecker(networks));
      update.catch(() => undefined);
      await vi.waitFor(async () => {
        const { rows } = await handle.pool.query<{ pid: number }>(
          `select pid from pg_stat_activity where datname = current_database()
            and $1 = any(pg_blocking_pids(pid))`,
          [reconnectPid],
        );
        expect(rows).toHaveLength(1);
      }, { timeout: 4_000, interval: 25 });
      await blocker.query('commit');
    } finally {
      await blocker.query('rollback').catch(() => undefined);
      blocker.release();
      await Promise.allSettled([reconnect, update]);
    }
    const [connected, updated] = await Promise.all([reconnect!, update!]);
    expect(connected.kind).toBe('connected');
    expect(updated.kind).toBe('done');
    const after = await handle.db.select().from(posts).where(eq(posts.draftId, made.id));
    expect(after.map((post) => [post.network, post.status, post.text, post.problem]).sort()).toEqual([
      ['bluesky', 'scheduled', 'new words', null],
      // The reconnect finished first: the post it scheduled again was waiting when Update post copied the words; the
      // post to check is asked of Mastodon again and keeps the words it was sent with.
      waiting === 'on_hold' ? ['mastodon', 'scheduled', 'new words', null] : ['mastodon', 'unconfirmed', 'first words', null],
    ]);
  });
  }

  it('on Free, an X post left waiting from a bigger plan: adding a link says X needs a plan; any other change is saved and the X posts then wait for the plan', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await account(maya, 'x', 'maya');
    const linked = await draft(maya, 'read https://builtiz.com');
    const plain = await draft(maya, 'no link yet');
    const at = ahead();
    const linkedPost = expectStatus(await maya.agent.post(`/api/drafts/${linked.id}/schedule`).send({ revision: linked.revision, publishAt: at.toISOString(), socialAccountIds: [x] }), 201).body.posts[0].id as string;
    const plainPost = expectStatus(await maya.agent.post(`/api/drafts/${plain.id}/schedule`).send({ revision: plain.revision, publishAt: new Date(at.getTime() + 3_600_000).toISOString(), socialAccountIds: [x] }), 201).body.posts[0].id as string;
    await onPlans([[maya, 'free']]);
    const edit = async (draftId: string, postId: string, text: string) => {
      const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, draftId));
      expectStatus(await maya.agent.patch(`/api/drafts/${draftId}`).send({ title: '', text, revision: d!.revision }), 200);
      const [d2] = await handle.db.select().from(drafts).where(eq(drafts.id, draftId));
      return maya.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: x }], revision: d2!.revision });
    };
    // Adding a link the post lacked: X needs a plan, never "used all your X posts with links".
    const added = await edit(plain.id, plainPost, 'now https://builtiz.com');
    expect(added.status, JSON.stringify(added.body)).toBe(400);
    expect(added.body.message).toBe('X needs a plan. The post was not changed. Post it on your other networks.');
    // New words, the same link: adds nothing to any count, so Free's 0 posts with links does not refuse it. The
    // change is saved, and the plan then covers what it covers: on Free no X post, so both wait for it.
    const edited = await edit(linked.id, linkedPost, 'please read https://builtiz.com');
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ text: 'please read https://builtiz.com', state: 'on_hold', problem: 'needs_plan' });
    expect((await heldForPlan(maya)).map((row) => row.id).sort()).toEqual([linkedPost, plainPost].sort());
    // Held for the plan, its words no longer change: the plan's own sentence.
    const again = await edit(linked.id, linkedPost, 'do read https://builtiz.com');
    expect(again.status, JSON.stringify(again.body)).toBe(409);
    expect(again.body.message).toBe('Your plan does not cover this post. Nothing was changed. Move it to drafts, or choose a plan.');
    // A new time still moves it, link and all; it stays waiting for the plan.
    const moved = await maya.agent.patch(`/api/posts/${linkedPost}`).send({ ifSocialAccountId: x, publishAt: new Date(at.getTime() + 60_000).toISOString() });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan' });
    expect((await handle.db.select().from(posts).where(eq(posts.id, linkedPost)))[0]!.text).toBe('please read https://builtiz.com');
  });

  it("after Builder to a plan with fewer links, a waiting post's words can change while it keeps its link", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'pro']]);
    const x = await account(maya, 'x', 'maya');
    const at = ahead(1, 20);
    await seed(maya, x, 'x', 40, new Date(at.getTime() - 86_400_000), { text: (i) => `link ${i} https://builtiz.com`, stepMs: 3 * 3_600_000, status: 'scheduled' });
    const made = await draft(maya, 'mine https://builtiz.com');
    const postId = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [x] }), 201).body.posts[0].id as string;
    await onPlans([[maya, 'builder']]);
    const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    expectStatus(await maya.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'still mine https://builtiz.com', revision: d!.revision }), 200);
    const [d2] = await handle.db.select().from(drafts).where(eq(drafts.id, made.id));
    expect((await maya.agent.post(`/api/posts/${postId}/update`).send({ reviewed: [{ postId, socialAccountId: x }], revision: d2!.revision })).status).toBe(200);
  });

  it("Post now counts the month of the database's clock, never the server's: a server clock in another month changes nothing", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    // 15 posts at the start of the UTC month Post now lands in, by the database clock (15 s from now).
    const [row] = (await handle.db.execute(sql`select date_trunc('month', (now() + interval '15 seconds') at time zone 'UTC') at time zone 'UTC' as at`)).rows as Array<{ at: Date }>;
    await seed(maya, sky, 'bluesky', 15, new Date(row!.at));
    const made = await draft(maya, 'sixteenth');
    // The API's own clock two months back, as at a month's edge where the two clocks disagree.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.now() - 62 * 86_400_000));
    try {
      const refused = await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, now: true, socialAccountIds: [sky] });
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect(refused.body.message).toContain('Your plan does not cover more posts');
    } finally {
      vi.useRealTimers();
    }
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, made.id))).toHaveLength(0);
  });

  describe('Post now while it waits for its turn, at the edge of a month or a day', { timeout: 60_000 }, () => {
    /** Post now's wait before it posts (`POST_NOW_SECONDS`), in the database's time. */
    const WAIT_MS = 15_000;
    /**
     * How long before the edge a crossing press starts. It must be waiting within this, and the lock is held for this and
     * a little more: well under the 5 seconds a press waits for one (`DEFAULT_LIMITS`). So posts are seeded before the
     * edge is set (`aroundEdge`), never between it and the press.
     */
    const CROSSES_IN_MS = 2_000;
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    /** The database's clock now: the one Post now reads. */
    const clockOf = (of: DbHandle) => async () => new Date((await of.pool.query<{ at: Date }>('select clock_timestamp() as at')).rows[0]!.at);
    const dbNow = () => clockOf(handle)();
    /** A time `days` from the edge `monthTurnsIn` is about to set, give or take seconds: for posts seeded first. */
    const aroundEdge = async (days: number, waitMs = WAIT_MS) => new Date((await dbNow()).getTime() + waitMs + days * DAY);

    /**
     * The instant a post pressed `ms` from now would be written at: the month's edge for a test. The person signed up at
     * that instant four years before (so 29 February has one too), and their months turn at it.
     */
    async function monthTurnsIn(person: TestPerson, ms: number, waitMs = WAIT_MS) {
      const edge = new Date((await dbNow()).getTime() + waitMs + ms);
      await signedUpAt(person, addMonths(edge, -48).toISOString());
      return edge;
    }

    const pressNow = (person: TestPerson, made: { id: string; revision: number }, socialAccountId: string) =>
      person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, now: true, socialAccountIds: [socialAccountId] }).then((response) => response);

    /** Presses Post now while other transactions hold these locks. Each is let go, in turn, once its step is done. */
    async function pressBehindLocks<T>(press: () => Promise<T>, waits: Array<[lock: string, whileWaiting: () => Promise<unknown>]>, now = dbNow) {
      const holders = await Promise.all(waits.map(() => handle.pool.connect()));
      let pressing: Promise<T> | undefined;
      try {
        for (const [index, [lock]] of waits.entries()) {
          await holders[index]!.query('begin');
          await holders[index]!.query('select pg_advisory_xact_lock(hashtext($1))', [lock]);
        }
        pressing = press();
        // A press that fails while the test still waits is reported by the test, not as an unhandled error.
        pressing.catch(() => undefined);
        let releasedAt = await now();
        for (const [index, [lock, whileWaiting]] of waits.entries()) {
          await vi.waitFor(async () => {
            const waiting = await handle.pool.query(
              `select 1 from pg_locks where locktype = 'advisory' and not granted
                and database = (select oid from pg_database where datname = current_database())
                and classid::bigint = ((hashtext($1)::bigint >> 32) & 4294967295)
                and objid::bigint = (hashtext($1)::bigint & 4294967295)`,
              [lock],
            );
            expect(waiting.rowCount, 'the press must wait for this lock before it is released').toBe(1);
          }, { timeout: 4_000, interval: 25 });
          await whileWaiting();
          releasedAt = await now();
          await holders[index]!.query('commit');
        }
        return { answer: await pressing, releasedAt };
      } finally {
        for (const holder of holders) {
          await holder.query('rollback').catch(() => undefined);
          holder.release();
        }
        // After a failed step the press still runs: it ends here, never in the next test.
        await pressing?.catch(() => undefined);
      }
    }
    const pressBehindLock = <T>(lock: string, press: () => Promise<T>, whileWaiting: () => Promise<unknown>, now = dbNow) => pressBehindLocks(press, [[lock, whileWaiting]], now);

    /** Holds until a post stamped now would be past `edge`. Fails if the press was not already waiting before it. */
    const pastEdge = (edge: Date, waitMs = WAIT_MS, now = dbNow) => async () => {
      expect((await now()).getTime() + waitMs, 'the press must be waiting before the edge').toBeLessThan(edge.getTime());
      while ((await now()).getTime() + waitMs <= edge.getTime() + 200) await sleep(50);
    };

    const postOf = async (draftId: string) => (await handle.db.select().from(posts).where(eq(posts.draftId, draftId)))[0];
    /** The person's live posts in the month that starts at `edge`. */
    const inNewMonth = async (person: TestPerson, edge: Date) =>
      (await handle.db.select({ id: posts.id }).from(posts).where(and(eq(posts.accountId, person.accountId), sql`${posts.publishAt} >= ${edge.toISOString()}::timestamptz`, sql`${posts.publishAt} < ${addMonths(edge, 1).toISOString()}::timestamptz`))).length;

    /** The check the app uses, with each time it counted at. */
    function watchedCheck() {
      const countedAt: number[] = [];
      const real = placeChecker(networks);
      const check: CheckPlace = async (tx, input) => {
        if (input.lock !== 'only') countedAt.push(input.publishAt.getTime());
        return real(tx, input);
      };
      return { countedAt, check };
    }

    /** `schedule` as Post now calls it, on accounts and with a check of the test's own. */
    const pressOn = (person: TestPerson, made: { id: string; revision: number }, socialAccountIds: string[], { check = placeChecker(networks), db = handle.db, by }: { check?: CheckPlace; db?: DbHandle['db']; by?: ScheduledBy } = {}) =>
      schedule(db, queue, person.accountId, made.id, { revision: made.revision, publishAt: 'now', socialAccountIds }, check, by);

    /** An Instagram account, written straight to the table: with X, the network that counts posts without a plan. */
    async function instagram(person: TestPerson, name: string) {
      expect(networks.connectors.instagram.beforeSchedule, 'Instagram counts its posts before Schedule').toBeDefined();
      const [row] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'instagram', networkAccountId: `instagram-${name}`, handle: name, status: 'connected' }).returning();
      return row!.id;
    }

    /** A draft with a photo, as Instagram needs. X counts it as a post with a link. */
    async function photoDraft(person: TestPerson, text: string) {
      const made = await draft(person, text);
      const file = await picture(person);
      await handle.db.update(media).set({ contentType: 'image/jpeg', width: 1080, height: 1080 }).where(eq(media.id, file));
      await handle.db.insert(draftMedia).values({ draftId: made.id, mediaId: file, position: 0 });
      return made;
    }

    /** An assistant that may post, and `by` as the post_now tool passes it: 5 minutes, the account's row locked first. */
    async function byAssistant(person: TestPerson, postNowSeconds = 300): Promise<ScheduledBy> {
      const clientId = `edge-${crypto.randomUUID()}`;
      await handle.db.insert(authOauthClients).values({ clientId, redirectUris: ['https://example.test/callback'] });
      const [assistant] = await handle.db.insert(assistants).values({ accountId: person.accountId, userId: person.userId, clientId, name: 'Claude', clientAddress: 'assistant.test', canPost: true }).returning();
      return {
        assistantId: assistant!.id,
        postNowSeconds,
        async beforeWrite(tx) {
          await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, person.accountId)).for('no key update');
          return undefined;
        },
        afterWrite: async () => undefined,
      };
    }

    // ---- The month: counted in the one the post goes out in -----------------------------------------------------

    it('a wait for the plan lock that crosses into a full new month is refused, and writes nothing', async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const made = await draft(maya, 'pressed just before my month turns');
      // The new month is full already: 15 posts approved for it, a day apart.
      await seed(maya, sky, 'bluesky', 15, await aroundEdge(20), { status: 'scheduled', stepMs: DAY });
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      const { answer } = await pressBehindLock(`plan:${maya.accountId}`, () => pressNow(maya, made, sky), pastEdge(edge));
      expect.soft(answer.status, JSON.stringify(answer.body)).toBe(400);
      expect.soft(answer.body.message).toContain('Your plan does not cover more posts');
      expect.soft(await postOf(made.id)).toBeUndefined();
      expect.soft(await inNewMonth(maya, edge), "the new month's posts, of 15").toBe(15);
      // Once the others went, the last of the 15 approved posts still has its place at the claim.
      const later = await handle.db.select().from(posts).where(and(eq(posts.accountId, maya.accountId), eq(posts.status, 'scheduled'))).orderBy(sql`${posts.publishAt} desc`);
      await handle.db.update(posts).set({ status: 'posted' }).where(and(eq(posts.accountId, maya.accountId), sql`${posts.id} <> ${later[0]!.id}`));
      expect.soft(await handle.db.transaction((tx) => deps.holdFor!(tx, later[0]!)), 'an approved post held for the plan').toBeUndefined();
    });

    it("the same wait at the end of a paid period never puts a 151st X post in the next one", async () => {
      const maya = await api.person();
      await onPlans([[maya, undefined]]);
      const x = await account(maya, 'x', 'maya_builds');
      const made = await draft(maya, 'pressed just before my period ends');
      await seed(maya, x, 'x', 150, await aroundEdge(20), { status: 'scheduled', stepMs: 2 * 3_600_000 });
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      await subscribe(maya, { startsAt: addMonths(edge, -1), endsAt: edge });
      const { answer } = await pressBehindLock(`plan:${maya.accountId}`, () => pressNow(maya, made, x), pastEdge(edge));
      expect.soft(answer.status, JSON.stringify(answer.body)).toBe(400);
      expect.soft(await postOf(made.id)).toBeUndefined();
      expect.soft(answer.body.message).toContain(`Your plan does not cover more X posts from ${dayTime(edge, null)} to `);
      expect.soft(await inNewMonth(maya, edge)).toBe(150);
    });

    it("the same wait with no plan, on the X account's own lock, never makes a 26th X post with a link", async () => {
      const maya = await api.person();
      const x = await account(maya, 'x', 'maya_builds');
      const made = await draft(maya, 'pressed just before my month turns https://builtiz.com');
      await seed(maya, x, 'x', 25, await aroundEdge(26), { status: 'scheduled', stepMs: DAY, text: (i) => `link ${i} https://builtiz.com` });
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      const { answer } = await pressBehindLock(`schedule-check:${x}`, () => pressNow(maya, made, x), pastEdge(edge));
      expect.soft(answer.status, JSON.stringify(answer.body)).toBe(400);
      expect.soft(await postOf(made.id)).toBeUndefined();
      expect.soft(answer.body.message).toContain(`You have no X posts with links or images left from ${dayTime(edge, null)} to `);
      expect.soft(await inNewMonth(maya, edge)).toBe(25);
    });

    // `schedule` as the post_now tool calls it, with the assistant's own wait. The tool itself: assistant-posting.test.ts.
    it("the same wait with an assistant's 5 minutes, on two accounts, puts neither post in a full new month", async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const places = [await account(maya, 'bluesky', 'maya'), await account(maya, 'mastodon', 'maya')];
      const by = await byAssistant(maya);
      const made = await draft(maya, 'posted by an assistant just before my month turns');
      await seed(maya, places[0]!, 'bluesky', 15, await aroundEdge(20, 300_000), { status: 'scheduled', stepMs: DAY });
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS, 300_000);
      const { answer } = await pressBehindLock(`plan:${maya.accountId}`, () => pressOn(maya, made, places, { by }), pastEdge(edge, 300_000));
      expect.soft(answer).toMatchObject({ kind: 'refused', reason: expect.stringContaining(`Your plan does not cover more posts from ${dayTime(edge, null)} to `) });
      expect.soft(await postOf(made.id)).toBeUndefined();
      expect.soft(await inNewMonth(maya, edge)).toBe(15);
    });

    it("an assistant's wait into a month with room writes both posts at one time, with the whole 5 minutes to undo", async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const places = [await account(maya, 'bluesky', 'maya'), await account(maya, 'mastodon', 'maya')];
      const by = await byAssistant(maya);
      const made = await draft(maya, 'room on both sides, from an assistant');
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS, 300_000);
      const { answer, releasedAt } = await pressBehindLock(`plan:${maya.accountId}`, () => pressOn(maya, made, places, { by }), pastEdge(edge, 300_000));
      expect(answer.kind).toBe('created');
      const written = await handle.db.select().from(posts).where(eq(posts.draftId, made.id));
      expect(written).toHaveLength(2);
      expect(new Set(written.map((post) => post.publishAt.getTime())).size).toBe(1);
      expect(written[0]!.publishAt.getTime() - releasedAt.getTime()).toBeGreaterThanOrEqual(300_000);
    });

    it('a wait that crosses the edge with room in both months writes one post and one job, in the new month, with the whole Undo window', async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const made = await draft(maya, 'room on both sides');
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      const { answer, releasedAt } = await pressBehindLock(`plan:${maya.accountId}`, () => pressNow(maya, made, sky), pastEdge(edge));
      expectStatus(answer, 201);
      expect(answer.body.posts).toHaveLength(1);
      const at = (await postOf(made.id))!.publishAt;
      const jobs = await queuedJobs(handle, 'publish-post', answer.body.posts[0].id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.startAfter.getTime()).toBe(at.getTime());
      expect(at.getTime()).toBeGreaterThan(edge.getTime());
      expect(at.getTime() - releasedAt.getTime()).toBeGreaterThanOrEqual(WAIT_MS);
    });

    it('a wait that crosses from a full month into an empty one goes, in the new month, with the whole Undo window', async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const made = await draft(maya, 'the old month is full');
      await seed(maya, sky, 'bluesky', 15, await aroundEdge(-1), { stepMs: 3_600_000 });
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      const { answer, releasedAt } = await pressBehindLock(`plan:${maya.accountId}`, () => pressNow(maya, made, sky), pastEdge(edge));
      expectStatus(answer, 201);
      const at = (await postOf(made.id))!.publishAt.getTime();
      expect(at).toBeGreaterThan(edge.getTime());
      expect(at - releasedAt.getTime()).toBeGreaterThanOrEqual(WAIT_MS);
    });

    for (const { what, network, plan } of [
      { what: 'a post off X on Builder', network: 'bluesky', plan: 'builder' },
      { what: 'an X post without a link, with no plan', network: 'x', plan: undefined },
    ] as const) {
      it(`a wait that crosses the edge keeps the whole Undo window where no count goes by the month: ${what}`, async () => {
        const maya = await api.person();
        if (plan) await onPlans([[maya, plan]]);
        const place = await account(maya, network, 'maya');
        const made = await draft(maya, 'nothing counts me by the month');
        const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
        const { answer, releasedAt } = await pressBehindLock(plan ? `plan:${maya.accountId}` : `schedule-check:${place}`, () => pressNow(maya, made, place), pastEdge(edge));
        expectStatus(answer, 201);
        const at = (await postOf(made.id))!.publishAt.getTime();
        expect(at).toBeGreaterThanOrEqual(releasedAt.getTime() + WAIT_MS);
        expect(at).toBeGreaterThan(edge.getTime());
      });
    }

    it('a wait inside one month still gives the whole Undo window, counted from the end of the wait', async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const made = await draft(maya, 'no edge near');
      await monthTurnsIn(maya, 10 * DAY);
      const { answer, releasedAt } = await pressBehindLock(`plan:${maya.accountId}`, () => pressNow(maya, made, sky), () => sleep(1_000));
      expectStatus(answer, 201);
      expect((await postOf(made.id))!.publishAt.getTime()).toBeGreaterThanOrEqual(releasedAt.getTime() + WAIT_MS);
    });

    it('with no wait, each side of the edge is counted in its own month', async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      // Before the edge: the new month is full, and the post goes in the one that is ending.
      const before = await draft(maya, 'before the edge');
      const ahead = await monthTurnsIn(maya, 30_000);
      await seed(maya, sky, 'bluesky', 15, new Date(ahead.getTime() + 20 * DAY), { status: 'scheduled', stepMs: DAY });
      expectStatus(await pressNow(maya, before, sky), 201);
      expect((await postOf(before.id))!.publishAt.getTime()).toBeLessThan(ahead.getTime());
      // Past the edge: the same full month refuses it, and nothing is written.
      const after = await draft(maya, 'past the edge');
      await monthTurnsIn(maya, -5_000);
      const refused = expectStatus(await pressNow(maya, after, sky), 400);
      expect(refused.body.message).toContain('Your plan does not cover more posts');
      expect(await postOf(after.id)).toBeUndefined();
    });

    // ---- The day: midnight UTC, by a database clock that runs ahead ----------------------------------------------

    /**
     * Runs `press` just before midnight UTC. The handle it gets reads a `clock_timestamp()` that runs ahead: its
     * connections look in the test's schema before Postgres's own. No other connection sees it.
     */
    async function justBeforeMidnight<T>(prepare: (midnight: Date) => Promise<void>, run: (late: DbHandle, midnight: Date) => Promise<T>) {
      const now = await dbNow();
      const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
      await handle.pool.query('drop schema if exists clock_ahead cascade');
      await handle.pool.query('create schema clock_ahead');
      const url = new URL(testDatabaseUrl());
      url.searchParams.set('options', '-c search_path=clock_ahead,pg_catalog,public');
      const late = createDb(url.toString(), 3);
      try {
        await prepare(midnight);
        const ahead = Math.round(midnight.getTime() - WAIT_MS - CROSSES_IN_MS - (await dbNow()).getTime());
        await handle.pool.query(`create function clock_ahead.clock_timestamp() returns timestamptz language sql volatile as $$ select pg_catalog.clock_timestamp() + interval '${ahead} milliseconds' $$`);
        return await run(late, midnight);
      } finally {
        await late.pool.end();
        await handle.pool.query('drop schema clock_ahead cascade');
      }
    }

    it("a wait that crosses midnight UTC into a full day never passes X's daily cap, and writes nothing", async () => {
      const maya = await api.person();
      await signedUpAt(maya, new Date(Date.now() - 10 * DAY).toISOString());
      const x = await account(maya, 'x', 'maya_builds');
      const made = await draft(maya, 'pressed just before midnight');
      await justBeforeMidnight(async (midnight) => {
        // A new X account posts at most 10 times a day: the day that starts is full already.
        await seed(maya, x, 'x', 10, new Date(midnight.getTime() + 12 * 3_600_000), { status: 'scheduled', stepMs: 3_600_000 });
      }, async (late, midnight) => {
        const { answer } = await pressBehindLock(`schedule-check:${x}`, () => pressOn(maya, made, [x], { db: late.db }), pastEdge(midnight, WAIT_MS, clockOf(late)), clockOf(late));
        expect(answer).toMatchObject({ kind: 'refused', reason: expect.stringContaining('no posts left today') });
        expect(await postOf(made.id)).toBeUndefined();
      });
    });

    it('a wait that crosses midnight UTC from a full day into an empty one goes, with the whole Undo window', async () => {
      const maya = await api.person();
      await signedUpAt(maya, new Date(Date.now() - 10 * DAY).toISOString());
      const x = await account(maya, 'x', 'maya_builds');
      const made = await draft(maya, 'the old day is full');
      await justBeforeMidnight(async (midnight) => {
        await seed(maya, x, 'x', 10, new Date(midnight.getTime() - 3_600_000), { stepMs: 60_000 });
      }, async (late, midnight) => {
        const { answer, releasedAt } = await pressBehindLock(`schedule-check:${x}`, () => pressOn(maya, made, [x], { db: late.db }), pastEdge(midnight, WAIT_MS, clockOf(late)), clockOf(late));
        expect(answer.kind).toBe('created');
        const at = (await postOf(made.id))!.publishAt.getTime();
        expect(at).toBeGreaterThan(midnight.getTime());
        expect(at - releasedAt.getTime()).toBeGreaterThanOrEqual(WAIT_MS);
      });
    });

    // ---- No plan: each counted account has a lock of its own ------------------------------------------------------

    it('with no plan, waits for three accounts in turn across the edge: one time, the one counted, and the whole Undo window', async () => {
      const maya = await api.person();
      const places = [await account(maya, 'x', 'maya_builds'), await instagram(maya, 'maya'), await instagram(maya, 'maya.builds')];
      const made = await photoDraft(maya, 'three accounts, three locks');
      const { countedAt, check } = watchedCheck();
      const edge = await monthTurnsIn(maya, CROSSES_IN_MS);
      const ordered = [...places].sort();
      const { answer, releasedAt } = await pressBehindLocks(() => pressOn(maya, made, places, { check }), [
        [`schedule-check:${ordered[0]!}`, pastEdge(edge)],
        [`schedule-check:${ordered[1]!}`, () => sleep(1_000)],
        [`schedule-check:${ordered[2]!}`, () => sleep(1_000)],
      ]);
      expect(answer.kind).toBe('created');
      const written = (await handle.db.select().from(posts).where(eq(posts.draftId, made.id))).map((post) => post.publishAt.getTime());
      expect(written).toHaveLength(3);
      expect.soft(countedAt, 'every post is written at the time its account was counted at').toEqual(written);
      expect.soft(new Set(written).size).toBe(1);
      expect.soft(written[0]! - releasedAt.getTime(), 'ms to undo after the last wait').toBeGreaterThanOrEqual(WAIT_MS);
    });

    it("Instagram counts the rolling window at the time Post now would be written after the wait", async () => {
      const maya = await api.person();
      const insta = await instagram(maya, 'maya');
      const made = await photoDraft(maya, 'the fifty-first');
      // Fifty posts, 10 minutes apart. The first goes out after the press starts to wait, and before the wait ends.
      const seedFirst = await dbNow();
      await seed(maya, insta, 'instagram', 50, new Date(seedFirst.getTime() + 49 * 600_000), { status: 'scheduled', stepMs: 600_000 });
      const first = new Date((await dbNow()).getTime() + WAIT_MS + CROSSES_IN_MS);
      await handle.db.update(posts).set({
        publishAt: sql`${posts.publishAt} + (${first.getTime() - seedFirst.getTime()} * interval '1 millisecond')`,
      }).where(eq(posts.socialAccountId, insta));
      const { answer } = await pressBehindLock(`schedule-check:${insta}`, () => pressOn(maya, made, [insta]), pastEdge(first));
      expect.soft(answer).toMatchObject({ kind: 'refused', reason: expect.stringContaining('This Instagram account has no posts left today') });
      expect.soft(await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.socialAccountId, insta))).toHaveLength(50);
      expect.soft(await postOf(made.id)).toBeUndefined();
    });

    // ---- The locks: their order, and a wait that ends in nothing --------------------------------------------------

    /** Which of these locks the transaction that waits for one already holds. */
    async function heldWhileWaiting(names: string[]) {
      const result = await handle.pool.query<{ name: string }>(
        `select name from unnest($1::text[]) with ordinality as t(name, position)
          where exists (
            select 1 from pg_locks held
             where held.locktype = 'advisory' and held.granted
               and held.database = (select oid from pg_database where datname = current_database())
               and held.classid::bigint = ((hashtext(name)::bigint >> 32) & 4294967295)
               and held.objid::bigint = (hashtext(name)::bigint & 4294967295)
               and held.pid in (select pid from pg_locks where locktype = 'advisory' and not granted and database = held.database))
          order by position`,
        [names],
      );
      return result.rows.map((row) => row.name);
    }

    for (const mode of ['Schedule', 'Post now'] as const) {
      it(`${mode} on two drafts with opposite destination orders takes the same locks first, and keeps the chosen order`, async () => {
        const maya = await api.person();
        const ascending = [await instagram(maya, 'maya'), await instagram(maya, 'maya.builds')].sort();
        const descending = [...ascending].reverse();
        const first = await photoDraft(maya, 'first draft');
        const second = await photoDraft(maya, 'second draft');
        const publishAt = mode === 'Post now' ? 'now' : new Date(Date.now() + 3_600_000);
        const keys = ascending.map(id => `schedule-check:${id}`);
        const press = (made: typeof first, socialAccountIds: string[]) =>
          schedule(handle.db, queue, maya.accountId, made.id, { revision: made.revision, publishAt, socialAccountIds }, placeChecker(networks));
        const blocker = await handle.pool.connect();
        let pressing: Array<ReturnType<typeof press>> = [];
        try {
          await blocker.query('begin');
          await blocker.query('select pg_advisory_xact_lock(hashtext($1))', [keys[0]]);
          pressing = [press(first, ascending), press(second, descending)];
          pressing.forEach(pending => pending.catch(() => undefined));
          // Both presses must queue for the first key. Neither may claim the second key while waiting:
          // the first press would need it after the blocking transaction releases the first key.
          await vi.waitFor(async () => {
            const { rows } = await handle.pool.query<{ waiting: number }>(
              `select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted
                and database = (select oid from pg_database where datname = current_database())
                and classid::bigint = ((hashtext($1)::bigint >> 32) & 4294967295)
                and objid::bigint = (hashtext($1)::bigint & 4294967295)`,
              [keys[0]],
            );
            expect(rows[0]!.waiting).toBe(2);
          }, { timeout: 4_000, interval: 25 });
          expect(await heldWhileWaiting(keys)).toEqual([]);
          await blocker.query('commit');
          const answers = await Promise.all(pressing);
          for (const [index, answer] of answers.entries()) {
            expect(answer.kind).toBe('created');
            if (answer.kind !== 'created') throw new Error('The press did not schedule.');
            expect(answer.leftOut).toEqual([]);
            const destinations = answer.written.map(id => answer.posts.find(post => post.id === id)?.socialAccount?.id);
            expect(destinations).toEqual(index === 0 ? ascending : descending);
          }
        } finally {
          await blocker.query('rollback').catch(() => undefined);
          blocker.release();
          await Promise.allSettled(pressing);
        }
      });

      it(`${mode} allocates the last plan post in the caller's order regardless of lock order`, async () => {
        const maya = await api.person();
        const now = await dbNow();
        await onPlans([[maya, 'free']], new Date(now.getTime() - 2 * DAY).toISOString());
        const sky = await account(maya, 'bluesky', 'maya');
        const chosen = [sky, await account(maya, 'mastodon', 'maya')].sort().reverse();
        const at = new Date(now.getTime() + (mode === 'Post now' ? WAIT_MS : 3_600_000));
        await seed(maya, sky, 'bluesky', 14, at);
        const made = await draft(maya, 'the final plan post');
        const answer = await schedule(handle.db, queue, maya.accountId, made.id, {
          revision: made.revision, publishAt: mode === 'Post now' ? 'now' : at, socialAccountIds: chosen,
        }, placeChecker(networks));
        expect(answer).toMatchObject({
          kind: 'created',
          posts: [{ socialAccount: { id: chosen[0] } }],
          leftOut: [{ socialAccountId: chosen[1], problem: 'plan_used' }],
        });
      });
    }

    it("takes the plan's lock, then the account's: never the other way round", async () => {
      const maya = await api.person();
      await onPlans([[maya, 'builder']]);
      const x = await account(maya, 'x', 'maya_builds');
      const made = await draft(maya, 'one order');
      const plan = `plan:${maya.accountId}`;
      const own = `schedule-check:${x}`;
      const held: string[][] = [];
      const look = async () => void held.push(await heldWhileWaiting([plan, own]));
      const { answer } = await pressBehindLocks(() => pressNow(maya, made, x), [[plan, look], [own, look]]);
      expectStatus(answer, 201);
      expect(held).toEqual([[], [plan]]);
    });

    it("an assistant's press holds no lock on the plan while it waits for the account's row, so it never crosses a deletion of the account", async () => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const by = await byAssistant(maya);
      const made = await draft(maya, 'pressed while the account is being deleted');
      // As delete-account.ts: the account's row, then the plan's lock.
      const client = await handle.pool.connect();
      let pressing: ReturnType<typeof pressOn> | undefined;
      try {
        await client.query('begin');
        await client.query("set local lock_timeout = '500ms'");
        await client.query('select id from accounts where id = $1 for update', [maya.accountId]);
        pressing = pressOn(maya, made, [sky], { by });
        pressing.catch(() => undefined);
        await vi.waitFor(async () => {
          const { rows } = await handle.pool.query<{ waiting: number }>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
          expect(rows[0]!.waiting).toBe(1);
        }, { timeout: 4_000, interval: 25 });
        await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
        await client.query('commit');
        expect((await pressing).kind).toBe('created');
      } finally {
        await client.query('rollback').catch(() => undefined);
        client.release();
        await pressing?.catch(() => undefined);
      }
    });

    it.each(['person', 'assistant'] as const)("%s's press takes the account lock before the draft and plan and refuses a confirmed deletion", async (mode) => {
      const maya = await api.person();
      await onPlans([[maya, 'free']]);
      const sky = await account(maya, 'bluesky', 'maya');
      const by = mode === 'assistant' ? await byAssistant(maya) : undefined;
      const made = await draft(maya, 'pressed while the account is being deleted');
      const client = await handle.pool.connect();
      let pressing: ReturnType<typeof pressOn> | undefined;
      try {
        await client.query('begin');
        await client.query("set local lock_timeout = '500ms'");
        await client.query('select id from accounts where id = $1 for update', [maya.accountId]);
        pressing = pressOn(maya, made, [sky], { by });
        pressing.catch(() => undefined);
        await vi.waitFor(async () => {
          const { rows } = await handle.pool.query<{ waiting: number }>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
          expect(rows[0]!.waiting).toBe(1);
        }, { timeout: 4_000, interval: 25 });
        // A cascade must be able to lock the draft as well as the plan while a press waits for the account.
        await client.query('select id from drafts where id = $1 for update', [made.id]);
        await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
        await client.query('update accounts set deletion_requested_at = clock_timestamp() where id = $1', [maya.accountId]);
        await client.query('commit');
        expect(await pressing).toMatchObject({ kind: 'refused', reason: 'Posting is paused because you asked to delete your account.' });
        expect(await postOf(made.id)).toBeUndefined();
      } finally {
        await client.query('rollback').catch(() => undefined);
        client.release();
        await pressing?.catch(() => undefined);
      }
    });

    it('a press that waits too long for its second account writes nothing, and goes when pressed again', async () => {
      const maya = await api.person();
      const places = [await instagram(maya, 'maya'), await instagram(maya, 'maya.builds')].sort();
      const made = await photoDraft(maya, 'too long a wait');
      const impatient = createDb(testDatabaseUrl(), 2, undefined, { lockTimeoutMs: 300 });
      try {
        const { answer } = await pressBehindLock(`schedule-check:${places[1]!}`, () => pressOn(maya, made, places, { db: impatient.db }).catch((error: { cause?: { code?: string } }) => error.cause?.code), () => sleep(800));
        expect(answer, "Postgres's code for a lock held too long").toBe('55P03');
      } finally {
        await impatient.pool.end();
      }
      expect(await postOf(made.id)).toBeUndefined();
      expect((await handle.pool.query("select 1 from pgboss.job where name = 'publish-post'")).rowCount).toBe(0);
      expect((await pressOn(maya, made, places)).kind).toBe('created');
    });
  });

  it("a failed post a late success could still post counts on Free, so a late success never makes a 16th", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']]);
    const sky = await account(maya, 'bluesky', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 14, at, { stepMs: 60_000 });
    await seed(maya, sky, 'bluesky', 1, at, { status: 'failed', text: () => 'maybe up' });
    const [failed] = await handle.db.select().from(posts).where(and(eq(posts.socialAccountId, sky), eq(posts.text, 'maybe up')));
    // Armed a minute ago, with no answer yet: a late "posted" can still come.
    await handle.db.insert(publishAttempts).values({ postId: failed!.id, phase: 'sending', armedAt: sql`now() - interval '1 minute'` });
    const made = await draft(maya, 'one more');
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'one more' }], at))[0]).toMatchObject({ leftOut: { problem: 'plan_used' } });
    // Once no late outcome can come (armed past the window), the failed post no longer counts.
    await handle.db.update(publishAttempts).set({ armedAt: sql`now() - interval '1 hour'` }).where(eq(publishAttempts.postId, failed!.id));
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'one more' }], at))[0]).toMatchObject({ leftOut: null, planUses: { used: 15, of: 15 } });
  });

  for (const step of ['limited', 'not_sent'] as const) {
    it(`a claim after ${step === 'limited' ? 'limited' : 'not sent'}, held for the plan at its retry, is scheduled again and sent once`, async () => {
      const maya = await api.person();
      await onPlans([[maya, 'builder']]);
      const x = await connectedX(maya);
      const post = await dueOnX(maya, x.id, `try after ${step}`);
      if (step === 'limited') {
        stand.next('limited');
        expect(await publishPost(deps, post.id)).toBe('limited');
        expect(stand.creates).toBe(1);
      } else {
        // X answers a failure before sending as unknown (it is checked), so the "not sent" try is written as the
        // publisher records one: claimed, sent nothing, back to scheduled with a wait.
        await handle.db.insert(publishAttempts).values({ postId: post.id, phase: 'done', outcome: 'not_sent', armedAt: sql`now()` });
        await handle.db.update(posts).set({ attempts: 1, notBefore: sql`now() + interval '1 minute'` }).where(eq(posts.id, post.id));
      }
      expect(stand.posts).toHaveLength(0);
      const creates = stand.creates;
      // The retry is due; meanwhile the plan became Free, so the claim holds it, with nothing sent.
      await handle.db.update(posts).set({ notBefore: null, publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, post.id));
      await onPlans([[maya, 'free']]);
      expect(await publishPost(deps, post.id)).toBe('on_hold');
      expect(stand.creates).toBe(creates);
      // The plan back, Schedule again replaces the held post (its tries sent nothing) and sends it once.
      await onPlans([[maya, 'builder']]);
      const [d] = await handle.db.select().from(drafts).where(eq(drafts.id, post.draftId));
      const again = expectStatus(await maya.agent.post(`/api/drafts/${post.draftId}/schedule`).send({ revision: d!.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [x.id] }), 201);
      const fresh = (again.body.posts as Array<{ id: string; state: string }>).find((one) => one.state === 'scheduled')!;
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, fresh.id));
      expect((await Promise.all([publishPost(deps, fresh.id), publishPost(deps, fresh.id)])).sort()).toEqual(['posted', 'skipped']);
      expect(stand.posts.filter((one) => one.text === `try after ${step}`)).toHaveLength(1);
      expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]!.status).toBe('canceled');
    });
  }

  it("Schedule and the claim of the plan's last X post at the same moment: the claim's post goes once, the new post is refused", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await connectedX(maya);
    const due = await dueOnX(maya, x.id, 'the last one');
    await seed(maya, x.id, 'x', 149, due.publishAt);
    const made = await draft(maya, 'one too many');
    // The same UTC month as the due post: a minute ahead of it, unless that crosses into the next month.
    const at = new Date(Math.max(Date.now() + 120_000, due.publishAt.getTime() + 60_000));
    const sameMonth = at.getUTCMonth() === due.publishAt.getUTCMonth();
    const [claimed, scheduled] = await Promise.all([
      publishPost(deps, due.id),
      maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [x.id] }),
    ]);
    expect(claimed).toBe('posted');
    expect(stand.posts.filter((one) => one.text === 'the last one')).toHaveLength(1);
    if (sameMonth) {
      // Either order: the claim counted first (150 went), or Schedule counted the waiting post (149 + 1): no room.
      expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(400);
      expect(await handle.db.select().from(posts).where(eq(posts.draftId, made.id))).toHaveLength(0);
    } else {
      // In the month's last minutes the new post lands in the next month, which has room.
      expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(201);
    }
  });

  it('with BILLING off, end to end: no plan counts, no refusal and no plan words, from connect to the claim', async () => {
    // As beforeEach leaves it: billing off, and the claim asks nothing.
    expect(networks.billing).toBeUndefined();
    expect(deps.holdFor).toBeUndefined();
    const maya = await api.person();
    // Connects past every plan's accounts on a network.
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const connection = { account: { networkAccountId: `did:plc:${name}`, handle: name, name: '', serverUrl: 'https://bsky.social' }, secrets: { pass: 'x' }, signInEndsAt: null };
      expect((await saveConnection(handle.db, queue, networks, maya.accountId, 'bluesky', connection)).kind).toBe('connected');
    }
    // X connects as on any plan with X, and its post goes at its time.
    const x = await connectedX(maya);
    const sky = await account(maya, 'bluesky', 'maya');
    const at = ahead();
    await seed(maya, sky, 'bluesky', 40, at, { stepMs: 60_000 });
    const made = await draft(maya, 'forty-first');
    expect(await check(maya, made.id, [{ socialAccountId: sky, text: 'forty-first' }], at)).toEqual([{ socialAccountId: sky, leftOut: null, uses: null }]);
    expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [sky] }), 201);
    const post = await dueOnX(maya, x.id, 'no plan asked');
    await seed(maya, x.id, 'x', 300, post.publishAt);
    expect(await publishPost(deps, post.id)).toBe('posted');
  });

  it('the plan coming back leaves a hold whose time passed with its plan reason, also on an account that needs reconnecting', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'builder']]);
    const x = await account(maya, 'x', 'maya', 'needs_reconnecting');
    await seed(maya, x, 'x', 1, new Date(Date.now() - 3_600_000), { status: 'on_hold', problem: 'needs_plan', text: () => 'passed' });
    await seed(maya, x, 'x', 1, ahead(), { status: 'on_hold', problem: 'needs_plan', text: () => 'ahead' });
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(0);
    const rows = await handle.db.select().from(posts).where(eq(posts.socialAccountId, x));
    expect(Object.fromEntries(rows.map((row) => [row.text, row.problem]))).toEqual({ passed: 'needs_plan', ahead: 'needs_reconnecting' });
  });

  // ---- Each person's own month (Launch 1b, Register 11 Dec 2026, 8 and 10 to 12) ----------------------------------

  const LA = 'America/Los_Angeles';
  const DAY = 86_400_000;

  /** The first edge of the months from `anchor` that is at least `days` ahead: a month boundary to test on either side. */
  const edgeAhead = (anchor: string, days = 40) => {
    const from = new Date(anchor);
    let n = 0;
    while (addMonths(from, n).getTime() < Date.now() + days * DAY) n += 1;
    return { start: addMonths(from, n - 1), edge: addMonths(from, n), next: addMonths(from, n + 1) };
  };

  /** A subscription row as the billing job writes it, in the sandbox's world. */
  async function subscribe(person: TestPerson, values: { plan?: 'builder' | 'pro'; interval?: 'month' | 'year'; status?: 'active' | 'past_due' | 'paused' | 'canceled'; startsAt?: Date | null; endsAt?: Date | null; stoppedAt?: Date | null; updatedAt?: Date; pastDueSince?: Date }) {
    const id = `sub_${Array.from({ length: 26 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('')}`;
    await handle.db.insert(subscriptions).values({
      accountId: person.accountId,
      provider: 'paddle',
      providerEnv: 'sandbox',
      providerSubscriptionId: id,
      providerCustomerId: 'ctm_01hv8x2p0000000000000000aa',
      plan: values.plan ?? 'builder',
      billingInterval: values.interval ?? 'month',
      status: values.status ?? 'active',
      currentPeriodStartsAt: values.startsAt === undefined ? null : values.startsAt,
      currentPeriodEndsAt: values.endsAt === undefined ? null : values.endsAt,
      stoppedAt: values.stoppedAt ?? null,
      pastDueSince: values.pastDueSince ?? null,
      providerUpdatedAt: values.updatedAt ?? new Date(),
    });
    return id;
  }

  async function inZone(person: TestPerson, zone: string) {
    await handle.db.execute(sql`update accounts set time_zone = ${zone} where id = ${person.accountId}::uuid`);
  }

  it("Free, signed up on the 14th at 3:32 PM: the 16th post 1 ms before the 14th is refused, on the 14th it fits; the words name the day in the person's zone", async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']], '2026-01-14T23:32:00.000Z');
    await inZone(maya, LA);
    const sky = await account(maya, 'bluesky', 'maya');
    const { start, edge } = edgeAhead('2026-01-14T23:32:00.000Z');
    await seed(maya, sky, 'bluesky', 15, new Date(start.getTime() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const made = await draft(maya, 'sixteenth');
    const before = await check(maya, made.id, [{ socialAccountId: sky, text: 'sixteenth' }], new Date(edge.getTime() - 1));
    expect(before[0]).toMatchObject({ leftOut: { problem: 'plan_used', from: start.toISOString(), until: edge.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'sixteenth' }], edge))[0]).toMatchObject({ leftOut: null, planUses: { used: 1, of: 15 } });
    // A post weeks ahead: the month by its days, from and to, with the zone once.
    const refused = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(edge.getTime() - 60_000).toISOString(), socialAccountIds: [sky] }), 400);
    expect(refused.body.message).toBe(`Your plan does not cover more posts from ${dayTime(start, LA)} to ${cityTime(edge, LA)}. Nothing was scheduled. Schedule it for ${dayTime(edge, LA)} or later.`);
    expect(refused.body.message).toContain('3:32 PM (Los Angeles time)');
    expect(refused.body.message).not.toContain('universal time');
  });

  it('Free, signed up on 31 January: the count starts again on the last day of February (not 1 March, not 3 March)', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']], '2026-01-31T09:00:00.000Z');
    const sky = await account(maya, 'bluesky', 'maya');
    let year = new Date().getUTCFullYear();
    while (Date.UTC(year, 0, 31, 9) < Date.now() + DAY) year += 1;
    const january = new Date(Date.UTC(year, 0, 31, 9));
    const lastOfFebruary = new Date(Date.UTC(year, 2, 0, 9));
    await seed(maya, sky, 'bluesky', 15, new Date(january.getTime() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const made = await draft(maya, 'february');
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'february' }], new Date(lastOfFebruary.getTime() - 1)))[0]).toMatchObject({ leftOut: { problem: 'plan_used', until: lastOfFebruary.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'february' }], lastOfFebruary))[0]).toMatchObject({ leftOut: null });
  });

  it("Builder monthly: X posts follow the billing period, whatever its length; past its end, months from the end", async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 10 * DAY);
    const endsAt = new Date(startsAt.getTime() + 30 * DAY + 3_600_000);
    await subscribe(maya, { startsAt, endsAt });
    const x = await account(maya, 'x', 'maya');
    await seed(maya, x, 'x', 150, new Date(endsAt.getTime() - 2 * DAY), { status: 'scheduled', stepMs: 3_600_000 });
    const made = await draft(maya, 'at the edge');
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'at the edge' }], new Date(endsAt.getTime() - 60_000)))[0]).toMatchObject({ leftOut: { problem: 'plan_used', until: endsAt.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'at the edge' }], endsAt))[0]).toMatchObject({ leftOut: null, planUses: { used: 1, of: 150 } });
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ name: 'builder', monthFrom: startsAt, period: { startsAt, endsAt, interval: 'month' } });
  });

  it('Builder yearly: an X post in month 4 counts only against month 4', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 10 * DAY);
    await subscribe(maya, { interval: 'year', startsAt, endsAt: addMonths(startsAt, 12) });
    const x = await account(maya, 'x', 'maya');
    const [m3, m4, m5] = [addMonths(startsAt, 3), addMonths(startsAt, 4), addMonths(startsAt, 5)];
    await seed(maya, x, 'x', 150, new Date(m3.getTime() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const made = await draft(maya, 'yearly');
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'yearly' }], new Date(m4.getTime() - 1)))[0]).toMatchObject({ leftOut: { problem: 'plan_used', from: m3.toISOString(), until: m4.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'yearly' }], m4))[0]).toMatchObject({ leftOut: null, planUses: { used: 1 } });
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'yearly' }], new Date(m3.getTime() - 1)))[0]).toMatchObject({ leftOut: null, planUses: { used: 1 } });
    expect(m5 > m4).toBe(true);
  });

  it("after a plan stopped, Free's month starts at the stop, not at the provider's later update; the next starts on the same day of the next month", async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const stoppedAt = new Date(Date.now() - 3 * DAY);
    // A row changed again later (a pause, then the cancel): the stop is kept.
    await subscribe(maya, { status: 'canceled', stoppedAt, updatedAt: new Date() });
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: stoppedAt });
    const sky = await account(maya, 'bluesky', 'maya');
    // 10 sent under the plan before the stop take none of Free's month; 15 after it fill it.
    await seed(maya, sky, 'bluesky', 10, new Date(stoppedAt.getTime() - 60_000), { status: 'posted', stepMs: 60_000 });
    await seed(maya, sky, 'bluesky', 15, new Date(Date.now() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const next = addMonths(stoppedAt, 1);
    const made = await draft(maya, 'after the stop');
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'after the stop' }], new Date(next.getTime() - 1)))[0]).toMatchObject({ leftOut: { problem: 'plan_used', until: next.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: sky, text: 'after the stop' }], next))[0]).toMatchObject({ leftOut: null });
  });

  it('a plan that ended, then a new plan the same day: the new period is the anchor', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    await subscribe(maya, { status: 'canceled', stoppedAt: new Date(Date.now() - 2 * 3_600_000) });
    const startsAt = new Date(Date.now() - 3_600_000);
    await subscribe(maya, { plan: 'pro', startsAt, endsAt: addMonths(startsAt, 1) });
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ name: 'pro', monthFrom: startsAt, period: { startsAt } });
  });

  it('past due: X follows the same period window, within the 7 days and past them; past them X has none, and the window does not move', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    const endsAt = addMonths(startsAt, 1);
    await subscribe(maya, { status: 'past_due', startsAt, endsAt, pastDueSince: new Date(Date.now() - 2 * DAY) });
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ limits: PLANS.builder, period: { startsAt, endsAt } });
    await handle.db.update(subscriptions).set({ pastDueSince: new Date(Date.now() - 8 * DAY) }).where(eq(subscriptions.accountId, maya.accountId));
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ limits: { xPostsPerMonth: 0 }, period: { startsAt, endsAt } });
  });

  it('a listed account with no subscription counts from its sign-up, on Free and on a named plan; a row without a period start falls back to its end less one interval', async () => {
    const maya = await api.person();
    const sam = await api.person();
    await onPlans([[maya, undefined], [sam, 'builder']], '2026-03-14T15:32:00.000Z');
    const signedUp = new Date('2026-03-14T15:32:00.000Z');
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toEqual({ name: 'free', limits: PLANS.free, monthFrom: signedUp });
    expect(await networks.billing!.planOf(handle.db, sam.accountId)).toEqual({ name: 'builder', limits: PLANS.builder, monthFrom: signedUp });
    // Written before migration 0027: no period start.
    const endsAt = new Date('2027-01-20T10:00:00.000Z');
    await subscribe(maya, { endsAt });
    expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ name: 'builder', period: { startsAt: new Date('2026-12-20T10:00:00.000Z'), endsAt, interval: 'month' } });
    await subscribe(sam, { plan: 'pro', interval: 'year', endsAt });
    expect(await networks.billing!.planOf(handle.db, sam.accountId)).toMatchObject({ name: 'pro', period: { startsAt: new Date('2026-01-20T10:00:00.000Z'), endsAt, interval: 'year' } });
    // No period at all: months from the sign-up.
    await handle.db.update(subscriptions).set({ currentPeriodEndsAt: null }).where(eq(subscriptions.accountId, sam.accountId));
    expect(await networks.billing!.planOf(handle.db, sam.accountId)).toEqual({ name: 'pro', limits: PLANS.pro, monthFrom: signedUp });
  });

  it("with BILLING off, X's 25 posts with links count from the sign-up time: the 26th 1 ms before the 14th is refused, on the 14th it fits", async () => {
    const maya = await api.person();
    await signedUpAt(maya, '2026-01-14T15:32:00.000Z');
    await inZone(maya, 'Europe/London');
    const x = await account(maya, 'x', 'maya');
    const { start, edge } = edgeAhead('2026-01-14T15:32:00.000Z');
    await seed(maya, x, 'x', 25, new Date(start.getTime() + DAY), { status: 'scheduled', text: (i) => `link ${i} https://builtiz.com`, stepMs: -7 * 3_600_000 });
    const made = await draft(maya, 'see builtiz.com');
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'see builtiz.com' }], new Date(edge.getTime() - 1)))[0]).toMatchObject({ leftOut: { problem: 'allowance_used', from: start.toISOString(), until: edge.toISOString() } });
    expect((await check(maya, made.id, [{ socialAccountId: x, text: 'see builtiz.com' }], edge))[0]).toMatchObject({ leftOut: null, uses: { used: 1, of: 25 } });
    const refused = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(edge.getTime() - 60_000).toISOString(), socialAccountIds: [x] }), 400);
    expect(refused.body.message).toBe(`You have no X posts with links or images left from ${dayTime(start, 'Europe/London')} to ${cityTime(edge, 'Europe/London')}. Nothing was scheduled. Remove the link to post it on X, or schedule it for ${dayTime(edge, 'Europe/London')} or later.`);
    // Signed up on the 31st: the month after January's ends on the last day of February.
    const sam = await api.person();
    await signedUpAt(sam, '2026-01-31T09:00:00.000Z');
    const samX = await account(sam, 'x', 'sam');
    let year = new Date().getUTCFullYear();
    while (Date.UTC(year, 0, 31, 9) < Date.now() + DAY) year += 1;
    await seed(sam, samX, 'x', 25, new Date(Date.UTC(year, 1, 2, 9)), { status: 'scheduled', text: (i) => `link ${i} https://builtiz.com`, stepMs: -7 * 3_600_000 });
    const second = await draft(sam, 'see builtiz.com');
    const lastOfFebruary = new Date(Date.UTC(year, 2, 0, 9));
    expect((await check(sam, second.id, [{ socialAccountId: samX, text: 'see builtiz.com' }], new Date(lastOfFebruary.getTime() - 1)))[0]).toMatchObject({ leftOut: { problem: 'allowance_used', until: lastOfFebruary.toISOString() } });
  });

  it('a new time is never refused for the plan: inside a month that is past it, or across its edge into a full month, the latest post waits', async () => {
    const maya = await api.person();
    await onPlans([[maya, 'free']], '2026-01-14T15:32:00.000Z');
    const sky = await account(maya, 'bluesky', 'maya');
    const { start, edge, next } = edgeAhead('2026-01-14T15:32:00.000Z');
    // 14 seeded in the month, then the person's own 15th.
    await seed(maya, sky, 'bluesky', 14, new Date(start.getTime() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const made = await draft(maya, 'mine');
    const scheduled = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(start.getTime() + 2 * DAY).toISOString(), socialAccountIds: [sky] }), 201);
    const postId = scheduled.body.posts[0].id as string;
    // The month full without it too (15 others, as after a smaller count since). An earlier time keeps it among the
    // month's first 15, and the latest of the 16 waits for the plan instead.
    const sixteenth = new Date(start.getTime() + 3 * DAY);
    await seed(maya, sky, 'bluesky', 1, sixteenth, { status: 'scheduled' });
    const earlier = expectStatus(await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: sky, publishAt: new Date(start.getTime() + 2 * DAY - 60_000).toISOString() }), 200);
    expect(earlier.body).toMatchObject({ state: 'scheduled' });
    expect((await heldForPlan(maya)).map((row) => row.publishAt.toISOString())).toEqual([sixteenth.toISOString()]);
    // Moved to the month's last minute it is the latest itself: it waits, and the other goes back to waiting.
    const last = expectStatus(await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: sky, publishAt: new Date(edge.getTime() - 60_000).toISOString() }), 200);
    expect(last.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan', planUntil: edge.toISOString() });
    expect((await heldForPlan(maya)).map((row) => row.id)).toEqual([postId]);
    // The next month full: across the edge it is moved, and waits for the plan there, till that month's end.
    await seed(maya, sky, 'bluesky', 15, new Date(edge.getTime() + DAY), { status: 'scheduled', stepMs: -3_600_000 });
    const moved = await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: sky, publishAt: new Date(edge.getTime() + 20 * DAY).toISOString() });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ state: 'on_hold', problem: 'needs_plan', planUntil: next.toISOString() });
    expect((await heldForPlan(maya)).map((row) => row.id)).toEqual([postId]);
  });

  it("X's twin: a full plan month on X, a waiting X post moved behind the others in it waits for the plan; a new one there is refused", async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 10 * DAY);
    const endsAt = new Date(startsAt.getTime() + 30 * DAY + 3_600_000);
    await subscribe(maya, { startsAt, endsAt });
    const x = await account(maya, 'x', 'maya');
    // Past the account's first week throughout, so only the plan's month counts (no daily cap).
    await seed(maya, x, 'x', 149, new Date(endsAt.getTime() - 2 * DAY), { status: 'scheduled', stepMs: 3_600_000 });
    const made = await draft(maya, 'mine on X');
    const scheduled = expectStatus(await maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 9 * DAY).toISOString(), socialAccountIds: [x] }), 201);
    const postId = scheduled.body.posts[0].id as string;
    // The month full without it too (150 others): a time inside the period is never refused, and behind the others
    // it is the one the plan does not cover.
    await seed(maya, x, 'x', 1, new Date(Date.now() + 10 * DAY), { status: 'scheduled' });
    const other = await draft(maya, 'a new one');
    expect((await check(maya, other.id, [{ socialAccountId: x, text: 'a new one' }], new Date(endsAt.getTime() - DAY)))[0]).toMatchObject({ leftOut: { problem: 'plan_used', until: endsAt.toISOString() } });
    expectStatus(await maya.agent.patch(`/api/posts/${postId}`).send({ ifSocialAccountId: x, publishAt: new Date(endsAt.getTime() - DAY).toISOString() }), 200);
    expect((await handle.db.select().from(posts).where(eq(posts.id, postId)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan', publishAt: new Date(endsAt.getTime() - DAY) });
    expect((await heldForPlan(maya)).map((row) => row.id)).toEqual([postId]);
  });

  it('a claim racing a renewal counts by the new period: the plan is read again under its lock', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    await subscribe(maya, { startsAt, endsAt: addMonths(startsAt, 1) });
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'racing the renewal');
    await seed(maya, x.id, 'x', 150, new Date(Date.now() - 2 * 3_600_000), { stepMs: 3_600_000 });
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
      // The claim reads the old period, then waits for the plan's lock.
      const claim = publishPost(deps, post.id);
      await waitingOnPlanLock();
      // The renewal lands meanwhile: a new period that started a minute ago, with none of the 150 in it.
      await client.query("update subscriptions set current_period_starts_at = now() - interval '1 minute', current_period_ends_at = now() - interval '1 minute' + interval '1 month' where account_id = $1", [maya.accountId]);
      await client.query('commit');
      expect(await claim).toBe('posted');
    } finally {
      // A failed step leaves the transaction open with the plan's lock: end it, so nothing later waits on it.
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
  });

  it('Schedule racing a renewal counts by the new period: the plan is read again under its lock', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    await subscribe(maya, { startsAt, endsAt: addMonths(startsAt, 1) });
    const x = await connectedX(maya);
    // The old period is full: 150 X posts on one day of it, days before now (X's own day cap counts only that day).
    await seed(maya, x.id, 'x', 150, new Date(startsAt.getTime() + DAY), { stepMs: 60_000 });
    const made = await draft(maya, 'racing the renewal at Schedule');
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
      // Schedule reads the old period, then waits for the plan's lock.
      const scheduling = maya.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountIds: [x.id] }).then((response) => response);
      await waitingOnPlanLock();
      // The renewal lands meanwhile: a new period that started a minute ago, with none of the 150 in it.
      await client.query("update subscriptions set current_period_starts_at = now() - interval '1 minute', current_period_ends_at = now() - interval '1 minute' + interval '1 month' where account_id = $1", [maya.accountId]);
      await client.query('commit');
      const scheduled = expectStatus(await scheduling, 201);
      expect(scheduled.body.posts).toHaveLength(1);
    } finally {
      // A failed step leaves the transaction open with the plan's lock: end it, so nothing later waits on it.
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
  });

  it("a claim racing the end of a plan holds the post: the plan is read again under its lock, and nothing is sent past it", async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    await subscribe(maya, { startsAt, endsAt: addMonths(startsAt, 1) });
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'racing the end of the plan');
    const client = await handle.pool.connect();
    let claim: Promise<string> | undefined;
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
      // The claim reads the plan while it is still Builder, then waits for the plan's lock.
      expect(await networks.billing!.planOf(handle.db, maya.accountId)).toMatchObject({ name: 'builder' });
      claim = publishPost(deps, post.id);
      await waitingOnPlanLock();
      // The end lands meanwhile (a refund, a chargeback, a cancel at once): the account is on Free, which has no X.
      await client.query("update subscriptions set status = 'canceled', stopped_at = now() where account_id = $1", [maya.accountId]);
      await client.query('commit');
      expect(await claim).toBe('on_hold');
    } finally {
      // A failed step leaves the transaction open with the plan's lock: end it, so nothing later waits on it.
      await client.query('rollback').catch(() => undefined);
      client.release();
      await claim?.catch(() => undefined);
    }
    expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect(stand.posts.filter((one) => one.text === 'racing the end of the plan')).toHaveLength(0);
    // Delivered again: still nothing.
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(stand.posts.filter((one) => one.text === 'racing the end of the plan')).toHaveLength(0);
  });

  /** A post held for the plan on an X account that needs reconnecting, on a paid plan that is back: it waits for the reconnect. */
  async function heldThenPlanBack(text: string) {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    await subscribe(maya, { startsAt, endsAt: addMonths(startsAt, 1) });
    const x = await connectedX(maya);
    const [d] = await handle.db.insert(drafts).values({ accountId: maya.accountId }).returning();
    const [post] = await handle.db.insert(posts).values({ accountId: maya.accountId, draftId: d!.id, text, publishAt: new Date(Date.now() + 2 * 3_600_000), socialAccountId: x.id, network: 'x', status: 'on_hold', problem: 'needs_plan' }).returning();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, x.id));
    const read = async () => { const row = (await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0]!; return `${row.status}:${row.problem}`; };
    expect(await releasePlanHolds(handle.db, queue, maya.accountId)).toBe(0);
    expect(await read()).toBe('on_hold:needs_reconnecting');
    // The person's way back from X, ready to land: the request that reconnects the account.
    const started = expectStatus(await maya.agent.post('/api/social-accounts/x/start').send({ socialAccountId: x.id }), 200);
    const page = await fetch(started.body.address, { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    const land = () => maya.agent.get(`${back.pathname}${back.search}`).then((response) => response);
    const end = (client: { query: (text: string, values: unknown[]) => Promise<unknown> }) => client.query("update subscriptions set status = 'canceled', stopped_at = now() where account_id = $1", [maya.accountId]);
    const claimNow = async () => {
      await handle.db.update(posts).set({ publishAt: sql`now() - interval '1 second'` }).where(eq(posts.id, post!.id));
      return publishPost(deps, post!.id);
    };
    const settle = () => settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, maya.accountId);
    return { maya, x, post: post!, read, land, end, claimNow, settle, sent: () => stand.posts.filter((one) => one.text === text).length };
  }

  /** Waits until a backend of this database waits on a row another transaction holds. */
  async function waitingOnARow() {
    for (let tries = 0; tries < 200; tries += 1) {
      // A wait for a row of `social_accounts` shows as a tuple lock on it, or as a wait for the transaction that holds the row.
      const result = await handle.pool.query<{ waiting: number }>("select count(*)::int as waiting from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database()) and (locktype = 'transactionid' or (locktype = 'tuple' and relation = 'social_accounts'::regclass))");
      if (result.rows[0]!.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nothing waited on a row.');
  }

  it('a reconnect that read the plan as paid, then the plan ends and is settled, then the reconnect schedules the post: the claim holds it, and nothing is sent', async () => {
    const { x, read, land, end, claimNow, settle, sent } = await heldThenPlanBack('reconnect read the plan as paid');
    const client = await handle.pool.connect();
    let landing: ReturnType<typeof land> | undefined;
    try {
      // The reconnect has read the plan (paid) and waits for the social account's row, held here.
      await client.query('begin');
      await client.query('select 1 from social_accounts where id = $1 for update', [x.id]);
      landing = land();
      await waitingOnARow();
      // The plan ends meanwhile, and its settle runs: the post waits for a reconnect, not for the plan, so nothing changes.
      await end(handle.pool);
      expect(await settle()).toEqual({ released: 0, held: 0 });
      expect(await read()).toBe('on_hold:needs_reconnecting');
      await client.query('commit');
      expectStatus(await landing, 303);
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
      await landing?.catch(() => undefined);
    }
    // Scheduled by the reconnect, on Free (it shows so until its time); the claim asks the plan and holds it.
    expect(await read()).toBe('scheduled:null');
    expect(await claimNow()).toBe('on_hold');
    expect(await read()).toBe('on_hold:needs_plan');
    expect(sent()).toBe(0);
  });

  it("a reconnect that lands while the ended plan's settle waits for the plan's lock: the settle then holds the post the reconnect scheduled, ahead of its time", async () => {
    const { maya, read, land, end, claimNow, settle, sent } = await heldThenPlanBack('reconnect before the settle');
    await end(handle.pool);
    const client = await handle.pool.connect();
    let settling: ReturnType<typeof settle> | undefined;
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
      settling = settle();
      await waitingOnPlanLock();
      // The reconnect takes no plan lock: it lands and schedules the post while the settle waits. The settle's wait
      // must end within the database's 5-second lock timeout, so nothing slow goes between here and the commit.
      expectStatus(await land(), 303);
      expect(await read()).toBe('scheduled:null');
      await client.query('commit');
      expect(await settling).toEqual({ released: 0, held: 1 });
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
      await settling?.catch(() => undefined);
    }
    expect(await read()).toBe('on_hold:needs_plan');
    expect(await claimNow()).toBe('skipped');
    expect(sent()).toBe(0);
  });

  it("the ended plan's settle arriving while the reconnect holds the post's row yields at once and is tried again: the post is then held, never left scheduled past the plan", async () => {
    const { read, land, end, claimNow, settle, sent } = await heldThenPlanBack('settle meets the reconnect');
    await end(handle.pool);
    // The reconnect is stopped inside its transaction, after it wrote the post's row (scheduled) and before it commits:
    // at the job it queues for the post.
    let reached!: () => void;
    const atTheJob = new Promise<void>((resolve) => (reached = resolve));
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const real = queue.schedulePublish.bind(queue);
    const spy = vi.spyOn(queue, 'schedulePublish').mockImplementation(async (...args: Parameters<typeof real>) => {
      reached();
      await gate;
      return real(...args);
    });
    let landing: ReturnType<typeof land> | undefined;
    try {
      landing = land();
      await atTheJob;
      // The settle never waits for a post's row: it ends this try at once, as a retry for its caller.
      await expect(settle()).rejects.toMatchObject({ kind: 'retry', message: "an account's post was being changed while its plan was settled" });
      await expect(settle()).rejects.toBeInstanceOf(ProviderError);
      // Not committed yet: nobody else sees the reconnect's write.
      expect(await read()).toBe('on_hold:needs_reconnecting');
    } finally {
      open();
      spy.mockRestore();
      await landing?.catch(() => undefined);
    }
    expectStatus(await landing!, 303);
    expect(await read()).toBe('scheduled:null');
    // The caller's next try (the event's job, the sweep) holds it ahead of its time.
    expect(await settle()).toEqual({ released: 0, held: 1 });
    expect(await read()).toBe('on_hold:needs_plan');
    expect(await claimNow()).toBe('skipped');
    expect(sent()).toBe(0);
  });

  it('a connect racing a smaller plan counts by the new plan: the limits are read again under its lock', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 5 * DAY);
    await subscribe(maya, { plan: 'pro', startsAt, endsAt: addMonths(startsAt, 1) });
    await account(maya, 'bluesky', 'one');
    await account(maya, 'bluesky', 'two');
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [`plan:${maya.accountId}`]);
      // The connect reads Pro (5 a network), then waits for the plan's lock.
      const connecting = inTransaction(handle.db, ({ db: tx }) => planRefusesConnect(tx, networks, maya.accountId, 'bluesky', 'bluesky-three'));
      await waitingOnPlanLock();
      // Meanwhile the plan becomes Builder (2 a network): the third account is past it.
      await client.query("update subscriptions set plan = 'builder' where account_id = $1", [maya.accountId]);
      await client.query('commit');
      expect(await connecting).toBe('plan_accounts_used');
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
  });

  /** Until another transaction waits on an advisory lock (the plan's): so a race test knows its other side has read. */
  async function waitingOnPlanLock() {
    for (let tries = 0; tries < 200; tries += 1) {
      // This database's own advisory locks only, so a demo or the queue on the same server cannot answer for it.
      const result = await handle.pool.query<{ waiting: number }>("select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())");
      if (result.rows[0]!.waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nothing waited on the plan lock.');
  }

  it('a post held for a plan says the day its plan month ends (planUntil), on its own read and in its draft', async () => {
    const maya = await api.person();
    await onPlans([[maya, undefined]]);
    const startsAt = new Date(Date.now() - 20 * DAY);
    const endsAt = addMonths(startsAt, 1);
    await subscribe(maya, { startsAt, endsAt });
    const x = await connectedX(maya);
    const post = await dueOnX(maya, x.id, 'held with a day');
    await seed(maya, x.id, 'x', 150, new Date(Date.now() - 2 * 3_600_000), { stepMs: 3_600_000 });
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(expectStatus(await maya.agent.get(`/api/posts/${post.id}`), 200).body).toMatchObject({ state: 'on_hold', problem: 'needs_plan', planUntil: endsAt.toISOString() });
    const shown = expectStatus(await maya.agent.get(`/api/drafts/${post.draftId}`), 200).body as { posts: Array<{ id: string; planUntil?: string }> };
    expect(shown.posts.find((one) => one.id === post.id)?.planUntil).toBe(endsAt.toISOString());
    // Its row in the Scheduled list and in the Calendar's read says it too, so Change time can name the day from a row.
    const listed = expectStatus(await maya.agent.get('/api/posts?view=scheduled'), 200).body as { posts: Array<{ id: string; planUntil?: string }> };
    expect(listed.posts.find((one) => one.id === post.id)?.planUntil).toBe(endsAt.toISOString());
    // And the draft as a save answers it, which the open post's pane then shows.
    const read = expectStatus(await maya.agent.get(`/api/drafts/${post.draftId}`), 200).body as { revision: number };
    const saved = expectStatus(await maya.agent.patch(`/api/drafts/${post.draftId}`).set('x-builtiz-client', 'web').send({ revision: read.revision, title: 'A new title' }), 200).body as { posts: Array<{ id: string; planUntil?: string }> };
    expect(saved.posts.find((one) => one.id === post.id)?.planUntil).toBe(endsAt.toISOString());
    const chosen = expectStatus(await maya.agent.put(`/api/drafts/${post.draftId}/social-accounts`).set('x-builtiz-client', 'web').send({ socialAccountIds: [x.id] }), 200).body as { posts: Array<{ id: string; planUntil?: string }> };
    expect(chosen.posts.find((one) => one.id === post.id)?.planUntil).toBe(endsAt.toISOString());
    const range = expectStatus(await maya.agent.get(`/api/posts?from=${encodeURIComponent(new Date(Date.now() - DAY).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 40 * DAY).toISOString())}`), 200).body as { posts: Array<{ id: string; planUntil?: string }> };
    expect(range.posts.find((one) => one.id === post.id)?.planUntil).toBe(endsAt.toISOString());
    // On a plan with no X, no day: no X posts come back when that month ends.
    await onPlans([[maya, 'free']]);
    await handle.db.update(subscriptions).set({ status: 'canceled', stoppedAt: new Date(Date.now() - DAY) }).where(eq(subscriptions.accountId, maya.accountId));
    expect(expectStatus(await maya.agent.get(`/api/posts/${post.id}`), 200).body.planUntil).toBeUndefined();
    // With billing off, no plan, no day.
    networks.billing = undefined;
    expect(expectStatus(await maya.agent.get(`/api/posts/${post.id}`), 200).body.planUntil).toBeUndefined();
  });
});
