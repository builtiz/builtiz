import { createHash } from 'node:crypto';
import { connectors as realConnectors } from '@builtiz/connectors';
import { startYoutubeStandIn, type YoutubeStandIn } from '@builtiz/connectors/testing';
import { accounts, socialAccounts, socialAccountSecrets, type DbHandle, type SocialAccountRow } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { disconnect, forgetOldProfiles, renewQuietSignIns, saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { freshDb, TEST_TOKEN_KEYS, testDatabaseUrl } from './helpers.js';

/**
 * What Builtiz keeps of a YouTube channel, held to YouTube's Developer Policies (read 14 Dec 2026): other Authorized
 * Data "for no longer than 30 calendar days", then deleted or refreshed (III.E.4), and deleted "within 7 calendar days"
 * of a revoke in the app, or 30 of a revoke at Google (III.D.2). The channel's name, handle and picture are read again at
 * each renewal, deleted at once on Disconnect, and deleted by the worker once 30 days old. Its ID stays with its posts.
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

  async function connect(accountId: string): Promise<SocialAccountRow> {
    const connector = networks.connectors.youtube;
    const verifier = 'youtube-verifier-0123456789-0123456789-0123456789';
    const page = await fetch(connector.signInAddress!({ state: 'youtube-state-0123456789', returnTo, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const connection = await connector.finishConnect!({ code, returnTo, codeVerifier: verifier }, networks.base);
    const saved = await saveConnection(handle.db, queue, networks, accountId, 'youtube', connection);
    if (saved.kind !== 'connected') throw new Error(`connect answered ${saved.kind}`);
    return saved.row;
  }

  beforeEach(async () => {
    await handle.db.delete(socialAccounts);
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
    expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 1, ended: 0 });
    const renewed = await row();
    expect(renewed).toMatchObject({ name: 'Builder ships daily', handle: 'shipsdaily' });
    expect(Date.now() - renewed.profileReadAt.getTime()).toBeLessThan(60_000);
    expect(await forgetOldProfiles(handle.db)).toBe(0);
  });

  it('are deleted at once on Disconnect; the ID stays, and connecting the same channel again reads them anew', async () => {
    expect(await disconnect(handle.db, networks, social.accountId, social.id)).toMatchObject({ kind: 'done' });
    const gone = await row();
    expect(gone).toMatchObject({ status: 'disconnected', name: '', handle: '', avatarUrl: null, networkAccountId: channel.id });
    expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, social.id))).toEqual([]);
    const again = await connect(social.accountId);
    expect(again.id).toBe(social.id);
    expect(await row()).toMatchObject({ status: 'connected', name: 'Builder ships', handle: 'builderships' });
  });

  it('are deleted by the worker once 30 days old, as after a removal at Google; never sooner, and never on another network', async () => {
    // Removed at Google: the renewal is refused, the account waits for a reconnect, and nothing reads the channel again.
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting', problem: 'needs_reconnecting', profileReadAt: sql`now() - interval '29 days 23 hours'` }).where(eq(socialAccounts.id, social.id));
    const [bluesky] = await handle.db
      .insert(socialAccounts)
      .values({ accountId: social.accountId, network: 'bluesky', networkAccountId: 'did:plc:old', handle: 'old.bsky.social', name: 'Old', profileReadAt: sql`now() - interval '400 days'` })
      .returning();
    expect(await forgetOldProfiles(handle.db)).toBe(0);
    expect((await row()).name).toBe('Builder ships');

    await handle.db.update(socialAccounts).set({ profileReadAt: sql`now() - interval '30 days 1 minute'` }).where(eq(socialAccounts.id, social.id));
    expect(await forgetOldProfiles(handle.db)).toBe(1);
    expect(await row()).toMatchObject({ name: '', handle: '', avatarUrl: null, networkAccountId: channel.id });
    expect(await row(bluesky!.id)).toMatchObject({ name: 'Old', handle: 'old.bsky.social' });
    // Nothing left to clear: the next run changes nothing.
    expect(await forgetOldProfiles(handle.db)).toBe(0);
  });
});
