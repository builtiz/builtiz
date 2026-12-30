import { RULES, xCountsAsLinkPost, type ScheduleCheck } from '@builtiz/connectors';
import { accounts, posts, socialAccounts, type SocialAccountRow, type SocialNetwork, type TxDatabase } from '@builtiz/db';
import { and, asc, eq, gte, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { cityTime, dayTime } from '../city-time.js';
import { lockPlan, offXCount, planMonth, planPostsSince, postImageCount, signUpMonths } from '../billing/plans.js';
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
    /** The images the post goes with on this network (none: left out). X counts a post with images as a post with a link. */
    imageCount?: number;
    publishAt: Date;
    draftId: string;
    /** `only`: takes the locks this check would take, and counts nothing. Multi-account presses take them in destination order. Post now takes them before reading its time. */
    lock: boolean | 'only';
    /**
     * The other places of the same press already let through, not written yet: a plan's count of posts a month
     * (Free's 15) counts them, so one press to three networks cannot pass the last post three times.
     */
    earlier?: readonly SocialNetwork[];
    /** A waiting post being checked again: left out of every count, wherever it sits now (a move to another account). */
    postId?: string;
    /**
     * A change to a waiting post that adds nothing to the plan's counts (new words at the same time): the plan's counts
     * of posts do not refuse it (8 Dec 2026, question 3: a smaller plan bites at publish and for new posts). X's daily
     * cap still does, and its posts with links do only when the new words add a link the stored post lacked
     * (`textBefore`).
     */
    keeps?: boolean;
    /**
     * A new time for a waiting post: its time before the change. Inside the same plan month it keeps its place, as
     * `keeps`; decided here from the one plan read under the plan's lock (Fable review 11 Dec, 4).
     */
    publishAtBefore?: Date;
    /** With `keeps`: the post's words before the change. Left out: the words did not change (a new time). */
    textBefore?: string;
    /** With `keeps`: the post's images before the change. Left out: they did not change. */
    imageCountBefore?: number;
  },
) => Promise<ScheduleCheck>;

/** The most posts handed to a connector to count: more than any allowance or cap a network sets. */
const READ_MAX = 2000;

export function placeChecker(networks: Networks): CheckPlace {
  return (tx, input) => checkWithPlan(networks, tx, input);
}

