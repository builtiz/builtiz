import { connectors as realConnectors } from '@builtiz/connectors';
import { FakeConnector } from '@builtiz/connectors/testing';
import { accounts, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { CHECK_QUEUE, createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { releasePlanHolds, saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { postAsPlanned } from '../src/posts.js';
import { checkPost, claimPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { emailRestored, restoreEmail, restoredAccounts, settleRestore, WorkerRunning } from '../src/restore-settle.js';
import { memoryMailer } from '../src/sign-in/mailer.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, queuedJobs, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * The settle step of a restore (docs/backup-and-restore.md; Register 13 Dec 2026, 17). A backup is a moment in the
 * past: a post the copy shows as waiting may have gone out after it, and anything the person changed after it is gone.
 * After the settle step no post goes out twice, none goes out that the person may have changed, and none is lost.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let fake: FakeConnector;
let routed: Networks;
let deps: PublisherDeps;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name in ('publish-post', 'check-post')`);
  // No worker runs beside these tests: a report left by another test file would make the settle step refuse.
  await handle.pool.query(`delete from job_runs where name = 'worker' or name = 'restore-settle' or name like 'restore-settle:v2:%'`);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

type Place = { id: string; accountId: string };

/** A connected social account on a made-up network, for an account of its own or the one named. */
async function connected(connector: FakeConnector, accountId?: string): Promise<Place> {
  fake = connector;
  routed = {
    keys: readTokenKeys(TEST_TOKEN_KEYS),
    offered: ['bluesky'],
    connectors: { ...realConnectors(), bluesky: connector },
    base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() },
  };
  deps = { db: handle.db, network: networkRouter(handle.db, routed, new FakeNetwork()), queue };
  const owner = accountId ?? (await handle.db.insert(accounts).values({}).returning())[0]!.id;
  const result = await saveConnection(handle.db, queue, routed, owner, 'bluesky', await connector.connect({ handle: `fake${Math.random()}.test` }));
  if (result.kind !== 'connected') throw new Error(result.kind);
  return result.row;
}

/**
 * A post as the copy holds it: scheduled, with no key and no try, due `minutes` from the database's now (negative: in
 * the past). A post to be claimed at once is made due a second ago, never at "now": `publish_at` keeps
 * milliseconds and Postgres rounds, so a "now" of .7996 is stored as .800, and a claim 0.3 ms later finds the post
 * not yet due (2 of 50 runs of this file did).
 */
async function copied(place: Place, minutes: number, text = `words ${Math.random()}`): Promise<string> {
  const post = await seedPost(handle, { text, publishAt: new Date(), accountId: place.accountId, socialAccountId: place.id, network: 'bluesky' });
  await handle.pool.query(`update posts set publish_at = now() + make_interval(secs => $2) where id = $1`, [post.id, minutes * 60]);
  return post.id;
}

const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
const HOUR = 3_600_000;
/** The backup was made 6 hours ago. */
const backup = new Date(Date.now() - 6 * HOUR);
const backupAt = () => new Date(backup);
const settle = (confirm = true, at = backupAt()) => settleRestore({ db: handle.db, queue }, { backupAt: at, confirm });
/** The network holds these words, posted `minutesAgo` minutes ago, under a key the copy never saw. */
const onNetwork = (text: string, minutesAgo: number) => fake.postedByHand(text, new Date(Date.now() - minutesAgo * 60_000));

describe('posts that were due', () => {
  it('a post due after the backup and sent: found by its words, Posted, and never sent again', async () => {
    const place = await connected(new FakeConnector('exact', { wordsRead: true }));
    const id = await copied(place, -120, 'Shipped after the backup');
    onNetwork('Shipped after the backup', 119);
    const result = await settle();
    expect(result.checking).toEqual({ bluesky: 1 });
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', postKey: null });
    expect((await read(id)).restoredAt).not.toBeNull();
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(1);
    expect(await checkPost(deps, id)).toBe('posted');
    expect(await read(id)).toMatchObject({ status: 'posted', url: expect.stringContaining('https://fake.example/') });
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
  });

  it('on a network that cannot be asked, the person is asked, and nothing is sent', async () => {
    const place = await connected(new FakeConnector('none'));
    const id = await copied(place, -120);
    await settle();
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
  });

  it('a network read by key that has no read by words is never taken to say "not there"', async () => {
    const place = await connected(new FakeConnector('exact'));
    const id = await copied(place, -120);
    await settle();
    expect(await checkPost(deps, id)).toBe('skipped');
    expect(await read(id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
  });

  it('a post the network does not have waits on hold for the person: it is never sent again unasked', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -120);
    await settle();
    expect(await checkPost(deps, id)).toBe('on_hold');
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    await sweep(deps);
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
  });

  it('a post whose words the person changed after the backup, and that went out with them, is not sent with the old words', async () => {
    const place = await connected(new FakeConnector('exact', { wordsRead: true }));
    // The copy holds the words as they were at the backup; the network holds what was posted.
    const id = await copied(place, -120, 'The words at the backup');
    onNetwork('The words after an edit', 119);
    await settle();
    expect(await checkPost(deps, id)).toBe('on_hold');
    await sweep(deps);
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
    expect(fake.posts).toHaveLength(1);
  });

  it('a post due before the backup, still waiting in it, and sent after it: found and Posted', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -8 * 60, 'Late at the backup');
    onNetwork('Late at the backup', 300);
    await settle();
    expect(await checkPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(0);
  });

  it('a post being sent or being checked at the backup is checked, and its open tries are closed', async () => {
    const place = await connected(new FakeConnector('words'));
    const preparing = await copied(place, -400);
    const sending = await copied(place, -400);
    const checking = await copied(place, -400);
    const asked = await copied(place, -400);
    await handle.db.update(posts).set({ status: 'publishing', attempts: 1 }).where(sql`${posts.id} in (${preparing}, ${sending})`);
    await handle.db.insert(publishAttempts).values({ postId: preparing, phase: 'preparing' });
    await handle.db.insert(publishAttempts).values({ postId: sending, phase: 'sending', armedAt: new Date(Date.now() - 400 * 60_000) });
    await handle.db.update(posts).set({ status: 'unconfirmed' }).where(eq(posts.id, checking));
    await handle.db.update(posts).set({ status: 'unconfirmed', problem: 'unclear' }).where(eq(posts.id, asked));
    const result = await settle();
    expect(result.checking).toEqual({ bluesky: 4 });
    for (const id of [preparing, sending, checking]) {
      expect((await read(id)).status, id).toBe('unconfirmed');
      expect(await queuedJobs(handle, CHECK_QUEUE, id), id).toHaveLength(1);
    }
    // One the person was already asked about stays theirs: no read is queued.
    expect(await read(asked)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await queuedJobs(handle, CHECK_QUEUE, asked)).toHaveLength(0);
    const tries = await handle.db.select().from(publishAttempts);
    expect(tries.map((one) => [one.phase, one.outcome])).toEqual([['done', 'unknown'], ['done', 'unknown']]);
    // A try the settle step closed can no longer arm or be taken back to Scheduled by the sweeper.
    await sweep(deps);
    expect((await read(preparing)).status).toBe('unconfirmed');
    // The one that was being sent, and is not on its network: it waits for the person. Its try was armed before the
    // restore, so it is not failed with "Nothing was posted".
    expect(await checkPost(deps, sending)).toBe('on_hold');
    expect(await read(sending)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
  });

  it('a send still at the network when the check held the post: its "posted" answer is kept, and the person is not asked to post it again', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -1 / 60);
    // A worker that should have been stopped has the post at the network while the settle step and its check run.
    let held: unknown;
    let follower = '';
    let earlyClaim: unknown;
    const racing: PublisherDeps = {
      ...deps,
      network: {
        ...deps.network,
        prepare: deps.network.prepare?.bind(deps.network),
        findPost: deps.network.findPost?.bind(deps.network),
        publish: async (...args: Parameters<PublisherDeps['network']['publish']>) => {
          await settle();
          held = await checkPost(deps, id);
          follower = await copied(place, -1 / 60);
          earlyClaim = await claimPost(deps, follower);
          return deps.network.publish(...args);
        },
      },
    };
    await publishPost(racing, id);
    expect(held).toBe('on_hold');
    expect(earlyClaim).toBe('skipped');
    expect(await read(follower)).toMatchObject({ status: 'scheduled', attempts: 0 });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, follower)).toHaveLength(1);
    expect(await claimPost(deps, follower)).toMatchObject({ post: { id: follower } });
    expect(fake.creates).toBe(1);
    expect(await read(id)).toMatchObject({ status: 'posted', problem: null, url: expect.stringContaining('https://fake.example/') });
  });

  it('a try armed in the same millisecond as the restore\'s mark was before it: the post is held, not failed', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -120);
    await settle();
    // The mark is rounded to the millisecond; the try's time, a fraction later inside it, is from before the restore.
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, armed_at, finished_at) select id, 'done', 'unknown', restored_at, restored_at + interval '400 microseconds', restored_at from posts where id = $1`, [id]);
    expect(await checkPost(deps, id)).toBe('on_hold');
  });

  it('two restored posts with the same words, one on the network: the second is never taken for the first', async () => {
    const place = await connected(new FakeConnector('exact', { wordsRead: true }));
    const first = await copied(place, -120, 'Said twice');
    const second = await copied(place, -110, 'Said twice');
    onNetwork('Said twice', 100);
    await settle();
    expect(await checkPost(deps, first)).toBe('posted');
    expect(await checkPost(deps, second)).toBe('skipped');
    expect(await read(second)).toMatchObject({ status: 'unconfirmed', problem: 'unclear', url: null });
    expect(fake.creates).toBe(0);
  });

  it('a post the copy holds on hold, whose time fell after the backup, is checked too: its hold may have ended, and the post gone out, since', async () => {
    const place = await connected(new FakeConnector('words'));
    const went = await copied(place, -120, 'Reconnected and posted after the backup');
    const never = await copied(place, -120);
    const old = await copied(place, -8 * 60);
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(sql`${posts.id} in (${went}, ${never}, ${old})`);
    onNetwork('Reconnected and posted after the backup', 119);
    const result = await settle();
    expect(result.checking).toEqual({ bluesky: 2 });
    expect(await checkPost(deps, went)).toBe('posted');
    expect(await checkPost(deps, never)).toBe('on_hold');
    expect(await read(never)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    // On hold since before the backup: nothing happened to it after the copy was made that the copy does not show.
    expect(await read(old)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting', restoredAt: null });
    expect(fake.creates).toBe(0);
  });

  it('leaves posts that are posted, failed or moved to drafts as they are', async () => {
    const place = await connected(new FakeConnector('words'));
    const ids = { posted: await copied(place, -120), failed: await copied(place, -120), canceled: await copied(place, 60) };
    for (const [status, id] of Object.entries(ids)) await handle.pool.query(`update posts set status = $2 where id = $1`, [id, status]);
    const before = await handle.db.select().from(posts).orderBy(posts.id);
    expect(await settle()).toEqual({ checking: {}, held: {}, accounts: [], alreadySettled: false });
    expect(await handle.db.select().from(posts).orderBy(posts.id)).toEqual(before);
  });

  it('settles the same after a sweep already ran on the copy', async () => {
    const place = await connected(new FakeConnector('words'));
    const preparing = await copied(place, -400);
    await handle.db.update(posts).set({ status: 'publishing', attempts: 1 }).where(eq(posts.id, preparing));
    await handle.pool.query(`insert into publish_attempts (post_id, phase, claimed_at) values ($1, 'preparing', now() - interval '400 minutes')`, [preparing]);
    // The worker was started, paused, before the settle step: its sweeper takes the claim back to Scheduled.
    await sweep({ ...deps, paused: () => true });
    expect((await read(preparing)).status).toBe('scheduled');
    await settle();
    expect((await read(preparing)).status).toBe('unconfirmed');
    expect(await checkPost(deps, preparing)).toBe('on_hold');
    expect(fake.creates).toBe(0);
  });

  it('a later try of a restored post that the network then does not have fails as any other: the hold is for the restore\'s own check', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, 60);
    await settle();
    // The person said "Post as planned", its time came, and the reply was lost without the post being stored.
    await handle.pool.query(`update posts set status = 'scheduled', problem = null, publish_at = now() - interval '1 second' where id = $1`, [id]);
    fake.next('unknown_unsent');
    expect(await publishPost(deps, id)).toBe('unconfirmed');
    expect(await checkPost(deps, id)).toBe('failed');
    expect(await read(id)).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
  });
});

