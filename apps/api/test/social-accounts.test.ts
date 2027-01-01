import { connectors, ConnectRefused, SignInEnded } from '@builtiz/connectors';
import { startBlueskyStandIn, type BlueskyStandIn, type StandInAccount } from '@builtiz/connectors/testing';
import { accounts, connectStarts, posts, serverApps, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { emailNeedsReconnecting, needsReconnectingEmail } from '../src/networks/reconnect-email.js';
import { verifierBinding } from '../src/networks/connect-start-keys.js';
import { runRekey } from '../src/rekey-run.js';
import { refuseUnreadableKeys } from '../src/networks/keys-check.js';
import { checkKeysAtStart, keysSaid, keysStarted, sayKeys } from '../src/networks/keys-held.js';
import { KeysCannotRead, readTokenKeys } from '../src/networks/secrets.js';
import { askUnreadableToReconnect, countUnreadableByKey, freshSecrets, recordUnreadableByKey, markNeedsReconnecting, reencryptAll, renewQuietSignIns, type Networks } from '../src/networks/social-accounts.js';
import { reencryptUploadSessions, sessionContext } from '../src/networks/upload-session.js';
import { memoryMailer } from '../src/sign-in/mailer.js';
import { publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, seedPost, startedWith, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/** A check by the post's key alone: Bluesky reads a post back by its key. */
const byKey = (postKey: string) => ({ postKey, text: '', sentAfter: new Date(0) });

let handle: DbHandle;
/** `rekey` after both services restarted with these keys: only then is anything stored again (keys-held.ts). */
const storedAgain = async (keys: NonNullable<ReturnType<typeof readTokenKeys>>) => {
  await startedWith(handle.db, keys);
  return reencryptAll(handle.db, keys);
};
let queue: Queue;
let api: TestApp;
let stand: BlueskyStandIn;
let networks: Networks;
let deps: PublisherDeps;
let builder: StandInAccount;

const APP_PASSWORD = 'cana-ryap-ppas-swrd';

let extra: TestApp | undefined;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startBlueskyStandIn();
  builder = stand.addAccount('builder.test', APP_PASSWORD, 'Bea Builder');
  stand.addAccount('friend.test');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  // Every test starts with an empty Bluesky and no social accounts. Each test's person is new.
  stand.records.length = 0;
  stand.creates = 0;
  stand.refreshes = 0;
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${serverApps} cascade`);
  // The services here started with the test key; a test that takes its record away gets it back for the next.
  await startedWith(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
});
afterAll(async () => {
  await extra?.close();
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

const connect = (person: TestPerson, handleTyped = 'builder.test', appPassword = APP_PASSWORD) =>
  person.agent.post('/api/social-accounts/bluesky').send({ handle: handleTyped, appPassword });

async function draft(person: TestPerson, text: string) {
  const made = await person.agent.post('/api/drafts').send({ title: '', text }).expect(201);
  return made.body as { id: string; revision: number };
}
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();
/** Schedule answers every live post of the draft; these drafts each have one, read as the answer's body. */
function onePost<T extends { status: number; body: any }>(answer: T): T {
  if (answer.status === 200 || answer.status === 201) {
    expect(answer.body.posts).toHaveLength(1);
    return Object.assign(answer, { body: answer.body.posts[0] });
  }
  return answer;
}
async function schedule(person: TestPerson, text: string, more: Record<string, unknown> = {}) {
  const made = await draft(person, text);
  return onePost(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: inAnHour(), ...more }));
}
function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}
/** Makes a scheduled post due now and runs the publisher on it, as the worker does. */
async function post(id: string) {
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
  return publishPost(deps, id);
}

describe('links from Social accounts', () => {
  it('uses only a matching channel receipt from the signed-in account and never returns the Discord message', async () => {
    const me = await api.person();
    const other = await api.person();
    const channel = '1290000000000000011';
    const message = '1290000000000000022';
    const address = `https://discord.com/channels/1290000000000000033/${channel}`;
    const [mine, theirs] = await handle.db.insert(socialAccounts).values([me, other].map(({ accountId }) =>
      ({ accountId, network: 'discord' as const, networkAccountId: channel, handle: '' }))).returning();
    const read = async () => (await me.agent.get('/api/social-accounts').expect(200)).body.accounts;
    const sent = { network: 'discord', text: 'Private', status: 'posted' as const, postedAt: new Date(), publishAt: new Date(), externalId: message, url: `${address}/${message}` };
    await seedPost(handle, { ...sent, accountId: other.accountId, socialAccountId: theirs!.id });
    const before = await read();
    expect(before).toMatchObject([{ id: mine!.id }]);
    expect(before[0]).not.toHaveProperty('channelUrl');
    const post = await seedPost(handle, { ...sent, accountId: me.accountId, socialAccountId: mine!.id });
    const listed = await read();
    expect(listed[0].channelUrl).toBe(address);
    expect(JSON.stringify(listed)).not.toContain(message);
    for (const url of [sent.url.replace(channel, '1290000000000000044'), sent.url + '?extra', 'https://discord.gg/example']) {
      await handle.db.update(posts).set({ url }).where(eq(posts.id, post.id));
      expect((await read())[0]).not.toHaveProperty('channelUrl');
    }
  });

  it('uses only a confirmed X post ID and drops the old handle from its address', async () => {
    const me = await api.person();
    const [row] = await handle.db.insert(socialAccounts).values({
      accountId: me.accountId, network: 'x', networkAccountId: '123456789', handle: 'current_name',
    }).returning();
    const read = async () => (await me.agent.get('/api/social-accounts').expect(200)).body.accounts[0];
    const externalId = '1234567890123456789';
    const url = 'https://x.com/old_name/status/' + externalId;
    const canonical = 'https://x.com/i/web/status/' + externalId;
    const sent = { accountId: me.accountId, socialAccountId: row!.id, network: 'x', text: 'Notes', status: 'posted' as const,
      postedAt: new Date(), publishAt: new Date(), externalId, url };
    await seedPost(handle, { ...sent, accountId: (await api.person()).accountId });
    await seedPost(handle, { ...sent, status: 'failed' });
    expect(await read()).not.toHaveProperty('recentPostUrl');
    const post = await seedPost(handle, sent);
    expect((await read()).recentPostUrl).toBe(canonical);
    await handle.db.update(posts).set({ url: canonical }).where(eq(posts.id, post.id));
    expect((await read()).recentPostUrl).toBe(canonical);
    for (const address of [url + '?extra', url + '0', url.replace('x.com', 'x.com.example'), url.replace('old_name', 'other/user')]) {
      await handle.db.update(posts).set({ url: address }).where(eq(posts.id, post.id));
      expect(await read()).not.toHaveProperty('recentPostUrl');
    }
    await handle.db.update(posts).set({ url, externalId: '0' }).where(eq(posts.id, post.id));
    expect(await read()).not.toHaveProperty('recentPostUrl');
  });

  it('uses only the connected LinkedIn account’s own post ID and exact feed address', async () => {
    const me = await api.person();
    const other = await api.person();
    const [mine, second] = await handle.db.insert(socialAccounts).values(['member_1', 'member_2'].map((networkAccountId) =>
      ({ accountId: me.accountId, network: 'linkedin' as const, networkAccountId, handle: '', name: 'Sam' }))).returning();
    const read = async () => (await me.agent.get('/api/social-accounts').expect(200)).body.accounts.find((row: { id: string }) => row.id === mine!.id);
    const url = 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12/';
    const sent = { accountId: me.accountId, socialAccountId: mine!.id, network: 'linkedin', text: 'Notes', status: 'posted' as const,
      publishAt: new Date(), postedAt: new Date(), externalId: 'urn:li:ugcPost:12', url };
    await seedPost(handle, { ...sent, accountId: other.accountId });
    await seedPost(handle, { ...sent, socialAccountId: second!.id });
    await seedPost(handle, { ...sent, network: 'telegram' });
    await seedPost(handle, { ...sent, status: 'failed' });
    expect(await read()).not.toHaveProperty('recentPostUrl');
    const post = await seedPost(handle, sent);
    expect((await read()).recentPostUrl).toBe(url);
    for (const invalid of [
      { externalId: 'urn:li:ugcPost:13', url },
      { externalId: 'urn:li:person:12', url: url.replace('ugcPost', 'person') },
      { externalId: sent.externalId, url: url + '?extra' },
      { externalId: sent.externalId, url: 'https://www.linkedin.com/in/me/' },
      { externalId: null, url },
    ]) {
      await handle.db.update(posts).set(invalid).where(eq(posts.id, post.id));
      expect(await read()).not.toHaveProperty('recentPostUrl');
    }
    await handle.db.update(posts).set({ externalId: sent.externalId }).where(eq(posts.id, post.id));
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, mine!.id));
    expect(await read()).not.toHaveProperty('recentPostUrl');
  });

  it('keeps an earlier confirmed account link when newer posts have no usable receipt', async () => {
    const me = await api.person();
    const [row] = await handle.db.insert(socialAccounts).values({
      accountId: me.accountId, network: 'linkedin', networkAccountId: 'member_1', handle: '',
    }).returning();
    const sent = { accountId: me.accountId, socialAccountId: row!.id, network: 'linkedin', text: 'Notes', status: 'posted' as const };
    const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
    const url = 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12/';
    await seedPost(handle, { ...sent, publishAt: at(1), postedAt: at(1), externalId: 'urn:li:ugcPost:12', url });
    await seedPost(handle, { ...sent, publishAt: at(2), postedAt: at(2), externalId: 'urn:li:ugcPost:13', url });
    await seedPost(handle, { ...sent, publishAt: at(3), postedAt: at(3), externalId: null, url: null });
    const answer = await me.agent.get('/api/social-accounts').expect(200);
    expect(answer.body.accounts).toMatchObject([{ id: row!.id, recentPostUrl: url }]);
  });

  it('opens a recent private Telegram message only for its own chat', async () => {
    const me = await api.person();
    const chat = '-1001234567890';
    const [row] = await handle.db.insert(socialAccounts).values({ accountId: me.accountId, network: 'telegram', networkAccountId: chat, handle: '' }).returning();
    const read = async () => (await me.agent.get('/api/social-accounts').expect(200)).body.accounts[0];
    const sent = { accountId: me.accountId, socialAccountId: row!.id, network: 'telegram', text: 'Notes', status: 'posted' as const };
    const at = (second: number) => new Date(Date.UTC(2025, 0, 1, 0, 0, second));
    const earlier = await seedPost(handle, { ...sent, publishAt: at(2), postedAt: at(2), externalId: chat + ':8', url: 'https://t.me/c/1234567890/8' });
    const last = await seedPost(handle, { ...sent, publishAt: at(1), postedAt: at(3), externalId: chat + ':9', url: 'https://t.me/c/1234567890/9' });
    expect((await read()).recentPostUrl).toBe(last.url);
    for (const url of ['https://t.me/+example', 'https://t.me/c/9876543210/9', 'https://t.me/c/1234567890/10', 'https://t.me/c/1234567890/9?extra']) {
      await handle.db.update(posts).set({ url }).where(eq(posts.id, last.id));
      expect((await read()).recentPostUrl).toBe(earlier.url);
    }
    await handle.db.update(posts).set({ url: null }).where(eq(posts.id, earlier.id));
    expect(await read()).not.toHaveProperty('recentPostUrl');
    await handle.db.update(posts).set({ url: last.url }).where(eq(posts.id, last.id));
    await handle.db.update(socialAccounts).set({ handle: 'public_chat' }).where(eq(socialAccounts.id, row!.id));
    expect(await read()).not.toHaveProperty('recentPostUrl');
    await handle.db.update(socialAccounts).set({ handle: '', status: 'needs_reconnecting' }).where(eq(socialAccounts.id, row!.id));
    expect(await read()).not.toHaveProperty('recentPostUrl');
  });
});

