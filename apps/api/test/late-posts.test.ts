import { accounts, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { emailLatePosts, latePostsEmail } from '../src/late-posts-email.js';
import { settle } from '../src/posts.js';
import { checkPost, claimPost, publishPost, sendClaimed, type LateTold, type PublisherDeps } from '../src/publisher.js';
import { memoryMailer } from '../src/sign-in/mailer.js';
import { sweep } from '../src/sweeper.js';
import { forgetEveryone, freshDb, queuedJobs, seedPost, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

/**
 * Late posts (Register 13 Dec 2026, 18): a post on a social account that missed its time goes out one per social
 * account every 30 minutes, never in a burst; more than 24 hours late it is not posted, and the person is asked. A post
 * whose tries ended "not sent" for 24 hours is Failed. The claim holds the rule, so a job that is already queued cannot
 * go around the sweeper's spacing.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

const told: LateTold[] = [];
const deps = (more: Partial<PublisherDeps> = {}): PublisherDeps => ({ db: handle.db, network: new FakeNetwork(), queue, tellLate: async (late) => void told.push(late), ...more });

async function socialAccount(name = 'maya'): Promise<{ id: string; accountId: string }> {
  const [account] = await handle.db.insert(accounts).values({}).returning();
  const [row] = await handle.db.insert(socialAccounts).values({ accountId: account!.id, network: 'mastodon', networkAccountId: `mastodon:${name}:${Math.random()}`, handle: name }).returning();
  return row!;
}

/** A scheduled post on a social account, due `minutesAgo` minutes before the database's now. */
async function latePost(place: { id: string; accountId: string }, minutesAgo: number, more: { notBeforeMinutesAgo?: number } = {}): Promise<string> {
  const post = await seedPost(handle, { text: `late ${Math.random()}`, publishAt: new Date(), accountId: place.accountId, socialAccountId: place.id, network: 'mastodon' });
  await handle.pool.query(`update posts set publish_at = now() - make_interval(secs => $2), not_before = case when $3::float8 is null then null else now() - make_interval(secs => $3) end where id = $1`, [post.id, minutesAgo * 60, more.notBeforeMinutesAgo === undefined ? null : more.notBeforeMinutesAgo * 60]);
  return post.id;
}

const read = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
/** Minutes from the database's now to a post's `not_before`, rounded. */
async function slotMinutes(id: string): Promise<number | null> {
  const { rows } = await handle.pool.query(`select round(extract(epoch from (not_before - now())) / 60)::int as minutes from posts where id = $1`, [id]);
  return (rows[0] as { minutes: number | null }).minutes;
}

describe('the claim', () => {
  // Finish each successful claim so a later refusal tests the time limit on an otherwise free lane.
  async function claimAndFinish(id: string) {
    const worker = deps();
    const claimed = await claimPost(worker, id);
    expect(typeof claimed).toBe('object');
    if (typeof claimed !== 'string') expect(await sendClaimed(worker, claimed)).toBe('posted');
  }

  it('waits for a manual answer on just this destination and honors cancellation during the wait', async () => {
    const place = await socialAccount();
    const [other] = await handle.db.insert(socialAccounts).values({ accountId: place.accountId, network: 'mastodon', networkAccountId: 'other', handle: 'other' }).returning();
    const first = await latePost(place, 3);
    const second = await latePost(place, 2);
    const third = await latePost(place, 1);
    const network = new FakeNetwork().next('lost_reply');
    const worker = deps({ network });
    expect(await publishPost(worker, third)).toBe('skipped');
    expect(await publishPost(worker, first)).toBe('unconfirmed');
    expect(await checkPost({ ...worker, network: { name: 'unreadable', publish: network.publish.bind(network), findPost: async () => 'cannot_check' } }, first)).toBe('skipped');
    expect(await read(first)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await publishPost(worker, second)).toBe('skipped');
    expect(await queuedJobs(handle, PUBLISH_QUEUE, second)).toMatchObject([{ lane: place.id }]);
    expect(await publishPost(worker, await latePost(other!, 1))).toBe('posted');
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, second));
    expect(await publishPost(worker, third)).toBe('skipped');
    expect((await settle(handle.db, place.accountId, first, true)).kind).toBe('done');
    expect(await publishPost(worker, second)).toBe('skipped');
    expect(await publishPost(worker, third)).toBe('posted');
    expect(network.records(first)).toBe(1);
    expect(network.records(second)).toBe(0);
    expect(network.records(third)).toBe(1);
  });

  it('keeps the late-send window through a sweep and resumes overdue followers one at a time', async () => {
    const place = await socialAccount();
    const first = await latePost(place, 3);
    const second = await latePost(place, 2);
    const third = await latePost(place, 1);
    const network = new FakeNetwork().next('unknown_unsent');
    const worker = deps({ network });
    expect(await publishPost(worker, first)).toBe('unconfirmed');
    expect(await checkPost(worker, first)).toBe('failed');
    expect(await publishPost(worker, second)).toBe('skipped');
    // Advance the fixture past the normal claim window, still inside the late-success window.
    await handle.pool.query("update posts set publish_at = publish_at - interval '11 minutes' where social_account_id = $1", [place.id]);
    await handle.pool.query("update publish_attempts set armed_at = now() - interval '11 minutes' where post_id = $1", [first]);
    expect(await publishPost(worker, second)).toBe('skipped');
    expect((await sweep(worker)).spaced).toBe(0);
    expect(await slotMinutes(second)).toBeNull();
    expect(await slotMinutes(third)).toBeNull();
    expect(await publishPost(worker, second)).toBe('skipped');
    expect(await read(second)).toMatchObject({ status: 'scheduled', attempts: 0 });
    expect(network.calls).toBe(1);
    await handle.pool.query("update publish_attempts set armed_at = now() - interval '16 minutes' where post_id = $1", [first]);
    expect((await sweep(worker)).spaced).toBe(2);
    expect(await slotMinutes(second)).toBe(0);
    expect(await slotMinutes(third)).toBe(30);
    expect(await publishPost(worker, second)).toBe('posted');
    expect(await publishPost(worker, third)).toBe('skipped');
    expect(network.published.map((p) => p.postId)).toEqual([second]);
    expect((await read(first)).status).toBe('failed');
  });

  it('ten late posts on one social account, each with its own job: none goes around the spacing, and one goes after a sweep', async () => {
    const place = await socialAccount();
    const ids: string[] = [];
    for (let i = 0; i < 10; i += 1) ids.push(await latePost(place, 60 + i));
    // The jobs queued at Schedule all fire at once when the worker comes back.
    const first = await Promise.all(ids.map((id) => publishPost(deps(), id)));
    expect(first.filter((result) => result === 'posted')).toHaveLength(0);
    await sweep(deps());
    const second = await Promise.all(ids.map((id) => publishPost(deps(), id)));
    expect(second.filter((result) => result === 'posted')).toHaveLength(1);
    expect(await handle.db.select().from(publishAttempts)).toHaveLength(1);
  });

  it('takes a post up to 10 minutes after its time, and one whose wait ended up to 10 minutes ago', async () => {
    const place = await socialAccount();
    await claimAndFinish(await latePost(place, 9));
    expect(await claimPost(deps(), await latePost(place, 11))).toBe('skipped');
    // A wait a network asked for, or a back-off, ended 9 minutes ago: still its moment. 11 minutes ago: a new one is given.
    await claimAndFinish(await latePost(place, 300, { notBeforeMinutesAgo: 9 }));
    expect(await claimPost(deps(), await latePost(place, 300, { notBeforeMinutesAgo: 11 }))).toBe('skipped');
  });

  it('never takes a post more than 24 hours late, whatever moment it was given', async () => {
    const place = await socialAccount();
    await claimAndFinish(await latePost(place, 24 * 60 - 1, { notBeforeMinutesAgo: 0 }));
    const over = await latePost(place, 24 * 60 + 1, { notBeforeMinutesAgo: 0 });
    expect(await claimPost(deps(), over)).toBe('skipped');
    expect((await read(over)).status).toBe('scheduled');
  });

  it('a late post on the test network goes at once, as before', async () => {
    const post = await seedPost(handle, { text: 'test network', publishAt: new Date(Date.now() - 3 * 3_600_000) });
    expect(await publishPost(deps(), post.id)).toBe('posted');
  });
});

