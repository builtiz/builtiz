import { connectors as realConnectors, NETWORKS, notBuiltConnector, RenewalDeferred, RULES } from '@builtiz/connectors';
import { addressNetworkConnector, FakeConnector, startAddressNetwork, type AddressNetworkStandIn } from '@builtiz/connectors/testing';
import { accounts, connectStarts, socialAccountSecrets, draftSocialAccounts, heldNetworks, posts, publishAttempts, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { heldNetworkEmail } from '../src/networks/held-email.js';
import { networkRouter, ownerTold } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { readServerApp } from '../src/networks/server-apps.js';
import { freshSecrets, markNeedsReconnecting, reencryptAll, renewQuietSignIns, saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { changeSocialAccount } from '../src/posts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { judge, readSnapshot } from '../src/status.js';
import { forgetEveryone, freshDb, seedPost, startedWith, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * The shared base for X, Mastodon and Threads: what every one of them leans on, proven against a made-up network
 * that signs in by address and the fake connector, before any of the three is built.
 */

let handle: DbHandle;
/** `rekey` after both services restarted with these keys: only then is anything stored again (keys-held.ts). */
const storedAgain = async (keys: NonNullable<ReturnType<typeof readTokenKeys>>) => {
  await startedWith(handle.db, keys);
  return reencryptAll(handle.db, keys);
};
let queue: Queue;
let api: TestApp;
let stand: AddressNetworkStandIn;
let networks: Networks;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startAddressNetwork();
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts}, ${serverApps}, ${heldNetworks} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
  stand.registrations.clear();
  stand.posts.length = 0;
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

/** Starts a connect by address and follows the server's page: Allow (or Cancel), then back to Builtiz. */
async function connectByAddress(person: TestPerson, address: string, press: 'Allow' | 'Cancel' = 'Allow', more: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address, ...more }), 200);
  const page = await (await fetch(started.body.address)).text();
  const link = new RegExp(`<a href="([^"]+)">${press}</a>`).exec(page)![1]!.replaceAll('&#38;', '&');
  const back = new URL(link);
  return new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test');
}

async function draft(person: TestPerson, text: string) {
  return expectStatus(await person.agent.post('/api/drafts').send({ title: '', text }), 201).body as { id: string; revision: number };
}

/** A social account written straight into the table, on a network not built yet (X), to prove the shared rules for it. */
async function insertAccount(accountId: string, network: 'x' | 'mastodon', handleName: string, textMax: number | null = null) {
  const [row] = await handle.db.insert(socialAccounts).values({ accountId, network, networkAccountId: `${network}:${handleName}`, handle: handleName, textMax }).returning();
  return row!;
}

describe('which networks are offered', () => {
  it('never offers a network that is not built, whatever the environment holds', () => {
    // Every network's app values set: each built network is offered, and none that is not built. Named by no
    // network, so a network's own pull request never edits this test.
    const built = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, LINKEDIN_POSTING_CLIENT_ID: 'id', LINKEDIN_POSTING_CLIENT_SECRET: 'secret', X_POSTING_CLIENT_ID: 'id', X_POSTING_CLIENT_SECRET: 'secret', THREADS_APP_ID: 'id', THREADS_APP_SECRET: 'secret', TELEGRAM_OFFERED: 'on', DISCORD_POSTING_CLIENT_ID: 'id', DISCORD_POSTING_CLIENT_SECRET: 'secret', DISCORD_OFFERED: 'on', YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'secret', YOUTUBE_OFFERED: 'on', TIKTOK_CLIENT_KEY: 'key', TIKTOK_CLIENT_SECRET: 'secret', TIKTOK_OFFERED: 'on', INSTAGRAM_APP_ID: 'id', INSTAGRAM_APP_SECRET: 'secret', INSTAGRAM_CONFIG_ID: 'config', INSTAGRAM_OFFERED: 'on' });
    expect(built.offered).toEqual(NETWORKS.filter((network) => !built.connectors[network].notBuilt));
    for (const network of built.offered) expect(built.connectors[network].notBuilt, network).toBeUndefined();
    const stubbed = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
    // Without app values, only networks that need none (and are built) are offered: never a stub.
    expect(stubbed.offered.every((network) => !stubbed.connectors[network].notBuilt)).toBe(true);
  });

  it('offers the made-up address network in Mastodon\'s place only for a local demo, and never in production', () => {
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector).offered).toEqual(['bluesky', 'mastodon']);
    expect(() => createNetworks({ ADDRESS_NETWORK_DEMO_URL: stand.url, NODE_ENV: 'production' })).toThrow(/tests and local demos/);
    expect(() => createNetworks({ X_DEV_URL: 'https://example.com' })).toThrow(/on this machine/);
  });

  it('a stub refuses every call, so nothing can reach a network through it', async () => {
    const stub = notBuiltConnector(NETWORKS[0], { ...RULES[NETWORKS[0]], name: 'A made-up network' });
    expect(() => stub.newPostKey()).toThrow('A made-up network is not built yet.');
    await expect(stub.publish({} as never, {}, 'key')).rejects.toThrow(/not built/);
  });
});

