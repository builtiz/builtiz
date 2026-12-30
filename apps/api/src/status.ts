import { isNetwork, RULES } from '@builtiz/connectors/rules';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { billingDisagreement, MODE_HOURS, modesFrom, verifiedWorkerMode, WORKER_GUARD } from './billing/billing-agree.js';
import type { BillingMode } from './billing/plans.js';
import { SWEEP_STEPS_JOB } from './sweep-steps.js';
import { KEY_NOT_IN_USE_JOB, UNREAD_JOB, VIDEO_WORKER_JOB } from './job-runs.js';

/** Seconds of silence from the worker before posting counts as stopped. */
const WORKER_SILENT_SECONDS = 120;
/** Seconds past its time before a waiting post counts as late. */
const POST_LATE_SECONDS = 600;
/** Twice the sweeper's period. */
const SWEEP_LATE_SECONDS = 600;
/** Four of the sweeper's periods: one step that failed once, or one slow night's copy, is not yet a problem. */
const STEPS_LATE_SECONDS = 1200;
/**
 * A video worker silent this long counts only while a video waits to be converted: one that was retired (the main
 * worker converts again) then stops failing the check by itself, and one that died is still said the moment it matters.
 */
const VIDEO_RETIRED_SECONDS = 86_400;
/**
 * Two of the sweeper's periods and a little: how long the record of unreadable sign-ins counts after it was last
 * written. The worker writes it at every sweep while a connected account's sign-in is under a key that is not loaded.
 */
const UNREAD_FRESH_SECONDS = 660;

type PublishingMode = 'active' | 'paused' | 'mixed' | 'unknown';

export interface Snapshot {
  publishingMode?: PublishingMode;
  workerAge: number | null;
  workerFirstAge: number | null;
  sweepAge: number | null;
  /** Seconds since a sweep last finished every step after the check for stuck posts. Null: no worker has recorded one yet. */
  stepsAge?: number | null;
  /** Seconds since the video worker last reported. Null: this copy never ran one (the main worker converts, or nobody). */
  videoAge?: number | null;
  /** Videos uploaded and not yet converted or refused. */
  videosWaiting?: number;
  /** Seconds since the worker last met a stored sign-in the keys cannot read. Null: never. */
  unreadAge?: number | null;
  /** Seconds since a service last refused to store a sign-in with its newest key; null when it never did. */
  keyNotInUseAge?: number | null;
  /** What the API and the worker each last said BILLING is, as `billing-mode:<service>:<mode>`, oldest first. */
  billingModes?: string[];
  oldestDueLate: number | null;
  /** Posts past their time that wait for a later moment: one the sweeper gave a late post, or a back-off. They are not in `oldestDueLate`. */
  waitingLate?: number;
  publishing: number;
  unconfirmed: number;
  /** Networks where Builtiz's own account cannot post for now (`held_networks`), and how many posts wait there. */
  held: Array<{ network: string; waiting: number }>;
}

export interface Status {
  status: 'ok' | 'failing';
  /** Plain sentences, for a person reading an uptime alert. Empty when all is well. */
  problems: string[];
  postingService: { lastReportedSecondsAgo: number | null; mode: PublishingMode };
  cleanUp: { lastRanSecondsAgo: number | null; everyStepLastFinishedSecondsAgo: number | null };
  /** The video worker, where one runs. Null: none has ever reported here. */
  videoService: { lastReportedSecondsAgo: number | null };
  posts: { oldestWaitingSecondsLate: number; waitingForALaterTry: number; postingNow: number; checking: number };
  /** Networks where Builtiz's own account cannot post for now, by name. */
  heldNetworks: string[];
}

