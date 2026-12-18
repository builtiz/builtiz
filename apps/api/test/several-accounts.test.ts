import { startBlueskyStandIn, startLinkedInStandIn, type BlueskyStandIn, type LinkedInStandIn } from '@builtiz/connectors/testing';
import { connectStarts, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, waitFor, type TestApp, type TestPerson } from './helpers.js';

/**
 * One post to several accounts: a draft holds shared words, a version per network, the social accounts it
 * goes to, and one live post per social account. Each post is claimed, sent and settled on its own.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let sky: BlueskyStandIn;
let linked: LinkedInStandIn;
let networks: Networks;
let deps: PublisherDeps;
let testNetwork: FakeNetwork;

const APP_PASSWORD = 'cana-ryap-ppas-swrd';

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  sky = await startBlueskyStandIn();
  sky.addAccount('maya.test', APP_PASSWORD, 'Maya');
  sky.addAccount('sam.test', APP_PASSWORD, 'Sam');
  linked = await startLinkedInStandIn();
  linked.addPerson('maya01', 'Maya Chen');
  networks = createNetworks({
    TOKEN_KEYS: TEST_TOKEN_KEYS,
    BLUESKY_DEV_URL: sky.url,
    LINKEDIN_DEV_URL: linked.url,
    LINKEDIN_POSTING_CLIENT_ID: linked.clientId,
    LINKEDIN_POSTING_CLIENT_SECRET: linked.clientSecret,
  });
  testNetwork = new FakeNetwork();
  deps = { db: handle.db, network: networkRouter(handle.db, networks, testNetwork), queue };
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  sky.records.length = 0;
  sky.creates = 0;
  linked.posts.length = 0;
  linked.creates = 0;
  testNetwork.published.length = 0;
  linked.signInAs('maya01');
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
});
afterAll(async () => {
  await api.close();
  await sky.close();
  await linked.close();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

/** A person with a Bluesky account and a LinkedIn profile connected. */
async function personWithBoth(): Promise<{ person: TestPerson; bluesky: string; linkedin: string }> {
  const person = await api.person();
  const connected = expectStatus(await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'maya.test', appPassword: APP_PASSWORD }), 200);
  const started = expectStatus(await person.agent.post('/api/social-accounts/linkedin/start').send({}), 200);
  const page = await fetch(started.body.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  const landed = new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!);
  return { person, bluesky: connected.body.account.id, linkedin: landed.searchParams.get('connected')! };
}

async function draft(person: TestPerson, text: string) {
  return expectStatus(await person.agent.post('/api/drafts').send({ title: '', text }), 201).body as { id: string; revision: number };
}
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();
const schedule = (person: TestPerson, made: { id: string; revision: number }, socialAccountIds: string[], more: Record<string, unknown> = {}) =>
  person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour(), socialAccountIds, ...more });

/** Makes a scheduled post due now and runs the publisher on it, as the worker does. */
async function publish(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
  return publishPost(deps, id);
}
const byNetwork = (list: Array<{ network: string }>, network: string) => list.find((post) => post.network === network) as any;
const reviewed = (list: Array<{ id: string; socialAccount: { id: string } | null }>) =>
  list.map((post) => ({ postId: post.id, socialAccountId: post.socialAccount?.id ?? null }));
const readDraft = async (person: TestPerson, id: string) => expectStatus(await person.agent.get(`/api/drafts/${id}`), 200).body;

describe('a draft for several accounts', () => {
  it('answers no posts, no versions and no chosen accounts for a new draft', async () => {
    const person = await api.person();
    const made = await draft(person, 'Hello');
    expect(await readDraft(person, made.id)).toMatchObject({ posts: [], versions: {}, socialAccountIds: [] });
    expect((await readDraft(person, made.id)).post).toBeUndefined();
  });

  it('saves a version per network with the words, at the same revision, and clears it with null', async () => {
    const person = await api.person();
    const made = await draft(person, 'Shared words');
    const saved = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: 'Short' }, revision: made.revision }), 200).body;
    expect(saved).toMatchObject({ text: 'Shared words', versions: { bluesky: 'Short' }, revision: made.revision + 1 });
    // Editing the shared words never changes a version the person wrote.
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'New shared', revision: saved.revision }), 200).body;
    expect(edited.versions).toEqual({ bluesky: 'Short' });
    // A save made on an older revision changes nothing, versions included.
    const stale = await person.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: 'Lost' }, revision: saved.revision });
    expectStatus(stale, 409);
    expect((await readDraft(person, made.id)).versions).toEqual({ bluesky: 'Short' });
    const cleared = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: null }, revision: edited.revision }), 200).body;
    expect(cleared.versions).toEqual({});
  });

  it('refuses a version it cannot keep, in plain words, and saves nothing', async () => {
    const person = await api.person();
    const made = await draft(person, 'Shared');
    for (const versions of [{ myspace: 'no such network' }, { bluesky: 3 }, ['bluesky'], { bluesky: 'a'.repeat(10_001) }, { bluesky: 'nul\u0000' }]) {
      const answer = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ versions, revision: made.revision }), 400);
      expect(answer.body.message).toMatch(/Nothing was saved\.$/);
    }
    expect(await readDraft(person, made.id)).toMatchObject({ versions: {}, revision: made.revision });
  });

  it('keeps the social accounts a draft goes to, replaced as a whole and safe to send twice', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Hello');
    const both = expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [bluesky, linkedin] }), 200).body;
    expect([...both.socialAccountIds].sort()).toEqual([bluesky, linkedin].sort());
    // Not words: the revision does not move.
    expect(both.revision).toBe(made.revision);
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [bluesky, linkedin] }), 200);
    const one = expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [linkedin] }), 200).body;
    expect(one.socialAccountIds).toEqual([linkedin]);
    const none = expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [] }), 200).body;
    expect(none.socialAccountIds).toEqual([]);
  });

  it('refuses a social account that is disconnected or not the person’s, and an unreadable list', async () => {
    const { person, bluesky } = await personWithBoth();
    const made = await draft(person, 'Hello');
    const other = await api.person();
    const theirs = expectStatus(await other.agent.post('/api/social-accounts/bluesky').send({ handle: 'sam.test', appPassword: APP_PASSWORD }), 200).body.account.id;
    expect(expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [theirs] }), 400).body.message).toBe(
      'That social account is not connected. Nothing was saved.',
    );
    for (const body of [{}, { socialAccountIds: 'x' }, { socialAccountIds: ['not-an-id'] }]) {
      expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send(body), 400);
    }
    expectStatus(await person.agent.delete(`/api/social-accounts/${bluesky}`), 200);
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [bluesky] }), 400);
  });
});

