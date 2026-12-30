import { sendEvent } from '@builtiz/analytics';
import { inTransaction } from '@builtiz/db';
import { countedNetwork } from './analytics-events.js';
import { sql } from 'drizzle-orm';
import { nothingCanStillPostFor } from './late-success.js';
import { ordinaryOrderCandidate } from './late-drain-order.js';
import { ALREADY_THERE } from './networks/network-router.js';
import { LATE_MINUTES, TOO_LATE_HOURS, type LateTold, type PublisherDeps } from './publisher.js';

/** Thresholds from the architecture: Publishing pipeline, Sweeper. */
const STUCK_MINUTES = 10;
const RECHECK_MINUTES = 60;
const LATE_BATCH = 500;
/** A "not sent" try this recent means Builtiz was still trying: the back-off is hourly at most, and a missed moment is given again within the hour. */
const STILL_TRYING_HOURS = 3;
/** Late posts on one social account go this far apart (Register 13 Dec 2026, 18). */
export const LATE_SPACING_MINUTES = 30;

export interface SweepResult {
  /** Claims that never armed, put back to scheduled with a fresh job. */
  released: number;
  /** Sends with no outcome, now unconfirmed with a check. */
  unconfirmed: number;
  /** Late scheduled posts on the test network given a fresh job. */
  requeued: number;
  /** Late posts on a social account given a new moment, 30 minutes apart, and a job at it (the late drain). */
  spaced: number;
  /** Posts more than 24 hours late put on hold for the person. */
  tooLate: number;
  /** Posts more than 24 hours late put on hold because their network was still asking Builtiz to wait. */
  limited: number;
  /** Posts more than 24 hours late whose last try was "not sent", failed. */
  unreachable: number;
  /** Posts still being checked 24 hours after their last try, handed to the person (`unclear`). */
  unclear: number;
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
       returning id, coalesce(social_account_id, account_id) as lane,
         exists (select 1 from accounts owner where owner.id = posts.account_id and owner.deletion_requested_at is null) as can_send`,
      [STUCK_MINUTES],
    );
    for (const r of rows as Array<Row & { can_send: boolean }>) if (r.can_send) await queue.schedulePublish(r.id, r.lane, new Date(), executor);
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

  // More than 24 hours late on a social account: never posted (the claim refuses it too). A post whose last try
  // ended "not sent", made after the time it has now and within the last `STILL_TRYING_HOURS`, is failed: Builtiz
  // was still trying and could not post it. Any other waits on hold, and the person is asked: never tried, tried
  // only long ago or before a new time (Builtiz was the late one), or made to wait by its network or by Builtiz.
  // One the publisher marked `limited` whose last try ended with the network asking Builtiz to wait, however long
  // ago (LinkedIn names the next 00:01 UTC), is held for that reason
  // (`limited_too_late`), so the person is not told Builtiz was late (Register 13 Dec).
  // Whatever `not_before` says: no later try helps. Not while Builtiz paused posting: on a restored copy such a post
  // may be on its network, and the settle step (restore-settle.ts) reads it there before anyone is told anything.
  type Stopped = { id: string; account_id: string; network: string; status: 'failed' | 'on_hold'; problem: string; at: Date };
  const stopped = deps.paused?.() ? [] : await inTransaction(deps.db, async ({ executor }) => {
    const { rows } = await executor.executeSql(
      `with late as (
         select p.id,
           (select case when a.claimed_at >= p.publish_at and a.claimed_at > now() - make_interval(hours => $3) then a.outcome end
            from publish_attempts a where a.post_id = p.id and a.phase = 'done' order by a.claimed_at desc, a.id desc limit 1) as last,
           -- The publisher wrote "limited" on the post, no later try ended another way, and the wait the network named
           -- is not long over: its network is why it waits, however long ago that try was (a network may name a wait
           -- of many hours). A wait that ended hours ago with no try since is Builtiz being late.
           (p.problem = 'limited' and p.not_before > now() - make_interval(hours => $3) and (select a.outcome from publish_attempts a where a.post_id = p.id and a.phase = 'done' order by a.claimed_at desc, a.id desc limit 1) = 'limited') as waits
         from posts p
         where p.status = 'scheduled' and p.social_account_id is not null
           and exists (select 1 from accounts owner where owner.id = p.account_id and owner.deletion_requested_at is null)
           and p.publish_at <= now() - make_interval(hours => $1)
         order by p.publish_at
         limit $2
         for update of p skip locked)
       update posts set
         status = case when late.last = 'not_sent' then 'failed' else 'on_hold' end,
         problem = case when late.last = 'not_sent' then 'network_unreachable' when late.waits then 'limited_too_late' else 'too_late' end,
         not_before = null,
         -- A failed post is never sent again. One on hold keeps its upload: sent again, it asks that upload first.
         upload_session_url = case when late.last = 'not_sent' then null else posts.upload_session_url end,
         -- The late posts' email below tells about these, so the one about failed posts (failed-posts-email.ts) does not.
         failure_told_at = case when late.last = 'not_sent' then now() end
       from late
       where posts.id = late.id and posts.status = 'scheduled'
       returning posts.id, posts.account_id, posts.network, posts.status, posts.problem, now() as at`,
      [TOO_LATE_HOURS, LATE_BATCH, STILL_TRYING_HOURS],
    );
    return rows as Stopped[];
  });
  const late = new Map<string, LateTold>();
  for (const r of stopped) {
    const at = new Date(r.at);
    if (r.status === 'failed') sendEvent(deps.db, r.account_id, 'post_failed', { post_id: r.id, network: countedNetwork(r.network), reason: 'network_unreachable', retryable: true }, { seed: `late:${r.id}:${at.toISOString()}`, at });
    else sendEvent(deps.db, r.account_id, 'post_on_hold', { post_id: r.id, network: countedNetwork(r.network), reason: r.problem === 'limited_too_late' ? 'limited_too_late' : 'too_late' }, { seed: `late:${r.id}:${at.toISOString()}`, at });
    const told = late.get(r.account_id) ?? { accountId: r.account_id, tooLate: 0, unreachable: 0, unclear: 0 };
    if (r.status === 'failed') told.unreachable += 1;
    else if (r.problem === 'limited_too_late') told.limitedOn = { ...told.limitedOn, [r.network]: (told.limitedOn?.[r.network] ?? 0) + 1 };
    else told.tooLate += 1;
    late.set(r.account_id, told);
  }
  const limited = stopped.filter((r) => r.problem === 'limited_too_late').length;
  const tooLate = stopped.filter((r) => r.status === 'on_hold').length - limited;
  const unreachable = stopped.length - tooLate - limited;

  // The steps after the stop run inside one function, so the people whose posts were stopped are told even when a
  // later step fails (a lock that times out, a dropped connection): the next sweep finds nothing left to stop, and
  // would tell nobody. The hand-over below is one of them: it runs after the stop has committed.
  const rest = async () => {
    // A post still being checked 24 hours after its last try (or after a restore, when that came later): the reads
    // keep failing, and an hourly read without end tells the person nothing (Register 13 Dec 2026, 28). It is handed to
    // them: the screen asks whether the post is there, no more reads are queued, and the owner gets the email. Counted
    // from the last try, never `requeued_at`, which every hourly check moves. Not while Builtiz paused posting: the
    // settle step of a restore reads such a post first. Never a post on Builtiz's test network (no social account): it
    // has no line or button to answer on. A post handed over is counted for its account before any later step runs.
    const asked = deps.paused?.() ? [] : await inTransaction(deps.db, async ({ executor }) => {
      const { rows } = await executor.executeSql(
        `update posts set problem = 'unclear'
         where id in (
           select p.id from posts p
           where p.status = 'unconfirmed' and p.problem is distinct from 'unclear' and p.social_account_id is not null
             and greatest(
               (select max(coalesce(a.armed_at, a.claimed_at)) from publish_attempts a where a.post_id = p.id),
               p.restored_at) <= now() - make_interval(hours => $1)
           order by p.publish_at
           limit $2
           for update of p skip locked)
           and status = 'unconfirmed' and problem is distinct from 'unclear'
         returning id, account_id`,
        [TOO_LATE_HOURS, LATE_BATCH],
      );
      return rows as Array<{ id: string; account_id: string }>;
    });
    for (const r of asked) {
      const told = late.get(r.account_id) ?? { accountId: r.account_id, tooLate: 0, unreachable: 0, unclear: 0 };
      told.unclear += 1;
      late.set(r.account_id, told);
    }
    const unclear = asked.length;

    // The late drain: a post on a social account that missed its moment (its time, or a wait that ended) by more than
    // 10 minutes can no longer be claimed. Each gets a new moment: the first now, or 30 minutes behind the last moment
    // given or still waiting on its social account, then 30 minutes apart, oldest first. Its job starts at that
    // moment. Not while Builtiz paused posting: nothing can be claimed, so a moment given now would only pass.
    const spaced = deps.paused?.()
      ? 0
      : await inTransaction(deps.db, async ({ db, executor }) => {
          // The worker normally runs this one sweep at a time. The transaction lock also prevents
          // concurrent sweeps on two workers from allocating independent slots on the same destination.
          const { rows: locks } = await executor.executeSql("select pg_try_advisory_xact_lock(hashtextextended('builtiz.late-drain', 0)) as locked");
          if (!(locks[0] as { locked: boolean } | undefined)?.locked) return 0;
          const { rows } = await db.execute(sql`with need as (
               select id, social_account_id, publish_at from posts
               where status = 'scheduled' and social_account_id is not null
                 and exists (select 1 from accounts owner where owner.id = posts.account_id and owner.deletion_requested_at is null)
                 and greatest(publish_at, coalesce(not_before, publish_at)) <= now() - make_interval(mins => ${LATE_MINUTES})
                 and publish_at > now() - make_interval(hours => ${TOO_LATE_HOURS})
                 -- Allocating moments for untouched ordinary rows while a delivery is unresolved can
                 -- expire those moments before anyone is eligible. Leave network retry allocations intact.
                 and (${ordinaryOrderCandidate('posts', LATE_MINUTES, TOO_LATE_HOURS)} is not true
                   or not exists (select 1 from posts peer where peer.social_account_id = posts.social_account_id
                   and (peer.status in ('publishing', 'unconfirmed')
                     or ((peer.status = 'failed' or (peer.status = 'on_hold' and peer.problem = 'posting_paused'))
                        and not (${nothingCanStillPostFor(sql`peer.id`)})))))
               order by publish_at
               limit ${LATE_BATCH}
               for update skip locked),
             first as (
               select n.social_account_id,
                 greatest(now(), (
                   select max(o.not_before) + make_interval(mins => ${LATE_SPACING_MINUTES}) from posts o
                   where o.social_account_id = n.social_account_id and o.not_before > now() - make_interval(mins => ${LATE_SPACING_MINUTES})
                     and o.status in ('scheduled', 'publishing', 'unconfirmed', 'posted') and o.id not in (select id from need))) as at
               from need n group by n.social_account_id),
             slot as (
               select n.id, f.at + make_interval(mins => ${LATE_SPACING_MINUTES} * (row_number() over (partition by n.social_account_id order by n.publish_at, n.id) - 1)::int) as at
               from need n join first f on f.social_account_id = n.social_account_id)
             -- A wait its network asked for ended over 10 minutes ago: the new moment is Builtiz's own, so the post no
             -- longer says its network asked it to wait (the late stop reads that mark).
             update posts set not_before = slot.at, requeued_at = now(), problem = case when posts.problem = 'limited' then null else posts.problem end
             from slot
             where posts.id = slot.id and posts.status = 'scheduled'
             returning posts.id, posts.social_account_id as lane, posts.not_before`);
          for (const r of rows as Array<Row & { not_before: Date }>) await queue.schedulePublish(r.id, r.lane, new Date(r.not_before), executor);
          return rows.length;
        });

    const requeued = await inTransaction(deps.db, async ({ executor }) => {
      const { rows } = await executor.executeSql(
        `update posts set requeued_at = now()
         where id in (
           select id from posts
           where status = 'scheduled' and social_account_id is null and publish_at < now() - make_interval(mins => $1)
             and exists (select 1 from accounts owner where owner.id = posts.account_id and owner.deletion_requested_at is null)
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
    return { requeued, spaced, checks, unclear };
  };

  try {
    const { requeued, spaced, checks, unclear } = await rest();
    return { released, unconfirmed, requeued, spaced, tooLate, limited, unreachable, unclear, checks };
  } finally {
    // Told last, one account at a time: a slow mail server holds up no post, and a failure to tell never undoes the sweep.
    for (const told of late.values()) await deps.tellLate?.(told).catch(() => console.error('[sweep] an account was not told about its late posts; private details omitted'));
  }
}
