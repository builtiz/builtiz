import { PLAN_NAMES, PLANS, type PlanLimits, type PlanName } from '@builtiz/contracts';
import { xLinks } from '@builtiz/connectors';
import { posts, type Database, type Post, type TxDatabase } from '@builtiz/db';
import { and, eq, gte, inArray, isNotNull, lt, ne, not, notInArray, or, isNull, sql } from 'drizzle-orm';
import { nothingCanStillPost } from '../late-success.js';

/**
 * Plans and their limits in the engine (the billing slice, pull request 1; `docs/research/2026-12-08-billing`).
 *
 * BILLING: `off` (the default: a self-hosted copy, and the hosted copy until the launch gates pass), `sandbox` or
 * `live`. Off, nothing here applies and every count is as it was before plans: no plan, no lock, no new refusal.
 * BILLING_ACCOUNTS: with `sandbox`, the only accounts plans apply to, comma-separated account ids; everyone else
 * keeps today's behaviour. Until the provider's subscriptions table exists (pull request 2), an id may carry its plan
 * (`<id>=builder`); without one it is on Free. `live` reads plans from subscriptions only, so it is refused at start-up
 * until they exist (`SUBSCRIPTIONS_READY`), and an `=plan` is refused with it: an address can never grant a paid plan
 * on live.
 */
export const BILLING_MODES = ['off', 'sandbox', 'live'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

/**
 * Whether plans can be read from the payment provider's subscriptions. False until billing pull request 2 adds them
 * and flips this: `live` would otherwise put every paying person on Free.
 */
export const SUBSCRIPTIONS_READY = false;

type Reader = Database | TxDatabase;

/** The plan an account is on now, with the limits in force. */
export interface PlanInForce {
  name: PlanName;
  limits: Readonly<PlanLimits>;
}

export interface Billing {
  mode: Exclude<BillingMode, 'off'>;
  /** The plan in force for the account. Null: no plan counts this account (not in `BILLING_ACCOUNTS` on the sandbox). */
  planOf(db: Reader, accountId: string): Promise<PlanInForce | null>;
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
  if (mode === 'live' && !SUBSCRIPTIONS_READY) throw new Error('BILLING=live needs the payment provider\'s subscriptions, which are not built yet. Use off or sandbox.');
  if (mode === 'sandbox') {
    return {
      mode,
      planOf: async (_db, accountId) => {
        const name = listed.get(accountId);
        return name ? { name, limits: PLANS[name] } : null;
      },
    };
  }
  return { mode: 'live', planOf: async () => ({ name: 'free', limits: PLANS.free }) };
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
 * the end of that month, the post being checked left out. Walks `posts_account_publish_at_idx`.
 */
export async function planPostsSince(
  tx: Reader,
  accountId: string,
  onX: boolean,
  since: Date,
  except: { draftId: string; socialAccountId: string; postId?: string },
): Promise<Array<{ text: string; publishAt: Date }>> {
  return tx
    .select({ text: posts.text, publishAt: posts.publishAt })
    .from(posts)
    .where(
      and(
        eq(posts.accountId, accountId),
        gte(posts.publishAt, since),
        lt(posts.publishAt, nextMonth(since)),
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
  const { start, next } = monthOf(input.publishAt);
  const posted = await planPostsSince(tx, input.accountId, false, start, { draftId: input.draftId, socialAccountId: input.socialAccountId, ...(input.postId ? { postId: input.postId } : {}) });
  const used = posted.length + input.earlier;
  if (used >= of) return { kind: 'full', until: next };
  return { kind: 'fits', used: used + 1, of };
}

/**
 * At the claim of an X post (`publisher.ts`): whether the plan in force still covers it (8 Dec 2026, question 3).
 * Counts X posts that went or are going this month, by their own time (posted, being posted, or being checked), the
 * post itself left out, under the plan lock, so two claims at once cannot both take the last one. Posts scheduled
 * later in the month are not counted: a smaller plan holds only the posts past its count, in their order. Answers
 * `needs_plan` to hold the post, or undefined to go. Off X, or with no plan counting the account: undefined.
 */
export function planHold(billing: Billing | undefined): ((tx: TxDatabase, post: Post) => Promise<'needs_plan' | undefined>) | undefined {
  if (!billing) return undefined;
  return async (tx, post) => {
    if (post.network !== 'x' || !post.socialAccountId) return undefined;
    const plan = await billing.planOf(tx, post.accountId);
    if (!plan) return undefined;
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