/** A social account's own lock for its count. After the plan's (`lockPlan`); held to the end of the transaction. */
async function lockScheduleCheck(tx: TxDatabase, socialAccountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`schedule-check:${socialAccountId}`}))`);
}

async function checkWithPlan(networks: Networks, tx: TxDatabase, { place, text, imageCount = 0, publishAt, draftId, lock, earlier = [], postId, keeps: kept = false, textBefore, imageCountBefore, publishAtBefore }: Parameters<CheckPlace>[1]): Promise<ScheduleCheck> {
  {
    const connector = networks.connectors[place.network];
    // The person's plan, where billing counts this account (BILLING, billing/plans.ts). None: as before plans.
    let plan = networks.billing ? await networks.billing.planOf(tx, place.accountId) : null;
    // The plan's lock comes before the account's own, so every count that writes takes them in one order. The plan is
    // read again under it: a renewal or an end written meanwhile moves the whole month (Fable review 11 Dec, 3).
    if (plan && lock) {
      await lockPlan(tx, place.accountId);
      plan = await networks.billing!.planOf(tx, place.accountId);
    }
    if (lock === 'only') {
      if (connector.beforeSchedule) await lockScheduleCheck(tx, place.id);
      return { kind: 'fits' };
    }
    // A new time inside the post's plan month adds nothing to the plan's counts.
    const keeps = kept || (plan !== null && publishAtBefore !== undefined && planMonth(plan, publishAtBefore).start.getTime() === planMonth(plan, publishAt).start.getTime());
    let planUses: { used: number; of: number } | undefined;
    let monthUntil: Date | undefined;
    // A change that adds nothing to the plan's counts of posts (`keeps`) skips those counts. X's daily cap is still
    // asked, and its posts with links only when the change makes it one (a link, or an image: `xCountsAsLinkPost`)
    // and the stored post was not: a post kept as it was is not counted against itself. X's claim counts it again at
    // its time.
    const addsLink = !keeps || (xCountsAsLinkPost(text, imageCount) && !xCountsAsLinkPost(textBefore ?? text, imageCountBefore ?? imageCount));
    // A plan with no X: a new X post, or new words that add a link, need a plan; never "posts with links used".
    if (plan && place.network === 'x' && plan.limits.xPostsPerMonth === 0 && addsLink) return { kind: 'left_out', problem: 'needs_plan', until: null };
    if (plan && place.network !== 'x' && !keeps) {
      const off = await offXCount(tx, plan, { accountId: place.accountId, socialAccountId: place.id, draftId, publishAt, earlier: earlier.filter((network) => network !== 'x').length, ...(postId ? { postId } : {}) });
      if (off?.kind === 'full') return { kind: 'left_out', problem: 'plan_used', from: off.from, until: off.until };
      if (off) {
        planUses = { used: off.used, of: off.of };
        monthUntil = planMonth(plan, publishAt).next;
      }
    }
    if (!connector.beforeSchedule) return { kind: 'fits', ...(planUses ? { planUses, monthUntil } : {}) };
    // Two drafts scheduled at once on one account take turns here, so both cannot take the last post of an
    // allowance. A lock of its own, not the account's row: Schedule already holds that row shared, and two
    // presses each turning a shared lock into a stronger one would wait on each other.
    if (lock) await lockScheduleCheck(tx, place.id);
    // Every count by the month is the person's own: the plan's month, or without a plan the months from the sign-up
    // (Register 11 Dec 2026, 8 and 12). The connector counts in it and never in a month of its own.
    const months = plan ?? (await signUpMonths(tx, place.accountId));
    const answer = await connector.beforeSchedule({
      account: asNetworkAccount(place),
      connectedAt: place.connectedAt,
      text,
      imageCount,
      publishAt,
      now: networks.base.now(),
      month: (at) => planMonth(months, at),
      // The account's posts from a time on that are on their way or posted (a failed one was never taken), this draft's own left out (Schedule again replaces them). Walks
      // `posts_social_account_publish_at_idx`: one account's posts by time.
      postsSince: (since) =>
        tx
          .select({ text: posts.text, publishAt: posts.publishAt, imageCount: postImageCount })
          .from(posts)
          .where(and(eq(posts.socialAccountId, place.id), isNotNull(posts.socialAccountId), notInArray(posts.status, ['canceled', 'failed']), gte(posts.publishAt, since), ne(posts.draftId, draftId)))
          .orderBy(asc(posts.publishAt))
          .limit(READ_MAX),
      // X's monthly counts are the plan's, across every X account of the person.
      ...(plan && place.network === 'x'
        ? {
            plan: {
              postsPerMonth: keeps ? Number.MAX_SAFE_INTEGER : plan.limits.xPostsPerMonth,
              linkPostsPerMonth: addsLink ? plan.limits.xLinkPostsPerMonth : Number.MAX_SAFE_INTEGER,
              postsSince: (since: Date) => planPostsSince(tx, place.accountId, true, since, { draftId, socialAccountId: place.id, ...(postId ? { postId } : {}) }, planMonth(plan, since).next),
            },
          }
        : {}),
    });
    if (answer.kind === 'fits' && planUses) return { ...answer, planUses, monthUntil: answer.monthUntil ?? monthUntil };
    // A plan with no X never answers "posts with links used": X itself needs the plan.
    if (answer.kind === 'left_out' && answer.problem === 'allowance_used' && plan && place.network === 'x' && plan.limits.xPostsPerMonth === 0) return { kind: 'left_out', problem: 'needs_plan', until: null };
    // Posts with links counted by the plan: said as the plan's, in the same words as its posts.
    if (answer.kind === 'left_out' && answer.problem === 'allowance_used' && plan && place.network === 'x') return { ...answer, planCount: true };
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

/** A refusal that did something itself (read-before-new-post.ts): `outcome` is said in place of the caller's own. */
export type RefusalWithOutcome = Refusal & { outcome?: string | undefined };

/** The refusal as one sentence: what happened, what was done (or not), what to do. */
export const refusalSentence = (refusal: RefusalWithOutcome, outcome: string): string => [refusal.reason, refusal.outcome ?? outcome, refusal.more].filter(Boolean).join(' ');

/** How a refusal names a person's time: "Thu, Jan 14, 3:32 PM (Los Angeles time)", in universal time with no zone. */
export interface Said {
  /** The account's zone (`accounts.time_zone`); null until the first schedule. */
  timeZone: string | null;
  /** Now, for the year in a date and for "until" against "from … to". */
  now?: Date;
}

/**
 * The month a monthly count is used up for, said by its days (Register 11 Dec 2026, 8 and 10): "until <day, time>"
 * while it is the month running now; "from <day> to <day>" for a month ahead, where "until" would wrongly say the days
 * before it are full too. `again`: the day it starts again, without the zone, said in full so the sentence that offers
 * it stands on its own. Null: no date.
 */
export function monthWords(check: Pick<Extract<ScheduleCheck, { kind: 'left_out' }>, 'from' | 'until'>, said: Said): { span: string; again: string } | null {
  if (!check.until) return null;
  const now = said.now ?? new Date();
  if (check.from && check.from > now) {
    // The zone once, at the end of the span; then the day it starts again, without it.
    return { span: `from ${dayTime(check.from, said.timeZone, now)} to ${cityTime(check.until, said.timeZone, now)}`, again: dayTime(check.until, said.timeZone, now) };
  }
  return { span: `until ${cityTime(check.until, said.timeZone, now)}`, again: dayTime(check.until, said.timeZone, now) };
}

/**
 * Why a network leaves an account out before Schedule, as the API says it: what happened, and what to do. `now`:
 * Post now, which chose no day, so the day count speaks of today. `said`: the person's zone, for the day a monthly
 * count starts again.
 */
export function leftOutReason(network: SocialNetwork, check: Exclude<ScheduleCheck, { kind: 'fits' }>, now = false, withOthers = false, said: Said = { timeZone: null }): Required<Refusal> {
  const name = RULES[network].name;
  // Settings › Plan comes with checkout (billing pull request 4); until then these name no place to choose a plan.
  if (check.problem === 'needs_plan') return { reason: `${name} needs a plan.`, more: 'Post it on your other networks.' };
  const month = monthWords(check, said);
  if (check.problem === 'plan_used') {
    const what = network === 'x' ? 'X posts' : 'posts';
    if (!month) return { reason: `Your plan does not cover more ${what} in this post's month.`, more: 'Choose a later time.' };
    return { reason: `Your plan does not cover more ${what} ${month.span}.`, more: `Schedule it for ${month.again} or later.` };
  }
  if (check.problem === 'allowance_used') {
    // "an X", "a LinkedIn": the same words as the screen's button.
    const article = /^[AEIOU]/.test(name) || /^[FHLMNRSX]$/.test(name) ? 'an' : 'a';
    // X counts links and images together. Only suggest removing what this post contains.
    const what = network === 'x' ? 'X posts with links or images' : `${name} posts with links`;
    const words = withOthers ? `Write ${article} ${name} version without the link` : `Remove the link to post it on ${name}`;
    const fix = check.images === 'alone' ? `Post it on ${name} without images` : check.images === 'and_link' ? `Remove the link and post it on ${name} without images` : words;
    const more = month ? `${fix}, or schedule it for ${month.again} or later.` : `${fix}, or choose a later time.`;
    if (check.planCount) return { reason: `Your plan does not cover more ${what} ${month?.span ?? "in this post's month"}.`, more };
    if (!month) return { reason: `You used all your ${what} for this post's month.`, more };
    return { reason: `You have no ${what} left ${month.span}.`, more };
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
  /** The change adds nothing to the plan's counts (`CheckPlace`'s `keeps`): new words at the same time. */
  keeps = false,
  /** With `keeps` and new words or images: each post's words and image count before the change, by its id (`postsBefore`). */
  before?: ReadonlyMap<string, { text: string; imageCount: number }>,
  /** A new time: each post's time before the change, by its id (`CheckPlace`'s `publishAtBefore`). */
  publishAtBefore?: ReadonlyMap<string, Date>,
): Promise<Refusal | undefined> {
  if (!check) return undefined;
  for (const id of postIds) {
    const [row] = await tx
      .select({ place: socialAccounts, text: posts.text, imageCount: postImageCount, publishAt: posts.publishAt, draftId: posts.draftId, timeZone: accounts.timeZone })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .innerJoin(accounts, eq(accounts.id, posts.accountId))
      .where(eq(posts.id, id));
    if (!row) continue;
    const earlier = before?.get(id);
    const was = publishAtBefore?.get(id);
    const answer = await check(tx, { place: row.place, text: row.text, imageCount: row.imageCount, publishAt: row.publishAt, draftId: row.draftId, lock: true, postId: id, keeps, ...(earlier ? { textBefore: earlier.text, imageCountBefore: earlier.imageCount } : {}), ...(was ? { publishAtBefore: was } : {}) });
    if (answer.kind === 'left_out') return leftOutReason(row.place.network, answer, false, false, { timeZone: row.timeZone });
  }
  return undefined;
}

/** Waiting posts' words and image count as they stand, by id: read before a change to them, for `overCount`'s `before`. */
export async function postsBefore(tx: TxDatabase, ids: readonly string[]): Promise<Map<string, { text: string; imageCount: number }>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ id: posts.id, text: posts.text, imageCount: postImageCount }).from(posts).where(inArray(posts.id, [...ids]));
  return new Map(rows.map((row) => [row.id, { text: row.text, imageCount: row.imageCount }]));
}

