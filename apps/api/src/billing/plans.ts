import { PAID_CHECKOUT_READY, PLAN_NAMES, PLANS, type PlanLimits, type PlanName, type PlanUsage } from '@builtiz/contracts';
import { xCountsAsLinkPost } from '@builtiz/connectors';
import { accounts, postMedia, posts, sandboxCheckouts, subscriptions, inTransaction, type Database, type Post, type TxDatabase } from '@builtiz/db';
import { and, eq, gte, inArray, isNotNull, lt, ne, not, notInArray, or, isNull, sql } from 'drizzle-orm';
import type { CompletedCheckout, ProviderEnv } from './provider.js';
import { nothingCanStillPost } from '../late-success.js';

/**
 * Plans and their limits in the engine (the billing slice, pull request 1; `docs/research/2026-12-08-billing`).
 *
 * BILLING: `off` (default), `free`, `sandbox` or `live`. Off applies no plan. Free enrolls new accounts in the
 * Free plan without a payment provider. Existing accounts keep their access.
 * BILLING_ACCOUNTS: with `sandbox`, the only accounts plans apply to, comma-separated account ids; everyone else
 * keeps today's behaviour. The plan is the account's subscription in that world (`subscriptions`), else Free. On the
 * sandbox only, until checkout exists (pull request 4), an id may name the plan it has without one (`<id>=builder`).
 * `live` reads subscriptions only, and an `=plan` is refused at start-up: an address never grants a paid plan there.
 * `live` itself is refused at start-up until the shared checkout release gate opens.
 */
export const BILLING_MODES = ['off', 'sandbox', 'live', 'free'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

/** One release gate for the API, web checkout and public pricing. */
export const CHECKOUT_READY = PAID_CHECKOUT_READY;

// A completed transaction may release its reservation only once its own subscription has actually ended.
// Both the checkout request and the reconciliation worker use the database clock and the same owner check.
export function endedCheckout(db: Database | TxDatabase, accountId: string, env: ProviderEnv, completed: CompletedCheckout) {
  return db.select({ id: subscriptions.id }).from(subscriptions).where(and(
    eq(subscriptions.accountId, accountId),
    eq(subscriptions.provider, 'paddle'),
    eq(subscriptions.providerEnv, env),
    eq(subscriptions.providerSubscriptionId, completed.subscriptionId),
    eq(subscriptions.providerCustomerId, completed.customerId),
    eq(subscriptions.status, 'canceled'),
    sql`${subscriptions.stoppedAt} <= now()`,
  )).limit(1);
}

type Reader = Database | TxDatabase;

/**
 * A paid plan's billing period, as the payment provider holds it: the plan's months follow it (11 Dec 2026, 8). On a
 * monthly plan the period is the month; on a yearly one it is cut into months from its start.
 */
export interface PlanPeriod {
  startsAt: Date;
  endsAt: Date;
  interval: 'month' | 'year';
}

/** The plan an account is on now, with the limits in force. */
export interface PlanInForce {
  name: PlanName;
  limits: Readonly<PlanLimits>;
  /**
   * The instant the plan's months are counted from (11 Dec 2026, 8 and 10): on a paid plan, its period's start; on
   * Free after a paid plan ended, when it ended (if after sign-up); otherwise the exact time the person signed up
   * (`accounts.created_at`). Always set.
   */
  monthFrom: Date;
  /** On a paid plan with a known period: its months follow the period (`planMonth`). Absent otherwise. */
  period?: PlanPeriod;
}

export interface Billing {
  /** Stop live order starts without disabling plan reads, renewals or event handling. */
  readonly checkoutPaused?: boolean;
  mode: Exclude<BillingMode, 'off'>;
  /** The plan in force for the account. Null means the account is outside the active policy. */
  planOf(db: Reader, accountId: string): Promise<PlanInForce | null>;
  /** The only accounts plans apply to (the sandbox's `BILLING_ACCOUNTS`); null when there is no sandbox allowlist. */
  accounts: readonly string[] | null;
}

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * BILLING and BILLING_ACCOUNTS, read once at start-up. Undefined: billing is off. Throws a sentence for a value
 * that is not one of the shapes above, so a typing slip never turns plans on or off quietly.
 */
export function readBilling(env: Record<string, string | undefined>): Billing | undefined {
  const mode = (env.BILLING?.trim() || 'off').toLowerCase();
  if (!(BILLING_MODES as readonly string[]).includes(mode)) throw new Error(`BILLING must be off, free, sandbox or live, not "${mode}".`);
  if (mode === 'off') return undefined;
  if (mode === 'free') {
    if (env.X_POST_CAPS?.trim() !== 'on') throw new Error('BILLING=free needs X_POST_CAPS=on to preserve the X limits on existing accounts.');
    if (env.BILLING_ACCOUNTS?.trim()) throw new Error('Leave BILLING_ACCOUNTS empty in BILLING=free. Free enrollment is recorded when an account is created.');
    return {
      mode: 'free',
      accounts: null,
      async planOf(db, accountId) {
        const [row] = await db.select({ createdAt: accounts.createdAt }).from(accounts)
          .where(and(eq(accounts.id, accountId), eq(accounts.freePlanEnrolled, true))).limit(1);
        return row ? { name: 'free', limits: PLANS.free, monthFrom: row.createdAt } : null;
      },
    };
  }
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
  // A set-aside event, a lost webhook or a refused key is told to a person only through error reports.
  if (mode === 'live' && !env.SENTRY_DSN?.trim()) throw new Error('BILLING=live needs SENTRY_DSN: billing alarms reach a person only through error reports.');
  if (mode === 'live' && !CHECKOUT_READY) throw new Error('BILLING=live needs checkout enabled in this release. Use off or sandbox.');
  const billing = billingFor(mode as 'sandbox' | 'live', listed);
  // A misspelled pause must not allow new purchases or take existing plans offline.
  const pause = env.BILLING_CHECKOUT_PAUSED?.trim().toLowerCase();
  return mode === 'live' && pause && pause !== 'off' ? { ...billing, checkoutPaused: true } : billing;
}

/** Refuse a mode change that would remove plan enforcement or abandon live payments. */
export async function checkPlanModeAtStart(db: Database, billing: Billing | undefined): Promise<void> {
  if (billing?.mode === 'live') return;
  if (billing?.mode === 'free') {
    const [active, checkout] = await Promise.all([
      db.select({ id: subscriptions.id }).from(subscriptions)
        .where(and(eq(subscriptions.providerEnv, 'live'), ne(subscriptions.status, 'canceled'))).limit(1),
      db.select({ id: sandboxCheckouts.accountId }).from(sandboxCheckouts)
        .where(eq(sandboxCheckouts.providerEnv, 'live')).limit(1),
    ]);
    if (active.length || checkout.length) throw new Error('BILLING=free cannot serve a database with live subscriptions or unresolved live checkouts.');
    return;
  }
  const enrolled = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.freePlanEnrolled, true)).limit(1);
  if (enrolled.length) throw new Error('This database has accounts enrolled in Free. Use BILLING=free or BILLING=live to keep their limits.');
}