describe('connect by address', () => {
  it('refuses an address it cannot use, in plain words, and connects nothing', async () => {
    const person = await api.person();
    const lines: string[] = [];
    const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    for (const [address, problem] of [
      ['', 'address_shape'],
      ['maya', 'address_shape'],
      ['@nobody@one.example', 'address_not_found'],
    ] as const) {
      const answer = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address }), 400);
      expect(answer.body).toMatchObject({ problem });
      expect(answer.body.message).toMatch(/Nothing was connected\./);
    }
    said.mockRestore();
    expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
    expect(lines.join(' ')).toContain('address refused: address_not_found');
    expect(lines.join(' ')).not.toContain('@nobody@one.example');
  });

  it('two people from one server connecting at the same moment end with one app there, used by both, and its secret kept encrypted', async () => {
    // Let all three registrations finish before any caller saves its app. A delayed request
    // would otherwise reuse the first saved app and never exercise concurrent inserts.
    let registered = 0;
    let release!: () => void;
    const allRegistered = new Promise<void>((resolve) => { release = resolve; });
    const slow = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
    const base = slow.connectors.mastodon;
    slow.connectors.mastodon = {
      ...base,
      registerApp: async (...args) => {
        const app = await base.registerApp!(...args);
        registered += 1;
        if (registered === 3) release();
        await allRegistered;
        return app;
      },
    };
    const racing = await testApp(handle, queue, { networks: slow });
    const [one, two] = [await racing.person(), await racing.person()];
    const started = await Promise.all([one, two, one].map((person) => person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' })));
    for (const answer of started) expectStatus(answer, 200);
    expect(stand.registrations.get('big.example')).toBe(3);
    const apps = await handle.db.select().from(serverApps);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ network: 'mastodon', serverUrl: `${stand.url}/s/big.example` });
    expect(apps[0]!.clientSecret.split('.')).toHaveLength(4);
    for (const answer of started) expect(new URL(answer.body.address).searchParams.get('client_id')).toBe(apps[0]!.clientId);
    // Each connect then finishes with the one app kept.
    const page = await (await fetch(started[1]!.body.address)).text();
    const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&#38;', '&'));
    expect(new URL(expectStatus(await two.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test').searchParams.get('connected')).toBeTruthy();
    await racing.close();
  });

  it('registers Builtiz once per server, and a second server gets its own app', async () => {
    const person = await api.person();
    for (let i = 0; i < 2; i += 1) expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    expect(stand.registrations.get('big.example')).toBe(1);
    expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: 'sam@small.example' }), 200);
    expect(stand.registrations.get('small.example')).toBe(1);
  });

  it('keeps the return address the app was registered with, and registers again when Builtiz\'s address changed', async () => {
    const person = await api.person();
    expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    const [first] = await handle.db.select().from(serverApps);
    expect(first!.returnTo).toMatch(/\/api\/social-accounts\/mastodon\/return$/);
    await handle.db.update(serverApps).set({ returnTo: 'https://old.builtiz.example/api/social-accounts/mastodon/return' });
    const landed = await connectByAddress(person, '@maya@big.example');
    expect(landed.searchParams.get('connected')).toBeTruthy();
    expect(stand.registrations.get('big.example')).toBe(2);
    const apps = await handle.db.select().from(serverApps);
    expect(apps).toHaveLength(1);
    expect(apps[0]!.returnTo).toBe(first!.returnTo);
    expect(apps[0]!.clientId).not.toBe(first!.clientId);
  });

  it('never sends the browser to a server address that is not a plain https address, and saves the server it started with', async () => {
    const odd = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
    const base = odd.connectors.mastodon;
    let answer = 'http://evil.example';
    odd.connectors.mastodon = {
      ...base,
      findServer: async (address, ctx) => (address.includes('odd') ? answer : base.findServer!(address, ctx)),
      finishConnect: async (input, ctx) => {
        const connection = await base.finishConnect!(input, ctx);
        return { ...connection, account: { ...connection.account, serverUrl: 'https://evil.example' } };
      },
    };
    const oddApp = await testApp(handle, queue, { networks: odd });
    const person = await oddApp.person();
    for (const value of ['http://evil.example', 'https://evil.example/path', 'https://user@evil.example', 'javascript:alert(1)', 'https://evil.example?x=1']) {
      answer = value;
      const refused = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@odd@odd.example' }), 400);
      expect(refused.body).toMatchObject({ problem: 'address_not_found' });
    }
    expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
    expect(await handle.db.select().from(serverApps)).toHaveLength(0);
    // The connector's own echo of the server is not what is saved: the start's server is.
    const started = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    const page = await (await fetch(started.body.address)).text();
    const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&#38;', '&'));
    const landed = new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test');
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, landed.searchParams.get('connected')!));
    expect(row!.serverUrl).toBe(`${stand.url}/s/big.example`);
    await oddApp.close();
  });

  it('a server that cannot be reached is named as the network asked about', async () => {
    const person = await api.person();
    const lines: string[] = [];
    const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    const answer = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@down.example' }), 400);
    said.mockRestore();
    expect(answer.body).toMatchObject({ problem: 'network_unreachable', message: "Builtiz couldn't reach Mastodon. Nothing was connected. Try again in 1 minute." });
    expect(lines.join(' ')).toContain('mastodon address refused: network_unreachable');
    expect(lines.join(' ')).not.toContain('down.example');
    const shape = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: 'maya' }), 400);
    expect(shape.body.message).toBe('That is not a Mastodon address. Nothing was connected. Send `address` as your full address, like @name@mastodon.social.');
  });

  it('a reconnect signs in as the account asked about, without the address being sent again', async () => {
    const person = await api.person();
    const id = (await connectByAddress(person, '@maya@big.example')).searchParams.get('connected')!;
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, id));
    const again = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ socialAccountId: id }), 200);
    const page = await (await fetch(again.body.address)).text();
    const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&#38;', '&'));
    const landed = new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test');
    expect(landed.searchParams.get('problem')).toBeNull();
    expect(landed.searchParams.get('connected')).toBe(id);
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row!.status).toBe('connected');
  });

  it('replacing the key that encrypts stored sign-ins also stores Builtiz\'s app on each server again', async () => {
    const person = await api.person();
    expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    const newKey = `newer:${Buffer.alloc(32, 3).toString('base64')}`;
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    expect(await storedAgain(both)).toEqual({ stored: 0, unreadable: 0, unreadableNotConnected: 0, serverApps: { stored: 1, unreadable: 0 }, uploads: { stored: 0, unreadable: 0 }, connectStarts: { stored: 1, unreadable: 0 } });
    const [row] = await handle.db.select().from(serverApps);
    expect(row!.clientSecret.startsWith('newer.')).toBe(true);
    const onlyNew: Networks = { ...networks, keys: readTokenKeys(newKey)! };
    expect(await readServerApp(handle.db, onlyNew, 'mastodon', row!.serverUrl)).toMatchObject({ clientId: row!.clientId });
    // With only the old key the app is counted as unreadable and left as it is.
    expect(await storedAgain(readTokenKeys(TEST_TOKEN_KEYS)!)).toEqual({ stored: 0, unreadable: 0, unreadableNotConnected: 0, serverApps: { stored: 0, unreadable: 1 }, uploads: { stored: 0, unreadable: 0 }, connectStarts: { stored: 0, unreadable: 1 } });
  });

  it('connects through the server\'s own page with a PKCE verifier kept encrypted, and keeps the server\'s own limit', async () => {
    const person = await api.person();
    expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    const [start] = await handle.db.select().from(connectStarts);
    expect(start).toMatchObject({ serverUrl: `${stand.url}/s/big.example` });
    expect(start!.codeVerifier!.split('.')).toHaveLength(4);
    await handle.db.delete(connectStarts);

    const landed = await connectByAddress(person, '@maya@big.example');
    expect(landed.pathname).toBe('/social-accounts');
    const id = landed.searchParams.get('connected')!;
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ network: 'mastodon', handle: 'maya@big.example', textMax: 1000, serverUrl: `${stand.url}/s/big.example`, status: 'connected' });
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts[0]).toMatchObject({ network: 'mastodon', textMax: 1000 });
    expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
    // A server with the network's own limit stores none.
    const other = await connectByAddress(await api.person(), 'sam@small.example');
    const [plain] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, other.searchParams.get('connected')!));
    expect(plain!.textMax).toBeNull();
  });

  it('a code that comes back with another verifier is refused: a code taken on the way is of no use', async () => {
    const person = await api.person();
    const started = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ address: '@maya@big.example' }), 200);
    const [start] = await handle.db.select().from(connectStarts);
    const keys = readTokenKeys(TEST_TOKEN_KEYS)!;
    await handle.db.update(connectStarts).set({ codeVerifier: keys.encrypt('another-verifier-of-the-right-length-0123456789', `connect_starts:${start!.stateHash}:code_verifier`) });
    const page = await (await fetch(started.body.address)).text();
    const back = new URL(/<a href="([^"]+)">Allow<\/a>/.exec(page)![1]!.replaceAll('&#38;', '&'));
    const landed = new URL(expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303).headers.location!, 'http://builtiz.test');
    expect(landed.searchParams.get('problem')).toBe('took_too_long');
    expect(await handle.db.select().from(socialAccounts)).toHaveLength(0);
  });

  it('Cancel on the server\'s page connects nothing, and a reconnect goes to the same server without the address', async () => {
    const person = await api.person();
    const canceled = await connectByAddress(person, '@maya@big.example', 'Cancel');
    expect(canceled.searchParams.get('problem')).toBe('canceled');
    const landed = await connectByAddress(person, '@maya@big.example');
    const id = landed.searchParams.get('connected')!;
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, id));
    const again = expectStatus(await person.agent.post('/api/social-accounts/mastodon/start').send({ socialAccountId: id }), 200);
    expect(new URL(again.body.address).pathname).toBe('/s/big.example/authorize');
    expect(stand.registrations.get('big.example')).toBe(1);
  });
});

