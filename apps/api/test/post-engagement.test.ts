import { randomUUID } from 'node:crypto';
import type { Http, HttpAnswer } from '@builtiz/connectors';
import { isPostEngagement } from '@builtiz/contracts';
import { posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { freshDb, testApp, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

const DID = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const URI = `at://${DID}/app.bsky.feed.post/3k44deefqdk2g`;
const AT = new Date('2026-12-10T12:00:00Z');
const ANSWER = { status: 'available', likes: 0, replies: 3, reposts: null, quotes: 1 };
const upstream = vi.fn<Http['request']>();

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let owner: TestPerson;
let other: TestPerson;

function reply(status: number, value: unknown): HttpAnswer {
  return { status, headers: {}, body: Buffer.from(JSON.stringify(value)) };
}

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(process.env.DATABASE_URL!, { role: 'api' });
  api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, { request: upstream }) });
  other = await api.person();
});

beforeEach(async () => {
  upstream.mockReset();
  upstream.mockResolvedValue(reply(200, { posts: [{ uri: URI, likeCount: 0, replyCount: 3, quoteCount: 1 }] }));
  owner = await api.person();
});

afterAll(async () => {
  await api?.close();
  await queue?.stop();
  await handle?.pool.end();
});

async function fixture(person: TestPerson, overrides: Partial<typeof posts.$inferInsert> = {}) {
  const draft = await person.agent.post('/api/drafts').send({ title: 'Sample post', text: 'Sample delivery text' }).expect(201);
  const network = overrides.network ?? 'bluesky';
  const status = overrides.status ?? 'posted';
  let socialAccountId: string | null = null;
  if (network === 'bluesky') {
    const [account] = await handle.db.insert(socialAccounts).values({
      accountId: person.accountId, network, networkAccountId: DID, handle: 'sample.example', status: 'disconnected',
    }).returning({ id: socialAccounts.id });
    socialAccountId = account!.id;
  }
  const [post] = await handle.db.insert(posts).values({
    accountId: person.accountId, draftId: draft.body.id, text: 'Sample delivery text', publishAt: AT,
    externalId: URI, postedAt: status === 'posted' ? AT : null, status, network, socialAccountId, ...overrides,
  }).returning({ id: posts.id });
  return post!.id;
}

const path = (id: string) => `/api/posts/${id}/engagement`;

it('uses only the eligible stored post URI, with neither forwarded credentials nor exposed ID', async () => {
  const id = await fixture(owner);
  const response = await owner.agent.get(path(id) + '?uri=https://ignored.example')
    .set('x-builtiz-account', owner.accountId).expect('cache-control', 'private, no-store').expect(200);
  expect(response.body).toEqual(ANSWER);
  expect(isPostEngagement(response.body)).toBe(true);
  expect(upstream).toHaveBeenCalledOnce();
  const request = upstream.mock.calls[0]![0];
  expect(request.method).toBe('GET');
  expect(request.headers).toBeUndefined();
  const url = new URL(request.url);
  expect(url.origin).toBe('https://public.api.bsky.app');
  expect(url.searchParams.getAll('uris')).toEqual([URI]);
});

it('requires sign-in and treats another account’s post the same as an unknown post', async () => {
  const id = await fixture(owner);
  const unknown = await other.agent.get(path(randomUUID())).expect(404);
  const hidden = await other.agent.get(path(id)).expect('cache-control', 'private, no-store').expect(404);
  expect(hidden.body).toEqual(unknown.body);
  await other.agent.get(path(id)).set('x-builtiz-account', owner.accountId).expect(403);
  await api.browser().get(path(id)).expect(401);
  expect(upstream).not.toHaveBeenCalled();
});

it.each([{ status: 'unconfirmed' }, { network: 'fake' }, { postedAt: null }] as const)(
  'does not query Bluesky for an ineligible row (%j)', async (fixtureOverrides) => {
    const id = await fixture(owner, fixtureOverrides);
    await owner.agent.get(path(id)).expect(404);
    await owner.agent.get(path(encodeURIComponent(URI))).expect(404);
    expect(upstream).not.toHaveBeenCalled();
  },
);

it('can report unavailable on a confirmed row without an external ID without calling the provider', async () => {
  const id = await fixture(owner, { externalId: null });
  const response = await owner.agent.get(path(id)).expect(200);
  expect(response.body).toEqual({ status: 'unavailable' });
  expect(upstream).not.toHaveBeenCalled();
});

