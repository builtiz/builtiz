import { PLANS, type PlanName } from '@builtiz/contracts';
import { accounts, authUsers, memberships, subscriptions, type Database } from '@builtiz/db';
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { cityTime } from '../city-time.js';
import { button, say, writeEmail } from '../email-template.js';
import { privateMailResult, type Email, type Mailer } from '../sign-in/mailer.js';
import { PAST_DUE_GRACE_DAYS, type Billing } from './plans.js';

/**
 * The two emails about a plan that is about to stop covering posts: a payment that failed, and a cancel the person
 * scheduled. Each names the date posts stop, and which ones: after a failed payment only X waits (Register 8 Dec 2026,
 * question 4), and after a plan ends Free's limits apply. A failure of the payment itself is the provider's to explain.
 */
type PaidPlan = Exclude<PlanName, 'free'>;
const PLAN_WORDS: Record<PaidPlan, string> = { builder: 'Builder', pro: 'Pro' };

const planButton = (appUrl: string) => button('Open Plan and billing', `${appUrl}/settings/plan`);

export function paymentFailedEmail(input: {
  to: string;
  plan: PaidPlan;
  /** When posting on X pauses: 7 days after the payment first failed. */
  xEndsAt: Date;
  /** That time has passed. */
  over: boolean;
  /** X posts scheduled after it. */
  waiting: number;
  timeZone: string | null;
  appUrl: string;
  now?: Date;
}): Email {
  const one = input.waiting === 1;
  return writeEmail({
    to: input.to,
    subject: 'Your Builtiz payment failed',
    preview: input.over ? 'Posting on X is on hold until a payment works.' : 'Update your payment method to keep posting on X.',
    blocks: [
      say(`The payment for your ${PLAN_WORDS[input.plan]} plan failed.`),
      say(`${input.over ? 'Posting on X is on hold until a payment works.' : `Posting on X pauses on ${cityTime(input.xEndsAt, input.timeZone, input.now)}, unless a payment works before then.`} Your other networks keep posting.`),
      ...(!input.over && input.waiting > 0 ? [say(`${one ? '1 X post is' : `${input.waiting} X posts are`} scheduled after that. ${one ? 'It goes' : 'They go'} on hold then.`), say('A post whose time passes on hold needs a new time.')] : []),
      say('Update your payment method in Plan and billing:'),
      planButton(input.appUrl),
    ],
  });
}

export function planEndsEmail(input: { to: string; plan: PaidPlan; endsAt: Date; /** Posts scheduled after the end. */ waiting: number; timeZone: string | null; appUrl: string; now?: Date }): Email {
  const plan = PLAN_WORDS[input.plan];
  return writeEmail({
    to: input.to,
    subject: `Your Builtiz ${plan} plan ends soon`,
    preview: 'Posts that Free does not cover will wait on hold.',
    blocks: [
      say(`Your ${plan} plan ends on ${cityTime(input.endsAt, input.timeZone, input.now)}. After that, your account is on Free.`),
      say(`${input.waiting === 1 ? '1 post is' : `${input.waiting} posts are`} scheduled after that. Free covers ${PLANS.free.postsPerMonth} posts a month and none on X. Posts it does not cover wait on hold, and nothing is deleted.`),
      say('To keep your plan, open Plan and billing before then:'),
      planButton(input.appUrl),
    ],
  });
}

/** How long before a plan ends its owners hear. */
const PLAN_ENDS_DAYS = 7;

/**
 * Sends the plan emails that are due. Answers how many went out. A failure is logged and never thrown.
 *
 * A failed payment is told once, until the plan is no longer past due. A plan's end is told once per end date, in its
 * last 7 days, and only while posts are scheduled after it: with none, nothing stops. Both between 9:00 and 21:00 in
 * the account's time zone, on the database's clock; a test may name the time. Each is claimed by a conditional update
 * before it is sent, and given back when it reached nobody.
 */
