import { connectors as realConnectors, type Connection, type Connector, type Network } from '@builtiz/connectors';
import { FakeConnector, startBlueskyStandIn, startLinkedInStandIn } from '@builtiz/connectors/testing';
import { accounts, posts, publishAttempts, socialAccountSecrets, socialAccounts, type DbHandle, type SocialAccountRow } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { disconnect, endLapsedSignIns, markNeedsReconnecting, renewQuietSignIns, saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { freshDb, queuedJobs, seedPost, TEST_TOKEN_KEYS, testDatabaseUrl } from './helpers.js';

/** What a test asks the network to do with the next create call. */
export type Step = 'lost_reply' | 'unknown_unsent' | 'limited' | 'refused' | 'takedown';

/**
 * What the shared suite needs from a network under test: a connector, a way to connect an account on it,
 * and a ledger of what the network itself stored, so every case ends by counting the network's own records.
 */
export interface Harness {
  network: Network;
  connector: Connector;
  /** Signs in at the network the way a person would (typing an app password, or allowing on the network's page). */
  signIn(): Promise<Connection>;
  next(...steps: Step[]): void;
  /** The pass ends early; a renewal still works. */
  expirePass(): void;
  /** The network refuses every renewal: the person must reconnect. */
  endSignIn(): void;
  creates(): number;
  refreshes(): number;
  /** How many records the network holds for this post: by its key where the network takes one, else by its words. */
  records(post: { postKey: string | null; text: string }): number;
  /** The network names each post itself before it is published (Threads' container): a new try may get a new key. */
  networkKey?: boolean;
  close(): Promise<void>;
}

export async function blueskyHarness(): Promise<Harness> {
  const stand = await startBlueskyStandIn();
  const account = stand.addAccount('builder.test', 'abcd-efgh-ijkl-mnop', 'A builder');
  const connector = realConnectors({ bluesky: { handleLookupUrl: stand.url, plcUrl: `${stand.url}/plc` } }).bluesky;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  return {
    network: 'bluesky',
    connector,
    signIn: () => connector.connect!({ handle: account.handle, password: account.appPassword }, base),
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step))),
    expirePass: () => stand.expirePasses(),
    endSignIn: () => stand.endSignIns(),
    creates: () => stand.creates,
    refreshes: () => stand.refreshes,
    records: ({ postKey }) => (postKey ? stand.recordsOf(account.did, postKey) : 0),
    close: () => stand.close(),
  };
}

/** LinkedIn, against a stand-in LinkedIn: the person allows Builtiz on its sign-in page, and it cannot check. */
export async function linkedinHarness(): Promise<Harness> {
  const stand = await startLinkedInStandIn();
  stand.addPerson('aBc123', 'A builder');
  const connector = realConnectors({ linkedin: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url } }).linkedin;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const returnTo = 'https://app.builtiz.test/api/social-accounts/linkedin/return';
  return {
    network: 'linkedin',
    connector,
    async signIn() {
      // The sign-in page answers at once with a code, as when the person presses Allow.
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: 'suite-challenge' }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: 'suite-verifier' }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'forbidden' : step))),
    // LinkedIn has no pass that ends early and can be renewed: its sign-in lasts until its date.
    expirePass: () => undefined,
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => 0,
    records: ({ text }) => stand.postsOf('urn:li:person:aBc123', text),
    close: () => stand.close(),
  };
}

export async function fakeHarness(check: 'exact' | 'words' | 'none', options: { networkKey?: boolean } = {}): Promise<Harness> {
  const fake = new FakeConnector(check, options);
  return {
    network: 'bluesky',
    ...(options.networkKey ? { networkKey: true } : {}),
    connector: fake,
    signIn: () => fake.connect({ handle: 'fake.test' }),
    next: (...steps) => void fake.next(...steps),
    expirePass: () => void fake.next('expired'),
    endSignIn: () => {
      fake.signedIn = false;
      fake.next('expired');
    },
    creates: () => fake.creates,
    refreshes: () => fake.refreshes,
    // By the key where Builtiz's key is the network's; by the words where the network is read by them.
    records: ({ postKey, text }) => (check === 'words' ? fake.posts.filter((post) => post.text === text).length : fake.stored.filter((key) => key === postKey).length),
    close: async () => undefined,
  };
}

/**
 * The cases every network's connector must pass, run through the real publisher against real Postgres.
 * A new network passes this suite before it posts for anyone.
 */