/**
 * Live billing does not start when error reports did not: `readBilling` sees only that `SENTRY_DSN` is set, and a
 * value Sentry cannot read leaves reports off (`startErrorReports` carries on, by design), with billing's alarms
 * going to the log alone. Called by the API and the worker once both are known.
 */
export function liveNeedsErrorReports(billing: Pick<Billing, 'mode'> | undefined, reportsOn: boolean): void {
  if (billing?.mode === 'live' && !reportsOn) throw new Error('BILLING=live needs error reports, and they did not start: check SENTRY_DSN.');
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
      const read = await readPlan(db, accountId, world);
      if (read.paid) return read.paid;
      // On the sandbox only, a listed account that never had a subscription may name its plan until checkout exists
      // (pull request 4). Once it has one, the subscription alone says: a cancel or a refund falls to Free.
      const name = !read.hadOne && world === 'sandbox' ? (listed.get(accountId) ?? 'free') : 'free';
      return { name, limits: PLANS[name], monthFrom: read.monthFrom };
    },
  };
}

/** How long a failed payment keeps the whole plan (8 Dec 2026, question 4): then X waits; the other networks keep it. */
export const PAST_DUE_GRACE_DAYS = 7;

/** An account that is not there (deleted meanwhile): its months count from 1970; nothing it could schedule reads them. */
const NO_ACCOUNT = new Date(0);