describe('posts still ahead', () => {
  it('never republishes a later post moved forward and already posted after the backup, even when the old job runs twice', async () => {
    const place = await connected(new FakeConnector('words'));
    const text = 'Published earlier after the backup';
    const id = await copied(place, 72 * 60, text);
    const original = (await read(id)).publishAt;
    await queue.schedulePublish(id, place.id, original);
    onNetwork(text, 60);
    await settle();
    expect((await read(id)).publishAt).toEqual(original);
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
    expect(await queuedJobs(handle, CHECK_QUEUE, id)).toHaveLength(0);
    // Simulate the old job reaching its due time. A premature delivery would skip even without the hold.
    await handle.pool.query(`update posts set publish_at = now() - interval '1 second' where id = $1`, [id]);
    await sweep(deps);
    expect(await Promise.all([publishPost(deps, id), publishPost(deps, id)])).toEqual(['skipped', 'skipped']);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused', attempts: 0 });
    expect(fake.creates).toBe(0);
    expect(fake.posts).toHaveLength(1);
  });

  it('holds every future social post, including both sides of the old 24-hour cutoff, even without a network read', async () => {
    const place = await connected(new FakeConnector('none'));
    const ids: string[] = [];
    for (const minutes of [30, 24 * 60 - 1, 24 * 60, 24 * 60 + 2, 30 * 24 * 60]) ids.push(await copied(place, minutes));
    const result = await settle();
    expect(result.held).toEqual({ bluesky: ids.length });
    expect(result.checking).toEqual({});
    for (const id of ids) {
      expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused', restoredAt: expect.any(Date) });
      await handle.pool.query(`update posts set publish_at = now() - interval '1 second' where id = $1`, [id]);
      expect(await claimPost(deps, id)).toBe('skipped');
    }
    expect(fake.creates).toBe(0);
  });

  it('a reconnect of the post\'s own account leaves a post Builtiz paused on hold', async () => {
    const place = await connected(new FakeConnector('words'));
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, place.id));
    const id = await copied(place, 60);
    await settle();
    const result = await saveConnection(handle.db, queue, routed, place.accountId, 'bluesky', { account: { networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: '' }, secrets: { pass: 'new' }, signInEndsAt: null });
    expect(result).toMatchObject({ kind: 'connected', scheduledAgain: 0 });
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
  });

  it('neither reconnection nor plan recovery releases a restored hold, including distant posts', async () => {
    const place = await connected(new FakeConnector('words'));
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, place.id));
    const reconnect = await copied(place, 60);
    const plan = await copied(place, 90);
    const later = await copied(place, 30 * 60);
    const laterPlan = await copied(place, 72 * 60);
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_reconnecting' }).where(sql`${posts.id} in (${reconnect}, ${later})`);
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_plan' }).where(sql`${posts.id} in (${plan}, ${laterPlan})`);
    const result = await settle();
    expect(result.held).toEqual({ bluesky: 4 });
    const saved = await saveConnection(handle.db, queue, routed, place.accountId, 'bluesky', { account: { networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: '' }, secrets: { pass: 'new' }, signInEndsAt: null });
    expect(saved).toMatchObject({ kind: 'connected', scheduledAgain: 0 });
    expect(await releasePlanHolds(handle.db, queue, place.accountId)).toBe(0);
    for (const id of [reconnect, plan, later, laterPlan]) {
      expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
      expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    }
  });
});