describe('connecting a Bluesky account', () => {
  it('connects with a handle and an app password, and answers the account without anything secret', async () => {
    const person = await api.person();
    const empty = await person.agent.get('/api/social-accounts').expect(200);
    expect(empty.body).toEqual({ accounts: [], turnedOn: true, offered: ['bluesky', 'mastodon'], onTestNetwork: 0, counted: [] });

    const answer = await connect(person, '@Builder.test').expect(200);
    expect(answer.body).toMatchObject({
      account: { network: 'bluesky', handle: 'builder.test', name: 'Bea Builder', state: 'connected', problem: null, onHold: 0, permissions: { posting: 'requested_at_connect', destinationOnly: false } },
      scheduledAgain: 0,
      nextAt: null,
      stillOnHold: 0,
    });
    expect(Object.keys(answer.body.account).sort()).toEqual(['avatarUrl', 'connectedAt', 'handle', 'id', 'name', 'network', 'networkAccountId', 'onHold', 'permissions', 'problem', 'senderName', 'signInEndsAt', 'state', 'textMax']);
    // Bluesky's sign-in is renewed by Builtiz: it has no end date.
    expect(answer.body.account.signInEndsAt).toBeNull();
    const listed = await person.agent.get('/api/social-accounts').expect(200);
    expect(listed.body.accounts).toEqual([answer.body.account]);
    expect(JSON.stringify([answer.body, listed.body])).not.toMatch(/stand\.|Jwt|password/i);
  });

  it('keeps a connector refusal code but drops its free-form detail', async () => {
    const marker = 'private-user@example.test private-password';
    const broken: Networks = {
      ...networks,
      connectors: {
        ...networks.connectors,
        bluesky: { ...networks.connectors.bluesky, connect: async () => Promise.reject(new ConnectRefused('app_password_refused', marker)) },
      },
    };
    const other = await testApp(handle, queue, { networks: broken });
    try {
      const person = await other.person();
      const lines: string[] = [];
      const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      await connect(person).expect(400);
      said.mockRestore();
      expect(lines.join(' ')).toContain('connect refused: app_password_refused');
      expect(lines.join(' ')).not.toContain(marker);
    } finally {
      await other.close();
    }
  });

  it('never stores the app password, stores the pass encrypted, and writes neither to the log', async () => {
    const lines: string[] = [];
    const spies = (['log', 'error', 'warn', 'info'] as const).map((method) => vi.spyOn(console, method).mockImplementation((...args) => void lines.push(args.map(String).join(' '))));
    try {
      const person = await api.person();
      await connect(person, 'builder.test', 'wron-gapp-pass-word').expect(400);
      const { body } = await connect(person).expect(200);
      const scheduled = expectStatus(await schedule(person, 'a post that will be refused'), 201);
      stand.next('refused');
      await post(scheduled.body.id);
      stand.endSignIns();
      stand.expirePasses();
      const second = await schedule(person, 'a post whose sign-in ended');
      await post(second.body.id);

      const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id));
      const everything = JSON.stringify(await handle.pool.query('select * from social_accounts, social_account_secrets')) + lines.join('\n');
      expect(everything).not.toContain(APP_PASSWORD);
      expect(everything).not.toContain('wron-gapp-pass-word');
      // A pass from the stand-in always starts with "stand.": none is stored or logged as it is.
      expect(everything).not.toMatch(/stand\.[A-Za-z0-9_-]{10,}/);
      expect(stored!.secrets.split('.')).toHaveLength(4);
      expect(lines.join('\n')).toContain('connect refused: app_password_refused');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it.each([
    ['nobody.test', APP_PASSWORD, 'handle_not_found', "couldn't find"],
    ['not a handle', APP_PASSWORD, 'handle_shape', 'not a Bluesky handle'],
    ['builder.test', 'My-Main-Password-1', 'main_password', 'does not look like an app password'],
    ['builder.test', 'abcd-abcd-abcd-abcd', 'app_password_refused', 'refused this app password'],
  ])('refuses %s / %s with our own words (%s)', async (typed, password, problem, words) => {
    const person = await api.person();
    const refused = await connect(person, typed, password).expect(400);
    expect(refused.body.problem).toBe(problem);
    expect(refused.body.message).toContain(words);
    expect(refused.body.message).toContain('Nothing was connected.');
    // Never the network's own words.
    expect(refused.body.message).not.toMatch(/AuthenticationRequired|Invalid identifier/);
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toEqual([]);
  });

  it('refuses a handle whose account does not name it back', async () => {
    const person = await api.person();
    // The lookup answers builder's id for another name; builder's own record names only builder.test.
    const impostor = stand.addAccount('impostor.test');
    impostor.did = builder.did;
    const refused = await connect(person, 'impostor.test').expect(400);
    expect(refused.body.problem).toBe('handle_not_found');
  });

  it('says so when this copy of Builtiz is not set up to keep sign-ins', async () => {
    extra = await testApp(handle, queue, { networks: createNetworks({ BLUESKY_DEV_URL: stand.url }) });
    const person = await extra.person();
    expect((await person.agent.get('/api/social-accounts').expect(200)).body.turnedOn).toBe(false);
    const refused = await connect(person).expect(503);
    expect(refused.body.message).toBe('Social accounts are not turned on for this copy of Builtiz. Nothing was connected.');
  });

  it('allows 10 tries in 5 minutes, so Builtiz cannot be used to guess a password', async () => {
    const person = await api.person();
    for (let i = 0; i < 10; i += 1) await connect(person, 'builder.test', 'abcd-abcd-abcd-abcd').expect(400);
    const stopped = await connect(person).expect(429);
    // Builtiz's own limit, said as Builtiz's: never "Bluesky asked us to wait".
    expect(stopped.body.problem).toBe('too_many_tries');
    expect(stopped.body.message).toContain('Nothing was connected.');
  });

  it('keeps one person away from another person\'s social account', async () => {
    const first = await api.person();
    const second = await api.person();
    const { body } = await connect(first).expect(200);
    const id = body.account.id as string;
    expect((await second.agent.get('/api/social-accounts')).body.accounts).toEqual([]);
    await second.agent.delete(`/api/social-accounts/${id}`).expect(404);
    await second.agent.post(`/api/social-accounts/${id}/test-network-posts`).expect(404);
    const refused = expectStatus(await schedule(second, 'mine, to your account', { socialAccountId: id }), 400);
    expect(refused.body.message).toBe('That social account is not connected. Nothing was scheduled.');
    expect((await first.agent.get('/api/social-accounts')).body.accounts[0].state).toBe('connected');
  });
});

describe('posting to Bluesky', () => {
  it('a scheduled post goes to the connected account, once, with its link marked and a link preview', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const text = `Shipping today 🚀 ${stand.pageUrl} thanks @friend.test and @nobody.test #buildinpublic`;
    const scheduled = expectStatus(await schedule(person, text), 201);
    expect(scheduled.body).toMatchObject({ network: 'bluesky', socialAccount: { handle: 'builder.test', state: 'connected' }, url: null, problem: null });

    expect(await post(scheduled.body.id)).toBe('posted');
    expect(await publishPost(deps, scheduled.body.id)).toBe('skipped');
    expect(stand.records).toHaveLength(1);
    const { record, did, rkey } = stand.records[0]!;
    expect(did).toBe(builder.did);
    expect(record).toMatchObject({ $type: 'app.bsky.feed.post', text });
    expect(typeof record.createdAt).toBe('string');
    const facets = record.facets as Array<{ index: { byteStart: number; byteEnd: number }; features: Array<Record<string, string>> }>;
    const shown = (facet: (typeof facets)[number]) => Buffer.from(text).subarray(facet.index.byteStart, facet.index.byteEnd).toString();
    expect(facets.map((facet) => [facet.features[0]!.$type, shown(facet)])).toEqual([
      ['app.bsky.richtext.facet#link', stand.pageUrl],
      // A handle that leads to an account is a mention; one that leads nowhere stays plain text.
      ['app.bsky.richtext.facet#mention', '@friend.test'],
      ['app.bsky.richtext.facet#tag', '#buildinpublic'],
    ]);
    expect(record.embed).toMatchObject({
      $type: 'app.bsky.embed.external',
      external: { uri: stand.pageUrl, title: 'A page about Builtiz', description: 'What the page says.', thumb: { $type: 'blob', mimeType: 'image/png' } },
    });

    const read = await person.agent.get(`/api/posts/${scheduled.body.id}`).expect(200);
    expect(read.body).toMatchObject({ state: 'posted', url: `https://bsky.app/profile/${builder.did}/post/${rkey}`, problem: null });
  });

  it('a page that cannot be read never stops the post: it posts without a preview', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const scheduled = expectStatus(await schedule(person, `gone ${stand.url}/no-such-page and inside https://169.254.169.254/latest`), 201);
    expect(await post(scheduled.body.id)).toBe('posted');
    expect(stand.records[0]!.record.embed).toBeUndefined();
    expect((stand.records[0]!.record.facets as unknown[]).length).toBe(2);
  });

  it('a key that was used answers no second record, and the connector calls it unclear, not failed', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, body.account.id));
    const connector = networks.connectors.bluesky;
    // A second sign-in at the stand-in, to call the connector directly.
    const { secrets } = await connector.connect!({ handle: 'builder.test', password: APP_PASSWORD }, networks.base);
    const ctx = { ...networks.base, account: { networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: row!.serverUrl }, secrets };
    const key = connector.newPostKey();
    expect((await connector.publish(ctx, { record: { $type: 'app.bsky.feed.post', text: 'once' } }, key)).kind).toBe('posted');
    expect((await connector.publish(ctx, { record: { $type: 'app.bsky.feed.post', text: 'twice' } }, key)).kind).toBe('unknown');
    expect(stand.recordsOf(builder.did, key)).toBe(1);
    expect(await connector.findPost(ctx, { ...byKey(key), text: 'twice' })).toBe('cannot_check');
    expect(await connector.findPost(ctx, { ...byKey(key), text: 'once' })).toMatchObject({ url: `https://bsky.app/profile/${builder.did}/post/${key}` });
    expect(await connector.findPost(ctx, byKey(connector.newPostKey()))).toBe('absent');
    stand.failReads(1);
    await expect(connector.findPost(ctx, byKey(key))).rejects.toThrow();
  });

  it('counts the way Bluesky counts: 300 characters fit there, and 281 do not fit the test network', async () => {
    const person = await api.person();
    const long = 'a'.repeat(290);
    const onTest = expectStatus(await schedule(person, long), 400);
    expect(onTest.body.message).toBe('Cut 10 characters to post this. Nothing was scheduled.');
    await connect(person).expect(200);
    // With a social account connected and none named, the post goes to it.
    const onBluesky = expectStatus(await schedule(person, long), 201);
    expect(onBluesky.body.network).toBe('bluesky');
    const tooLong = expectStatus(await schedule(person, 'a'.repeat(301)), 400);
    expect(tooLong.body.message).toBe('Cut 1 character to post this on Bluesky. Nothing was scheduled.');
    // An emoji made of several parts is 1 character on Bluesky.
    expectStatus(await schedule(person, `${'a'.repeat(299)}👨‍👩‍👧‍👦`), 201);
  });
});