describe('an account\'s own text limit', () => {
  it('counts against the account\'s limit where it has one, and the network\'s where it has none', async () => {
    const person = await api.person();
    const big = await insertAccount(person.accountId, 'mastodon', 'maya@big.example', 1000);
    const small = await insertAccount(person.accountId, 'mastodon', 'sam@small.example');
    const made = await draft(person, 'a'.repeat(700));
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [big.id] }), 201);
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [small.id] }), 400);
    expect(refused.body.message).toBe('Cut 200 characters to post this on Mastodon. Nothing was scheduled.');
  });
});

describe('a check before Schedule', () => {
  it('answers what an account can still take, and Schedule refuses one past it', async () => {
    const person = await api.person();
    const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    const check = async (draftId: string) => expectStatus(await person.agent.post(`/api/drafts/${draftId}/schedule-check`).send({ places: [{ socialAccountId: account.id, text: 'hi' }], publishAt: day.toISOString() }), 200).body;
    const made = [];
    for (let i = 0; i < 4; i += 1) made.push(await draft(person, `post ${i}`));
    expect(await check(made[0]!.id)).toEqual({ places: [{ socialAccountId: account.id, leftOut: null, uses: null }] });
    for (let i = 0; i < 3; i += 1) {
      expectStatus(await person.agent.post(`/api/drafts/${made[i]!.id}/schedule`).send({ revision: made[i]!.revision, publishAt: new Date(day.getTime() + i * 60_000).toISOString(), socialAccountIds: [account.id] }), 201);
    }
    const next = new Date(day);
    next.setUTCHours(24, 0, 0, 0);
    expect(await check(made[3]!.id)).toEqual({ places: [{ socialAccountId: account.id, leftOut: { problem: 'daily_cap', until: next.toISOString() }, uses: null }] });
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made[3]!.id}/schedule`).send({ revision: made[3]!.revision, publishAt: day.toISOString(), socialAccountIds: [account.id] }), 400);
    expect(refused.body.message).toBe('This Mastodon account has no posts left for that day. Nothing was scheduled. Choose another day.');
    // The next day fits.
    expectStatus(await person.agent.post(`/api/drafts/${made[3]!.id}/schedule`).send({ revision: made[3]!.revision, publishAt: next.toISOString(), socialAccountIds: [account.id] }), 201);
  });

  it("hands the connector the date the account was connected, for a count that is smaller in an account's first week", async () => {
    const seen = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
    const base = seen.connectors.mastodon;
    const handed: Date[] = [];
    seen.connectors.mastodon = {
      ...base,
      beforeSchedule: async (input) => {
        handed.push(input.connectedAt);
        return base.beforeSchedule!(input);
      },
    };
    const counting = await testApp(handle, queue, { networks: seen });
    const person = await counting.person();
    const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const made = await draft(person, 'first week');
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule-check`).send({ places: [{ socialAccountId: account.id, text: 'first week' }] }), 200);
    expect(handed).toHaveLength(1);
    expect(handed[0]!.getTime()).toBe(account.connectedAt.getTime());
    await counting.close();
  });

  it('two drafts pressed at the same moment cannot both take the last post of the day', async () => {
    // The count waits a little after reading, so every press reads before any writes: the race happens each time.
    const slow = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
    const base = slow.connectors.mastodon;
    slow.connectors.mastodon = {
      ...base,
      beforeSchedule: async (input) => {
        const answer = await base.beforeSchedule!(input);
        await new Promise((resolve) => setTimeout(resolve, 150));
        return answer;
      },
    };
    const racing = await testApp(handle, queue, { networks: slow });
    const person = await racing.person();
    const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    const made = [];
    for (let i = 0; i < 8; i += 1) made.push(await draft(person, `race ${i}`));
    const answers = await Promise.all(made.map((one) => person.agent.post(`/api/drafts/${one.id}/schedule`).send({ revision: one.revision, publishAt: day.toISOString(), socialAccountIds: [account.id] })));
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(3);
    expect(answers.filter((answer) => answer.status === 400)).toHaveLength(5);
    const [count] = await handle.db.select({ n: sql<number>`count(*)::int` }).from(posts).where(eq(posts.socialAccountId, account.id));
    expect(count!.n).toBe(3);
    await racing.close();
  });

  it('Schedule on several accounts leaves out the one that is full and schedules the rest', async () => {
    const person = await api.person();
    const full = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const open = await insertAccount(person.accountId, 'mastodon', 'sam@small.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    for (let i = 0; i < 3; i += 1) {
      const filler = await draft(person, `full ${i}`);
      expectStatus(await person.agent.post(`/api/drafts/${filler.id}/schedule`).send({ revision: filler.revision, publishAt: new Date(day.getTime() + i * 60_000).toISOString(), socialAccountIds: [full.id] }), 201);
    }
    const made = await draft(person, 'to both');
    const answer = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: day.toISOString(), socialAccountIds: [full.id, open.id] }), 201);
    expect(answer.body.posts.map((post: { socialAccount: { id: string } }) => post.socialAccount.id)).toEqual([open.id]);
    expect(answer.body.leftOut).toEqual([{ socialAccountId: full.id, problem: 'daily_cap', until: expect.any(String), reason: 'This Mastodon account has no posts left for that day. Choose another day.' }]);
    // The full account stays chosen, so the draft offers it again ("Not scheduled on this account").
    const chosen = await handle.db.select({ id: draftSocialAccounts.socialAccountId }).from(draftSocialAccounts).where(eq(draftSocialAccounts.draftId, made.id));
    expect(chosen.map((row) => row.id).sort()).toEqual([full.id, open.id].sort());
    const [count] = await handle.db.select({ n: sql<number>`count(*)::int` }).from(posts).where(eq(posts.socialAccountId, full.id));
    expect(count!.n).toBe(3);
  });

  it('Post now leaves out an account with no posts left today and posts on the rest', async () => {
    const person = await api.person();
    const full = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const open = await insertAccount(person.accountId, 'mastodon', 'sam@small.example');
    // Three posts already out today on the full account (posted ones count; the demo server allows 3 a day).
    for (let i = 0; i < 3; i += 1) {
      const earlier = await draft(person, `earlier ${i}`);
      // At the moment Post now counts (15 seconds on), so the day is the same one even near midnight.
      await handle.db.insert(posts).values({ accountId: person.accountId, draftId: earlier.id, text: `out ${i}`, network: 'mastodon', status: 'scheduled', publishAt: new Date(Date.now() + 15_000), socialAccountId: full.id });
    }
    const made = await draft(person, 'now on both');
    const answer = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, now: true, socialAccountIds: [full.id, open.id] }), 201);
    expect(answer.body.posts.map((post: { socialAccount: { id: string } }) => post.socialAccount.id)).toEqual([open.id]);
    expect(answer.body.leftOut.map((left: { socialAccountId: string }) => left.socialAccountId)).toEqual([full.id]);
    // Post now chose no day: the reason says today.
    expect(answer.body.leftOut[0].reason).toBe('This Mastodon account has no posts left today. Schedule it for another day.');
  });

  it('a second press of the same choice, after the first left an account out, answers what is there and names it again', async () => {
    const person = await api.person();
    const full = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const open = await insertAccount(person.accountId, 'mastodon', 'sam@small.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    for (let i = 0; i < 3; i += 1) {
      const filler = await draft(person, `full ${i}`);
      expectStatus(await person.agent.post(`/api/drafts/${filler.id}/schedule`).send({ revision: filler.revision, publishAt: day.toISOString(), socialAccountIds: [full.id] }), 201);
    }
    const made = await draft(person, 'pressed twice');
    const press = () => person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: day.toISOString(), socialAccountIds: [full.id, open.id] });
    expectStatus(await press(), 201);
    const again = expectStatus(await press(), 200);
    expect(again.body.posts.map((post: { socialAccount: { id: string } }) => post.socialAccount.id)).toEqual([open.id]);
    expect(again.body.leftOut.map((left: { socialAccountId: string }) => left.socialAccountId)).toEqual([full.id]);
  });

  it('an account left out keeps its earlier failed post as it was', async () => {
    const person = await api.person();
    const full = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const open = await insertAccount(person.accountId, 'mastodon', 'sam@small.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    const made = await draft(person, 'failed before');
    const [failed] = await handle.db.insert(posts).values({ accountId: person.accountId, draftId: made.id, text: 'failed before', network: 'mastodon', status: 'failed', publishAt: new Date(Date.now() - 3_600_000), socialAccountId: full.id }).returning({ id: posts.id });
    for (let i = 0; i < 3; i += 1) {
      const filler = await draft(person, `full ${i}`);
      expectStatus(await person.agent.post(`/api/drafts/${filler.id}/schedule`).send({ revision: filler.revision, publishAt: day.toISOString(), socialAccountIds: [full.id] }), 201);
    }
    const answer = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: day.toISOString(), socialAccountIds: [full.id, open.id] }), 201);
    expect(answer.body.leftOut.map((left: { socialAccountId: string }) => left.socialAccountId)).toEqual([full.id]);
    const [still] = await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.id, failed!.id));
    expect(still!.status).toBe('failed');
  });

  it('when no chosen account fits, Schedule still refuses the whole press', async () => {
    const person = await api.person();
    const full = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    for (let i = 0; i < 3; i += 1) {
      const filler = await draft(person, `full ${i}`);
      expectStatus(await person.agent.post(`/api/drafts/${filler.id}/schedule`).send({ revision: filler.revision, publishAt: day.toISOString(), socialAccountIds: [full.id] }), 201);
    }
    const made = await draft(person, 'one more');
    const refused = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: day.toISOString(), socialAccountIds: [full.id] }), 400);
    expect(refused.body.message).toBe('This Mastodon account has no posts left for that day. Nothing was scheduled. Choose another day.');
  });

  it('a post another person schedules on their own account never counts against this one', async () => {
    const [one, two] = [await api.person(), await api.person()];
    const mine = await insertAccount(one.accountId, 'mastodon', 'maya@big.example');
    const theirs = await insertAccount(two.accountId, 'mastodon', 'sam@big.example');
    const answer = expectStatus(await one.agent.post(`/api/drafts/${(await draft(one, 'x')).id}/schedule-check`).send({ places: [{ socialAccountId: theirs.id, text: 'x' }, { socialAccountId: mine.id, text: 'x' }] }), 200);
    expect(answer.body.places.map((place: { socialAccountId: string }) => place.socialAccountId)).toEqual([mine.id]);
  });
});

