import { isPost, isPostSummary } from '@builtiz/contracts';
import { posts, publishAttempts, socialAccounts, type DbHandle, type NewPost } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { listPosts } from '../src/posts.js';
import { checkPost, publishPost } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

async function destination(person: TestPerson, name: string, status: 'connected' | 'disconnected' = 'connected') {
  const [row] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network: 'mastodon', networkAccountId: name, handle: name, status,
  }).returning();
  return row!.id;
}

async function makePost(person: TestPerson, destinationId: string | null, minutesAgo: number, changes: Partial<NewPost> = {}) {
  const row = await seedPost(handle, {
    text: 'Fixture post', accountId: person.accountId, socialAccountId: destinationId,
    network: destinationId === null ? 'fake' : 'mastodon', publishAt: new Date(Date.now() - minutesAgo * 60_000), ...changes,
  });
  return row;
}

async function visible(person: TestPerson, id: string) {
  const response = await person.agent.get(`/api/posts/${id}`).expect(200);
  expect(isPost(response.body)).toBe(true);
  return response.body;
}

function noHints(post: Record<string, unknown>) {
  expect(post).not.toHaveProperty('waitingForDelivery');
  expect(post).not.toHaveProperty('rescheduledFor');
}

it('reports a real connected late drain and its unresolved delivery from detail, list, and range, then clears the hint', async () => {
  const person = await api.person();
  const place = await destination(person, 'late-drain');
  const first = await makePost(person, place, 3);
  const second = await makePost(person, place, 2);
  const third = await makePost(person, place, 1);
  const network = new FakeNetwork().next('unknown_unsent');
  const worker = { db: handle.db, queue, network };

  // An ordinary earlier due schedule is not an unresolved delivery.
  noHints(await visible(person, second.id));
  expect(await publishPost(worker, first.id)).toBe('unconfirmed');
  expect(await visible(person, second.id)).toMatchObject({ waitingForDelivery: true, publishAt: second.publishAt.toISOString() });
  expect(await checkPost(worker, first.id)).toBe('failed');
  expect(await visible(person, second.id)).toMatchObject({ waitingForDelivery: true, problem: null });
  expect(await publishPost(worker, second.id)).toBe('skipped');

  // The protected lane may miss a claim window. Keep its waiting hint and give no unusable slots.
  await handle.pool.query("update posts set publish_at = publish_at - interval '11 minutes' where social_account_id = $1", [place]);
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '14 minutes' where post_id = $1", [first.id]);
  expect(await visible(person, second.id)).toMatchObject({ waitingForDelivery: true });
  expect((await sweep(worker)).spaced).toBe(0);
  const [blocked] = await handle.db.select().from(posts).where(eq(posts.id, second.id));
  expect(blocked!.notBefore).toBeNull();
  const [blockedThird] = await handle.db.select().from(posts).where(eq(posts.id, third.id));
  expect(blockedThird!.notBefore).toBeNull();
  const waitingHint = { waitingForDelivery: true as const, publishAt: blocked!.publishAt.toISOString() };
  const waitingDraft = await person.agent.get(`/api/drafts/${blocked!.draftId}`).expect(200);
  expect(waitingDraft.body.posts.find((row: { id: string }) => row.id === second.id)).toMatchObject(waitingHint);
  const waitingPage = await person.agent.get('/api/posts?view=scheduled').expect(200);
  const waitingRange = await person.agent.get('/api/posts').query({
    from: new Date(Date.now() - 86_400_000).toISOString(),
    to: new Date(Date.now() + 86_400_000).toISOString(),
  }).expect(200);
  for (const body of [waitingPage.body, waitingRange.body]) {
    expect(body.posts.every(isPostSummary)).toBe(true);
    const waitingRow = body.posts.find((row: { id: string }) => row.id === second.id);
    expect(waitingRow).toMatchObject(waitingHint);
    expect(waitingRow).not.toHaveProperty('rescheduledFor');
  }
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first.id]);
  expect((await sweep(worker)).spaced).toBeGreaterThanOrEqual(2);
  const [next] = await handle.db.select().from(posts).where(eq(posts.id, second.id));
  const [later] = await handle.db.select().from(posts).where(eq(posts.id, third.id));
  const secondHint = { publishAt: next!.publishAt.toISOString() };
  const thirdHint = { rescheduledFor: later!.notBefore!.toISOString(), publishAt: later!.publishAt.toISOString() };
  expect(later!.notBefore!.getTime() - next!.notBefore!.getTime()).toBe(30 * 60_000);
  const secondView = await visible(person, second.id);
  expect(secondView).toMatchObject(secondHint);
  noHints(secondView);
  const thirdView = await visible(person, third.id);
  expect(thirdView).toMatchObject(thirdHint);
  expect(thirdView).not.toHaveProperty('waitingForDelivery');
  const draft = await person.agent.get(`/api/drafts/${next!.draftId}`).expect(200);
  expect(draft.body.posts.find((row: { id: string }) => row.id === second.id)).toMatchObject(secondHint);
  const page = await person.agent.get('/api/posts?view=scheduled').expect(200);
  const range = await person.agent.get('/api/posts').query({
    from: new Date(Date.now() - 86_400_000).toISOString(),
    to: new Date(Date.now() + 86_400_000).toISOString(),
  }).expect(200);
  for (const body of [page.body, range.body]) {
    expect(body.posts.every(isPostSummary)).toBe(true);
    expect(body.posts.find((row: { id: string }) => row.id === second.id)).toMatchObject(secondHint);
    noHints(body.posts.find((row: { id: string }) => row.id === second.id));
    expect(body.posts.find((row: { id: string }) => row.id === third.id)).toMatchObject(thirdHint);
  }
  const expired = await visible(person, second.id);
  noHints(expired);
  expect(await publishPost(worker, second.id)).toBe('posted');
  noHints(await visible(person, second.id));
  expect(await publishPost(worker, third.id)).toBe('skipped');
  expect(network.published.map((row) => row.postId)).toEqual([second.id]);
});