describe('posts scheduled before an account was connected', () => {
  it('stay on the test network until the person sets them to post on the account; then they post there', async () => {
    const person = await api.person();
    const before = expectStatus(await schedule(person, 'scheduled before connecting'), 201);
    expect(before.body).toMatchObject({ network: 'test', socialAccount: null });
    const done = expectStatus(await schedule(person, 'already posted on the test network'), 201);
    expect(await post(done.body.id)).toBe('posted');

    const { body } = await connect(person).expect(200);
    expect((await person.agent.get('/api/social-accounts')).body.onTestNetwork).toBe(1);
    // Connecting changed nothing by itself.
    expect((await person.agent.get(`/api/posts/${before.body.id}`)).body.network).toBe('test');

    const moved = await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts`).expect(200);
    expect(moved.body).toMatchObject({ moved: 1 });
    expect((await person.agent.get('/api/social-accounts')).body.onTestNetwork).toBe(0);
    expect((await person.agent.get(`/api/posts/${done.body.id}`)).body).toMatchObject({ network: 'test', state: 'posted' });
    expect(await post(before.body.id)).toBe('posted');
    expect(stand.records.map((r) => r.record.text)).toEqual(['scheduled before connecting']);
  });

  it('one scheduled post can be set to a social account, only while it is scheduled', async () => {
    const person = await api.person();
    const before = expectStatus(await schedule(person, 'one post'), 201);
    const { body } = await connect(person).expect(200);
    const changed = await person.agent.patch(`/api/posts/${before.body.id}`).send({ socialAccountId: body.account.id }).expect(200);
    expect(changed.body).toMatchObject({ network: 'bluesky', socialAccount: { id: body.account.id } });
    expect(await post(before.body.id)).toBe('posted');
    const late = await person.agent.patch(`/api/posts/${before.body.id}`).send({ socialAccountId: body.account.id }).expect(409);
    expect(late.body.message).toBe('This post was posted. Nothing was changed.');
    await person.agent.patch(`/api/posts/${before.body.id}`).send({ socialAccountId: 'nope' }).expect(400);
  });
});

describe('disconnecting and reconnecting', () => {
  it('disconnect keeps the posts: scheduled ones go on hold, posted ones stay posted, and the sign-in is gone here and at Bluesky', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const id = body.account.id as string;
    const posted = expectStatus(await schedule(person, 'posted before the disconnect'), 201);
    expect(await post(posted.body.id)).toBe('posted');
    const waiting = expectStatus(await schedule(person, 'waiting'), 201);

    const gone = await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    expect(gone.body).toEqual({ onHold: 1, accessEnded: true });
    expect((await person.agent.get(`/api/posts/${posted.body.id}`)).body.state).toBe('posted');
    expect((await person.agent.get(`/api/posts/${waiting.body.id}`)).body).toMatchObject({ state: 'on_hold', problem: 'disconnected', socialAccount: { state: 'disconnected' } });
    expect(await handle.db.select().from(socialAccountSecrets)).toHaveLength(0);
    // Bluesky ended the sign-in too: the pass Builtiz held no longer renews.
    expect(stand.refreshes).toBe(0);
    await person.agent.delete(`/api/social-accounts/${id}`).expect(404);

    // Still listed while it has posts on hold, so the person sees why they wait.
    const listed = await person.agent.get('/api/social-accounts').expect(200);
    expect(listed.body.accounts).toMatchObject([{ id, state: 'disconnected', onHold: 1, permissions: { posting: 'unavailable', destinationOnly: false } }]);
    // On hold is in the Scheduled list and its count, not in Failed.
    expect((await person.agent.get('/api/posts/counts')).body).toMatchObject({ scheduled: 1, failed: 0 });
    // A new post cannot go to it.
    const refused = expectStatus(await schedule(person, 'to a disconnected account', { socialAccountId: id }), 400);
    expect(refused.body.message).toContain('not connected');

    const back = await connect(person).expect(200);
    expect(back.body).toMatchObject({ account: { id, state: 'connected', onHold: 0 }, scheduledAgain: 1, stillOnHold: 0 });
    expect(back.body.nextAt).toBe((await person.agent.get(`/api/posts/${waiting.body.id}`)).body.publishAt);
    expect(await post(waiting.body.id)).toBe('posted');
    expect(stand.records).toHaveLength(2);
  });

  it('a failed network sign-out keeps the disconnect recovery and omits provider and account detail from logs', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const id = body.account.id as string;
    const waiting = expectStatus(await schedule(person, 'waiting after a failed sign-out'), 201);
    const marker = 'private-provider-token';
    const failure = new Error('provider refusal');
    failure.name = marker;
    const ended = vi.spyOn(networks.connectors.bluesky, 'signOut').mockRejectedValueOnce(failure);
    const lines: string[] = [];
    const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    try {
      const gone = await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
      expect(gone.body).toEqual({ onHold: 1, accessEnded: false });
      expect(ended).toHaveBeenCalledTimes(1);
      expect(await handle.db.select().from(socialAccountSecrets)).toHaveLength(0);
      expect((await person.agent.get(`/api/posts/${waiting.body.id}`)).body).toMatchObject({ state: 'on_hold', problem: 'disconnected' });
    } finally {
      said.mockRestore();
      ended.mockRestore();
    }
    expect(lines.join(' ')).toContain('a bluesky sign-in was not ended at the network');
    expect(lines.join(' ')).not.toContain(marker);
    expect(lines.join(' ')).not.toContain(id);
  });

  it('a disconnected account with nothing on hold leaves the list', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    await person.agent.delete(`/api/social-accounts/${body.account.id}`).expect(200);
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toEqual([]);
  });

  it('a post on hold can be moved to drafts, or scheduled again in one call once the account is back', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const first = await draft(person, 'on hold, then to drafts');
    const one = onePost(await person.agent.post(`/api/drafts/${first.id}/schedule`).send({ revision: first.revision, publishAt: inAnHour() }).expect(201));
    const second = await draft(person, 'on hold, then scheduled again');
    const two = onePost(await person.agent.post(`/api/drafts/${second.id}/schedule`).send({ revision: second.revision, publishAt: inAnHour() }).expect(201));
    stand.endSignIns();
    stand.expirePasses();
    expect(await post(one.body.id)).toBe('on_hold');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toMatchObject([{ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 2 }]);
    const held = await person.agent.patch(`/api/posts/${two.body.id}`).send({ ifSocialAccountId: two.body.socialAccount.id, publishAt: inAnHour() }).expect(409);
    expect(held.body.message).toBe('This post is on hold. Nothing was posted. Reconnect its social account, or schedule it again.');

    await person.agent.post(`/api/posts/${one.body.id}/cancel`).expect(200);
    // Its time has passed, so a reconnect does not post it by itself.
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 60_000) }).where(eq(posts.id, two.body.id));
    const back = await connect(person).expect(200);
    expect(back.body).toMatchObject({ scheduledAgain: 0, stillOnHold: 1 });
    const again = onePost(await person.agent.post(`/api/drafts/${second.id}/schedule`).send({ revision: second.revision, publishAt: inAnHour() }).expect(201));
    expect(again.body).toMatchObject({ state: 'scheduled', network: 'bluesky' });
    expect(again.body.id).not.toBe(two.body.id);
    expect(stand.records).toHaveLength(0);
  });
});

describe('scheduling while the account needs reconnecting', () => {
  it('keeps posts on hold after a reconnect during account deletion', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const made = expectStatus(await schedule(person, 'waiting for this account'), 201);
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(eq(posts.id, made.body.id));
    await handle.db.update(accounts).set({ deletionRequestedAt: new Date() }).where(eq(accounts.id, person.accountId));
    const back = await connect(person).expect(200);
    expect(back.body.scheduledAgain).toBe(0);
    const [row] = await handle.db.select().from(posts).where(eq(posts.id, made.body.id));
    expect(row?.status).toBe('on_hold');
  });

  it('puts the new post on hold for that account, never on the test network, and a reconnect schedules it', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const first = expectStatus(await schedule(person, 'the post that finds the sign-in ended'), 201);
    stand.endSignIns();
    stand.expirePasses();
    expect(await post(first.body.id)).toBe('on_hold');
    const made = expectStatus(await schedule(person, 'written while it needs reconnecting'), 201);
    expect(made.body).toMatchObject({ state: 'on_hold', network: 'bluesky', problem: 'needs_reconnecting' });
    expect(await publishPost(deps, made.body.id)).toBe('skipped');
    const back = await connect(person).expect(200);
    expect(back.body.scheduledAgain).toBe(1);
    expect(await post(made.body.id)).toBe('posted');
    expect(stand.records.map((r) => r.record.text)).toEqual(['written while it needs reconnecting']);
  });
});

describe('a post never goes somewhere the screen did not name', () => {
  it('a call that names the test network is refused once a social account could take the post', async () => {
    const person = await api.person();
    // Nothing connected: naming the test network is right.
    const onTest = expectStatus(await schedule(person, 'named for the test network', { socialAccountId: null }), 201);
    expect(onTest.body.network).toBe('test');
    // Another tab connects Bluesky. A screen that still says "test network" presses Schedule.
    await connect(person).expect(200);
    const refused = expectStatus(await schedule(person, 'the screen said test network', { socialAccountId: null }), 400);
    expect(refused.body.message).toBe('Your social accounts changed. Nothing was scheduled. Check where this post goes, then try again.');
    expect(stand.records).toHaveLength(0);
    // The same holds while the account only needs reconnecting.
    stand.endSignIns();
    stand.expirePasses();
    const due = expectStatus(await schedule(person, 'finds the sign-in ended'), 201);
    expect(await post(due.body.id)).toBe('on_hold');
    expectStatus(await schedule(person, 'still says test network', { socialAccountId: null }), 400);
    // A scheduled post cannot be moved off a social account by a null either.
    await person.agent.patch(`/api/posts/${onTest.body.id}`).send({ socialAccountId: null }).expect(400);
  });
});

describe('a post written at the moment of a reconnect', () => {
  it('waits for a change to its social account to finish, so it is never left on hold on a connected account', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const made = await draft(person, 'written while the social account is changing');
    // Another change is writing the social account's row, exactly as a reconnect or a disconnect does (an update
    // of its own columns). The post's link to the account does not wait for that by itself; the read in schedule does.
    const holder = await handle.pool.connect();
    try {
      await holder.query('begin');
      await holder.query('update social_accounts set handle = handle where id = $1', [body.account.id]);
      let answered = false;
      const scheduling = person.agent
        .post(`/api/drafts/${made.id}/schedule`)
        .send({ revision: made.revision, publishAt: inAnHour(), socialAccountId: body.account.id })
        .then((answer) => {
          answered = true;
          return answer;
        });
      await new Promise((resolve) => setTimeout(resolve, 700));
      // Schedule reads the social account in a way that waits for that change.
      expect(answered).toBe(false);
      await holder.query('commit');
      expect((await scheduling).status).toBe(201);
      // The same for a call that names no social account.
      const second = await draft(person, 'names no social account');
      await holder.query('begin');
      await holder.query('update social_accounts set handle = handle where id = $1', [body.account.id]);
      let answeredToo = false;
      const defaulted = person.agent.post(`/api/drafts/${second.id}/schedule`).send({ revision: second.revision, publishAt: inAnHour() }).then((answer) => ((answeredToo = true), answer));
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(answeredToo).toBe(false);
      await holder.query('commit');
      expect((await defaulted).status).toBe(201);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
  });
});

describe('undo and a new time keep what is true', () => {
  it('Undo of Move to drafts brings a post on hold back on hold, not scheduled', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const waiting = expectStatus(await schedule(person, 'held, moved to drafts, then undone'), 201);
    await person.agent.delete(`/api/social-accounts/${body.account.id}`).expect(200);
    await person.agent.post(`/api/posts/${waiting.body.id}/cancel`).expect(200);
    const back = await person.agent.post(`/api/posts/${waiting.body.id}/restore`).expect(200);
    expect(back.body).toMatchObject({ state: 'on_hold', problem: 'disconnected' });
    expect(await publishPost(deps, waiting.body.id)).toBe('skipped');
    // Reconnecting schedules it, as for any post on hold.
    expect((await connect(person).expect(200)).body.scheduledAgain).toBe(1);
  });

  it('a new time ends a wait the network asked for', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const limited = expectStatus(await schedule(person, 'limited, then moved'), 201);
    stand.next('limited');
    expect(await post(limited.body.id)).toBe('limited');
    expect((await person.agent.get(`/api/posts/${limited.body.id}`)).body.problem).toBe('limited');
    const moved = await person.agent.patch(`/api/posts/${limited.body.id}`).send({ ifSocialAccountId: limited.body.socialAccount.id, publishAt: inAnHour() }).expect(200);
    expect(moved.body).toMatchObject({ state: 'scheduled', problem: null });
    // A new social account ends such a wait too.
    await handle.db.update(posts).set({ problem: 'limited' }).where(eq(posts.id, limited.body.id));
    const account = (await person.agent.get('/api/social-accounts')).body.accounts[0].id;
    const again = await person.agent.patch(`/api/posts/${limited.body.id}`).send({ socialAccountId: account }).expect(200);
    expect(again.body.problem).toBeNull();
  });
});

describe('moving test network posts can be undone', () => {
  it('Undo puts back only the posts the move took, only while they are still scheduled there, and never a post the person put on Bluesky', async () => {
    const person = await api.person();
    const other = await api.person();
    const one = expectStatus(await schedule(person, 'first on the test network'), 201);
    const two = expectStatus(await schedule(person, 'second on the test network'), 201);
    const { body } = await connect(person).expect(200);
    // Scheduled on Bluesky from the start: the move never took it, and Undo must leave it there.
    const own = expectStatus(await schedule(person, 'scheduled on Bluesky from the start'), 201);
    const moved = await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts`).expect(200);
    expect(moved.body.moved).toBe(2);
    expect(typeof moved.body.undo).toBe('string');
    // The sealed value says nothing readable about the posts.
    expect(moved.body.undo).not.toContain(one.body.id);
    // One of them is posted before the Undo.
    expect(await post(one.body.id)).toBe('posted');
    // Another person cannot use it, odd input is refused in plain words, and a changed value does not open.
    await other.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ undo: moved.body.undo }).expect(409);
    await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ postIds: [own.body.id] }).expect(400);
    const changed = `${moved.body.undo.slice(0, -4)}AAAA`;
    expect((await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ undo: changed }).expect(409)).body.message).toBe(
      'This Undo no longer works. Nothing was changed. Open each post to choose where it goes.',
    );
    const undone = await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ undo: moved.body.undo }).expect(200);
    expect(undone.body).toEqual({ moved: 1 });
    expect((await person.agent.get(`/api/posts/${two.body.id}`)).body).toMatchObject({ network: 'test', socialAccount: null, state: 'scheduled' });
    expect((await person.agent.get(`/api/posts/${one.body.id}`)).body).toMatchObject({ network: 'bluesky', state: 'posted' });
    expect((await person.agent.get(`/api/posts/${own.body.id}`)).body).toMatchObject({ network: 'bluesky', socialAccount: { id: body.account.id }, state: 'scheduled' });
    // Pressed again: nothing more moves.
    expect((await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ undo: moved.body.undo }).expect(200)).body).toEqual({ moved: 0 });
  });

  it('an Undo older than 2 minutes no longer works, and a move with nothing to take offers none', async () => {
    const person = await api.person();
    const waiting = expectStatus(await schedule(person, 'on the test network'), 201);
    const { body } = await connect(person).expect(200);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 3 * 60_000);
    let moved;
    try {
      moved = await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts`).expect(200);
    } finally {
      clock.mockRestore();
    }
    await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts/undo`).send({ undo: moved.body.undo }).expect(409);
    expect((await person.agent.get(`/api/posts/${waiting.body.id}`)).body.network).toBe('bluesky');
    expect((await person.agent.post(`/api/social-accounts/${body.account.id}/test-network-posts`).expect(200)).body).toEqual({ moved: 0, undo: null });
  });
});

