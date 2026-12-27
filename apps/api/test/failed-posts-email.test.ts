import { accounts, authUsers, memberships, posts, publishAttempts, socialAccounts, type DbHandle, type NewPost } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emailFailedPosts, failedPostsEmail } from '../src/failed-posts-email.js';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { publishPost } from '../src/publisher.js';
import { memoryMailer, type Mailer } from '../src/sign-in/mailer.js';
import { sweep } from '../src/sweeper.js';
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
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts} cascade`);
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
const emailedAt = async (id: string) => (await handle.db.select({ at: posts.failureEmailedAt }).from(posts).where(eq(posts.id, id)))[0]!.at;
const run = (mailer: Mailer) => emailFailedPosts(handle.db, mailer, APP);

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
    await handle.pool.query(`update posts set failure_emailed_at = now() - interval '61 minutes' where id = $1`, [first.id]);
    expect(await run(mailer)).toBe(1);
    expect(await emailedAt(second.id)).not.toBeNull();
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

  it('gives the claim back when the email reached nobody, and one account that fails never stops another', async () => {
    const one = await owner('bluesky');
    const two = await owner('bluesky');
    const lost = await failed(one);
    const told = await failed(two);
    const good = memoryMailer();
    expect(await run({ send: async (email) => (email.to === one.email ? Promise.reject(new Error(`550 ${one.email}`)) : good.send(email)) })).toBe(1);
    expect(await emailedAt(lost.id)).toBeNull();
    expect(await emailedAt(told.id)).not.toBeNull();
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain(one.email);
    expect(await run(good)).toBe(1);
  });

  it('two sweeps at once write once', async () => {
    await failed(await owner('bluesky'));
    const mailer = memoryMailer();
    const both = await collide(handle, 'select 1 from posts for update', () => run(mailer));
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