describe('the command', () => {
  it('refuses to settle beside a worker that reported in the last 2 minutes, and changes nothing; a dry run still counts', async () => {
    const place = await connected(new FakeConnector('words'));
    const due = await copied(place, -60);
    await handle.pool.query(`insert into job_runs (name, period_seconds, first_run_at, last_run_at) values ('worker', 60, now(), now()) on conflict (name) do update set last_run_at = now()`);
    await expect(settle()).rejects.toBeInstanceOf(WorkerRunning);
    expect(await read(due)).toMatchObject({ status: 'scheduled', restoredAt: null });
    expect((await settle(false)).checking).toEqual({ bluesky: 1 });
    // A report that came back with the copy, from before the backup's time, is not a running worker.
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '7 hours' where name = 'worker'`);
    expect((await settle()).checking).toEqual({ bluesky: 1 });
  });

  it('a copy with nothing to settle is settled too: a second run does not take posts made since for the copy\'s', async () => {
    const place = await connected(new FakeConnector('words'));
    // A dry run leaves no record: the real run after it still settles.
    expect(await settle(false)).toMatchObject({ alreadySettled: false, accounts: [] });
    expect(await settle()).toMatchObject({ alreadySettled: false, accounts: [] });
    const since = await copied(place, 60);
    const again = await settle();
    expect(again.alreadySettled).toBe(true);
    expect(again.settledAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(await read(since)).toMatchObject({ status: 'scheduled', restoredAt: null });
  });

  it('says when a worker reported after the backup\'s time and has stopped since: it ran on the copy before the settle', async () => {
    const place = await connected(new FakeConnector('words'));
    await copied(place, 60);
    expect((await settle(false)).workerRanAt).toBeUndefined();
    await handle.pool.query(`insert into job_runs (name, period_seconds, last_run_at) values ('worker', 30, now() - interval '1 hour')`);
    const result = await settle();
    expect(result.alreadySettled).toBe(false);
    expect(result.workerRanAt!.getTime()).toBeLessThan(Date.now() - 59 * 60_000);
    // A report from before the backup's time came back with the copy: nothing to say.
    await handle.db.execute(sql`truncate table ${posts} cascade`);
    await handle.pool.query(`delete from job_runs where name = 'restore-settle' or name like 'restore-settle:v2:%'`);
    await handle.pool.query(`update job_runs set last_run_at = now() - interval '7 hours' where name = 'worker'`);
    expect((await settle()).workerRanAt).toBeUndefined();
  });

  it('a post on the test network, which posts nowhere, is not paused', async () => {
    const place = await connected(new FakeConnector('words'));
    const ids: string[] = [];
    for (const hours of [1, 72]) {
      const test = await seedPost(handle, { text: 'test network', publishAt: new Date(Date.now() + hours * HOUR), accountId: place.accountId });
      ids.push(test.id);
    }
    const result = await settle();
    expect(result.held).toEqual({});
    expect(result.accounts).toEqual([]);
    for (const id of ids) expect(await read(id)).toMatchObject({ status: 'scheduled', problem: null, restoredAt: null });
  });

  it('a due post on the test network is not sent to be checked, and one caught mid-send there is never paused', async () => {
    const place = await connected(new FakeConnector('words'));
    const due = await seedPost(handle, { text: 'test network, due', publishAt: new Date(Date.now() - HOUR), accountId: place.accountId });
    const sending = await seedPost(handle, { text: 'test network, sending', publishAt: new Date(Date.now() - HOUR), accountId: place.accountId });
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, sending.id));
    const result = await settle();
    expect(result.checking).toEqual({ fake: 1 });
    // Due and never tried: it stays scheduled, with no pause and nothing for the restore email to count.
    expect(await read(due.id)).toMatchObject({ status: 'scheduled', problem: null });
    expect(await checkPost(deps, due.id)).toBe('skipped');
    // Mid-send: its outcome is unknown, so it is read. The test network remembers nothing after a restart, and a
    // post with no social account has no line or button for a pause: absent fails it, as before a restore.
    expect(await checkPost(deps, sending.id)).toBe('failed');
    expect(await read(sending.id)).toMatchObject({ status: 'failed' });
    expect((await read(sending.id)).problem).not.toBe('posting_paused');
  });

  it('a dry run counts and writes nothing', async () => {
    const place = await connected(new FakeConnector('words'));
    const due = await copied(place, -60);
    const soon = await copied(place, 60);
    const later = await copied(place, 72 * 60);
    const result = await settle(false);
    expect(result).toMatchObject({ checking: { bluesky: 1 }, held: { bluesky: 2 }, accounts: [place.accountId] });
    expect(await read(due)).toMatchObject({ status: 'scheduled', restoredAt: null });
    expect(await read(soon)).toMatchObject({ status: 'scheduled', restoredAt: null });
    expect(await read(later)).toMatchObject({ status: 'scheduled', restoredAt: null });
    expect(await queuedJobs(handle, CHECK_QUEUE, due)).toHaveLength(0);
  });

  it('run twice, the second run changes nothing: not a post the person released, nor one that turned due, and nobody is named again', async () => {
    const place = await connected(new FakeConnector('words'));
    const due = await copied(place, -60);
    const released = await copied(place, 60);
    const later = await copied(place, 25 * 60);
    expect((await settle()).accounts).toEqual([place.accountId]);
    await handle.db.update(posts).set({ status: 'scheduled', problem: null }).where(eq(posts.id, released));
    // Three hours pass. The distant post stays paused without a new settlement.
    await handle.pool.query(`update posts set publish_at = publish_at - interval '3 hours' where id = $1`, [later]);
    // The API is up again: a post scheduled since the first run is no part of the restore.
    const fresh = await copied(place, 120);
    // This account still has a restored post awaiting a check. Keep a fresh active attempt on another lane.
    const waiting = await copied(place, -1 / 60);
    expect(await claimPost(deps, waiting)).toBe('skipped');
    expect(await read(waiting)).toMatchObject({ status: 'scheduled', attempts: 0, restoredAt: null });
    const sending = await copied(await connected(new FakeConnector('words'), place.accountId), -1 / 60);
    expect(typeof (await claimPost(deps, sending))).toBe('object');
    const before = await handle.db.select().from(posts).orderBy(posts.id);
    const tries = await handle.db.select().from(publishAttempts);
    const second = await settle();
    expect(second).toMatchObject({ checking: {}, held: {}, accounts: [], alreadySettled: true });
    expect(await handle.db.select().from(publishAttempts)).toEqual(tries);
    expect(await read(fresh)).toMatchObject({ status: 'scheduled', restoredAt: null });
    expect(await restoredAccounts(handle.db, backupAt())).toEqual([place.accountId]);
    expect(await handle.db.select().from(posts).orderBy(posts.id)).toEqual(before);
    expect(await read(later)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, CHECK_QUEUE, due)).toHaveLength(1);
  });

  it('a mark from an earlier restore, which came back inside the backup, does not exempt a post', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -60);
    await handle.pool.query(`update posts set restored_at = now() - interval '5 days' where id = $1`, [id]);
    await settle();
    expect((await read(id)).status).toBe('unconfirmed');
    expect(Date.now() - (await read(id)).restoredAt!.getTime()).toBeLessThan(60_000);
  });

  it('refuses a backup time that is not in the past', async () => {
    await expect(settle(true, new Date(Date.now() + 60_000))).rejects.toThrow(/in the past/);
  });

  it('emails each owner of an affected account once, with the backup\'s time in their city', async () => {
    const person = await api.person();
    await handle.db.update(accounts).set({ timeZone: 'Asia/Kolkata' }).where(eq(accounts.id, person.accountId));
    const place = await connected(new FakeConnector('words'), person.accountId);
    await copied(place, -60);
    await copied(place, 60);
    await copied(place, 90);
    const at = new Date('2026-12-12T21:30:00Z');
    const result = await settle(true, at);
    const mailer = memoryMailer();
    const sent = await emailRestored(handle.db, mailer, 'https://app.example', result.accounts, at);
    expect(sent).toEqual({ sent: 1, failed: 0 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: person.email, subject: 'Builtiz paused 2 of your posts' });
    // The year is named only once the test runs in another year than the backup's.
    expect(mailer.sent[0]!.text).toMatch(/Sun, Dec 13(, 2026)?, 3:00 AM \(Kolkata time\)/);
    expect(mailer.sent[0]!.text).toContain('2 posts were paused');
    expect(mailer.sent[0]!.text).toContain('1 post whose time has passed is being checked with its network');
    expect(mailer.sent[0]!.text.trim().endsWith('https://app.example/?view=scheduled')).toBe(true);
    // Sent again later (--email), after the person released one post and the check settled another: the same counts.
    await handle.pool.query(`update posts set status = 'scheduled', problem = null where id = (select id from posts where problem = 'posting_paused' limit 1)`);
    await handle.pool.query(`update posts set status = 'posted' where status = 'unconfirmed'`);
    const again = memoryMailer();
    await emailRestored(handle.db, again, 'https://app.example', await restoredAccounts(handle.db, at), at);
    expect(again.sent[0]!.text).toBe(mailer.sent[0]!.text);
  });

  it('an owner with only distant posts is told to check the network before releasing them', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    await copied(place, 3 * 24 * 60);
    const result = await settle();
    expect(result).toMatchObject({ held: { bluesky: 1 }, checking: {}, accounts: [person.accountId] });
    const mailer = memoryMailer();
    expect(await emailRestored(handle.db, mailer, 'https://app.example', result.accounts, backupAt())).toEqual({ sent: 1, failed: 0 });
    expect(mailer.sent[0]!.subject).toBe('Builtiz paused 1 of your posts');
    expect(mailer.sent[0]!.text).toContain('Check its network');
    expect(mailer.sent[0]!.text).toContain('If you are unsure, leave it paused.');
    expect(mailer.sent[0]!.text).not.toMatch(/keep their times|due soon/);
  });

  it('an account with nobody to tell is counted as not sent, never passed over', async () => {
    const place = await connected(new FakeConnector('words'));
    await copied(place, 60);
    const result = await settle();
    expect(await emailRestored(handle.db, memoryMailer(), 'https://app.example', result.accounts, backupAt())).toEqual({ sent: 0, failed: 1 });
  });

  it('a mail service that refuses is counted, never hidden', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    await copied(place, 60);
    const result = await settle();
    const sent = await emailRestored(handle.db, { send: async () => Promise.reject(new Error('refused')) }, 'https://app.example', result.accounts, backupAt());
    expect(sent).toEqual({ sent: 0, failed: 1 });
  });

  it('the email says what is gone, what waits and what to do, in whole sentences, for one post and for several', () => {
    const base = { to: 'maya@example.com', backupAt: new Date('2026-12-12T21:30:00Z'), timeZone: null, link: 'https://app.example/?view=scheduled', now: new Date('2026-12-13T08:00:00Z') };
    const one = restoreEmail({ ...base, held: 1, checking: 1 });
    expect(one.subject).toBe('Builtiz paused 1 of your posts');
    expect(one.text).toBe(
      [
        'Builtiz had a problem with its data and went back to a copy made Sat, Dec 12, 9:30 PM (universal time). What you did in Builtiz after that time is gone: drafts you wrote, and posts you scheduled, edited, moved or unscheduled. Sorry.',
        '1 post was paused. Check its network first. If it was already posted or you canceled it, move it to drafts. If you are unsure, leave it paused. Otherwise, review it and press "Post as planned" or choose a new time.',
        '1 post whose time has passed is being checked with its network. If it is already there, it shows as posted. If Builtiz cannot find it, it waits for you. Builtiz does not post it again by itself.',
        'Open Builtiz to see them:',
        'https://app.example/?view=scheduled',
      ].join('\n\n'),
    );
    const many = restoreEmail({ ...base, held: 0, checking: 3 });
    expect(many.subject).toBe('Builtiz is checking 3 of your posts');
    expect(many.text).not.toContain('paused');
    expect(many.text).toContain('3 posts whose time has passed are being checked with their networks. Each one that is already there shows as posted. Each one Builtiz cannot find waits for you. Builtiz does not post any of them again by itself.');
    expect(many.text).toContain('Open Builtiz to see them:');
    expect(restoreEmail({ ...base, held: 2, checking: 0 }).text).toContain('2 posts were paused. Check each network first.');
    // Read in January: the copy was made last year, so the year is named.
    expect(restoreEmail({ ...base, held: 1, checking: 0, now: new Date('2027-01-01T08:00:00Z') }).text).toContain('Sat, Dec 12, 2026, 9:30 PM (universal time)');
  });
});

describe('approval across a restore', () => {
  it.each(['Schedule', 'Post now', 'Approve all'])('refuses the same %s request after settlement with the same draft revision', async (kind) => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, 72 * 60);
    const { draftId } = await read(id);
    const draft = await person.agent.get(`/api/drafts/${draftId}`).expect(200);
    const payload = { revision: draft.body.revision, socialAccountIds: [place.id], ...(kind === 'Post now' ? { now: true } : { publishAt: new Date(Date.now() + 2 * HOUR).toISOString() }) };
    const replay = () => kind === 'Approve all'
      ? person.agent.post('/api/drafts/schedule-many').send({ items: [{ id: draftId, ...payload }] })
      : person.agent.post(`/api/drafts/${draftId}/schedule`).send(payload);
    expect((await replay()).status).toBe(200);
    await settle();
    const answer = await replay();
    const jobs = await handle.pool.query('select count(*)::int as n from pgboss.job where name = $1', [PUBLISH_QUEUE]);
    if (kind === 'Approve all') {
      expect(answer.body.results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('restored post') });
    } else {
      expect(answer.status).toBe(409);
      expect(answer.body.message).toContain('restored post');
    }
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(jobs.rows[0].n).toBe(0);
  });

  it('checks a previously verified overdue pause again after a second restore and requires a fresh review', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, -60);
    await settle();
    expect(await checkPost(deps, id)).toBe('on_hold');
    const url = '/api/posts/' + id;
    const prior = (await person.agent.get(url).expect(200)).body.restoreReview;
    expect(prior).toBeTruthy();
    const at = new Date((await read(id)).restoredAt!.getTime() + 5);
    await handle.pool.query('select pg_sleep(0.02)');
    expect(await settle(true, at)).toMatchObject({ checking: { bluesky: 1 }, held: {} });
    expect(await read(id)).toMatchObject({ status: 'unconfirmed' });
    expect(await checkPost(deps, id)).toBe('on_hold');
    const current = (await person.agent.get(url).expect(200)).body.restoreReview;
    expect(current).toBeTruthy();
    expect(current).not.toBe(prior);
    const draft = '/api/drafts/' + (await read(id)).draftId;
    const revision = (await person.agent.get(draft).expect(200)).body.revision;
    const retry = (review: string) => person.agent.post(draft + '/schedule').send({
      revision, socialAccountIds: [place.id], restoreReviews: [review], publishAt: new Date(Date.now() + HOUR).toISOString(),
    });
    await retry(prior).expect(409);
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    await retry(current).expect(201);
    expect((await read(id)).status).toBe('canceled');
    expect(fake.creates).toBe(0);
  });

  it('does not certify an old overdue pause without its prior receipt', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, -60);
    await settle();
    expect(await checkPost(deps, id)).toBe('on_hold');
    const original = await read(id);
    const at = new Date(original.restoredAt!.getTime() + 5);
    await handle.pool.query("delete from job_runs where name like 'restore-settle:v2:%'");
    await handle.pool.query('select pg_sleep(0.02)');
    expect(await settle(true, at)).toMatchObject({ checking: {}, held: {} });
    expect(await read(id)).toEqual(original);
    expect(await claimPost(deps, id)).toBe('skipped');
  });

  it('rejects a release from an earlier restore and a legacy ID-only release', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, 72 * 60);
    await settle();
    const url = `/api/posts/${id}`;
    const previous = (await person.agent.get(url).expect(200)).body.restoreReview;
    const at = new Date((await read(id)).restoredAt!.getTime() + 5);
    await handle.pool.query('select pg_sleep(0.02)');
    await settle(true, at);
    const old = await person.agent.post(url + '/post-as-planned').send({ restoreReview: previous });
    const legacy = await person.agent.post(url + '/post-as-planned').send({});
    expect([old.status, legacy.status]).toEqual([409, 409]);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    const current = (await person.agent.get(url).expect(200)).body.restoreReview;
    expect(current).toBeTruthy();
    expect(current).not.toBe(previous);
    await person.agent.post(url + '/post-as-planned').send({ restoreReview: current }).expect(200);
  });

  it('refuses a different post\'s review, an extra review and a partial mixed request before creating any job', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const other = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, 72 * 60);
    const otherId = await copied(other, 72 * 60);
    const { draftId } = await read(id);
    await settle();
    const { body: draft } = await person.agent.get(`/api/drafts/${draftId}`).expect(200);
    const current = draft.posts[0].restoreReview;
    const different = (await person.agent.get(`/api/posts/${otherId}`).expect(200)).body.restoreReview;
    expect(current).not.toBe(different);
    const request = (reviews: unknown) => person.agent.post(`/api/drafts/${draftId}/schedule`).send({
      revision: draft.revision, now: true, socialAccountIds: [other.id, place.id], restoreReviews: reviews,
    });
    await request(undefined).expect(409);
    await request([different]).expect(409);
    await request([current, different]).expect(409);
    await request([current, current]).expect(400);
    await request(['']).expect(400);
    await person.agent.post(`/api/posts/${id}/post-as-planned`).send({ restoreReview: different }).expect(409);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect((await handle.pool.query('select id from pgboss.job where name=$1', [PUBLISH_QUEUE])).rowCount).toBe(0);
    expect((await handle.pool.query('select id from posts where draft_id=$1', [draftId])).rowCount).toBe(1);
    expect(fake.creates).toBe(0);
  });

  it('rechecks the reviewed row at the replacement write after another transaction changes it', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, 72 * 60);
    await settle();
    const { draftId } = await read(id);
    const { body } = await person.agent.get(`/api/drafts/${draftId}`).expect(200);
    const holder = await handle.pool.connect();
    try {
      await holder.query('begin');
      const { pid } = (await holder.query('select pg_backend_pid() as pid')).rows[0];
      await holder.query('select 1 from posts where id=$1 for update', [id]);
      const pending = person.agent.post(`/api/drafts/${draftId}/schedule`).send({
        revision: body.revision, now: true, socialAccountIds: [place.id], restoreReviews: [body.posts[0].restoreReview],
      }).then(answer => answer);
      const deadline = Date.now() + 5_000;
      for (;;) {
        const waiting = await handle.pool.query("select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid)) and query ilike 'update%posts%'", [pid]);
        if (waiting.rowCount) break;
        if (Date.now() > deadline) throw new Error('Replacement did not reach the guarded write.');
      }
      await holder.query("update posts set publish_at=publish_at + interval '1 hour' where id=$1", [id]);
      await holder.query('commit');
      expect((await pending).status).toBe(409);
      expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
      expect((await handle.pool.query('select id from pgboss.job where name=$1', [PUBLISH_QUEUE])).rowCount).toBe(0);
    } finally {
      await holder.query('rollback');
      holder.release();
    }
  });
});

describe('previous settlement evidence', () => {
  it('requires the same backup instant and matching records even when two confirmations race', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, 24 * 60);
    const results = await Promise.all([settle(), settle()]);
    expect(results.map(r => r.alreadySettled).sort()).toEqual([false, true]);
    const row = await read(id);
    const different = new Date(backupAt().getTime() + 1);
    await expect(settle(true, different)).rejects.toThrow(/settlement/i);
    await expect(restoredAccounts(handle.db, different)).rejects.toThrow(/settlement/i);
    expect(await read(id)).toEqual(row);
    expect((await settle()).alreadySettled).toBe(true);
    await handle.pool.query("update job_runs set last_run_at=last_run_at-interval '1 second' where name like 'restore-settle:v2:%'");
    await expect(settle()).rejects.toThrow(/settlement/i);
    expect(await read(id)).toEqual(row);
  });

  it('keeps a mismatched mark isolated and cannot replace or claim a legacy restored post', async () => {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, 72 * 60);
    await settle();
    const { draftId } = await read(id);
    const { body } = await person.agent.get(`/api/drafts/${draftId}`).expect(200);
    const review = body.posts[0].restoreReview;
    await handle.pool.query("update posts set restored_at=restored_at-interval '1 second' where id=$1", [id]);
    await expect(settle()).rejects.toThrow(/settlement/i);
    await person.agent.post(`/api/posts/${id}/post-as-planned`).send({ restoreReview: review }).expect(409);
    await person.agent.post(`/api/drafts/${draftId}/schedule`).send({ revision: body.revision, now: true, restoreReviews: [review], socialAccountIds: [place.id] }).expect(409);
    expect((await person.agent.get(`/api/posts/${id}`)).body.restoreReview).toBeUndefined();
    await handle.pool.query("update posts set status='scheduled', problem=null, publish_at=now()-interval '1 second' where id=$1", [id]);
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
  });

  it.each(['malformed', 'duplicate'])('refuses a %s settlement receipt at the same instant even on the claim path', async fault => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, 72 * 60);
    await settle();
    if (fault === 'malformed') {
      await handle.pool.query("update job_runs set name='restore-settle:v2:invalid' where name like 'restore-settle:v2:%'");
    } else {
      await handle.pool.query("insert into job_runs(name, period_seconds, last_run_at) select 'restore-settle:v2:2020-01-01T00:00:00.000Z', 0, last_run_at from job_runs where name='restore-settle'");
    }
    await expect(settle()).rejects.toThrow(/settlement/i);
    await handle.pool.query("update posts set status='scheduled', problem=null, publish_at=now()-interval '1 second' where id=$1", [id]);
    expect(await publishPost(deps, id)).toBe('skipped');
    expect(fake.creates).toBe(0);
  });

  it('never claims a marked scheduled legacy row, even if its old job becomes due', async () => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, 72 * 60, 'Already published');
    onNetwork('Already published', 60);
    await handle.pool.query("insert into job_runs(name, period_seconds) values ('restore-settle',0)");
    await handle.pool.query("update posts set restored_at=(select last_run_at from job_runs where name='restore-settle'), publish_at=now()-interval '1 second' where id=$1", [id]);
    const outcome = await publishPost(deps, id);
    expect(outcome).toBe('skipped');
    expect(fake.creates).toBe(0);
    expect(fake.posts).toHaveLength(1);
  });

  it.each(['record only', 'mark only', 'legacy pair'])('blocks %s without clearing or rewriting evidence', async (evidence) => {
    const place = await connected(new FakeConnector('words'));
    const id = await copied(place, 72 * 60);
    if (evidence !== 'mark only') await handle.pool.query("insert into job_runs(name, period_seconds) values ('restore-settle',0)");
    if (evidence !== 'record only') await handle.pool.query("update posts set restored_at=now() where id=$1", [id]);
    const before = await read(id);
    const records = () => handle.pool.query("select * from job_runs where name like 'restore-settle%' order by name").then(r => r.rows);
    const prior = await records();
    await expect(settle(false)).rejects.toThrow(/settlement/i);
    await expect(settle()).rejects.toThrow(/settlement/i);
    await expect(restoredAccounts(handle.db, backupAt())).rejects.toThrow(/settlement/i);
    expect(await read(id)).toEqual(before);
    expect(await records()).toEqual(prior);
  });
});

describe('Post as planned', () => {
  async function held(minutes = 60) {
    const person = await api.person();
    const place = await connected(new FakeConnector('words'), person.accountId);
    const id = await copied(place, minutes);
    await settle();
    const review = async () => {
      const { body } = await person.agent.get(`/api/posts/${id}`).expect(200);
      expect(body.restoreReview).toMatch(/^[a-f0-9]{64}$/);
      return { restoreReview: body.restoreReview as string };
    };
    return { person, place, id, review, approval: await review() };
  }

  it('sends a paused post at its time, with one job, and a second press changes nothing', async () => {
    const { person, place, id, approval } = await held();
    const first = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ id, state: 'scheduled', problem: null });
    const jobs = await queuedJobs(handle, PUBLISH_QUEUE, id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.lane).toBe(place.id);
    expect(Math.round((jobs[0]!.startAfter.getTime() - Date.now()) / 60_000)).toBe(60);
    const second = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
    expect(second.status).toBe(200);
    expect(second.body.state).toBe('scheduled');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
    // At its time it goes out once.
    await handle.pool.query(`update posts set publish_at = now() - interval '1 second' where id = $1`, [id]);
    expect(await publishPost(deps, id)).toBe('posted');
    expect(fake.creates).toBe(1);
  });

  it('two presses at the same moment release a distant post once, even with another settlement', async () => {
    const { person, id, approval } = await held(72 * 60);
    const answers = await Promise.all([person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval), person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect((await settle()).alreadySettled).toBe(true);
    expect(await read(id)).toMatchObject({ status: 'scheduled', problem: null });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('is refused once the post\'s time has passed: Builtiz never posts at a moment the person did not choose', async () => {
    const { person, id, review } = await held();
    await handle.pool.query(`update posts set publish_at = now() - interval '1 second' where id = $1`, [id]);
    const answer = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(await review());
    expect(answer.status).toBe(409);
    expect(answer.body.message).toBe("This post's time has passed. Nothing was scheduled. Pick a time and schedule it again.");
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
  });

  it('is refused for a post on hold for another reason, for another person, and for no post', async () => {
    const { person, id, approval } = await held();
    await handle.db.update(posts).set({ problem: 'needs_plan' }).where(eq(posts.id, id));
    const other = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
    expect(other.status).toBe(409);
    expect(other.body.message).toBe('Builtiz no longer pauses this post. Nothing was changed. Open it to see its time.');
    await handle.db.update(posts).set({ problem: 'posting_paused' }).where(eq(posts.id, id));
    const stranger = await api.person();
    expect((await stranger.agent.post(`/api/posts/${id}/post-as-planned`).send(approval)).status).toBe(404);
    expect((await person.agent.post('/api/posts/not-an-id/post-as-planned').send({})).status).toBe(404);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
  });

  it('a post whose social account needs reconnecting meanwhile stays on hold, for that reason, and goes at the reconnect', async () => {
    const { person, id, place, approval } = await held();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, place.id));
    const answer = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ state: 'on_hold', problem: 'needs_reconnecting' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    // A second press says the same, not a refusal.
    const second = await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body).toMatchObject({ state: 'on_hold', problem: 'needs_reconnecting' });
    // The reconnect sends it at its time, with one job.
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, place.id));
    const saved = await saveConnection(handle.db, queue, routed, place.accountId, 'bluesky', { account: { networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: '' }, secrets: { pass: 'new' }, signInEndsAt: null });
    expect(saved).toMatchObject({ kind: 'connected', scheduledAgain: 1 });
    expect((await read(id)).status).toBe('scheduled');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('asks the plan again: a post the plan does not cover is refused and stays paused, never shown as Scheduled', async () => {
    const { person, id, approval } = await held();
    const result = await postAsPlanned(handle.db, queue, person.accountId, id, approval.restoreReview, async () => ({ kind: 'left_out', problem: 'needs_plan', until: null }));
    expect(result.kind).toBe('refused');
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    // The plan covers it: scheduled, as without a plan.
    expect((await postAsPlanned(handle.db, queue, person.accountId, id, approval.restoreReview, async () => ({ kind: 'fits' }))).kind).toBe('done');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('"Post as planned" and a reconnect at the same moment: the post is scheduled once, with one job, whichever comes first', async () => {
    for (let round = 0; round < 6; round += 1) {
      // A restore is settled once: each round is a restore of its own.
      await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
      await handle.pool.query(`delete from job_runs where name = 'restore-settle' or name like 'restore-settle:v2:%'`);
      const { person, id, place, approval } = await held();
      expect((await read(id)).problem).toBe('posting_paused');
      await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, place.id));
      const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, place.id));
      const reconnect = () => saveConnection(handle.db, queue, routed, place.accountId, 'bluesky', { account: { networkAccountId: row!.networkAccountId, handle: row!.handle, name: '', serverUrl: '' }, secrets: { pass: 'new' }, signInEndsAt: null });
      const press = () => person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval);
      // Both wait on the social account's row, held here on a second connection, and go when it is let go.
      const gate = await handle.pool.connect();
      let answers: [Awaited<ReturnType<typeof press>>, Awaited<ReturnType<typeof reconnect>>];
      try {
        await gate.query('begin');
        await gate.query('select 1 from social_accounts where id = $1 for update', [place.id]);
        const both = round % 2 === 0 ? [press(), reconnect()] as const : ([reconnect(), press()] as const);
        const started = Promise.all(both);
        await new Promise((resolve) => setTimeout(resolve, 150));
        await gate.query('commit');
        const done = await started;
        answers = (round % 2 === 0 ? [done[0], done[1]] : [done[1], done[0]]) as typeof answers;
      } finally {
        gate.release();
      }
      expect(answers[0].status, JSON.stringify(answers[0].body)).toBe(200);
      expect(answers[1].kind).toBe('connected');
      // Reconnect first: it leaves the paused post, and the press schedules it. Press first: it hands the post to the
      // reconnect, which schedules it. Never both, never neither.
      expect(await read(id), `round ${round}`).toMatchObject({ status: 'scheduled', problem: null });
      expect(await queuedJobs(handle, PUBLISH_QUEUE, id), `round ${round}`).toHaveLength(1);
    }
  });

  it('the draft scheduled again, or posted now, from the editor: the paused post is moved aside, one post waits with one job, and a late "Post as planned" sends nothing more', async () => {
    for (const [passed, body] of [[false, { publishAt: new Date(Date.now() + 2 * HOUR).toISOString() }], [false, { now: true }], [true, { publishAt: new Date(Date.now() + 2 * HOUR).toISOString() }]] as const) {
      // A restore is settled once: each round is a restore of its own.
      await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
      await handle.pool.query(`delete from job_runs where name = 'restore-settle' or name like 'restore-settle:v2:%'`);
      await handle.pool.query(`delete from pgboss.job where name = $1`, [PUBLISH_QUEUE]);
      const { person, id, place, review } = await held(60);
      if (passed) await handle.pool.query(`update posts set publish_at = now() - interval '1 hour' where id = $1`, [id]);
      const { draftId } = await read(id);
      const draft = await person.agent.get(`/api/drafts/${draftId}`);
      const answer = await person.agent.post(`/api/drafts/${draftId}/schedule`).send({ revision: draft.body.revision, socialAccountIds: [place.id], restoreReviews: [(await review()).restoreReview], ...body });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      const planned = await person.agent.post(`/api/posts/${id}/post-as-planned`).send({});
      expect(planned.status).toBe(404);
      const rows = await handle.db.select().from(posts).where(eq(posts.socialAccountId, place.id));
      expect(rows.map((row) => row.status).sort()).toEqual(['canceled', 'scheduled']);
      expect(rows.find((row) => row.status === 'canceled')!.id).toBe(id);
      expect((await handle.pool.query(`select count(*)::int as jobs from pgboss.job where name = $1`, [PUBLISH_QUEUE])).rows[0].jobs).toBe(1);
    }
  });

  it('moved to drafts and brought back by Undo, a paused post is paused again: Undo is not the yes to send it', async () => {
    const { person, id, approval, review } = await held();
    const { draftId } = await read(id);
    const moved = await person.agent.post(`/api/drafts/${draftId}/cancel`).send({});
    expect(moved.status, JSON.stringify(moved.body)).toBeLessThan(300);
    expect((await read(id)).status).toBe('canceled');
    const back = await person.agent.post(`/api/posts/${id}/restore`).send({});
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(0);
    // Undo brings back the pause, without reviving an approval for the old row.
    await person.agent.post(`/api/posts/${id}/post-as-planned`).send(approval).expect(409);
    await person.agent.post(`/api/posts/${id}/post-as-planned`).send(await review()).expect(200);
    expect(await queuedJobs(handle, PUBLISH_QUEUE, id)).toHaveLength(1);
  });

  it('a paused post cannot be edited or moved to another time as a post on hold for a reconnect: the refusal names the pause', async () => {
    const { person, place, id } = await held();
    const answer = await person.agent.patch(`/api/posts/${id}`).send({ ifSocialAccountId: place.id, publishAt: new Date(Date.now() + 5 * HOUR).toISOString() });
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect(answer.body.message).toBe('Builtiz paused posting for this post. Nothing was changed. Open it to post it as planned, or schedule it again.');
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
  });
});

describe('recovering a missed post from the Scheduled list', () => {
  async function missed(problem = 'needs_reconnecting', minutes = -120) {
    const person = await api.person();
    const place = await connected(new FakeConnector('words', { refusesBeforeWriting: true }), person.accountId);
    const id = await copied(place, minutes);
    await handle.db.update(posts).set({ status: 'on_hold', problem }).where(eq(posts.id, id));
    const list = await person.agent.get('/api/posts?view=scheduled').expect(200);
    const [held] = list.body.posts;
    expect(held).toMatchObject({ id, state: 'on_hold', problem, socialAccount: { id: place.id, state: 'connected' } });
    const draft = `/api/drafts/${held.draftId}`;
    const readDraft = async () => (await person.agent.get(draft).expect(200)).body;
    const { revision } = await readDraft();
    const body = {
      revision,
      publishAt: new Date(Date.now() + 2 * HOUR).toISOString(),
      socialAccountId: held.socialAccount.id,
      heldPostId: held.id,
      heldPublishAt: held.publishAt,
      heldProblem: held.problem,
    };
    const recover = (changes: Record<string, unknown> = {}) => person.agent.post(`${draft}/recover-missed`).set('x-builtiz-fetch-mode', 'cors').send({ ...body, ...changes });
    const schedule = (review?: string) => person.agent.post(`${draft}/schedule`).set('x-builtiz-fetch-mode', 'cors')
      .send({ revision, publishAt: body.publishAt, socialAccountIds: [place.id], ...(review ? { restoreReviews: [review] } : {}) }).expect(201);
    return { id, person, draft, body, readDraft, recover, schedule };
  }

  async function snapshot() {
    const rows = await handle.pool.query('select id, status, problem, publish_at from posts order by id');
    const jobs = await handle.pool.query('select id from pgboss.job where name = $1 order by id', [PUBLISH_QUEUE]);
    return { rows: rows.rows, jobs: jobs.rows };
  }

  function expectChanged(answer: { status: number; body: unknown }) {
    expect(answer.status, JSON.stringify(answer.body)).toBe(409);
    expect(answer.body).toMatchObject({ code: 'missed_post_changed', message: expect.stringMatching(/\S/) });
  }

  for (const change of ['restore pause', 'failed replacement'] as const) {
    it.each(['before', 'after'])('keeps a ' + change + ' that happened %s reading the draft, but allows a deliberate retry', async (when) => {
      const { id, body, person, draft, readDraft, recover, schedule } = await missed();
      const before = await readDraft();
      let current = id;
      if (change === 'restore pause') {
        // A check after a restore changes the reason for the hold without changing the row's ID.
        await settle();
        expect(await checkPost(deps, id)).toBe('on_hold');
        expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'posting_paused' });
      } else {
        // Another tab already scheduled this post. Its replacement has since failed definitively.
        current = (await schedule()).body.posts[0].id;
        expect(current).not.toBe(id);
        await handle.pool.query("update posts set publish_at = now() - interval '1 second' where id = $1", [current]);
        fake.next('refused');
        expect(await publishPost(deps, current)).toBe('failed');
        expect(await read(current)).toMatchObject({ status: 'failed', problem: 'refused' });
      }
      const seen = when === 'before' ? await readDraft() : before;
      expect(seen.revision).toBe(body.revision);
      expect(seen.posts[0]).toMatchObject(when === 'after'
        ? { id, problem: 'needs_reconnecting' }
        : { id: current, problem: change === 'restore pause' ? 'posting_paused' : 'refused' });
      const unchanged = await snapshot();
      expectChanged(await recover({ revision: seen.revision }));
      expect(await snapshot()).toEqual(unchanged);
      // Only the deliberate retry uses the version from the reopened draft.
      const [latest] = (await readDraft()).posts;
      const [retry] = (change === 'restore pause'
        ? await schedule(latest.restoreReview)
        : await person.agent.post(`${draft}/retry-reviewed`).set('x-builtiz-fetch-mode', 'cors').send({
            revision: body.revision, publishAt: body.publishAt, socialAccountIds: [body.socialAccountId],
            retryReview: { postId: latest.id, socialAccountId: body.socialAccountId, network: latest.network,
              state: latest.state, problem: latest.problem, publishAt: latest.publishAt },
          }).expect(201)).body.posts;
      expect(retry).toMatchObject({ state: 'scheduled', socialAccount: { id: body.socialAccountId } });
      expect(retry.id).not.toBe(current);
      expect((await read(current)).status).toBe('canceled');
      expect(await queuedJobs(handle, PUBLISH_QUEUE, retry.id)).toHaveLength(1);
      expect(fake.posts).toHaveLength(0);
    });
  }

  it.each(['canceled', 'retimed'])('leaves a %s row and its jobs alone', async (change) => {
    const { id, person, recover } = await missed();
    if (change === 'canceled') await person.agent.post(`/api/posts/${id}/cancel`).expect(200);
    else await handle.pool.query("update posts set publish_at = publish_at + interval '1 minute' where id = $1", [id]);
    const unchanged = await snapshot();
    expectChanged(await recover());
    expect(await snapshot()).toEqual(unchanged);
  });

  it('leaves even a matching hold alone if its time is still ahead', async () => {
    const { recover } = await missed('needs_reconnecting', 60);
    const unchanged = await snapshot();
    expectChanged(await recover());
    expect(await snapshot()).toEqual(unchanged);
  });

  it('rejects a mismatched post ID or hold reason, and stops if the account needs reconnecting again', async () => {
    const { body, recover } = await missed();
    const unchanged = await snapshot();
    expectChanged(await recover({ heldPostId: body.socialAccountId }));
    expectChanged(await recover({ heldProblem: 'disconnected' }));
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, body.socialAccountId));
    expectChanged(await recover());
    expect(await snapshot()).toEqual(unchanged);
  });

  it('rechecks a hold changed while recovery waits to replace the row', async () => {
    const { id, recover } = await missed();
    const holder = await handle.pool.connect();
    let committed = false;
    try {
      await holder.query('begin');
      const { pid } = (await holder.query('select pg_backend_pid() as pid')).rows[0];
      await holder.query('select 1 from posts where id = $1 for update', [id]);
      const pending = recover().then((answer) => answer);
      // Wait for the actual write to block, after the earlier reads saw an eligible hold.
      const deadline = Date.now() + 5_000;
      for (;;) {
        const waiting = await handle.pool.query("select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid)) and query ilike 'update%posts%'", [pid]);
        if (waiting.rowCount) break;
        if (Date.now() > deadline) throw new Error('Recovery did not reach the guarded update.');
      }
      await holder.query("update posts set problem = 'posting_paused', restored_at = now() where id = $1", [id]);
      await holder.query('commit');
      committed = true;
      expectChanged(await pending);
      const { rows, jobs } = await snapshot();
      expect(rows).toEqual([expect.objectContaining({ id, status: 'on_hold', problem: 'posting_paused' })]);
      expect(jobs).toEqual([]);
    } finally {
      if (!committed) await holder.query('rollback');
      holder.release();
    }
  });

  it.each(['in sequence', 'concurrently'])('recovers exactly the selected row once when two requests arrive %s', async (mode) => {
    const { id, body, recover } = await missed();
    const answers = mode === 'concurrently' ? await Promise.all([recover(), recover()]) : [await recover(), await recover()];
    expect(answers.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expectChanged(answers.find((reply) => reply.status === 409)!);
    const [replacement] = answers.find((reply) => reply.status === 201)!.body.posts;
    expect(replacement).toMatchObject({ state: 'scheduled', publishAt: body.publishAt, socialAccount: { id: body.socialAccountId } });
    expect(replacement.id).not.toBe(id);
    expect((await read(id)).status).toBe('canceled');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, replacement.id)).toHaveLength(1);
    const { rows, jobs } = await snapshot();
    expect(rows).toHaveLength(2);
    expect(jobs).toHaveLength(1);
  });

  it.each(['disconnected', 'account_cannot_post'])('recovers a %s hold after the account reconnects', async (problem) => {
    const { body, recover } = await missed(problem);
    const answer = await recover().expect(201);
    expect(answer.body.posts[0]).toMatchObject({ state: 'scheduled', publishAt: body.publishAt });
  });

  it('refuses a legacy browser batch without changing anything, but accepts the direct API request', async () => {
    const { person, draft, body } = await missed();
    const { revision, publishAt, socialAccountId } = body;
    const legacy = { revision, publishAt, socialAccountId };
    const unchanged = await snapshot();
    expectChanged(await person.agent.post(`${draft}/schedule`).set('x-builtiz-fetch-mode', 'cors').send(legacy));
    expect(await snapshot()).toEqual(unchanged);
    const answer = await person.agent.post(`${draft}/schedule`).send(legacy).expect(201);
    expect(answer.body.posts[0]).toMatchObject({ state: 'scheduled', publishAt, socialAccount: { id: socialAccountId } });
  });

  it('requires the full listed row and rejects malformed fields or extra scheduling instructions', async () => {
    const { body, recover } = await missed();
    const unchanged = await snapshot();
    for (const key of Object.keys(body)) await recover({ [key]: undefined }).expect(400);
    for (const invalid of [
      { revision: 0 }, { publishAt: 'later' }, { socialAccountId: null }, { heldPostId: 'bad' },
      { heldPublishAt: 'earlier' }, { heldProblem: null }, { heldProblem: 'posting_paused' }, { heldProblem: 'unknown_problem' }, { now: true }, { socialAccountIds: [body.socialAccountId] },
    ]) await recover(invalid).expect(400);
    expect(await snapshot()).toEqual(unchanged);
  });
});