describe('scheduling one draft on several accounts', () => {
  it('makes one post per social account, each with its network’s words, and a job in that account’s own lane', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'The long LinkedIn words '.repeat(20));
    const saved = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: 'Short for Bluesky' }, revision: made.revision }), 200).body;
    const answer = expectStatus(await schedule(person, saved, [bluesky, linkedin]), 201).body;
    expect(answer.posts).toHaveLength(2);
    expect(byNetwork(answer.posts, 'bluesky')).toMatchObject({ text: 'Short for Bluesky', state: 'scheduled', changed: false, socialAccount: { id: bluesky } });
    expect(byNetwork(answer.posts, 'linkedin')).toMatchObject({ text: saved.text, state: 'scheduled', changed: false, socialAccount: { id: linkedin } });
    // The queue runs one post at a time per social account, so a slow LinkedIn send never holds back Bluesky.
    const jobs = await handle.pool.query(`select singleton_key, data->>'postId' as post from pgboss.job where name = 'publish-post'`);
    const lanes = Object.fromEntries(jobs.rows.map((row: { post: string; singleton_key: string }) => [row.post, row.singleton_key]));
    expect(lanes[byNetwork(answer.posts, 'bluesky').id]).toBe(bluesky);
    expect(lanes[byNetwork(answer.posts, 'linkedin').id]).toBe(linkedin);
    // The draft answers both posts, oldest first.
    expect((await readDraft(person, made.id)).posts.map((post: { id: string }) => post.id).sort()).toEqual(answer.posts.map((post: { id: string }) => post.id).sort());
    // Pressed again: the same posts, nothing new.
    const again = expectStatus(await schedule(person, saved, [bluesky, linkedin]), 200).body;
    expect(again.posts.map((post: { id: string }) => post.id).sort()).toEqual(answer.posts.map((post: { id: string }) => post.id).sort());
    expect((await handle.db.select().from(posts)).length).toBe(2);
  });

  it('refuses the whole press, naming the network, when one network’s words are over its limit', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'a'.repeat(500));
    const refused = expectStatus(await schedule(person, made, [bluesky, linkedin]), 400);
    expect(refused.body.message).toBe('Cut 200 characters to post this on Bluesky. Nothing was scheduled.');
    expect(await handle.db.select().from(posts)).toHaveLength(0);
    // What fits is scheduled: LinkedIn alone takes 500 characters.
    expect(expectStatus(await schedule(person, made, [linkedin]), 201).body.posts).toHaveLength(1);
  });

  it('adds an account to a post already scheduled, leaving the first post as it is', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Hello both');
    const first = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts[0];
    const added = expectStatus(await schedule(person, made, [bluesky, linkedin], { now: true, publishAt: undefined }), 201).body.posts;
    expect(added).toHaveLength(2);
    expect(byNetwork(added, 'bluesky')).toMatchObject({ id: first.id, publishAt: first.publishAt });
    expect(new Date(byNetwork(added, 'linkedin').publishAt).getTime()).toBeLessThan(Date.now() + 60_000);
  });

  it('makes one post per account when two tabs schedule the same draft for different accounts at once', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Two tabs');
    const answers = await Promise.all([schedule(person, made, [bluesky]), schedule(person, made, [bluesky, linkedin]), schedule(person, made, [linkedin])]);
    for (const answer of answers) expect([200, 201]).toContain(answer.status);
    const rows = await handle.db.select().from(posts);
    expect(rows.map((row) => row.socialAccountId).sort()).toEqual([bluesky, linkedin].sort());
    // Two deliveries of each post's job at once, both posts together: each post is claimed once, one send on each network.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) });
    await Promise.all(rows.flatMap((row) => [publishPost(deps, row.id), publishPost(deps, row.id)]));
    expect(sky.creates).toBe(1);
    expect(linked.creates).toBe(1);
  });

  it('posts on Bluesky when LinkedIn refuses, and Schedule again sends only LinkedIn', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'One fails');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.next('refused');
    await publish(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(scheduled, 'bluesky').id);
    let now = (await readDraft(person, made.id)).posts;
    expect(byNetwork(now, 'bluesky').state).toBe('posted');
    expect(byNetwork(now, 'linkedin').state).toBe('failed');
    // Schedule again with both chosen: Bluesky posted and is left; LinkedIn's failed post is set aside and replaced.
    const again = expectStatus(await schedule(person, await readDraft(person, made.id), [bluesky, linkedin]), 201).body.posts;
    expect(byNetwork(again, 'bluesky')).toMatchObject({ id: byNetwork(scheduled, 'bluesky').id, state: 'posted' });
    expect(byNetwork(again, 'linkedin').id).not.toBe(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(again, 'linkedin').id);
    now = (await readDraft(person, made.id)).posts;
    expect(now.map((post: { state: string }) => post.state)).toEqual(['posted', 'posted']);
    expect(sky.creates).toBe(1);
    expect(linked.posts).toHaveLength(1);
  });

  it('puts only LinkedIn on hold when its sign-in lapsed, and Bluesky posts on time', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Hold one');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.revokeAll();
    await publish(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(scheduled, 'bluesky').id);
    const after = (await readDraft(person, made.id)).posts;
    expect(byNetwork(after, 'linkedin')).toMatchObject({ state: 'on_hold', problem: 'needs_reconnecting' });
    expect(byNetwork(after, 'bluesky').state).toBe('posted');
    expect(sky.creates).toBe(1);
    expect(await handle.db.select().from(posts).where(eq(posts.socialAccountId, linkedin))).toHaveLength(1);
  });

  it('settles an unclear LinkedIn post by the person’s answer without touching the Bluesky post', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Unclear');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.next('lost_reply');
    await publish(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(scheduled, 'bluesky').id);
    expect(byNetwork((await readDraft(person, made.id)).posts, 'linkedin')).toMatchObject({ state: 'checking', problem: 'unclear' });
    expectStatus(await person.agent.post(`/api/posts/${byNetwork(scheduled, 'linkedin').id}/settle`).send({ posted: true }), 200);
    const after = (await readDraft(person, made.id)).posts;
    expect(after.map((post: { state: string }) => post.state)).toEqual(['posted', 'posted']);
    expect(sky.creates).toBe(1);
  });
});