describe('the sweeper spaces late posts', () => {
  it('ten late posts on one social account get moments 30 minutes apart, oldest first, each with a job at its moment', async () => {
    const place = await socialAccount();
    const ids: string[] = [];
    for (let i = 0; i < 10; i += 1) ids.push(await latePost(place, 200 - i));
    const result = await sweep(deps());
    expect(result.spaced).toBe(10);
    for (let i = 0; i < 10; i += 1) expect(await slotMinutes(ids[i]!), `post ${i}`).toBe(30 * i);
    const jobs = await queuedJobs(handle, PUBLISH_QUEUE, ids[3]!);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.lane).toBe(place.id);
    expect(Math.round((jobs[0]!.startAfter.getTime() - Date.now()) / 60_000)).toBe(90);
  });

  it('two social accounts are spaced side by side: each has a post that goes now', async () => {
    const one = await socialAccount('one');
    const two = await socialAccount('two');
    const a = [await latePost(one, 90), await latePost(one, 80)];
    const b = [await latePost(two, 70), await latePost(two, 60)];
    await sweep(deps());
    expect([await slotMinutes(a[0]!), await slotMinutes(a[1]!)]).toEqual([0, 30]);
    expect([await slotMinutes(b[0]!), await slotMinutes(b[1]!)]).toEqual([0, 30]);
  });

  it('a second sweep moves no moment, and a post that turns late afterwards goes behind the last one', async () => {
    const place = await socialAccount();
    const ids = [await latePost(place, 90), await latePost(place, 80), await latePost(place, 70)];
    await sweep(deps());
    const before = await Promise.all(ids.map((id) => read(id).then((post) => post.notBefore!.getTime())));
    const newly = await latePost(place, 11);
    const result = await sweep(deps());
    expect(result.spaced).toBe(1);
    expect(await Promise.all(ids.map((id) => read(id).then((post) => post.notBefore!.getTime())))).toEqual(before);
    expect(await slotMinutes(newly)).toBe(90);
  });

  it('a late post goes 30 minutes behind one that just went there, and leaves a wait that is still ahead alone', async () => {
    const place = await socialAccount();
    const first = await latePost(place, 90);
    await sweep(deps());
    expect(await publishPost(deps(), first)).toBe('posted');
    // A back-off still ahead is another post's own wait: it is not moved.
    const waiting = await latePost(place, 60, { notBeforeMinutesAgo: -20 });
    const next = await latePost(place, 12);
    await sweep(deps());
    expect(await slotMinutes(waiting)).toBe(20);
    // Behind the wait still ahead on the account (20 minutes from now), 30 minutes on.
    expect(await slotMinutes(next)).toBe(50);
  });

  it('gives no moment while Builtiz paused posting', async () => {
    const place = await socialAccount();
    const id = await latePost(place, 60);
    const result = await sweep(deps({ paused: () => true }));
    expect(result.spaced).toBe(0);
    expect((await read(id)).notBefore).toBeNull();
  });
});

