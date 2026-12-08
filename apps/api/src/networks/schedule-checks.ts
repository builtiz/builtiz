import { RULES, type ScheduleCheck } from '@builtiz/connectors';
import { posts, socialAccounts, type SocialAccountRow, type SocialNetwork, type TxDatabase } from '@builtiz/db';
import { and, asc, eq, gte, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { lockPlan, offXCount, planPostsSince } from '../billing/plans.js';
import { asNetworkAccount, type Networks } from './social-accounts.js';

/**
 * A check before Schedule, for a network that counts an account's posts (`checksBeforeSchedule`, X's allowance and
 * daily cap): the connector counts, the engine reads. Asked by the rail before the press
 * (`POST /api/drafts/:id/schedule-check`) and again by Schedule itself, in its transaction.
 */
export type CheckPlace = (
  tx: TxDatabase,
  input: {
    place: SocialAccountRow;
    text: string;
    publishAt: Date;
    draftId: string;
    lock: boolean;
    /**
     * The other places of the same press already let through, not written yet: a plan's count of posts a month
     * (Free's 15) counts them, so one press to three networks cannot pass the last post three times.
     */
    earlier?: readonly SocialNetwork[];
    /** A waiting post being checked again: left out of every count, wherever it sits now (a move to another account). */
    postId?: string;
    /**
     * A change to a waiting post that adds nothing to the plan's counts (new words, or a new time in the same UTC
     * month): the plan's counts of posts do not refuse it (8 Dec 2026, question 3: a smaller plan bites at publish and
     * for new posts). X's daily cap and its posts with links still do (new words may add a link).
     */
    keeps?: boolean;
  },
) => Promise<ScheduleCheck>;

/** The most posts handed to a connector to count: more than any allowance or cap a network sets. */
const READ_MAX = 2000;

export function placeChecker(networks: Networks): CheckPlace {
  return async (tx, input) => {
    const answer = await checkWithPlan(networks, tx, input);
    // A change that adds nothing is never refused by the plan's own counts of posts; X's claim counts it again at its
    // time. Posts with links are still counted: new words may add a link the post did not have.
    const byPlan = answer.kind === 'left_out' && (answer.problem === 'needs_plan' || answer.problem === 'plan_used');
    if (input.keeps && byPlan && networks.billing && (await networks.billing.planOf(tx, input.place.accountId))) return { kind: 'fits' };
    return answer;
  };
}

async function checkWithPlan(networks: Networks, tx: TxDatabase, { place, text, publishAt, draftId, lock, earlier = [], postId }: Parameters<CheckPlace>[1]): Promise<ScheduleCheck> {
  {
    const connector = networks.connectors[place.network];
    // The person's plan, where billing counts this account (BILLING, billing/plans.ts). None: as before plans.
    const plan = networks.billing ? await networks.billing.planOf(tx, place.accountId) : null;
    // The plan's lock comes before the account's own, so every count that writes takes them in one order.
    if (plan && lock) await lockPlan(tx, place.accountId);
    let planUses: { used: number; of: number } | undefined;
    if (plan && place.network === 'x' && plan.limits.xPostsPerMonth === 0) return { kind: 'left_out', problem: 'needs_plan', until: null };
    if (plan && place.network !== 'x') {
      const off = await offXCount(tx, plan, { accountId: place.accountId, socialAccountId: place.id, draftId, publishAt, earlier: earlier.filter((network) => network !== 'x').length, ...(postId ? { postId } : {}) });
      if (off?.kind === 'full') return { kind: 'left_out', problem: 'plan_used', until: off.until };
      if (off) planUses = { used: off.used, of: off.of };
    }
    if (!connector.beforeSchedule) return { kind: 'fits', ...(planUses ? { planUses } : {}) };
    // Two drafts scheduled at once on one account take turns here, so both cannot take the last post of an
    // allowance. A lock of its own, not the account's row: Schedule already holds that row shared, and two
    // presses each turning a shared lock into a stronger one would wait on each other.
    if (lock) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`schedule-check:${place.id}`}))`);
    const answer = await connector.beforeSchedule({
      account: asNetworkAccount(place),
      connectedAt: place.connectedAt,
      text,
      publishAt,
      now: networks.base.now(),
      // The account's posts from a time on that are on their way or posted (a failed one was never taken), this draft's own left out (Schedule again replaces them). Walks
      // `posts_social_account_publish_at_idx`: one account's posts by time.
      postsSince: (since) =>
        tx
          .select({ text: posts.text, publishAt: posts.publishAt })
          .from(posts)
          .where(and(eq(posts.socialAccountId, place.id), isNotNull(posts.socialAccountId), notInArray(posts.status, ['canceled', 'failed']), gte(posts.publishAt, since), ne(posts.draftId, draftId)))
          .orderBy(asc(posts.publishAt))
          .limit(READ_MAX),
      // X's monthly counts are the plan's, across every X account of the person.
      ...(plan && place.network === 'x'
        ? {
            plan: {
              postsPerMonth: plan.limits.xPostsPerMonth,
              linkPostsPerMonth: plan.limits.xLinkPostsPerMonth,
              postsSince: (since: Date) => planPostsSince(tx, place.accountId, true, since, { draftId, socialAccountId: place.id, ...(postId ? { postId } : {}) }),
            },
          }
        : {}),
    });
    if (answer.kind === 'fits' && planUses) return { ...answer, planUses };
    return answer;
  }
}

/**
 * A refusal in two parts, so every caller says them in the same order: what happened (`reason`), then its own
 * outcome ("Nothing was scheduled."), then what to do (`more`), when there is something to say.
 */
export interface Refusal {
  reason: string;
  more?: string | undefined;
}

/** The refusal as one sentence: what happened, what was done (or not), what to do. */
export const refusalSentence = (refusal: Refusal, outcome: string): string => [refusal.reason, outcome, refusal.more].filter(Boolean).join(' ');

/**
 * Why a network leaves an account out before Schedule, as the API says it: what happened, and what to do. `now`:
 * Post now, which chose no day, so the day count speaks of today.
 */
export function leftOutReason(network: SocialNetwork, check: Exclude<ScheduleCheck, { kind: 'fits' }>, now = false, withOthers = false): Required<Refusal> {
  const name = RULES[network].name;
  // Settings › Plan comes with checkout (billing pull request 4); until then these name no place to choose a plan.
  if (check.problem === 'needs_plan') return { reason: `${name} needs a plan.`, more: 'Post it on your other networks.' };
  if (check.problem === 'plan_used') return { reason: `Your plan's ${network === 'x' ? 'X posts' : 'posts'} for this month are used.`, more: 'Schedule it for next month.' };
  if (check.problem === 'allowance_used') {
    // "an X", "a LinkedIn": the same words as the screen's button.
    const article = /^[AEIOU]/.test(name) || /^[FHLMNRSX]$/.test(name) ? 'an' : 'a';
    const fix = withOthers ? `Write ${article} ${name} version without the link` : `Remove the link to post it on ${name}`;
    return { reason: `You used all your ${name} posts with links for this month.`, more: `${fix}, or schedule it for next month.` };
  }
  // A new account's smaller count is said with its reason, so the person knows it grows after the first week.
  const young = check.firstWeekPerDay ? ` In its first week on Builtiz, this account posts at most ${check.firstWeekPerDay} times a day on ${name}.` : '';
  if (now) return { reason: `This ${name} account has no posts left today.${young}`, more: 'Schedule it for another day.' };
  return { reason: `This ${name} account has no posts left for that day.${young}`, more: 'Choose another day.' };
}

/**
 * After a change to waiting posts (a new time, new words, a post brought back, test posts moved onto an account):
 * each is asked again, in the same transaction, on an account whose network counts its posts (X). Answers the
 * refusal for the first that no longer fits, so the caller undoes the whole change; undefined when all fit.
 */
export async function overCount(
  tx: TxDatabase,
  check: CheckPlace | undefined,
  postIds: readonly string[],
  /** The change adds nothing to the plan's counts (`CheckPlace`'s `keeps`): new words, or a new time in the same UTC month. */
  keeps = false,
): Promise<Refusal | undefined> {
  if (!check) return undefined;
  for (const id of postIds) {
    const [row] = await tx
      .select({ place: socialAccounts, text: posts.text, publishAt: posts.publishAt, draftId: posts.draftId })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(eq(posts.id, id));
    if (!row) continue;
    const answer = await check(tx, { place: row.place, text: row.text, publishAt: row.publishAt, draftId: row.draftId, lock: true, postId: id, keeps });
    if (answer.kind === 'left_out') return leftOutReason(row.place.network, answer);
  }
  return undefined;
}