describe('acting on the whole post', () => {
  it('moves every post that can still stop to drafts, keeps the posted one, and each comes back with Undo', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Whole post');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    await publish(byNetwork(scheduled, 'bluesky').id);
    const moved = expectStatus(await person.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 200).body;
    expect(moved.canceled).toEqual([byNetwork(scheduled, 'linkedin').id]);
    expect(moved.kept).toHaveLength(1);
    expect(moved.kept[0]).toMatchObject({ network: 'bluesky', state: 'posted' });
    expect((await readDraft(person, made.id)).posts.map((post: { network: string }) => post.network)).toEqual(['bluesky']);
    // Undo, per post: LinkedIn comes back although the draft still has its Bluesky post.
    expect(expectStatus(await person.agent.post(`/api/posts/${byNetwork(scheduled, 'linkedin').id}/restore`), 200).body.state).toBe('scheduled');
    // Nothing left that can stop: told so, nothing changes.
    await publish(byNetwork(scheduled, 'linkedin').id);
    expect(expectStatus(await person.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 409).body.message).toBe('This post was posted. Nothing was changed.');
  });

  it('updates every post still waiting with its own network’s words, and leaves a posted one', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'First words');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    await publish(byNetwork(scheduled, 'bluesky').id);
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'Better words', versions: { bluesky: 'Better, short' }, revision: made.revision }), 200).body;
    expect(byNetwork(edited.posts, 'linkedin').changed).toBe(true);
    expect(byNetwork(edited.posts, 'bluesky').changed).toBe(true);
    const updated = expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edited.revision, reviewed: reviewed(scheduled) }), 200).body;
    expect(updated.updated).toHaveLength(1);
    expect(updated.updated[0]).toMatchObject({ network: 'linkedin', text: 'Better words', changed: false });
    expect(updated.kept[0]).toMatchObject({ network: 'bluesky', text: 'First words', state: 'posted' });
    // At an older revision, nothing is updated.
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: made.revision, reviewed: reviewed(scheduled) }), 409);
  });

  it('refuses Update post naming the network whose words no longer fit, and changes nothing', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Fits both');
    expectStatus(await schedule(person, made, [bluesky, linkedin]), 201);
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'b'.repeat(400), revision: made.revision }), 200).body;
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edited.revision, reviewed: reviewed(edited.posts) }), 400);
    expect(refused.body.message).toBe('Cut 100 characters to post this on Bluesky. The post was not changed.');
    expect((await handle.db.select().from(posts)).map((row) => row.text)).toEqual(['Fits both', 'Fits both']);
  });

  it('marks only the network whose words changed as changed', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Same');
    expectStatus(await schedule(person, made, [bluesky, linkedin]), 201);
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: 'Only Bluesky' }, revision: made.revision }), 200).body;
    expect(byNetwork(edited.posts, 'bluesky').changed).toBe(true);
    expect(byNetwork(edited.posts, 'linkedin').changed).toBe(false);
  });
});

describe('counts with several posts per draft', () => {
  it('counts a draft once in Drafts and in each list, however many accounts it posts to', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    await draft(person, 'Plain draft');
    const made = await draft(person, 'Both');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    expect(expectStatus(await person.agent.get('/api/drafts'), 200).body.total).toBe(1);
    expect(expectStatus(await person.agent.get('/api/posts/counts'), 200).body).toEqual({ scheduled: 1, posted: 0, failed: 0 });
    linked.next('refused');
    await publish(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(scheduled, 'bluesky').id);
    // Partly posted: it is in Posted and in Failed, once each.
    expect(expectStatus(await person.agent.get('/api/posts/counts'), 200).body).toEqual({ scheduled: 0, posted: 1, failed: 1 });
    expect(expectStatus(await person.agent.get('/api/posts?view=posted'), 200).body.total).toBe(1);
  });
});

describe('one account never reaches another’s', () => {
  it('answers not found for another person’s draft, and refuses their social account', async () => {
    const { person, bluesky } = await personWithBoth();
    const made = await draft(person, 'Mine');
    const other = await api.person();
    expectStatus(await other.agent.patch(`/api/drafts/${made.id}`).send({ versions: { bluesky: 'x' }, revision: made.revision }), 404);
    expectStatus(await other.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [] }), 404);
    expectStatus(await other.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour(), socialAccountIds: [bluesky] }), 404);
    expectStatus(await other.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 404);
    expectStatus(await other.agent.post(`/api/drafts/${made.id}/update`).send({ revision: made.revision }), 404);
    const theirs = await draft(other, 'Theirs');
    expect(expectStatus(await schedule(other, theirs, [bluesky]), 400).body.message).toBe('That social account is not connected. Nothing was scheduled.');
    expect(await handle.db.select().from(posts)).toHaveLength(0);
    expect((await readDraft(person, made.id)).versions).toEqual({});
  });
});

describe('the engine with several posts per draft', () => {
  it('claims each post once, with its own attempt', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Claims');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) });
    // Ten deliveries of each post's job at once.
    await Promise.all(scheduled.flatMap((post: { id: string }) => Array.from({ length: 10 }, () => publishPost(deps, post.id))));
    expect(sky.creates).toBe(1);
    expect(linked.creates).toBe(1);
    expect(await handle.db.select().from(publishAttempts)).toHaveLength(2);
  });
});

/** The publish jobs queued for a post, oldest first, each with its lane (pg-boss's singleton key). */
async function lanes(postId: string): Promise<string[]> {
  const { rows } = await handle.pool.query(`select singleton_key from pgboss.job where name = 'publish-post' and data->>'postId' = $1 order by created_on`, [postId]);
  return rows.map((row: { singleton_key: string }) => row.singleton_key);
}
const jobCount = async () => (await handle.pool.query(`select count(*)::int as n from pgboss.job where name = 'publish-post'`)).rows[0].n as number;
const needsReconnecting = (id: string) => handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, id));
const reconnectBluesky = async (person: TestPerson) =>
  expectStatus(await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'maya.test', appPassword: APP_PASSWORD }), 200).body;
