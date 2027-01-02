import { randomUUID } from 'node:crypto';
import type { Http } from '@builtiz/connectors';
import { drafts, postEngagementObservations, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { xAccountLabel } from '../src/assistant-account-label.js';
import { buildMcpServer, type ToolDeps } from '../src/assistant-tools.js';
import { createNetworks } from '../src/networks/networks.js';
import { freshDb, seedPost, testApp, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

const DID = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const URI = `at://${DID}/app.bsky.feed.post/3k44deefqdk2g`;
const AT = new Date('2026-12-10T12:00:00Z');
const upstream = vi.fn<Http['request']>();

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let owner: TestPerson;
let other: TestPerson;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(process.env.DATABASE_URL!, { role: 'api' });
  api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, { request: upstream }) });
});

beforeEach(async () => {
  owner = await api.person();
  other = await api.person();
  upstream.mockReset();
  upstream.mockResolvedValue({ status: 200, headers: {}, body: Buffer.from(JSON.stringify({
    posts: [{ uri: URI, likeCount: 0, replyCount: 3, quoteCount: 1 }],
  })) });
});

afterAll(async () => {
  await api?.close();
  await queue?.stop();
  await handle?.pool.end();
});

async function place(person: TestPerson, network: 'bluesky' | 'mastodon' = 'bluesky') {
  const [row] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network, networkAccountId: DID, handle: 'sample.example', status: 'connected',
  }).returning({ id: socialAccounts.id });
  return row!.id;
}

