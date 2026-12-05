import { sendEvent } from '@builtiz/analytics';
import { inTransaction } from '@builtiz/db';
import { countedNetwork } from './analytics-events.js';
import { ALREADY_THERE } from './networks/network-router.js';
import type { PublisherDeps } from './publisher.js';

/** Thresholds from the architecture: Publishing pipeline, Sweeper. */
const STUCK_MINUTES = 10;
const LATE_MINUTES = 10;
const RECHECK_MINUTES = 60;
const LATE_BATCH = 500;

export interface SweepResult {
  /** Claims that never armed, put back to scheduled with a fresh job. */
  released: number;
  /** Sends with no outcome, now unconfirmed with a check. */
  unconfirmed: number;
  /** Late scheduled posts given a fresh job (the late drain). */
  requeued: number;
  /** Unconfirmed posts given a fresh check. */
  checks: number;
}

type Row = { id: string; lane: string };

/**
 * Settles what a crash, a kill or a lost job left behind. Runs every 5 minutes,
 * one run at a time. A duplicate job it sends is harmless: the claim lets one through.
 */
export async function sweep(deps: PublisherDeps): Promise<SweepResult> {
  const { queue } = deps;

  const released = await inTransaction(deps.db, async ({ executor }) => {
    const { rows } = await executor.executeSql(
      `with stale as (
         update publish_attempts a set phase = 'abandoned', finished_at = now()
         from posts p
         where a.post_id = p.id and p.status = 'publishing' and a.phase = 'preparing'
           and a.claimed_at < now() - make_interval(mins => $1)
         returning a.post_id)
       update posts set status = 'scheduled', requeued_at = now()
       where id in (select post_id from stale) and status = 'publishing'
       returning id, coalesce(social_account_id, account_id) as lane`,
      [STUCK_MINUTES],
    );
    for (const r of rows as Row[]) await queue.schedulePublish(r.id, r.lane, new Date(), executor);
    return rows.length;
  });

  const unconfirmedRows = await inTransaction(deps.db, async ({ executor }) => {
    const { rows } = await executor.executeSql(
      `with stale as (
         update publish_attempts a
         set phase = 'done', outcome = 'unknown', finished_at = now(),
             error = case when a.error = $2 then a.error else 'no outcome recorded within ${STUCK_MINUTES} minutes of sending' end
         from posts p
         where a.post_id = p.id and p.status = 'publishing' and a.phase = 'sending'
           and a.armed_at < now() - make_interval(mins => $1)
         returning a.id as attempt_id, a.post_id, a.error = $2 as already)
       -- A try the network answered "already there" before the worker stopped: the person is asked (no check).
       update posts set status = 'unconfirmed', requeued_at = now(),
         problem = case when id in (select post_id from stale where already) then 'unclear' else problem end
       where id in (select post_id from stale) and status = 'publishing'
       returning id, coalesce(social_account_id, account_id) as lane, problem, account_id, network, requeued_at,
         (select attempt_id from stale where stale.post_id = posts.id limit 1) as attempt_id`,
      [STUCK_MINUTES, ALREADY_THERE],
    );
    type Unconfirmed = Row & { problem: string | null; account_id: string; network: string; requeued_at: Date; attempt_id: string };
    for (const r of rows as Unconfirmed[]) if (r.problem !== 'unclear') await queue.scheduleCheck(r.id, new Date(), executor);
    return rows as Unconfirmed[];
  });
  // Sent once the change has committed, keyed by the attempt the worker never finished.
  for (const r of unconfirmedRows) {
    sendEvent(deps.db, r.account_id, 'post_unconfirmed', { post_id: r.id, network: countedNetwork(r.network) }, { seed: r.attempt_id, at: new Date(r.requeued_at) });
  }
  const unconfirmed = unconfirmedRows.length;

  const requeued = await inTransaction(deps.db, async ({ executor }) => {
    const { rows } = await executor.executeSql(
      `update posts set requeued_at = now()
       where id in (
         select id from posts
         where status = 'scheduled' and publish_at < now() - make_interval(mins => $1)
           and (not_before is null or not_before <= now())
           and (requeued_at is null or requeued_at < now() - make_interval(mins => $1))
         order by publish_at
         limit $2
         for update skip locked)
       returning id, coalesce(social_account_id, account_id) as lane`,
      [LATE_MINUTES, LATE_BATCH],
    );
    for (const r of rows as Row[]) await queue.schedulePublish(r.id, r.lane, new Date(), executor);
    return rows.length;
  });

  const checks = await inTransaction(deps.db, async ({ executor }) => {
    const { rows } = await executor.executeSql(
      `update posts set requeued_at = now()
       where status = 'unconfirmed' and problem is distinct from 'unclear'
         and (requeued_at is null or requeued_at < now() - make_interval(mins => $1))
       returning id, coalesce(social_account_id, account_id) as lane`,
      [RECHECK_MINUTES],
    );
    for (const r of rows as Row[]) await queue.scheduleCheck(r.id, new Date(), executor);
    return rows.length;
  });

  return { released, unconfirmed, requeued, checks };
}