/** One query, by the database clock, so the API's own clock never matters. */
export async function readSnapshot(db: Database): Promise<Snapshot> {
  const result = await db.execute(sql`
    select
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = 'worker') as worker_age,
      (select case
         when count(*) = 2 then 'mixed'
         when max(last_run_at) = (select last_run_at from job_runs where name = 'worker')
           then case max(name) when 'worker:active' then 'active' else 'paused' end
         else 'unknown' end
       from job_runs where name in ('worker:active', 'worker:paused')
         and last_run_at between now() - make_interval(secs => ${WORKER_SILENT_SECONDS}) and now()) as publishing_mode,
      (select extract(epoch from now() - first_run_at)::float8 from job_runs where name = 'worker') as worker_first_age,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = 'sweep') as sweep_age,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = ${SWEEP_STEPS_JOB}) as steps_age,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = ${VIDEO_WORKER_JOB}) as video_age,
      (select count(*)::int from media where kind = 'video' and received_at is not null and uploaded_at is null and problem is null and deleted_at is null) as videos_waiting,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = ${UNREAD_JOB}) as unread_age,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = ${KEY_NOT_IN_USE_JOB}) as key_not_in_use_age,
      (select coalesce(json_agg(name order by last_run_at), '[]'::json) from job_runs
         where name like 'billing-mode:%' and last_run_at > now() - make_interval(hours => ${MODE_HOURS})) as billing_modes,
      (select extract(epoch from now() - min(greatest(publish_at, coalesce(not_before, publish_at))))::float8
         from posts p join accounts a on a.id = p.account_id
         where a.deletion_requested_at is null and p.status = 'scheduled' and publish_at <= now()
           and (not_before is null or not_before <= now())) as oldest_due_late,
      (select count(*)::int from posts p join accounts a on a.id = p.account_id
         where a.deletion_requested_at is null and p.status = 'scheduled'
           and publish_at <= now() - make_interval(secs => ${POST_LATE_SECONDS}) and not_before > now()) as waiting_late,
      (select count(*)::int from posts where status = 'publishing') as publishing,
      (select count(*)::int from posts where status = 'unconfirmed') as unconfirmed,
      (select coalesce(json_agg(json_build_object('network', h.network, 'waiting',
         (select count(*)::int from posts p join accounts a on a.id = p.account_id
            where a.deletion_requested_at is null and p.network = h.network and p.status = 'scheduled' and p.problem = 'held_by_builtiz'))
         order by h.network), '[]'::json) from held_networks h) as held`);
  const row = result.rows[0] as Record<string, number | null> & { publishing_mode: PublishingMode; held: Snapshot['held'] | string; billing_modes: string[] | string | null };
  return {
    // Compare timestamps in Postgres at full precision. A newer heartbeat from an old
    // worker must not inherit the last reported mode during rollback.
    publishingMode: row.publishing_mode ?? 'unknown',
    workerAge: row.worker_age ?? null,
    workerFirstAge: row.worker_first_age ?? null,
    sweepAge: row.sweep_age ?? null,
    stepsAge: row.steps_age ?? null,
    videoAge: row.video_age ?? null,
    videosWaiting: row.videos_waiting ?? 0,
    unreadAge: row.unread_age ?? null,
    keyNotInUseAge: row.key_not_in_use_age ?? null,
    billingModes: typeof row.billing_modes === 'string' ? (JSON.parse(row.billing_modes) as string[]) : (row.billing_modes ?? []),
    oldestDueLate: row.oldest_due_late ?? null,
    waitingLate: row.waiting_late ?? 0,
    publishing: row.publishing ?? 0,
    unconfirmed: row.unconfirmed ?? 0,
    held: typeof row.held === 'string' ? (JSON.parse(row.held) as Snapshot['held']) : (row.held ?? []),
  };
}

const whole = (seconds: number | null) => (seconds === null ? null : Math.max(0, Math.round(seconds)));

