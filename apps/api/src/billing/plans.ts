import { PLAN_NAMES, PLANS, type PlanLimits, type PlanName } from '@builtiz/contracts';
import { xLinks } from '@builtiz/connectors';
import { posts, subscriptions, type Database, type Post, type TxDatabase } from '@builtiz/db';
import { and, eq, gte, inArray, isNotNull, lt, ne, not, notInArray, or, isNull, sql } from 'drizzle-orm';
import { nothingCanStillPost } from '../late-success.js';

/**
 * Plans and their limits in the engine (the billing slice, pull request 1; `docs/research/2026-12-08-billing`).
 *
 * BILLING: `off` (the default: a self-hosted copy, and the hosted copy until the launch gates pass), `sandbox` or
 * `live`. Off, nothing here applies and every count is as it was before plans: no plan, no lock, no new refusal.
 * BILLING_ACCOUNTS: with `sandbox`, the only accounts plans apply to, comma-separated account ids; everyone else
 * keeps today's behaviour. The plan is the account's subscription in that world (`subscriptions`), else Free. On the
 * sandbox only, until checkout exists (pull request 4), an id may name the plan it has without one (`<id>=builder`).
 * `live` reads subscriptions only, and an `=plan` is refused at start-up: an address never grants a paid plan there.
 * `live` itself is refused at start-up until checkout exists (`CHECKOUT_READY`).
 */
