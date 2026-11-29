import { RULES, type ScheduleCheck } from '@builtiz/connectors';
import { posts, socialAccounts, type SocialAccountRow, type SocialNetwork, type TxDatabase } from '@builtiz/db';
import { and, asc, eq, gte, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { asNetworkAccount, type Networks } from './social-accounts.js';

/**
 * A check before Schedule, for a network that counts an account's posts (`checksBeforeSchedule`, X's allowance and
 * daily cap): the connector counts, the engine reads. Asked by the rail before the press
 * (`POST /api/drafts/:id/schedule-check`) and again by Schedule itself, in its transaction.
 */
export type CheckPlace = (tx: TxDatabase, input: { place: SocialAccountRow; text: string; publishAt: Date; draftId: string; lock: boolean }) => Promise<ScheduleCheck>;

/** The most posts handed to a connector to count: more than any allowance or cap a network sets. */
const READ_MAX = 2000;

export function placeChecker(networks: Networks): CheckPlace {
  return async (tx, { place, text, publishAt, draftId, lock }) => {
    const connector = networks.connectors[place.network];
    if (!connector.beforeSchedule) return { kind: 'fits' };
    // Two drafts scheduled at once on one account take turns here, so both cannot take the last post of an
    // allowance. A lock of its own, not the account's row: Schedule already holds that row shared, and two
    // presses each turning a shared lock into a stronger one would wait on each other.
    if (lock) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`schedule-check:${place.id}`}))`);
    return connector.beforeSchedule({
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
    });
  };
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
export async function overCount(tx: TxDatabase, check: CheckPlace | undefined, postIds: readonly string[]): Promise<Refusal | undefined> {
  if (!check) return undefined;
  for (const id of postIds) {
    const [row] = await tx
      .select({ place: socialAccounts, text: posts.text, publishAt: posts.publishAt, draftId: posts.draftId })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(eq(posts.id, id));
    if (!row) continue;
    const answer = await check(tx, { place: row.place, text: row.text, publishAt: row.publishAt, draftId: row.draftId, lock: true });
    if (answer.kind === 'left_out') return leftOutReason(row.place.network, answer);
  }
  return undefined;
}