it('never advertises a future drain moment at or beyond the 24-hour stop, including a real sweep', async () => {
  const person = await api.person();
  const place = await destination(person, 'last-drain-window');
  const earlier = await makePost(person, place, 23 * 60 + 51);
  const later = await makePost(person, place, 23 * 60 + 50);
  const worker = { db: handle.db, queue, network: new FakeNetwork() };
  expect((await sweep(worker)).spaced).toBeGreaterThanOrEqual(2);
  const [firstSlot] = await handle.db.select().from(posts).where(eq(posts.id, earlier.id));
  const [lastSlot] = await handle.db.select().from(posts).where(eq(posts.id, later.id));
  expect(lastSlot!.notBefore!.getTime() - firstSlot!.notBefore!.getTime()).toBe(30 * 60_000);
  expect(lastSlot!.notBefore!.getTime()).toBeGreaterThan(lastSlot!.publishAt.getTime() + 24 * 60 * 60_000);
  noHints(await visible(person, later.id));

  // Fix the fixture's future moment on either side of the strict worker cutoff.
  await handle.pool.query("update posts set not_before = publish_at + interval '24 hours' - interval '1 millisecond' where id = $1", [later.id]);
  const [before] = await handle.db.select().from(posts).where(eq(posts.id, later.id));
  expect(await visible(person, later.id)).toMatchObject({
    rescheduledFor: before!.notBefore!.toISOString(), publishAt: lastSlot!.publishAt.toISOString(),
  });
  await handle.pool.query("update posts set not_before = publish_at + interval '24 hours' where id = $1", [later.id]);
  noHints(await visible(person, later.id));
  await handle.pool.query("update posts set not_before = publish_at + interval '24 hours' + interval '1 millisecond' where id = $1", [later.id]);
  noHints(await visible(person, later.id));
});