describe('24 hours late', () => {
  beforeEach(() => {
    told.length = 0;
  });

  it('a post never sent waits on hold for the person; one just under 24 hours late is left to go', async () => {
    const place = await socialAccount();
    const over = await latePost(place, 24 * 60 + 1);
    const under = await latePost(place, 24 * 60 - 2);
    const result = await sweep(deps());
    expect(result.tooLate).toBe(1);
    expect(await read(over)).toMatchObject({ status: 'on_hold', problem: 'too_late', notBefore: null });
    expect((await read(under)).status).toBe('scheduled');
    expect(await publishPost(deps(), over)).toBe('skipped');
  });

  it('a wait that ended, then a new moment from the sweep: the moment is Builtiz\'s own, so the post is late, not waiting on its network', async () => {
    // The worker came back at hour 23: the late drain gives the post a moment and takes the network's mark off.
    const place = await socialAccount();
    const drained = await latePost(place, 23 * 60 + 50, { notBeforeMinutesAgo: 200 });
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at) values ($1, 'done', 'limited', now() - interval '4 hours')`, [drained]);
    await handle.pool.query(`update posts set problem = 'limited' where id = $1`, [drained]);
    await sweep(deps());
    expect(await read(drained)).toMatchObject({ status: 'scheduled', problem: null });
    expect((await read(drained)).notBefore).not.toBeNull();
    await handle.pool.query(`update posts set publish_at = now() - interval '24 hours 5 minutes' where id = $1`, [drained]);
    expect(await sweep(deps())).toMatchObject({ tooLate: 1, limited: 0 });
    expect(await read(drained)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
  });

  it('a post whose last try was not sent is Failed; a wait the network asked for ends on hold', async () => {
    const place = await socialAccount();
    const unreachable = await latePost(place, 24 * 60 + 5, { notBeforeMinutesAgo: -30 });
    await handle.db.insert(publishAttempts).values({ postId: unreachable, phase: 'done', outcome: 'limited' });
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at) values ($1, 'done', 'not_sent', now() + interval '1 second')`, [unreachable]);
    // The publisher writes `limited` on the post when its network asks Builtiz to wait (publisher.ts).
    const limitedPost = async (claimedAgo: string, more: { notBeforeMinutesAgo?: number } = {}) => {
      const id = await latePost(place, 24 * 60 + 5, more);
      await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at) values ($1, 'done', 'limited', now() - $2::interval)`, [id, claimedAgo]);
      await handle.pool.query(`update posts set problem = 'limited' where id = $1`, [id]);
      return id;
    };
    const limited = await limitedPost('5 minutes', { notBeforeMinutesAgo: -30 });
    // A network that names a long wait (LinkedIn: the next 00:01 UTC) was last tried many hours ago, and is still the reason.
    const longWait = await limitedPost('20 hours', { notBeforeMinutesAgo: -30 });
    // A wait followed by a later try that ended another way is not why the post is late: Builtiz was. The post still
    // carries `limited` from the earlier try, so the last try decides.
    const longAgo = await limitedPost('10 hours', { notBeforeMinutesAgo: -30 });
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at) values ($1, 'done', 'not_sent', now() - interval '5 hours')`, [longAgo]);
    // So is a wait that ended hours ago with nothing tried since (the worker was down): the network is no longer asking.
    const over = await limitedPost('10 hours', { notBeforeMinutesAgo: 181 });
    // Written by the publisher itself, not by this test: the network answers "wait", and the post carries it.
    // LinkedIn's kind of wait: the network names a time many hours on.
    class Waiting extends FakeNetwork {
      override async publish(): Promise<{ externalId: string }> {
        throw new SendError('limited', 'answered 429', 429, { retryAt: new Date(Date.now() + 20 * 3_600_000) });
      }
    }
    const stand = new Waiting();
    // On another social account of the same account, so the spacing of late posts on one does not hold this try back.
    const [other] = await handle.db.insert(socialAccounts).values({ accountId: place.accountId, network: 'mastodon', networkAccountId: `mastodon:other:${Math.random()}`, handle: 'other' }).returning();
    const real = await latePost(other!, 2);
    expect(await publishPost(deps({ network: stand }), real)).toBe('limited');
    expect(await read(real)).toMatchObject({ status: 'scheduled', problem: 'limited' });
    await handle.pool.query(`update posts set publish_at = now() - interval '24 hours 5 minutes' where id = $1`, [real]);
    await handle.pool.query(`update publish_attempts set claimed_at = now() - interval '6 hours' where post_id = $1`, [real]);
    const result = await sweep(deps());
    expect(result).toMatchObject({ tooLate: 2, limited: 3, unreachable: 1, unclear: 0 });
    expect(await read(real)).toMatchObject({ status: 'on_hold', problem: 'limited_too_late', notBefore: null });
    expect(await read(over)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
    expect(await read(longWait)).toMatchObject({ status: 'on_hold', problem: 'limited_too_late', notBefore: null });
    expect(await read(unreachable)).toMatchObject({ status: 'failed', problem: 'network_unreachable' });
    // On hold either way (Register 13 Dec, 18), but for its own reason, so the person is told what happened.
    expect(await read(limited)).toMatchObject({ status: 'on_hold', problem: 'limited_too_late', notBefore: null });
    expect(await read(longAgo)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
    expect(told).toEqual([{ accountId: place.accountId, tooLate: 2, unreachable: 1, unclear: 0, limitedOn: { mastodon: 3 } }]);
    // Nothing sends it later: the claim refuses it like any post that late.
    expect(await publishPost(deps(), limited)).toBe('skipped');
  });

  it('tells each account once for the sweep, with its counts, and says nothing at the next sweep', async () => {
    const one = await socialAccount('one');
    const two = await socialAccount('two');
    await latePost(one, 25 * 60);
    await latePost(one, 26 * 60);
    const failed = await latePost(two, 25 * 60);
    await handle.db.insert(publishAttempts).values({ postId: failed, phase: 'done', outcome: 'not_sent' });
    await sweep(deps());
    expect(told.sort((a, b) => b.tooLate - a.tooLate)).toEqual([
      { accountId: one.accountId, tooLate: 2, unreachable: 0, unclear: 0 },
      { accountId: two.accountId, tooLate: 0, unreachable: 1, unclear: 0 },
    ]);
    told.length = 0;
    await sweep(deps());
    expect(told).toEqual([]);
  });

  it('a try that was not sent long ago, or before the time the post has now, does not fail it: Builtiz was late, so it waits on hold', async () => {
    const place = await socialAccount();
    const old = await latePost(place, 24 * 60 + 5);
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, finished_at) values ($1, 'done', 'not_sent', now() - interval '24 hours 4 minutes', now() - interval '24 hours 4 minutes')`, [old]);
    const moved = await latePost(place, 24 * 60 + 5);
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, finished_at) values ($1, 'done', 'not_sent', now() - interval '30 hours', now() - interval '30 hours')`, [moved]);
    const result = await sweep(deps());
    expect(result).toMatchObject({ tooLate: 2, unreachable: 0, unclear: 0 });
    expect(await read(old)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
    expect(await read(moved)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
  });

  it('while Builtiz paused posting, a post more than 24 hours late is left as it is and nobody is told: after a restore the settle step reads it on its network first', async () => {
    const place = await socialAccount();
    const id = await latePost(place, 25 * 60);
    const result = await sweep(deps({ paused: () => true }));
    expect(result).toMatchObject({ tooLate: 0, unreachable: 0, unclear: 0 });
    expect(await read(id)).toMatchObject({ status: 'scheduled', problem: null });
    expect(told).toEqual([]);
    expect((await sweep(deps())).tooLate).toBe(1);
  });

  it('a tell that fails keeps private mail detail out of logs, does not stop the sweep, and runs after every other step', async () => {
    const place = await socialAccount();
    await latePost(place, 25 * 60);
    const drained = await latePost(place, 60);
    const privateDetail = 'smtp://owner:private-password@mail.example recipient@example.test';
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    let slotWhenTold: number | null = null;
    try {
      const result = await sweep(
        deps({
          tellLate: async () => {
            slotWhenTold = await slotMinutes(drained);
            throw new Error(privateDetail);
          },
        }),
      );
      expect(result).toMatchObject({ tooLate: 1, spaced: 1 });
    } finally {
      error.mockRestore();
    }
    expect(slotWhenTold).not.toBeNull();
    expect(lines).toEqual(['[sweep] an account was not told about its late posts; private details omitted']);
    expect(lines.join('\n')).not.toContain(privateDetail);
  });

  it('a later step that fails does not lose the tell: the posts are stopped already, and the next sweep would tell nobody', async () => {
    const place = await socialAccount();
    await latePost(place, 25 * 60);
    await latePost(place, 60);
    const broken = Object.assign(Object.create(queue) as typeof queue, { schedulePublish: async () => Promise.reject(new Error('the queue is down')) });
    await expect(sweep(deps({ queue: broken }))).rejects.toThrow('the queue is down');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ tooLate: 1 });
  });

  it('the hand-over of posts read for 24 hours that fails does not lose the tell either', async () => {
    const place = await socialAccount();
    await latePost(place, 25 * 60);
    // Each step asks once whether posting is paused: the stop step first, the hand-over second.
    let asks = 0;
    const paused = () => {
      asks += 1;
      if (asks === 2) throw new Error('the hand-over failed');
      return false;
    };
    await expect(sweep(deps({ paused }))).rejects.toThrow('the hand-over failed');
    expect(told).toEqual([{ accountId: place.accountId, tooLate: 1, unreachable: 0, unclear: 0 }]);
  });

  it('a post on the test network, with no social account, is never handed over: it has no line to answer on', async () => {
    const post = await seedPost(handle, { text: 'test network, read for a day', publishAt: new Date() });
    await handle.pool.query(`update posts set status = 'unconfirmed', publish_at = now() - interval '26 hours', requeued_at = now() where id = $1`, [post.id]);
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, armed_at, finished_at) values ($1, 'done', 'unknown', now() - interval '25 hours', now() - interval '25 hours', now() - interval '25 hours')`, [post.id]);
    expect((await sweep(deps())).unclear).toBe(0);
    expect(await read(post.id)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(told).toEqual([]);
  });

  // The two orders of the one race, each made to happen with a row lock held on a second connection: the claim and
  // the sweeper read the clock at different moments, so either can reach a post at the 24-hour line first.
  it('the sweeper skips a post a claim holds: the post is taken, never also held', async () => {
    const place = await socialAccount();
    const id = await latePost(place, 24 * 60 + 1);
    const claim = await handle.pool.connect();
    try {
      await claim.query('begin');
      await claim.query(`update posts set status = 'publishing' where id = $1`, [id]);
      const result = await sweep(deps());
      expect(result).toMatchObject({ tooLate: 0, spaced: 0 });
      await claim.query('commit');
    } finally {
      claim.release();
    }
    expect(await read(id)).toMatchObject({ status: 'publishing', problem: null });
    expect(told).toEqual([]);
  });

  it('a claim waits for a sweeper that holds the post, then takes nothing: the post is held, never also taken', async () => {
    const place = await socialAccount();
    const id = await latePost(place, 5);
    const sweeper = await handle.pool.connect();
    let claimed: Awaited<ReturnType<typeof claimPost>>;
    try {
      await sweeper.query('begin');
      await sweeper.query(`update posts set status = 'on_hold', problem = 'too_late' where id = $1`, [id]);
      const waiting = claimPost(deps(), id);
      const first = await Promise.race([waiting.then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 300))]);
      expect(first).toBe('waiting');
      await sweeper.query('commit');
      claimed = await waiting;
    } finally {
      sweeper.release();
    }
    expect(typeof claimed).not.toBe('object');
    expect(await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id))).toHaveLength(0);
    expect(await read(id)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
  });

  it('the email says how many posts, that nothing was posted, and what to do', () => {
    const email = latePostsEmail({ to: 'maya@example.com', tooLate: 2, unreachable: 1, appUrl: 'https://app.example' });
    expect(email.subject).toBe('3 posts were not posted');
    expect(email.text).toBe(
      'Builtiz was more than 24 hours late with 2 posts, so it did not post them. 1 post failed, because Builtiz could not post it for 24 hours. Nothing was posted.\n\nOpen Scheduled to give them new times, or move them to drafts:\n\nhttps://app.example/?view=scheduled\n\nThe failed one is under Failed:\n\nhttps://app.example/?view=failed',
    );
  });

  it('the email for one post, and for posts that all failed, reads right and links to the list that holds them', () => {
    const one = latePostsEmail({ to: 'maya@example.com', tooLate: 1, unreachable: 0, appUrl: 'https://app.example' });
    expect(one.subject).toBe('1 post was not posted');
    expect(one.text).toBe('Builtiz was more than 24 hours late with 1 post, so it did not post it. Nothing was posted.\n\nOpen Scheduled to give it a new time, or move it to drafts:\n\nhttps://app.example/?view=scheduled');
    const failed = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 2, appUrl: 'https://app.example' });
    expect(failed.subject).toBe('2 posts were not posted');
    expect(failed.text).toBe('2 posts failed, because Builtiz could not post them for 24 hours. Nothing was posted.\n\nOpen Failed to schedule them again, or move them to drafts:\n\nhttps://app.example/?view=failed');
  });

  it('the email names the network that was still asking Builtiz to wait, and never says Builtiz was late for those posts', () => {
    const one = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 0, limitedOn: { bluesky: 1 }, appUrl: 'https://app.example' });
    expect(one.subject).toBe('1 post was not posted');
    expect(one.text).toBe('Builtiz could not post 1 post for 24 hours, because Bluesky was still asking it to wait. Nothing was posted.\n\nOpen Scheduled to give it a new time, or move it to drafts:\n\nhttps://app.example/?view=scheduled');
    // Several networks: one whole sentence that names none, never a list put together from names.
    const mixed = latePostsEmail({ to: 'maya@example.com', tooLate: 1, unreachable: 1, limitedOn: { x: 2, mastodon: 1 }, appUrl: 'https://app.example' });
    expect(mixed.subject).toBe('5 posts were not posted');
    expect(mixed.text).toBe(
      'Builtiz could not post 3 posts for 24 hours, because their networks were still asking it to wait. Builtiz was more than 24 hours late with 1 post, so it did not post it. 1 post failed, because Builtiz could not post it for 24 hours. Nothing was posted.\n\nOpen Scheduled to give them new times, or move them to drafts:\n\nhttps://app.example/?view=scheduled\n\nThe failed one is under Failed:\n\nhttps://app.example/?view=failed',
    );
    const two = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 0, limitedOn: { linkedin: 2 }, appUrl: 'https://app.example' });
    expect(two.text.startsWith('Builtiz could not post 2 posts for 24 hours, because LinkedIn was still asking it to wait. Nothing was posted.')).toBe(true);
    // A network this copy does not know by name is not named, and no capital lands in the middle of the sentence.
    const unknown = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 0, limitedOn: { someday: 1 }, appUrl: 'https://app.example' });
    expect(unknown.text.startsWith('Builtiz could not post 1 post for 24 hours, because its network was still asking it to wait. Nothing was posted.')).toBe(true);
  });

  it('emails every owner of the account and nobody else, and a mail service that refuses is logged, not thrown', async () => {
    const person = await api.person();
    const mailer = memoryMailer();
    expect(await emailLatePosts(handle.db, mailer, 'https://app.example', { accountId: person.accountId, tooLate: 1, unreachable: 0, unclear: 0 })).toBe(1);
    expect(mailer.sent.map((mail) => mail.to)).toEqual([person.email]);
    expect(mailer.sent[0]!.text).toContain('https://app.example/?view=scheduled');
    expect(await emailLatePosts(handle.db, { send: async () => Promise.reject(new Error('refused')) }, 'https://app.example', { accountId: person.accountId, tooLate: 1, unreachable: 0, unclear: 0 })).toBe(0);
  });
});

/**
 * A post Builtiz keeps failing to read on its network (Register 13 Dec 2026, 28): after 24 hours of reads it stops
 * reading, the screen asks the person whether it is there, and the owner gets one email.
 */
describe('a post still being checked after 24 hours', () => {
  beforeEach(() => {
    told.length = 0;
  });

  /** A post left Checking by a try armed `minutesAgo` minutes before the database's now. */
  async function checking(place: { id: string; accountId: string }, minutesAgo: number): Promise<string> {
    const id = await latePost(place, minutesAgo + 1);
    await handle.pool.query(`update posts set status = 'unconfirmed', requeued_at = now() where id = $1`, [id]);
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, armed_at, finished_at) values ($1, 'done', 'unknown', now() - make_interval(mins => $2), now() - make_interval(mins => $2), now() - make_interval(mins => $2))`, [id, minutesAgo]);
    return id;
  }

  it('is handed to the person, read no more, and its account told once; one just under 24 hours is still read', async () => {
    const place = await socialAccount();
    const over = await checking(place, 24 * 60 + 1);
    const under = await checking(place, 24 * 60 - 2);
    const result = await sweep(deps());
    expect(result.unclear).toBe(1);
    expect(await read(over)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    expect(await read(under)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(told).toEqual([{ accountId: place.accountId, tooLate: 0, unreachable: 0, unclear: 1 }]);
    // Theirs to settle now: a check that was already queued reads nothing and fails nothing.
    expect(await checkPost(deps(), over)).toBe('skipped');
    expect(await read(over)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
    told.length = 0;
    expect((await sweep(deps())).unclear).toBe(0);
    expect(told).toEqual([]);
  });

  it('counts from the last try, not the first, and from a restore when that came later', async () => {
    const place = await socialAccount();
    const triedAgain = await checking(place, 30 * 60);
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at, armed_at, finished_at) values ($1, 'done', 'unknown', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours')`, [triedAgain]);
    const restored = await checking(place, 30 * 60);
    await handle.pool.query(`update posts set restored_at = now() - interval '3 hours' where id = $1`, [restored]);
    expect((await sweep(deps())).unclear).toBe(0);
    expect(await read(triedAgain)).toMatchObject({ problem: null });
    expect(await read(restored)).toMatchObject({ problem: null });
  });

  it('is left as it is while Builtiz paused posting, and nobody is told', async () => {
    const place = await socialAccount();
    const over = await checking(place, 25 * 60);
    expect((await sweep(deps({ paused: () => true }))).unclear).toBe(0);
    expect(await read(over)).toMatchObject({ status: 'unconfirmed', problem: null });
    expect(told).toEqual([]);
  });

  it('posts that failed together with posts Builtiz could not read: the email links to Failed and says where to answer for the others', () => {
    const both = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 2, unclear: 1, appUrl: 'https://app.example' });
    expect(both.subject).toBe('3 posts need a check or a new time');
    expect(both.text).toBe(
      '2 posts failed, because Builtiz could not post them for 24 hours. Those posts were not posted. Builtiz tried for 24 hours and could not see whether 1 post was posted.\n\nOpen Failed to schedule them again, or move them to drafts:\n\nhttps://app.example/?view=failed\n\nFor the post Builtiz could not check, look at your social account, then say under Scheduled whether it is there:\n\nhttps://app.example/?view=scheduled',
    );
  });

  it('the email asks the person to look and never says nothing was posted', () => {
    const one = latePostsEmail({ to: 'maya@example.com', tooLate: 0, unreachable: 0, unclear: 1, appUrl: 'https://app.example' });
    expect(one.subject).toBe('1 post needs you to check');
    expect(one.text).toBe("Builtiz tried for 24 hours and could not see whether 1 post was posted.\n\nOpen Scheduled, look at your social account, then say whether the post is there:\n\nhttps://app.example/?view=scheduled");
    const mixed = latePostsEmail({ to: 'maya@example.com', tooLate: 1, unreachable: 0, unclear: 2, appUrl: 'https://app.example' });
    expect(mixed.subject).toBe('3 posts need a check or a new time');
    expect(mixed.text).toBe("Builtiz was more than 24 hours late with 1 post, so it did not post it. That post was not posted. Builtiz tried for 24 hours and could not see whether 2 posts were posted.\n\nOpen Scheduled to give it a new time, or move it to drafts:\n\nhttps://app.example/?view=scheduled\n\nFor the posts Builtiz could not check, look at your social account, then say under Scheduled whether they are there.");
  });
});