describe('the picture and the email', () => {
  it('keeps the picture the person shows on Bluesky, and answers it', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    expect(body.account.avatarUrl).toBe('https://cdn.example.test/avatar.png');
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0].avatarUrl).toBe('https://cdn.example.test/avatar.png');
  });

  it('emails the owner once when a social account stops accepting the sign-in, with the count and no handle in the subject', async () => {
    const mailer = memoryMailer();
    const telling: Networks = { ...networks, onNeedsReconnecting: (id) => void told.push(emailNeedsReconnecting(handle.db, mailer, 'https://app.builtiz.test', id, new Date('2026-11-24T22:03:00Z'))) };
    const told: Promise<number>[] = [];
    const worker: PublisherDeps = { ...deps, network: networkRouter(handle.db, telling, new FakeNetwork()) };
    const person = await api.person();
    await person.agent.patch('/api/account').send({ timeZone: 'America/Los_Angeles' }).expect(200);
    const { body } = await connect(person).expect(200);
    const first = expectStatus(await schedule(person, 'finds the sign-in ended'), 201);
    expectStatus(await schedule(person, 'waits with it'), 201);
    stand.endSignIns();
    stand.expirePasses();
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, first.body.id));
    expect(await publishPost(worker, first.body.id)).toBe('on_hold');
    // A second post that finds the same state tells nobody again.
    const later = expectStatus(await schedule(person, 'written afterwards'), 201);
    expect(await publishPost(worker, later.body.id)).toBe('skipped');
    expect(await Promise.all(told)).toEqual([1]);
    expect(mailer.sent).toHaveLength(1);
    const [mail] = mailer.sent;
    expect(mail!.to).toBe(person.email);
    expect(mail!.subject).toBe('Bluesky needs reconnecting');
    // The fixed event is in 2026. The email omits the year only while it is still that year in the person's zone.
    const currentYear = new Date().toLocaleDateString('en-US', { year: 'numeric', timeZone: 'America/Los_Angeles' });
    const when = currentYear === '2026' ? 'Tue, Nov 24, 2:03 PM' : 'Tue, Nov 24, 2026, 2:03 PM';
    expect(mail!.text.split('\n')[0]).toBe(`Bluesky no longer accepts Builtiz's sign-in for @builder.test, so nothing was posted there after ${when} (Los Angeles time).`);
    expect(mail!.text).toContain('2 posts are on hold. Each posts at its time once you reconnect.');
    expect(mail!.text).toContain(`https://app.builtiz.test/social-accounts?reconnect=${body.account.id}`);
    expect(mail!.text).not.toMatch(/stand\.|ExpiredToken|Token/);
  });
});

describe('the reconnect email is sent once', () => {
  it('a second refusal for an account that already needs reconnecting tells nobody', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const told: string[] = [];
    expect(await markNeedsReconnecting(handle.db, body.account.id, 'needs_reconnecting', undefined, (id) => told.push(id))).toBe(true);
    expect(await markNeedsReconnecting(handle.db, body.account.id, 'needs_reconnecting', undefined, (id) => told.push(id))).toBe(true);
    // Two at the same moment, after a reconnect: still one.
    await connect(person).expect(200);
    await Promise.all([
      markNeedsReconnecting(handle.db, body.account.id, 'needs_reconnecting', undefined, (id) => told.push(id)),
      markNeedsReconnecting(handle.db, body.account.id, 'needs_reconnecting', undefined, (id) => told.push(id)),
    ]);
    expect(told).toEqual([body.account.id, body.account.id]);
  });

  it('with no post waiting, the email says so and promises nothing about posts on hold', () => {
    const mail = needsReconnectingEmail({ to: 'a@b.test', network: 'bluesky', handle: 'a.test', cannotPost: false, onHold: 0, at: new Date('2026-11-24T22:03:00Z'), timeZone: null, link: 'https://x.test' });
    expect(mail.text).toContain('No post is waiting.');
    expect(mail.text).not.toContain('Each posts at its time');
    expect(mail.text.split('\n')[0]).toContain('(universal time)');
    expect(mail.subject.length).toBeLessThanOrEqual(50);
  });
});