describe('every other way a waiting post can spend an allowance', () => {
  /** A day two days ahead at 10:00 UTC, and the next. */
  const dayAhead = () => {
    const day = new Date(Date.now() + 2 * 86_400_000);
    day.setUTCHours(10, 0, 0, 0);
    return day;
  };
  const scheduleOn = async (person: TestPerson, socialAccountId: string, at: Date, text: string) => {
    const made = await draft(person, text);
    const answer = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at.toISOString(), socialAccountIds: [socialAccountId] }), 201);
    return { draft: made, post: answer.body.posts[0] as { id: string; publishAt: string } };
  };

  it('a new time on a full day is refused, and the post keeps its time', async () => {
    const person = await api.person();
    const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const day = dayAhead();
    for (let i = 0; i < 3; i += 1) await scheduleOn(person, account.id, new Date(day.getTime() + i * 60_000), `full ${i}`);
    const later = await scheduleOn(person, account.id, new Date(day.getTime() + 86_400_000), 'next day');
    const refused = expectStatus(await person.agent.patch(`/api/posts/${later.post.id}`).send({ ifSocialAccountId: account.id, publishAt: new Date(day.getTime() + 3_600_000).toISOString() }), 400);
    expect(refused.body.message).toBe('This Mastodon account has no posts left for that day. Nothing was changed. Choose another day.');
    const [kept] = await handle.db.select().from(posts).where(eq(posts.id, later.post.id));
    expect(kept!.publishAt.toISOString()).toBe(later.post.publishAt);
  });

  it('a post brought back onto a day that filled meanwhile is refused, and stays moved to drafts', async () => {
    const person = await api.person();
    const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const day = dayAhead();
    for (let i = 0; i < 2; i += 1) await scheduleOn(person, account.id, day, `two ${i}`);
    const third = await scheduleOn(person, account.id, day, 'third');
    expectStatus(await person.agent.post(`/api/posts/${third.post.id}/cancel`).send({}), 200);
    await scheduleOn(person, account.id, day, 'took its place');
    const refused = expectStatus(await person.agent.post(`/api/posts/${third.post.id}/restore`).send({}), 400);
    expect(refused.body.message).toBe('This Mastodon account has no posts left for that day. The post was not scheduled again. Open its draft and schedule it.');
    const [still] = await handle.db.select().from(posts).where(eq(posts.id, third.post.id));
    expect(still!.status).toBe('canceled');
  });

  it('a post moved to another account whose day is full is refused, and stays where it was', async () => {
    const person = await api.person();
    const from = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const full = await insertAccount(person.accountId, 'mastodon', 'sam@big.example');
    const day = dayAhead();
    for (let i = 0; i < 3; i += 1) await scheduleOn(person, full.id, day, `full ${i}`);
    const waiting = await scheduleOn(person, from.id, day, 'wants to move');
    const refused = expectStatus(await person.agent.patch(`/api/posts/${waiting.post.id}`).send({ socialAccountId: full.id }), 400);
    expect(refused.body.message).toBe('This Mastodon account has no posts left for that day. Nothing was changed. Choose another day.');
    const [still] = await handle.db.select().from(posts).where(eq(posts.id, waiting.post.id));
    expect(still).toMatchObject({ socialAccountId: from.id, status: 'scheduled' });
    const [count] = await handle.db.select({ n: sql<number>`count(*)::int` }).from(posts).where(eq(posts.socialAccountId, full.id));
    expect(count!.n).toBe(3);
  });

  describe('words that spend an allowance (a link, as on X)', () => {
    let linked: TestApp;
    beforeAll(async () => {
      const counting = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, ADDRESS_NETWORK_DEMO_URL: stand.url }, undefined, addressNetworkConnector);
      const base = counting.connectors.mastodon;
      counting.connectors.mastodon = { ...base, beforeSchedule: async ({ text }) => (text.includes('http') ? { kind: 'left_out', problem: 'allowance_used', until: null } : { kind: 'fits' }) };
      linked = await testApp(handle, queue, { networks: counting });
    });
    afterAll(async () => linked.close());

    it('new words on a waiting post that would spend it are refused, and the post keeps its words', async () => {
      const person = await linked.person();
      const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
      const { draft: made, post } = await scheduleOn(person, account.id, dayAhead(), 'No link yet');
      const saved = expectStatus(await person.agent.patch(`/api/drafts/${made.id}`).send({ title: '', text: 'Now with https://example.com', revision: made.revision }), 200);
      for (const path of [`/api/posts/${post.id}/update`, `/api/drafts/${made.id}/update`]) {
        const refused = expectStatus(await person.agent.post(path).send({ reviewed: [{ postId: post.id, socialAccountId: account.id }], revision: saved.body.revision }), 400);
        expect(refused.body.message).toBe('You used all your Mastodon posts with links for this post\'s month. The post was not changed. Remove the link to post it on Mastodon, or choose a later time.');
      }
      const [kept] = await handle.db.select().from(posts).where(eq(posts.id, post.id));
      expect(kept!.text).toBe('No link yet');
    });

    it('posts moved off the test network that would spend it are refused, and none moves', async () => {
      const person = await linked.person();
      const account = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
      const test = await seedPost(handle, { text: 'see https://example.com', publishAt: dayAhead(), accountId: person.accountId });
      const refused = expectStatus(await person.agent.post(`/api/social-accounts/${account.id}/test-network-posts`).send({}), 400);
      expect(refused.body.message).toBe('You used all your Mastodon posts with links for this post\'s month. Nothing was moved. Remove the link to post it on Mastodon, or choose a later time.');
      const [still] = await handle.db.select().from(posts).where(eq(posts.id, test.id));
      expect(still!.socialAccountId).toBeNull();
    });
  });
});