async function tool(person: TestPerson, name: string, args: Record<string, unknown>) {
  const assistant = { id: randomUUID(), accountId: person.accountId, userId: person.accountId, name: 'Test assistant', canPost: false, connected: true };
  const handler = createMcpHandler(() => buildMcpServer({
    db: handle.db, http: { request: upstream }, appUrl: api.config.appUrl,
    assistant, scopes: ['drafts'], posting: {} as ToolDeps['posting'],
  }), { legacy: 'stateless' });
  const response = await handler.fetch(new Request('https://builtiz.example/mcp', {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  expect(response.status).toBe(200);
  const body = await response.text();
  return JSON.parse(body.split('\n').find((line) => line.startsWith('data: '))?.slice(6) ?? body).result;
}

it('counts confirmed deliveries per owner and network with distinct drafts', async () => {
  const socialAccountId = await place(owner);
  const otherPlace = await place(other);
  const details = { status: 'posted' as const, network: 'bluesky', publishAt: AT, postedAt: AT, text: 'sample' };
  const one = await seedPost(handle, { ...details, socialAccountId, accountId: owner.accountId });
  const mastodon = await place(owner, 'mastodon');
  await handle.db.insert(posts).values({ ...details, status: 'posted', network: 'mastodon', draftId: one.draftId, socialAccountId: mastodon, accountId: owner.accountId });
  await seedPost(handle, { ...details, status: 'scheduled', socialAccountId, accountId: owner.accountId });
  await seedPost(handle, { ...details, socialAccountId: otherPlace, accountId: other.accountId });
  const dates = { from: '2026-12-10T11:00:00Z', to: '2026-12-10T13:00:00Z' };
  const summary = await tool(owner, 'get_publishing_summary', dates);
  expect(summary.structuredContent).toMatchObject({ posts: 1, deliveries: 2, byNetwork: [
    { network: 'bluesky', deliveries: 1 }, { network: 'mastodon', deliveries: 1 },
  ] });
  const filtered = await tool(owner, 'get_publishing_summary', { ...dates, network: 'bluesky' });
  expect(filtered.structuredContent).toMatchObject({
    posts: 1, deliveries: 1, recentDeliveries: [{ id: one.id, socialAccountId }],
  });
  expect((await tool(owner, 'get_publishing_summary', { ...dates, socialAccountId: otherPlace })).isError).toBe(true);
  expect(upstream).not.toHaveBeenCalled();
});

it('links to the signed-in report for the exact dates and optional filters without the search text', async () => {
  const socialAccountId = await place(owner);
  const dates = { from: '2026-12-10T03:15:00-08:00', to: '2026-12-10T05:30:00.701-08:00' };
  const expectedDates = { timeZone: 'UTC', workspace: owner.accountId.slice(-12), from: '2026-12-10T11:15:00.000Z', to: '2026-12-10T13:30:00.701Z' };
  const summary = await tool(owner, 'get_publishing_summary', { ...dates, search: '   ' });
  const summaryLink = new URL(summary.structuredContent.analyticsLink);
  expect(summaryLink.origin + summaryLink.pathname).toBe(`${api.config.appUrl}/analytics`);
  expect(Object.fromEntries(summaryLink.searchParams)).toEqual(expectedDates);
  expect(summary.content[0].text).toContain('sign in if needed');
  expect(summary.content[0].text).not.toContain('Enter the same search');

  const search = 'Private title & account=other';
  const args = { ...dates, network: 'bluesky', socialAccountId: socialAccountId.toUpperCase(), search };
  const filtered = await tool(owner, 'get_publishing_summary', args);
  const filteredLink = new URL(filtered.structuredContent.analyticsLink);
  expect(Object.fromEntries(filteredLink.searchParams)).toEqual({
    ...expectedDates, network: 'bluesky', account: socialAccountId, reapplySearch: '1',
  });
  expect(filtered.content[0].text).toContain('Enter the same search to see these results.');
  expect(upstream).not.toHaveBeenCalled();
});

it('searches titles and displayed excerpts before counting, including saved names for disconnected destinations', async () => {
  const [place] = await handle.db.insert(socialAccounts).values({
    accountId: owner.accountId, network: 'linkedin', networkAccountId: randomUUID(), handle: '', name: 'Workshop', status: 'disconnected',
  }).returning();
  const delivery = {
    accountId: owner.accountId, socialAccountId: place!.id, network: 'linkedin', status: 'posted' as const, publishAt: AT, postedAt: AT,
  };
  const first = await seedPost(handle, { ...delivery, text: 'Sunday    hours' });
  await handle.db.update(drafts).set({ title: 'Fall release' }).where(eq(drafts.id, first.draftId));
  await seedPost(handle, { ...delivery, text: 'x'.repeat(500) + ' Sunday hours' });
  const period = { from: '2026-12-10T11:00:00Z', to: '2026-12-10T13:00:00Z', socialAccountId: place!.id };
  for (const search of ['  SUNDAY hours ', 'release']) {
    const summary = await tool(owner, 'get_publishing_summary', { ...period, search });
    expect(summary.structuredContent).toMatchObject({
      posts: 1, deliveries: 1, byNetwork: [{ network: 'linkedin', deliveries: 1 }],
      recentDeliveries: [{ id: first.id, accountName: 'Workshop', accountState: 'disconnected' }],
    });
  }
  const excluded = await tool(owner, 'get_publishing_summary', { ...period, search: 'release', network: 'mastodon' });
  expect(excluded.structuredContent).toMatchObject({ posts: 0, deliveries: 0, recentDeliveries: [] });
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  { season: 'no saved time zone', timeZone: null, from: '2026-09-01T00:00:00Z', to: '2026-11-30T00:00:00Z' },
  { season: 'spring clock change', timeZone: 'America/Los_Angeles', from: '2026-01-20T08:00:00Z', to: '2026-04-20T07:00:00Z' },
  { season: 'fall clock change', timeZone: 'America/Los_Angeles', from: '2026-09-01T07:00:00Z', to: '2026-11-30T08:00:00Z' },
])('allows 90 local dates during $season and rejects a millisecond on the next date', async ({ timeZone, from, to }) => {
  if (timeZone) await owner.agent.patch('/api/account').send({ timeZone }).expect(200);
  const socialAccountId = await place(owner);
  // The exclusive end is never part of the report, even if a delivery occurs at that exact instant.
  const postedAt = new Date(to);
  await seedPost(handle, {
    status: 'posted', network: 'bluesky', text: 'at the boundary', socialAccountId,
    accountId: owner.accountId, publishAt: postedAt, postedAt,
  });
  const allowed = await tool(owner, 'get_publishing_summary', { from, to });
  expect(allowed.structuredContent).toMatchObject({
    from: new Date(from).toISOString(), to: postedAt.toISOString(), timeZone, deliveries: 0,
  });
  expect(new URL(allowed.structuredContent.analyticsLink).searchParams.get('timeZone')).toBe(timeZone ?? 'UTC');
  const tooLong = await tool(owner, 'get_publishing_summary', {
    from, to: new Date(postedAt.getTime() + 1).toISOString(),
  });
  expect(tooLong).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('90 calendar days') }] });
});

it('shares the web and MCP provider reader, keeps zero and missing counts separate, and deduplicates observations', async () => {
  const id = (await seedPost(handle, {
    accountId: owner.accountId, socialAccountId: await place(owner), text: 'sample', status: 'posted',
    network: 'bluesky', externalId: URI, publishAt: AT, postedAt: AT,
  })).id;
  const expected = { likes: 0, replies: 3, reposts: null, quotes: 1 };
  const missing = await tool(other, 'get_post_performance', { id: randomUUID() });
  const hidden = await tool(other, 'get_post_performance', { id });
  expect(hidden).toEqual(missing);
  expect(upstream).not.toHaveBeenCalled();
  // Keep the assistant and web refresh in the same UTC hour even across an hour boundary.
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(AT);
    const performance = await tool(owner, 'get_post_performance', { id });
    expect(performance.structuredContent).toMatchObject({
      status: 'available', network: 'bluesky', counts: expected, observedAt: expect.any(String),
      coverage: { reported: ['likes', 'replies', 'quotes'] },
      history: { complete: true, observations: [{ network: 'bluesky', counts: expected, observedAt: expect.any(String) }] },
    });
    // The assistant alone can create the first observation. A web refresh shares its hourly limit.
    await owner.agent.get(`/api/posts/${id}/engagement`).expect(200, { status: 'available', ...expected });
  } finally {
    vi.useRealTimers();
  }
  const observations = await handle.db.select().from(postEngagementObservations).where(eq(postEngagementObservations.postId, id));
  expect(observations).toHaveLength(1);
  expect(observations[0]).toMatchObject({ postId: id, accountId: owner.accountId, counts: expected });
  await handle.db.delete(posts).where(eq(posts.id, id));
  expect(await handle.db.select().from(postEngagementObservations).where(eq(postEngagementObservations.postId, id))).toEqual([]);
});