const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe('reviewing the accounts before updating a post', () => {
  describe.each(['draft', 'post'] as const)('audience at %s update', (route) => {
    it.each(['unchanged', 'same network', 'other network'] as const)('applies an edit only to its reviewed account (%s)', async (move) => {
      const { person, bluesky, linkedin } = await personWithBoth();
      const target = move === 'same network'
        ? expectStatus(await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'sam.test', appPassword: APP_PASSWORD }), 200).body.account.id
        : move === 'other network' ? linkedin : bluesky;
      if (move !== 'unchanged') expect(target).not.toBe(bluesky);

      // Tab A saves a new draft revision while the original approved post is still waiting.
      const made = await draft(person, 'Original approved text');
      const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
      const edit = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ revision: made.revision, text: 'Revision for the first account only' }), 200).body;
      expect(edit.posts).toMatchObject([{ id: post.id, state: 'scheduled', socialAccount: { id: bluesky }, text: 'Original approved text', changed: true }]);

      // Tab B moves this same post, after A's save but before A presses Update post.
      if (move !== 'unchanged') expectStatus(await person.agent.patch(`/api/posts/${post.id}`).send({ socialAccountId: target }), 200);
      const before = await row(post.id);
      expect(before).toMatchObject({ status: 'scheduled', socialAccountId: target, text: 'Original approved text' });
      const jobs = await lanes(post.id);
      expect(jobs).toContain(target);

      // The draft revision is still current. A's review belongs to the original account.
      const endpoint = route === 'draft' ? `/api/drafts/${made.id}/update` : `/api/posts/${post.id}/update`;
      const answer = await person.agent.post(endpoint).send({ revision: edit.revision, reviewed: reviewed(edit.posts) });
      const after = await row(post.id);
      expect(await lanes(post.id)).toEqual(jobs);
      expect(await handle.db.select().from(publishAttempts)).toHaveLength(0);
      expect([sky.creates, linked.creates]).toEqual([0, 0]);
      expect(after).toMatchObject({ status: 'scheduled', socialAccountId: target, publishAt: before.publishAt });
      expect({ status: answer.status, text: after.text }).toEqual(move === 'unchanged'
        ? { status: 200, text: edit.text }
        : { status: 409, text: before.text });

      if (move === 'unchanged') return;
      const reread = await readDraft(person, made.id);
      expect(reread.revision).toBe(edit.revision);
      expect(reread.posts).toMatchObject([{ id: post.id, socialAccount: { id: target } }]);
      expectStatus(await person.agent.post(endpoint).send({ revision: reread.revision, reviewed: reviewed(reread.posts) }), 200);
      expect(await row(post.id)).toMatchObject({ socialAccountId: target, text: edit.text, publishAt: before.publishAt });
      expect(await lanes(post.id)).toEqual(jobs);
    });

    it('asks older clients to refresh and checks ownership before comparing destinations', async () => {
      const { person, bluesky } = await personWithBoth();
      const made = await draft(person, 'Original');
      const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
      const edit = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ revision: made.revision, text: 'Changed' }), 200).body;
      const endpoint = route === 'draft' ? `/api/drafts/${made.id}/update` : `/api/posts/${post.id}/update`;
      const other = await api.person();
      for (const review of [undefined, [{ postId: post.id, socialAccountId: null }], [{ postId: made.id, socialAccountId: bluesky }]]) {
        const body = { revision: edit.revision, reviewed: review };
        expectStatus(await other.agent.post(endpoint).send(body), 404);
        const refused = expectStatus(await person.agent.post(endpoint).send(body), 409);
        expect(refused.body.message).toContain('Refresh');
        expect((await row(post.id)).text).toBe('Original');
      }
    });

    it('requires a nonempty list of distinct posts with explicit account IDs or a test network null', async () => {
      const person = await api.person();
      const made = await draft(person, 'Test');
      const [post] = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour() }), 201).body.posts;
      const endpoint = route === 'draft' ? `/api/drafts/${made.id}/update` : `/api/posts/${post.id}/update`;
      const pair = { postId: post.id, socialAccountId: null };
      for (const invalid of [
        null, pair, [], [null], [{ postId: post.id }], [{ ...pair, postId: 'bad' }], [{ ...pair, socialAccountId: 'bad' }],
        [pair, { postId: post.id.toUpperCase(), socialAccountId: made.id }],
        [pair, { postId: made.id, socialAccountId: null }],
      ]) {
        expectStatus(await person.agent.post(endpoint).send({ revision: made.revision, reviewed: invalid }), 400);
      }
      expectStatus(await person.agent.post(endpoint).send({ revision: made.revision, reviewed: [{ ...pair, postId: post.id.toUpperCase() }] }), 200);
    });
  });

  it('refuses the entire edit when another account was added or the reviewed accounts were swapped', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const first = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const both = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    const edit = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ revision: made.revision, text: 'New words' }), 200).body;
    const pairs = reviewed(both);
    const swapped = pairs.map((pair) => ({ ...pair, socialAccountId: pair.socialAccountId === bluesky ? linkedin : bluesky }));
    for (const review of [reviewed(first), swapped]) {
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edit.revision, reviewed: review }), 409);
      expect((await handle.db.select().from(posts)).map((post) => post.text)).toEqual(['Original', 'Original']);
    }
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edit.revision, reviewed: pairs.reverse() }), 200);
    expect((await handle.db.select().from(posts)).map((post) => post.text)).toEqual(['New words', 'New words']);
  });

  it.each(['draft', 'post', 'time-only'] as const)('rejects a %s edit already waiting behind a move', async (route) => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'Only for Bluesky', revision: made.revision }), 200).body;
    const holder = await handle.pool.connect();
    const waiter = (pid: number) => waitFor(async () => {
      const blocked = await handle.pool.query<{ pid: number }>('select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid]);
      return blocked.rows[0]?.pid;
    }, 5_000);
    try {
      await holder.query('begin');
      const pid = (await holder.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await holder.query('select 1 from posts where id = $1 for update', [post.id]);
      // Content edits wait on the draft lock. Time edits queue behind the move on the post lock.
      const moving = person.agent.patch(`/api/posts/${post.id}`).send({ socialAccountId: linkedin }).then((answer) => answer);
      const mover = await waiter(pid);
      const endpoint = route === 'draft' ? `/api/drafts/${made.id}/update` : `/api/posts/${post.id}/update`;
      const edit = route === 'time-only'
        ? person.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: bluesky, ifPublishAt: post.publishAt, publishAt: new Date(Date.parse(post.publishAt) + 3_600_000).toISOString() })
        : person.agent.post(endpoint).send({ revision: edited.revision, reviewed: reviewed(edited.posts) });
      const updating = edit.then((answer) => answer);
      await waiter(mover);
      await holder.query('rollback');
      const [moved, updated] = await Promise.all([moving, updating]);
      expectStatus(moved, 200);
      expectStatus(updated, 409);
      expect(await row(post.id)).toMatchObject({ status: 'scheduled', socialAccountId: linkedin, text: 'Original', publishAt: new Date(post.publishAt) });
    } finally {
      holder.release(true);
    }
  });
});

