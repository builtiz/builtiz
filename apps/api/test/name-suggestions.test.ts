import { HttpFailure, type Http, type HttpAnswer, type HttpRequest } from '@builtiz/connectors';
import { startBlueskyStandIn } from '@builtiz/connectors/testing';
import { isNameSuggestions } from '@builtiz/contracts';
import { socialAccountSecrets, socialAccounts, type DbHandle, type SocialNetwork } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callLimitsOf } from '../src/call-limit.js';
import { NAME_SEARCHES_PER_MINUTE } from '../src/name-suggestions.controller.js';
import { BLUESKY_SEARCH_URL, mastodonPauseKey, searchBluesky } from '../src/name-suggestions.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Names suggested after `@`: Builtiz asks Bluesky's public search or the person's own Mastodon server, so no sign-in
 * reaches the browser. A search that fails gives no people, never a refusal, and the letters typed are never logged.
 */

type Answer = (request: HttpRequest) => Promise<HttpAnswer>;

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let networks: Networks;
/** Every call the API made to a network. */
let calls: HttpRequest[];
/** How the stand-in networks answer: set per test. */
let answer: Answer;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpAnswer => ({
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body: Buffer.from(JSON.stringify(body)),
});

const BLUESKY_PEOPLE = {
  actors: [
    { did: 'did:plc:jo', handle: 'jo.bsky.social', displayName: 'Jo Lindqvist', avatar: 'https://cdn.bsky.app/jo.jpg' },
    { did: 'did:plc:joe', handle: 'joe.example.com', displayName: '' },
    { did: 'did:plc:bad', handle: 'handle.invalid', displayName: 'Broken' },
  ],
};
const MASTODON_PEOPLE = [
  { id: '1', username: 'jo', acct: 'jo', display_name: 'Jo on Fosstodon', avatar: 'https://files.example/jo.png' },
  { id: '2', username: 'joanna', acct: 'joanna@mastodon.social', display_name: '  ' },
];