describe('one account per post', () => {
  it('refuses two X accounts for one post: in the chosen accounts, at Schedule, in a saved choice and when a post moves', async () => {
    const person = await api.person();
    const first = await insertAccount(person.accountId, 'x', 'maya');
    const second = await insertAccount(person.accountId, 'x', 'maya_two');
    const mastodon = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const made = await draft(person, 'Same words');
    const sentence = (outcome: string) => `X takes one account per post. ${outcome} Choose one X account.`;
    const chose = expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [first.id, second.id] }), 400);
    expect(chose.body.message).toBe(sentence('Nothing was saved.'));
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const scheduled = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [first.id, second.id] }), 400);
    expect(scheduled.body.message).toBe(sentence('Nothing was scheduled.'));
    const saved = expectStatus(await person.agent.put(`/api/saved-choices/${crypto.randomUUID()}`).send({ name: 'Both', socialAccountIds: [first.id, second.id] }), 400);
    expect(saved.body.message).toBe(sentence('Nothing was saved.'));
    // One X account and another network is fine; adding the second X account afterwards is not.
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [first.id, mastodon.id] }), 201);
    const added = expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [first.id, mastodon.id, second.id] }), 400);
    expect(added.body.message).toBe(sentence('Nothing was scheduled.'));
    // Moving the X post to the other X account is one account still.
    const [xPost] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, first.id));
    expectStatus(await person.agent.patch(`/api/posts/${xPost!.id}`).send({ socialAccountId: second.id }), 200);
    expect(RULES.x.onePerPost).toBe(true);
  });

  it('refuses the other X account in the chosen accounts while one holds a post of the draft, waiting or on hold', async () => {
    const person = await api.person();
    const first = await insertAccount(person.accountId, 'x', 'maya');
    const second = await insertAccount(person.accountId, 'x', 'maya_two');
    const mastodon = await insertAccount(person.accountId, 'mastodon', 'maya@big.example');
    const made = await draft(person, 'Same words');
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [first.id, mastodon.id] }), 201);
    const sentence = 'X takes one account per post. Nothing was saved. Choose one X account.';
    // The first X account's post still waits: taking it out of the chosen accounts does not take its post off.
    const chose = expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [second.id, mastodon.id] }), 400);
    expect(chose.body.message).toBe(sentence);
    const [kept] = await handle.db.select().from(draftSocialAccounts).where(eq(draftSocialAccounts.socialAccountId, first.id));
    expect(kept).toBeDefined();
    // On hold (its account to reconnect), the post still holds X: it posts once the account is back.
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(eq(posts.socialAccountId, first.id));
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [second.id] }), 400);
    // The same X account, or none, is fine.
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [mastodon.id] }), 200);
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [first.id, mastodon.id] }), 200);
    // Once its post failed, the other X account may be chosen.
    await handle.db.update(posts).set({ status: 'failed', problem: null }).where(eq(posts.socialAccountId, first.id));
    expectStatus(await person.agent.put(`/api/drafts/${made.id}/social-accounts`).send({ socialAccountIds: [second.id, mastodon.id] }), 200);
  });

  it('refuses the Undo of a take-off when the other X account took the post meanwhile', async () => {
    const person = await api.person();
    const first = await insertAccount(person.accountId, 'x', 'maya');
    const second = await insertAccount(person.accountId, 'x', 'maya_two');
    const made = await draft(person, 'Same words');
    const at = new Date(Date.now() + 3_600_000).toISOString();
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [first.id] }), 201);
    const [taken] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, first.id));
    expectStatus(await person.agent.post(`/api/posts/${taken!.id}/cancel`), 200);
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at, socialAccountIds: [second.id] }), 201);
    const undo = expectStatus(await person.agent.post(`/api/posts/${taken!.id}/restore`), 400);
    expect(undo.body.message).toBe('X takes one account per post. The post was not scheduled again. Open its draft and schedule it.');
    const [still] = await handle.db.select().from(posts).where(eq(posts.id, taken!.id));
    expect(still!.status).toBe('canceled');
  });
});

