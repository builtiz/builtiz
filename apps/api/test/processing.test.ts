import { connectors as realConnectors, RULES } from '@builtiz/connectors';
import { FakeConnector } from '@builtiz/connectors/testing';
import { accounts, heldNetworks, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, claimPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, seedPost, testDatabaseUrl, TEST_TOKEN_KEYS } from './helpers.js';

/**
 * A network that takes a post and finishes it later (TikTok downloads, processes and moderates a video): its create
 * answers `processing` with its own name for the post, the post is Checking under that name, and the check settles
 * it. Never a second create: TikTok takes no key against one (docs/research/2026-12-14-yt-tiktok-ig/tiktok.md, 5).
 * Also a choice the network no longer allows, found before anything is sent: on hold for the person (`held`).
 */

let handle: DbHandle;
let queue: Queue;
let deps: PublisherDeps;
let fake: FakeConnector;
let routed: Networks;

async function connected() {
  // TikTok's own word on its refusals: they come before it writes anything.
  fake = new FakeConnector('exact', { processing: true, refusesBeforeWriting: RULES.tiktok.refusesBeforeWriting === true });
  routed = {
    keys: readTokenKeys(TEST_TOKEN_KEYS),
    offered: ['bluesky'],
    connectors: { ...realConnectors(), bluesky: fake },
    base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
  };
  deps = { db: handle.db, network: networkRouter(handle.db, routed, new FakeNetwork()), queue };
  const [account] = await handle.db.insert(accounts).values({}).returning();
  const result = await saveConnection(handle.db, queue, routed, account!.id, 'bluesky', await fake.connect({ handle: 'fake.test' }));
  if (result.kind !== 'connected') throw new Error(result.kind);
  return result.row;
}

const due = (row: { id: string; accountId: string }) => seedPost(handle, { text: `words ${Math.random()}`, publishAt: new Date(Date.now() - 1_000), accountId: row.accountId, socialAccountId: row.id, network: 'bluesky' });
const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
const tries = (id: string) => handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id)).orderBy(asc(publishAttempts.claimedAt));
const checksQueued = async (id: string) => {
  const { rows } = await handle.pool.query(`select count(*)::int as n from pgboss.job where name = 'check-post' and data->>'postId' = $1`, [id]);
  return (rows[0] as { n: number }).n;
};

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

describe('a post the network is still finishing', () => {
  it('is Checking under the name the network gave it, saved in the same write, with a check queued', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    const after = await read(post.id);
    expect(after).toMatchObject({ status: 'unconfirmed', postKey: 'net-1', problem: null });
    expect(await checksQueued(post.id)).toBeGreaterThan(0);
    expect(fake.creates).toBe(1);
  });

  it('stays Checking while the network is finishing it, and is read again soon', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    await publishPost(deps, post.id);
    await handle.pool.query(`delete from pgboss.job where data->>'postId' = $1`, [post.id]);
    expect(await checkPost(deps, post.id)).toBe('pending');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: null });
    // Its own check, not the hourly sweep: the network said "a few minutes".
    expect(await checksQueued(post.id)).toBe(1);
  });

  it('is Posted with no link when the network gives no address for it', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    await publishPost(deps, post.id);
    fake.finishing.set('net-1', 'done_unnamed');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(await read(post.id)).toMatchObject({ status: 'posted', externalId: 'fake:net-1', url: null });
  });

  it('is Posted once the network says it is up, and the network was asked to make it once', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    await publishPost(deps, post.id);
    await checkPost(deps, post.id);
    fake.finishing.set('net-1', 'done');
    expect(await checkPost(deps, post.id)).toBe('posted');
    expect(await read(post.id)).toMatchObject({ status: 'posted', externalId: 'fake:net-1' });
    expect(fake.creates).toBe(1);
    expect(fake.finished).toBe(1);
  });

  it('is failed with the network\'s reason when it says nothing was posted', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    await publishPost(deps, post.id);
    fake.finishing.set('net-1', { failed: 'fetch_failed', detail: 'video_pull_failed' });
    expect(await checkPost(deps, post.id)).toBe('failed');
    expect(await read(post.id)).toMatchObject({ status: 'failed', problem: 'fetch_failed' });
    expect(fake.creates).toBe(1);
  });

  it('a lost answer leaves no name to read: the person is asked, and nothing is sent again', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing_lost');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    await checkPost(deps, post.id);
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    // Nothing the engine does on its own sends it again.
    await sweep(deps);
    expect(await publishPost(deps, post.id)).toBe('skipped');
    expect(fake.creates).toBe(1);
  });

  it('a worker stopped between the create and its record leaves the post with Builtiz\'s own key: the person is asked', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('processing');
    // The create went out; the worker died before the outcome was written.
    const claimed = await claimPost(deps, post.id);
    if (typeof claimed === 'string') throw new Error(claimed);
    const prepared = await deps.network.prepare!(claimed.post);
    await handle.db.update(publishAttempts).set({ phase: 'sending', armedAt: sql`now() - interval '20 minutes'` }).where(eq(publishAttempts.id, claimed.attemptId));
    await expect(deps.network.publish(claimed.post, undefined, prepared)).rejects.toThrow();
    await sweep(deps);
    expect((await read(post.id)).status).toBe('unconfirmed');
    await checkPost(deps, post.id);
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(fake.creates).toBe(1);
  });
});

