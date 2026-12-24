import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { connectors as realConnectors, type Connector, type Content, type ContentMedia, type Outcome } from '@builtiz/connectors';
import { startDiscordStandIn, type DiscordChannel, type DiscordStandIn } from '@builtiz/connectors/testing';
import { connectStarts, media, postMedia, posts, publishAttempts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { animatedGif } from './animated-gif.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startStorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage } from '../src/media/storage.js';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import { renewQuietSignIns, type Networks } from '../src/networks/social-accounts.js';
import { placeNameForEmail } from '../src/networks/email-name.js';
import { needsReconnectingEmail } from '../src/networks/reconnect-email.js';
import { deleteAccount } from '../src/delete-account.js';
import { EDGE_TRIES } from '../src/networks/network-router.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { describeConnector, type Harness } from './connector-suite.js';
import { forgetEveryone, freshDb, queuedJobs, testApp, testDatabaseUrl, TEST_PASSWORD, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * Discord, against a stand-in Discord (`packages/connectors/src/testing/discord-stand-in.ts`): the shared suite, then
 * the whole connect through the API (Discord's page, the webhook, the name the person gives), and posting once.
 */

const returnTo = 'https://app.builtiz.test/api/social-accounts/discord/return';

/** Discord for the shared suite: the person picks a channel on Discord's page; a lost reply is the person's to settle. */
async function discordHarness(): Promise<Harness> {
  const stand = await startDiscordStandIn();
  const channel = stand.addChannel('releases');
  const real = realConnectors({ discord: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url } }).discord;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  let refreshes = 0;
  const connector: Connector = { ...real, refresh: async (...args) => ((refreshes += 1), real.refresh(...args)) };
  return {
    network: 'discord',
    connector,
    async signIn() {
      // A real S256 pair: the stand-in checks the verifier against the challenge, as Discord does.
      const verifier = 'suite-verifier-0123456789-0123456789-0123456789';
      const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
      const page = await fetch(real.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return real.finishConnect!({ code, returnTo, codeVerifier: verifier }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'forbidden' : step))),
    // A webhook does not end with time; this is Discord refusing its token once while the webhook still answers.
    expirePass: () => stand.next('expired'),
    endSignIn: () => stand.deleteWebhooks(),
    creates: () => stand.sends,
    refreshes: () => refreshes,
    records: ({ text }) => stand.messagesIn(channel.channelId, text),
    images: {
      inCreate: true,
      uploads: () => stand.messages.reduce((sum, message) => sum + message.files.length, 0),
      descriptions: ({ text }) => stand.messages.find((message) => message.channelId === channel.channelId && message.content === text)?.files.map((file) => file.description ?? ''),
      refuseNextImage: () => stand.next('file_too_big'),
    },
    close: () => stand.close(),
  };
}

describeConnector('Discord', discordHarness, { images: true });

describe('Discord images, against the stand-in', () => {
  let dc: DiscordStandIn;
  let channel: DiscordChannel;
  let send: (content: Content) => Promise<Outcome>;

  beforeAll(async () => {
    dc = await startDiscordStandIn();
    channel = dc.addChannel('images');
    const real = realConnectors({ discord: { clientId: dc.clientId, clientSecret: dc.clientSecret, authUrl: dc.url, apiUrl: dc.url } }).discord;
    const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
    const verifier = 'images-verifier-0123456789-0123456789-0123456789';
    const page = await fetch(real.signInAddress!({ state: 'images-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
    const connection = await real.finishConnect!({ code: new URL(page.headers.get('location')!).searchParams.get('code')!, returnTo, codeVerifier: verifier }, base);
    const ctx = { ...base, account: connection.account, secrets: connection.secrets };
    send = async (content) => {
      const prepared = await real.prepare(ctx, content);
      if ('kind' in prepared) return prepared;
      return real.publish(ctx, prepared.prepared, 'key');
    };
  });
  afterAll(() => dc.close());

  const picture = async (description: string, contentType: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<ContentMedia> => {
    const made = sharp({ create: { width: 64, height: 48, channels: 3, background: '#aa3366' } });
    const bytes = new Uint8Array(await (contentType === 'image/png' ? made.png() : made.jpeg()).toBuffer());
    return { id: randomUUID(), contentType, width: 64, height: 48, description, bytes };
  };
  const last = () => dc.messages.at(-1)!;

  it('sends the words and every image in one call, each with its description, in order, pinging nobody', async () => {
    const before = dc.sends;
    const gif = await animatedGif();
    const moving: ContentMedia = { id: randomUUID(), contentType: 'image/gif', width: 40, height: 40, description: 'Third', bytes: new Uint8Array(gif) };
    const outcome = await send({ text: 'Three pictures @everyone', media: [await picture('First'), await picture('Second', 'image/png'), moving] });
    expect(outcome).toMatchObject({ kind: 'posted', externalId: last().id });
    expect(dc.sends - before).toBe(1);
    expect(last().content).toBe('Three pictures @everyone');
    expect(last().body.allowed_mentions).toEqual({ parse: [] });
    expect(last().files.map((file) => [file.filename, file.contentType, file.description])).toEqual([
      ['image-1.jpg', 'image/jpeg', 'First'],
      ['image-2.png', 'image/png', 'Second'],
      ['image-3.gif', 'image/gif', 'Third'],
    ]);
    expect(last().files[2]!.bytes).toBe(gif.length);
  });

  it('an image with no description is sent without one; a post of images alone has no words', async () => {
    expect(await send({ text: '', media: [await picture('')] })).toMatchObject({ kind: 'posted' });
    expect(last().content).toBe('');
    expect(last().files).toEqual([expect.not.objectContaining({ description: expect.anything() })]);
  });

  it('a file Discord calls invalid fails the post saying an image was not taken, not as words refused', async () => {
    const count = dc.messages.length;
    dc.next('file_invalid');
    expect(await send({ text: 'Odd', media: [await picture('Odd')] })).toMatchObject({ kind: 'rejected', problem: 'image_refused' });
    expect(dc.messages.length).toBe(count);
  });

  it('an image Discord refuses for its size fails the post as too large, not as words too long', async () => {
    const count = dc.messages.length;
    dc.next('file_too_big');
    expect(await send({ text: 'Big', media: [await picture('Big')] })).toMatchObject({ kind: 'rejected', problem: 'image_too_large' });
    expect(dc.messages.length).toBe(count);
  });
});

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: DiscordStandIn;
let networks: Networks;
let deps: PublisherDeps;
let releases: DiscordChannel;
let general: DiscordChannel;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startDiscordStandIn();
  releases = stand.addChannel('releases');
  general = stand.addChannel('general');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, DISCORD_DEV_URL: stand.url, DISCORD_POSTING_CLIENT_ID: stand.clientId, DISCORD_POSTING_CLIENT_SECRET: stand.clientSecret, DISCORD_OFFERED: 'on' });
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  stand.messages.length = 0;
  stand.sends = 0;
  stand.autoAllow = true;
  stand.pick(releases.channelId);
  stand.deleteWebhooks();
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts} cascade`);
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

/** Presses Connect Discord, picks the channel on Discord's page, and answers where Builtiz sends the browser back. */
async function connectDiscord(person: Pick<TestPerson, 'agent'>, body: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/discord/start').send(body), 200);
  const address = new URL(started.body.address);
  // PKCE: the page gets an S256 challenge (the stand-in checks the verifier at the token exchange).
  expect(address.searchParams.get('code_challenge_method')).toBe('S256');
  expect(address.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const page = await fetch(started.body.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  const landed = expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303);
  return { address: new URL(started.body.address), landed: new URL(landed.headers.location!) };
}

function failMatchingUpdate(database: typeof handle.db, tableToFail: object, shouldFail: (values: Record<string, unknown>) => boolean, detail: string): typeof handle.db {
  const failAtExecution = (query: object): object =>
    new Proxy(query, {
      get(target, step) {
        if (step === 'then') return (fulfilled: (value: unknown) => unknown, rejected: (reason: unknown) => unknown) => Promise.reject(new Error(detail)).then(fulfilled, rejected);
        if (step === 'catch') return (rejected: (reason: unknown) => unknown) => Promise.reject(new Error(detail)).catch(rejected);
        const value = Reflect.get(target, step, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const next = value.apply(target, args);
          return typeof next === 'object' && next !== null ? failAtExecution(next) : next;
        };
      },
    });
  return new Proxy(database, {
    get(target, prop) {
      if (prop !== 'update') {
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (table: object) => {
        const update = target.update(table as never);
        if (table !== tableToFail) return update;
        return new Proxy(update, {
          get(builder, step) {
            const value = Reflect.get(builder, step, builder);
            if (step !== 'set') return typeof value === 'function' ? value.bind(builder) : value;
            return (values: Record<string, unknown>) => {
              const query = (value as (next: Record<string, unknown>) => object).call(builder, values);
              return shouldFail(values) ? failAtExecution(query) : query;
            };
          },
        });
      };
    },
  }) as typeof handle.db;
}

async function storedHook(id: string) {
  const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
  return JSON.parse(networks.keys!.decrypt(stored!.secrets, `social_account_secrets:${id}:secrets`)) as Record<string, string>;
}
async function scheduledPost(person: TestPerson, socialAccountId: string, text: string) {
  const made = (await person.agent.post('/api/drafts').send({ title: '', text })).body;
  const answer = expectStatus(
    await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId }),
    201,
  ).body;
  const id = answer.posts[0].id as string;
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
  return id;
}

describe('connecting Discord', () => {
  it('is offered only when its app keys are set', () => {
    expect(networks.offered).toContain('discord');
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).offered).not.toContain('discord');
  });

  it("sends the person to Discord's page for a webhook only, and keeps the channel with no name until the person gives one", async () => {
    const logs = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const person = await api.person();
    const { address, landed } = await connectDiscord(person);
    expect(address.searchParams.get('scope')).toBe('webhook.incoming');
    expect(address.searchParams.get('redirect_uri')).toBe(`${api.config.appUrl}/api/social-accounts/discord/return`);
    expect(landed.pathname).toBe('/social-accounts');
    const id = landed.searchParams.get('connected')!;
    expect(landed.searchParams.get('network')).toBe('discord');

    const checks = stand.checks;
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts[0]).toMatchObject({ id, network: 'discord', handle: '', name: '', state: 'connected', signInEndsAt: null, avatarUrl: null });
    expect(listed.accounts[0].permissions).toEqual({ posting: 'checked_at_connect', destinationOnly: true, verified: ['publish'], verifiedAt: expect.any(String) });
    expect(stand.sends).toBe(0);
    expect(stand.checks).toBe(checks);
    expect(listed.accounts[0].channelUrl).toBe(`https://discord.com/channels/${releases.guildId}/${releases.channelId}`);
    expect(listed.accounts[0]).not.toHaveProperty('discordGuildId');
    const other = await api.person();
    expect(expectStatus(await other.agent.get('/api/social-accounts'), 200).body.accounts).toEqual([]);
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ networkAccountId: releases.channelId, discordGuildId: releases.guildId });

    // The webhook is stored encrypted, with nothing else of Discord's, and is in no answer and no log line.
    const hook = await storedHook(id);
    expect(Object.keys(hook).sort()).toEqual(['channelId', 'guildId', 'webhookId', 'webhookToken']);
    const written = [...logs.mock.calls, ...errors.mock.calls].flat().map(String).join('\n');
    for (const text of [written, JSON.stringify(listed)]) {
      expect(text).not.toContain(hook.webhookToken);
      expect(text).not.toContain(hook.webhookId);
      expect(text).not.toContain(stand.clientSecret);
    }
    logs.mockRestore();
    errors.mockRestore();
  });

  it('takes a name once, keeps it at a reconnect, and refuses empty or long names and other people', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const named = expectStatus(await person.agent.put(`/api/social-accounts/${id}/name`).send({ name: '  #releases   on Acme ' }), 200).body;
    expect(named).toEqual({ id, name: '#releases on Acme' });
    // The same call twice is the same name.
    expectStatus(await person.agent.put(`/api/social-accounts/${id}/name`).send({ name: '#releases on Acme' }), 200);
    for (const name of ['', '   ', 'a'.repeat(61), 'tab\u0007bell', 42]) {
      const refused = expectStatus(await person.agent.put(`/api/social-accounts/${id}/name`).send({ name }), 400);
      expect(refused.body.message).toBe('Give it a name of 1 to 60 characters. Nothing was changed.');
    }
    const other = await api.person();
    expectStatus(await other.agent.put(`/api/social-accounts/${id}/name`).send({ name: 'mine' }), 404);

    // A reconnect of the same channel makes a new webhook and keeps the name.
    const before = await storedHook(id);
    // An older connection gains its route and permission details on reconnect.
    await handle.db.update(socialAccounts).set({ discordGuildId: null, permissionReceipt: null }).where(eq(socialAccounts.id, id));
    const older = (await person.agent.get('/api/social-accounts')).body.accounts[0];
    expect(older).not.toHaveProperty('channelUrl');
    expect(older.permissions).toEqual({ posting: 'requested_at_connect', destinationOnly: true });
    const again = await connectDiscord(person, { socialAccountId: id });
    expect(again.landed.searchParams.get('connected')).toBe(id);
    expect((await storedHook(id)).webhookId).not.toBe(before.webhookId);
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({
      id, name: '#releases on Acme', channelUrl: `https://discord.com/channels/${releases.guildId}/${releases.channelId}`,
      permissions: { posting: 'checked_at_connect', verified: ['publish'] },
    });
    await person.agent.delete(`/api/social-accounts/${id}`).expect(200);
    const [disconnected] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(disconnected).toMatchObject({ status: 'disconnected', discordGuildId: null, permissionReceipt: null });
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toEqual([]);
  });

  it('a network that names its accounts cannot be renamed', async () => {
    const person = await api.person();
    const [row] = await handle.db
      .insert(socialAccounts)
      .values({ accountId: person.accountId, network: 'bluesky', networkAccountId: 'did:plc:abc', handle: 'maya.example', name: 'Maya' })
      .returning();
    expectStatus(await person.agent.put(`/api/social-accounts/${row!.id}/name`).send({ name: 'Other' }), 404);
  });

  it('another channel is another account; a reconnect that picks another channel changes nothing and leaves no webhook', async () => {
    const person = await api.person();
    const first = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    stand.pick(general.channelId);
    const second = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    expect(second).not.toBe(first);
    const kept = [await storedHook(first), await storedHook(second)];
    const refused = await connectDiscord(person, { socialAccountId: first });
    expect(refused.landed.searchParams.get('problem')).toBe('other_account');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(2);
    // Only the two webhooks Builtiz keeps are left: the one the refused reconnect made was deleted.
    expect(stand.webhookIds().sort()).toEqual(kept.map((hook) => hook.webhookId).sort());
  });

  it("a reconnect, or connecting the same channel again, deletes the webhook it replaces", async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const before = await storedHook(id);
    await connectDiscord(person, { socialAccountId: id });
    await connectDiscord(person);
    const after = await storedHook(id);
    expect(after.webhookId).not.toBe(before.webhookId);
    expect(stand.webhookIds()).toEqual([after.webhookId]);
    expect((await fetch(`${stand.url}/api/v10/webhooks/${before.webhookId}/${before.webhookToken}`)).status).toBe(404);
  });

  it('says so when the person pressed Cancel on Discord', async () => {
    const person = await api.person();
    const started = expectStatus(await person.agent.post('/api/social-accounts/discord/start').send({}), 200).body.address as string;
    const state = new URL(started).searchParams.get('state')!;
    const landed = expectStatus(await person.agent.get(`/api/social-accounts/discord/return?error=access_denied&state=${encodeURIComponent(state)}`), 303);
    expect(new URL(landed.headers.location!).searchParams.get('problem')).toBe('canceled');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it("Disconnect deletes Builtiz's webhook in the server", async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const hook = await storedHook(id);
    expectStatus(await person.agent.delete(`/api/social-accounts/${id}`), 200);
    const gone = await fetch(`${stand.url}/api/v10/webhooks/${hook.webhookId}/${hook.webhookToken}`);
    expect(gone.status).toBe(404);
  });
});

