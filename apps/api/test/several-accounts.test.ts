import { startBlueskyStandIn, startLinkedInStandIn, type BlueskyStandIn, type LinkedInStandIn } from '@builtiz/connectors/testing';
import { connectStarts, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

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
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  sky.records.length = 0;
  sky.creates = 0;
  linked.posts.length = 0;
  linked.creates = 0;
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
    for (const versions of [{ x: 'no such network' }, { bluesky: 3 }, ['bluesky'], { bluesky: 'a'.repeat(10_001) }, { bluesky: 'nul\u0000' }]) {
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
    // Every job of the same post claims it once: one send on each network.
    for (const row of rows) {
      await publish(row.id);
      await publishPost(deps, row.id);
    }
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
    const updated = expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edited.revision }), 200).body;
    expect(updated.updated).toHaveLength(1);
    expect(updated.updated[0]).toMatchObject({ network: 'linkedin', text: 'Better words', changed: false });
    expect(updated.kept[0]).toMatchObject({ network: 'bluesky', text: 'First words', state: 'posted' });
    // At an older revision, nothing is updated.
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: made.revision }), 409);
  });

  it('refuses Update post naming the network whose words no longer fit, and changes nothing', async () => {
    const { person, bluesky, linkedin } = await personWithBoth();
    const made = await draft(person, 'Fits both');
    expectStatus(await schedule(person, made, [bluesky, linkedin]), 201);
    const edited = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ text: 'b'.repeat(400), revision: made.revision }), 200).body;
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made.id}/update`).send({ revision: edited.revision }), 400);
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
