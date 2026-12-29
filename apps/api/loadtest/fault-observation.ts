import type { DbHandle } from '@builtiz/db';
import { LATE_SUCCESS_MINUTES } from '../src/late-success.ts';

export const MAX_FAULT_OBSERVATION_SECONDS = 3600;

export function validateFaultObservationSeconds(seconds: number): number {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > MAX_FAULT_OBSERVATION_SECONDS) {
    throw new Error('fault-observation-seconds must be an integer between 0 and 3600');
  }
  return seconds;
}

interface WaitingPost {
  id: string;
  publishAt: string;
  protectedUntil: string | null;
  activePeer: boolean;
  earlierEligible: boolean;
  wakeAt: string | null;
}

interface DeadlineState {
  observedAt: Date;
  byStatus: Record<string, number>;
  waiting: WaitingPost[];
}

export async function readFaultDeadline(handle: DbHandle, runTag: string, deadline: number) {
  const startedAt = Date.now();
  // One statement uses one database snapshot. The fake network uses the account ID
  // as its destination lane. The protection conditions mirror nothingCanStillPostFor.
  // Keep the actual observation time; a read after the deadline cannot recover an
  // exact historical state at the deadline.
  const { rows } = await handle.pool.query<DeadlineState>(
    `with tagged as (
       select * from posts where text like $1 and social_account_id is null
     ), waiting as (
       select p.id, p.publish_at as "publishAt",
         (select max(coalesce(a.armed_at, a.claimed_at) + make_interval(mins => $2))
          from posts peer join publish_attempts a on a.post_id = peer.id
          where peer.id <> p.id and peer.account_id = p.account_id and peer.social_account_id is null
            and (peer.status = 'failed' or (peer.status = 'on_hold' and peer.problem = 'posting_paused'))
            and a.phase <> 'abandoned'
            and a.outcome is distinct from 'rejected'
            and a.outcome is distinct from 'not_sent'
            and a.outcome is distinct from 'auth'
            and a.outcome is distinct from 'limited'
            and coalesce(a.armed_at, a.claimed_at) > now() - make_interval(mins => $2)) as "protectedUntil",
         exists(select 1 from posts peer where peer.id <> p.id and peer.account_id = p.account_id and peer.social_account_id is null
                and peer.status in ('publishing', 'unconfirmed')) as "activePeer",
         exists(select 1 from posts peer where peer.id <> p.id and peer.account_id = p.account_id and peer.social_account_id is null
                and peer.status = 'scheduled' and peer.publish_at <= now()
                and (peer.not_before is null or peer.not_before <= now())
                and (peer.publish_at, peer.id) < (p.publish_at, p.id)) as "earlierEligible",
         (select min(j.start_after) from pgboss.job j
          where j.name = 'publish-post' and j.state in ('created', 'retry')
            and j.data->>'postId' = p.id::text and j.singleton_key = p.account_id::text) as "wakeAt"
       from tagged p where p.status = 'scheduled' and p.publish_at <= now()
         and (p.not_before is null or p.not_before <= now())
     )
     select statement_timestamp() as "observedAt",
       coalesce((select jsonb_object_agg(status, n) from (
         select status::text, count(*)::int as n from tagged group by status
       ) counts), '{}'::jsonb) as "byStatus",
       coalesce((select jsonb_agg(w order by w."publishAt", w.id) from waiting w), '[]'::jsonb) as waiting`,
    [`${runTag}%`, LATE_SUCCESS_MINUTES],
  );
  const state = rows[0]!;
  const waiting = state.waiting;
  const hasWake = (post: WaitingPost) => post.wakeAt !== null;
  const hasProtection = (post: WaitingPost) => post.protectedUntil !== null;
  return {
    deadlineAt: new Date(deadline).toISOString(),
    queryStartedAt: new Date(startedAt).toISOString(),
    queryFinishedAt: new Date().toISOString(),
    observedAt: state.observedAt,
    byStatus: state.byStatus,
    dueWaiting: waiting.length,
    protected: waiting.filter(hasProtection).length,
    protectedWithWake: waiting.filter((post) => hasProtection(post) && hasWake(post)).length,
    activePeer: waiting.filter((post) => post.activePeer).length,
    earlierEligible: waiting.filter((post) => post.earlierEligible).length,
    withWake: waiting.filter(hasWake).length,
    withoutPeer: waiting.filter((post) => !hasProtection(post) && !post.activePeer && !post.earlierEligible).length,
    waiting,
  };
}

interface Settlement { at: number; confirmed: boolean }

/** Only a missed original deadline permits the opt-in follow-up. Never replace that result. */
export async function observeFaultAfterDeadline<T>(
  original: Settlement,
  deadline: number,
  seconds: number,
  snapshot: () => Promise<T>,
  settle: (until: number) => Promise<Settlement>,
) {
  if (original.confirmed || seconds === 0) return null;
  const state = await snapshot();
  const observationDeadline = deadline + seconds * 1000;
  const finalSettlement = await settle(observationDeadline);
  return { state, originalSettlement: original, observationDeadline, finalSettlement };
}