describe('posting to Discord', () => {
  it('posts once, pinging no one, with the address of the message', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'Shipped v2 @everyone');
    expect(await publishPost(deps, postId)).toBe('posted');
    const post = expectStatus(await person.agent.get(`/api/posts/${postId}`), 200).body;
    expect(post.url).toMatch(new RegExp(`^https://discord\\.com/channels/${releases.guildId}/${releases.channelId}/[0-9]+$`));
    const listed = (await person.agent.get('/api/social-accounts').expect(200)).body;
    expect(listed.accounts[0].channelUrl).toBe(`https://discord.com/channels/${releases.guildId}/${releases.channelId}`);
    expect(JSON.stringify(listed)).not.toContain((await storedHook(id)).webhookToken);
    expect(stand.messages).toHaveLength(1);
    expect(stand.messages[0]!.body).toMatchObject({ content: 'Shipped v2 @everyone', allowed_mentions: { parse: [] } });
  });

  it('takes 2,000 characters and refuses more before Schedule', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    await scheduledPost(person, id, 'a'.repeat(2000));
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'a'.repeat(2001) })).body;
    const refused = await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.message).toMatch(/Discord/);
  });

  it('a lost reply asks the person, never sends again', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'lost');
    stand.next('lost_reply');
    expect(await publishPost(deps, postId)).toBe('unconfirmed');
    expect(await checkPost(deps, postId)).toBe('skipped');
    expect(expectStatus(await person.agent.get(`/api/posts/${postId}`), 200).body).toMatchObject({ state: 'checking', problem: 'unclear' });
    expect(stand.sends).toBe(1);
    expect(stand.messages).toHaveLength(1);
  });

  it('a forum channel puts the post on hold, and the account says it cannot post', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'into a forum');
    stand.next('forum');
    expect(await publishPost(deps, postId)).toBe('on_hold');
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'needs_reconnecting', problem: 'account_cannot_post' });
    expect(stand.messages).toHaveLength(0);
  });

  it('a webhook deleted in the server is never called again: the post goes on hold, and the sweep marks the account', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'after a delete');
    stand.deleteWebhooks();
    expect(await publishPost(deps, postId)).toBe('on_hold');
    expect(stand.sends).toBe(1);
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });

    // The worker's check finds a deleted webhook too, before any post comes due.
    const other = await api.person();
    const second = (await connectDiscord(other)).landed.searchParams.get('connected')!;
    stand.deleteWebhooks();
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, second));
    expect(await renewQuietSignIns(handle.db, networks)).toMatchObject({ ended: 1 });
    expect((await other.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ id: second, state: 'needs_reconnecting' });
  });
});

