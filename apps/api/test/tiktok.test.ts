import { startTikTokStandIn, type TikTokStandIn } from '@builtiz/connectors/testing';
import * as dbModule from '@builtiz/db';
import { connectStarts, posts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { renewQuietSignIns, type Networks } from '../src/networks/social-accounts.js';
import { randomUUID } from 'node:crypto';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_PASSWORD, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

const DAY = 86_400_000;

/**
 * TikTok through the API, against a stand-in TikTok (`packages/connectors/src/testing/tiktok-stand-in.ts`): Connect is
 * offered by its gate per account (TIKTOK_OFFERED: on, accounts with TIKTOK_ACCOUNTS, or off; unset is off), the
 * person allows Builtiz on TikTok's page, and
 * a renewal saves TikTok's new refresh token once even when two run at once (TikTok refuses a replaced one).
 * Posting through the engine is proven on the fake connector (`processing.test.ts`) and the connector against the
 * stand-in (`packages/connectors/test/tiktok.test.ts`); a whole photo post, from the Schedule dialog to Posted, is in
 * `tiktok-posting.test.ts`, and the address TikTok fetches its files from in `media-host.test.ts`.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: TikTokStandIn;
let networks: Networks;
const env = () => ({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_DEV_URL: stand.url, TIKTOK_CLIENT_KEY: stand.clientKey, TIKTOK_CLIENT_SECRET: stand.clientSecret });

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startTikTokStandIn();
  networks = createNetworks({ ...env(), TIKTOK_OFFERED: 'on' });
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  stand.grantScopes = 'user.info.basic,video.publish';
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts} cascade`);
});
afterAll(async () => {
  await api.close();
  await stand.stop();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}
/** Presses Connect TikTok, then Allow (or Cancel) on TikTok's page; answers where TikTok sends the browser back. */
async function startAndPress(person: TestPerson, press: "Allow" | "Cancel" = "Allow", body: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/tiktok/start').send(body), 200);
  const page = await (await fetch(started.body.address)).text();
  const link = new RegExp(`<a href="([^"]+)">${press}</a>`).exec(page)![1]!;
  const back = new URL(link);
  const landed = expectStatus(await person.agent.get(`${back.pathname}${back.search}`), 303);
  return { address: new URL(started.body.address), landed: new URL(landed.headers.location!) };
}
const storedSecrets = async (id: string) => {
  const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
  return JSON.parse(networks.keys!.decrypt(stored!.secrets, `social_account_secrets:${id}:secrets`)) as Record<string, string>;
};

describe('connecting TikTok', () => {
  it('leaves missed TikTok posts for the composer where the person can confirm consent', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const post = await seedPost(handle, {
      accountId: person.accountId, socialAccountId: id, network: 'tiktok', text: 'One photo',
      publishAt: new Date(Date.now() - DAY), status: 'on_hold', problem: 'needs_reconnecting',
    });
    const again = (await startAndPress(person, 'Allow', { socialAccountId: id })).landed;
    expect(again.searchParams.get('connected')).toBe(id);
    expect(again.searchParams.get('held')).toBe('0');
    expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]).toMatchObject({ status: 'on_hold' });
  });

  it('is offered only with its two app values and TIKTOK_OFFERED on; an account already connected can still reconnect', async () => {
    const person = await api.person();
    expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).toContain('tiktok');
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    expect(id).toBeTruthy();

    const quiet = createNetworks(env());
    expect(quiet.offered).not.toContain('tiktok');
    const off = await testApp(handle, queue, { networks: quiet });
    try {
      const other = await off.person();
      expect((await other.agent.get('/api/social-accounts')).body.offered).not.toContain('tiktok');
      expect(expectStatus(await other.agent.post('/api/social-accounts/tiktok/start').send({}), 503).body.message).toBe('TikTok connections are unavailable for this workspace. Nothing was connected.');
    } finally {
      await off.close();
    }
    expect(quiet.reconnectable).toContain('tiktok');
    const none = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_OFFERED: 'on' });
    expect(none.offered).not.toContain('tiktok');
    expect(none.reconnectable).not.toContain('tiktok');
  });

  it('says TikTok posts only from a private account, visible only to the person, until TikTok approves Builtiz (TIKTOK_AUDITED)', async () => {
    const person = await api.person();
    expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.privateOnly).toEqual(['tiktok']);
    expect(createNetworks({ ...env(), TIKTOK_OFFERED: 'on', TIKTOK_AUDITED: 'on' }).privateOnly).toEqual([]);
    // Not offered, and no account here to reconnect: nothing to say.
    expect(createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }).privateOnly).toEqual([]);
    const approved = await testApp(handle, queue, { networks: createNetworks({ ...env(), TIKTOK_OFFERED: 'on', TIKTOK_AUDITED: 'on' }) });
    try {
      expect(expectStatus(await (await approved.person()).agent.get('/api/social-accounts'), 200).body.privateOnly).toBeUndefined();
    } finally {
      await approved.close();
    }
  });

  it('connects the person TikTok sends back, with their handle and name; the sign-in and the app secret are never shown or logged', async () => {
    const logs = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const person = await api.person();
    const { address, landed } = await startAndPress(person);
    expect(address.pathname).toBe('/v2/auth/authorize/');
    expect(address.searchParams.get('client_key')).toBe(stand.clientKey);
    expect(address.searchParams.get('scope')).toBe('user.info.basic,video.publish');
    expect(address.searchParams.get('redirect_uri')).toBe(`${api.config.appUrl}/api/social-accounts/tiktok/return`);
    expect(landed.pathname).toBe('/social-accounts');
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts).toEqual([expect.objectContaining({ network: 'tiktok', handle: 'builtiz.test', name: 'Builtiz Test', state: 'connected' })]);
    const secrets = await storedSecrets(listed.accounts[0].id);
    expect(secrets.openId).toBe(stand.creator.openId);
    const written = [...logs.mock.calls, ...errors.mock.calls].flat().map(String).join('\n');
    for (const secret of [secrets.accessToken!, secrets.refreshToken!, stand.clientSecret]) {
      expect(JSON.stringify(listed)).not.toContain(secret);
      expect(written).not.toContain(secret);
    }
    logs.mockRestore();
    errors.mockRestore();
  });

  it('a reconnect refused for good leaves the working sign-in alone: TikTok\'s grant is not given back (review, 14 Dec)', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const working = (await storedSecrets(id)).accessToken!;
    stand.revoked = [];
    stand.grantScopes = 'user.info.basic';
    expect((await startAndPress(person, 'Allow', { socialAccountId: id })).landed.searchParams.get('problem')).toBe('posting_not_allowed');
    expect(stand.revoked).toHaveLength(0);
    expect(stand.validAccessTokens.has(working)).toBe(true);
    // Connect pressed again (not Reconnect) for the same TikTok account: the same, since one is already here.
    expect((await startAndPress(person)).landed.searchParams.get('problem')).toBe('posting_not_allowed');
    expect(stand.revoked).toHaveLength(0);
    // A first connect refused for good gives it back.
    const other = await api.person();
    expect((await startAndPress(other)).landed.searchParams.get('problem')).toBe('posting_not_allowed');
    expect(stand.revoked).toHaveLength(1);
  });

  it('says so when the person pressed Cancel, or unticked posting; nothing is connected', async () => {
    const person = await api.person();
    expect((await startAndPress(person, 'Cancel')).landed.searchParams.get('problem')).toBe('canceled');
    stand.grantScopes = 'user.info.basic';
    expect((await startAndPress(person)).landed.searchParams.get('problem')).toBe('posting_not_allowed');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });
});

