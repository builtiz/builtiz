import { sql } from 'drizzle-orm';

/**
 * The only previously allocated slots covered by this ordering exception are untouched connected posts
 * with the late-drain timestamp pair and no attempts. A user reschedule clears not_before. Network waits
 * and backoffs follow attempts. Recovery-marked posts have their own approval path.
 */
// Use the current statement's clock for peer metadata, which may have committed after a lane-lock wait.
export function assignedOrdinaryLateMoment(row: 'posts' | 'candidate' | 'peer', lateMinutes: number, tooLateHours: number) {
  const p = sql.raw(row);
  return sql`(${p}.attempts = 0 and ${p}.problem is null and ${p}.restored_at is null
    and ${p}.requeued_at >= ${p}.publish_at + make_interval(mins => ${lateMinutes})
    and ${p}.requeued_at <= statement_timestamp() and ${p}.not_before >= ${p}.requeued_at
    and ${p}.not_before < ${p}.publish_at + make_interval(hours => ${tooLateHours}))`;
}

export function ordinaryOrderCandidate(row: 'posts' | 'candidate' | 'peer', lateMinutes: number, tooLateHours: number) {
  const p = sql.raw(row);
  return sql`(${p}.attempts = 0 and ${p}.problem is null and ${p}.restored_at is null
    and (${p}.not_before is null or ${assignedOrdinaryLateMoment(row, lateMinutes, tooLateHours)}))`;
}

/** A still-possible earlier ordinary post, already late enough for the drain, with an expired or allocated moment. */
export function ordinaryLatePredecessor(row: 'posts' | 'peer', lateMinutes: number, tooLateHours: number) {
  const p = sql.raw(row);
  return sql`(${p}.status = 'scheduled' and ${ordinaryOrderCandidate(row, lateMinutes, tooLateHours)}
    and ${p}.publish_at <= statement_timestamp() - make_interval(mins => ${lateMinutes})
    and ${p}.publish_at > statement_timestamp() - make_interval(hours => ${tooLateHours}))`;
}

// A normal due post may yield while the older ordinary moment is expired or has been reached.
// A fresh peer statement may see a newly allocated immediate moment after the claim transaction started.
// Waiting on a genuinely future reservation would turn fresh on-time posts into a late-drain backlog.
export function ordinaryMomentReached(row: 'posts' | 'peer') {
  const p = sql.raw(row);
  return sql`greatest(${p}.publish_at, coalesce(${p}.not_before, ${p}.publish_at))
    <= statement_timestamp()`;
}