describe('reviewed routes for new pages', () => {
  it('requires a current destination review before copying the draft’s words', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'New words', revision: made.revision }), 200).body;
    const endpoint = `/api/drafts/${made.id}/update-reviewed`;
    expectStatus(await person.agent.post(endpoint).send({ revision: edited.revision }), 409);
    expectStatus(await person.agent.post(endpoint).send({
      revision: edited.revision, reviewed: [{ postId: post.id, socialAccountId: linkedin }],
    }), 409);
    expect(await row(post.id)).toMatchObject({ text: 'Original', socialAccountId: bluesky, publishAt: new Date(post.publishAt) });

    const answer = expectStatus(await person.agent.post(endpoint).send({
      revision: edited.revision, reviewed: reviewed([post]),
    }), 200);
    expect(answer.body.updated).toEqual([expect.objectContaining({ id: post.id, text: 'New words', publishAt: post.publishAt })]);
  });

  it('changes only the time and checks the destination and previous time', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const endpoint = `/api/posts/${post.id}/move-reviewed`;
    const publishAt = new Date(Date.parse(post.publishAt) + 3_600_000).toISOString();
    expectStatus(await person.agent.patch(endpoint).send({ socialAccountId: linkedin }), 400);
    expectStatus(await person.agent.patch(endpoint).send({ socialAccountId: linkedin, publishAt, ifSocialAccountId: bluesky }), 400);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt }), 409);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: bluesky }), 409);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifPublishAt: post.publishAt }), 409);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifPublishAt: post.publishAt, ifSocialAccountId: linkedin }), 409);
    const staleTime = new Date(Date.parse(post.publishAt) - 60_000).toISOString();
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: bluesky, ifPublishAt: staleTime }), 409);
    expect(await row(post.id)).toMatchObject({ socialAccountId: bluesky, publishAt: new Date(post.publishAt), text: 'Original' });
    expect(await lanes(post.id)).toEqual([bluesky]);

    const answer = expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: bluesky, ifPublishAt: post.publishAt }), 200);
    expect(answer.body).toMatchObject({ id: post.id, socialAccount: { id: bluesky }, publishAt, text: 'Original' });
    expect(await lanes(post.id)).toEqual([bluesky, bluesky]);
  });
});

describe('updating the words and time together', () => {
  it('leaves all scheduled words, times, and jobs unchanged when one reviewed time changes under lock', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    const skyPost = byNetwork(scheduled, 'bluesky');
    const linkedPost = byNetwork(scheduled, 'linkedin');
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'New shared', versions: { bluesky: 'New sky words' }, revision: made.revision }), 200).body;
    const earlier = new Date(Date.parse(skyPost.publishAt) - 900_000);
    const later = new Date(Date.parse(skyPost.publishAt) + 3_600_000);
    const endpoint = `/api/drafts/${made.id}/update-and-move`;
    const review = [
      { postId: linkedPost.id, socialAccountId: linkedin, ifPublishAt: linkedPost.publishAt },
      { postId: skyPost.id, socialAccountId: bluesky, ifPublishAt: skyPost.publishAt },
    ];
    const request = { revision: edited.revision, publishAt: later.toISOString(), reviewed: review };
    const jobs = await jobCount();
    const holder = await handle.pool.connect();
    try {
      await holder.query('begin');
      const pid = (await holder.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await holder.query('update posts set publish_at = $2 where id = $1', [skyPost.id, earlier]);
      const pending = person.agent.post(endpoint).send(request).then((answer) => answer);
      await waitFor(async () => {
        const blocked = await handle.pool.query('select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid]);
        return blocked.rows[0]?.pid;
      }, 5_000);
      await holder.query('commit');
      expectStatus(await pending, 409);
    } finally {
      holder.release(true);
    }
    expect(await row(skyPost.id)).toMatchObject({ text: 'Original', publishAt: earlier });
    expect(await row(linkedPost.id)).toMatchObject({ text: 'Original', publishAt: new Date(linkedPost.publishAt) });
    expect(await jobCount()).toBe(jobs);

    // A fresh review saves both network versions at the chosen time and queues both in their own lanes.
    review[1]!.ifPublishAt = earlier.toISOString();
    const result = expectStatus(await person.agent.post(endpoint).send(request), 200).body;
    expect(byNetwork(result.updated, 'bluesky')).toMatchObject({ text: 'New sky words', publishAt: later.toISOString() });
    expect(byNetwork(result.updated, 'linkedin')).toMatchObject({ text: 'New shared', publishAt: later.toISOString() });
    expect(await lanes(skyPost.id)).toEqual([bluesky, bluesky]);
    expect(await lanes(linkedPost.id)).toEqual([linkedin, linkedin]);

    // A retry from the same review cannot add more jobs.
    expectStatus(await person.agent.post(endpoint).send(request), 409);
    expect(await jobCount()).toBe(jobs + 2);
  });

  it('rolls back the new words, times, and first job if the second job cannot be queued', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts as Array<{
      id: string;
      publishAt: string;
      socialAccount: { id: string };
    }>;
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'New words', revision: made.revision }), 200).body;
    const jobs = await jobCount();
    const enqueue = queue.schedulePublish.bind(queue);
    const spy = vi.spyOn(queue, 'schedulePublish')
      .mockImplementationOnce(enqueue)
      .mockRejectedValueOnce(new Error('The queue temporarily failed'));
    try {
      expectStatus(await person.agent.post(`/api/drafts/${made.id}/update-and-move`).send({
        revision: edited.revision,
        publishAt: new Date(Date.parse(scheduled[0]!.publishAt) + 3_600_000).toISOString(),
        reviewed: scheduled.map((post) => ({ postId: post.id, socialAccountId: post.socialAccount.id, ifPublishAt: post.publishAt })),
      }), 500);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
    for (const post of scheduled) {
      expect(await row(post.id)).toMatchObject({ text: 'Original', publishAt: new Date(post.publishAt) });
    }
    expect(await jobCount()).toBe(jobs);
  });

  it.each(['missing', 'started', 'wrong account'])('rejects partial reviewed edits (%s)', async (change) => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    const skyPost = byNetwork(scheduled, 'bluesky');
    const linkedPost = byNetwork(scheduled, 'linkedin');
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'New words', revision: made.revision }), 200).body;
    const review = [{ postId: skyPost.id, socialAccountId: change === 'wrong account' ? null : bluesky, ifPublishAt: skyPost.publishAt }];
    if (change !== 'missing') review.push({ postId: linkedPost.id, socialAccountId: linkedin, ifPublishAt: linkedPost.publishAt });
    if (change === 'started') await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, linkedPost.id));
    const jobs = await jobCount();
    const endpoint = `/api/drafts/${made.id}/update-and-move`;
    const other = await api.person();
    const body = { revision: edited.revision, publishAt: new Date(Date.parse(skyPost.publishAt) + 3_600_000).toISOString(), reviewed: review };
    expectStatus(await other.agent.post(endpoint).send(body), 404);
    expectStatus(await person.agent.post(endpoint).send(body), 409);
    expect(await row(skyPost.id)).toMatchObject({ text: 'Original', publishAt: new Date(skyPost.publishAt) });
    expect(await row(linkedPost.id)).toMatchObject({ text: 'Original', publishAt: new Date(linkedPost.publishAt) });
    expect(await jobCount()).toBe(jobs);
  });
});

