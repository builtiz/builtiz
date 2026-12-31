import { randomUUID } from 'node:crypto';
import { SHORT_TEXT_LIMIT } from '@builtiz/contracts';
import { accounts, drafts, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cancelMany } from '../src/approvals.js';
import { FakeNetwork } from '../src/fake-network.js';
import { claimPost, publishPost } from '../src/publisher.js';
import { freshDb, queuedJobs, schedulePost, testApp, waitFor, type TestApp, type TestPerson } from './helpers.js';

/**
 * Schedule and approve: a person picks a time for a draft, and pressing Schedule is the approval
 * (decided 19 Nov). The rules that keep a post from going out twice, or at a time the person did not
 * choose, are proven here against real Postgres.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let app: INestApplication;
let me: TestPerson;
let other: TestPerson;
const network = new FakeNetwork();

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function newDraft(person: TestPerson, text = 'Shipped the export button today.', title = 'Export') {
  const response = await person.agent.post('/api/drafts').send({ title, text }).expect(201);
  return response.body as { id: string; revision: number };
}

async function postRow(id: string) {
  const [row] = await handle.db.select().from(posts).where(eq(posts.id, id));
  return row!;
}

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(process.env.DATABASE_URL!, { role: 'api' });
  api = await testApp(handle, queue);
  app = api.app;
  me = await api.person();
  other = await api.person();
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts} cascade`);
});

describe('pressing Schedule', () => {
  it('copies the draft into a post with that time, queues its job and answers the post', async () => {
    const draft = await newDraft(me);
    const publishAt = inMinutes(30);
    const response = await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: publishAt.toISOString() })
      .expect(201);
    expect(response.body.firstSchedule).toBe(true);
    expect(response.body.posts).toHaveLength(1);
    expect(response.body.posts[0]).toMatchObject({
      draftId: draft.id,
      title: 'Export',
      text: 'Shipped the export button today.',
      state: 'scheduled',
      publishAt: publishAt.toISOString(),
      postedAt: null,
      network: 'test',
      changed: false,
    });
    const row = await postRow(response.body.posts[0].id);
    expect(row.accountId).toBe(me.accountId);
    expect(row.status).toBe('scheduled');
    const jobs = await queuedJobs(handle, 'publish-post', row.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.startAfter.getTime()).toBe(publishAt.getTime());
  });

  it('makes one post when Schedule is pressed twice, and answers the first again', async () => {
    const draft = await newDraft(me);
    const body = { revision: draft.revision, publishAt: inMinutes(30).toISOString() };
    const first = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send(body).expect(201);
    const second = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send(body).expect(200);
    expect(first.body.firstSchedule).toBe(true);
    expect(second.body.firstSchedule).toBeUndefined();
    expect(second.body.posts[0].id).toBe(first.body.posts[0].id);
    const rows = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toHaveLength(1);
  });

  it('celebrates the first schedule once per account, including canceled history', async () => {
    const draft = await newDraft(me);
    const press = { revision: draft.revision, publishAt: inMinutes(30).toISOString() };
    const first = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send(press).expect(201);
    expect(first.body.firstSchedule).toBe(true);
    await me.agent.post(`/api/posts/${first.body.posts[0].id}/cancel`).expect(200);

    const rescheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send(press).expect(201);
    expect(rescheduled.body.firstSchedule).toBeUndefined();

    const next = await newDraft(me);
    const later = await me.agent.post(`/api/drafts/${next.id}/schedule`).send({ ...press, revision: next.revision }).expect(201);
    expect(later.body.firstSchedule).toBeUndefined();

    const independent = await newDraft(other);
    const theirs = await other.agent.post(`/api/drafts/${independent.id}/schedule`).send({ ...press, revision: independent.revision }).expect(201);
    expect(theirs.body.firstSchedule).toBe(true);
  });

  it('never celebrates twice when two different drafts are first scheduled at once', async () => {
    const first = await newDraft(me);
    const second = await newDraft(me);
    const answers = await Promise.all([first, second].map(draft =>
      me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() }).expect(201),
    ));
    expect(answers.filter(answer => answer.body.firstSchedule === true).length).toBeLessThanOrEqual(1);
  });

  it('does not celebrate Post now as a first future schedule', async () => {
    const draft = await newDraft(me);
    const now = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true }).expect(201);
    expect(now.body.firstSchedule).toBeUndefined();

    const next = await newDraft(me);
    const scheduled = await me.agent.post(`/api/drafts/${next.id}/schedule`).send({
      revision: next.revision, publishAt: inMinutes(30).toISOString(),
    }).expect(201);
    expect(scheduled.body.firstSchedule).toBeUndefined();
  });

  it('makes one post when two tabs press Schedule at the same moment', async () => {
    const draft = await newDraft(me);
    const body = { revision: draft.revision, publishAt: inMinutes(30).toISOString() };
    const answers = await Promise.all(Array.from({ length: 5 }, () => me.agent.post(`/api/drafts/${draft.id}/schedule`).send(body)));
    expect(answers.every((a) => a.status === 201 || a.status === 200)).toBe(true);
    expect(new Set(answers.map((a) => a.body.posts[0].id)).size).toBe(1);
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(1);
  });

  it('refuses a draft that was saved again since the caller read it, and schedules nothing', async () => {
    const draft = await newDraft(me);
    await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, text: 'Newer words' }).expect(200);
    const response = await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() })
      .expect(409);
    expect(response.body.message).toMatch(/Nothing was scheduled/);
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
  });

  it.each([
    ['an empty draft', '   ', inMinutes(30), /Write something/],
    ['text over the limit', 'x'.repeat(SHORT_TEXT_LIMIT + 12), inMinutes(30), /Cut 12 characters/],
    ['a time that has passed', 'Hello', inMinutes(-5), /That time has passed/],
    ['a time less than a minute away', 'Hello', new Date(Date.now() + 10_000), /That time has passed|at least/],
    ['a time more than a year away', 'Hello', inMinutes(60 * 24 * 400), /a year/],
  ])('refuses %s in plain words, and schedules nothing', async (_case, text, publishAt, message) => {
    const draft = await newDraft(me, text);
    const response = await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: publishAt.toISOString() })
      .expect(400);
    expect(response.body.message).toMatch(message);
    expect(response.body.message).toMatch(/Nothing was scheduled/);
    expect(await handle.db.select().from(posts)).toHaveLength(0);
  });

  it('refuses a body it cannot read in plain words', async () => {
    const draft = await newDraft(me);
    for (const body of [{}, { revision: draft.revision }, { revision: draft.revision, publishAt: 'next tuesday' }, { revision: 'one', publishAt: inMinutes(30).toISOString() }]) {
      const response = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send(body).expect(400);
      expect(response.body.message).toMatch(/Nothing was scheduled/);
    }
  });

  it("answers another account's draft as not found, and schedules nothing", async () => {
    const theirs = await newDraft(other);
    await me.agent
      .post(`/api/drafts/${theirs.id}/schedule`)
      .send({ revision: theirs.revision, publishAt: inMinutes(30).toISOString() })
      .expect(404);
    expect(await handle.db.select().from(posts)).toHaveLength(0);
  });

  it('refuses a deleted draft', async () => {
    const draft = await newDraft(me);
    await me.agent.delete(`/api/drafts/${draft.id}`).expect(204);
    await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() })
      .expect(404);
  });

  it('leaves no post behind when its job cannot be queued', async () => {
    const failingQueue: Queue = {
      ...queue,
      schedulePublish: async () => {
        throw new Error('queue unavailable');
      },
    };
    const failing = await testApp(handle, failingQueue);
    try {
      const person = await failing.person();
      const draft = await newDraft(person);
      await person.agent
        .post(`/api/drafts/${draft.id}/schedule`)
        .send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() })
        .expect(500);
      expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
    } finally {
      await failing.close();
    }
  });

  it('takes the draft out of the Drafts list and its count, and the draft says it is scheduled', async () => {
    const draft = await newDraft(me, 'Leaving the list', 'Scheduled one');
    const before = await me.agent.get('/api/drafts').expect(200);
    await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() })
      .expect(201);
    const after = await me.agent.get('/api/drafts').expect(200);
    expect(after.body.total).toBe(before.body.total - 1);
    expect(after.body.drafts.map((d: { id: string }) => d.id)).not.toContain(draft.id);
    const read = await me.agent.get(`/api/drafts/${draft.id}`).expect(200);
    expect(read.body.posts[0]).toMatchObject({ state: 'scheduled', draftId: draft.id });
  });

  it('refuses to delete a scheduled draft until it is moved to drafts', async () => {
    const draft = await newDraft(me);
    await me.agent
      .post(`/api/drafts/${draft.id}/schedule`)
      .send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() })
      .expect(201);
    const response = await me.agent.delete(`/api/drafts/${draft.id}`).expect(409);
    expect(response.body.message).toMatch(/Move it to drafts/);
    const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, draft.id));
    expect(row!.deletedAt).toBeNull();
  });

  it('never leaves a deleted draft with a scheduled post when Delete and Schedule race', async () => {
    for (let round = 0; round < 10; round += 1) {
      const draft = await newDraft(me);
      const [scheduled, deleted] = await Promise.all([
        me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() }),
        me.agent.delete(`/api/drafts/${draft.id}`),
      ]);
      const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, draft.id));
      const live = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
      // One of them wins, never both.
      expect(row!.deletedAt !== null && live.length > 0).toBe(false);
      expect([scheduled.status, deleted.status].sort()).toEqual(scheduled.status === 201 ? [201, 409] : [204, 404]);
    }
  });
});

describe('Post now', () => {
  it('schedules the post 15 seconds ahead with its job, and Undo within that time stops it', async () => {
    const draft = await newDraft(me);
    const before = Date.now();
    const post = { body: (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true }).expect(201)).body.posts[0] };
    const at = Date.parse(post.body.publishAt);
    expect(at).toBeGreaterThanOrEqual(before + 14_000);
    expect(at).toBeLessThanOrEqual(Date.now() + 16_000);
    expect(post.body.state).toBe('scheduled');
    expect(await queuedJobs(handle, 'publish-post', post.body.id)).toHaveLength(1);
    // Undo: the post is set aside before its time, so the claim finds nothing to post.
    await me.agent.post(`/api/posts/${post.body.id}/cancel`).expect(200);
    // Its time comes: only the Undo keeps the claim from taking it.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.body.id));
    expect(await claimPost({ db: handle.db, network, queue }, post.body.id)).toBe('skipped');
    expect(await publishPost({ db: handle.db, network, queue }, post.body.id)).toBe('skipped');
    expect((await postRow(post.body.id)).status).toBe('canceled');
  });

  it('posts once when nobody undoes it, and Undo after that is refused in plain words', async () => {
    const draft = await newDraft(me, 'Out now');
    const post = (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true }).expect(201)).body.posts[0] as { id: string };
    // Before its 15 seconds are over, the claim leaves it alone.
    expect(await claimPost({ db: handle.db, network, queue }, post.id)).toBe('skipped');
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('posted');
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('skipped');
    const late = await me.agent.post(`/api/posts/${post.id}/cancel`).expect(409);
    expect(late.body.message).toBe('This post was posted. Nothing was changed.');
  });

  it('refuses a request with both a time and now, or with neither', async () => {
    const draft = await newDraft(me);
    const both = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true, publishAt: inMinutes(30).toISOString() }).expect(400);
    expect(both.body.message).toMatch(/Send `publishAt` or `now`, not both/);
    await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision }).expect(400);
    await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: 'yes' }).expect(400);
  });
});

describe('Schedule again, after a post failed', () => {
  it('schedules the draft again in one press: the failed post is set aside and a new one waits for its time', async () => {
    const draft = await newDraft(me);
    const first = { body: (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() }).expect(201)).body.posts[0] };
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, first.body.id));
    const againAnswer = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inMinutes(90).toISOString() }).expect(201);
    expect(againAnswer.body.posts).toHaveLength(1);
    const again = { body: againAnswer.body.posts[0] };
    expect(again.body.id).not.toBe(first.body.id);
    expect(again.body.state).toBe('scheduled');
    expect((await postRow(first.body.id)).status).toBe('canceled');
    const live = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(live.filter((row) => row.status !== 'canceled')).toHaveLength(1);
    expect(await queuedJobs(handle, 'publish-post', again.body.id)).toHaveLength(1);
  });

  async function reviewedRetry() {
    const draft = await newDraft(me);
    const first = (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inMinutes(30).toISOString() }).expect(201)).body.posts[0];
    await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, first.id));
    const retryReview = { postId: first.id, network: 'test', socialAccountId: null, state: 'failed', problem: 'refused', publishAt: first.publishAt };
    return { draft, first, body: { revision: draft.revision, socialAccountId: null, now: true, retryReview } };
  }

  it('requires a reviewed delivery on the reviewed retry route', async () => {
    const { draft, first, body } = await reviewedRetry();
    await me.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send({ ...body, retryReview: undefined }).expect(400);
    expect((await postRow(first.id)).status).toBe('failed');
  });

  it.each(['removed', 'replaced'] as const)('refuses a retry when a second tab has %s the reviewed attempt', async change => {
    const { draft, first, body } = await reviewedRetry();
    await me.agent.post(`/api/posts/${first.id}/cancel`).expect(200);
    if (change === 'replaced') {
      const replacement = (await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true, socialAccountId: null }).expect(201)).body.posts[0];
      await handle.db.update(posts).set({ status: 'failed', problem: 'not_on_network' }).where(eq(posts.id, replacement.id));
    }
    const before = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    const answer = await me.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send(body).expect(409);
    expect(answer.body.message).toBe('This post changed. Nothing new was posted. Check the post before trying again.');
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toEqual(before);
  });

  it.each([
    { status: 'on_hold' as const }, { problem: 'not_on_network' }, { publishAt: inMinutes(10) },
  ])('refuses when the reviewed attempt changes (%o)', async change => {
    const { draft, first, body } = await reviewedRetry();
    await handle.db.update(posts).set(change).where(eq(posts.id, first.id));
    await me.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send(body).expect(409);
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(1);
    expect(await postRow(first.id)).toMatchObject(change);
  });

  it('requires the reviewed delivery on the same connected destination', async () => {
    const person = await api.person();
    const places = await handle.db.insert(socialAccounts).values(['one', 'two'].map(handle => ({
      accountId: person.accountId, network: 'bluesky' as const, networkAccountId: `did:plc:${handle}`, handle,
    }))).returning();
    const [firstPlace, secondPlace] = places;
    const draft = await newDraft(person);
    const first = (await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({
      revision: draft.revision, publishAt: inMinutes(30).toISOString(), socialAccountIds: [firstPlace!.id],
    }).expect(201)).body.posts[0];
    await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, first.id));
    const retryReview = { postId: first.id, network: 'bluesky', socialAccountId: firstPlace!.id, state: 'failed', problem: 'refused', publishAt: first.publishAt };
    const request = { revision: draft.revision, now: true, socialAccountIds: [firstPlace!.id], retryReview };
    await person.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send({ ...request, socialAccountIds: [secondPlace!.id] }).expect(409);
    expect((await postRow(first.id)).status).toBe('failed');
    const answer = await person.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send(request).expect(201);
    expect(answer.body.posts).toHaveLength(1);
    expect(answer.body.posts[0]).toMatchObject({ network: 'bluesky', socialAccount: { id: firstPlace!.id } });
    expect(answer.body.posts[0].id).not.toBe(first.id);
  });

  it('replaces the reviewed attempt once when two tabs retry together', async () => {
    const { draft, first, body } = await reviewedRetry();
    const answers = await Promise.all([1, 2].map(() => me.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).send(body)));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 409]);
    const created = answers.find(answer => answer.status === 201)!.body.posts[0];
    expect(created.id).not.toBe(first.id);
    expect(await queuedJobs(handle, 'publish-post', created.id)).toHaveLength(1);
    expect((await postRow(first.id)).status).toBe('canceled');
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(2);
  });

  it('waits while a failed post could still turn out posted, and changes nothing', async () => {
    const post = await schedulePost(me, { text: 'Maybe out', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, post.id));
    // A try that was armed a moment ago: its answer may still arrive.
    await handle.db.execute(sql`insert into publish_attempts (post_id, phase, claimed_at, armed_at) values (${post.id}, 'sending', now(), now())`);
    const draft = await me.agent.get(`/api/drafts/${post.draftId}`).expect(200);
    const answer = await me.agent.post(`/api/drafts/${post.draftId}/schedule`).send({ revision: draft.body.revision, publishAt: inMinutes(90).toISOString() }).expect(409);
    expect(answer.body.message).toBe('The earlier post may still appear. Nothing new was sent or scheduled. Check your social account again in 15 minutes.');
    const retry = await me.agent.post(`/api/drafts/${post.draftId}/schedule`).send({ revision: draft.body.revision, now: true }).expect(409);
    expect(retry.body.message).toBe(answer.body.message);
    expect((await postRow(post.id)).status).toBe('failed');
  });

  it('refuses a time that has passed without setting the failed post aside', async () => {
    const post = await schedulePost(me, { text: 'Failed one', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, post.id));
    const draft = await me.agent.get(`/api/drafts/${post.draftId}`).expect(200);
    await me.agent.post(`/api/drafts/${post.draftId}/schedule`).send({ revision: draft.body.revision, publishAt: new Date(Date.now() - 60_000).toISOString() }).expect(400);
    expect((await postRow(post.id)).status).toBe('failed');
  });
});

describe('Change time', () => {
  it('moves the post to the new time with a fresh job; the old job finds nothing to claim', async () => {
    const post = await schedulePost(me, { text: 'Later please', publishAt: inMinutes(30) });
    const later = inMinutes(90);
    const response = await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: later.toISOString() }).expect(200);
    expect(response.body.publishAt).toBe(later.toISOString());
    const jobs = await queuedJobs(handle, 'publish-post', post.id);
    expect(jobs.map((j) => j.startAfter.getTime())).toContain(later.getTime());
    // The old job, run at the old time (simulated now: the post is not due), claims nothing.
    expect(await claimPost({ db: handle.db, network, queue }, post.id)).toBe('skipped');
  });

  it('can move a post earlier, and it posts once at the earlier time', async () => {
    const post = await schedulePost(me, { text: 'Sooner', publishAt: inMinutes(30) });
    await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: inMinutes(5).toISOString() }).expect(200);
    // Make it due now, as the clock would.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('posted');
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('skipped');
    expect(network.records(post.id)).toBe(1);
  });

  it('refuses once posting has started, and changes nothing', async () => {
    const post = await schedulePost(me, { text: 'Too late', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const response = await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: inMinutes(60).toISOString() }).expect(409);
    expect(response.body.message).toBe('Builtiz is posting this now. Nothing was changed.');
  });

  it('refuses a past time in plain words', async () => {
    const post = await schedulePost(me, { text: 'Past', publishAt: inMinutes(30) });
    const response = await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: inMinutes(-1).toISOString() }).expect(400);
    expect(response.body.message).toMatch(/That time has passed/);
    expect((await postRow(post.id)).publishAt.getTime()).toBe(new Date(post.publishAt).getTime());
  });

  it("answers another account's post as not found", async () => {
    const post = await schedulePost(me, { text: 'Mine', publishAt: inMinutes(30) });
    await other.agent.patch(`/api/posts/${post.id}`).send({ publishAt: inMinutes(60).toISOString() }).expect(404);
    await other.agent.get(`/api/posts/${post.id}`).expect(404);
    await other.agent.post(`/api/posts/${post.id}/cancel`).expect(404);
  });
});

describe('Change time only from the time last seen', () => {
  it('changes the time when the post is still at ifPublishAt, and refuses when it moved meanwhile', async () => {
    const post = await schedulePost(me, { text: 'Moving', publishAt: inMinutes(60) });
    const first = new Date(post.publishAt);
    const second = inMinutes(120);
    await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: second.toISOString(), ifPublishAt: first.toISOString() }).expect(200);
    // An Undo of the first move, sent after someone else moved it again, changes nothing.
    const third = inMinutes(180);
    await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: third.toISOString() }).expect(200);
    const late = await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: first.toISOString(), ifPublishAt: second.toISOString() }).expect(409);
    expect(late.body.message).toMatch(/changed somewhere else\. Nothing was changed\./);
    expect((await postRow(post.id)).publishAt.getTime()).toBe(third.getTime());
  });
});

describe('Change time from the time last seen, once posting started', () => {
  it('answers the posting sentence, not "changed somewhere else", and queues no job', async () => {
    const post = await schedulePost(me, { text: 'Going out', publishAt: inMinutes(60) });
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, post.id));
    const before = (await queuedJobs(handle, 'publish-post', post.id)).length;
    const answer = await me.agent
      .patch(`/api/posts/${post.id}`)
      .send({ ifSocialAccountId: null, publishAt: inMinutes(120).toISOString(), ifPublishAt: new Date(post.publishAt).toISOString() })
      .expect(409);
    expect(answer.body.message).toBe('Builtiz is posting this now. Nothing was changed.');
    expect((await queuedJobs(handle, 'publish-post', post.id)).length).toBe(before);
    const bad = await me.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: inMinutes(120).toISOString(), ifPublishAt: 'soon' }).expect(400);
    expect(bad.body.message).toMatch(/Send `ifPublishAt`/);
  });
});

describe('Move to drafts, and Undo', () => {
  it('cancels the post, puts the draft back in Drafts, and the job finds nothing to claim', async () => {
    const post = await schedulePost(me, { text: 'Not yet', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    const row = await postRow(post.id);
    expect(row.status).toBe('canceled');
    expect(row.canceledAt).not.toBeNull();
    const list = await me.agent.get('/api/drafts').expect(200);
    expect(list.body.drafts.map((d: { id: string }) => d.id)).toContain(post.draftId);
    expect((await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body.posts).toEqual([]);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('skipped');
    expect(network.records(post.id)).toBe(0);
  });

  it('a cancel and a claim at the same moment: exactly one wins', async () => {
    for (let i = 0; i < 10; i += 1) {
      const post = await schedulePost(me, { text: `Race ${i} ${randomUUID()}`, publishAt: inMinutes(30) });
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
      const [claim, cancel] = await Promise.all([
        claimPost({ db: handle.db, network, queue }, post.id),
        me.agent.post(`/api/posts/${post.id}/cancel`),
      ]);
      const claimed = typeof claim === 'object';
      expect(claimed !== (cancel.status === 200)).toBe(true);
      expect((await postRow(post.id)).status).toBe(claimed ? 'publishing' : 'canceled');
    }
  });

  it('refuses once posting has started', async () => {
    const post = await schedulePost(me, { text: 'Going', publishAt: inMinutes(30) });
    for (const status of ['publishing', 'unconfirmed', 'posted'] as const) {
      await handle.db.update(posts).set({ status }).where(eq(posts.id, post.id));
      const response = await me.agent.post(`/api/posts/${post.id}/cancel`).expect(409);
      expect(response.body.message).toMatch(/Nothing was changed/);
    }
  });

  it.each([
    [null, 'Builtiz is checking whether this post went out. Nothing was changed.'],
    ['unclear', "Builtiz couldn't confirm whether this post went out. Nothing was changed. Check the social account, then tell Builtiz whether the post is there."],
  ] as const)('describes a post being checked when moving it to drafts (%s)', async (problem, message) => {
    const post = await schedulePost(me, { text: 'Waiting for confirmation', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ status: 'unconfirmed', problem }).where(eq(posts.id, post.id));
    const response = await me.agent.post(`/api/posts/${post.id}/cancel`).expect(409);

    expect.soft(response.body.message).toBe(message);
    expect.soft(await cancelMany(handle.db, me.accountId, [post.id])).toEqual({
      canceled: [],
      kept: [{ id: post.id, reason: message }],
    });
    expect(await postRow(post.id)).toMatchObject({ status: 'unconfirmed', problem });
  });

  it('moves a failed post back to drafts when the network refused it', async () => {
    const post = await schedulePost(me, { text: 'Refused', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    network.next('rejected');
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('failed');
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    expect((await postRow(post.id)).status).toBe('canceled');
  });

  it('keeps a failed post whose send was unclear until a late success can no longer arrive', async () => {
    // The send's reply was lost, and the check then found nothing. A late "posted" could still be
    // recorded for a while (publisher.ts lets a confirmed success win over failed). Moving it to
    // drafts now could let the same words post twice, so it is refused until that window has passed.
    const post = await schedulePost(me, { text: 'Unclear', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    network.next('unknown_unsent');
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('unconfirmed');
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, post.id));
    const refused = await me.agent.post(`/api/posts/${post.id}/cancel`).expect(409);
    expect(refused.body.message).toBe('This post may still appear. Nothing was changed. Check your social account again in 15 minutes.');
    const wholeDraft = await me.agent.post(`/api/drafts/${post.draftId}/cancel`).expect(409);
    expect(wholeDraft.body.message).toBe(refused.body.message);
    expect((await postRow(post.id)).status).toBe('failed');
    await handle.db.execute(sql`update publish_attempts set armed_at = now() - interval '16 minutes', claimed_at = now() - interval '16 minutes' where post_id = ${post.id}`);
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
  });

  it('Undo puts the post back as it was, with a fresh job', async () => {
    const post = await schedulePost(me, { text: 'Oops, keep it', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    const restored = await me.agent.post(`/api/posts/${post.id}/restore`).expect(200);
    expect(restored.body.state).toBe('scheduled');
    const row = await postRow(post.id);
    expect(row.status).toBe('scheduled');
    expect(row.canceledAt).toBeNull();
    const jobs = await queuedJobs(handle, 'publish-post', post.id);
    expect(jobs.length).toBeGreaterThanOrEqual(2);

    const repeated = await me.agent.post(`/api/posts/${post.id}/restore`).expect(409);
    expect(repeated.body.message).toBe("Builtiz couldn't undo this. Nothing was changed. Open the draft to check its posts.");
    expect((await postRow(post.id)).status).toBe('scheduled');
    expect(await queuedJobs(handle, 'publish-post', post.id)).toHaveLength(jobs.length);
  });

  it('Undo is refused once its time has passed, or the draft was scheduled again', async () => {
    const post = await schedulePost(me, { text: 'Old cancel', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    await handle.db.update(posts).set({ canceledAt: new Date(Date.now() - 5 * 60_000) }).where(eq(posts.id, post.id));
    await me.agent.post(`/api/posts/${post.id}/restore`).expect(409);

    const again = await schedulePost(me, { text: 'Second cancel', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${again.id}/cancel`).expect(200);
    const draft = (await me.agent.get(`/api/drafts/${again.draftId}`).expect(200)).body;
    const replacement = await me.agent.post(`/api/drafts/${again.draftId}/schedule`)
      .send({ revision: draft.revision, publishAt: inMinutes(40).toISOString() }).expect(201);
    const response = await me.agent.post(`/api/posts/${again.id}/restore`).expect(409);
    expect(response.body.message).toBe("Builtiz couldn't undo this. Nothing was changed. Open the draft to check its posts.");
    expect((await postRow(again.id)).status).toBe('canceled');
    expect((await postRow(replacement.body.posts[0].id)).status).toBe('scheduled');
  });

  it('Undo is refused when the post time has passed meanwhile', async () => {
    const post = await schedulePost(me, { text: 'Missed', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1000) }).where(eq(posts.id, post.id));
    const response = await me.agent.post(`/api/posts/${post.id}/restore`).expect(400);
    expect(response.body.message).toMatch(/That time has passed/);
    expect((await postRow(post.id)).status).toBe('canceled');
  });
});

describe('Update post (editing a scheduled post in place)', () => {
  it('a saved edit marks the post as changed; Update post copies the words and keeps the time', async () => {
    const post = await schedulePost(me, { text: 'First words', publishAt: inMinutes(30) });
    const draft = (await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body;
    const saved = await me.agent.patch(`/api/drafts/${post.draftId}`).send({ revision: draft.revision, text: 'Better words' }).expect(200);
    expect(saved.body.posts[0]).toMatchObject({ text: 'First words', changed: true });
    expect((await postRow(post.id)).text).toBe('First words');

    const updated = await me.agent.post(`/api/posts/${post.id}/update`).send({ reviewed: [{ postId: post.id, socialAccountId: null }], revision: saved.body.revision }).expect(200);
    expect(updated.body).toMatchObject({ text: 'Better words', changed: false, publishAt: post.publishAt, state: 'scheduled' });
    const row = await postRow(post.id);
    expect(row.text).toBe('Better words');
    expect(row.approvedAt.getTime()).toBeGreaterThan(new Date(0).getTime());
  });

  it('refuses words the person has not seen: the draft changed after the revision named', async () => {
    const post = await schedulePost(me, { text: 'One', publishAt: inMinutes(30) });
    const draft = (await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body;
    await me.agent.patch(`/api/drafts/${post.draftId}`).send({ revision: draft.revision, text: 'Two' }).expect(200);
    const response = await me.agent.post(`/api/posts/${post.id}/update`).send({ reviewed: [{ postId: post.id, socialAccountId: null }], revision: draft.revision }).expect(409);
    expect(response.body.message).toMatch(/The post was not changed/);
    expect((await postRow(post.id)).text).toBe('One');
  });

  it('refuses words past the limit, and an empty text', async () => {
    const post = await schedulePost(me, { text: 'Fine', publishAt: inMinutes(30) });
    let draft = (await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body;
    draft = (await me.agent.patch(`/api/drafts/${post.draftId}`).send({ revision: draft.revision, text: 'y'.repeat(SHORT_TEXT_LIMIT + 1) }).expect(200)).body;
    await me.agent.post(`/api/posts/${post.id}/update`).send({ reviewed: [{ postId: post.id, socialAccountId: null }], revision: draft.revision }).expect(400);
    draft = (await me.agent.patch(`/api/drafts/${post.draftId}`).send({ revision: draft.revision, text: '' }).expect(200)).body;
    await me.agent.post(`/api/posts/${post.id}/update`).send({ reviewed: [{ postId: post.id, socialAccountId: null }], revision: draft.revision }).expect(400);
    expect((await postRow(post.id)).text).toBe('Fine');
  });

  it.each(['not_on_network', 'not_found_after_check'] as const)('does not promise an earlier send failed after %s', async (problem) => {
    const post = await schedulePost(me, { text: 'Original', publishAt: inMinutes(30) });
    const draft = (await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body;
    await handle.db.update(posts).set({ status: 'failed', problem }).where(eq(posts.id, post.id));
    const answer = await me.agent.post(`/api/posts/${post.id}/update`).send({ revision: draft.revision, reviewed: [{ postId: post.id, socialAccountId: null }] }).expect(409);
    expect(answer.body.message).toBe('This post may still appear. Nothing was changed. Check the social account before trying again.');
    expect(await postRow(post.id)).toMatchObject({ status: 'failed', problem, text: 'Original' });
  });

  it.each([
    ['publishing', null, 'Builtiz is posting this now. Nothing was changed.'],
    ['unconfirmed', null, 'Builtiz is checking whether this post went out. Nothing was changed.'],
    ['unconfirmed', 'unclear', "Builtiz couldn't confirm whether this post went out. Nothing was changed. Check the social account, then tell Builtiz whether the post is there."],
    ['posted', null, 'The earlier text was posted. Your changes were not.'],
  ] as const)('describes a late edit when the post is %s (%s)', async (status, problem, message) => {
    const post = await schedulePost(me, { text: 'Original', publishAt: inMinutes(30) });
    const draft = (await me.agent.get(`/api/drafts/${post.draftId}`).expect(200)).body;
    const saved = await me.agent.patch(`/api/drafts/${post.draftId}`).send({ revision: draft.revision, text: 'Too late edit' }).expect(200);
    await handle.db.update(posts).set({ status, problem, ...(status === 'posted' ? { postedAt: new Date() } : {}) }).where(eq(posts.id, post.id));
    const response = await me.agent.post(`/api/posts/${post.id}/update`).send({ reviewed: [{ postId: post.id, socialAccountId: null }], revision: saved.body.revision }).expect(409);

    expect(response.body.message).toBe(message);
    expect(await postRow(post.id)).toMatchObject({ text: 'Original', status, problem });
  });
});

describe('the Scheduled and Posted lists', () => {
  it('lists posts not yet posted soonest first, and posted ones newest first, each of one account', async () => {
    const late = await schedulePost(me, { text: 'Third', publishAt: inMinutes(300) });
    const soon = await schedulePost(me, { text: 'First', publishAt: inMinutes(10) });
    const mid = await schedulePost(me, { text: 'Second', publishAt: inMinutes(100) });
    const posted = await schedulePost(me, { text: 'Already out', publishAt: inMinutes(20) });
    await handle.db.update(posts).set({ status: 'posted', postedAt: new Date() }).where(eq(posts.id, posted.id));
    await schedulePost(other, { text: 'Not mine', publishAt: inMinutes(15) });

    const scheduled = await me.agent.get('/api/posts?view=scheduled').expect(200);
    expect(scheduled.body.posts.map((p: { id: string }) => p.id)).toEqual([soon.id, mid.id, late.id]);
    expect(scheduled.body.total).toBe(3);
    expect(scheduled.body.posts[0]).toMatchObject({ excerpt: 'First', state: 'scheduled', network: 'test', changed: false });

    const out = await me.agent.get('/api/posts?view=posted').expect(200);
    expect(out.body.posts.map((p: { id: string }) => p.id)).toEqual([posted.id]);
    expect(out.body.posts[0].state).toBe('posted');
  });

  it('shows the states in the words people see, and leaves canceled posts out', async () => {
    const states = { publishing: 'posting', unconfirmed: 'checking', failed: 'failed' } as const;
    for (const [status, state] of Object.entries(states)) {
      const post = await schedulePost(me, { text: status, publishAt: inMinutes(30) });
      await handle.db.update(posts).set({ status: status as keyof typeof states }).where(eq(posts.id, post.id));
      const one = await me.agent.get(`/api/posts/${post.id}`).expect(200);
      expect(one.body.state).toBe(state);
    }
    const gone = await schedulePost(me, { text: 'gone', publishAt: inMinutes(30) });
    await me.agent.post(`/api/posts/${gone.id}/cancel`).expect(200);
    const list = await me.agent.get('/api/posts?view=scheduled').expect(200);
    expect(list.body.posts.map((p: { id: string }) => p.id)).not.toContain(gone.id);
    // Posting now and Checking are still on their way; Failed has a list of its own.
    expect(list.body.posts.map((p: { state: string }) => p.state).sort()).toEqual(['checking', 'posting']);
    expect(list.body.total).toBe(2);
    await me.agent.get(`/api/posts/${gone.id}`).expect(404);
  });

  it('comes in pages of 50 that join exactly', async () => {
    const draftIds: string[] = [];
    const base = Date.now() + 3_600_000;
    for (let i = 0; i < 120; i += 1) draftIds.push((await newDraft(me, `Post ${i}`)).id);
    // Several posts at the same time: the id breaks the tie, so no post is shown twice or skipped.
    await handle.db.insert(posts).values(
      draftIds.map((draftId, i) => ({ accountId: me.accountId, draftId, text: `Post ${i}`, publishAt: new Date(base + Math.floor(i / 3) * 60_000) })),
    );
    const seen: string[] = [];
    let after = '';
    for (let page = 0; page < 5; page += 1) {
      const response = await me.agent.get(`/api/posts?view=scheduled${after ? `&after=${after}` : ''}`).expect(200);
      seen.push(...response.body.posts.map((p: { id: string }) => p.id));
      expect(response.body.total).toBe(120);
      if (!response.body.next) break;
      after = response.body.next;
    }
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
  });

  it('lists failed posts on their own, newest first, whatever their date', async () => {
    const old = await schedulePost(me, { text: 'Failed long ago', publishAt: inMinutes(30) });
    const recent = await schedulePost(me, { text: 'Failed now', publishAt: inMinutes(40) });
    await schedulePost(me, { text: 'Still waiting', publishAt: inMinutes(50) });
    await handle.db.update(posts).set({ status: 'failed', publishAt: new Date(Date.now() - 90 * 86_400_000) }).where(eq(posts.id, old.id));
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, recent.id));
    const failedOther = await schedulePost(other, { text: 'Not mine', publishAt: inMinutes(30) });
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, failedOther.id));
    const failed = await me.agent.get('/api/posts?view=failed').expect(200);
    expect(failed.body.posts.map((p: { id: string }) => p.id)).toEqual([recent.id, old.id]);
    expect(failed.body.total).toBe(2);
  });

  it('counts the three lists in one answer, for one account', async () => {
    await schedulePost(me, { text: 'Waiting one', publishAt: inMinutes(30) });
    const going = await schedulePost(me, { text: 'Going out', publishAt: inMinutes(40) });
    const out = await schedulePost(me, { text: 'Out', publishAt: inMinutes(50) });
    const bad = await schedulePost(me, { text: 'Bad', publishAt: inMinutes(60) });
    const gone = await schedulePost(me, { text: 'Gone', publishAt: inMinutes(70) });
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, going.id));
    await handle.db.update(posts).set({ status: 'posted', postedAt: new Date() }).where(eq(posts.id, out.id));
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, bad.id));
    await me.agent.post(`/api/posts/${gone.id}/cancel`).expect(200);
    await schedulePost(other, { text: 'Not mine', publishAt: inMinutes(30) });
    const counts = await me.agent.get('/api/posts/counts').expect(200);
    expect(counts.body).toEqual({ scheduled: 2, posted: 1, failed: 1 });
    const fresh = await (await api.person()).agent.get('/api/posts/counts').expect(200);
    expect(fresh.body).toEqual({ scheduled: 0, posted: 0, failed: 0 });
  });

  it('searches a list by the words of the post or its title, and keeps the count of the whole list', async () => {
    await schedulePost(me, { text: 'Shipped the export button', title: 'Export', publishAt: inMinutes(30) });
    const match = await schedulePost(me, { text: 'Pricing page went live', title: 'Launch', publishAt: inMinutes(40) });
    const byTitle = await schedulePost(me, { text: 'Something else', title: 'Pricing notes', publishAt: inMinutes(50) });
    await schedulePost(other, { text: 'Pricing, not mine', publishAt: inMinutes(30) });
    const found = await me.agent.get('/api/posts?view=scheduled&q=pricing').expect(200);
    expect(found.body.posts.map((p: { id: string }) => p.id)).toEqual([match.id, byTitle.id]);
    expect(found.body.total).toBe(3);
    // % and _ are plain characters, never wildcards.
    const none = await me.agent.get('/api/posts?view=scheduled&q=%25').expect(200);
    expect(none.body.posts).toEqual([]);
  });

  it('refuses an unknown view or a broken page mark in plain words', async () => {
    const a = await me.agent.get('/api/posts?view=everything').expect(400);
    expect(a.body.message).toMatch(/Send `view`/);
    const b = await me.agent.get('/api/posts?view=scheduled&after=not-a-mark').expect(400);
    expect(b.body.message).toMatch(/where the last page ended/);
  });
});

describe('the Calendar: posts between two times', () => {
  const iso = (date: Date) => encodeURIComponent(date.toISOString());

  it('answers every live post of the account in the range, soonest first, posted and failed included', async () => {
    const start = inMinutes(60);
    const end = inMinutes(60 * 24 * 7);
    const first = await schedulePost(me, { text: 'First', publishAt: inMinutes(120) });
    const failed = await schedulePost(me, { text: 'Failed one', publishAt: inMinutes(240) });
    await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.id, failed.id));
    const posted = await schedulePost(me, { text: 'Posted one', publishAt: inMinutes(180) });
    await handle.db.update(posts).set({ status: 'posted', postedAt: new Date() }).where(eq(posts.id, posted.id));
    const gone = await schedulePost(me, { text: 'Gone', publishAt: inMinutes(200) });
    await me.agent.post(`/api/posts/${gone.id}/cancel`).expect(200);
    await schedulePost(me, { text: 'Before', publishAt: inMinutes(30) });
    await schedulePost(me, { text: 'After', publishAt: inMinutes(60 * 24 * 8) });
    await schedulePost(other, { text: 'Not mine', publishAt: inMinutes(150) });

    const range = await me.agent.get(`/api/posts?from=${iso(start)}&to=${iso(end)}`).expect(200);
    expect(range.body.posts.map((p: { id: string }) => p.id)).toEqual([first.id, posted.id, failed.id]);
    expect(range.body.posts.map((p: { state: string }) => p.state)).toEqual(['scheduled', 'posted', 'failed']);
    expect(range.body.complete).toBe(true);
  });

  it('includes a post at the first instant and leaves out one at the last', async () => {
    const start = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    const atStart = await schedulePost(me, { text: 'At start', publishAt: start });
    await schedulePost(me, { text: 'At end', publishAt: end });
    const range = await me.agent.get(`/api/posts?from=${iso(start)}&to=${iso(end)}`).expect(200);
    expect(range.body.posts.map((p: { id: string }) => p.id)).toEqual([atStart.id]);
  });

  it('says when a range holds more posts than one answer carries', async () => {
    const draftIds: string[] = [];
    for (let i = 0; i < 1001; i += 1) draftIds.push(randomUUID());
    await handle.db.insert(drafts).values(draftIds.map((id) => ({ id, accountId: me.accountId })));
    const base = Date.now() + 3_600_000;
    await handle.db.insert(posts).values(
      draftIds.map((draftId, i) => ({ accountId: me.accountId, draftId, text: `Post ${i}`, publishAt: new Date(base + i * 1000) })),
    );
    const range = await me.agent.get(`/api/posts?from=${iso(new Date(base))}&to=${iso(new Date(base + 86_400_000))}`).expect(200);
    expect(range.body.posts).toHaveLength(1000);
    expect(range.body.complete).toBe(false);
  });

  it('refuses a missing, reversed or too long range in plain words', async () => {
    const now = new Date();
    const a = await me.agent.get(`/api/posts?from=${iso(now)}`).expect(400);
    expect(a.body.message).toMatch(/Send `from` and `to`/);
    const b = await me.agent.get(`/api/posts?from=${iso(now)}&to=${iso(new Date(now.getTime() - 1000))}`).expect(400);
    expect(b.body.message).toMatch(/later than/);
    const c = await me.agent.get(`/api/posts?from=${iso(now)}&to=${iso(new Date(now.getTime() + 63 * 86_400_000))}`).expect(400);
    expect(c.body.message).toMatch(/62 days/);
    const d = await me.agent.get('/api/posts?from=yesterday&to=today').expect(400);
    expect(d.body.message).toMatch(/couldn't read/);
  });
});

describe('the account time zone', () => {
  it('is empty at first, can be set to a city name, and is refused when Builtiz does not know it', async () => {
    const person = await api.person();
    expect((await person.agent.get('/api/me').expect(200)).body.timeZone).toBeNull();
    await person.agent.patch('/api/account').send({ timeZone: 'America/Los_Angeles' }).expect(200);
    expect((await person.agent.get('/api/me').expect(200)).body.timeZone).toBe('America/Los_Angeles');
    const refused = await person.agent.patch('/api/account').send({ timeZone: 'Mars/Olympus' }).expect(400);
    expect(refused.body.message).toMatch(/time zone/);
    const [row] = await handle.db.select().from(accounts).where(eq(accounts.id, person.accountId));
    expect(row!.timeZone).toBe('America/Los_Angeles');
  });

  it('keeps a zone already chosen when the first Schedule sends the browser zone with ifUnset', async () => {
    const person = await api.person();
    const first = await person.agent.patch('/api/account').send({ timeZone: 'Asia/Kolkata', ifUnset: true }).expect(200);
    expect(first.body.timeZone).toBe('Asia/Kolkata');
    await person.agent.patch('/api/account').send({ timeZone: 'Europe/Berlin' }).expect(200);
    const late = await person.agent.patch('/api/account').send({ timeZone: 'Asia/Kolkata', ifUnset: true }).expect(200);
    expect(late.body.timeZone).toBe('Europe/Berlin');
  });
});

describe('end to end', () => {
  it('a scheduled post is posted on time, once, by the worker', async () => {
    const worker = await createQueue(process.env.DATABASE_URL!, { role: 'worker', pollingIntervalSeconds: 0.5 });
    await worker.startPublishWorker(async ({ postId }, signal) => {
      await publishPost({ db: handle.db, network, queue: worker }, postId, signal);
    });
    try {
      const post = await schedulePost(me, { text: 'On time', publishAt: inMinutes(5) });
      // Bring its time forward to now + 2 s, as Change time would, without waiting minutes.
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() + 2000) }).where(eq(posts.id, post.id));
      await worker.schedulePublish(post.id, me.accountId, new Date(Date.now() + 2000));
      const row = await waitFor(async () => {
        const r = await postRow(post.id);
        return r.status === 'posted' ? r : undefined;
      }, 20_000);
      expect(row.postedAt).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(network.records(post.id)).toBe(1);
      const out = await me.agent.get('/api/posts?view=posted').expect(200);
      expect(out.body.posts.map((p: { id: string }) => p.id)).toContain(post.id);
    } finally {
      await worker.stop();
    }
  });
});

describe('an account waiting for deletion', () => {
  it('blocks new schedules, time changes and Undo of a cancellation while keeping cancellation available', async () => {
    const person = await api.person();
    const post = await schedulePost(person, { text: 'Waiting', publishAt: inMinutes(25) });
    const draft = await newDraft(person);
    await handle.db.update(accounts).set({ deletionRequestedAt: new Date() }).where(eq(accounts.id, person.accountId));
    for (const when of [{ now: true }, { publishAt: inMinutes(30).toISOString() }]) {
      const response = await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, ...when }).expect(400);
      expect(response.body.message).toContain('Posting is paused');
    }
    await person.agent.patch(`/api/posts/${post.id}`).send({ ifSocialAccountId: null, publishAt: inMinutes(90).toISOString() }).expect(400);
    expect(await queuedJobs(handle, 'publish-post', post.id)).toHaveLength(1);
    await person.agent.post(`/api/posts/${post.id}/cancel`).expect(200);
    const undo = await person.agent.post(`/api/posts/${post.id}/restore`).expect(400);
    expect(undo.body.message).toContain('Posting is paused');
    expect(undo.body.message).not.toContain('Open its draft');
    expect((await postRow(post.id)).status).toBe('canceled');
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
    await schedulePost(other, { text: 'Independent', publishAt: inMinutes(25) });
  });
});