it('shows only the active unresolved peers of this connected destination and account', async () => {
  const owner = await api.person();
  const foreign = await api.person();
  const place = await destination(owner, 'lane');
  const otherPlace = await destination(owner, 'other-lane');
  const foreignPlace = await destination(foreign, 'lane');
  const due = await makePost(owner, place, 1);
  await makePost(owner, otherPlace, 2, { status: 'publishing' });
  await makePost(foreign, foreignPlace, 2, { status: 'unconfirmed' });
  // Inconsistent historical rows must not leak the referenced destination in either account or across networks.
  await handle.db.update(socialAccounts).set({ handle: 'owner-fixture-handle', name: 'Owner fixture destination' }).where(eq(socialAccounts.id, place));
  await handle.db.update(socialAccounts).set({ handle: 'foreign-fixture-handle', name: 'Foreign fixture destination' }).where(eq(socialAccounts.id, foreignPlace));
  const foreignMismatch = await makePost(foreign, place, 2, { status: 'publishing' });
  const ownerMismatch = await makePost(owner, foreignPlace, 2);
  const networkMismatch = await makePost(owner, place, 2, { network: 'bluesky' });
  noHints(await visible(owner, due.id));
  await foreign.agent.get(`/api/posts/${due.id}`).expect(404);
  await owner.agent.get(`/api/posts/${foreignMismatch.id}`).expect(404);
  await foreign.agent.get(`/api/posts/${ownerMismatch.id}`).expect(404);
  const foreignList = await foreign.agent.get('/api/posts?view=scheduled').expect(200);
  expect(foreignList.body.posts.some((row: { id: string }) => row.id === due.id)).toBe(false);
  const ownerList = await owner.agent.get('/api/posts?view=scheduled').expect(200);
  for (const { who, post, list } of [
    { who: owner, post: ownerMismatch, list: ownerList }, { who: foreign, post: foreignMismatch, list: foreignList },
    { who: owner, post: networkMismatch, list: ownerList },
  ]) {
    const detail = await visible(who, post.id);
    const summary = list.body.posts.find((row: { id: string }) => row.id === post.id);
    const draft = await who.agent.get(`/api/drafts/${post.draftId}`).expect(200);
    for (const projected of [detail, summary, draft.body.posts.find((row: { id: string }) => row.id === post.id)]) {
      expect(projected).toMatchObject({ network: 'test', socialAccount: null });
      noHints(projected);
    }
  }
  // The connected and disconnected destinations whose owner and network really match remain visible.
  expect(await visible(owner, due.id)).toMatchObject({
    network: 'mastodon', socialAccount: { id: place, handle: 'owner-fixture-handle', name: 'Owner fixture destination', state: 'connected' },
  });
  const disconnected = await destination(owner, 'owner-disconnected-fixture', 'disconnected');
  const disconnectedPost = await makePost(owner, disconnected, 1, { status: 'on_hold', problem: 'needs_reconnecting' });
  const disconnectedView = await visible(owner, disconnectedPost.id);
  expect(disconnectedView).toMatchObject({
    network: 'mastodon', state: 'on_hold', socialAccount: { id: disconnected, handle: 'owner-disconnected-fixture', state: 'disconnected' },
  });
  noHints(disconnectedView);

  const blocker = await makePost(owner, place, 2, { status: 'publishing' });
  expect(await visible(owner, due.id)).toMatchObject({ waitingForDelivery: true });
  await handle.db.update(posts).set({ status: 'unconfirmed', problem: 'unclear' }).where(eq(posts.id, blocker.id));
  expect(await visible(owner, due.id)).toMatchObject({ waitingForDelivery: true });
  await handle.db.update(posts).set({ status: 'on_hold', problem: 'posting_paused' }).where(eq(posts.id, blocker.id));
  noHints(await visible(owner, due.id));
  const [attempt] = await handle.db.insert(publishAttempts).values({
    postId: blocker.id, phase: 'done', outcome: 'unknown', armedAt: new Date(Date.now() - 14 * 60_000),
  }).returning();
  expect(await visible(owner, due.id)).toMatchObject({ waitingForDelivery: true });
  // Definite non-send outcomes and abandoned attempts do not reserve the lane.
  for (const outcome of ['rejected', 'not_sent', 'auth', 'limited'] as const) {
    await handle.db.update(publishAttempts).set({ outcome }).where(eq(publishAttempts.id, attempt!.id));
    noHints(await visible(owner, due.id));
  }
  await handle.db.update(publishAttempts).set({ phase: 'abandoned', outcome: 'unknown' }).where(eq(publishAttempts.id, attempt!.id));
  noHints(await visible(owner, due.id));
  await handle.db.update(publishAttempts).set({ phase: 'done', outcome: 'unknown' }).where(eq(publishAttempts.id, attempt!.id));
  expect(await visible(owner, due.id)).toMatchObject({ waitingForDelivery: true });
  await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where id = $1", [attempt!.id]);
  noHints(await visible(owner, due.id));
});