/**
 * The account's sign-up time and the subscription that says its plan in this world, in one read (`accounts_pkey`,
 * then `subscriptions_account_idx`). A plan that is paid for first: `active` (a scheduled cancel stays active until
 * its date) or `past_due`, never `paused` or `canceled`; else, among ended rows, the one that stopped last, so the
 * time Free counts from is the same at every read (Fable review 11 Dec, 7). Past the grace of a failed payment, judged
 * by the database's clock, the plan has no X until the payment goes through. A sandbox row grants nothing on live.
 *
 * `monthFrom` (11 Dec 2026, 8, 10, Fable review 5): a paid plan's period start, else its period's end less one interval
 * (rows written before migration 0027), else the sign-up time; on Free after a plan ended, when it stopped, if after
 * the sign-up time; on Free that never paid, the sign-up time.
 */
async function readPlan(db: Reader, accountId: string, world: 'sandbox' | 'live'): Promise<{ paid?: PlanInForce; hadOne: boolean; monthFrom: Date }> {
  const result = await db.execute<{
    signed_up: string | Date | null;
    plan: PlanName | null;
    status: string | null;
    billing_interval: 'month' | 'year' | null;
    starts_at: string | Date | null;
    ends_at: string | Date | null;
    stopped: string | Date | null;
    grace_over: boolean | null;
  }>(sql`
    select a.created_at as signed_up, s.plan, s.status, s.billing_interval, s.current_period_starts_at as starts_at,
      s.current_period_ends_at as ends_at, coalesce(s.stopped_at, s.provider_updated_at) as stopped,
      (s.status = 'past_due' and s.past_due_since is not null and s.past_due_since + make_interval(days => ${PAST_DUE_GRACE_DAYS}) <= now()) as grace_over
    from (select ${accountId}::uuid as id) wanted
    left join accounts a on a.id = wanted.id
    left join lateral (
      select * from subscriptions
      where subscriptions.account_id = wanted.id and subscriptions.provider_env = ${world}
      order by case when subscriptions.status in ('active', 'past_due') then 0 else 1 end,
        coalesce(subscriptions.stopped_at, subscriptions.provider_updated_at) desc
      limit 1
    ) s on true`);
  const row = result.rows[0]!;
  const time = (value: string | Date | null) => (value === null ? null : new Date(value));
  const signedUp = time(row.signed_up) ?? NO_ACCOUNT;
  if (!row.status) return { hadOne: false, monthFrom: signedUp };
  if (row.status !== 'active' && row.status !== 'past_due') {
    const stopped = time(row.stopped)!;
    return { hadOne: true, monthFrom: stopped > signedUp ? stopped : signedUp };
  }
  const plan = row.plan!;
  const interval = row.billing_interval ?? 'month';
  const endsAt = time(row.ends_at);
  const startsAt = time(row.starts_at) ?? (endsAt ? addMonths(endsAt, interval === 'year' ? -12 : -1) : null);
  const limits = row.grace_over ? { ...PLANS[plan], xPostsPerMonth: 0, xLinkPostsPerMonth: 0 } : PLANS[plan];
  const period = startsAt && endsAt && endsAt > startsAt ? { startsAt, endsAt, interval } : undefined;
  return { hadOne: true, monthFrom: period?.startsAt ?? signedUp, paid: { name: plan, limits, monthFrom: period?.startsAt ?? signedUp, ...(period ? { period } : {}) } };
}

/**
 * Without a plan (billing off, or an account the sandbox does not list): months from the sign-up time, so X's 25 posts
 * with links a month follow the same rule as plans (Register 11 Dec 2026, 12).
 */
export async function signUpMonths(db: Reader, accountId: string): Promise<Pick<PlanInForce, 'monthFrom'>> {
  const [row] = await db.select({ createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.id, accountId));
  return { monthFrom: row?.createdAt ?? NO_ACCOUNT };
}