describe('keeping a TikTok sign-in alive', () => {
  it('two renewals at once save one new refresh token, and TikTok still takes it afterwards', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const old = await storedSecrets(id);
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, id));
    const [one, two] = await Promise.all([renewQuietSignIns(handle.db, networks), renewQuietSignIns(handle.db, networks)]);
    expect(one.renewed + two.renewed).toBe(1);
    expect(one.ended + two.ended).toBe(0);
    const fresh = await storedSecrets(id);
    expect(fresh.refreshToken).not.toBe(old.refreshToken);
    expect(stand.liveRefreshTokens.has(old.refreshToken!)).toBe(false);
    expect(stand.liveRefreshTokens.has(fresh.refreshToken!)).toBe(true);

    // The saved one renews again.
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(account!.status).toBe('connected');
  });

  it('skips a selected sign-in when another sweep renews it before the lock', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, id));
    const before = stand.refreshes;
    let signalSelected!: () => void;
    let resume!: () => void;
    const selected = new Promise<void>((resolve) => { signalSelected = resolve; });
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    const inTransaction = dbModule.inTransaction;
    // Both sweeps select the due sign-in. Delay one after selection until the other has committed its renewal.
    const transaction = vi.spyOn(dbModule, 'inTransaction').mockImplementationOnce(async (db, run) => {
      signalSelected();
      await paused;
      return inTransaction(db, run);
    });
    const stale = renewQuietSignIns(handle.db, networks);
    try {
      await Promise.race([selected, stale]);
      expect(transaction).toHaveBeenCalledOnce();
      expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    } finally {
      resume();
      transaction.mockRestore();
      await stale;
    }
    expect(await stale).toEqual({ renewed: 0, ended: 0, unread: 0 });
    expect(stand.refreshes).toBe(before + 1);
  });

  it('a refresh token TikTok no longer takes needs reconnecting', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    stand.liveRefreshTokens.clear();
    await handle.db.update(socialAccountSecrets).set({ renewedAt: new Date(Date.now() - 31 * DAY) }).where(eq(socialAccountSecrets.socialAccountId, id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 1, unread: 0 });
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(account!.status).toBe('needs_reconnecting');
  });

  it.each(['refused', 'temporarily failed'] as const)('leaves a reconnect alone after a %s renewal', async (failure) => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const post = await seedPost(handle, {
      accountId: person.accountId, socialAccountId: id, network: 'tiktok', text: 'One photo',
      publishAt: new Date(Date.now() + DAY), status: 'scheduled',
    });
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '31 days'` }).where(eq(socialAccountSecrets.socialAccountId, id));
    const refresh = failure === 'refused'
      ? undefined
      : vi.spyOn(networks.connectors.tiktok, 'refresh').mockRejectedValueOnce(new Error('temporary TikTok failure'));
    if (failure === 'refused') stand.liveRefreshTokens.clear();
    const readSignIn = () => handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, id));
    const inTransaction = dbModule.inTransaction;
    let reconnected: typeof socialAccountSecrets.$inferSelect | undefined;
    // Let the real reconnect commit after rollback releases the locks, before the sweep handles the failure.
    const transaction = vi.spyOn(dbModule, 'inTransaction').mockImplementationOnce(async (db, run) => {
      try {
        return await inTransaction(db, run);
      } finally {
        expect((await startAndPress(person, 'Allow', { socialAccountId: id })).landed.searchParams.get('connected')).toBe(id);
        [reconnected] = await readSignIn();
      }
    });
    try {
      const result = await renewQuietSignIns(handle.db, networks);
      expect(reconnected).toBeDefined();
      const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
      expect(account!.status).toBe('connected');
      const [stored] = await readSignIn();
      expect(stored?.renewedAt).toEqual(reconnected?.renewedAt);
      expect(stored?.secrets === reconnected?.secrets).toBe(true);
      const [scheduled] = await handle.db.select().from(posts).where(eq(posts.id, post.id));
      expect(scheduled!.status).toBe('scheduled');
      expect(result).toEqual({ renewed: 0, ended: 0, unread: 0 });
    } finally {
      transaction.mockRestore();
      refresh?.mockRestore();
    }
  });
});

describe("the account's choices for TikTok's tab", () => {
  const choicesOf = (person: TestPerson, id: string) => person.agent.get(`/api/social-accounts/${id}/choices`);

  it('answers what this account may choose now, read from TikTok: before the audit, only Only you', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    stand.creator.duetOff = true;
    const read = expectStatus(await choicesOf(person, id), 200);
    expect(read.body).toEqual({ nickname: 'Builtiz Test', visibilities: ['SELF_ONLY'], commentsOff: false, duetOff: true, stitchOff: false, maxVideoSeconds: 600, mustBePrivate: false });
    stand.creator.duetOff = false;
  });

  it("answers another person's account, an unknown id and an account of another network as not found", async () => {
    const person = await api.person();
    const other = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    expect(expectStatus(await choicesOf(other, id), 404).body.message).toBe("Builtiz couldn't find this social account.");
    expectStatus(await choicesOf(person, randomUUID()), 404);
    expectStatus(await choicesOf(person, 'not-an-id'), 404);
    const [bluesky] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'bluesky', networkAccountId: `did:plc:${person.accountId}`, handle: 'maya.bsky.social' }).returning();
    expectStatus(await choicesOf(person, bluesky!.id), 404);
  });

  it("renews a token TikTok refuses, under the account's lock, and reads again", async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const old = await storedSecrets(id);
    stand.validAccessTokens.clear();
    expect(expectStatus(await choicesOf(person, id), 200).body.nickname).toBe('Builtiz Test');
    expect((await storedSecrets(id)).refreshToken).not.toBe(old.refreshToken);
  });

  it('says in words when TikTok cannot be reached, or the sign-in ended', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    stand.creatorRefusal = 'internal_error';
    try {
      expect(expectStatus(await choicesOf(person, id), 503).body.message).toBe("Builtiz couldn't reach TikTok to read this account's choices. Try again in 1 minute.");
    } finally {
      stand.creatorRefusal = null;
    }
    stand.validAccessTokens.clear();
    stand.liveRefreshTokens.clear();
    expect(expectStatus(await choicesOf(person, id), 409).body.message).toBe("TikTok ended Builtiz's sign-in. Reconnect TikTok, then choose again.");
  });
});

describe('a gate per account (TIKTOK_OFFERED=accounts; unset is off)', () => {
  const gated = (accounts: string) => createNetworks({ ...env(), TIKTOK_OFFERED: 'accounts', TIKTOK_ACCOUNTS: accounts });
  /** The same person, signed in to a copy of Builtiz built from `built`. */
  async function onCopy<T>(built: Networks, person: TestPerson, run: (person: TestPerson) => Promise<T>): Promise<T> {
    const copy = await testApp(handle, queue, { networks: built });
    try {
      const agent = copy.browser();
      expectStatus(await agent.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }), 200);
      return await run({ ...person, agent });
    } finally {
      await copy.close();
    }
  }

  it('offers TikTok to the accounts listed, and to nobody else; Connect refuses the others with a sentence', async () => {
    const listed = await api.person();
    const other = await api.person();
    const built = gated(` ${listed.accountId.toUpperCase()} `);
    expect(built.offered).not.toContain('tiktok');
    await onCopy(built, listed, async (person) => {
      expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).toContain('tiktok');
      const id = (await startAndPress(person)).landed.searchParams.get('connected');
      expect(id).toBeTruthy();
    });
    await onCopy(built, other, async (person) => {
      expect(expectStatus(await person.agent.get('/api/social-accounts'), 200).body.offered).not.toContain('tiktok');
      expect(expectStatus(await person.agent.post('/api/social-accounts/tiktok/start').send({}), 503).body.message).toContain('unavailable for this workspace');
    });
  });

  it('an account off the list keeps its TikTok account and can reconnect it', async () => {
    const person = await api.person();
    const id = (await startAndPress(person)).landed.searchParams.get('connected')!;
    const offList = gated(randomUUID());
    expect(offList.reconnectable).toContain('tiktok');
    await onCopy(offList, person, async (signedIn) => {
      expect((await signedIn.agent.get('/api/social-accounts')).body.offered).not.toContain('tiktok');
      expect((await startAndPress(signedIn, 'Allow', { socialAccountId: id })).landed.searchParams.get('connected')).toBe(id);
    });
  });

  it('unset is off, "on" offers every account, "off" offers none; without its app values nothing is offered or reconnected', () => {
    expect(createNetworks(env()).offered).not.toContain('tiktok');
    expect(createNetworks(env()).reconnectable).toContain('tiktok');
    expect(createNetworks({ ...env(), TIKTOK_OFFERED: 'on' }).offered).toContain('tiktok');
    expect(createNetworks({ ...env(), TIKTOK_OFFERED: 'off' }).offered).not.toContain('tiktok');
    const without = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_OFFERED: 'accounts', TIKTOK_ACCOUNTS: randomUUID() });
    expect(without.offered).not.toContain('tiktok');
    expect(without.reconnectable ?? []).not.toContain('tiktok');
    expect(without.offeredOnlyTo?.tiktok).toBeUndefined();
  });

  it('a value that is not an account id, an empty list or a mistyped switch stops the start with a sentence', () => {
    expect(() => gated('not-an-id')).toThrow(/TIKTOK_ACCOUNTS holds account ids/);
    expect(() => gated(' , ')).toThrow(/TIKTOK_ACCOUNTS is empty/);
    expect(() => createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_OFFERED: 'yes' })).toThrow(/TIKTOK_OFFERED is on, off or accounts/);
  });
});