describe('replacing the key that encrypts stored sign-ins', () => {
  it('stores every sign-in again under the newest key, after which the old key can go', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const newKey = `newer:${Buffer.alloc(32, 3).toString('base64')}`;
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    expect(await storedAgain(both)).toEqual({ stored: 1, unreadable: 0, unreadableNotConnected: 0, serverApps: { stored: 0, unreadable: 0 }, uploads: { stored: 0, unreadable: 0 }, connectStarts: { stored: 0, unreadable: 0 } });
    const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id));
    expect(stored!.secrets.startsWith('newer.')).toBe(true);
    // With only the new key, posting still works; with only the old one the row is counted as unreadable and left alone.
    const onlyNew: Networks = { ...networks, keys: readTokenKeys(newKey)! };
    const scheduled = expectStatus(await schedule(person, 'after the key was replaced'), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    expect(await publishPost({ ...deps, network: networkRouter(handle.db, onlyNew, new FakeNetwork()) }, scheduled.body.id)).toBe('posted');
    expect(await storedAgain(readTokenKeys(TEST_TOKEN_KEYS)!)).toEqual({ stored: 0, unreadable: 1, unreadableNotConnected: 0, serverApps: { stored: 0, unreadable: 0 }, uploads: { stored: 0, unreadable: 0 }, connectStarts: { stored: 0, unreadable: 0 } });
    expect((await handle.db.select().from(socialAccountSecrets))[0]!.secrets.startsWith('newer.')).toBe(true);
  });
});