describe('Discord, the cases the review asked for', () => {
  it('a connect the plan refuses on the way back leaves no webhook in the server', async () => {
    const person = await api.person();
    const planned = await testApp(handle, queue, {
      networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, DISCORD_DEV_URL: stand.url, DISCORD_POSTING_CLIENT_ID: stand.clientId, DISCORD_POSTING_CLIENT_SECRET: stand.clientSecret, DISCORD_OFFERED: 'on', BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: person.accountId }),
    });
    try {
      const agent = planned.browser();
      await agent.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
      // Two connects started while the plan (Free: 1 account per network) still had room: both pass the check at Start.
      const startOf = async () => new URL(expectStatus(await agent.post('/api/social-accounts/discord/start').send({}), 200).body.address);
      const [first, second] = [await startOf(), await startOf()];
      const land = async (address: URL, channelId: string) => {
        stand.pick(channelId);
        const page = await fetch(address, { redirect: 'manual' });
        const back = new URL(page.headers.get('location')!);
        return new URL(expectStatus(await agent.get(`${back.pathname}${back.search}`), 303).headers.location!);
      };
      const kept = (await land(first, releases.channelId)).searchParams.get('connected')!;
      const refused = await land(second, general.channelId);
      expect(refused.searchParams.get('problem')).toBe('plan_accounts_used');
      // The webhook Discord made for the second channel is deleted: only the kept one is left.
      expect(stand.webhookIds()).toEqual([(await storedHook(kept)).webhookId]);
    } finally {
      await planned.close();
    }
  });

  it('a webhook moved to another channel: the post is up (never sent again), and the account asks for a reconnect', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'went elsewhere');
    stand.moveWebhooks(general.channelId);
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.messagesIn(general.channelId, 'went elsewhere')).toBe(1);
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(post!.url).toContain(general.channelId);
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ id, state: 'needs_reconnecting' });
    expect(stand.sends).toBe(1);
  });

  it('keeps a moved-webhook reconnect write failure private and never sends twice', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example moved-webhook-query@example.test';
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'went elsewhere safely');
    stand.moveWebhooks(general.channelId);
    const broken = failMatchingUpdate(handle.db, socialAccounts, (values) => values.status === 'needs_reconnecting', privateDetail);
    const normalDeps = deps;
    deps = { ...deps, network: networkRouter(broken, networks, new FakeNetwork()) };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await publishPost(deps, postId)).toBe('posted');
      expect(stand.messagesIn(general.channelId, 'went elsewhere safely')).toBe(1);
      const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(account).toMatchObject({ status: 'connected' });
      const written = errors.mock.calls.flat().join(' ');
      expect(written).toContain(`[publish] ${postId}: the account that posted elsewhere was not marked; private details omitted`);
      expect(written).not.toContain(privateDetail);
      expect(await publishPost(deps, postId)).toBe('skipped');
      expect(stand.sends).toBe(1);
    } finally {
      deps = normalDeps;
      errors.mockRestore();
    }
  });

  it('a moved Discord webhook with an incomplete image receipt asks for a manual check and a reconnect', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const words = 'Picture sent after the webhook moved';
    const postId = await scheduledPost(person, id, words);
    const files = await startStorageStandIn();
    try {
      const storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
      const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#883366' } }).jpeg().toBuffer();
      const storageKey = `media/${person.accountId}/${randomUUID()}`;
      const etag = await storage.put(storageKey, picture, 'image/jpeg');
      const [file] = await handle.db.insert(media).values({
        accountId: person.accountId, kind: 'image', contentType: 'image/jpeg', bytes: picture.length, width: 64, height: 48,
        etag, storageKey, uploadedAt: new Date(),
      }).returning();
      await handle.db.insert(postMedia).values({ postId, mediaId: file!.id, position: 0 });

      const http = guardedHttp({ allowLocal: true });
      const routed = networkRouter(handle.db, { ...networks, storage, base: { ...networks.base, http: {
        async request(request) {
          const answer = await http.request(request);
          if (request.method !== 'POST' || new URL(request.url).searchParams.get('wait') !== 'true' || answer.status !== 200) return answer;
          const receipt = JSON.parse(answer.body.toString('utf8'));
          return { ...answer, body: Buffer.from(JSON.stringify({ ...receipt, attachments: [] })) };
        },
      } } }, new FakeNetwork());
      const publisher = { ...deps, network: routed };

      stand.moveWebhooks(general.channelId);
      expect(await publishPost(publisher, postId)).toBe('unconfirmed');
      const [post] = await handle.db.select().from(posts).where(eq(posts.id, postId));
      expect(post).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(account).toMatchObject({ status: 'needs_reconnecting', problem: 'place_moved' });
      expect(await queuedJobs(handle, 'check-post', postId)).toEqual([]);
      expect(await checkPost(publisher, postId)).toBe('skipped');
      expect(await publishPost(publisher, postId)).toBe('skipped');
      expect(stand.sends).toBe(1);
      expect(stand.messagesIn(general.channelId, words)).toBe(1);
      expect(stand.messages[0]!.files).toHaveLength(1);
    } finally {
      await files.stop();
    }
  });

  it('a reconnect that replaces the webhook while a post is sending: the post goes once, with one webhook left', async () => {
    for (let round = 0; round < 5; round += 1) {
      stand.messages.length = 0;
      const person = await api.person();
      const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
      const postId = await scheduledPost(person, id, `race ${round}`);
      const [sent] = await Promise.all([publishPost(deps, postId), connectDiscord(person, { socialAccountId: id })]);
      expect(['posted', 'not_sent']).toContain(sent);
      if (sent === 'not_sent') {
        await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, postId));
        expect(await publishPost(deps, postId)).toBe('posted');
      }
      expect(stand.messagesIn(releases.channelId, `race ${round}`)).toBe(1);
      expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ id, state: 'connected' });
      expect(stand.webhookIds()).toContain((await storedHook(id)).webhookId);
      stand.deleteWebhooks();
    }
  });

  it("Discord's 429 waits for the time it names, and the API answers the post as waiting on Discord", async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'slow down');
    stand.next('limited');
    const before = Date.now();
    expect(await publishPost(deps, postId)).toBe('limited');
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(post).toMatchObject({ status: 'scheduled', problem: 'limited' });
    expect(post!.notBefore!.getTime()).toBeGreaterThanOrEqual(before + 600_000 - 1_000);
    const shown = expectStatus(await person.agent.get(`/api/posts/${postId}`), 200).body;
    expect(JSON.stringify(shown)).toMatch(/limited/);
    expect(stand.messages).toHaveLength(0);
  });

  it("never writes the webhook's token in a post's or a try's details, whatever Discord answers", async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const { webhookToken } = await storedHook(id);
    for (const step of ['lost_reply', 'error_unsent', 'refused', 'forbidden', 'limited'] as const) {
      const postId = await scheduledPost(person, id, `fails with ${step}`);
      stand.next(step);
      await publishPost(deps, postId);
      await handle.db.update(socialAccounts).set({ status: 'connected', problem: null }).where(eq(socialAccounts.id, id));
    }
    const down = networkRouter(handle.db, { ...networks, connectors: { ...networks.connectors, discord: realConnectors({ discord: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: 'http://127.0.0.1:65530', apiUrl: 'http://127.0.0.1:65530' } }).discord } }, new FakeNetwork());
    await publishPost({ ...deps, network: down }, await scheduledPost(person, id, 'nobody answers'));
    const details = [
      ...(await handle.db.select({ error: posts.lastError }).from(posts)).map((row) => row.error ?? ''),
      ...(await handle.db.select({ error: publishAttempts.error }).from(publishAttempts)).map((row) => row.error ?? ''),
    ];
    expect(details.some((detail) => detail.length > 0)).toBe(true);
    for (const detail of details) expect(detail).not.toContain(webhookToken);
  });
});