describe('a choice the network no longer allows', () => {
  it('holds the post before anything is sent, and leaves the account connected', async () => {
    const row = await connected();
    const post = await due(row);
    fake.nextPrepare('choice_changed');
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(await read(post.id)).toMatchObject({ status: 'on_hold', problem: 'network_choice_changed' });
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, row.id));
    expect(account!.status).toBe('connected');
    expect(fake.creates).toBe(0);
    expect((await tries(post.id)).every((one) => one.armedAt === null)).toBe(true);
  });
});

describe('a choice the create itself refuses, before writing (review, 14 Dec)', () => {
  it('holds the post, never marks the account, and Schedule again sends it without asking', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('choice_refused');
    expect(await publishPost(deps, post.id)).toBe('on_hold');
    expect(await read(post.id)).toMatchObject({ status: 'on_hold', problem: 'network_choice_changed' });
    const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, row.id));
    expect(account!.status).toBe('connected');
    // Schedule again: a new post with the same draft, after the person fixed the choice. It is sent, not read for.
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, post.id));
    const [again] = await handle.db.insert(posts).values({ accountId: post.accountId, draftId: post.draftId, socialAccountId: row.id, network: 'bluesky', text: post.text, publishAt: new Date(Date.now() - 1_000) }).returning();
    fake.next('processing');
    expect(await publishPost(deps, again!.id)).toBe('unconfirmed');
    expect(fake.creates).toBe(2);
  });
});

describe('a reconnect counts the posts that need a new time (review, 14 Dec)', () => {
  it('leaves out a post held until the person changes it, which a new time alone would not send', async () => {
    const row = await connected();
    const past = new Date(Date.now() - 3_600_000);
    for (const problem of ['network_choice_changed', 'video_too_long', 'account_not_private', 'cannot_post_now', null] as const) {
      await seedPost(handle, { text: `held ${problem}`, publishAt: past, accountId: row.accountId, socialAccountId: row.id, network: 'bluesky', status: 'on_hold', problem });
    }
    const again = await saveConnection(handle.db, queue, routed, row.accountId, 'bluesky', await fake.connect({ handle: 'fake.test' }));
    if (again.kind !== 'connected') throw new Error(again.kind);
    // TikTok's day used up, and a plain hold: a new time sends them. The other three wait for a change to the post.
    expect(again.stillOnHold).toBe(2);
  });
});

describe('a network held for Builtiz, then taking a post to finish later (review, 14 Dec)', () => {
  it('is no longer held once the network takes a post', async () => {
    const row = await connected();
    await handle.db.insert(heldNetworks).values({ network: 'bluesky', retryAt: new Date(Date.now() - 1_000), detail: 'reached_active_user_cap' });
    const post = await due(row);
    fake.next('processing');
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await handle.db.select().from(heldNetworks)).toHaveLength(0);
  });
});

describe('a refusal from the network that finishes posts later (TikTok: every refusal comes before it writes)', () => {
  it('a create that waited for a limit is sent again, never asked of the person', async () => {
    const row = await connected();
    const post = await due(row);
    fake.next('limited', 'processing');
    expect(await publishPost(deps, post.id)).toBe('limited');
    await handle.db.update(posts).set({ notBefore: null, publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, post.id));
    expect(await publishPost(deps, post.id)).toBe('unconfirmed');
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', postKey: expect.stringMatching(/^net-/), problem: null });
  });

  it('a post the network refused and the person schedules again goes out, never asked of the person', async () => {
    const row = await connected();
    const first = await due(row);
    fake.next('refused');
    expect(await publishPost(deps, first.id)).toBe('failed');
    // Schedule again: the failed post is set aside, and a new one of the same draft and account takes its place.
    await handle.db.update(posts).set({ status: 'canceled', canceledAt: new Date() }).where(eq(posts.id, first.id));
    const [again] = await handle.db.insert(posts).values({ accountId: first.accountId, draftId: first.draftId, socialAccountId: row.id, network: 'bluesky', text: first.text, publishAt: new Date(Date.now() - 1_000) }).returning();
    fake.next('processing');
    expect(await publishPost(deps, again!.id)).toBe('unconfirmed');
    expect(await read(again!.id)).toMatchObject({ status: 'unconfirmed', problem: null });
  });
});
