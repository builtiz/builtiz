import { isNetwork, RULES } from '@builtiz/connectors/rules';
import type { Database } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/** Seconds of silence from the worker before posting counts as stopped. */
const WORKER_SILENT_SECONDS = 120;
/** Seconds past its time before a waiting post counts as late. */
const POST_LATE_SECONDS = 600;
/** Twice the sweeper's period. */
const SWEEP_LATE_SECONDS = 600;

export interface Snapshot {
  workerAge: number | null;
  workerFirstAge: number | null;
  sweepAge: number | null;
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
  postingService: { lastReportedSecondsAgo: number | null };
  cleanUp: { lastRanSecondsAgo: number | null };
  posts: { oldestWaitingSecondsLate: number; waitingForALaterTry: number; postingNow: number; checking: number };
  /** Networks where Builtiz's own account cannot post for now, by name. */
  heldNetworks: string[];
}

/** One query, by the database clock, so the API's own clock never matters. */
export async function readSnapshot(db: Database): Promise<Snapshot> {
  const result = await db.execute(sql`
    select
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = 'worker') as worker_age,
      (select extract(epoch from now() - first_run_at)::float8 from job_runs where name = 'worker') as worker_first_age,
      (select extract(epoch from now() - last_run_at)::float8 from job_runs where name = 'sweep') as sweep_age,
      (select extract(epoch from now() - min(greatest(publish_at, coalesce(not_before, publish_at))))::float8
         from posts
         where status = 'scheduled' and publish_at <= now() and (not_before is null or not_before <= now())) as oldest_due_late,
      (select count(*)::int from posts where status = 'scheduled' and publish_at <= now() - make_interval(secs => ${POST_LATE_SECONDS}) and not_before > now()) as waiting_late,
      (select count(*)::int from posts where status = 'publishing') as publishing,
      (select count(*)::int from posts where status = 'unconfirmed') as unconfirmed,
      (select coalesce(json_agg(json_build_object('network', h.network, 'waiting',
         (select count(*)::int from posts p where p.network = h.network and p.status = 'scheduled' and p.problem = 'held_by_builtiz'))
         order by h.network), '[]'::json) from held_networks h) as held`);
  const row = result.rows[0] as Record<string, number | null> & { held: Snapshot['held'] | string };
  return {
    workerAge: row.worker_age ?? null,
    workerFirstAge: row.worker_first_age ?? null,
    sweepAge: row.sweep_age ?? null,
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
  // Builtiz's own account at a network cannot post (X out of credit): its posts wait until someone fixes it.
  for (const { network, waiting } of s.held) {
    const name = isNetwork(network) ? RULES[network].name : network;
    const posts = waiting === 1 ? '1 post waits' : `${waiting} posts wait`;
    problems.push(`Builtiz's own ${name} account or app cannot post right now, so posts to ${name} wait (${posts}). Check its credit, limits and settings at ${name}.`);
  }
  return {
    status: problems.length ? 'failing' : 'ok',
    problems,
    postingService: { lastReportedSecondsAgo: whole(s.workerAge) },
    cleanUp: { lastRanSecondsAgo: whole(s.sweepAge) },
    posts: { oldestWaitingSecondsLate: whole(s.oldestDueLate) ?? 0, waitingForALaterTry: s.waitingLate ?? 0, postingNow: s.publishing, checking: s.unconfirmed },
    heldNetworks: s.held.map(({ network }) => network),
  };
}