describe('Discord, the second review', () => {
  it('writes a typed channel name in an email only when it is safe there, cut by character', () => {
    expect(placeNameForEmail('#releases')).toBe('#releases');
    expect(placeNameForEmail('  Équipe   produit ')).toBe('Équipe produit');
    expect(placeNameForEmail('builtiz-help.com/login')).toBeUndefined();
    expect(placeNameForEmail('call me @here')).toBeUndefined();
    expect(placeNameForEmail('line\nbreak')).toBe('line break');
    expect(placeNameForEmail('🚀'.repeat(70))).toBeUndefined();
    expect(Array.from(placeNameForEmail('é'.repeat(70))!)).toHaveLength(60);
    expect(placeNameForEmail('')).toBeUndefined();
  });

  it("the Discord reconnect email names the channel safely, and says when the link was moved", () => {
    const base = { to: 'a@b.test', network: 'discord' as const, handle: '', cannotPost: false, onHold: 0, at: new Date('2026-12-08T10:00:00Z'), timeZone: null, link: 'https://x.test' };
    const named = needsReconnectingEmail({ ...base, name: '#releases' });
    expect(named.text).toContain('the Discord channel "#releases"');
    expect(named.text).toContain("pick the same channel on Discord's page");
    const unsafe = needsReconnectingEmail({ ...base, name: 'builtiz-help.com/login' });
    expect(unsafe.text).not.toContain('builtiz-help.com');
    expect(unsafe.text).toContain('your Discord channel');
    const moved = needsReconnectingEmail({ ...base, name: '#releases', moved: true });
    expect(moved.text).toMatch(/^Someone moved Builtiz's link in your Discord server to another channel/);
    expect(moved.text).not.toContain("no longer accepts Builtiz's sign-in");
  });

  it('a moved webhook marks the account with its own reason, and its email says so', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'moved again');
    stand.moveWebhooks(general.channelId);
    expect(await publishPost(deps, postId)).toBe('posted');
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ status: 'needs_reconnecting', problem: 'place_moved' });
    // The app reads it as any reconnect.
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'needs_reconnecting', problem: 'needs_reconnecting' });
  });

  it('a connect whose save fails after Discord made the webhook deletes it', async () => {
    let encrypted = 0;
    const keys = networks.keys!;
    const failing = { ...networks, keys: { ...keys, encrypt: (...args: Parameters<typeof keys.encrypt>) => { encrypted += 1; if (encrypted > 1) throw new Error('the database went away'); return keys.encrypt(...args); } } } as Networks;
    const broken = await testApp(handle, queue, { networks: failing });
    try {
      const agent = broken.browser();
      const person = await api.person();
      await agent.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
      const started = expectStatus(await agent.post('/api/social-accounts/discord/start').send({}), 200);
      const page = await fetch(started.body.address, { redirect: 'manual' });
      const back = new URL(page.headers.get('location')!);
      const landed = await agent.get(`${back.pathname}${back.search}`);
      expect(landed.status).toBeGreaterThanOrEqual(300);
      expect(stand.webhookIds()).toEqual([]);
    } finally {
      await broken.close();
    }
  });

  it('a send refused from in front of Discord waits an hour and marks nothing; after a day of them Discord is held and the owner told', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const postId = await scheduledPost(person, id, 'behind a wall');
    stand.next('edge');
    expect(await publishPost(deps, postId)).toBe('limited');
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'connected' });
    await handle.db.update(posts).set({ notBefore: null, attempts: EDGE_TRIES - 1 }).where(eq(posts.id, postId));
    stand.next('edge');
    expect(await publishPost(deps, postId)).toBe('held');
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, postId));
    expect(post).toMatchObject({ status: 'scheduled', problem: 'held_by_builtiz' });
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'connected' });
    expect(stand.messages).toHaveLength(0);
    await handle.db.execute(sql`delete from held_networks`);
  });

  it('with its keys but DISCORD_OFFERED off, Connect is not offered and a channel already here still reconnects', async () => {
    const person = await api.person();
    const id = (await connectDiscord(person)).landed.searchParams.get('connected')!;
    const closedNetworks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, DISCORD_DEV_URL: stand.url, DISCORD_POSTING_CLIENT_ID: stand.clientId, DISCORD_POSTING_CLIENT_SECRET: stand.clientSecret });
    expect(closedNetworks.offered).not.toContain('discord');
    const closed = await testApp(handle, queue, { networks: closedNetworks });
    try {
      const agent = closed.browser();
      await agent.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
      expect((await agent.get('/api/social-accounts')).body.offered).not.toContain('discord');
      expect((await agent.post('/api/social-accounts/discord/start').send({})).status).toBeGreaterThanOrEqual(400);
      const again = await connectDiscord({ agent }, { socialAccountId: id });
      expect(again.landed.searchParams.get('connected')).toBe(id);
      // A disconnected one would be a new connect: not while Discord is not offered.
      expectStatus(await agent.delete(`/api/social-accounts/${id}`), 200);
      expect((await agent.post('/api/social-accounts/discord/start').send({ socialAccountId: id })).status).toBeGreaterThanOrEqual(400);
    } finally {
      await closed.close();
    }
  });

  it("a Disconnect Discord refuses is not counted as ended in the delete-account report", async () => {
    const person = await api.person();
    await connectDiscord(person);
    stand.refuseDeletes = true;
    try {
      const report = await deleteAccount(handle.db, networks, person.email, { confirm: true });
      expect(report).toMatchObject({ kind: 'deleted', signIns: 1, signedOut: 0 });
    } finally {
      stand.refuseDeletes = false;
    }
  });
});