it('distinguishes a missing public view from a provider outage and keeps neither response', async () => {
  const id = await fixture(owner);
  upstream.mockResolvedValueOnce(reply(200, { posts: [] })).mockResolvedValueOnce(reply(503, { message: 'sample private upstream detail' }));
  const unavailable = await owner.agent.get(path(id)).expect('cache-control', 'private, no-store').expect(200);
  expect(unavailable.body).toEqual({ status: 'unavailable' });
  const failed = await owner.agent.get(path(id)).expect('cache-control', 'private, no-store').expect(503);
  expect(failed.text).not.toContain('sample private upstream detail');
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('limits a concurrent burst per account and keeps another account’s own allowance', async () => {
  const id = await fixture(owner);
  const otherId = await fixture(other);
  const answers = await Promise.all(Array.from({ length: 13 }, () => owner.agent.get(path(id))));
  const allowed = answers.filter(({ status }) => status === 200);
  const refused = answers.filter(({ status }) => status === 429);
  expect(allowed).toHaveLength(12);
  expect(refused).toHaveLength(1);
  expect(refused[0]!.headers['retry-after']).toMatch(/^\d+$/);
  expect(refused[0]!.headers['cache-control']).toBe('private, no-store');
  expect(upstream).toHaveBeenCalledTimes(12);
  await other.agent.get(path(otherId)).expect(200);
  expect(upstream).toHaveBeenCalledTimes(13);
});

const MASTODON_ID = '114511234567890123';
const MASTODON_SERVER = 'https://social.example';
const statusView = {
  id: MASTODON_ID, account: { id: '24', acct: 'alice' }, visibility: 'public', reblog: null,
  uri: `${MASTODON_SERVER}/users/alice/statuses/${MASTODON_ID}`,
  favourites_count: 0, replies_count: 3, reblogs_count: 7, content: 'Private upstream detail',
};

async function mastodonDelivery(person: TestPerson, serverUrl = MASTODON_SERVER) {
  const [account] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network: 'mastodon', networkAccountId: '24@social.example',
    handle: 'alice@social.example', serverUrl, status: 'disconnected',
  }).returning({ id: socialAccounts.id });
  return fixture(person, { network: 'mastodon', externalId: MASTODON_ID, socialAccountId: account!.id });
}

it('gets only public Mastodon counts from the stored home server without forwarding credentials', async () => {
  const id = await mastodonDelivery(owner);
  upstream.mockResolvedValueOnce(reply(200, statusView));
  await other.agent.get(path(id)).expect(404);
  expect(upstream).not.toHaveBeenCalled();
  const result = await owner.agent.get(path(id) + '?serverUrl=https://elsewhere.example&statusId=99')
    .expect('cache-control', 'private, no-store').expect(200);
  expect(result.body).toEqual({ status: 'available', network: 'mastodon', favourites: 0, replies: 3, boosts: 7, acceptedQuotes: null });
  expect(isPostEngagement(result.body)).toBe(true);
  expect(isPostEngagement({ ...result.body, acceptedQuotes: -1 })).toBe(false);
  expect(isPostEngagement({ ...ANSWER, network: 'mastodon' })).toBe(false);
  expect(isPostEngagement({ ...ANSWER, network: 'other' })).toBe(false);
  expect(upstream).toHaveBeenCalledOnce();
  const request = upstream.mock.calls[0]![0];
  expect(request.url).toBe(`${MASTODON_SERVER}/api/v1/statuses/${MASTODON_ID}`);
  expect(request.method).toBe('GET');
  expect(Object.keys(request.headers ?? {}).map(key => key.toLowerCase())).not.toContain('authorization');
});

it('never uses a post link or user input as the server for a Mastodon lookup', async () => {
  const id = await mastodonDelivery(owner, '');
  const missing = await owner.agent.get(path(id) + '?serverUrl=https://example.net').expect(200);
  expect(missing.body).toEqual({ status: 'unavailable' });
  expect(upstream).not.toHaveBeenCalled();
});

it('keeps unavailable Mastodon posts distinct from temporary failures', async () => {
  const id = await mastodonDelivery(owner);
  upstream.mockResolvedValueOnce(reply(404, {})).mockResolvedValueOnce(reply(503, statusView));
  const missing = await owner.agent.get(path(id)).expect(200);
  expect(missing.body).toEqual({ status: 'unavailable' });
  const failed = await owner.agent.get(path(id)).expect(503);
  expect(failed.text).not.toContain(statusView.content);
  expect(failed.text).not.toContain(MASTODON_SERVER);
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('shares one lookup limit across both networks', async () => {
  const sky = await fixture(owner);
  const mastodon = await mastodonDelivery(owner);
  for (let i = 0; i < 12; i++) await owner.agent.get(path(sky)).expect(200);
  await owner.agent.get(path(mastodon)).expect(429);
  expect(upstream).toHaveBeenCalledTimes(12);
});