it('shows other deliveries in the same minute on a selected account without reserving it', async () => {
  const destination = await place(owner);
  const otherPlace = await place(other);
  const time = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 3_600_000);
  const inMinute = new Date(time.getTime() + 15_000);
  await seedPost(handle, { accountId: owner.accountId, socialAccountId: destination, text: 'sample', status: 'scheduled', network: 'bluesky', publishAt: inMinute });
  await seedPost(handle, { accountId: owner.accountId, socialAccountId: destination, text: 'sample', status: 'canceled', network: 'bluesky', publishAt: inMinute });
  const free = new Date(time.getTime() + 60_000);
  await seedPost(handle, { accountId: other.accountId, socialAccountId: otherPlace, text: 'sample', status: 'scheduled', network: 'bluesky', publishAt: free });
  const times = [time.toISOString(), free.toISOString()];
  const check = await tool(owner, 'check_schedule_availability', { socialAccountIds: [destination], times });
  expect(check.structuredContent).toMatchObject({
    candidates: [
      { publishAt: times[0], accounts: [{ id: destination, conflicts: [{ state: 'scheduled', count: 1 }] }] },
      { publishAt: times[1], accounts: [{ id: destination, conflicts: [] }] },
    ],
  });
  expect((await tool(owner, 'check_schedule_availability', { socialAccountIds: [destination, otherPlace], times })).isError).toBe(true);
  const tooSoon = await tool(owner, 'check_schedule_availability', {
    socialAccountIds: [destination], times: [new Date(Date.now() + 120_000).toISOString()],
  });
  expect(tooSoon.isError).toBe(true);
  expect(upstream).not.toHaveBeenCalled();
});

it('uses Builtiz account labels for X summaries and schedule checks', async () => {
  const [first, second] = await handle.db.insert(socialAccounts).values([
    { accountId: owner.accountId, network: 'x', networkAccountId: '671011', handle: 'private_one', name: 'Private One' },
    { accountId: owner.accountId, network: 'x', networkAccountId: '671012', handle: 'private_two', name: 'Private Two' },
  ]).returning();
  const delivery = await seedPost(handle, {
    accountId: owner.accountId, socialAccountId: first!.id, network: 'x',
    text: 'An original member-authored post', status: 'posted', publishAt: AT, postedAt: AT,
    externalId: '671013', url: 'https://x.com/private_one/status/671013',
  });
  const period = { from: '2026-12-10T11:00:00Z', to: '2026-12-10T13:00:00Z' };
  const summary = await tool(owner, 'get_publishing_summary', period);
  expect(summary.structuredContent).toMatchObject({
    deliveries: 1, recentDeliveries: [{
      id: delivery.id, socialAccountId: first!.id, handle: null, accountName: xAccountLabel(first!.id),
      link: `${api.config.appUrl}/drafts/${delivery.draftId}?view=posted`,
    }],
  });

  const time = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 3_600_000);
  await seedPost(handle, {
    accountId: owner.accountId, socialAccountId: second!.id, network: 'x',
    text: 'Another original post', status: 'scheduled', publishAt: time,
  });
  const check = await tool(owner, 'check_schedule_availability', {
    socialAccountIds: [first!.id, second!.id], times: [time.toISOString()],
  });
  expect(check.structuredContent.candidates[0].accounts).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: first!.id, handle: null, accountName: xAccountLabel(first!.id), conflicts: [] }),
    expect.objectContaining({ id: second!.id, handle: null, accountName: xAccountLabel(second!.id), conflicts: [{ state: 'scheduled', count: 1 }] }),
  ]));
  expect(xAccountLabel(first!.id)).not.toEqual(xAccountLabel(second!.id));

  for (const reply of [summary, check]) {
    expect(JSON.stringify(reply)).not.toMatch(/private_one|private_two|Private One|Private Two|671011|671012|671013|https:\/\/x\.com/);
  }
  expect(upstream).not.toHaveBeenCalled();
});