describe('replacing a key while a video upload is open (posts.upload_session_url)', () => {
  const newKey = `newer:${Buffer.alloc(32, 3).toString('base64')}`;
  const SESSION = 'https://upload.example.test/session/abc';

  async function postWithUpload() {
    const post = await seedPost(handle, { text: 'a video part way up', publishAt: new Date(), status: 'publishing' });
    await handle.db.update(posts).set({ uploadSessionUrl: readTokenKeys(TEST_TOKEN_KEYS)!.encrypt(SESSION, sessionContext(post.id)) }).where(eq(posts.id, post.id));
    return post.id;
  }
  const stored = async (id: string) => (await handle.db.select({ url: posts.uploadSessionUrl }).from(posts).where(eq(posts.id, id)))[0]!.url;

  it('stores the open upload again under the newest key, so the old key can go and the upload is still read', async () => {
    const id = await postWithUpload();
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    expect((await storedAgain(both)).uploads).toEqual({ stored: 1, unreadable: 0 });
    expect((await stored(id))!.startsWith('newer.')).toBe(true);
    expect(readTokenKeys(newKey)!.decrypt((await stored(id))!, sessionContext(id))).toBe(SESSION);
  });

  it('keeps the record of every key: after a rekey run with an old setting, a mistyped newest key is still refused', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    // The services start with the new key first; nothing is stored under it yet.
    await refuseUnreadableKeys(handle.db, both);
    // Rekey from a machine that still holds the old setting alone.
    await runRekey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, undefined, () => undefined);
    const mistyped = readTokenKeys(`newer:${Buffer.alloc(32, 5).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    await expect(refuseUnreadableKeys(handle.db, mistyped)).rejects.toThrow(/another key as "newer"/);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
  });

  it('stores a connect a person is in the middle of again too (connect_starts.code_verifier), so removing the old key does not send them back to start', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, body.account.id));
    const stateHash = 'a'.repeat(64);
    await handle.db.insert(connectStarts).values({ accountId: account!.accountId, network: 'linkedin', stateHash, codeVerifier: readTokenKeys(TEST_TOKEN_KEYS)!.encrypt('the verifier', verifierBinding(stateHash)) });
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    expect((await storedAgain(both)).connectStarts).toEqual({ stored: 1, unreadable: 0 });
    const [start] = await handle.db.select().from(connectStarts).where(eq(connectStarts.stateHash, stateHash));
    expect(readTokenKeys(newKey)!.decrypt(start!.codeVerifier!, verifierBinding(stateHash))).toBe('the verifier');
    expect((await storedAgain(readTokenKeys(TEST_TOKEN_KEYS)!)).connectStarts).toEqual({ stored: 0, unreadable: 1 });
    await handle.db.delete(connectStarts);
  });

  it('counts an upload no key reads, and leaves it as it is', async () => {
    const id = await postWithUpload();
    const before = await stored(id);
    expect((await storedAgain(readTokenKeys(newKey)!)).uploads).toEqual({ stored: 0, unreadable: 1 });
    expect(await stored(id)).toBe(before);
  });

  it('never brings back an upload the post let go of meanwhile', async () => {
    const id = await postWithUpload();
    const both = readTokenKeys(`${newKey},${TEST_TOKEN_KEYS}`)!;
    // The post is posted, and its upload forgotten, between the read and the write.
    const counts = await reencryptUploadSessions(handle.db, both, async () => void (await handle.db.update(posts).set({ uploadSessionUrl: null }).where(eq(posts.id, id))));
    expect(counts).toEqual({ stored: 0, unreadable: 0 });
    expect(await stored(id)).toBeNull();
  });
});

describe('a sign-in nobody used for 30 days', () => {
  it('is renewed quietly, so it never runs out; one the network refuses marks the account', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 0 });
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` });
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 0 });
    // The renewed pass works.
    const scheduled = expectStatus(await schedule(person, 'after a quiet renewal'), 201);
    expect(await post(scheduled.body.id)).toBe('posted');

    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` });
    stand.endSignIns();
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 1, unread: 0 });
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toMatchObject([{ id: body.account.id, state: 'needs_reconnecting' }]);
  });
});

describe('keys that cannot read a stored sign-in (a wrong or missing TOKEN_KEYS)', () => {
  const [testId, testKey] = TEST_TOKEN_KEYS.split(',')[0]!.split(':') as [string, string];
  // Another key under another id, and another key under the very id the sign-in was stored with (a key made twice in a day).
  const WRONG = {
    'a key id that is not in TOKEN_KEYS': `other:${Buffer.alloc(32, 9).toString('base64')}`,
    'the same key id with other bytes': `${testId}:${Buffer.alloc(32, 9).toString('base64')}`,
  };

  it('says which failure it is: an unreadable value is never a plain error', () => {
    const stored = readTokenKeys(TEST_TOKEN_KEYS)!.encrypt('a pass', 'row');
    expect(testKey).not.toBe(Buffer.alloc(32, 9).toString('base64'));
    for (const wrong of Object.values(WRONG)) expect(() => readTokenKeys(wrong)!.decrypt(stored, 'row')).toThrow(KeysCannotRead);
    expect(() => readTokenKeys(TEST_TOKEN_KEYS)!.decrypt(stored, 'another row')).toThrow(KeysCannotRead);
    expect(() => readTokenKeys(TEST_TOKEN_KEYS)!.decrypt('not.a.stored.value', 'row')).toThrow(KeysCannotRead);
    expect(readTokenKeys(TEST_TOKEN_KEYS)!.decrypt(stored, 'row')).toBe('a pass');
  });

  for (const [what, wrong] of Object.entries(WRONG)) {
    it(`a post that comes due is not sent and waits, and its account is not marked: ${what}`, async () => {
      const person = await api.person();
      const { body } = await connect(person).expect(200);
      const scheduled = expectStatus(await schedule(person, 'due while the keys are wrong'), 201);
      await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const lost: PublisherDeps = { ...deps, network: networkRouter(handle.db, { ...networks, keys: readTokenKeys(wrong)! }, new FakeNetwork()) };
        expect(await publishPost(lost, scheduled.body.id)).toBe('not_sent');
        const log = said.mock.calls.flat().join('\n');
        expect(log).toContain('[publish] a bluesky sign-in could not be read; private details omitted');
        expect(log).not.toContain('TOKEN_KEYS');
        expect(log).not.toContain(body.account.id);
      } finally {
        said.mockRestore();
      }
      const [row] = await handle.db.select().from(posts).where(eq(posts.id, scheduled.body.id));
      expect(row).toMatchObject({ status: 'scheduled' });
      const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, body.account.id));
      expect(account).toMatchObject({ status: 'connected', problem: null });
      expect(stand.creates).toBe(0);
      // With the right keys back, the same post goes out: nothing needs the person.
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, scheduled.body.id));
      expect(await publishPost(deps, scheduled.body.id)).toBe('posted');
    });

    it(`the quiet renewal counts them and changes no row: ${what}`, async () => {
      const person = await api.person();
      const { body } = await connect(person).expect(200);
      await connect(person, 'friend.test', 'abcd-efgh-ijkl-mnop').expect(200);
      await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` });
      const before = await handle.db.select().from(socialAccountSecrets).orderBy(socialAccountSecrets.socialAccountId);
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        expect(await renewQuietSignIns(handle.db, { ...networks, keys: readTokenKeys(wrong)! })).toEqual({ renewed: 0, ended: 0, unread: 2 });
      } finally {
        said.mockRestore();
      }
      expect(await handle.db.select().from(socialAccountSecrets).orderBy(socialAccountSecrets.socialAccountId)).toEqual(before);
      expect(stand.refreshes).toBe(0);
      const accounts = await handle.db.select().from(socialAccounts);
      expect(accounts.map((one) => one.status)).toEqual(['connected', 'connected']);
      expect(accounts.some((one) => one.id === body.account.id)).toBe(true);
    });

    it(`the API and the worker refuse to start: ${what}`, async () => {
      const person = await api.person();
      await connect(person).expect(200);
      await expect(refuseUnreadableKeys(handle.db, readTokenKeys(wrong))).rejects.toThrow(/TOKEN_KEYS/);
    });
  }

  it('a start with the right keys, or with nothing stored, goes on', async () => {
    await expect(refuseUnreadableKeys(handle.db, undefined)).resolves.toBeUndefined();
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(WRONG['a key id that is not in TOKEN_KEYS']))).resolves.toBeUndefined();
    const person = await api.person();
    await connect(person).expect(200);
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
  });

  it('a start with no TOKEN_KEYS while sign-ins are stored is refused', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    await expect(refuseUnreadableKeys(handle.db, undefined)).rejects.toThrow(/TOKEN_KEYS is not set/);
  });

  /** Two connected accounts; the first one's stored sign-in is then changed, and is the newest. */
  async function oneDamaged() {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const other = await connect(person, 'friend.test', 'abcd-efgh-ijkl-mnop').expect(200);
    await handle.db.update(socialAccountSecrets).set({ secrets: sql`${socialAccountSecrets.secrets} || 'x'`, renewedAt: sql`now() + interval '1 minute'` }).where(eq(socialAccountSecrets.socialAccountId, body.account.id));
    return { person, damaged: body.account.id as string, sound: other.body.account.id as string };
  }
  const statusOf = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.status;

  it('one stored sign-in that was changed does not stop a start: an older one that reads is enough', async () => {
    await oneDamaged();
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
  });

  it('a start goes by connected accounts, and by any sign-in that reads: the rule posting goes by', async () => {
    const { damaged, sound } = await oneDamaged();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, sound));
    // Only the damaged one is connected, and another account's sign-in reads: the keys are right, the start goes on,
    // and the damaged one's account is asked to reconnect when its post comes due.
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
    // Nothing reads at all, though the key is the one on record: every row at once is no row's own damage (a
    // changed format, a bad restore), so the start stops and nobody is asked to reconnect.
    await handle.db.update(socialAccountSecrets).set({ secrets: sql`${socialAccountSecrets.secrets} || 'x'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).rejects.toThrow(/TOKEN_KEYS/);
    // No account is connected: nothing to go by.
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting' }).where(eq(socialAccounts.id, damaged));
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
  });

  it('one connected account with one damaged sign-in: the key is known to be the one that stored it, so the account is asked to reconnect', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    await handle.db.update(socialAccountSecrets).set({ secrets: sql`${socialAccountSecrets.secrets} || 'x'` });
    // A start goes on: the key is right and the one row is damaged.
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
    const scheduled = expectStatus(await schedule(person, 'due on the only account'), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    expect(await publishPost(deps, scheduled.body.id)).toBe('on_hold');
    expect(await statusOf(body.account.id)).toBe('needs_reconnecting');
  });

  it('a key id whose bytes changed marks nobody, even after a reconnect stored a sign-in under the new bytes', async () => {
    const { person, damaged: reconnected, sound } = await oneDamaged();
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    const changed = readTokenKeys(WRONG['the same key id with other bytes'])!;
    // One account reconnected through a service that holds the changed key: its sign-in reads with it, the other's does not.
    await handle.db.update(socialAccountSecrets).set({ secrets: changed.encrypt('{}', `social_account_secrets:${reconnected}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, reconnected));
    const scheduled = expectStatus(await schedule(person, 'due under the changed key', { socialAccountIds: [sound] }), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const lost: PublisherDeps = { ...deps, network: networkRouter(handle.db, { ...networks, keys: changed }, new FakeNetwork()) };
      expect(await publishPost(lost, scheduled.body.id)).toBe('not_sent');
    } finally {
      said.mockRestore();
    }
    expect(await statusOf(sound)).toBe('connected');
    // And a start with the changed key is refused, though one sign-in reads with it.
    await expect(refuseUnreadableKeys(handle.db, changed)).rejects.toThrow(/TOKEN_KEYS/);
  });

  it('a damaged sign-in met on the try after a network refused the old one is its account\'s to mend, not tried for ever', async () => {
    const { damaged } = await oneDamaged();
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, damaged));
    await expect(freshSecrets(handle.db, networks, row!, { accessJwt: 'the one the network refused' } as never)).rejects.toBeInstanceOf(SignInEnded);
  });

  it('sign-ins whose key was removed before rekey ran: the renewal counts them, and one command asks their accounts to reconnect', async () => {
    const { damaged: lost, sound } = await oneDamaged();
    const gone = readTokenKeys(`gone:${Buffer.alloc(32, 3).toString('base64')}`)!;
    await handle.db.update(socialAccountSecrets).set({ secrets: gone.encrypt('{}', `social_account_secrets:${lost}:secrets`), renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, lost));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 1 });
    expect(await statusOf(lost)).toBe('connected');
    expect(await countUnreadableByKey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!)).toBe(1);
    // The sweep's own step: it counts them whatever is due, and leaves the record the status check reads.
    const unreadRecord = async () => (await handle.db.execute(sql`select 1 from job_runs where name = 'sign-ins-unread'`)).rows.length;
    await handle.db.execute(sql`delete from job_runs where name = 'sign-ins-unread'`);
    expect(await recordUnreadableByKey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!)).toBe(1);
    expect(await unreadRecord()).toBe(1);
    // The person names the lost key. One that is still in TOKEN_KEYS is refused: its sign-ins are not lost.
    await expect(askUnreadableToReconnect(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, 'test')).rejects.toThrow(/is in TOKEN_KEYS.*take it out of TOKEN_KEYS first/s);
    expect(await askUnreadableToReconnect(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, 'another')).toBe(0);
    expect(await askUnreadableToReconnect(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, 'gone')).toBe(1);
    expect(await statusOf(lost)).toBe('needs_reconnecting');
    expect(await statusOf(sound)).toBe('connected');
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 0 });
    expect(await countUnreadableByKey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!)).toBe(0);
    // With none left the step writes nothing, so the status check stops saying so by itself.
    await handle.db.execute(sql`delete from job_runs where name = 'sign-ins-unread'`);
    expect(await recordUnreadableByKey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!)).toBe(0);
    expect(await unreadRecord()).toBe(0);
  });

  it('rekey never brings in a key name of its own: a newest key no service has started with is refused, and nothing is stored again', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    const before = (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id)))[0]!.secrets;
    // A machine with a new key first that the API and the worker do not hold yet.
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:ahead:%'`);
    const ahead = readTokenKeys(`ahead:${Buffer.alloc(32, 4).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    await expect(runRekey(handle.db, ahead, undefined, () => undefined)).rejects.toThrow(/Start the API and the worker with this TOKEN_KEYS first/);
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id)))[0]!.secrets).toBe(before);
    expect((await handle.db.execute(sql`select 1 from job_runs where name like 'token-key:ahead:%'`)).rows).toHaveLength(0);
    // Nor by way of the lost-key command, whatever name it is given: it asks, and stores nothing again.
    const said: string[] = [];
    // It answers that the keys are all still needed.
    expect(await runRekey(handle.db, ahead, 'no-such-key', (line) => said.push(line))).toBe(true);
    expect(said.join('\n')).toMatch(/No service has started with the key "ahead" yet/);
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id)))[0]!.secrets).toBe(before);
    expect((await handle.db.execute(sql`select 1 from job_runs where name like 'token-key:ahead:%'`)).rows).toHaveLength(0);
  });

  it('rekey says so, and answers that a key is still needed, while a connected account has a sign-in it cannot read', async () => {
    const { damaged } = await oneDamaged();
    const said: string[] = [];
    expect(await runRekey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, undefined, (line) => said.push(line))).toBe(true);
    expect(said.at(-1)).toMatch(/Keep every key in TOKEN_KEYS: 1 sign-in of a connected account could not be read/);
    expect(await statusOf(damaged)).toBe('connected');
    await handle.db.delete(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, damaged));
    said.length = 0;
    expect(await runRekey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, undefined, (line) => said.push(line))).toBe(false);
    expect(said.at(-1)).toMatch(/Every sign-in of a connected account is stored under "test". A key listed after it in TOKEN_KEYS can go, once/);
  });

  it('storing everything again is refused by itself for a newest key that is not the one the services store with', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
    await expect(reencryptAll(handle.db, readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')},${TEST_TOKEN_KEYS}`)!)).rejects.toThrow(/TOKEN_KEYS/);
  });

  it('a connect is refused in plain words before the network is asked, and nothing is stored, when this API has not started with its newest key', async () => {
    const person = await api.person();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:test:%'`);
    await handle.db.execute(sql`delete from job_runs where name = 'newest-key-not-in-use'`);
    const asked = vi.spyOn(networks.connectors.bluesky, 'connect');
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const answer = await connect(person);
      // 500, for which the web app shows "could not connect right now"; a 503 it shows as "not turned on".
      expect(answer.status).toBe(500);
      expect(answer.body).toEqual({ message: "Builtiz can't connect accounts right now. Nothing was connected. Try again later." });
    } finally {
      said.mockRestore();
    }
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
    expect(await handle.db.select().from(socialAccountSecrets)).toHaveLength(0);
    // The status check is told, in its own sentence, and not as a sign-in that cannot be read.
    expect((await handle.db.execute(sql`select 1 from job_runs where name = 'newest-key-not-in-use'`)).rows).toHaveLength(1);
    await handle.db.execute(sql`delete from job_runs where name = 'newest-key-not-in-use'`);
  });

  it('an API whose start passed keeps connecting accounts whatever the rows say a newer copy started with', async () => {
    const mine = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
    const started = await testApp(handle, queue, { networks: mine });
    try {
      // As main.ts does, with the very keys the app was built with.
      await checkKeysAtStart(handle.db, 'api', mine.keys);
      await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
      await startedWith(handle.db, readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')},${TEST_TOKEN_KEYS}`));
      const person = await started.person();
      await person.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: APP_PASSWORD }).expect(200);
    } finally {
      await started.close();
      await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
      await startedWith(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    }
  });

  it('a start says its keys, makes its check, and only then says what it started with', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    const wrong = readTokenKeys(`fresh:${Buffer.alloc(32, 4).toString('base64')}`)!;
    // Refused: the worker has said what it was given, and what it last started with is unchanged.
    await expect(checkKeysAtStart(handle.db, 'worker', wrong)).rejects.toThrow(/TOKEN_KEYS/);
    expect((await keysSaid(handle.db)).worker).toEqual(['fresh']);
    expect((await keysStarted(handle.db)).worker).toEqual(['test']);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:later:%'`);
    const right = readTokenKeys(`later:${Buffer.alloc(32, 4).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    await checkKeysAtStart(handle.db, 'worker', right);
    expect(await keysSaid(handle.db)).toMatchObject({ api: ['test'], worker: ['later', 'test'] });
    expect(await keysStarted(handle.db)).toMatchObject({ api: ['test'], worker: ['later', 'test'] });
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:later:%'`);
  });

  it('a running service keeps storing after newer copies of both services passed their start with another newest key and died', async () => {
    const { sound } = await oneDamaged();
    // The worker that is running: it passed its start here with the key it holds.
    const running = readTokenKeys(TEST_TOKEN_KEYS)!;
    await checkKeysAtStart(handle.db, 'api', running);
    await checkKeysAtStart(handle.db, 'worker', running);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
    const next = readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    const renewOnce = async () => {
      await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
      return renewQuietSignIns(handle.db, { ...networks, keys: running });
    };
    // New copies of both services were given another value and their starts did not pass: the host keeps this one.
    await sayKeys(handle.db, 'api', next);
    await sayKeys(handle.db, 'worker', next);
    expect(await renewOnce()).toMatchObject({ renewed: 1, unread: 0 });
    // New copies passed their start and then died (a failed health check): the host still keeps this one.
    await startedWith(handle.db, next);
    expect(await renewOnce()).toMatchObject({ renewed: 1, unread: 0 });
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets.startsWith('test.')).toBe(true);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
  });

  it('a start that meets a record another service wrote a moment before compares its key, and is refused with another', async () => {
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:racer:%'`);
    const mine = readTokenKeys(`racer:${Buffer.alloc(32, 5).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    const other = readTokenKeys(`racer:${Buffer.alloc(32, 6).toString('base64')}`)!;
    // The other service's record lands after this start's first look: the look is a read of job_runs by name.
    const execute = handle.db.execute.bind(handle.db);
    let looks = 0;
    const racing = Object.assign(Object.create(handle.db) as typeof handle.db, {
      execute: async (query: Parameters<typeof execute>[0]) => {
        const answer = await execute(query);
        looks += 1;
        if (looks === 2) await startedWith(handle.db, other, []);
        return answer;
      },
    });
    await expect(refuseUnreadableKeys(racing, mine)).rejects.toThrow(/another key as "racer"/);
    // Refused by the comparison, not by writing over: the one record under the name is still the other service's.
    expect((await handle.db.execute(sql`select name from job_runs where name like 'token-key:racer:%'`)).rows).toEqual([{ name: `token-key:racer:${other.checks()[0]!.mark}` }]);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:racer:%'`);
  });

  it('rekey puts no key on record: a new key listed last, then moved first, is still one no service has started with', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    const stored = async () => (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id)))[0]!.secrets;
    const before = await stored();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:later:%'`);
    const later = `later:${Buffer.alloc(32, 4).toString('base64')}`;
    // By mistake the new key goes last: rekey runs, under the key the services hold, and records nothing.
    await runRekey(handle.db, readTokenKeys(`${TEST_TOKEN_KEYS},${later}`)!, undefined, () => undefined);
    expect((await handle.db.execute(sql`select 1 from job_runs where name like 'token-key:later:%'`)).rows).toHaveLength(0);
    // The order put right, on that machine only: no service holds "later", so nothing moves under it.
    await expect(runRekey(handle.db, readTokenKeys(`${later},${TEST_TOKEN_KEYS}`)!, undefined, () => undefined)).rejects.toThrow(/No service has started with the key "later" yet/);
    expect((await stored()).startsWith('test.')).toBe(true);
    expect(before.startsWith('test.')).toBe(true);
  });

  it('a start that is refused puts no key on record', async () => {
    const person = await api.person();
    await connect(person).expect(200);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:%'`);
    // A new name with nothing under it, and a setting that reads nothing: refused, and the new name stays free.
    const wrong = readTokenKeys(`fresh:${Buffer.alloc(32, 4).toString('base64')}`)!;
    await expect(refuseUnreadableKeys(handle.db, wrong)).rejects.toThrow(/TOKEN_KEYS/);
    expect((await handle.db.execute(sql`select 1 from job_runs where name like 'token-key:%'`)).rows).toHaveLength(0);
  });

  it('every account under a lost key: the start is refused and names the key and the command; the command asks them, and the start goes on', async () => {
    const { damaged, sound } = await oneDamaged();
    const lostKey = readTokenKeys(`lost:${Buffer.alloc(32, 3).toString('base64')}`)!;
    for (const id of [damaged, sound]) await handle.db.update(socialAccountSecrets).set({ secrets: lostKey.encrypt('{}', `social_account_secrets:${id}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, id));
    const now = readTokenKeys(TEST_TOKEN_KEYS)!;
    await expect(refuseUnreadableKeys(handle.db, now)).rejects.toThrow(/"lost".*--ask-to-reconnect lost/s);
    const said: string[] = [];
    // Their rows stay unreadable until each person reconnects: that is no reason to keep an old key, so it ends well.
    expect(await runRekey(handle.db, now, 'lost', (line) => said.push(line))).toBe(false);
    expect(said.join('\n')).toContain('stored under the lost key "lost": 2');
    expect(said.join('\n')).toContain('of which 2 belong to accounts that already wait for a reconnect');
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['needs_reconnecting', 'needs_reconnecting']);
    await expect(refuseUnreadableKeys(handle.db, now)).resolves.toBeUndefined();
  });

  it('rekey waits for both services: with a new key the API started with and the worker did not, nothing is stored again', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const stored = async () => (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, body.account.id)))[0]!.secrets;
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
    const both = readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    // The API restarted with the new key first; the worker still runs with the old value.
    await startedWith(handle.db, both, ['api']);
    await expect(runRekey(handle.db, both, undefined, () => undefined)).rejects.toThrow(/The worker last started with "test" as its newest key.*Nothing was changed/s);
    expect((await stored()).startsWith('test.')).toBe(true);
    // A service that never said its keys (it has not started with this code) is not taken on trust either.
    await handle.db.execute(sql`delete from job_runs where name like 'token-keys-started:worker:%'`);
    await expect(runRekey(handle.db, both, undefined, () => undefined)).rejects.toThrow(/The worker has not started with this TOKEN_KEYS yet.*Nothing was changed/s);
    // Nor one that was given the new key and whose start did not pass: an older copy of it may still be running.
    await startedWith(handle.db, both, ['worker']);
    await startedWith(handle.db, readTokenKeys(TEST_TOKEN_KEYS), ['api']);
    await sayKeys(handle.db, 'api', both);
    await expect(runRekey(handle.db, both, undefined, () => undefined)).rejects.toThrow(/The API last started with "test" as its newest key.*Nothing was changed/s);
    // Once the worker has started with it too, everything moves.
    await startedWith(handle.db, both);
    expect(await runRekey(handle.db, both, undefined, () => undefined)).toBe(false);
    expect((await stored()).startsWith('newer.')).toBe(true);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
  });

  it('a script whose first key the services have retired stores nothing under it', async () => {
    const { sound } = await oneDamaged();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
    const newer = `newer:${Buffer.alloc(32, 3).toString('base64')}`;
    // The services moved on to a newer key; the old one is still on record, as every key is.
    await startedWith(handle.db, readTokenKeys(`${newer},${TEST_TOKEN_KEYS}`));
    const script = readTokenKeys(`${TEST_TOKEN_KEYS},${newer}`)!;
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const before = (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets;
    await handle.db.execute(sql`delete from job_runs where name = 'sign-ins-unread'`);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await renewQuietSignIns(handle.db, { ...networks, keys: script })).toMatchObject({ renewed: 0, unread: 1 });
    } finally {
      said.mockRestore();
    }
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets).toBe(before);
    // Not a sign-in the keys cannot read: the status check is not told so.
    expect((await handle.db.execute(sql`select 1 from job_runs where name = 'sign-ins-unread'`)).rows).toHaveLength(0);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:newer:%'`);
  });

  it('the lost-key command refuses a key a service still holds, and asks nobody', async () => {
    const { damaged, sound } = await oneDamaged();
    const lostKey = readTokenKeys(`lost:${Buffer.alloc(32, 3).toString('base64')}`)!;
    for (const id of [damaged, sound]) await handle.db.update(socialAccountSecrets).set({ secrets: lostKey.encrypt('{}', `social_account_secrets:${id}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, id));
    // Run from a machine that lacks the key, while the worker's latest start still listed it.
    await sayKeys(handle.db, 'worker', readTokenKeys(`${TEST_TOKEN_KEYS},lost:${Buffer.alloc(32, 3).toString('base64')}`));
    await expect(runRekey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, 'lost', () => undefined)).rejects.toThrow(/The worker was last started with the key "lost".*Nothing was changed/s);
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['connected', 'connected']);
    // Nor while a service has not said its keys at all.
    await handle.db.execute(sql`delete from job_runs where name like 'token-keys-said:api:%'`);
    await sayKeys(handle.db, 'worker', readTokenKeys(TEST_TOKEN_KEYS));
    await expect(runRekey(handle.db, readTokenKeys(TEST_TOKEN_KEYS)!, 'lost', () => undefined)).rejects.toThrow(/The API has not said which keys it was given.*Nothing was changed/s);
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['connected', 'connected']);
  });

  it('the lost-key command refuses a key that is at hand under another name, and asks nobody', async () => {
    const { damaged, sound } = await oneDamaged();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:lost:%'`);
    const bytes = Buffer.alloc(32, 3).toString('base64');
    const lostKey = readTokenKeys(`lost:${bytes}`)!;
    // On record from an earlier start; neither service lists it now.
    await startedWith(handle.db, lostKey, []);
    for (const id of [damaged, sound]) await handle.db.update(socialAccountSecrets).set({ secrets: lostKey.encrypt('{}', `social_account_secrets:${id}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, id));
    // The same key, set under a mistyped name: the start's sentence names "lost", and the person pastes its command.
    const mistyped = readTokenKeys(`lots:${bytes}`)!;
    await expect(runRekey(handle.db, mistyped, 'lost', () => undefined)).rejects.toThrow(/is not lost: it is in TOKEN_KEYS under the name "lots".*Nothing was changed/s);
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['connected', 'connected']);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:lost:%'`);
  });

  it('the lost-key command leaves alone an account that reconnected while it ran', async () => {
    const { sound } = await oneDamaged();
    const lostKey = readTokenKeys(`lost:${Buffer.alloc(32, 3).toString('base64')}`)!;
    const now = readTokenKeys(TEST_TOKEN_KEYS)!;
    await handle.db.update(socialAccountSecrets).set({ secrets: lostKey.encrypt('{}', `social_account_secrets:${sound}:secrets`) }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const holder = await handle.pool.connect();
    try {
      // A reconnect in progress holds the account's row; the command has picked the account and waits for it.
      await holder.query('begin');
      await holder.query('update social_accounts set handle = handle where id = $1', [sound]);
      const asking = askUnreadableToReconnect(handle.db, now, 'lost');
      for (let tries = 0; tries < 80; tries += 1) {
        const { rows } = await handle.pool.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%social_accounts%'");
        if (rows.length > 0) break;
        await new Promise((done) => setTimeout(done, 25));
      }
      // The command is waiting on the row: without that, this test would prove nothing.
      expect((await handle.pool.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%social_accounts%'")).rows.length).toBeGreaterThan(0);
      await holder.query('update social_account_secrets set secrets = $1 where social_account_id = $2', [now.encrypt('{}', `social_account_secrets:${sound}:secrets`), sound]);
      await holder.query('commit');
      expect(await asking).toBe(0);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release(true);
    }
    expect(await statusOf(sound)).toBe('connected');
  });

  it('a first start whose newest key has only damaged sign-ins under its name is refused with a way out that works', async () => {
    const { damaged, sound } = await oneDamaged();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:%'`);
    const newer = `newer:${Buffer.alloc(32, 3).toString('base64')}`;
    const stored = readTokenKeys(newer)!.encrypt('{}', `social_account_secrets:${damaged}:secrets`);
    await handle.db.update(socialAccountSecrets).set({ secrets: `${stored}x` }).where(eq(socialAccountSecrets.socialAccountId, damaged));
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(`${newer},${TEST_TOKEN_KEYS}`))).rejects.toThrow(/put a new key in front of it \(keygen\) and start again/);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(refuseUnreadableKeys(handle.db, readTokenKeys(`front:${Buffer.alloc(32, 2).toString('base64')},${newer},${TEST_TOKEN_KEYS}`))).resolves.toBeUndefined();
    } finally {
      said.mockRestore();
    }
    const names = (await handle.db.execute<{ name: string }>(sql`select split_part(name, ':', 2) as name from job_runs where name like 'token-key:%' order by 1`)).rows.map((row) => row.name);
    expect(names).toEqual(['front', 'test']);
    expect(await statusOf(sound)).toBe('connected');
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:front:%'`);
  });

  it('never stores a sign-in under a name whose key on record is another: a renewal with such a key writes nothing', async () => {
    const { sound } = await oneDamaged();
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    // A script or service that never made the start check, holding its own key under a new first name that
    // another key is on record for.
    await refuseUnreadableKeys(handle.db, readTokenKeys(`first:${Buffer.alloc(32, 8).toString('base64')},${TEST_TOKEN_KEYS}`));
    const mine = readTokenKeys(`first:${Buffer.alloc(32, 9).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const before = (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets;
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // The network is never asked either: a renewal it gave and Builtiz then could not store would be lost, and
      // on a network whose renewal works once, the account with it.
      let asked = 0;
      const counting = Object.fromEntries(Object.entries(networks.connectors).map(([name, one]) => [name, Object.assign(Object.create(one as object), { refresh: (...args: unknown[]) => ((asked += 1), (one as { refresh: (...a: unknown[]) => unknown }).refresh(...args)) })]));
      expect(await renewQuietSignIns(handle.db, { ...networks, keys: mine, connectors: counting as typeof networks.connectors })).toMatchObject({ renewed: 0, unread: 1 });
      expect(asked).toBe(0);
    } finally {
      said.mockRestore();
    }
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets).toBe(before);
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:first:%'`);
  });

  it('only a start puts a key on record: a script with a new first name stores nothing under it and records nothing', async () => {
    const { sound } = await oneDamaged();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:solo:%'`);
    // A script that never made the start check, with a new first name no service has started with.
    const script = readTokenKeys(`solo:${Buffer.alloc(32, 6).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const before = (await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets;
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await renewQuietSignIns(handle.db, { ...networks, keys: script })).toMatchObject({ renewed: 0, unread: 1 });
    } finally {
      said.mockRestore();
    }
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, sound)))[0]!.secrets).toBe(before);
    expect((await handle.db.execute(sql`select 1 from job_runs where name like 'token-key:solo:%'`)).rows).toHaveLength(0);
    expect(await statusOf(sound)).toBe('connected');
  });

  it('a renewal that cannot read a sign-in leaves the record the status check reads, under a key that is loaded too', async () => {
    const { damaged, sound } = await oneDamaged();
    await handle.db.update(socialAccountSecrets).set({ secrets: sql`${socialAccountSecrets.secrets} || 'x'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` });
    await handle.db.execute(sql`delete from job_runs where name = 'sign-ins-unread'`);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect((await renewQuietSignIns(handle.db, networks)).unread).toBeGreaterThan(0);
    } finally {
      said.mockRestore();
    }
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['connected', 'connected']);
    expect((await handle.db.execute(sql`select 1 from job_runs where name = 'sign-ins-unread' and last_run_at > now() - interval '1 minute'`)).rows).toHaveLength(1);
  });

  it('a name stands for one key: a service that holds other bytes under a name on record does not start, with nothing stored under it too', async () => {
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    const changed = readTokenKeys(WRONG['the same key id with other bytes'])!;
    await expect(refuseUnreadableKeys(handle.db, changed)).rejects.toThrow(/another key as "test"/);
    // So it never stores a sign-in under that name, and the right service never meets one it would call damaged.
    await expect(refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS))).resolves.toBeUndefined();
  });

  it('two services that start at once with different keys under one new name: one is on record, the other does not start', async () => {
    const id = `raced${Date.now()}`;
    const one = readTokenKeys(`${id}:${Buffer.alloc(32, 1).toString('base64')}`)!;
    const other = readTokenKeys(`${id}:${Buffer.alloc(32, 2).toString('base64')}`)!;
    // Another connection holds the name's lock, so both starts have looked (no record, nothing stored) and both
    // wait at the same point: without the lock neither would wait, and both would go on to record.
    const holder = await handle.pool.connect();
    const waiting = `select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database()) and objid = (hashtext($1)::bigint & 4294967295)::oid`;
    try {
      await holder.query('select pg_advisory_lock(hashtext($1))', [`token-key:${id}:`]);
      const starts = Promise.allSettled([refuseUnreadableKeys(handle.db, one), refuseUnreadableKeys(handle.db, other)]);
      for (let tries = 0; tries < 200; tries += 1) {
        if ((await handle.pool.query(waiting, [`token-key:${id}:`])).rowCount === 2) break;
        await new Promise((done) => setTimeout(done, 10));
      }
      expect((await handle.pool.query(waiting, [`token-key:${id}:`])).rowCount).toBe(2);
      await holder.query('select pg_advisory_unlock(hashtext($1))', [`token-key:${id}:`]);
      const outcomes = await starts;
      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(String((outcomes.find((outcome) => outcome.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(new RegExp(`another key as "${id}"`));
    } finally {
      // Destroyed, not returned to the pool: a failed assertion above must not leave the lock held.
      holder.release(true);
    }
    expect((await handle.db.execute(sql`select 1 from job_runs where name like ${`token-key:${id}:%`}`)).rows).toHaveLength(1);
    await handle.db.execute(sql`delete from job_runs where name like ${`token-key:${id}:%`}`);
  });

  it('a sign-in stored under the newest name, unreadably, between the start check\'s two looks: the start is refused and nothing goes on record', async () => {
    const person = await api.person();
    const { body } = await connect(person).expect(200);
    const id = `late${Date.now()}`;
    const keys = readTokenKeys(`${id}:${Buffer.alloc(32, 1).toString('base64')},${TEST_TOKEN_KEYS}`)!;
    // Another connection holds the lock a start records under, so the start has looked once and now waits.
    const holder = await handle.pool.connect();
    // A start of this database waiting for this very lock, and no other waiter.
    const waiting = `select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database()) and objid = (hashtext($1)::bigint & 4294967295)::oid`;
    try {
      await holder.query('select pg_advisory_lock(hashtext($1))', [`token-key:${id}:`]);
      const start = refuseUnreadableKeys(handle.db, keys).then(() => 'started', (error: Error) => error.message);
      for (let tries = 0; tries < 200; tries += 1) {
        if ((await handle.pool.query(waiting, [`token-key:${id}:`])).rowCount) break;
        await new Promise((done) => setTimeout(done, 10));
      }
      expect((await handle.pool.query(waiting, [`token-key:${id}:`])).rowCount).toBe(1);
      // Meanwhile something stores under that name with another key (a script with a setting of its own).
      await handle.db.update(socialAccountSecrets).set({ secrets: `${id}.aaaa.bbbb.cccc` }).where(eq(socialAccountSecrets.socialAccountId, body.account.id));
      await holder.query('select pg_advisory_unlock(hashtext($1))', [`token-key:${id}:`]);
      expect(await start).toMatch(new RegExp(`the key "${id}" reads none of those stored under its name`));
    } finally {
      // Destroyed, not returned to the pool: a failed assertion above must not leave the lock held.
      holder.release(true);
    }
    expect((await handle.db.execute(sql`select 1 from job_runs where name like ${`token-key:${id}:%`}`)).rows).toHaveLength(0);
  });

  it('every sign-in unreadable at once under the key on record is not damage: posts wait and nobody is asked to reconnect', async () => {
    const { person, damaged, sound } = await oneDamaged();
    await refuseUnreadableKeys(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    await handle.db.update(socialAccountSecrets).set({ secrets: sql`${socialAccountSecrets.secrets} || 'x'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const scheduled = expectStatus(await schedule(person, 'due while every row is unreadable', { socialAccountIds: [sound] }), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps, scheduled.body.id)).toBe('not_sent');
    } finally {
      said.mockRestore();
    }
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['connected', 'connected']);
  });

  it('with no record of the key yet (sign-ins stored before records were kept), another sign-in that reads still shows one row is damaged', async () => {
    const { person, damaged, sound } = await oneDamaged();
    await handle.db.execute(sql`delete from job_runs where name like 'token-key:%'`);
    const scheduled = expectStatus(await schedule(person, 'due on the damaged one, no record', { socialAccountIds: [damaged] }), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    expect(await publishPost(deps, scheduled.body.id)).toBe('on_hold');
    expect([await statusOf(damaged), await statusOf(sound)]).toEqual(['needs_reconnecting', 'connected']);
  });

  it('sign-ins under a key that is not loaded are tried last, so they never fill the run in front of the others', async () => {
    const { damaged, sound } = await oneDamaged();
    const newer = readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')}`)!;
    await handle.db.update(socialAccountSecrets).set({ secrets: newer.encrypt('{}', `social_account_secrets:${damaged}:secrets`), renewedAt: sql`now() - interval '40 days'` }).where(eq(socialAccountSecrets.socialAccountId, damaged));
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    // One a run: the older row is the one no loaded key reads, and the other is still the one renewed.
    expect(await renewQuietSignIns(handle.db, networks, 1)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    expect(stand.refreshes).toBe(1);
  });

  it('one damaged sign-in, while another under the same key reads, is its own account\'s to mend: that account is asked to reconnect', async () => {
    const { person, damaged, sound } = await oneDamaged();
    const scheduled = expectStatus(await schedule(person, 'due on the damaged one', { socialAccountIds: [damaged] }), 201);
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, scheduled.body.id));
    expect(await publishPost(deps, scheduled.body.id)).toBe('on_hold');
    expect(await statusOf(damaged)).toBe('needs_reconnecting');
    expect(await statusOf(sound)).toBe('connected');
  });

  it('the quiet renewal marks the one damaged sign-in and still renews the others behind it', async () => {
    const { damaged, sound } = await oneDamaged();
    // The damaged one is the oldest, so it is tried first.
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, damaged));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 1, unread: 0 });
    expect(await statusOf(damaged)).toBe('needs_reconnecting');
    expect(await statusOf(sound)).toBe('connected');
  });

  it('a sign-in whose key is not in TOKEN_KEYS never marks its account, even while others read; the others are still renewed', async () => {
    const { damaged, sound } = await oneDamaged();
    // Stored by a service that holds a newer key this one was not given.
    const newer = readTokenKeys(`newer:${Buffer.alloc(32, 3).toString('base64')}`)!;
    await handle.db.update(socialAccountSecrets).set({ secrets: newer.encrypt('{}', `social_account_secrets:${damaged}:secrets`), renewedAt: sql`now() - interval '32 days'` }).where(eq(socialAccountSecrets.socialAccountId, damaged));
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, sound));
    const [before] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, damaged));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 1 });
    expect(await statusOf(damaged)).toBe('connected');
    expect((await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, damaged)))[0]).toEqual(before);
    expect(stand.refreshes).toBe(1);
  });
});

describe('a real address is never reached through a handle', () => {
  it('the guarded client used in production refuses the stand-in on this machine', async () => {
    const real = connectors({ bluesky: { handleLookupUrl: stand.url, plcUrl: `${stand.url}/plc` } }).bluesky;
    await expect(real.connect!({ handle: 'builder.test', password: APP_PASSWORD }, { http: guardedHttp(), resolveTxt: async () => [], now: () => new Date() })).rejects.toMatchObject({ problem: 'network_unreachable' });
  });
});