/** Turns the numbers into a verdict. Kept apart from the query so each rule is easy to test. */
export function judge(s: Snapshot): Status {
  const problems: string[] = [];
  if (s.workerAge === null) {
    problems.push('The posting service has never reported. Posts are not being posted.');
  } else if (s.workerAge > WORKER_SILENT_SECONDS) {
    problems.push(`The posting service last reported ${whole(s.workerAge)} seconds ago. Posts are not being posted.`);
  }
  if (s.oldestDueLate !== null && s.oldestDueLate > POST_LATE_SECONDS) {
    problems.push(`The oldest post waiting is ${whole(s.oldestDueLate)} seconds late.`);
  }
  // The clean-up check gets one full period to run for the first time after the worker first starts.
  const sweepLate = s.sweepAge !== null ? s.sweepAge > SWEEP_LATE_SECONDS : (s.workerFirstAge ?? 0) > SWEEP_LATE_SECONDS;
  if (sweepLate) {
    problems.push(
      s.sweepAge === null
        ? 'The clean-up check for stuck posts has never run.'
        : `The clean-up check for stuck posts last ran ${whole(s.sweepAge)} seconds ago.`,
    );
  }
  // The steps after that check (renewals, clean-ups, billing, files): one that keeps throwing is seen here, from a
  // worker's first sweep on, since the worker writes this record once at its start (`startRun`). A copy whose worker
  // is older than that has no record and is not failing for it.
  const stepsAge = s.stepsAge ?? null;
  if (stepsAge !== null && stepsAge > STEPS_LATE_SECONDS) problems.push(`A step of the regular clean-up is failing or too slow: every step last finished ${whole(stepsAge)} seconds ago.`);
  // A video worker that has reported and went silent. One that never ran here has no row and is not looked for.
  const videoAge = s.videoAge ?? null;
  if (videoAge !== null && videoAge > WORKER_SILENT_SECONDS && (videoAge <= VIDEO_RETIRED_SECONDS || (s.videosWaiting ?? 0) > 0)) problems.push(`The video service last reported ${whole(videoAge)} seconds ago. Uploaded videos are not being converted.`);
  const unreadAge = s.unreadAge ?? null;
  if (unreadAge !== null && unreadAge <= UNREAD_FRESH_SECONDS) {
    problems.push('Some stored sign-ins cannot be read with the keys in TOKEN_KEYS, so their posts wait. Set TOKEN_KEYS on the API and the worker to the keys they were stored with. A key that is lost for good: take its name out of TOKEN_KEYS, then run rekey with --ask-to-reconnect and that name, which asks those accounts to reconnect.');
  }
  const keyNotInUseAge = s.keyNotInUseAge ?? null;
  if (keyNotInUseAge !== null && keyNotInUseAge <= UNREAD_FRESH_SECONDS) {
    problems.push('A running service may not store with its newest key in TOKEN_KEYS (this database has no record of that key, as after a restore), so it saves no new or renewed sign-in. Restart the API and the worker with the same TOKEN_KEYS.');
  }
  const billing = billingDisagreement(modesFrom(s.billingModes ?? []));
  if (billing) problems.push(billing);
  // Builtiz's own account at a network cannot post (X out of credit): its posts wait until someone fixes it.
  for (const { network, waiting } of s.held) {
    const name = isNetwork(network) ? RULES[network].name : network;
    const posts = waiting === 1 ? '1 post waits' : `${waiting} posts wait`;
    problems.push(`Builtiz's own ${name} account or app cannot post right now, so posts to ${name} wait (${posts}). Check its credit, limits and settings at ${name}.`);
  }
  return {
    status: problems.length ? 'failing' : 'ok',
    problems,
    postingService: { lastReportedSecondsAgo: whole(s.workerAge), mode: s.publishingMode ?? 'unknown' },
    cleanUp: { lastRanSecondsAgo: whole(s.sweepAge), everyStepLastFinishedSecondsAgo: whole(stepsAge) },
    videoService: { lastReportedSecondsAgo: whole(videoAge) },
    posts: { oldestWaitingSecondsLate: whole(s.oldestDueLate) ?? 0, waitingForALaterTry: s.waitingLate ?? 0, postingNow: s.publishing, checking: s.unconfirmed },
    heldNetworks: s.held.map(({ network }) => network),
  };
}

/** Counts stop at 100. The monitor only needs to know if an operator has work to do. */
const CONFIRMATION_MONITOR_COUNT_LIMIT = 100;
const DELIVERY_CONFIRMATION_HOURS = 2;
const PAYMENT_CONFIRMATION_HOURS = 2;
const UNBOUND_CHECKOUT_MINUTES = 5;

export interface ConfirmationCounts {
  workerBillingModeUnverified: boolean;
  overdueConfirmations: number;
  overdueUnboundCheckouts: number;
  /** Reservations with a completed transaction event still waiting to be processed. */
  overduePaymentEvents: number;
}

export interface PublishingStatus extends Status {
  posts: Status['posts'] & { overdueConfirmations: number };
  billing: Pick<ConfirmationCounts, 'overdueUnboundCheckouts' | 'overduePaymentEvents'>;
}

/**
 * Keep this read out of the deployment check. The provider environment separates live orders from sandbox fixtures.
 * The stricter monitor uses the signup gate's freshness window. Even Free requires a current worker policy.
 * Inspect the API's checkout environment even when the worker is stale or disagrees about its policy.
 * Use the actual enabled API policy even when its own mode report has not been saved. Only fall back to
 * the worker's last mode report when the API policy is unknown.
 * Checkout reservations with a provider ID can be ordinary open orders. Require a stored, non-simulated
 * transaction.completed event before treating one as payment work. A lost event with no saved provider result
 * cannot be distinguished from an open order here. The worker's provider reconciliation still covers that case.
 * TikTok may report processing for hours. Its check refreshes requeued_at while the provider asks us to wait.
 */