describe('moving one post of a draft to another account', () => {
  it.each(['older page', 'stale account', 'fresh review'] as const)('checks the account before a deferred time-only edit (%s)', async (review) => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Original approved words');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expect(post.socialAccount.id).toBe(bluesky);
    const endpoint = `/api/posts/${post.id}`;
    // A leaves the editor with a new time chosen for Bluesky. Its time-only offer keeps the old time.
    const offer = { ifPublishAt: post.publishAt, publishAt: new Date(Date.parse(post.publishAt) + 3_600_000).toISOString() };
    // B changes only the destination. A's time precondition still matches.
    expectStatus(await person.agent.patch(endpoint).send({ socialAccountId: linkedin }), 200);
    const moved = await row(post.id);
    expect(moved).toMatchObject({ status: 'scheduled', socialAccountId: linkedin, publishAt: new Date(offer.ifPublishAt) });
    const jobs = await lanes(post.id);

    // The older page sends exactly today's request. A new page must name the account it showed.
    const request = review === 'older page' ? offer : { ...offer, ifSocialAccountId: review === 'fresh review' ? moved.socialAccountId : post.socialAccount.id };
    const answer = await person.agent.patch(endpoint).send(request);
    const after = await row(post.id);
    expect(after).toMatchObject({ status: 'scheduled', socialAccountId: linkedin, text: 'Original approved words' });
    expect(await handle.db.select().from(publishAttempts)).toHaveLength(0);
    expect([sky.creates, linked.creates]).toEqual([0, 0]);
    const fresh = review === 'fresh review';
    expect({ status: answer.status, time: after.publishAt.toISOString() }).toEqual({
      status: fresh ? 200 : 409,
      time: fresh ? offer.publishAt : offer.ifPublishAt,
    });
    if (!fresh) expect(await lanes(post.id)).toEqual(jobs);
  });

  it('checks the reviewed account on a time-only edit without a previous time', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const other = await api.person();
    const made = await draft(person, 'Scheduled on Bluesky');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const endpoint = `/api/posts/${post.id}`;
    const publishAt = new Date(Date.parse(post.publishAt) + 3_600_000).toISOString();
    const jobs = await lanes(post.id);
    for (const ifSocialAccountId of [undefined, null, linkedin]) {
      expectStatus(await other.agent.patch(endpoint).send({ publishAt, ifSocialAccountId }), 404);
      const refused = expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId }), 409);
      expect(refused.body.message).toContain('Refresh');
    }
    const invalid = expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: 'bad' }), 400);
    expect(invalid.body.message).toContain('ifSocialAccountId');
    expect(await lanes(post.id)).toEqual(jobs);
    expect(await row(post.id)).toMatchObject({ socialAccountId: bluesky, publishAt: new Date(post.publishAt) });
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: bluesky.toUpperCase() }), 200);
  });

  it('requires explicit null for a time-only edit on the test network', async () => {
    const person = await api.person();
    const made = await draft(person, 'Test post');
    const [post] = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour() }), 201).body.posts;
    const endpoint = `/api/posts/${post.id}`;
    const publishAt = new Date(Date.parse(post.publishAt) + 3_600_000).toISOString();
    expectStatus(await person.agent.patch(endpoint).send({ publishAt }), 409);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: made.id }), 409);
    expectStatus(await person.agent.patch(endpoint).send({ publishAt, ifSocialAccountId: null }), 200);
    expect(await row(post.id)).toMatchObject({ socialAccountId: null, publishAt: new Date(publishAt) });
  });

  it('refuses an account the draft already posts to, in plain words, and changes nothing', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Hello');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    const refused = expectStatus(await person.agent.patch(`/api/posts/${byNetwork(scheduled, 'linkedin').id}`).send({ socialAccountId: bluesky }), 400);
    expect(refused.body.message).toBe('This post is already on that account. Nothing was changed.');
    expect((await row(byNetwork(scheduled, 'linkedin').id)).socialAccountId).toBe(linkedin);
  });

  it('queues a job in the new account’s lane', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Moves');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expectStatus(await person.agent.patch(`/api/posts/${post.id}`).send({ socialAccountId: linkedin }), 200);
    expect(await lanes(post.id)).toEqual([bluesky, linkedin]);
  });

  it('posts once, on the new account only, when the jobs of both lanes run at the same moment', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Moved, then due');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expectStatus(await person.agent.patch(`/api/posts/${post.id}`).send({ socialAccountId: linkedin }), 200);
    expect(await lanes(post.id)).toEqual([bluesky, linkedin]);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, post.id));
    // The old lane's job and the new lane's job, delivered together.
    await Promise.all([publishPost(deps, post.id), publishPost(deps, post.id)]);
    expect(linked.creates).toBe(1);
    expect(sky.creates).toBe(0);
    expect((await row(post.id)).status).toBe('posted');
  });
});

