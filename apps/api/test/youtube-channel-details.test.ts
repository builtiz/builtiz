import { createHash } from 'node:crypto';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startYoutubeStandIn, type YoutubeStandIn } from '@builtiz/connectors/testing';
import { accounts, socialAccounts, socialAccountSecrets, type DbHandle, type SocialAccountRow } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Billing, PlanInForce } from '../src/billing/plans.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { newTokenKey, readTokenKeys } from '../src/networks/secrets.js';
import { disconnect, forgetOldProfiles, forgottenId, renewQuietSignIns, saveConnection, signOutAtNetwork, type Networks } from '../src/networks/social-accounts.js';
import { freshDb, startedWith, TEST_TOKEN_KEYS, testDatabaseUrl } from './helpers.js';

/**
 * What Builtiz keeps of a YouTube channel, held to YouTube's Developer Policies (read 14 Dec 2026): other Authorized
 * Data "for no longer than 30 calendar days", then deleted or refreshed (III.E.4), and deleted "within 7 calendar days"
 * of a revoke in the app, or 30 of a revoke at Google (III.D.2). The channel's name, handle and picture are read again at
 * each renewal, deleted at once on Disconnect, and deleted by the worker once 30 days old. Its ID is then kept only as a
 * code only Builtiz's keys can make (`forgottenId`), so connecting the same channel again finds the posts that wait for it.
 */

const returnTo = 'https://app.builtiz.test/api/social-accounts/youtube/return';