export const BILLING_MODES = ['off', 'sandbox', 'live'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

/**
 * Whether checkout exists (billing pull request 4). Until then `live` is refused at start-up: on live the job binds a
 * new subscription to an account only through a checkout Builtiz's server made, so every paying person would be on Free.
 */
export const CHECKOUT_READY = false;

type Reader = Database | TxDatabase;

/** The plan an account is on now, with the limits in force. */
export interface PlanInForce {
  name: PlanName;
  limits: Readonly<PlanLimits>;
  /**
   * On Free after a paid plan ended (a cancel, a pause, a refund, a chargeback): when it ended. Free's counts start no
   * earlier (decided 11 Dec 2026), so posts sent under the plan take none of Free's month. Absent otherwise.
   */
  freeSince?: Date;
}

export interface Billing {
  mode: Exclude<BillingMode, 'off'>;
  /** The plan in force for the account. Null: no plan counts this account (not in `BILLING_ACCOUNTS` on the sandbox). */
  planOf(db: Reader, accountId: string): Promise<PlanInForce | null>;
  /** The only accounts plans apply to (the sandbox's `BILLING_ACCOUNTS`); null on live, where they apply to everyone. */
  accounts: readonly string[] | null;
}

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * BILLING and BILLING_ACCOUNTS, read once at start-up. Undefined: billing is off. Throws a sentence for a value
 * that is not one of the shapes above, so a typing slip never turns plans on or off quietly.
 */
export function readBilling(env: Record<string, string | undefined>): Billing | undefined {
  const mode = (env.BILLING?.trim() || 'off').toLowerCase();
  if (!(BILLING_MODES as readonly string[]).includes(mode)) throw new Error(`BILLING must be off, sandbox or live, not "${mode}".`);
  if (mode === 'off') return undefined;
  // X's monthly counts are asked of X's check before Schedule, which only the hosted copy turns on.
  if (env.X_POST_CAPS?.trim() !== 'on') throw new Error('BILLING needs X_POST_CAPS=on: plans count X posts through its check before Schedule.');
  const listed = new Map<string, PlanName>();
  for (const entry of (env.BILLING_ACCOUNTS ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean)) {
    const [id = '', plan, ...rest] = entry.split('=');
    if (!ACCOUNT_ID.test(id) || rest.length > 0) throw new Error(`BILLING_ACCOUNTS holds account ids, each optionally with "=builder" or "=pro", separated by commas. "${entry}" is not one.`);
    if (plan !== undefined && !(PLAN_NAMES as readonly string[]).includes(plan)) throw new Error(`BILLING_ACCOUNTS: "${plan}" is not a plan. Use free, builder or pro.`);
    if (plan !== undefined && mode === 'live') throw new Error('BILLING_ACCOUNTS cannot name a plan with BILLING=live: plans come from the payment provider there.');
    listed.set(id, (plan as PlanName | undefined) ?? 'free');
  }
  if (mode === 'live' && !CHECKOUT_READY) throw new Error('BILLING=live needs checkout, which is not built yet. Use off or sandbox.');
  return billingFor(mode as 'sandbox' | 'live', listed);
}

/**
 * The plans of one world, from settings already checked. Start-up goes through `readBilling`; tests reach `live`
 * here while `readBilling` refuses it.
 */
export function billingFor(world: 'sandbox' | 'live', listed: ReadonlyMap<string, PlanName> = new Map()): Billing {
  return {
    mode: world,
    accounts: world === 'sandbox' ? [...listed.keys()] : null,
    planOf: async (db, accountId) => {
      // The sandbox counts only the listed accounts; everyone else keeps today's behaviour.
      if (world === 'sandbox' && !listed.has(accountId)) return null;
      const paid = await paidPlanOf(db, accountId, world);
      if (paid !== 'none') return paid;
      // On the sandbox only, a listed account that never had a subscription may name its plan until checkout exists
      // (pull request 4). Once it has one, the subscription alone says: a cancel or a refund falls to Free.
      const name = world === 'sandbox' ? (listed.get(accountId) ?? 'free') : 'free';
      return { name, limits: PLANS[name] };
    },
  };
}

/** How long a failed payment keeps the whole plan (8 Dec 2026, question 4): then X waits; the other networks keep it. */
export const PAST_DUE_GRACE_DAYS = 7;

/**
 * The plan a subscription pays for in this world: `active` (a scheduled cancel stays active until its date) or
 * `past_due`, never `paused` or `canceled`. Past the grace of a failed payment, judged by the database's clock, the
 * plan has no X until the payment goes through. A sandbox row grants nothing on live, nor the reverse.
 */
async function paidPlanOf(db: Reader, accountId: string, world: 'sandbox' | 'live'): Promise<PlanInForce | 'none'> {
  const [row] = await db
    .select({
      plan: subscriptions.plan,
      status: subscriptions.status,
      providerUpdatedAt: subscriptions.providerUpdatedAt,
      graceOver: sql<boolean>`${subscriptions.status} = 'past_due' and ${subscriptions.pastDueSince} is not null and ${subscriptions.pastDueSince} + make_interval(days => ${PAST_DUE_GRACE_DAYS}) <= now()`,
    })
    .from(subscriptions)
    .where(and(eq(subscriptions.accountId, accountId), eq(subscriptions.providerEnv, world)))
    // A plan that is paid for first, else any row (the account had a subscription: Free now).
    // Among ended rows, the one that ended last, so the end Free counts from is the same at every read.
    .orderBy(sql`case when ${subscriptions.status} in ('active', 'past_due') then 0 else 1 end`, sql`${subscriptions.providerUpdatedAt} desc`)
    .limit(1);
  if (!row) return 'none';
  // Ended: the provider's time of the paused or canceled state is when the plan ended (a canceled subscription does not
  // change again; a paused one changes only to come back).
  if (row.status !== 'active' && row.status !== 'past_due') return { name: 'free', limits: PLANS.free, freeSince: row.providerUpdatedAt };
  const limits = PLANS[row.plan];
  return { name: row.plan, limits: row.graceOver ? { ...limits, xPostsPerMonth: 0, xLinkPostsPerMonth: 0 } : limits };
}

/**
 * The account's plan lock: every count of the plan's posts that can write (Schedule, a change to waiting posts, the
 * claim of an X post, a connect) takes it, so two of them cannot both take the month's last post or account place.
 *
 * The order, so no two of them cross: a transaction locks, before the plan's lock, every row that another holder
 * of the plan's lock could be waiting on; rows it writes after the plan's lock are either locked by it already, or
 * new, or guarded by a draft's or social account's row it locked before. The per-account advisory lock of
 * `schedule-checks.ts` comes after the plan's.
 * - Schedule: the draft's row, the social accounts' rows (shared), the plan, the account's schedule check; then it
 *   sets aside the draft's own failed or held posts and writes new ones, all guarded by the draft's row.
 * - Update post, a new time, Undo, a move: the draft's row where it takes one, the post rows, then the plan.
 * - The claim of an X post: the post's row, then the plan.
 * - A reconnect of a disconnected account (`planRefusesConnect`): the social account's row, its posts on hold and to
 *   check (the rows `saveConnection` writes), then the plan.
 * - The billing job's settle (`settlePlanPosts`): the plan, then the posts' rows without waiting, so it is the side
 *   that yields: a row someone holds ends its try at once, and it is tried again.
 * A path that took the plan's lock and then waited for a row another path holds while waiting for the plan would
 * deadlock: each crossing found has a test that forces it (`apps/api/test/billing.test.ts`).
 */
export async function lockPlan(tx: TxDatabase, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`plan:${accountId}`}))`);
}

const monthOf = (at: Date) => {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const next = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  return { start, next };
};

/** The first instant of the UTC month after `at`: when a month's count starts again. */
export const nextMonth = (at: Date): Date => monthOf(at).next;

/**
 * The span of `at`'s UTC month that the plan's posts a month count: from the month's start, or from when a paid plan
 * ended if that is later (`freeSince`), to the next month. Schedule's count, the claim's and the billing job's use it.
 */
export function countedMonth(plan: PlanInForce, at: Date): { start: Date; next: Date } {
  const { start, next } = monthOf(at);
  // Ended after this month: nothing in it counts (an empty span).
  if (plan.freeSince && plan.freeSince >= next) return { start: next, next };
  return { start: plan.freeSince && plan.freeSince > start ? plan.freeSince : start, next };
}

/**
 * A failed post that may still turn out posted: a try armed within `LATE_SUCCESS_MINUTES` whose outcome is not one
 * that sent nothing. The plan counts it, so a late success never takes a post past the month's count.
 */
const mayStillPost = and(eq(posts.status, 'failed'), not(nothingCanStillPost));

/**
 * A post that is on its way or went (never canceled, nor failed for good), and not held because the plan did not
 * cover it.
 */
const counted = or(
  and(notInArray(posts.status, ['canceled', 'failed']), or(ne(posts.status, 'on_hold'), isNull(posts.problem), ne(posts.problem, 'needs_plan'))),
  mayStillPost,
);

/**
 * The post being checked: its own draft on its own social account (Schedule again replaces that post), and the
 * waiting post itself where one is checked again (`postId`: a move to another account leaves it where it was).
 */
const notThis = (except: { draftId: string; socialAccountId: string; postId?: string }) =>
  and(or(ne(posts.draftId, except.draftId), ne(posts.socialAccountId, except.socialAccountId)), except.postId ? ne(posts.id, except.postId) : undefined);

/**
 * The plan's posts on X (`onX`) or on the other networks, of every social account of the person, from `since` to
 * `until` (the end of that month by default), the post being checked left out. Walks `posts_account_publish_at_idx`.
 */
export async function planPostsSince(
  tx: Reader,
  accountId: string,
  onX: boolean,
  since: Date,
  except: { draftId: string; socialAccountId: string; postId?: string },
  until: Date = nextMonth(since),
): Promise<Array<{ text: string; publishAt: Date }>> {
  return tx
    .select({ text: posts.text, publishAt: posts.publishAt })
    .from(posts)
    .where(
      and(
        eq(posts.accountId, accountId),
        gte(posts.publishAt, since),
        lt(posts.publishAt, until),
        isNotNull(posts.socialAccountId),
        onX ? eq(posts.network, 'x') : and(ne(posts.network, 'x'), ne(posts.network, 'fake')),
        counted,
        notThis(except),
      ),
    );
}

/**
 * Free's posts a month off X (8 Dec 2026, question 5: each post to each account, UTC month), before Schedule.
 * `earlier`: the places of the same press already let through, which are not written yet. Undefined: the plan has no
 * such limit, or the network is X (counted by X's check).
 */
export async function offXCount(
  tx: Reader,
  plan: PlanInForce,
  input: { accountId: string; socialAccountId: string; draftId: string; publishAt: Date; earlier: number; postId?: string },
): Promise<{ kind: 'fits'; used: number; of: number } | { kind: 'full'; until: Date } | undefined> {
  const of = plan.limits.postsPerMonth;
  if (of === null) return undefined;
  const { start, next } = countedMonth(plan, input.publishAt);
  const posted = await planPostsSince(tx, input.accountId, false, start, { draftId: input.draftId, socialAccountId: input.socialAccountId, ...(input.postId ? { postId: input.postId } : {}) }, next);
  const used = posted.length + input.earlier;
  if (used >= of) return { kind: 'full', until: next };
  return { kind: 'fits', used: used + 1, of };
}

/**
 * At the claim of a post (`publisher.ts`): whether the plan in force still covers it (8 Dec 2026, question 3; off X
 * on a plan with posts a month, Free, 11 Dec, the same way below).
 * Counts X posts that went or are going this month, by their own time (posted, being posted, or being checked), the
 * post itself left out, under the plan lock, so two claims at once cannot both take the last one. Posts scheduled
 * later in the month are not counted: a smaller plan holds only the posts past its count, in their order. Answers
 * `needs_plan` to hold the post, or undefined to go. With no plan counting the account, or off X on a plan with no
 * posts a month: undefined.
 */
export function planHold(billing: Billing | undefined): ((tx: TxDatabase, post: Post) => Promise<'needs_plan' | undefined>) | undefined {
  if (!billing) return undefined;
  return async (tx, post) => {
    if (!post.socialAccountId || post.network === 'fake') return undefined;
    const plan = await billing.planOf(tx, post.accountId);
    if (!plan) return undefined;
    if (post.network !== 'x') {
      // Free's posts a month off X (decided 11 Dec 2026): the backstop for a post sent by a path Schedule's count did
      // not see, such as a reconnect sending the posts it held after a plan ended. Counted as for X: what went or is
      // going in the post's UTC month (from when a paid plan ended, if later), every network but X together.
      const of = plan.limits.postsPerMonth;
      if (of === null) return undefined;
      await lockPlan(tx, post.accountId);
      const { start, next } = countedMonth(plan, post.publishAt);
      const went = await tx
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            eq(posts.accountId, post.accountId),
            gte(posts.publishAt, start),
            lt(posts.publishAt, next),
            isNotNull(posts.socialAccountId),
            ne(posts.network, 'x'),
            ne(posts.network, 'fake'),
            or(inArray(posts.status, ['posted', 'publishing', 'unconfirmed']), mayStillPost),
            ne(posts.id, post.id),
          ),
        );
      return went.length >= of ? 'needs_plan' : undefined;
    }
    if (plan.limits.xPostsPerMonth === 0) return 'needs_plan';
    await lockPlan(tx, post.accountId);
    const { start, next } = monthOf(post.publishAt);
    const went = await tx
      .select({ text: posts.text })
      .from(posts)
      .where(
        and(
          eq(posts.accountId, post.accountId),
          gte(posts.publishAt, start),
          lt(posts.publishAt, next),
          eq(posts.network, 'x'),
          or(inArray(posts.status, ['posted', 'publishing', 'unconfirmed']), mayStillPost),
          ne(posts.id, post.id),
        ),
      );
    if (went.length >= plan.limits.xPostsPerMonth) return 'needs_plan';
    if (xLinks(post.text).length > 0 && went.filter((one) => xLinks(one.text).length > 0).length >= plan.limits.xLinkPostsPerMonth) return 'needs_plan';
    return undefined;
  };
}

/**
 * Accounts past a failed payment's 7 days that still have X posts waiting ahead (not yet held): the worker's sweep
 * settles each (`settlePlanPosts`), so they are held ahead of their time. Not a window of time: a worker that was down
 * when the 7 days ended catches up at its next sweep, and an account already settled is not listed again. On the
 * sandbox, only the accounts plans apply to: the settle changes nothing for the others, which would be listed forever.
 */
export async function graceEndedWithPostsWaiting(db: Reader, billing: Pick<Billing, 'mode' | 'accounts'>): Promise<string[]> {
  const world = billing.mode;
  if (billing.accounts && billing.accounts.length === 0) return [];
  const rows = await db
    .select({ accountId: subscriptions.accountId })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.providerEnv, world),
        billing.accounts ? inArray(subscriptions.accountId, [...billing.accounts]) : undefined,
        eq(subscriptions.status, 'past_due'),
        sql`${subscriptions.pastDueSince} + make_interval(days => ${PAST_DUE_GRACE_DAYS}) <= now()`,
        sql`exists (select 1 from posts p where p.account_id = subscriptions.account_id and p.network = 'x' and p.status = 'scheduled' and p.publish_at > now())`,
      ),
    );
  return rows.map((row) => row.accountId);
}