describe('test network posts moved to a social account and back', () => {
  it('queue a job in the lane they now go to, and leave a draft that already posts to that account alone', async () => {
    const person = await api.person();
    const both = await draft(person, 'On both');
    const alone = await draft(person, 'Test network only');
    const [onTest] = expectStatus(await person.agent.post(`/api/drafts/${both.id}/schedule`).send({ revision: both.revision, publishAt: inAnHour() }), 201).body.posts;
    const [single] = expectStatus(await person.agent.post(`/api/drafts/${alone.id}/schedule`).send({ revision: alone.revision, publishAt: inAnHour() }), 201).body.posts;
    const skyId = (await reconnectBluesky(person)).account.id as string;
    expectStatus(await schedule(person, both, [skyId]), 201);
    const moved = expectStatus(await person.agent.post(`/api/social-accounts/${skyId}/test-network-posts`), 200).body;
    // The draft already on Bluesky keeps its test network post where it is: one live post per account.
    expect(moved.moved).toBe(1);
    expect((await row(onTest.id)).socialAccountId).toBeNull();
    expect((await lanes(single.id)).at(-1)).toBe(skyId);
    expectStatus(await person.agent.post(`/api/social-accounts/${skyId}/test-network-posts/undo`).send({ undo: moved.undo }), 200);
    expect((await lanes(single.id)).at(-1)).toBe((await row(single.id)).accountId);
  });

  it('posts once, on the social account only, when the jobs of both lanes run at the same moment', async () => {
    const person = await api.person();
    const alone = await draft(person, 'Adopted, then due');
    const [post] = expectStatus(await person.agent.post(`/api/drafts/${alone.id}/schedule`).send({ revision: alone.revision, publishAt: inAnHour() }), 201).body.posts;
    const skyId = (await reconnectBluesky(person)).account.id as string;
    expect(expectStatus(await person.agent.post(`/api/social-accounts/${skyId}/test-network-posts`), 200).body.moved).toBe(1);
    expect(await lanes(post.id)).toEqual([(await row(post.id)).accountId, skyId]);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, post.id));
    await Promise.all([publishPost(deps, post.id), publishPost(deps, post.id)]);
    expect(sky.creates).toBe(1);
    expect(testNetwork.published).toHaveLength(0);
    expect((await row(post.id)).status).toBe('posted');
  });
});

describe('Post now on several accounts', () => {
  it('gives every account\'s post the same time, read once from the database clock', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Now, on both');
    const created = expectStatus(await schedule(person, made, [bluesky, linkedin], { publishAt: undefined, now: true }), 201).body.posts;
    expect(created).toHaveLength(2);
    const times = (await handle.db.select({ publishAt: posts.publishAt }).from(posts)).map((r) => r.publishAt.getTime());
    expect(times).toHaveLength(2);
    expect(times[0]).toBe(times[1]);
  });
});

describe('a held post and a press on several accounts', () => {
  it('keeps the held post at its time while its account needs reconnecting, and the reconnect posts it', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    await needsReconnecting(bluesky);
    const made = await draft(person, 'Held, then added to');
    const [held] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expect(held.state).toBe('on_hold');
    // Post now on both: LinkedIn is added; the held Bluesky post keeps its own time.
    const added = expectStatus(await schedule(person, made, [bluesky, linkedin], { now: true, publishAt: undefined }), 201).body.posts;
    expect(byNetwork(added, 'bluesky')).toMatchObject({ id: held.id, state: 'on_hold', publishAt: held.publishAt });
    expect(byNetwork(added, 'linkedin').state).toBe('scheduled');
    const back = await reconnectBluesky(person);
    expect(back.scheduledAgain).toBe(1);
    expect(await lanes(held.id)).toEqual([bluesky]);
    expect(await publish(held.id)).toBe('posted');
    expect(sky.creates).toBe(1);
  });

  it('holds only the account that needs reconnecting, and a reconnect or a disconnect touches only its own post', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    await needsReconnecting(bluesky);
    const made = await draft(person, 'Two lanes');
    const scheduled = expectStatus(await schedule(person, made, [linkedin, bluesky]), 201).body.posts;
    const onSky = byNetwork(scheduled, 'bluesky').id;
    const onLinked = byNetwork(scheduled, 'linkedin').id;
    expect(byNetwork(scheduled, 'bluesky').state).toBe('on_hold');
    expect(await lanes(onSky)).toEqual([]);
    expect(await lanes(onLinked)).toEqual([linkedin]);
    expect((await reconnectBluesky(person)).scheduledAgain).toBe(1);
    expect(await lanes(onSky)).toEqual([bluesky]);
    expect(await lanes(onLinked)).toEqual([linkedin]);
    expectStatus(await person.agent.delete(`/api/social-accounts/${linkedin}`), 200);
    expect((await row(onLinked)).status).toBe('on_hold');
    expect((await row(onSky)).status).toBe('scheduled');
  });
});

describe('Schedule again when one chosen place cannot be set aside yet', () => {
  it('answers "not yet" and keeps everything as it was: no post set aside, no post or job written', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Both failed');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.next('refused');
    await publish(byNetwork(scheduled, 'linkedin').id);
    // Bluesky failed after a send whose reply was lost: a late "posted" could still arrive.
    await publish(byNetwork(scheduled, 'bluesky').id);
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, byNetwork(scheduled, 'bluesky').id));
    await handle.db.update(publishAttempts).set({ outcome: 'unknown' }).where(eq(publishAttempts.postId, byNetwork(scheduled, 'bluesky').id));
    const jobs = await jobCount();
    const answer = expectStatus(await schedule(person, await readDraft(person, made.id), [linkedin, bluesky]), 409);
    expect(answer.body.message).toBe('The earlier post may still appear. Nothing new was sent or scheduled. Check your social account again in 15 minutes.');
    expect((await row(byNetwork(scheduled, 'linkedin').id)).status).toBe('failed');
    expect(await handle.db.select().from(posts)).toHaveLength(2);
    expect(await jobCount()).toBe(jobs);
  });
});

describe('each way a post is queued again uses its social account’s lane', () => {
  it('Undo of Move to drafts and Change time', async () => {
    const { person, bluesky } = await personWithBoth();
    const made = await draft(person, 'Lanes');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 200);
    expectStatus(await person.agent.post(`/api/posts/${post.id}/restore`), 200);
    expect(await lanes(post.id)).toEqual([bluesky, bluesky]);
    expectStatus(await person.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: bluesky, publishAt: new Date(Date.now() + 7_200_000).toISOString() }), 200);
    expect(await lanes(post.id)).toEqual([bluesky, bluesky, bluesky]);
  });
});