export async function readConfirmationCounts(db: Database, configuredMode?: Exclude<BillingMode, 'off'>): Promise<ConfirmationCounts> {
  const result = await db.execute<{
    worker_billing_mode_unverified: boolean;
    overdue_confirmations: number;
    overdue_unbound_checkouts: number;
    overdue_payment_events: number;
  }>(sql`
    with billing_reports as (
      select name, case when name like 'billing-mode:api:%' then 'api' else 'worker' end as service,
        split_part(name, ':', 3) as mode, last_run_at
      from job_runs
      where (name like 'billing-mode:worker:%' or name like 'billing-mode:worker-v2:%' or name like 'billing-mode:api:%')
        and name <> ${WORKER_GUARD} and last_run_at > now() - make_interval(hours => ${MODE_HOURS})
    ), billing_mode as (
      select distinct on (service) service, mode
      from billing_reports
      where last_run_at <= now()
      order by service, last_run_at desc, name
    ), api_policy as (
      select coalesce(${configuredMode ?? null}::text, (select mode from billing_mode where service = 'api')) as mode
    ), pending as not materialized (
      select s.account_id, s.provider_env, s.provider_transaction_id, s.created_at
      from sandbox_checkouts s
      where s.provider_env = coalesce(
        (select mode from api_policy),
        (select mode from billing_mode where service = 'worker')
      )
    )
    select
      exists (select 1 from api_policy where mode in ('free', 'live', 'sandbox')
        and ${verifiedWorkerMode} is distinct from mode) as worker_billing_mode_unverified,
      (select count(*)::int from (
        select 1 from posts p
        where p.status = 'unconfirmed' and p.problem is distinct from 'unclear'
          and p.social_account_id is not null
          and p.publish_at < now() - make_interval(hours => ${DELIVERY_CONFIRMATION_HOURS})
          and greatest(
            (select max(coalesce(a.armed_at, a.claimed_at)) from publish_attempts a where a.post_id = p.id),
            p.restored_at
          ) < now() - make_interval(hours => ${DELIVERY_CONFIRMATION_HOURS})
          and (p.network <> 'tiktok' or p.requeued_at is null
            or p.requeued_at < now() - make_interval(hours => ${DELIVERY_CONFIRMATION_HOURS}))
        limit ${CONFIRMATION_MONITOR_COUNT_LIMIT}
      ) checks) as overdue_confirmations,
      (select count(*)::int from (
        select 1 from pending
        where provider_transaction_id is null
          and created_at < now() - make_interval(mins => ${UNBOUND_CHECKOUT_MINUTES})
        limit ${CONFIRMATION_MONITOR_COUNT_LIMIT}
      ) unbound) as overdue_unbound_checkouts,
      (select count(*)::int from (
        select 1 from pending p
        join checkout_transactions c on c.provider = 'paddle' and c.account_id = p.account_id
          and c.provider_env = p.provider_env and c.provider_transaction_id = p.provider_transaction_id
        where not exists (
          select 1 from subscriptions s where s.account_id = p.account_id
            and s.provider_env = p.provider_env and s.status <> 'canceled'
        )
        and exists (
          select 1 from billing_events e where e.provider = c.provider and e.provider_env = c.provider_env
            and e.outcome = 'received' and e.event_type = 'transaction.completed'
            and e.detail->>'kind' = 'checkout' and e.detail->>'transactionId' = c.provider_transaction_id
            and (e.detail->>'simulated') is distinct from 'true'
            and e.received_at < now() - make_interval(hours => ${PAYMENT_CONFIRMATION_HOURS})
        )
        limit ${CONFIRMATION_MONITOR_COUNT_LIMIT}
      ) paid) as overdue_payment_events
  `);
  const row = result.rows[0]!;
  return {
    workerBillingModeUnverified: row.worker_billing_mode_unverified,
    overdueConfirmations: row.overdue_confirmations,
    overdueUnboundCheckouts: row.overdue_unbound_checkouts,
    overduePaymentEvents: row.overdue_payment_events,
  };
}

export function judgePublishing(status: Status, counts: ConfirmationCounts): PublishingStatus {
  const problems = [...status.problems];
  const mode = status.postingService.mode;
  if (mode !== 'active') {
    problems.push(mode === 'paused' ? 'Posting is paused. Check whether maintenance is still in progress.'
      : mode === 'mixed' ? 'The posting service reported both active and paused. Check whether an older version is still running.'
      : 'Builtiz cannot confirm whether posting is active. Check the posting service and its version.');
  }
  const { overdueConfirmations, overdueUnboundCheckouts, overduePaymentEvents } = counts;
  // A specific disagreement already fails the monitor and names both settings.
  if (counts.workerBillingModeUnverified && !problems.some((problem) => problem.startsWith('BILLING is '))) {
    problems.push('Builtiz cannot verify the billing worker mode. Check that its billing settings match the API.');
  }
  if (overdueConfirmations > 0) problems.push('Some posts have waited too long for an automatic delivery check. Check the publishing worker and network responses.');
  if (overdueUnboundCheckouts > 0) problems.push('Some checkout orders still need to be matched to their provider transactions. Payment has not been confirmed.');
  if (overduePaymentEvents > 0) problems.push('Some confirmed checkout payments are still waiting for plan activation. Check the billing worker.');
  return {
    ...status,
    status: problems.length ? 'failing' : 'ok',
    problems,
    posts: { ...status.posts, overdueConfirmations },
    billing: { overdueUnboundCheckouts, overduePaymentEvents },
  };
}