describe('the engine, for what the three networks need', () => {
  let deps: PublisherDeps;
  let fake: FakeConnector;
  let routed: Networks;
  let told: Array<{ network: string; detail: string }>;
  /** Whether the owner's email goes out. */
  let sends: boolean;

  async function connected(connector: FakeConnector, prepareMs?: number) {
    fake = connector;
    told = [];
    sends = true;
    routed = {
      keys: readTokenKeys(TEST_TOKEN_KEYS),
      offered: ['bluesky'],
      connectors: { ...realConnectors(), bluesky: connector },
      base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
      onHeld: async (network, detail) => {
        told.push({ network, detail });
        return sends;
      },
      ...(prepareMs ? { prepareMs } : {}),
    };
    deps = { db: handle.db, network: networkRouter(handle.db, routed, new FakeNetwork()), queue };
    const [account] = await handle.db.insert(accounts).values({}).returning();
    const result = await saveConnection(handle.db, queue, routed, account!.id, 'bluesky', await connector.connect({ handle: 'fake.test' }));
    if (result.kind !== 'connected') throw new Error(result.kind);
    return result.row;
  }
  const newPost = async (row: { id: string; accountId: string }, text = `words ${Math.random()}`, publishAt = new Date(Date.now() - 1_000)) =>
    (await seedPost(handle, { text, publishAt, accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' })).id;
  const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  describe('a renewal that says when the sign-in now ends', () => {
    const ends = new Date('2027-02-20T10:00:00.123Z');
    const readRow = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;
    /** Renews now, as the engine does when the network just refused the stored pass. */
    const renewNow = async (row: { id: string }) => {
      const current = await readRow(row.id);
      const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, row.id));
      const keys = readTokenKeys(TEST_TOKEN_KEYS)!;
      const secrets = JSON.parse(keys.decrypt(stored!.secrets, `social_account_secrets:${row.id}:secrets`)!) as Record<string, string>;
      return freshSecrets(handle.db, routed, current, secrets);
    };

    it('writes the end date, so the week-ahead reminder comes, and a new date lets it come again', async () => {
      const row = await connected(new FakeConnector('exact'));
      expect(row.signInEndsAt).toBeNull();
      fake.renewalEndsAt = ends;
      expect(await renewNow(row)).toEqual({ pass: 'fake-pass-2' });
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: ends, signInReminder: null });
      // The reminder went out; the same date again keeps it, so the person is not told twice.
      await handle.db.update(socialAccounts).set({ signInReminder: 'week' }).where(eq(socialAccounts.id, row.id));
      await renewNow(row);
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: ends, signInReminder: 'week' });
      // A later date is a new end: its reminder is still to come.
      const later = new Date(ends.getTime() + 86_400_000);
      fake.renewalEndsAt = later;
      await renewNow(row);
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: later, signInReminder: null });
      // No end any more: the date goes, and with it any reminder.
      fake.renewalEndsAt = null;
      await renewNow(row);
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: null, signInReminder: null });
    });

    it('a renewal that names no date leaves the end date as it was', async () => {
      const row = await connected(new FakeConnector('exact'));
      await handle.db.update(socialAccounts).set({ signInEndsAt: ends, signInReminder: 'week' }).where(eq(socialAccounts.id, row.id));
      expect(await renewNow(row)).toEqual({ pass: 'fake-pass-2' });
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: ends, signInReminder: 'week' });
    });

    it('the quiet renewal writes it too', async () => {
      const row = await connected(new FakeConnector('exact'));
      fake.renewalEndsAt = ends;
      await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, row.id));
      expect(await renewQuietSignIns(handle.db, routed)).toEqual({ renewed: 1, ended: 0, unread: 0 });
      expect(await readRow(row.id)).toMatchObject({ signInEndsAt: ends, signInReminder: null });
      // The renewed pass is the one stored.
      expect(await renewNow(row)).toEqual({ pass: 'fake-pass-3' });
    });

    it('a failed quiet renewal keeps its retry behavior and drops provider and account detail', async () => {
      const row = await connected(new FakeConnector('exact'));
      const marker = `private-user@example.test private-password ${row.id}`;
      const before = new Date(Date.now() - 31 * 86_400_000);
      await handle.db.update(socialAccountSecrets).set({ renewedAt: before }).where(eq(socialAccountSecrets.socialAccountId, row.id));
      fake.refreshFailsOnce = new Error(marker);
      const lines: string[] = [];
      const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      expect(await renewQuietSignIns(handle.db, routed)).toEqual({ renewed: 0, ended: 0, unread: 0 });
      said.mockRestore();
      expect(lines.join(' ')).toContain('quiet renewal failed and will be tried again in 1 day');
      expect(lines.join(' ')).not.toContain(marker);
      expect(lines.join(' ')).not.toContain(row.id);
      const [stored] = await handle.db.select({ renewedAt: socialAccountSecrets.renewedAt }).from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, row.id));
      expect(stored!.renewedAt).toEqual(new Date(before.getTime() + 86_400_000));
    });

    it('a renewal and a refusal of the same account at the same moment never wait on each other in a circle', async () => {
      // The renewal is held inside the network's call while a refusal marks the account: both take the account's
      // row before its sign-in, so the refusal waits, then finds the pass was replaced. A circle would abort one.
      const row = await connected(new FakeConnector('exact'));
      fake.renewalEndsAt = ends;
      let release!: () => void;
      let called!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      // The renewal holds both rows once it is inside the network's call.
      const calling = new Promise<void>((resolve) => (called = resolve));
      const refresh = fake.refresh.bind(fake);
      fake.refresh = async () => {
        called();
        await held;
        return refresh();
      };
      const renewal = renewNow(row);
      await calling;
      const refusal = markNeedsReconnecting(handle.db, row.id, 'needs_reconnecting', { keys: readTokenKeys(TEST_TOKEN_KEYS)!, secrets: { pass: 'fake-pass-connect-1' } });
      await new Promise((resolve) => setTimeout(resolve, 200));
      release();
      expect(await renewal).toEqual({ pass: 'fake-pass-2' });
      expect(await refusal).toBe(false);
      // The refused pass was the old one: the account stays connected, with its new end date.
      expect(await readRow(row.id)).toMatchObject({ status: 'connected', signInEndsAt: ends });
    });

    it('the quiet renewal skips an account busy elsewhere, and tries it at the next run', async () => {
      const row = await connected(new FakeConnector('exact'));
      await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, row.id));
      const busy = await handle.pool.connect();
      try {
        await busy.query('begin');
        await busy.query('select id from social_accounts where id = $1 for update', [row.id]);
        expect(await renewQuietSignIns(handle.db, routed)).toEqual({ renewed: 0, ended: 0, unread: 0 });
        expect(fake.refreshes).toBe(0);
      } finally {
        await busy.query('rollback');
        busy.release();
      }
      expect(await renewQuietSignIns(handle.db, routed)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    });

    it('the quiet renewal and a refusal of the same account at the same moment never wait on each other in a circle', async () => {
      const row = await connected(new FakeConnector('exact'));
      fake.renewalEndsAt = ends;
      await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, row.id));
      let release!: () => void;
      let called!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const calling = new Promise<void>((resolve) => (called = resolve));
      const refresh = fake.refresh.bind(fake);
      fake.refresh = async () => {
        called();
        await held;
        return refresh();
      };
      const sweep = renewQuietSignIns(handle.db, routed);
      await calling;
      const refusal = markNeedsReconnecting(handle.db, row.id, 'needs_reconnecting', { keys: readTokenKeys(TEST_TOKEN_KEYS)!, secrets: { pass: 'fake-pass-connect-1' } });
      release();
      expect(await sweep).toEqual({ renewed: 1, ended: 0, unread: 0 });
      expect(await refusal).toBe(false);
      expect(await readRow(row.id)).toMatchObject({ status: 'connected', signInEndsAt: ends });
    });

    it('a renewal before a post that the connector puts off answers the sign-in as it is; any other failure stops', async () => {
      const row = await connected(new FakeConnector('exact'));
      const keys = readTokenKeys(TEST_TOKEN_KEYS)!;
      // About to end (the fake's "ended" pass), and the network asks Builtiz to wait at the renewal.
      await handle.db.update(socialAccountSecrets).set({ secrets: keys.encrypt(JSON.stringify({ pass: 'ended' }), `social_account_secrets:${row.id}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, row.id));
      const marker = `private-user@example.test private-password ${row.id}`;
      const lines: string[] = [];
      const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      fake.refreshFailsOnce = new RenewalDeferred(marker);
      expect(await freshSecrets(handle.db, routed, await readRow(row.id))).toEqual({ pass: 'ended' });
      said.mockRestore();
      expect(lines.join(' ')).toContain('renewal was put off');
      expect(lines.join(' ')).not.toContain(marker);
      expect(lines.join(' ')).not.toContain(row.id);
      // Any other failure is not known to leave a usable sign-in: it stops the post, to be tried again.
      fake.refreshFailsOnce = new Error('something else went wrong');
      await expect(freshSecrets(handle.db, routed, await readRow(row.id))).rejects.toThrow('something else');
      // When the network just refused that sign-in, a failed renewal still says so: nothing to post with.
      fake.refreshFailsOnce = new RenewalDeferred('the network asked Builtiz to wait');
      await expect(freshSecrets(handle.db, routed, await readRow(row.id), { pass: 'ended' })).rejects.toThrow('wait');
    });

    it('a renewal held up by a slow network never holds up scheduling a post for that account', async () => {
      // The renewal locks the account's row only against changes to the row itself, not against a post that names it.
      const row = await connected(new FakeConnector('exact'));
      let release!: () => void;
      let called!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const calling = new Promise<void>((resolve) => (called = resolve));
      const refresh = fake.refresh.bind(fake);
      fake.refresh = async () => {
        called();
        await held;
        return refresh();
      };
      const renewal = renewNow(row);
      await calling;
      try {
        // Waiting on the renewal would end in the database's 5-second lock timeout and a failed save.
        const id = await newPost(row, 'scheduled meanwhile', new Date(Date.now() + 3_600_000));
        expect((await read(id)).status).toBe('scheduled');
      } finally {
        release();
      }
      expect(await renewal).toEqual({ pass: 'fake-pass-2' });
    });

    it.each(['refusal', 'renewal'] as const)('does not send again when deletion is confirmed during the %s', async (when) => {
      const row = await connected(new FakeConnector('exact'));
      const confirm = async () => {
        await handle.db.transaction(async (tx) => {
          await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, row.accountId)).for('update');
          await tx.update(accounts).set({ deletionRequestedAt: sql`clock_timestamp()` }).where(eq(accounts.id, row.accountId));
        });
      };
      fake.next('expired', 'ok');
      if (when === 'refusal') {
        const publish = fake.publish.bind(fake);
        fake.publish = async (...args) => {
          const result = await publish(...args);
          await confirm();
          return result;
        };
      } else {
        const refresh = fake.refresh.bind(fake);
        fake.refresh = async () => {
          await confirm();
          return refresh();
        };
      }
      const id = await newPost(row);
      expect(await publishPost(deps, id)).toBe('not_sent');
      expect(fake.creates).toBe(1);
      expect(fake.refreshes).toBe(when === 'refusal' ? 0 : 1);
      expect(fake.posts).toHaveLength(0);
      expect(await read(id)).toMatchObject({ status: 'scheduled' });
    });

    it('a post sent after such a renewal goes out with the renewed pass', async () => {
      const row = await connected(new FakeConnector('exact'));
      fake.renewalEndsAt = ends;
      fake.next('expired', 'ok');
      const id = await newPost(row);
      expect(await publishPost(deps, id)).toBe('posted');
      expect(fake.refreshes).toBe(1);
      expect(await readRow(row.id)).toMatchObject({ status: 'connected', signInEndsAt: ends });
    });
  });

  it('Builtiz\'s own account at a network cannot post: the post waits scheduled, the status says so, and the owner is told once', async () => {
    const row = await connected(new FakeConnector('words'));
    fake.next('held', 'held');
    const [one, two] = [await newPost(row), await newPost(row)];
    expect(await publishPost(deps, one)).toBe('held');
    expect(await publishPost(deps, two)).toBe('held');
    const post = await read(one);
    expect(post).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
    expect(post.notBefore!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(fake.posts).toHaveLength(0);
    // The owner's email goes beside the post: wait for it before looking.
    await ownerTold();
    expect(told).toEqual([{ network: 'bluesky', detail: 'answered 402 CreditsDepleted' }]);
    const status = judge(await readSnapshot(handle.db));
    expect(status.status).toBe('failing');
    expect(status.heldNetworks).toEqual(['bluesky']);
    expect(status.problems).toContain("Builtiz's own Bluesky account or app cannot post right now, so posts to Bluesky wait (2 posts wait). Check its credit, limits and settings at Bluesky.");
    // Once a post goes out there again, the hold ends: the status is quiet, and a later hold tells the owner again.
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, one));
    expect(await publishPost(deps, one)).toBe('posted');
    expect(judge(await readSnapshot(handle.db)).heldNetworks).toEqual([]);
    expect(await read(one)).toMatchObject({ status: 'posted', problem: null });
  });

  it('the owner\'s email says what happened and what to check, and names no person', () => {
    const email = heldNetworkEmail({ to: 'owner@builtiz.test', network: 'x', detail: 'CreditsDepleted' });
    expect(email.subject).toBe("Builtiz can't post on X");
    expect(email.text).toContain("Builtiz's own X account can't post right now, so posts to X wait. Nothing was posted twice, and every waiting post stays scheduled.");
    expect(email.text).toContain("Check the account's credit and spending limit at X. Builtiz tries the waiting posts again by itself. They post when X accepts them. Builtiz's status check (/api/status) lists X until then.");
    expect(email.text).toContain('The answer from X was kept with this hold for support.');
    expect(email.text).not.toContain('CreditsDepleted');
  });

  it("keeps a held network\'s private answer out of process logs", async () => {
    const row = await connected(new FakeConnector('words'));
    fake.next('held');
    const logs = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps, await newPost(row))).toBe('held');
      await ownerTold();
      const written = logs.mock.calls.flat().join(' ');
      expect(written).toContain('[networks] bluesky is held until');
      expect(written).not.toContain('CreditsDepleted');
    } finally {
      logs.mockRestore();
    }
  });

  it('a network that asks Builtiz to wait before publishing gets that wait, and nothing is armed while it waits', async () => {
    const row = await connected(new FakeConnector('exact', { prepareWaitMs: 400, publishWaitSeconds: 1 }), 100);
    const id = await newPost(row);
    const running = publishPost(deps, id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const during = await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id));
    expect(during.length).toBeGreaterThan(0);
    expect(during.every((attempt) => attempt.armedAt === null)).toBe(true);
    expect(fake.creates).toBe(0);
    expect(await running).toBe('posted');
    const impatient = await connected(new FakeConnector('exact', { prepareWaitMs: 300 }), 100);
    const late = await newPost(impatient);
    // Past the extras' deadline with no wait allowed: nothing was sent, so it is tried again later.
    expect(await publishPost(deps, late)).toBe('not_sent');
    expect(fake.creates).toBe(0);
    expect(await read(late)).toMatchObject({ status: 'scheduled' });
  });

  it('the extras keep their own deadline: a network\'s wait does not lend them more time', async () => {
    const slow = await connected(new FakeConnector('exact', { extrasMs: 300, publishWaitSeconds: 1 }), 100);
    const id = await newPost(slow);
    expect(await publishPost(deps, id)).toBe('not_sent');
    expect(fake.creates).toBe(0);
    // Extras inside their time, then a wait inside its own: both fit, though together they pass the extras' time.
    const fits = await connected(new FakeConnector('exact', { extrasMs: 60, prepareWaitMs: 300, publishWaitSeconds: 1 }), 100);
    expect(await publishPost(deps, await newPost(fits))).toBe('posted');
  });

  it('a hold answered while preparing holds the network too: the status says so and the owner is told', async () => {
    const row = await connected(new FakeConnector('words'));
    fake.nextPrepare('held');
    const id = await newPost(row);
    expect(await publishPost(deps, id)).toBe('held');
    expect(await read(id)).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
    expect(await handle.db.select().from(heldNetworks)).toHaveLength(1);
    // The owner's email goes beside the post: wait for it before looking.
    await ownerTold();
    expect(told).toEqual([{ network: 'bluesky', detail: 'answered 402 CreditsDepleted' }]);
    expect(judge(await readSnapshot(handle.db)).heldNetworks).toEqual(['bluesky']);
  });

  it('a hold that cannot be written down keeps database detail private and still answers the hold', async () => {
    const row = await connected(new FakeConnector('words'));
    const privateDetail = 'postgres://owner:private-password@db.example query-value@example.test';
    const broken = new Proxy(handle.db, {
      get(target, prop) {
        if (prop === 'insert') return (table: unknown) => {
          if (table === heldNetworks) throw new Error(privateDetail);
          return target.insert(table as never);
        };
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    deps = { ...deps, network: networkRouter(broken, routed, new FakeNetwork()) };
    fake.next('held');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const id = await newPost(row);
      expect(await publishPost(deps, id)).toBe('held');
      expect(await read(id)).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
      expect(fake.creates).toBe(1);
      expect(errors.mock.calls.flat().join(' ')).toContain('[networks] bluesky could not be marked held; private details omitted');
      expect(errors.mock.calls.flat().join(' ')).not.toContain(privateDetail);
    } finally {
      errors.mockRestore();
    }
  });

  it('keeps a failed owner-notification recovery write private', async () => {
    const row = await connected(new FakeConnector('words'));
    const privateDetail = 'postgres://owner:private-password@db.example recovery-query@example.test';
    let heldUpdates = 0;
    const broken = new Proxy(handle.db, {
      get(target, prop) {
        if (prop === 'update') return (table: unknown) => {
          if (table === heldNetworks && ++heldUpdates === 2) throw new Error(privateDetail);
          return target.update(table as never);
        };
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    sends = false;
    deps = { ...deps, network: networkRouter(broken, routed, new FakeNetwork()) };
    fake.next('held');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const id = await newPost(row);
      expect(await publishPost(deps, id)).toBe('held');
      await ownerTold();
      expect(await read(id)).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
      expect(errors.mock.calls.flat().join(' ')).toContain('[networks] telling the owner about bluesky failed; private details omitted');
      expect(errors.mock.calls.flat().join(' ')).not.toContain(privateDetail);
    } finally {
      errors.mockRestore();
    }
  });

  it('the owner counts as told only once the email went: one that failed is sent again at the next hold', async () => {
    const row = await connected(new FakeConnector('words'));
    sends = false;
    fake.next('held', 'held', 'held');
    expect(await publishPost(deps, await newPost(row))).toBe('held');
    // The owner's email goes beside the post: wait for it before looking.
    await ownerTold();
    expect((await handle.db.select().from(heldNetworks))[0]!.ownerToldAt).toBeNull();
    sends = true;
    expect(await publishPost(deps, await newPost(row))).toBe('held');
    // The owner's email goes beside the post: wait for it before looking.
    await ownerTold();
    expect((await handle.db.select().from(heldNetworks))[0]!.ownerToldAt).not.toBeNull();
    expect(await publishPost(deps, await newPost(row))).toBe('held');
    // The owner's email goes beside the post: wait for it before looking.
    await ownerTold();
    expect(told).toHaveLength(2);
  });

  it('the key a network names is saved before the create, so a lost reply is checked by it', async () => {
    const row = await connected(new FakeConnector('exact', { networkKey: true }));
    fake.next('lost_reply');
    const id = await newPost(row);
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect((await read(id)).postKey).toBe('container-1');
    expect(await checkPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(1);
  });

  it('a post edited after an earlier try reached the network is never sent again, and is recorded with the words that went out', async () => {
    const row = await connected(new FakeConnector('exact', { networkKey: true }));
    fake.next('stored_limited');
    const id = await newPost(row, 'the earlier words');
    expect(await publishPost(deps, id)).toBe('limited');
    // The person edits while it waits (what saving a scheduled post does), and the wait ends.
    await handle.db.update(posts).set({ text: 'the new words', notBefore: null }).where(eq(posts.id, id));
    fake.foundAs = 'the earlier words';
    expect(await publishPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(1);
    expect(await read(id)).toMatchObject({ status: 'posted', text: 'the earlier words' });
  });

  it('choosing the same social account again keeps the post\'s key, so an earlier try that reached the network is still found (audit, 13 Dec)', async () => {
    const row = await connected(new FakeConnector('exact', { networkKey: true }));
    fake.next('stored_limited');
    const id = await newPost(row);
    expect(await publishPost(deps, id)).toBe('limited');
    const key = (await read(id)).postKey;
    expect(await changeSocialAccount(handle.db, queue, row.accountId, id, row.id)).toMatchObject({ kind: 'done' });
    expect((await read(id)).postKey).toBe(key);
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(1);
  });

  it('a post the network holds under earlier words is recorded with them, and the check is told when it was sent', async () => {
    const row = await connected(new FakeConnector('exact', { networkKey: true }));
    fake.next('lost_reply');
    const id = await newPost(row, 'the new words', new Date(Date.now() - 3_600_000));
    // An hour late: it goes at the moment the sweeper gave it (late-posts.test.ts), not at its job's old time.
    await handle.db.update(posts).set({ notBefore: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    fake.foundAs = 'the earlier words';
    expect(await checkPost(deps, id)).toBe('posted');
    // What went out is what the row says, so the screen says the change was not posted.
    expect((await read(id)).text).toBe('the earlier words');
    // The check knows when the send went out (an hour after the post's time here), not only the post's time.
    expect(Date.now() - fake.lastLookup!.triedAt!.getTime()).toBeLessThan(60_000);
  });

  it('a check by words never takes the same words posted by hand before the post\'s time as Builtiz\'s', async () => {
    const row = await connected(new FakeConnector('words'));
    const publishAt = new Date(Date.now() - 1_000);
    fake.postedByHand('Shipping today', new Date(publishAt.getTime() - 60_000));
    fake.next('unknown_unsent');
    const id = await newPost(row, 'Shipping today', publishAt);
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
  });

  it('keeps a duplicate look-back provider answer out of process logs', async () => {
    const row = await connected(new FakeConnector('words'));
    const id = await newPost(row, 'Same words');
    await handle.db.insert(publishAttempts).values({
      postId: id,
      phase: 'done',
      armedAt: new Date(Date.now() - 60_000),
      outcome: 'unknown',
    });
    const marker = 'provider-private-marker';
    fake.publish = async () => ({ kind: 'unknown', detail: 'answered 403 duplicate', alreadyThere: { lookBackMs: 86_400_000 } });
    fake.findPost = async () => {
      throw new Error(marker);
    };
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      const written = warnings.mock.calls.flat().join(' ');
      expect(written).toContain(`[publish] ${id} asked the person after a duplicate: the look-back read failed`);
      expect(written).not.toContain(marker);
    } finally {
      warnings.mockRestore();
    }
  });

  it('a try after one that never reached the network sends at once, without reading the network first', async () => {
    // A network that refuses before writing (X): the limit stored nothing.
    const row = await connected(new FakeConnector('words', { refusesBeforeWriting: true }));
    let reads = 0;
    const find = fake.findPost.bind(fake);
    fake.findPost = async (...args) => {
      reads += 1;
      return find(...args);
    };
    fake.next('limited');
    const id = await newPost(row, 'Read nothing first');
    expect(await publishPost(deps, id)).toBe('limited');
    await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
    // The first try was armed but refused before anything was written: nothing to look for, so no read (decided 28 Nov
    // 2026: read only after a try that may have posted).
    expect(await publishPost(deps, id)).toBe('posted');
    expect(reads).toBe(0);
    // A try that stopped before sending (nothing armed) is followed by none.
    fake.next('ok');
    const fresh = await newPost(row, 'Never armed');
    await handle.db.update(posts).set({ attempts: 1 }).where(eq(posts.id, fresh));
    expect(await publishPost(deps, fresh)).toBe('posted');
    expect(reads).toBe(0);
  });

  it('a second try after a lost reply on a words network finds the first and sends nothing', async () => {
    const row = await connected(new FakeConnector('words'));
    fake.next('lost_reply');
    const id = await newPost(row, 'Once only');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, id));
    expect(await publishPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(1);
    expect(fake.posts.filter((post) => post.text === 'Once only')).toHaveLength(1);
  });
});