/** The networks as the tests answer them: Bluesky's search and each Mastodon server, by address. */
const standardAnswer: Answer = async (request) => {
  const url = new URL(request.url);
  if (url.host === 'public.api.bsky.app') return json(200, BLUESKY_PEOPLE);
  if (url.pathname === '/api/v1/accounts/search') return json(200, MASTODON_PEOPLE, { 'x-ratelimit-remaining': '290', 'x-ratelimit-reset': new Date(Date.now() + 120_000).toISOString() });
  return json(404, {});
};

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  const http: Http = {
    request(request) {
      calls.push(request);
      return answer(request);
    },
  };
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, http);
  api = await testApp(handle, queue, { networks });
});
beforeEach(() => {
  calls = [];
  answer = standardAnswer;
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

let made = 0;
/** A connected social account of the person's, with a stored sign-in for Mastodon. */
async function connected(person: TestPerson, network: SocialNetwork, options: { server?: string; status?: 'connected' | 'needs_reconnecting' } = {}): Promise<string> {
  made += 1;
  const [row] = await handle.db
    .insert(socialAccounts)
    .values({
      accountId: person.accountId,
      network,
      networkAccountId: `${network}-${made}-${person.accountId}`,
      handle: `me${made}`,
      serverUrl: network === 'mastodon' ? (options.server ?? `https://server${made}.example`) : '',
      ...(options.status ? { status: options.status } : {}),
    })
    .returning();
  await handle.db.insert(socialAccountSecrets).values({
    socialAccountId: row!.id,
    secrets: networks.keys!.encrypt(JSON.stringify({ token: `token-${made}` }), `social_account_secrets:${row!.id}:secrets`),
  });
  return row!.id;
}

const suggest = (person: TestPerson, body: unknown) => person.agent.post('/api/name-suggestions').send(body as object);

function expectStatus<T extends { status: number; body: any }>(reply: T, status: number): T {
  expect(reply.status, JSON.stringify(reply.body)).toBe(status);
  return reply;
}

describe('name suggestions', () => {
  it("answers Bluesky's and Mastodon's people, name and handle only, in the order the accounts were named", async () => {
    const maya = await api.person();
    const mastodon = await connected(maya, 'mastodon', { server: 'https://fosstodon.example' });
    const bluesky = await connected(maya, 'bluesky');
    const reply = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [mastodon, bluesky] }), 200);
    expect(isNameSuggestions(reply.body)).toBe(true);
    expect(reply.body).toEqual({
      groups: [
        {
          socialAccountId: mastodon,
          network: 'mastodon',
          people: [
            { name: 'Jo on Fosstodon', handle: 'jo' },
            { name: 'joanna@mastodon.social', handle: 'joanna@mastodon.social' },
          ],
        },
        {
          socialAccountId: bluesky,
          network: 'bluesky',
          people: [
            { name: 'Jo Lindqvist', handle: 'jo.bsky.social' },
            { name: 'joe.example.com', handle: 'joe.example.com' },
          ],
        },
      ],
    });
    const sky = calls.find((call) => call.url.startsWith('https://public.api.bsky.app/'))!;
    expect(sky.url).toBe('https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead?q=jo&limit=5');
    expect(sky.headers?.authorization).toBeUndefined();
    const server = calls.find((call) => call.url.startsWith('https://fosstodon.example/'))!;
    expect(server.url).toBe('https://fosstodon.example/api/v1/accounts/search?q=jo&limit=5&resolve=false');
    expect(server.headers?.authorization).toMatch(/^Bearer token-\d+$/);
    for (const call of calls) expect(call.timeoutMs).toBeLessThanOrEqual(2_500);
  });

  it('asks Bluesky once however many Bluesky accounts are named, under the first one', async () => {
    const maya = await api.person();
    const first = await connected(maya, 'bluesky');
    const second = await connected(maya, 'bluesky');
    const reply = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [second, first] }), 200);
    expect(reply.body.groups.map((group: { socialAccountId: string }) => group.socialAccountId)).toEqual([second]);
    expect(calls).toHaveLength(1);
  });

  it("skips another person's account, an unknown id, a disconnected one and other networks, without saying which", async () => {
    const maya = await api.person();
    const sam = await api.person();
    const samsMastodon = await connected(sam, 'mastodon');
    const samsBluesky = await connected(sam, 'bluesky');
    const mayasX = await connected(maya, 'x');
    const waiting = await connected(maya, 'mastodon', { status: 'needs_reconnecting' });
    const reply = expectStatus(
      await suggest(maya, { query: 'jo', socialAccountIds: [samsMastodon, samsBluesky, mayasX, waiting, '00000000-0000-4000-8000-000000000000', 'not-an-id'] }),
      200,
    );
    expect(reply.body).toEqual({ groups: [] });
    expect(calls).toHaveLength(0);
  });

  it('gives no people when a search fails, answers something odd, or is slow, and still answers the others', async () => {
    const maya = await api.person();
    const failing = await connected(maya, 'mastodon', { server: 'https://failing.example' });
    const odd = await connected(maya, 'mastodon', { server: 'https://odd.example' });
    const slow = await connected(maya, 'mastodon', { server: 'https://slow.example' });
    const bluesky = await connected(maya, 'bluesky');
    answer = async (request) => {
      const host = new URL(request.url).host;
      if (host === 'public.api.bsky.app') return json(500, { error: 'InternalServerError' });
      if (host === 'failing.example') throw new HttpFailure(true, `connection reset calling ${request.url}`);
      if (host === 'odd.example') return { status: 200, headers: {}, body: Buffer.from('<html>not json</html>') };
      // As the guarded client does: gives up once the time asked for has passed.
      await new Promise((resolve) => setTimeout(resolve, request.timeoutMs));
      throw new HttpFailure(true, 'timed out');
    };
    const started = Date.now();
    const reply = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [failing, odd, slow, bluesky] }), 200);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(reply.body.groups.map((group: { people: unknown[] }) => group.people)).toEqual([[], [], [], []]);
  });

  it('stops searching a Mastodon account while its server reports little allowance left, so posting keeps it', async () => {
    const maya = await api.person();
    const low = await connected(maya, 'mastodon', { server: 'https://low.example' });
    const other = await connected(maya, 'mastodon', { server: 'https://plenty.example' });
    answer = async (request) => {
      if (new URL(request.url).host === 'low.example') return json(200, MASTODON_PEOPLE, { 'x-ratelimit-remaining': '59', 'x-ratelimit-reset': new Date(Date.now() + 120_000).toISOString() });
      return standardAnswer(request);
    };
    const first = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [low, other] }), 200);
    expect(first.body.groups[0].people).toHaveLength(2);
    // Until the server's window ends, 2 minutes from now; the other server is still searched.
    expect(callLimitsOf(handle.db).refused(mastodonPauseKey(low))?.retryAfterSeconds).toBeGreaterThanOrEqual(115);
    expect(callLimitsOf(handle.db).refused(mastodonPauseKey(low))?.retryAfterSeconds).toBeLessThanOrEqual(120);
    expect(callLimitsOf(handle.db).refused(mastodonPauseKey(other))).toBeUndefined();
    calls = [];
    const second = expectStatus(await suggest(maya, { query: 'joa', socialAccountIds: [low, other] }), 200);
    expect(second.body.groups).toEqual([
      { socialAccountId: low, network: 'mastodon', people: [] },
      { socialAccountId: other, network: 'mastodon', people: expect.any(Array) },
    ]);
    expect(second.body.groups[1].people).toHaveLength(2);
    expect(calls.map((call) => new URL(call.url).host)).toEqual(['plenty.example']);
  });

  it('stops searching a Mastodon account after its server answers 429', async () => {
    const maya = await api.person();
    const busy = await connected(maya, 'mastodon', { server: 'https://busy.example' });
    answer = async () => json(429, { error: 'Too many requests' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': new Date(Date.now() + 60_000).toISOString() });
    expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [busy] }), 200);
    expect(calls).toHaveLength(1);
    const left = callLimitsOf(handle.db).refused(mastodonPauseKey(busy))?.retryAfterSeconds;
    expect(left).toBeGreaterThanOrEqual(55);
    expect(left).toBeLessThanOrEqual(60);
    answer = standardAnswer;
    const again = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [busy] }), 200);
    expect(again.body.groups).toEqual([{ socialAccountId: busy, network: 'mastodon', people: [] }]);
    expect(calls).toHaveLength(1);
  });

  it("stops for Mastodon's usual 5 minutes when the server does not say when its window ends", async () => {
    const maya = await api.person();
    const quiet = await connected(maya, 'mastodon', { server: 'https://quiet.example' });
    answer = async () => json(429, { error: 'Too many requests' });
    expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [quiet] }), 200);
    const left = callLimitsOf(handle.db).refused(mastodonPauseKey(quiet))?.retryAfterSeconds;
    expect(left).toBeGreaterThanOrEqual(295);
    expect(left).toBeLessThanOrEqual(300);
  });

  it('keeps searching while the server reports enough allowance, or says nothing of it', async () => {
    const maya = await api.person();
    const plenty = await connected(maya, 'mastodon', { server: 'https://plenty2.example' });
    answer = async () => json(200, MASTODON_PEOPLE);
    expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [plenty] }), 200);
    answer = standardAnswer;
    expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [plenty] }), 200);
    expect(calls).toHaveLength(2);
    expect(callLimitsOf(handle.db).refused(mastodonPauseKey(plenty))).toBeUndefined();
  });

  it(`answers 429 in a sentence past ${NAME_SEARCHES_PER_MINUTE} searches a minute for one account`, async () => {
    const maya = await api.person();
    const sam = await api.person();
    for (let i = 0; i < NAME_SEARCHES_PER_MINUTE; i += 1) expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [] }), 200);
    const refused = expectStatus(await suggest(maya, { query: 'jo', socialAccountIds: [] }), 429);
    expect(refused.body.message).toBe('Builtiz is getting too many requests right now. Nothing was changed. Try again in 1 minute.');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // Another account has its own count.
    expectStatus(await suggest(sam, { query: 'jo', socialAccountIds: [] }), 200);
  });

  it('refuses a body it cannot search with a sentence', async () => {
    const maya = await api.person();
    const sentence = "Builtiz couldn't search for this name. Nothing was changed. Send `query` with 2 to 64 characters and no @ or spaces, and `socialAccountIds` as a list.";
    for (const body of [
      {},
      { query: 'j', socialAccountIds: [] },
      { query: 'x'.repeat(65), socialAccountIds: [] },
      { query: 'jo@server', socialAccountIds: [] },
      { query: 'jo lind', socialAccountIds: [] },
      { query: 'jo' },
      { query: 'jo', socialAccountIds: 'abc' },
      { query: 'jo', socialAccountIds: [1] },
      [],
    ]) {
      const reply = expectStatus(await suggest(maya, body), 400);
      expect(reply.body.message).toBe(sentence);
    }
    expect(calls).toHaveLength(0);
  });

  it('needs a signed-in person', async () => {
    expectStatus(await api.browser().post('/api/name-suggestions').send({ query: 'jo', socialAccountIds: [] }), 401);
  });

  it('never writes the letters typed to a log, even when a search fails with the address in its message', async () => {
    const maya = await api.person();
    const mastodon = await connected(maya, 'mastodon', { server: 'https://leaky.example' });
    const bluesky = await connected(maya, 'bluesky');
    const secret = 'zqxsecretname';
    answer = async (request) => {
      throw new Error(`failed calling ${request.url}`);
    };
    const written: string[] = [];
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const kept = methods.map((name) => console[name]);
    const stdout = process.stdout.write.bind(process.stdout);
    const stderr = process.stderr.write.bind(process.stderr);
    for (const name of methods) console[name] = (...args: unknown[]) => void written.push(args.map(String).join(' '));
    process.stdout.write = ((chunk: unknown) => (written.push(String(chunk)), true)) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown) => (written.push(String(chunk)), true)) as typeof process.stderr.write;
    try {
      // The capture itself works: a line written both ways is seen.
      console.error('capture-check');
      process.stderr.write('capture-check\n');
      expectStatus(await suggest(maya, { query: secret, socialAccountIds: [mastodon, bluesky] }), 200);
      expectStatus(await suggest(maya, { query: `${secret} two`, socialAccountIds: [mastodon] }), 400);
    } finally {
      methods.forEach((name, index) => (console[name] = kept[index]!));
      process.stdout.write = stdout;
      process.stderr.write = stderr;
    }
    expect(calls.length).toBe(2);
    expect(written.filter((line) => line.includes('capture-check'))).toHaveLength(2);
    expect(written.join('\n')).not.toContain(secret);
  });
});

describe('name suggestions on a local demo', () => {
  it("asks the Bluesky stand-in when BLUESKY_DEV_URL is set, and Bluesky's public search otherwise", async () => {
    const stand = await startBlueskyStandIn();
    try {
      stand.addAccount('demo.bsky.social', undefined, 'Demo Person');
      stand.addAccount('other.bsky.social');
      const local = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
      expect(local.blueskySearchUrl).toBe(`${stand.url}/xrpc/app.bsky.actor.searchActorsTypeahead`);
      expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).blueskySearchUrl).toBe(BLUESKY_SEARCH_URL);
      expect(await searchBluesky(local.base.http, 'de', local.blueskySearchUrl)).toEqual([{ name: 'Demo Person', handle: 'demo.bsky.social' }]);
    } finally {
      await stand.close();
    }
  });
});
