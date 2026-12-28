import { accounts, authUsers, memberships, posts, socialAccounts, subscriptions, type DbHandle } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emailPlans } from '../src/billing/plan-email.js';
import { callLimits, type CallLimits } from '../src/call-limit.js';
import { memoryMailer, type Mailer } from '../src/sign-in/mailer.js';
import { collide, forgetEveryone, freshDb, seedPost } from './helpers.js';

const APP = 'https://app.builtiz.test';
const DAY = 86_400_000;
/** Noon in Los Angeles. */
const NOW = new Date('2026-12-08T20:00:00Z');
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY);
let handle: DbHandle;

beforeAll(async () => {
  handle = await freshDb();
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${subscriptions}, call_limits cascade`);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(async () => {
  await handle.pool.end();
});

let n = 0;
async function subscriber(values: Partial<typeof subscriptions.$inferInsert> = {}) {
  const email = `payer-${++n}@builtiz.test`;
  const [account] = await handle.db.insert(accounts).values({ timeZone: 'America/Los_Angeles' }).returning();
  const [user] = await handle.db.insert(authUsers).values({ email, name: '', emailVerified: true }).returning();
  await handle.db.insert(memberships).values({ accountId: account!.id, userId: user!.id, role: 'owner' });
  const [row] = await handle.db.insert(subscriptions).values({ accountId: account!.id, provider: 'paddle', providerEnv: 'live', providerSubscriptionId: `sub_${n}`, providerCustomerId: `ctm_${n}`, plan: 'builder', billingInterval: 'month', status: 'active', providerUpdatedAt: NOW, ...values }).returning();
  const [x] = await handle.db.insert(socialAccounts).values({ accountId: account!.id, network: 'x', networkAccountId: `x:${n}`, handle: 'ada' }).returning();
  const post = (publishAt: Date, network = 'x') => seedPost(handle, { text: 'words', publishAt, accountId: account!.id, socialAccountId: x!.id, network });
  return { email, id: row!.id, accountId: account!.id, post };
}
/** Lets every try in: the hour between two tries for one account is tested with the failed posts. */
const open: CallLimits = { take: async () => ({ allowed: true }), refused: () => undefined, remember: () => undefined };
const run = (mailer: Mailer, at = NOW) => emailPlans({ db: handle.db, limits: open, mailer }, APP, { mode: 'live', accounts: null }, at);

describe('a payment that failed', () => {
  it('is told once, with the date X pauses and that the other networks go on', async () => {
    const who = await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    await who.post(inDays(7));
    await who.post(inDays(2));
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    expect(await run(mailer)).toBe(0);
    expect(mailer.sent[0]).toMatchObject({ to: who.email, subject: 'Your Builtiz payment failed' });
    expect(mailer.sent[0]!.text).toContain('Posting on X pauses on Mon, Dec 14, 12:00 PM (Los Angeles time), unless a payment works before then. Your other networks keep posting.');
    expect(mailer.sent[0]!.text).toContain('1 X post is scheduled after that. It goes on hold then.\n\nA post whose time passes on hold needs a new time.');
  });

  it('is told again when a later payment fails, also when Builtiz never saw the plan paid in between', async () => {
    const who = await subscriber({ status: 'past_due', pastDueSince: inDays(-3) });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    await handle.db.update(subscriptions).set({ pastDueSince: inDays(-1) }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(1);
    await handle.db.update(subscriptions).set({ status: 'active', pastDueSince: null }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(0);
  });

  it('is told the new day when the first failure turns out to be earlier, and not for a change of seconds', async () => {
    const since = inDays(-1);
    const who = await subscriber({ status: 'past_due', pastDueSince: new Date(since.getTime() + 1000) });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    // Two seconds, across the end of a minute.
    await handle.db.update(subscriptions).set({ pastDueSince: new Date(since.getTime() - 1000) }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(0);
    await handle.db.update(subscriptions).set({ pastDueSince: new Date(since.getTime() - 5 * 3_600_000) }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(1);
    expect(mailer.sent[1]!.text).toContain('Posting on X pauses on Mon, Dec 14, 7:00 AM (Los Angeles time)');
  });

  it('says X is on hold once the 7 days are over', async () => {
    await subscriber({ status: 'past_due', pastDueSince: inDays(-7) });
    const mailer = memoryMailer();
    await run(mailer);
    expect(mailer.sent[0]!.text).toContain('Posting on X is on hold until a payment works.');
  });
});

describe('a plan that ends', () => {
  it('is told in its last 7 days, once per end date, only when posts are scheduled after it', async () => {
    const who = await subscriber({ endsAt: inDays(8) });
    const mailer = memoryMailer();
    await who.post(inDays(9));
    expect(await run(mailer)).toBe(0);
    expect(await run(mailer, inDays(1))).toBe(1);
    expect(await run(mailer, inDays(2))).toBe(0);
    expect(mailer.sent[0]).toMatchObject({ to: who.email, subject: 'Your Builtiz Builder plan ends soon' });
    expect(mailer.sent[0]!.text).toContain('Your Builder plan ends on Wed, Dec 16, 12:00 PM (Los Angeles time).');
    expect(mailer.sent[0]!.text).toContain('1 post is scheduled after that. Free covers 15 posts a month and none on X.');
    await handle.db.update(subscriptions).set({ endsAt: inDays(8.5) }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer, inDays(2))).toBe(1);
  });

  it('says nothing while no post is scheduled after it, then tells once one is', async () => {
    const who = await subscriber({ endsAt: inDays(3) });
    await who.post(inDays(2));
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
    await who.post(inDays(4));
    expect(await run(mailer)).toBe(1);
  });

  it('is told again when the cancel was taken back and then chosen again for the same date', async () => {
    const who = await subscriber({ endsAt: inDays(3) });
    await who.post(inDays(4));
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(1);
    await handle.db.update(subscriptions).set({ endsAt: null }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(0);
    await handle.db.update(subscriptions).set({ endsAt: inDays(3) }).where(eq(subscriptions.id, who.id));
    expect(await run(mailer)).toBe(1);
  });

  it('says nothing when the cancel was taken back, or the plan already ended', async () => {
    const kept = await subscriber({ endsAt: null });
    const gone = await subscriber({ endsAt: inDays(-1), status: 'canceled' });
    await kept.post(inDays(4));
    await gone.post(inDays(4));
    expect(await run(memoryMailer())).toBe(0);
  });
});

describe('both', () => {
  it('wait for the day in the zone of the account', async () => {
    await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    const mailer = memoryMailer();
    expect(await run(mailer, new Date('2026-12-08T16:59:00Z'))).toBe(0); // 8:59
    expect(await run(mailer, new Date('2026-12-09T05:00:00Z'))).toBe(0); // 21:00
    expect(await run(mailer, new Date('2026-12-08T17:00:00Z'))).toBe(1); // 9:00
  });

  it('rest too while the emails about failed posts rest: one mail service carries both', async () => {
    await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    const limits = callLimits(handle.db);
    limits.remember('tell-owners-rest', 60);
    const mailer = memoryMailer();
    const plans = (counted: CallLimits) => emailPlans({ db: handle.db, limits: counted, mailer }, APP, { mode: 'live', accounts: null }, NOW);
    expect(await plans(limits)).toBe(0);
    expect(await plans(callLimits(handle.db))).toBe(1);
  });

  it('go in universal time to an account whose time zone this runtime does not know', async () => {
    const odd = await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    await handle.db.update(accounts).set({ timeZone: 'Mars/Olympus' }).where(eq(accounts.id, odd.accountId));
    await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(2);
    expect(mailer.sent.find((email) => email.to === odd.email)!.text).toContain('(universal time)');
  });

  it('stop for this sweep at the first email not taken', async () => {
    for (let n = 0; n < 3; n++) await subscriber({ status: 'past_due', pastDueSince: inDays(-1) });
    const send = vi.fn(async () => Promise.reject(new Error('down')));
    expect(await run({ send })).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('read only the world BILLING names, and on the sandbox only its accounts', async () => {
    const other = await subscriber({ providerEnv: 'sandbox', status: 'past_due', pastDueSince: inDays(-1) });
    const mailer = memoryMailer();
    expect(await run(mailer)).toBe(0);
    const sandbox = (listed: string[]) => emailPlans({ db: handle.db, limits: open, mailer }, APP, { mode: 'sandbox', accounts: listed }, NOW);
    expect(await sandbox([])).toBe(0);
    expect(await sandbox(['00000000-0000-0000-0000-000000000000'])).toBe(0);
    expect(await sandbox([other.accountId])).toBe(1);
    expect(await emailPlans({ db: handle.db, limits: open, mailer }, APP, { mode: 'free', accounts: null }, NOW)).toBe(0);
  });

  it.each([
    ['payment', { status: 'past_due', pastDueSince: inDays(-1) }],
    ['end', { endsAt: inDays(3) }],
  ] as const)('give the claim back when the email reached nobody, and two sweeps at once write once (%s)', async (_kind, values) => {
    const who = await subscriber(values);
    await who.post(inDays(4));
    expect(await run({ send: async () => Promise.reject(new Error('down')) })).toBe(0);
    const mailer = memoryMailer();
    expect((await collide(handle, 'select 1 from subscriptions for update', () => run(mailer))).sort()).toEqual([0, 1]);
    expect(mailer.sent).toHaveLength(1);
  });
});