/**
 * The account's plan lock: every count of the plan's posts that can write (Schedule, a change to waiting posts, the
 * claim of an X post, a connect) takes it, so two of them cannot both take the month's last post or account place.
 *
 * The order, so no two of them cross: a transaction locks, before the plan's lock, every row that another holder
 * of the plan's lock could be waiting on; rows it writes after the plan's lock are either locked by it already, or
 * new, or guarded by a draft's or social account's row it locked before. The per-account advisory lock of
 * `schedule-checks.ts` comes after the plan's.
 * - A publishing change checks the account's deletion hold under a shared key lock before its draft, post, social
 *   account or plan locks. Deletion takes a conflicting account lock, so a change that waits for a confirmed
 *   deletion reads the hold before proceeding.
 * - Schedule: the account, the draft's row, the social accounts' rows (shared), the plan, the account's schedule
 *   check; then it sets aside the draft's own failed or held posts and writes new ones, guarded by the draft's row.
 *   Post now takes every plan and schedule-check lock before reading its time and counting.
 * - An assistant's press: as Schedule, with beforeWrite also taking a no-key-update lock on the account before the plan.
 * - Deleting an account: the account's row, its posts, social accounts and credentials, then the plan.
 * - Update post, a new time, Undo of cancellation, a move: the account, the draft's row where it takes one, the post
 *   rows, then the plan.
 * - The claim of an X post: the account, the post's row, then the plan.
 * - A reconnect of a disconnected account (`planRefusesConnect`): the account, the social account's row, its posts on
 *   hold and to check (the rows `saveConnection` writes), then the plan.
 * - The billing job's settle (`settlePlanPosts`): the account, the plan, then the posts' rows without waiting, so it
 *   yields: a row someone holds ends its try at once, and it is tried again.
 * A path that took the plan's lock and then waited for a row another path holds while waiting for the plan would
 * deadlock: each crossing found has a test that forces it (`apps/api/test/billing.test.ts`).
 */