export async function emailPlans(db: Database, mailer: Mailer, appUrl: string, billing: Pick<Billing, 'mode' | 'accounts'>, at?: Date): Promise<number> {
  const world = billing.mode;
  if (world === 'free' || billing.accounts?.length === 0) return 0;
  let sent = 0;
  await privateMailResult('plan', () => undefined, async () => {
    const now = at ?? new Date((await db.execute<{ now: string }>(sql`select now() as now`)).rows[0]!.now);
    const moment = sql`${now.toISOString()}::timestamptz`;
    await db.update(subscriptions).set({ pastDueEmailedAt: null }).where(and(isNotNull(subscriptions.pastDueEmailedAt), ne(subscriptions.status, 'past_due')));
    const xEndsAt = sql`(${subscriptions.pastDueSince} + make_interval(days => ${PAST_DUE_GRACE_DAYS}))`;
    const paymentDue = and(eq(subscriptions.status, 'past_due'), isNotNull(subscriptions.pastDueSince), isNull(subscriptions.pastDueEmailedAt));
    const endDue = and(
      inArray(subscriptions.status, ['active', 'past_due']),
      sql`${subscriptions.endsAt} > ${moment} and ${subscriptions.endsAt} <= ${moment} + make_interval(days => ${PLAN_ENDS_DAYS})`,
      sql`${subscriptions.endEmailedFor} is distinct from ${subscriptions.endsAt}`,
    );
    // Posts still to go after a time, as the person counts them: one per draft.
    const after = (time: ReturnType<typeof sql>, onX: boolean) =>
      sql<number>`(select count(distinct p.draft_id)::int from posts p where p.account_id = subscriptions.account_id and p.status = 'scheduled' and p.publish_at >= ${time} ${onX ? sql`and p.network = 'x'` : sql``})`.mapWith(Number);
    const rows = await db
      .select({
        id: subscriptions.id,
        accountId: subscriptions.accountId,
        plan: subscriptions.plan,
        endsAt: subscriptions.endsAt,
        timeZone: accounts.timeZone,
        paymentDue: sql<boolean>`coalesce(${paymentDue}, false)`,
        endDue: sql<boolean>`coalesce(${endDue}, false)`,
        xEndsAt: sql<number | null>`extract(epoch from ${xEndsAt}) * 1000`.mapWith(Number),
        xWaiting: after(xEndsAt, true),
        endWaiting: after(sql`subscriptions.ends_at`, false),
      })
      .from(subscriptions)
      .innerJoin(accounts, eq(accounts.id, subscriptions.accountId))
      .where(and(eq(subscriptions.providerEnv, world), billing.accounts ? inArray(subscriptions.accountId, [...billing.accounts]) : undefined, or(paymentDue, endDue)))
      .limit(200);
    for (const row of rows) {
      const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: row.timeZone ?? 'UTC' }).format(now));
      if (hour < 9 || hour >= 21) continue;
      const common = { plan: row.plan, timeZone: row.timeZone, appUrl, now };
      if (row.paymentDue && row.xEndsAt !== null) {
        const ends = new Date(row.xEndsAt);
        sent += await tellOwners(db, mailer, row, {
          claim: () => db.update(subscriptions).set({ pastDueEmailedAt: now }).where(and(eq(subscriptions.id, row.id), paymentDue)).returning({ id: subscriptions.id }),
          giveBack: () => db.update(subscriptions).set({ pastDueEmailedAt: null }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.pastDueEmailedAt, now))),
          email: (to) => paymentFailedEmail({ ...common, to, xEndsAt: ends, over: ends <= now, waiting: row.xWaiting }),
        });
      }
      if (row.endDue && row.endsAt && row.endWaiting > 0) {
        const endsAt = row.endsAt;
        sent += await tellOwners(db, mailer, row, {
          claim: () => db.update(subscriptions).set({ endEmailedFor: endsAt }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.endsAt, endsAt), endDue)).returning({ id: subscriptions.id }),
          giveBack: () => db.update(subscriptions).set({ endEmailedFor: null }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.endEmailedFor, endsAt))),
          email: (to) => planEndsEmail({ ...common, to, endsAt, waiting: row.endWaiting }),
        });
      }
    }
  });
  return sent;
}

/** One email to each owner of the account, claimed first and given back when it reached none. Answers how many went out. */
async function tellOwners(
  db: Database,
  mailer: Mailer,
  { accountId }: { accountId: string },
  step: { claim: () => Promise<unknown[]>; giveBack: () => Promise<unknown>; email: (to: string) => Email },
): Promise<number> {
  return privateMailResult('plan', () => 0, async () => {
    if ((await step.claim()).length === 0) return 0;
    let told = 0;
    try {
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      // Each owner on their own: one address that fails never stops the others.
      for (const owner of owners) told += await privateMailResult('plan', () => 0, async () => (await mailer.send(step.email(owner.email)), 1));
    } finally {
      if (told === 0) await step.giveBack();
    }
    return told;
  });
}