export function describeConnector(name: string, makeHarness: () => Promise<Harness>): void {
  describe(`connector suite: ${name}`, () => {
    let handle: DbHandle;
    let queue: Queue;
    let harness: Harness;
    let networks: Networks;
    let deps: PublisherDeps;
    let fallback: FakeNetwork;

    beforeAll(async () => {
      handle = await freshDb();
      queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    });
    afterAll(async () => {
      await queue.stop();
      await handle.pool.end();
    });

    /** A fresh network, a fresh Builtiz account, and one connected social account on it. */
    async function start(): Promise<SocialAccountRow> {
      await harness?.close();
      harness = await makeHarness();
      const real = realConnectors();
      networks = {
        keys: readTokenKeys(TEST_TOKEN_KEYS),
        offered: [harness.network],
        connectors: { ...real, [harness.network]: harness.connector },
        base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
      };
      fallback = new FakeNetwork();
      deps = { db: handle.db, network: networkRouter(handle.db, networks, fallback), queue };
      const [account] = await handle.db.insert(accounts).values({}).returning();
      const result = await reconnect(account!.id);
      if (result.kind !== 'connected') throw new Error(`connect answered ${result.kind}`);
      return result.row;
    }
    /** The person connects (again): a new sign-in from the network, saved. */
    const reconnect = async (accountId: string) => saveConnection(handle.db, queue, networks, accountId, harness.network, await harness.signIn());
    let texts = 0;
    afterAll(async () => harness?.close());

    const newPost = async (social: SocialAccountRow, publishAt = new Date(Date.now() - 1_000)) =>
      (await seedPost(handle, { text: `hello from the suite ${(texts += 1)}`, publishAt, accountId: social.accountId, socialAccountId: social.id, network: social.network })).id;
    const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
    const social = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;
    /** The network can say whether a post is there: exactly by its key, or by its words. */
    const exact = () => harness.connector.rules.check !== 'none';
    const renewsQuietly = () => harness.connector.rules.renewal === 'builtiz';

    it('lets one of ten racing deliveries post, once', async () => {
      const account = await start();
      const id = await newPost(account);
      const results = await Promise.all(Array.from({ length: 10 }, () => publishPost(deps, id)));
      expect(results.filter((r) => r === 'posted')).toHaveLength(1);
      expect(results.filter((r) => r === 'skipped')).toHaveLength(9);
      expect(harness.creates()).toBe(1);
      const post = await row(id);
      expect(post).toMatchObject({ status: 'posted', problem: null });
      expect(post.url).toMatch(/^https:\/\//);
      expect(post.externalId).toBeTruthy();
      expect(harness.records(post)).toBe(1);
      // Nothing went to the test network.
      expect(fallback.calls).toBe(0);
    });

    it('settles a lost reply by reading the post back, never by sending again', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('lost_reply');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      // Where the network cannot be asked, the person is asked at once; elsewhere the check settles it.
      expect((await row(id)).problem).toBe(exact() ? null : 'unclear');
      expect(await publishPost(deps, id)).toBe('skipped');
      const checked = await checkPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(checked).toBe('posted');
        expect(post.status).toBe('posted');
        expect(post.url).toMatch(/^https:\/\//);
      } else {
        // A network that cannot check leaves the post Checking; it is never called failed or sent again. The
        // person is asked at once whether it is there.
        expect(checked).toBe('skipped');
        expect(post).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      }
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(1);
    });

    it('fails a post whose send was unclear and that the network does not have', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('unknown_unsent');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      const checked = await checkPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(checked).toBe('failed');
        expect(post).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
      } else {
        expect(post.status).toBe('unconfirmed');
      }
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
    });

    it('renews a pass that ended and posts once, saving the new pass before it is used', async () => {
      if (!renewsQuietly()) return;
      const account = await start();
      const [before] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const id = await newPost(account);
      harness.expirePass();
      expect(await publishPost(deps, id)).toBe('posted');
      expect(harness.refreshes()).toBe(1);
      const post = await row(id);
      expect(harness.records(post)).toBe(1);
      const [after] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      expect(after!.secrets).not.toBe(before!.secrets);
      // The next post uses the saved pass and needs no renewal.
      const next = await newPost(account);
      expect(await publishPost(deps, next)).toBe('posted');
      expect(harness.refreshes()).toBe(1);
    });

    it('renews once when several posts find the pass ended at the same moment', async () => {
      if (!renewsQuietly()) return;
      const account = await start();
      // Posts of one account are sent one at a time by the queue; this takes that guard away on purpose.
      const ids = await Promise.all(Array.from({ length: 5 }, () => newPost(account)));
      harness.expirePass();
      const results = await Promise.all(ids.map((id) => publishPost(deps, id)));
      expect(results).toEqual(Array(5).fill('posted'));
      // One renewal, taken in turn under the row lock: a second one would use a pass the network already replaced.
      expect(harness.refreshes()).toBe(1);
      for (const id of ids) expect(harness.records(await row(id))).toBe(1);
    });

    it('a refusal that arrives after the person reconnected marks nothing and holds nothing', async () => {
      const account = await start();
      const waiting = await newPost(account, new Date(Date.now() + 3_600_000));
      const [before] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const old = JSON.parse(networks.keys!.decrypt(before!.secrets, `social_account_secrets:${account.id}:secrets`)) as Record<string, string>;
      // The person connects again: a new sign-in is stored.
      await reconnect(account.accountId);
      const [after] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const fresh = JSON.parse(networks.keys!.decrypt(after!.secrets, `social_account_secrets:${account.id}:secrets`)) as Record<string, string>;
      // A send that was refused with the old sign-in reports it now.
      expect(await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', { secrets: { ...old, stale: 'yes' }, keys: networks.keys! })).toBe(false);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect((await row(waiting)).status).toBe('scheduled');
      // The same report about the sign-in that is stored does mark it.
      expect(await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', { secrets: fresh, keys: networks.keys! })).toBe(true);
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting' });
      expect((await row(waiting)).status).toBe('on_hold');
    });

    it('a send refused with a sign-in the person has since replaced is tried again, and marks nothing', async () => {
      const account = await start();
      const id = await newPost(account);
      const send = harness.connector.publish.bind(harness.connector);
      let first = true;
      // The first send is refused; while it was on its way, the person reconnected.
      harness.connector.publish = async (...args) => {
        if (!first) return send(...args);
        first = false;
        await reconnect(account.accountId);
        return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: 'refused with the old sign-in' };
      };
      expect(await publishPost(deps, id)).toBe('not_sent');
      expect((await queuedJobs(handle, PUBLISH_QUEUE, id)).at(-1)!.lane).toBe(account.id);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      const post = await row(id);
      expect(post.status).toBe('scheduled');
      // It waits its usual minute, then posts with the new sign-in.
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
      expect(await publishPost(deps, id)).toBe('posted');
      expect(harness.records(await row(id))).toBe(1);
    });

    it('a stored sign-in that can no longer be read puts the post on hold, where the person sees it', async () => {
      const account = await start();
      const id = await newPost(account);
      // The key it was stored under is gone from TOKEN_KEYS.
      const other = { ...networks, keys: readTokenKeys(`other:${Buffer.alloc(32, 9).toString('base64')}`) };
      const lost: PublisherDeps = { ...deps, network: networkRouter(handle.db, other, fallback) };
      expect(await publishPost(lost, id)).toBe('on_hold');
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting' });
      expect(harness.creates()).toBe(0);
    });

    it('puts the post on hold when the network refuses the sign-in for good, with every other scheduled post of the account', async () => {
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      const id = await newPost(account);
      harness.endSignIn();
      expect(await publishPost(deps, id)).toBe('on_hold');
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem: 'needs_reconnecting' });
      expect(harness.records(await row(id))).toBe(0);
      const tries = await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id));
      expect(tries).toHaveLength(1);
      expect(tries[0]).toMatchObject({ phase: 'done', outcome: 'auth' });
      // A post that comes due while the account needs reconnecting calls nobody.
      const creates = harness.creates();
      const due = await newPost(account);
      expect(await publishPost(deps, due)).toBe('on_hold');
      expect(harness.creates()).toBe(creates);
    });

    it('waits until the time the network named when it is limited, and sends nothing before it', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('limited');
      expect(await publishPost(deps, id)).toBe('limited');
      const post = await row(id);
      expect(post).toMatchObject({ status: 'scheduled', problem: 'limited' });
      // Never sooner than a minute: Bluesky names its own time (10 minutes in the stand-in), LinkedIn names none and
      // its limit resets at 00:01 UTC, which near midnight is only a minute or two away (a run at 23:56 UTC failed on 5).
      expect(post.notBefore!.getTime()).toBeGreaterThan(Date.now() + 60_000);
      // The claim refuses it until then: no second create.
      expect(await publishPost(deps, id)).toBe('skipped');
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
      const jobs = await queuedJobs(handle, PUBLISH_QUEUE, id);
      expect(jobs.at(-1)!.startAfter.getTime()).toBeGreaterThan(Date.now() + 60_000);
      // In the social account's own lane.
      expect(jobs.at(-1)!.lane).toBe(account.id);
    });

    it('fails a post the network refuses, with our own reason, and does not try again', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('refused');
      expect(await publishPost(deps, id)).toBe('failed');
      const post = await row(id);
      expect(post).toMatchObject({ status: 'failed', problem: 'refused' });
      expect(await publishPost(deps, id)).toBe('skipped');
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
    });

    it('puts the post on hold when the network says the account cannot post', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('takedown');
      expect(await publishPost(deps, id)).toBe('on_hold');
      // LinkedIn and Telegram answer one refusal for both (403; on Telegram, the bot removed from the channel):
      // signing in again is the way out either way.
      const problem = harness.network === 'linkedin' || harness.network === 'telegram' ? 'needs_reconnecting' : 'account_cannot_post';
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem });
    });

    it('sends nothing for a disconnected account: its posts are on hold, and reconnecting schedules the ones still ahead', async () => {
      const account = await start();
      const ahead = await newPost(account, new Date(Date.now() + 3_600_000));
      const passed = await newPost(account, new Date(Date.now() + 1_500));
      expect(await disconnect(handle.db, networks, account.accountId, account.id)).toEqual({ kind: 'done', onHold: 2 });
      expect(await row(ahead)).toMatchObject({ status: 'on_hold', problem: 'disconnected' });
      expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id))).toHaveLength(0);
      // A job that was already on its way finds nothing to claim.
      expect(await publishPost(deps, ahead)).toBe('skipped');
      await new Promise((resolve) => setTimeout(resolve, 1_600));
      const again = await reconnect(account.accountId);
      expect(again).toMatchObject({ kind: 'connected', scheduledAgain: 1, stillOnHold: 1 });
      if (again.kind !== 'connected') return;
      // The same row, not a second one.
      expect(again.row.id).toBe(account.id);
      expect(await row(ahead)).toMatchObject({ status: 'scheduled', problem: null });
      // Its time passed while the account was disconnected: it waits for the person, and is never posted late unasked.
      expect(await row(passed)).toMatchObject({ status: 'on_hold' });
      expect(await publishPost(deps, passed)).toBe('skipped');
      expect((await queuedJobs(handle, PUBLISH_QUEUE, ahead)).length).toBeGreaterThan(0);
      expect(harness.creates()).toBe(0);
    });

    it('a disconnect and a claim never both win: the post is posted once or on hold, never both', async () => {
      for (let round = 0; round < 5; round += 1) {
        const account = await start();
        const id = await newPost(account);
        const [, result] = await Promise.all([disconnect(handle.db, networks, account.accountId, account.id), publishPost(deps, id)]);
        const post = await row(id);
        expect(['posted', 'on_hold']).toContain(post.status);
        expect(result === 'posted' ? post.status : 'on_hold').toBe(post.status);
        expect(harness.records(post)).toBe(post.status === 'posted' ? 1 : 0);
      }
    });

    it('never sends a post again that an earlier try already posted', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('lost_reply');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      // Something puts the post back to scheduled without a check (it should never happen; if it does, no second post).
      await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, id));
      const result = await publishPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(result).toBe('posted');
        expect(harness.creates()).toBe(1);
        expect(harness.records(post)).toBe(1);
      }
      // A network that cannot check has no way to know: such a post is never put back to scheduled by Builtiz
      // itself (it stays Checking for the person), so this made-up case proves nothing for it.
      // Every try used one key.
      expect(post.postKey).toBeTruthy();
    });

    it('a sign-in past its end date sends nothing: the account needs reconnecting and its posts wait', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      expect(account.signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      const id = await newPost(account);
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      expect(await publishPost(deps, id)).toBe('on_hold');
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting' });
      expect(harness.creates()).toBe(0);
      // Signing in again sets a new end date, and the post still ahead is scheduled.
      const again = await reconnect(account.accountId);
      expect(again).toMatchObject({ kind: 'connected', scheduledAgain: 1 });
      expect((await social(account.id)).signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
      expect(await row(later)).toMatchObject({ status: 'scheduled' });
    });

    it('the worker ends a lapsed sign-in before its posts come due, and never tries to renew it', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      // Not renewed for 40 days: a network Builtiz renews would be renewed now. This one is left alone.
      await handle.db.update(socialAccountSecrets).set({ renewedAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(socialAccountSecrets.socialAccountId, account.id));
      expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0 });
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect(await endLapsedSignIns(handle.db, networks)).toBe(0);
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      expect(await endLapsedSignIns(handle.db, networks)).toBe(1);
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold' });
      expect(await endLapsedSignIns(handle.db, networks)).toBe(0);
      expect(harness.creates()).toBe(0);
    });

    it('a sweep that read a lapsed sign-in leaves alone a reconnect that came first', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      // The sweep read the account as lapsed; then the person reconnected, with a new end date; then the sweep acts.
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      await reconnect(account.accountId);
      await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', undefined, undefined, true);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect(await row(later)).toMatchObject({ status: 'scheduled' });
    });

    it('keeps one key for a post across tries', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('limited');
      await publishPost(deps, id);
      const first = (await row(id)).postKey;
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
      expect(await publishPost(deps, id)).toBe('posted');
      // A network that names each post itself gives the second try a key of its own, once it said the first is
      // not there; every other network keeps Builtiz's one key.
      if (harness.networkKey) expect((await row(id)).postKey).not.toBe(first);
      else expect((await row(id)).postKey).toBe(first);
      expect(harness.records(await row(id))).toBe(1);
    });
  });
}