export async function lockPlan(tx: TxDatabase, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`plan:${accountId}`}))`);
}

/**
 * `anchor` plus `n` months (n may be negative), in UTC, the day kept or clamped to the month's last day and the time
 * of day kept: 31 Jan + 1 is 28 Feb (29 in a leap year). Always counted from the anchor itself, so months never drift.
 */
export function addMonths(anchor: Date, n: number): Date {
  const total = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() + n;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(anchor.getUTCDate(), last);
  return new Date(Date.UTC(year, month, day, anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds()));
}

/** The month counted from `anchor` that holds `at`: the largest n with anchor + n months <= at. Before the anchor too. */
export function monthAround(anchor: Date, at: Date): { start: Date; next: Date } {
  let n = (at.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + (at.getUTCMonth() - anchor.getUTCMonth());
  while (addMonths(anchor, n) > at) n -= 1;
  while (addMonths(anchor, n + 1) <= at) n += 1;
  return { start: addMonths(anchor, n), next: addMonths(anchor, n + 1) };
}

/**
 * The plan's month that holds `at` (11 Dec 2026, 8, 10 and 11): every count of a plan's posts a month (Schedule, the
 * claim, the billing job's settle, X's check) asks this one function, so none of them can disagree on an edge.
 * - A paid plan with a period: inside it, the period itself on a monthly plan, or its months from its start on a
 *   yearly one (the last one ending with the period, so never more than 12). Past its end, months from the end, so the next renewal falls
 *   on the provider's own date (a forecast: each renewal's event settles the posts again). Before its start (a claim
 *   racing a renewal), months counted back from it.
 * - Otherwise (Free, or a plan named without a subscription on the sandbox), months from `monthFrom`, exact to the
 *   millisecond. Never a month before it: a post timed before a paid plan ended counts in the first Free month, so
 *   posts sent under the plan take none of Free's posts. Such a post is checked in that month but not counted in it
 *   (the counts read from the month's start): only a claim that runs after the end for a post due before it reaches
 *   this, and a reconnect does not send posts whose time passed. Accepted (code review, 11 Dec 2026).
 */
export function planMonth(plan: Pick<PlanInForce, 'monthFrom' | 'period'>, at: Date): { start: Date; next: Date } {
  const period = plan.period;
  if (!period) {
    if (at < plan.monthFrom) return { start: plan.monthFrom, next: addMonths(plan.monthFrom, 1) };
    return monthAround(plan.monthFrom, at);
  }
  if (at >= period.endsAt) return monthAround(period.endsAt, at);
  if (at < period.startsAt) return monthAround(period.startsAt, at);
  if (period.interval === 'month') return { start: period.startsAt, next: period.endsAt };
  // Twelve months, never a 13th short one: a period longer than 12 months (a date change) adds its extra to month 12,
  // which keeps one month's count however long it runs.
  const twelfth = addMonths(period.startsAt, 11);
  if (at >= twelfth) return { start: twelfth, next: period.endsAt };
  const month = monthAround(period.startsAt, at);
  return { start: month.start, next: month.next > period.endsAt ? period.endsAt : month.next };
}

/**
 * A failed post that may still turn out posted: a try armed within `LATE_SUCCESS_MINUTES` whose outcome is not one
 * that sent nothing. The plan counts it, so a late success never takes a post past the month's count.
 */
export const mayStillPost = and(eq(posts.status, 'failed'), not(nothingCanStillPost));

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
 * How many images a post goes with (its `post_media` rows), read beside it: X counts a post with images among its posts
 * with links (`xCountsAsLinkPost`), so every count of X's posts reads it. Walks `post_media`'s key, which starts with
 * the post.
 */
export const postImageCount = sql<number>`(select count(*)::int from ${postMedia} where ${postMedia.postId} = ${posts.id})`.mapWith(Number);

/**
 * The plan's posts on X (`onX`) or on the other networks, of every social account of the person, from `since` to
 * `until` (one plan month, `planMonth`), the post being checked left out. Walks `posts_account_publish_at_idx`.
 */
function countedInMonth(accountId: string, onX: boolean, since: Date, until: Date) {
  return and(
    eq(posts.accountId, accountId),
    gte(posts.publishAt, since),
    lt(posts.publishAt, until),
    isNotNull(posts.socialAccountId),
    onX ? eq(posts.network, 'x') : and(ne(posts.network, 'x'), ne(posts.network, 'fake')),
    counted,
  );
}

export async function planPostsSince(
  tx: Reader,
  accountId: string,
  onX: boolean,
  since: Date,
  except: { draftId: string; socialAccountId: string; postId?: string } | null,
  until: Date,
): Promise<Array<{ text: string; publishAt: Date; imageCount: number }>> {
  return tx
    .select({ text: posts.text, publishAt: posts.publishAt, imageCount: postImageCount })
    .from(posts)
    .where(and(countedInMonth(accountId, onX, since, until), except ? notThis(except) : undefined));
}

/** The allowance and reservations in the current plan month, using the same predicates as Schedule. */
export async function currentPlanUsage(db: Database, billing: Billing, accountId: string): Promise<PlanUsage | null> {
  return inTransaction(db, async ({ db: tx }) => {
    // One snapshot for the current plan, its month and counts, even when a payment or publish settles meanwhile.
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    const plan = await billing.planOf(tx, accountId);
    if (!plan) return null;
    const result = await tx.execute<{ now: string }>(sql`select now()::text as now`);
    const now = new Date(result.rows[0]!.now);
    const { start, next } = planMonth(plan, now);
    const [other] = await tx.select({ used: sql<number>`count(*)`.mapWith(Number) }).from(posts)
      .where(countedInMonth(accountId, false, start, next));
    // Use the same link and image classification as the X scheduling check.
    const x = await planPostsSince(tx, accountId, true, start, null, next);
    return {
      plan: plan.name,
      startsAt: start.toISOString(),
      resetsAt: next.toISOString(),
      other: { used: other!.used, limit: plan.limits.postsPerMonth },
      x: { used: x.length, limit: plan.limits.xPostsPerMonth },
      xLinks: { used: x.filter((post) => xCountsAsLinkPost(post.text, post.imageCount)).length, limit: plan.limits.xLinkPostsPerMonth },
    };
  });
}

/**
 * Free's posts a month off X (each post to each account, in the plan's month: `planMonth`), before Schedule.
 * `earlier`: the places of the same press already let through, which are not written yet. Undefined: the plan has no
 * such limit, or the network is X (counted by X's check).
 */
export async function offXCount(
  tx: Reader,
  plan: PlanInForce,
  input: { accountId: string; socialAccountId: string; draftId: string; publishAt: Date; earlier: number; postId?: string },
): Promise<{ kind: 'fits'; used: number; of: number } | { kind: 'full'; from: Date; until: Date } | undefined> {
  const of = plan.limits.postsPerMonth;
  if (of === null) return undefined;
  const { start, next } = planMonth(plan, input.publishAt);
  const posted = await planPostsSince(tx, input.accountId, false, start, { draftId: input.draftId, socialAccountId: input.socialAccountId, ...(input.postId ? { postId: input.postId } : {}) }, next);
  const used = posted.length + input.earlier;
  if (used >= of) return { kind: 'full', from: start, until: next };
  return { kind: 'fits', used: used + 1, of };
}

/**
 * At the claim of a post (`publisher.ts`): whether the plan in force still covers it (8 Dec 2026, question 3; off X
 * on a plan with posts a month, Free, 11 Dec, the same way below).
 * Counts X posts that went or are going in the post's plan month (`planMonth`), by their own time (posted, being posted, or being checked), the
 * post itself left out, under the plan lock, so two claims at once cannot both take the last one. Posts scheduled
 * later in the month are not counted: a smaller plan holds only the posts past its count, in their order. Answers
 * `needs_plan` to hold the post, or undefined to go. With no plan counting the account, or off X on a plan with no
 * posts a month: undefined.
 */
export function planHold(billing: Billing | undefined): ((tx: TxDatabase, post: Post) => Promise<'needs_plan' | undefined>) | undefined {
  if (!billing) return undefined;
  return async (tx, post) => {
    if (!post.socialAccountId || post.network === 'fake') return undefined;
    // Whether a plan counts this account at all; then the plan's lock, and the plan read again under it, so a renewal or
    // an end written meanwhile moves the month before anything is decided (Fable review 11 Dec, 3). Billing on, every
    // claim of a post the plan counts takes the plan's lock.
    if (!(await billing.planOf(tx, post.accountId))) return undefined;
    await lockPlan(tx, post.accountId);
    const plan = await billing.planOf(tx, post.accountId);
    if (!plan) return undefined;
    const { start, next } = planMonth(plan, post.publishAt);
    if (post.network !== 'x') {
      // Free's posts a month off X (decided 11 Dec 2026): the backstop for a post sent by a path Schedule's count did
      // not see, such as a reconnect sending the posts it held after a plan ended. Counted as for X: what went or is
      // going in the post's plan month, every network but X together.
      const of = plan.limits.postsPerMonth;
      if (of === null) return undefined;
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
    const went = await tx
      .select({ text: posts.text, imageCount: postImageCount })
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
    // X counts a post with images among the posts with links (`xCountsAsLinkPost`): the post's own images, as stored.
    const [own] = await tx.select({ imageCount: postImageCount }).from(posts).where(eq(posts.id, post.id));
    if (xCountsAsLinkPost(post.text, own?.imageCount ?? 0) && went.filter((one) => xCountsAsLinkPost(one.text, one.imageCount)).length >= plan.limits.xLinkPostsPerMonth) return 'needs_plan';
    return undefined;
  };
}

/**
 * Accounts with a post held for the plan and still ahead of its time, a batch a sweep, going round all of them by id
 * (`after`: where the last batch ended; answered as undefined once the round is done). The worker's sweep settles
 * each (`settlePlanPosts`), so a place freed where no settle followed at once (a post that failed, a settle that kept
 * yielding, a process that stopped) sends the next held post back to waiting. Going round, never "the soonest
 * first": many accounts whose holds stay (Free, with X posts ahead) would otherwise keep the same first batch for
 * good. Read through `posts_status_publish_at_idx`.
 */
export async function accountsWithPlanHoldAhead(db: Reader, billing: Pick<Billing, 'mode' | 'accounts'>, { limit = 50, after }: { limit?: number; after?: string | undefined } = {}): Promise<{ accounts: string[]; after: string | undefined }> {
  if (billing.accounts && billing.accounts.length === 0) return { accounts: [], after: undefined };
  const rows = await db
    .select({ accountId: posts.accountId })
    .from(posts)
    .where(and(eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'), sql`${posts.publishAt} > now()`, billing.accounts ? inArray(posts.accountId, [...billing.accounts]) : undefined, after ? sql`${posts.accountId} > ${after}` : undefined))
    .groupBy(posts.accountId)
    .orderBy(posts.accountId)
    .limit(limit);
  const accounts = rows.map((row) => row.accountId);
  return { accounts, after: accounts.length === limit ? accounts.at(-1) : undefined };
}

/**
 * Accounts past a failed payment's 7 days that still have X posts waiting ahead (not yet held): the worker's sweep
 * settles each (`settlePlanPosts`), so they are held ahead of their time. Not a window of time: a worker that was down
 * when the 7 days ended catches up at its next sweep, and an account already settled is not listed again. On the
 * sandbox, only the accounts plans apply to: the settle changes nothing for the others, which would be listed forever.
 */
export async function graceEndedWithPostsWaiting(db: Reader, billing: Pick<Billing, 'mode' | 'accounts'>): Promise<string[]> {
  const world = billing.mode;
  if (world === 'free') return [];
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
