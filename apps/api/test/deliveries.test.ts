import { isPostPage } from '@builtiz/contracts';
import { drafts, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { freshDb, testApp, type TestApp, type TestPerson } from './helpers.js';

const FROM = '2026-12-05T00:00:00-08:00';
const TO = '2026-12-06T00:00:00-08:00';
const IN_RANGE = new Date('2026-12-05T22:13:12Z');
const OLD_PUBLISH_TIME = new Date('2025-06-10T08:00:00Z');

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let owner: TestPerson;
let other: TestPerson;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(process.env.DATABASE_URL!, { role: 'api' });
  api = await testApp(handle, queue);
  other = await api.person();
});

beforeEach(async () => {
  owner = await api.person();
});

afterAll(async () => {
  await api?.close();
  await queue?.stop();
  await handle?.pool.end();
});

async function place(person: TestPerson, network: 'bluesky' | 'linkedin' = 'bluesky') {
  const [row] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network, networkAccountId: 'sample-account', handle: 'sample.test', status: 'disconnected',
  }).returning({ id: socialAccounts.id });
  return row!.id;
}

async function newDraft(person: TestPerson) {
  const [row] = await handle.db.insert(drafts).values({ accountId: person.accountId, title: 'Sample delivery' }).returning({ id: drafts.id });
  return row!.id;
}

async function delivery(person: TestPerson, socialAccountId: string | null, overrides: Partial<typeof posts.$inferInsert> = {}) {
  const [row] = await handle.db.insert(posts).values({
    accountId: person.accountId, draftId: overrides.draftId ?? await newDraft(person), socialAccountId,
    network: 'bluesky', text: 'Sample published text', publishAt: OLD_PUBLISH_TIME, status: 'posted', postedAt: IN_RANGE,
    ...overrides,
  }).returning({ id: posts.id });
  return row!.id;
}

const path = (from = FROM, to = TO) => '/api/posts/deliveries?' + new URLSearchParams({ from, to });

it('reads only the owner’s real deliveries inside the half-open range, sorted by actual delivery time', async () => {
  const bluesky = await place(owner);
  const linkedin = await place(owner, 'linkedin');
  const otherPlace = await place(other);
  const draftId = await newDraft(owner);

  const first = await delivery(owner, bluesky, { draftId, postedAt: new Date(FROM), publishAt: new Date('2026-12-04T07:00:00Z') });
  const late = await delivery(owner, linkedin, { network: 'linkedin', draftId });
  await delivery(owner, bluesky, { postedAt: new Date(TO) });
  await delivery(owner, bluesky, { postedAt: new Date(new Date(FROM).getTime() - 1) });
  await delivery(owner, bluesky, { status: 'unconfirmed' });
  await delivery(owner, bluesky, { postedAt: null });
  await delivery(owner, null, { network: 'fake' });
  await delivery(other, otherPlace);

  const answer = await owner.agent.get(path()).expect('cache-control', 'private, no-store').expect(200);
  expect(isPostPage(answer.body)).toBe(true);
  expect(answer.body.posts.map(({ id }: { id: string }) => id)).toEqual([late, first]);
  expect(answer.body.posts[0]).toMatchObject({ postedAt: IN_RANGE.toISOString(), publishAt: OLD_PUBLISH_TIME.toISOString() });
  expect(answer.body).toMatchObject({ total: 1, next: null });
  await api.browser().get(path()).expect(401);
  await other.agent.get(path()).set('x-builtiz-account', owner.accountId).expect(403);
});

it('includes a late confirmation on the next range read even when it was originally scheduled outside the period', async () => {
  const bluesky = await place(owner);
  const id = await delivery(owner, bluesky, { status: 'unconfirmed', postedAt: null });
  const before = await owner.agent.get(path()).expect(200);
  expect(before.body).toEqual({ posts: [], total: 0, next: null });

  await handle.db.update(posts).set({ status: 'posted', postedAt: IN_RANGE }).where(eq(posts.id, id));
  const after = await owner.agent.get(path()).expect(200);
  expect(after.body).toMatchObject({ total: 1, next: null, posts: [{ id, postedAt: IN_RANGE.toISOString() }] });
});

it('accepts a 90-day local period spanning the fall clock change', async () => {
  await owner.agent.get(path('2026-09-01T00:00:00-07:00', '2026-11-30T00:00:00-08:00')).expect(200);
});

it.each([
  ['2026-10-01T00:00:00Z', '2026-12-31T00:00:00.001Z'],
  ['2026-02-30T00:00:00Z', '2026-03-04T00:00:00Z'],
  ['2026-12-05', TO],
  [FROM, FROM],
  [TO, FROM],
])('refuses invalid or overly wide periods (%s to %s)', async (from, to) => {
  const refused = await owner.agent.get(path(from, to)).expect(400);
  expect(refused.body.code).toBe('delivery_dates_invalid');
});

it('refuses a range above 2,000 deliveries without returning a partial result', async () => {
  const bluesky = await place(owner);
  await handle.pool.query(`
    with made as (
      insert into drafts (account_id, title)
      select $1, 'Sample account history' from generate_series(1, 2001)
      returning id
    )
    insert into posts (account_id, draft_id, social_account_id, network, text, status, publish_at, posted_at)
    select $1, id, $2, 'bluesky', 'Sample published text', 'posted', $3, $4 from made
  `, [owner.accountId, bluesky, OLD_PUBLISH_TIME, IN_RANGE]);
  const refused = await owner.agent.get(path()).expect(400);
  expect(refused.body.code).toBe('delivery_limit_exceeded');
  expect(refused.body.message).toMatch(/Choose a shorter period/);
  expect(refused.body.posts).toBeUndefined();
});