it('omits unrelated states and network/retry/uncertain timestamps rather than inventing a late drain', async () => {
  const person = await api.person();
  const place = await destination(person, 'exclusions');
  const disconnected = await destination(person, 'disconnected', 'disconnected');
  await makePost(person, place, 2, { status: 'unconfirmed' });
  await makePost(person, disconnected, 2, { status: 'unconfirmed' });
  const now = Date.now();
  const slot = { requeuedAt: new Date(now - 60_000), notBefore: new Date(now + 15 * 60_000) };
  const examples = [
    await makePost(person, place, -2), // future original
    await makePost(person, place, 1500, slot), // over 24 hours late
    await makePost(person, place, 2, { notBefore: slot.notBefore }), // future back-off without late evidence
    await makePost(person, place, 15, { ...slot, problem: 'limited', attempts: 1 }),
    await makePost(person, place, 15, { ...slot, problem: 'held_by_builtiz', attempts: 1 }),
    await makePost(person, place, 15, { ...slot, attempts: 1 }), // attempted: provenance ambiguous
    await makePost(person, place, 15, { notBefore: slot.notBefore }), // no sweep timestamp
    await makePost(person, place, 15, { ...slot, requeuedAt: slot.notBefore }), // future sweep
    await makePost(person, place, 15, { ...slot, status: 'on_hold', problem: 'needs_plan' }),
    await makePost(person, disconnected, 15, slot),
    await makePost(person, null, 15, slot), // test network
    await makePost(person, place, 15, { ...slot, restoredAt: new Date(now - 60_000) }), // unverified restoration
  ];
  for (const post of examples) noHints(await visible(person, post.id));
  const missed = await makePost(person, place, 12);
  const expiredSlot = await makePost(person, place, 35, { requeuedAt: new Date(now - 20 * 60_000), notBefore: new Date(now - 11 * 60_000) });
  for (const post of [missed, expiredSlot]) {
    const row = await visible(person, post.id);
    expect(row).toMatchObject({ waitingForDelivery: true });
    expect(row).not.toHaveProperty('rescheduledFor');
  }

  const retryPlace = await destination(person, 'retry');
  const retry = await makePost(person, retryPlace, 2);
  const worker = { db: handle.db, queue, network: new FakeNetwork().next('not_sent') };
  expect(await publishPost(worker, retry.id)).toBe('not_sent');
  noHints(await visible(person, retry.id));
  // A prior network attempt makes the origin of a not-before timestamp ambiguous to read-time inference.
  // Even a subsequent real late-drain slot for this post must not be advertised without distinct provenance.
  await makePost(person, retryPlace, 50);
  await handle.pool.query("update posts set publish_at = now() - interval '40 minutes', not_before = now() - interval '12 minutes' where id = $1", [retry.id]);
  await sweep(worker);
  const [retried] = await handle.db.select().from(posts).where(eq(posts.id, retry.id));
  expect(retried!.attempts).toBe(1);
  expect(retried!.notBefore!.getTime()).toBeGreaterThan(Date.now());
  expect(retried!.requeuedAt).not.toBeNull();
  noHints(await visible(person, retry.id));
});

it('clears a waiting hint on a fresh read when committed delivery state changes, without requiring a write to the follower', async () => {
  const person = await api.person();
  const place = await destination(person, 'snapshot');
  const peer = await makePost(person, place, 2, { status: 'unconfirmed', problem: 'unclear' });
  const due = await makePost(person, place, 1);
  expect(await visible(person, due.id)).toMatchObject({ waitingForDelivery: true });
  const client = await handle.pool.connect();
  try {
    await client.query('begin');
    await client.query("update posts set status = 'posted', posted_at = now(), problem = null where id = $1", [peer.id]);
    // No uncommitted result is exposed.
    expect(await visible(person, due.id)).toMatchObject({ waitingForDelivery: true });
    await client.query('commit');
  } finally {
    await client.query('rollback');
    client.release();
  }
  noHints(await visible(person, due.id));
  expect((await visible(person, due.id)).publishAt).toBe(due.publishAt.toISOString());
});

it('uses a fixed number of database reads for a page of waiting posts', async () => {
  const person = await api.person();
  const place = await destination(person, 'page');
  const blocker = await makePost(person, place, 2, { status: 'unconfirmed' });
  await makePost(person, place, 1);
  const query = vi.spyOn(handle.pool, 'query');
  try {
    const single = await listPosts(handle.db, person.accountId, 'scheduled');
    const singleReads = query.mock.calls.length;
    expect(single.posts).toHaveLength(2);
    expect(single.posts.find((row) => row.id !== blocker.id)).toMatchObject({ waitingForDelivery: true });
    query.mockClear();
    for (let i = 0; i < 48; i++) await makePost(person, place, 1);
    query.mockClear();
    const page = await listPosts(handle.db, person.accountId, 'scheduled');
    expect(page.posts).toHaveLength(50);
    expect(page.posts.filter((row) => row.waitingForDelivery)).toHaveLength(49);
    expect(query.mock.calls.length).toBe(singleReads);
  } finally {
    query.mockRestore();
  }
});

it('accepts existing contract shapes and canonical optional hints, and refuses malformed hints', async () => {
  const person = await api.person();
  const post = await makePost(person, null, -1);
  const full = await visible(person, post.id);
  const { text: _text, ...rest } = full;
  const summary = { ...rest, excerpt: 'fixture' };
  for (const [check, value] of [[isPost, full], [isPostSummary, summary]] as const) {
    expect(check(value)).toBe(true);
    expect(check({ ...value, waitingForDelivery: true, rescheduledFor: '2026-12-27T20:00:00.000Z' })).toBe(true);
    for (const bad of [
      { waitingForDelivery: false }, { waitingForDelivery: 'true' }, { waitingForDelivery: null },
      { rescheduledFor: null }, { rescheduledFor: 'invalid' }, { rescheduledFor: '2026-02-30T20:00:00.000Z' },
    ]) expect(check({ ...value, ...bad })).toBe(false);
  }
});
