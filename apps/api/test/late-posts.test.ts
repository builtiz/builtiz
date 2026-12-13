import { accounts, posts, publishAttempts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { latePostsEmail } from '../src/late-posts-email.js';
import { claimPost, publishPost, type LateTold, type PublisherDeps } from '../src/publisher.js';
import { sweep } from '../src/sweeper.js';
import { freshDb, queuedJobs, seedPost, testDatabaseUrl } from './helpers.js';

/**
 * Late posts (Register 13 Dec 2026, 18): a post on a social account that missed its time goes out one per social
 * account every 30 minutes, never in a burst; more than 24 hours late it is not posted, and the person is asked. A post
 * whose tries ended "not sent" for 24 hours is Failed. The claim holds the rule, so a job that is already queued cannot
 * go around the sweeper's spacing.
 */

let handle: DbHandle;
let queue: Queue;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name = 'publish-post'`);
});
afterAll(async () => {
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
    expect(typeof (await claimPost(deps(), await latePost(place, 9)))).toBe('object');
    expect(await claimPost(deps(), await latePost(place, 11))).toBe('skipped');
    // A wait a network asked for, or a back-off, ended 9 minutes ago: still its moment. 11 minutes ago: a new one is given.
    expect(typeof (await claimPost(deps(), await latePost(place, 300, { notBeforeMinutesAgo: 9 })))).toBe('object');
    expect(await claimPost(deps(), await latePost(place, 300, { notBeforeMinutesAgo: 11 }))).toBe('skipped');
  });

  it('never takes a post more than 24 hours late, whatever moment it was given', async () => {
    const place = await socialAccount();
    expect(typeof (await claimPost(deps(), await latePost(place, 24 * 60 - 1, { notBeforeMinutesAgo: 0 })))).toBe('object');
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

  it('a post whose last try was not sent is Failed; a wait the network asked for ends on hold', async () => {
    const place = await socialAccount();
    const unreachable = await latePost(place, 24 * 60 + 5, { notBeforeMinutesAgo: -30 });
    await handle.db.insert(publishAttempts).values({ postId: unreachable, phase: 'done', outcome: 'limited' });
    await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome, claimed_at) values ($1, 'done', 'not_sent', now() + interval '1 second')`, [unreachable]);
    const limited = await latePost(place, 24 * 60 + 5, { notBeforeMinutesAgo: -30 });
    await handle.db.insert(publishAttempts).values({ postId: limited, phase: 'done', outcome: 'limited' });
    const result = await sweep(deps());
    expect(result).toMatchObject({ tooLate: 1, unreachable: 1 });
    expect(await read(unreachable)).toMatchObject({ status: 'failed', problem: 'network_unreachable' });
    expect(await read(limited)).toMatchObject({ status: 'on_hold', problem: 'too_late' });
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
      { accountId: one.accountId, tooLate: 2, unreachable: 0 },
      { accountId: two.accountId, tooLate: 0, unreachable: 1 },
    ]);
    told.length = 0;
    await sweep(deps());
    expect(told).toEqual([]);
  });

  it('a claim and the sweeper at the same moment: the post is taken or held, never both', async () => {
    const place = await socialAccount();
    for (let round = 0; round < 5; round += 1) {
      const id = await latePost(place, 24 * 60 - 0.02, { notBeforeMinutesAgo: 0 });
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      const [claim] = await Promise.all([claimPost(deps(), id), sweep(deps())]);
      const post = await read(id);
      const attempts = await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id));
      if (typeof claim === 'object') expect(post.status).toBe('publishing');
      else expect(attempts).toHaveLength(0);
      expect(['publishing', 'on_hold']).toContain(post.status);
    }
  });

  it('the email says how many posts, that nothing was posted, and what to do', () => {
    const email = latePostsEmail({ to: 'maya@example.com', tooLate: 2, unreachable: 1, link: 'https://app.example/scheduled' });
    expect(email.subject).toBe('3 posts were not posted');
    expect(email.text).toContain('Builtiz was more than 24 hours late with 2 posts, so it did not post them.');
    expect(email.text).toContain('Builtiz could not reach the network for 24 hours, so 1 post failed.');
    expect(email.text).toContain('Nothing was posted.');
    expect(email.text.trim().endsWith('https://app.example/scheduled')).toBe(true);
  });
});
