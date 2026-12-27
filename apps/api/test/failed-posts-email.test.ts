import { accounts, authUsers, memberships, posts, publishAttempts, socialAccounts, type DbHandle, type NewPost } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emailFailedPosts, failedPostsEmail } from '../src/failed-posts-email.js';
import { callLimits, type CallLimits } from '../src/call-limit.js';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { publishPost } from '../src/publisher.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, memoryMailer, type Mailer } from '../src/sign-in/mailer.js';
import { sweep } from '../src/sweeper.js';
import { TRIED_AGAIN_PER_DAY } from '../src/tell-owners.js';
import { collide, forgetEveryone, freshDb, seedPost, testDatabaseUrl } from './helpers.js';

const APP = 'https://app.builtiz.test';
let handle: DbHandle;
let queue: Queue;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, call_limits cascade`);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

let people = 0;
/** An account with its owner and a social account on each network named. */
async function owner(...networks: Array<'bluesky' | 'mastodon'>) {
  const email = `owner-${++people}@builtiz.test`;
  const [account] = await handle.db.insert(accounts).values({ timeZone: 'America/Los_Angeles' }).returning();
  const [user] = await handle.db.insert(authUsers).values({ email, name: '', emailVerified: true }).returning();
  await handle.db.insert(memberships).values({ accountId: account!.id, userId: user!.id, role: 'owner' });
  const places = [];
  for (const network of networks) places.push((await handle.db.insert(socialAccounts).values({ accountId: account!.id, network, networkAccountId: `${network}:${email}`, handle: `${network}.test` }).returning())[0]!);
  return { accountId: account!.id, email, places };
}
type Owner = Awaited<ReturnType<typeof owner>>;
const failed = async (who: Owner, place = 0, more: Partial<NewPost> = {}) =>
  seedPost(handle, { text: 'words of the post', publishAt: new Date(Date.now() - 60_000), accountId: who.accountId, socialAccountId: who.places[place]!.id, network: who.places[place]!.network, status: 'failed', problem: 'refused', ...more });
const toldAt = async (id: string) => (await handle.db.select({ at: posts.failureToldAt }).from(posts).where(eq(posts.id, id)))[0]!.at;
const run = (mailer: Mailer, limits: CallLimits = callLimits(handle.db)) => emailFailedPosts({ db: handle.db, limits, mailer }, APP);
/** An hour passes for every count kept by the hour. */
const anHourLater = () => handle.pool.query(`update call_limits set window_started_at = window_started_at - interval '61 minutes'`);
const count = async (key: string) => (await handle.pool.query<{ calls: number }>('select calls from call_limits where key = $1', [key])).rows[0]?.calls ?? 0;

describe('the email about posts that failed', () => {
  it('goes to the owner once, after the network refused the post', async () => {
    const who = await owner('mastodon');
    const post = await failed(who, 0, { status: 'scheduled', problem: null });
    const network = new FakeNetwork();
    network.publish = async () => { throw new SendError('rejected', 'no', undefined, { problem: 'refused' }); };
    expect(await publishPost({ db: handle.db, network, queue }, post.id)).toBe('failed');
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    expect(await run(mailer)).toBe(0);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: who.email, subject: '1 of your posts failed' });
    expect(mailer.sent[0]!.text).toContain('failed on Mastodon. Nothing was posted there.');
    expect(mailer.sent[0]!.text).not.toContain('words of the post');
  });

  it('is one email for one post refused on two networks, and counts it as one post', async () => {
    const who = await owner('bluesky', 'mastodon');
    const first = await failed(who, 0);
    await handle.db.insert(posts).values({ accountId: who.accountId, draftId: first.draftId, socialAccountId: who.places[1]!.id, network: 'mastodon', text: 'x', publishAt: first.publishAt, status: 'failed', problem: 'too_long' });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    expect(mailer.sent[0]!.subject).toBe('1 of your posts failed');
    expect(mailer.sent[0]!.text).toMatch(/Bluesky: bluesky\.test[\s\S]*Mastodon: mastodon\.test/);
  });

  it('waits while a post of the account is being sent, so its answer is in the same email', async () => {
    const who = await owner('bluesky');
    await failed(who);
    const sending = await failed(who, 0, { status: 'publishing', problem: null });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
    await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, sending.id));
    expect(await run(mailer)).toBe(1);
    expect(mailer.sent[0]!.subject).toBe('2 of your posts failed');
  });

  it('writes at most once an hour to one account, and tells the rest then', async () => {
    const who = await owner('bluesky');
    const first = await failed(who);
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    const second = await failed(who);
    expect(await run(mailer)).toBe(0);
    // Scheduled again meanwhile: the first is set aside, and its hour still counts.
    await handle.db.update(posts).set({ status: 'canceled' }).where(eq(posts.id, first.id));
    expect(await run(mailer)).toBe(0);
    await anHourLater();
    expect(await run(mailer)).toBe(1);
    expect(await toldAt(second.id)).not.toBeNull();
  });

  it('leaves out what needs no email: the test network, a post the person said is not there, old news, and posts that did not fail', async () => {
    const who = await owner('bluesky');
    await seedPost(handle, { text: 'x', publishAt: new Date(), accountId: who.accountId, status: 'failed', problem: 'refused' });
    await failed(who, 0, { problem: 'not_on_network' });
    await failed(who, 0, { publishAt: new Date(Date.now() - 4 * 86_400_000) });
    await failed(who, 0, { status: 'on_hold', problem: 'needs_reconnecting' });
    await failed(who, 0, { status: 'canceled' });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
    expect(mailer.sent).toEqual([]);
  });

  it('knows a post Builtiz could not find from one the network refused', async () => {
    await failed(await owner('mastodon'), 0, { problem: 'not_found_after_check' });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    expect(mailer.sent[0]!.subject).toBe('Check 1 of your posts');
    expect(mailer.sent[0]!.text).not.toContain('Nothing was posted');
  });

  it('waits while a late "posted" can still arrive for a post, and then says nothing if it did', async () => {
    const who = await owner('bluesky');
    const unsure = await failed(who, 0, { problem: 'not_found_after_check' });
    await handle.db.insert(publishAttempts).values({ postId: unsure.id, claimedAt: sql`now() - interval '14 minutes'`, armedAt: sql`now() - interval '14 minutes'`, phase: 'sending' });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
    await handle.db.update(posts).set({ status: 'posted', postedAt: new Date(), problem: null }).where(eq(posts.id, unsure.id));
    expect(await run(mailer)).toBe(0);
    await handle.db.update(posts).set({ status: 'failed', postedAt: null, problem: 'not_found_after_check' }).where(eq(posts.id, unsure.id));
    await handle.db.update(publishAttempts).set({ armedAt: sql`now() - interval '16 minutes'` }).where(eq(publishAttempts.postId, unsure.id));
    expect(await run(mailer)).toBe(1);
  });

  it('gives the claim back when the email reached nobody, tries that account again an hour later, and tells the others meanwhile', async () => {
    const one = await owner('bluesky');
    const two = await owner('bluesky');
    const lost = await failed(one);
    const told = await failed(two);
    const good = memoryMailer();
    const refusesOne: Mailer = { send: async (email) => (email.to === one.email ? Promise.reject(new Error(`550 ${one.email}`)) : good.send(email)) };
    // One sweep stops at the refusal, wherever it falls in the list; the next goes on without that account.
    await run(refusesOne);
    await run(refusesOne);
    expect(good.sent.map((email) => email.to)).toEqual([two.email]);
    expect(await toldAt(lost.id)).toBeNull();
    expect(await toldAt(told.id)).not.toBeNull();
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain(one.email);
    expect(await run(good)).toBe(0);
    await anHourLater();
    expect(await run(good)).toBe(1);
  });

  it('never uses up the day of emails on a mail service that takes none', async () => {
    for (let n = 0; n < 3; n++) await failed(await owner('bluesky'));
    const limits = callLimits(handle.db);
    const down = cappedMailer({ send: async () => Promise.reject(new Error('down')) }, limits, DEFAULT_EMAIL_CAPS, () => undefined, () => undefined);
    // One sweep stops at the first email not taken: each wait for a mail service that hangs holds the sweep.
    await run(down, limits);
    expect(await count('email-day')).toBe(1);
    // The rest of two hours of sweeps, one every 5 minutes.
    for (let sweeps = 1; sweeps < 24; sweeps++) await run(down, limits);
    expect(await count('email-day')).toBe(3);
    // Two days of hours, each with its own sweeps: 3 first tries, and no more than the tries a day allows after them.
    for (let hour = 0; hour < 20; hour++) {
      await handle.pool.query(`delete from call_limits where key like 'tell-owners:%' or key = 'email-hour'`);
      for (let sweeps = 0; sweeps < 4; sweeps++) await run(down);
    }
    expect(await count('tell-owners-again')).toBeGreaterThanOrEqual(TRIED_AGAIN_PER_DAY);
    expect(await count('email-day')).toBeLessThanOrEqual(3 + TRIED_AGAIN_PER_DAY);
    expect(await run(memoryMailer())).toBe(0);
  });

  it('keeps a post to tell about when a cap held the email, without spending a try', async () => {
    const post = await failed(await owner('bluesky'));
    const limits = callLimits(handle.db);
    const none = cappedMailer(memoryMailer(), limits, { ...DEFAULT_EMAIL_CAPS, perHour: 1 }, () => undefined, () => undefined);
    await none.send({ to: 'someone@builtiz.test', subject: 'x', text: 'x' });
    expect(await run(none, limits)).toBe(0);
    expect(await toldAt(post.id)).toBeNull();
    expect(await count('tell-owners-again')).toBe(0);
  });

  it('two sweeps at once write once, also when the count of tries lets both in', async () => {
    await failed(await owner('bluesky'));
    const mailer = memoryMailer();
    const open: CallLimits = { take: async () => ({ allowed: true }), refused: () => undefined, remember: () => undefined };
    const both = await collide(handle, 'select 1 from posts for update', () => run(mailer, open));
    expect(both.sort()).toEqual([0, 1]);
    expect(mailer.sent).toHaveLength(1);
  });

  it("says nothing of a post the late posts' email already told about", async () => {
    const who = await owner('mastodon');
    const post = await failed(who, 0, { status: 'scheduled', problem: null, publishAt: new Date(Date.now() - 25 * 3_600_000) });
    await handle.db.insert(publishAttempts).values({ postId: post.id, claimedAt: new Date(Date.now() - 60_000), phase: 'done', outcome: 'not_sent' });
    const late = vi.fn(async () => undefined);
    await sweep({ db: handle.db, network: new FakeNetwork(), queue, tellLate: late });
    expect(late).toHaveBeenCalledTimes(1);
    expect((await handle.db.select().from(posts).where(eq(posts.id, post.id)))[0]).toMatchObject({ status: 'failed', problem: 'network_unreachable' });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
  });
});

describe('its words', () => {
  const post = { draftId: 'a', network: 'bluesky', handle: 'ada.test', name: '', publishAt: new Date('2026-12-08T22:08:00Z') };
  const write = (posts: Parameters<typeof failedPostsEmail>[0]['posts']) => failedPostsEmail({ to: 'ada@builtiz.test', posts, timeZone: 'America/Los_Angeles', appUrl: APP, now: new Date('2026-12-08T23:00:00Z') });

  it('names the account and its time, in the zone of the account', () => {
    expect(write([post]).text).toContain('Which one, in Los Angeles time:\n\nBluesky: ada.test, Tue, Dec 8, 2:08 PM');
  });

  it('never says a post Builtiz could not find was not posted: it may still appear, and scheduling it again would post it twice', () => {
    const { subject, text } = write([{ ...post, notFound: true }]);
    expect(subject).toBe('Check 1 of your posts');
    expect(text).toContain('It may still appear.');
    expect(text.indexOf('Look at your social account')).toBeLessThan(text.indexOf('/?view=failed'));
    expect(text).not.toMatch(/not posted|Nothing was posted/i);
  });

  it('beside refused posts, marks the ones it could not find', () => {
    const { subject, text } = write([post, { ...post, draftId: 'b', notFound: true }]);
    expect(subject).toBe('2 of your posts failed');
    expect(text).not.toContain('Nothing was posted');
    expect(text).toContain('A post Builtiz could not find may still appear.');
    expect(text.match(/\(not found there\)/g)).toHaveLength(1);
  });

  it('lists five, and counts the rest', () => {
    expect(write(Array.from({ length: 8 }, (_, n) => ({ ...post, draftId: String(n) }))).text).toContain('and 3 more');
  });
});
