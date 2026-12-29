import { accounts, authUsers, memberships, posts, publishAttempts, socialAccounts, type DbHandle, type NewPost } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emailFailedPosts, failedPostsEmail } from '../src/failed-posts-email.js';
import { callLimits, type CallLimits } from '../src/call-limit.js';
import { FakeNetwork } from '../src/fake-network.js';
import { SendError } from '../src/http-client.js';
import { publishPost } from '../src/publisher.js';
import { tellOwners } from '../src/tell-owners.js';
import { cappedMailer, DEFAULT_EMAIL_CAPS, EmailCapReached, memoryMailer, type Email, type Mailer } from '../src/sign-in/mailer.js';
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
  vi.restoreAllMocks();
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
/** What the mail library throws when the service answers one of its commands with a refusal. */
function refusal(command: string, responseCode: number): Error {
  return Object.assign(new Error(`${responseCode} no`), { code: 'EENVELOPE', command, responseCode });
}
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

  it('rests an hour when the mail service does not answer, then goes on and tells everyone', async () => {
    const who = [await owner('bluesky'), await owner('bluesky'), await owner('bluesky')];
    const ids = [];
    for (const one of who) ids.push((await failed(one)).id);
    const send = vi.fn(async (email: Email) => Promise.reject(new Error(`connect ETIMEDOUT for ${email.to}`)));
    const limits = callLimits(handle.db);
    const down = cappedMailer({ send }, limits, DEFAULT_EMAIL_CAPS, () => undefined, () => undefined);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    // A day of sweeps, one every 5 minutes, in one process: one try an hour for everyone, since each wait holds the sweep.
    for (let minutes = 0; minutes < 24 * 60; minutes += 5) {
      clock.mockReturnValue(start + minutes * 60_000);
      if (minutes % 60 === 0) await handle.pool.query(`delete from call_limits where key like 'tell-owners:%' or key = 'email-hour'`);
      expect(await run(down, limits)).toBe(0);
    }
    expect(send).toHaveBeenCalledTimes(24);
    // Of the 50 emails of the day.
    expect(await count('email-day')).toBe(24);
    for (const id of ids) expect(await toldAt(id)).toBeNull();
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain('@builtiz.test');
    clock.mockReturnValue(start + 25 * 3_600_000);
    await anHourLater();
    const back = memoryMailer();
    expect(await run(back, limits)).toBe(3);
    expect(back.sent.map((email) => email.to).sort()).toEqual(who.map((one) => one.email).sort());
  });

  it.each([
    ['takes no mail', refusal('RCPT TO', 550)],
    ['is full for now', refusal('RCPT TO', 452)],
    ['refuses this message', refusal('DATA', 554)],
  ])('goes on to everyone else when one address %s, and tries that one again a day later', async (_, error) => {
    const odd = await owner('bluesky');
    const others = [await owner('bluesky'), await owner('bluesky')];
    const post = await failed(odd);
    for (const one of others) await failed(one);
    const good = memoryMailer();
    const send = vi.fn(async (email: Email) => (email.to === odd.email ? Promise.reject(error) : good.send(email)));
    const limits = callLimits(handle.db);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    expect(await run({ send }, limits)).toBe(2);
    expect(good.sent.map((email) => email.to).sort()).toEqual(others.map((one) => one.email).sort());
    // The other emails do not rest for it: a plan's, or the next failed post's.
    expect(limits.refused('tell-owners-rest')).toBeUndefined();
    expect(await toldAt(post.id)).toBeNull();
    for (let hours = 1; hours < 24; hours += 1) {
      clock.mockReturnValue(start + hours * 3_600_000);
      await anHourLater();
      await run({ send }, limits);
    }
    expect(send).toHaveBeenCalledTimes(3);
    clock.mockReturnValue(start + 24 * 3_600_000 + 60_000);
    await anHourLater();
    expect(await run(good, limits)).toBe(1);
    expect(await toldAt(post.id)).not.toBeNull();
  });

  it('takes three accounts refused in a row for the service refusing everyone: it rests, and keeps every post to tell about', async () => {
    const ids = [];
    for (let n = 0; n < 6; n++) ids.push((await failed(await owner('bluesky'))).id);
    const send = vi.fn(async () => Promise.reject(refusal('RCPT TO', 554)));
    const limits = callLimits(handle.db);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    expect(await run({ send }, limits)).toBe(0);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await run({ send }, limits)).toBe(0);
    expect(send).toHaveBeenCalledTimes(3);
    // Still refusing an hour later: one more try, and it rests again.
    clock.mockReturnValue(start + 3_601_000);
    expect(await run({ send }, limits)).toBe(0);
    expect(send).toHaveBeenCalledTimes(4);
    for (const id of ids) expect(await toldAt(id)).toBeNull();
  });

  it("never rests everyone's emails for addresses that take no mail while others do, however many there are", async () => {
    const good = memoryMailer();
    const limits = callLimits(handle.db);
    for (let n = 0; n < 5; n++) {
      const [odd, fine] = [await owner('bluesky'), await owner('bluesky')];
      await failed(odd);
      expect(await run({ send: async () => Promise.reject(refusal('RCPT TO', 550)) }, limits)).toBe(0);
      expect(limits.refused('tell-owners-rest')).toBeUndefined();
      await failed(fine);
      expect(await run(good, limits)).toBe(1);
    }
  });

  it('counts an account with two owners who are both refused once', async () => {
    const limits = callLimits(handle.db);
    for (let n = 0; n < 2; n++) {
      const who = await owner('bluesky');
      const [second] = await handle.db.insert(authUsers).values({ email: `second-${who.email}`, name: '', emailVerified: true }).returning();
      await handle.db.insert(memberships).values({ accountId: who.accountId, userId: second!.id, role: 'owner' });
      await failed(who);
    }
    const send = vi.fn(async () => Promise.reject(refusal('RCPT TO', 550)));
    expect(await run({ send }, limits)).toBe(0);
    expect(send).toHaveBeenCalledTimes(4);
    expect(limits.refused('tell-owners-rest')).toBeUndefined();
  });

  it('takes "closing" (421), a refused sign-in or a refused sender for the service, whatever the address', async () => {
    for (const error of [refusal('RCPT TO', 421), refusal('AUTH PLAIN', 535), refusal('MAIL FROM', 550)]) {
      await handle.db.execute(sql`truncate table call_limits`);
      await failed(await owner('bluesky'));
      const limits = callLimits(handle.db);
      const send = vi.fn(async () => Promise.reject(error));
      await run({ send }, limits);
      expect(send).toHaveBeenCalledTimes(1);
      expect(limits.refused('tell-owners-rest')).toBeDefined();
    }
  });

  it('goes in universal time to an account whose time zone this runtime does not know', async () => {
    const who = await owner('bluesky');
    await handle.db.update(accounts).set({ timeZone: 'Mars/Olympus' }).where(eq(accounts.id, who.accountId));
    await failed(who);
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    expect(mailer.sent[0]!.text).toContain('in universal time');
  });

  it('writes to each owner once, also when the other one could not be reached', async () => {
    const who = await owner('bluesky');
    const [second] = await handle.db.insert(authUsers).values({ email: 'second@builtiz.test', name: '', emailVerified: true }).returning();
    await handle.db.insert(memberships).values({ accountId: who.accountId, userId: second!.id, role: 'owner' });
    for (const error of [refusal('RCPT TO', 550), new Error('down')]) {
      const post = await failed(who);
      const good = memoryMailer();
      const mailer: Mailer = { send: async (email) => (good.sent.length > 0 ? Promise.reject(error) : good.send(email)) };
      expect(await run(mailer)).toBe(1);
      expect(await toldAt(post.id)).not.toBeNull();
      await anHourLater();
      expect(await run(good)).toBe(0);
    }
  });

  it('writes to an owner whose co-owner takes no mail at every failure, never a day late, and holds nobody up for it', async () => {
    const limits = callLimits(handle.db);
    const good = memoryMailer();
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const accountsHere = [];
    for (let n = 0; n < 3; n++) {
      const who = await owner('bluesky');
      // Whichever the database answers first: one dead address is the first owner's, one the second's.
      const [second] = await handle.db.insert(authUsers).values({ email: `co-${who.email}`, name: '', emailVerified: true }).returning();
      await handle.db.insert(memberships).values({ accountId: who.accountId, userId: second!.id, role: 'owner' });
      accountsHere.push({ who, dead: n % 2 === 0 ? who.email : `co-${who.email}` });
    }
    const dead = new Set(accountsHere.map((one) => one.dead));
    const send = async (email: Email) => (dead.has(email.to) ? Promise.reject(refusal('RCPT TO', 550)) : good.send(email));
    for (const hours of [0, 2, 4]) {
      clock.mockReturnValue(start + hours * 3_600_000);
      await anHourLater();
      for (const { who } of accountsHere) await failed(who);
      expect(await run({ send }, limits)).toBe(3);
    }
    expect(limits.refused('tell-owners-rest')).toBeUndefined();
  });

  it('does not make an account wait a day when one owner was refused and a cap held the other one\'s email', async () => {
    const who = await owner('bluesky');
    const [second] = await handle.db.insert(authUsers).values({ email: `co-${who.email}`, name: '', emailVerified: true }).returning();
    await handle.db.insert(memberships).values({ accountId: who.accountId, userId: second!.id, role: 'owner' });
    await failed(who);
    const limits = callLimits(handle.db);
    const send = vi.fn(async () => Promise.reject(new EmailCapReached('hour', 1)));
    send.mockRejectedValueOnce(refusal('RCPT TO', 550));
    expect(await run({ send }, limits)).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    await anHourLater();
    expect(await run(memoryMailer(), limits)).toBe(2);
  });

  it('counts one account once, whatever the emails it was refused', async () => {
    const who = await owner('bluesky');
    const limits = callLimits(handle.db);
    const mailer: Mailer = { send: async () => Promise.reject(refusal('RCPT TO', 550)) };
    const email = (to: string): Email => ({ to, subject: 'news', text: 'news' });
    for (const kind of ['failedPosts', 'payment', 'planEnds'] as const) {
      expect(await tellOwners({ db: handle.db, limits, mailer }, kind, who.accountId, { claim: async () => true, giveBack: async () => undefined, email })).toEqual({ told: 0, stop: false });
    }
  });

  it('does not add up addresses refused hours apart: a quiet day of dead mailboxes is not the service', async () => {
    const limits = callLimits(handle.db);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    for (let n = 0; n < 5; n++) {
      clock.mockReturnValue(start + n * 2 * 3_600_000);
      await failed(await owner('bluesky'));
      expect(await run({ send: async () => Promise.reject(refusal('RCPT TO', 550)) }, limits)).toBe(0);
      expect(limits.refused('tell-owners-rest')).toBeUndefined();
    }
  });

  it('keeps the posts of an account with no owner, and goes on', async () => {
    const nobody = await owner('bluesky');
    const post = await failed(nobody);
    await handle.db.delete(memberships).where(eq(memberships.accountId, nobody.accountId));
    await failed(await owner('bluesky'));
    expect(await run(memoryMailer())).toBe(1);
    expect(await toldAt(post.id)).toBeNull();
  });

  it('keeps a post to tell about when a cap held the email', async () => {
    const post = await failed(await owner('bluesky'));
    await failed(await owner('bluesky'));
    const limits = callLimits(handle.db);
    const none = cappedMailer(memoryMailer(), limits, { ...DEFAULT_EMAIL_CAPS, perHour: 1 }, () => undefined, () => undefined);
    await none.send({ to: 'someone@builtiz.test', subject: 'x', text: 'x' });
    expect(await run(none, limits)).toBe(0);
    expect(await toldAt(post.id)).toBeNull();
    // The sweep stopped there, so the other account has its try of this hour left.
    expect((await handle.pool.query(`select key from call_limits where key like 'tell-owners:%'`)).rows).toHaveLength(1);
    // Not the mail service's doing, so nobody's emails rest for it.
    expect(limits.refused('tell-owners-rest')).toBeUndefined();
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