describe("a YouTube channel's name and picture", () => {
  let handle: DbHandle;
  let queue: Queue;
  let yt: YoutubeStandIn;
  let networks: Networks;
  let channel: ReturnType<YoutubeStandIn['addChannel']>;
  let social: SocialAccountRow;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  });
  afterAll(async () => {
    await queue.stop();
    await handle.pool.end();
  });

  async function finishSignIn() {
    const connector = networks.connectors.youtube;
    const verifier = 'youtube-verifier-0123456789-0123456789-0123456789';
    const page = await fetch(connector.signInAddress!({ state: 'youtube-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    return connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, networks.base);
  }

  async function connect(accountId: string, reconnecting?: SocialAccountRow): Promise<SocialAccountRow> {
    const connection = await finishSignIn();
    const saved = await saveConnection(handle.db, queue, networks, accountId, 'youtube', connection, reconnecting);
    if (saved.kind !== 'connected') throw new Error(`connect answered ${saved.kind}`);
    return saved.row;
  }

  beforeEach(async () => {
    await handle.db.delete(socialAccounts);
    await startedWith(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
    yt = await startYoutubeStandIn();
    channel = yt.addChannel('Builder ships');
    yt.signInAs(channel.id);
    const youtube = realConnectors({ youtube: { clientId: yt.clientId, clientSecret: yt.clientSecret, authUrl: yt.url, tokenUrl: yt.url, apiUrl: yt.url } }).youtube;
    networks = {
      keys: readTokenKeys(TEST_TOKEN_KEYS),
      offered: ['youtube'],
      connectors: { ...realConnectors(), youtube },
      base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
    };
    const [account] = await handle.db.insert(accounts).values({}).returning();
    social = await connect(account!.id);
  });
  afterEach(async () => {
    await yt.close();
  });

  const row = async (id = social.id) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;

  it('are read at connect, with the time they were read', async () => {
    const connected = await row();
    expect(connected).toMatchObject({ name: 'Builder ships', handle: 'builderships', avatarUrl: `https://yt3.example/${channel.id}.jpg` });
    expect(Date.now() - connected.profileReadAt.getTime()).toBeLessThan(60_000);
  });

  it('are read again at a renewal, so a new name shows and the clock starts again', async () => {
    channel.title = 'Builder ships daily';
    channel.customUrl = '@shipsdaily';
    // Not renewed for 26 days: the worker renews it quietly (under 30, so the details never reach 30 days unread).
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '26 days'` }).where(eq(socialAccountSecrets.socialAccountId, social.id));
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '26 days'` }).where(eq(socialAccounts.id, social.id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    const renewed = await row();
    expect(renewed).toMatchObject({ name: 'Builder ships daily', handle: 'shipsdaily' });
    expect(Date.now() - renewed.profileReadAt.getTime()).toBeLessThan(60_000);
    expect(await forgetOldProfiles(handle.db, networks)).toBe(0);
  });

  it('stay on the original account and require reconnection when a renewal names another channel', async () => {
    const other = yt.addChannel('Someone else');
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '26 days'` }).where(eq(socialAccountSecrets.socialAccountId, social.id));
    const before = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id));
    yt.nextChannels({ as: other.id });
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 1, unread: 0 });
    expect(await row()).toMatchObject({ name: 'Builder ships', handle: 'builderships', networkAccountId: channel.id, status: 'needs_reconnecting' });
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual(before);
  });

  it('keeps prior details and still renews when the channel read hits a quota', async () => {
    channel.title = 'Builder ships daily';
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '26 days'` }).where(eq(socialAccountSecrets.socialAccountId, social.id));
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '26 days'` }).where(eq(socialAccounts.id, social.id));
    yt.nextChannels('quota');
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    const kept = await row();
    expect(kept.name).toBe('Builder ships');
    expect(Date.now() - kept.profileReadAt.getTime()).toBeGreaterThan(25 * 86_400_000);
    const [secrets] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id));
    expect(Date.now() - secrets!.renewedAt.getTime()).toBeLessThan(60_000);
  });

  it('are deleted at once on Disconnect, with the sign-in and the ID; connecting the same channel again finds the same account', async () => {
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toMatchObject({ kind: 'done' });
    const gone = await row();
    expect(gone).toMatchObject({ status: 'disconnected', name: '', handle: '', avatarUrl: null, networkAccountId: forgottenId(networks.keys!, social.accountId, channel.id) });
    expect(gone.networkAccountId).not.toContain(channel.id);
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual([]);
    const again = await connect(social.accountId);
    expect(again.id).toBe(social.id);
    expect(await row()).toMatchObject({ status: 'connected', name: 'Builder ships', handle: 'builderships', networkAccountId: channel.id });
  });

  it('keeps the forgotten channel private when an earlier generic Connect finishes after Disconnect', async () => {
    const connection = await finishSignIn();
    await disconnect(handle.db, networks, social.accountId, social.id);
    const gone = await row();
    const startedAt = new Date(gone.disconnectedAt!.getTime() - 1);
    const result = await saveConnection(handle.db, queue, networks, social.accountId, 'youtube', connection, undefined, { id: null, startedAt });
    expect(result).toEqual({ kind: 'unavailable', problem: 'connection_changed' });
    expect(await row()).toEqual(gone);
    expect(gone.networkAccountId).toBe(forgottenId(networks.keys!, social.accountId, channel.id));
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual([]);
    expect((await connect(social.accountId)).id).toBe(social.id);
  });

  it('are ended at Google even when its revoke fails twice: Disconnect asks again before giving up', async () => {
    yt.nextRevokes(503, 502);
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toMatchObject({ kind: 'done' });
    // Asked three times: the third ended the token at Google, which no longer knows it.
    expect(yt.revokes).toBe(3);
    expect(yt.knowsToken()).toBe(false);
  });

  it("are not asked again after Google's firm refusal, which is reported as not ended; a busy Google is asked again", async () => {
    const stored = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id));
    for (const status of [400, 401, 403]) {
      const asked = yt.revokes;
      yt.nextRevokes(status);
      expect(await signOutAtNetwork(handle.db, networks, (await row())!, stored[0]!.secrets)).toBe(false);
      expect(yt.revokes - asked).toBe(1);
    }
    const asked = yt.revokes;
    yt.nextRevokes(429);
    expect(await signOutAtNetwork(handle.db, networks, (await row())!, stored[0]!.secrets)).toBe(true);
    expect(yt.revokes - asked).toBe(2);
  });

  it('say in the Disconnect answer when Google did not end the access, so the screen can point to its page', async () => {
    yt.nextRevokes(403);
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toEqual({ kind: 'done', onHold: 0, accessEnded: false });
  });

  it('count a token Google already revoked as ended, asked once', async () => {
    const stored = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id));
    yt.revokeAll();
    expect(await signOutAtNetwork(handle.db, networks, (await row())!, stored[0]!.secrets)).toBe(true);
    expect(yt.revokes).toBe(1);
  });

  it('keep Disconnect waiting on Google 5 seconds at most, however long Google stays silent', async () => {
    yt.nextRevokes(0, 0, 0);
    const started = Date.now();
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toMatchObject({ kind: 'done' });
    expect(Date.now() - started).toBeLessThan(7_000);
    // Silent for the whole 5 seconds: asked once, as no time is left for another.
    expect(yt.revokes).toBe(1);
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual([]);
  }, 30_000);

  it("keep the ID as a code only Builtiz's keys make, which still matches after the keys change", async () => {
    await disconnect(handle.db, networks, social.accountId, social.id);
    const kept = (await row()).networkAccountId;
    // Channel IDs are public: a plain hash of the account and the ID could be matched by anyone holding the table.
    expect(kept).not.toBe(`forgotten:${createHash('sha256').update(`${social.accountId}:${channel.id}`).digest('hex')}`);
    expect(kept).not.toContain(createHash('sha256').update(`${social.accountId}:${channel.id}`).digest('hex'));
    // A new key comes first (TOKEN_KEYS rotated, the old one still held): the channel connected again is still found.
    networks = { ...networks, keys: readTokenKeys(`${newTokenKey()},${TEST_TOKEN_KEYS}`) };
    await startedWith(handle.db, networks.keys);
    const again = await connect(social.accountId, await row());
    expect(again.id).toBe(social.id);
    expect(await row()).toMatchObject({ status: 'connected', networkAccountId: channel.id });
  });

  it('are renewed quietly once 25 days old even when the sign-in was renewed since, at most once a day', async () => {
    // The channel read failed at the last renewals: the sign-in is fresh (2 days), the details are 26 days old.
    await handle.db.update(socialAccountSecrets).set({ renewedAt: sql`now() - interval '2 days'` }).where(eq(socialAccountSecrets.socialAccountId, social.id));
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '26 days'` }).where(eq(socialAccounts.id, social.id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0, unread: 0 });
    expect(Date.now() - (await row()).profileReadAt.getTime()).toBeLessThan(60_000);
    // Renewed under a day ago: not tried again on every sweep, even while the details stay old.
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '26 days'` }).where(eq(socialAccounts.id, social.id));
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 0 });
  });

  it('are deleted by the worker once 30 days old, as after a removal at Google; never sooner, and never on another network', async () => {
    // Removed at Google: the renewal is refused, the account waits for a reconnect, and nothing reads the channel again.
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting', profileReadAt: sql`now() - interval '29 days 23 hours'` }).where(eq(socialAccounts.id, social.id));
    const [bluesky] = await handle.db
      .insert(socialAccounts)
      .values({ accountId: social.accountId, network: 'bluesky', networkAccountId: 'did:plc:old', handle: 'old.bsky.social', name: 'Old', profileReadAt: sql`now() - interval '400 days'` })
      .returning();
    expect(await forgetOldProfiles(handle.db, networks)).toBe(0);
    expect((await row()).name).toBe('Builder ships');

    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '30 days 1 minute'` }).where(eq(socialAccounts.id, social.id));
    expect(await forgetOldProfiles(handle.db, networks)).toBe(1);
    // Everything Builtiz kept from YouTube goes: the details, the sign-in and its uploads list, and the ID (as a code).
    expect(await row()).toMatchObject({ name: '', handle: '', avatarUrl: null, networkAccountId: forgottenId(networks.keys!, social.accountId, channel.id) });
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual([]);
    expect(await row(bluesky!.id)).toMatchObject({ name: 'Old', handle: 'old.bsky.social', networkAccountId: 'did:plc:old' });
    // Nothing left to clear: the next run changes nothing.
    expect(await forgetOldProfiles(handle.db, networks)).toBe(0);
    // Reconnecting it (the account's own Reconnect) finds the same account and its ID again.
    const back = await connect(social.accountId, await row());
    expect(back.id).toBe(social.id);
    expect(await row()).toMatchObject({ status: 'connected', name: 'Builder ships', networkAccountId: channel.id });
  });

  it('are found by a reconnect that races a Disconnect coding the ID: one account, never two', async () => {
    // A Disconnect holds the account's row, its ID already coded, while the reconnect starts.
    const client = await handle.pool.connect();
    try {
      const holder = (await client.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await client.query('begin');
      await client.query(`update social_accounts set status = 'disconnected', network_account_id = $1, name = '' where id = $2`, [forgottenId(networks.keys!, social.accountId, channel.id), social.id]);
      const reconnect = connect(social.accountId);
      // Commit only once the reconnect waits on the held row, so the race is sure to happen.
      for (let tries = 0; ; tries += 1) {
        const { rows } = await handle.pool.query(`select count(*)::int as waiting from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [holder]);
        if (rows[0].waiting > 0) break;
        if (tries > 500) throw new Error('the reconnect never waited on the held row');
        await new Promise((done) => setTimeout(done, 20));
      }
      await client.query('commit');
      expect((await reconnect).id).toBe(social.id);
    } finally {
      client.release();
    }
    const rows = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, social.accountId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'connected', networkAccountId: channel.id });
  });

  it('keep their code when a reconnect is refused by the plan, so the raw ID is never left behind', async () => {
    await disconnect(handle.db, networks, social.accountId, social.id);
    const code = (await row()).networkAccountId;
    // Another channel takes the plan's one YouTube account.
    const other = yt.addChannel('Other channel');
    yt.signInAs(other.id);
    await connect(social.accountId);
    yt.signInAs(channel.id);
    const plan = { name: 'free', limits: { socialAccountsPerNetwork: 1, xPostsPerMonth: 0 }, monthFrom: new Date() } as unknown as PlanInForce;
    networks = { ...networks, billing: { mode: 'live', accounts: null, planOf: async () => plan } as Billing };
    await expect(connect(social.accountId)).rejects.toThrow('connect answered refused');
    expect(await row()).toMatchObject({ status: 'disconnected', networkAccountId: code });
  });

  it('give a channel whose code another account of the person already holds a code nothing matches, and still disconnect', async () => {
    const code = forgottenId(networks.keys!, social.accountId, channel.id);
    await handle.db.insert(socialAccounts).values({ accountId: social.accountId, network: 'youtube', networkAccountId: code, handle: '', name: '', status: 'disconnected' });
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toMatchObject({ kind: 'done' });
    const kept = (await row()).networkAccountId;
    expect(kept.startsWith('forgotten:')).toBe(true);
    expect(kept).not.toBe(code);
    expect(kept).not.toContain(channel.id);
  });

  it('are ended at Google by the worker when it deletes a sign-in, not only deleted at Builtiz', async () => {
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting', profileReadAt: sql`now() - interval '31 days'` }).where(eq(socialAccounts.id, social.id));
    expect(await forgetOldProfiles(handle.db, networks)).toBe(1);
    expect(yt.revokes).toBe(1);
    expect(yt.knowsToken()).toBe(false);
  });

  it('are forgotten by the worker at once for a channel disconnected before this rule, whatever its age', async () => {
    await handle.db.update(socialAccounts).set({ status: 'disconnected', disconnectedAt: sql`now()` }).where(eq(socialAccounts.id, social.id));
    expect(await forgetOldProfiles(handle.db, networks)).toBe(1);
    expect(await row()).toMatchObject({ name: '', handle: '', avatarUrl: null, networkAccountId: forgottenId(networks.keys!, social.accountId, channel.id) });
  });

  it('keep the details of a connected channel when only they are old, and its sign-in, which it still posts with', async () => {
    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '31 days'` }).where(eq(socialAccounts.id, social.id));
    expect(await forgetOldProfiles(handle.db, networks)).toBe(1);
    expect(await row()).toMatchObject({ status: 'connected', name: '', networkAccountId: channel.id });
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toHaveLength(1);
  });
});
