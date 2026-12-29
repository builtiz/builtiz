import { posts, publishAttempts } from '@builtiz/db';
import { sql, type SQLWrapper } from 'drizzle-orm';

/**
 * How long after a try was armed a late "posted" can still be recorded for it: the 5-minute hard limit of
 * a publish run plus the 9 minutes the outcome is retried (docs/architecture.md, "How a post goes out"), rounded up.
 */
export const LATE_SUCCESS_MINUTES = 15;

/**
 * A failed post may go back to drafts only when nothing can still turn it into "posted": every try either
 * provably sent nothing (refused, not sent, or never armed), or was armed long enough ago that no late
 * outcome can arrive. Otherwise the person could schedule the draft again and the same words post twice.
 * Its negation is a failed post a plan still counts (`billing/plans.ts`): it may yet turn out posted.
 */
export const nothingCanStillPostFor = (postId: SQLWrapper) => sql`not exists (
  select 1 from ${publishAttempts} a
  where a.post_id = ${postId}
    and a.phase <> 'abandoned'
    and a.outcome is distinct from 'rejected'
    and a.outcome is distinct from 'not_sent'
    and a.outcome is distinct from 'auth'
    and a.outcome is distinct from 'limited'
    and coalesce(a.armed_at, a.claimed_at) > now() - make_interval(mins => ${LATE_SUCCESS_MINUTES})
)`;

export const nothingCanStillPost = nothingCanStillPostFor(posts.id);