describe('Update post while a save lands', () => {
  it('copies the words of the revision the person saw, never words saved meanwhile', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Approved words');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    // Another transaction holds one post's row (as a claim does for a moment), so Update post waits on it.
    const holder = await handle.pool.connect();
    try {
      await holder.query('begin');
      const pid = (await holder.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await holder.query('select 1 from posts where id = $1 for update', [byNetwork(scheduled, 'linkedin').id]);
      const blockedBy = async (pids: number[]) =>
        (await handle.pool.query(`select pid from pg_stat_activity where pg_blocking_pids(pid) && $1::int[]`, [pids])).rows.map((r: { pid: number }) => r.pid as number);
      const updating = person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: made.revision, reviewed: reviewed(scheduled) }).then((answer) => answer);
      const updater = await waitFor(async () => ((await blockedBy([pid])).length > 0 ? blockedBy([pid]) : undefined), 5_000);
      // A save of newer words, made while Update post waits.
      let saved = false;
      const saving = person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'Newer words', revision: made.revision }).then((answer) => ((saved = true), answer));
      await waitFor(async () => (saved || (await blockedBy(updater)).length > 0 ? true : undefined), 5_000);
      await holder.query('rollback');
      const [updated, save] = await Promise.all([updating, saving]);
      expectStatus(save, 200);
      if (updated.status === 200) {
        expect((await handle.db.select().from(posts)).map((post) => post.text)).toEqual(['Approved words', 'Approved words']);
      } else {
        expectStatus(updated, 409);
      }
    } finally {
      holder.release();
    }
  });
});

describe('the accounts a draft goes to', () => {
  it('come back after a disconnected one is connected again, though the list was set while it was gone', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Chosen');
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [bluesky, linkedin] }), 200);
    expectStatus(await person.agent.delete(`/api/social-accounts/${bluesky}`), 200);
    expect((await readDraft(person, made.id)).socialAccountIds).toEqual([linkedin]);
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [linkedin] }), 200);
    await reconnectBluesky(person);
    expect([...(await readDraft(person, made.id)).socialAccountIds].sort()).toEqual([bluesky, linkedin].sort());
  });

  it('include the accounts a caller scheduled on without choosing them first', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Scheduled by a caller');
    expectStatus(await schedule(person, made, [bluesky, linkedin]), 201);
    expect([...(await readDraft(person, made.id)).socialAccountIds].sort()).toEqual([bluesky, linkedin].sort());
  });

  it('a list with one account not connected is refused in words for a list', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Hello');
    expectStatus(await person.agent.delete(`/api/social-accounts/${bluesky}`), 200);
    expect(expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [linkedin, bluesky] }), 400).body.message).toBe(
      'One of those social accounts is not connected. Nothing was saved.',
    );
    expect(expectStatus(await schedule(person, made, [linkedin, bluesky]), 400).body.message).toBe('One of those social accounts is not connected. Nothing was scheduled.');
  });
});

describe('Move to drafts on a partly posted post', () => {
  it('keeps the failed post when another account posted, so it stays in Failed', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Partly');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.next('refused');
    await publish(byNetwork(scheduled, 'linkedin').id);
    await publish(byNetwork(scheduled, 'bluesky').id);
    expect(expectStatus(await person.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 409).body.message).toBe('This post was posted. Nothing was changed.');
    expect((await row(byNetwork(scheduled, 'linkedin').id)).status).toBe('failed');
  });

  it('moves a failed post with the rest when nothing of the draft posted, and the draft is back in Drafts', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'None posted');
    const scheduled = expectStatus(await schedule(person, made, [bluesky, linkedin]), 201).body.posts;
    linked.next('refused');
    await publish(byNetwork(scheduled, 'linkedin').id);
    const moved = expectStatus(await person.agent.post(`/api/drafts/${made.id}/cancel`).send({}), 200).body;
    expect([...moved.canceled].sort()).toEqual(scheduled.map((post: { id: string }) => post.id).sort());
    expect(moved.kept).toEqual([]);
  });
});

/** The accounts the draft is chosen for, as stored, whatever their state. */
const chosenOf = async (draftId: string) =>
  (await handle.pool.query(`select social_account_id::text as id from draft_social_accounts where draft_id = $1 order by created_at, social_account_id`, [draftId])).rows.map(
    (r: { id: string }) => r.id,
  );

describe('moving a post keeps the accounts the draft goes to true', () => {
  it('a move from one account to another chooses the new one and drops the old one', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Moved');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    expectStatus(await person.agent.patch(`/api/posts/${post.id}`).send({ socialAccountId: linkedin }), 200);
    expect(await chosenOf(made.id)).toEqual([linkedin]);
    expect((await readDraft(person, made.id)).socialAccountIds).toEqual([linkedin]);
  });

  it('moving test network posts chooses the account, and Undo drops it again', async () => {
    const person = await api.person();
    const made = await draft(person, 'On the test network');
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour() }), 201);
    const skyId = (await reconnectBluesky(person)).account.id as string;
    const moved = expectStatus(await person.agent.post(`/api/social-accounts/${skyId}/test-network-posts`), 200).body;
    expect(await chosenOf(made.id)).toEqual([skyId]);
    expectStatus(await person.agent.post(`/api/social-accounts/${skyId}/test-network-posts/undo`).send({ undo: moved.undo }), 200);
    expect(await chosenOf(made.id)).toEqual([]);
  });
});

describe('Update post for one post while a save lands', () => {
  it('copies the words of the revision the person saw, never words saved meanwhile', async () => {
    const { person, bluesky } = await personWithBoth();
    const made = await draft(person, 'Approved words');
    const [post] = expectStatus(await schedule(person, made, [bluesky]), 201).body.posts;
    const holder = await handle.pool.connect();
    try {
      await holder.query('begin');
      const pid = (await holder.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await holder.query('select 1 from posts where id = $1 for update', [post.id]);
      const blockedBy = async (pids: number[]) =>
        (await handle.pool.query(`select pid from pg_stat_activity where pg_blocking_pids(pid) && $1::int[]`, [pids])).rows.map((r: { pid: number }) => r.pid as number);
      const updating = person.agent.post(`/api/posts/${post.id}/update`).send({ revision: made.revision, reviewed: reviewed([post]) }).then((answer) => answer);
      const updater = await waitFor(async () => ((await blockedBy([pid])).length > 0 ? blockedBy([pid]) : undefined), 5_000);
      let saved = false;
      const saving = person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'Newer words', revision: made.revision }).then((answer) => ((saved = true), answer));
      await waitFor(async () => (saved || (await blockedBy(updater)).length > 0 ? true : undefined), 5_000);
      await holder.query('rollback');
      const [updated, save] = await Promise.all([updating, saving]);
      expectStatus(save, 200);
      if (updated.status === 200) expect((await row(post.id)).text).toBe('Approved words');
      else expectStatus(updated, 409);
    } finally {
      holder.release();
    }
  });
});
