import type { ScheduleCheck } from '@builtiz/connectors';
import { posts, type SocialAccountRow, type TxDatabase } from '@builtiz/db';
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
