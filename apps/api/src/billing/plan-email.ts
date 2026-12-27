import { PLANS, type PlanName } from '@builtiz/contracts';
import { accounts, subscriptions } from '@builtiz/db';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { cityTime } from '../city-time.js';
import { button, say, writeEmail } from '../email-template.js';
import { privateMailResult, type Email } from '../sign-in/mailer.js';
import { tellOwners, type TellDeps } from '../tell-owners.js';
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
 * A failed payment is told once, and again when the date it named is no longer right: a later payment failed, or the
 * provider's notice put the first failure at an earlier time. A plan's end is told once per end date, in its last 7
 * days, and only while posts are scheduled after it: with none, nothing stops. Both between 9:00 and 21:00 in the
 * account's time zone, on the database's clock; a test may name the time. How each is claimed: `tellOwners`.
 */
export async function emailPlans(deps: TellDeps, appUrl: string, billing: Pick<Billing, 'mode' | 'accounts'>, at?: Date): Promise<number> {
  const { db } = deps;
  const world = billing.mode;
  if (world === 'free' || billing.accounts?.length === 0) return 0;
  let sent = 0;
  await privateMailResult('plan', () => undefined, async () => {
    const now = at ?? new Date((await db.execute<{ now: string }>(sql`select now() as now`)).rows[0]!.now);
    const moment = sql`${now.toISOString()}::timestamptz`;
    // A cancel taken back: the same end date, chosen again, is told again.
    await db.update(subscriptions).set({ endToldFor: null }).where(and(isNotNull(subscriptions.endToldFor), isNull(subscriptions.endsAt)));
    const xEndsAt = sql`(${subscriptions.pastDueSince} + make_interval(days => ${PAST_DUE_GRACE_DAYS}))`;
    // Another date than the one told. The email says it to the minute, so one put right by seconds is no news.
    const another = (date: typeof subscriptions.endsAt | typeof subscriptions.pastDueSince, told: typeof subscriptions.endToldFor | typeof subscriptions.pastDueToldFor) =>
      sql`(${told} is null or abs(extract(epoch from (${date} - ${told}))) >= 60)`;
    const paymentDue = and(eq(subscriptions.status, 'past_due'), isNotNull(subscriptions.pastDueSince), another(subscriptions.pastDueSince, subscriptions.pastDueToldFor));
    const endDue = and(
      inArray(subscriptions.status, ['active', 'past_due']),
      sql`${subscriptions.endsAt} > ${moment} and ${subscriptions.endsAt} <= ${moment} + make_interval(days => ${PLAN_ENDS_DAYS})`,
      another(subscriptions.endsAt, subscriptions.endToldFor),
    );
    // Posts still to go after a time, as the person counts them: one per draft.
    const after = (time: ReturnType<typeof sql>, onX: boolean) =>
      sql<number>`(select count(distinct p.draft_id)::int from posts p where p.account_id = subscriptions.account_id and p.status = 'scheduled' and p.publish_at >= ${time} ${onX ? sql`and p.network = 'x'` : sql``})`.mapWith(Number);
    const rows = await db
      .select({
        id: subscriptions.id,
        accountId: subscriptions.accountId,
        plan: subscriptions.plan,
        pastDueSince: subscriptions.pastDueSince,
        pastDueToldFor: subscriptions.pastDueToldFor,
        endsAt: subscriptions.endsAt,
        endToldFor: subscriptions.endToldFor,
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
      .orderBy(sql`random()`)
      .limit(200);
    for (const row of rows) {
      // Each row on its own: one that cannot be read (a time zone this runtime does not know) never stops the others.
      const stop = await privateMailResult('plan', () => false, async () => {
        const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: row.timeZone ?? 'UTC' }).format(now));
        if (hour < 9 || hour >= 21) return false;
        const common = { plan: row.plan, timeZone: row.timeZone, appUrl, now };
        const { pastDueSince, endsAt } = row;
        if (row.paymentDue && pastDueSince && row.xEndsAt !== null) {
          const ends = new Date(row.xEndsAt);
          const payment = await tellOwners(deps, 'payment', row.accountId, {
            claim: async () => (await db.update(subscriptions).set({ pastDueToldFor: pastDueSince }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.pastDueSince, pastDueSince), paymentDue)).returning({ id: subscriptions.id }))[0],
            giveBack: () => db.update(subscriptions).set({ pastDueToldFor: row.pastDueToldFor }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.pastDueToldFor, pastDueSince))),
            email: (to) => paymentFailedEmail({ ...common, to, xEndsAt: ends, over: ends <= now, waiting: row.xWaiting }),
          });
          sent += payment.told;
          if (payment.stop) return true;
        }
        if (row.endDue && endsAt && row.endWaiting > 0) {
          const end = await tellOwners(deps, 'planEnds', row.accountId, {
            claim: async () => (await db.update(subscriptions).set({ endToldFor: endsAt }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.endsAt, endsAt), endDue)).returning({ id: subscriptions.id }))[0],
            giveBack: () => db.update(subscriptions).set({ endToldFor: row.endToldFor }).where(and(eq(subscriptions.id, row.id), eq(subscriptions.endToldFor, endsAt))),
            email: (to) => planEndsEmail({ ...common, to, endsAt, waiting: row.endWaiting }),
          });
          sent += end.told;
          if (end.stop) return true;
        }
        return false;
      });
      if (stop) break;
    }
  });
  return sent;
}
