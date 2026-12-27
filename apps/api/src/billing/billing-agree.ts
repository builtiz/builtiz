import { jobRuns, type Database } from '@builtiz/db';
import { and, like, ne, sql } from 'drizzle-orm';
import { recordRun, startHeartbeat } from '../job-runs.js';
import type { BillingMode } from './plans.js';

/**
 * BILLING is read by the API and by the worker, each from its own settings. Set on one only, plans are never applied
 * (the API stores the provider's events and the worker works none) or are applied where the API shows none, and
 * nothing said so. Each service says its setting through the database, at start and again while it runs
 * in job_runs. General status compares the latest reports. Signup and publishing require agreement.
 * A word not said again for `MODE_HOURS` is not counted: that service is stopped, or starting with another setting.
 */
export type BillingService = 'api' | 'worker';
export const MODE_HOURS = 2;
const SIGNUP_WORKER_MODE_MINUTES = 10;
const REPORT_SECONDS = 300;
const PREFIX = 'billing-mode:';

// An older worker deletes every other billing-mode:worker:* before reporting. Keep the new
// reports beyond its reach. The four possible modes bound the number of rows, even across restarts.
const WORKER_PREFIX = 'billing-mode:worker-v2:';
// A legacy DELETE removes this marker even if its following INSERT fails. An old API
// reading the marker cannot mistake it for an affirmative Free or live report.
export const WORKER_GUARD = 'billing-mode:worker:unverified';

export async function markBillingMode(db: Database, service: BillingService, mode: BillingMode): Promise<void> {
  if (service === 'worker') {
    // One statement and database timestamp. Never reset first_run_at on renewal.
    await db.insert(jobRuns).values([
      { name: WORKER_GUARD, periodSeconds: REPORT_SECONDS },
      { name: WORKER_PREFIX + mode, periodSeconds: REPORT_SECONDS },
    ]).onConflictDoUpdate({ target: jobRuns.name, set: { lastRunAt: sql`now()` } });
    return;
  }
  const mine = `${PREFIX}${service}:${mode}`;
  await db.delete(jobRuns).where(and(like(jobRuns.name, `${PREFIX}${service}:%`), ne(jobRuns.name, mine)));
  await recordRun(db, mine, 3600);
}

// A shared sweep may always run on another replica. Report before taking work, then renew
// independently. The first failure must stop startup. Later failures retry on the next tick.
export async function startWorkerBillingReports(db: Database, mode: BillingMode, intervalMs = REPORT_SECONDS * 1000) {
  await markBillingMode(db, 'worker', mode);
  return startHeartbeat(db, intervalMs, (database) => sayBillingMode(database, 'worker', mode), 'after-interval');
}

const cutoff = sql`now() - make_interval(mins => ${SIGNUP_WORKER_MODE_MINUTES})`;

// The original guard starts with the first upgraded report. If it disappeared and was
// recreated, wait a full window even if a legacy writer died between DELETE and INSERT.
// Count future, malformed and legacy reports against agreement. Return the entire suffix
// so neither signup nor publishing accepts a partial match.
export const verifiedWorkerMode = sql`(
  select substr(max(name), ${WORKER_PREFIX.length + 1})
  from job_runs
  where (name like ${WORKER_PREFIX + '%'} or name like 'billing-mode:worker:%')
    and name <> ${WORKER_GUARD} and last_run_at > ${cutoff}
  having count(*) = 1 and max(last_run_at) <= now() and max(name) like ${WORKER_PREFIX + '%'}
    and exists (
      select 1 from job_runs where name = ${WORKER_GUARD}
        and first_run_at <= last_run_at and last_run_at > ${cutoff} and last_run_at <= now()
        and (first_run_at <= ${cutoff} or
          first_run_at <= (select min(first_run_at) from job_runs where name like ${WORKER_PREFIX + '%'}))
    )
)`;

/** Best-effort API reports and worker renewals. */
export async function sayBillingMode(db: Database, service: BillingService, mode: BillingMode): Promise<void> {
  try {
    await markBillingMode(db, service, mode);
    const seen = await billingModesSeen(db);
    const said = billingDisagreement(seen);
    if (said) console.error(`[${service}] ${said}`);
  } catch (error) {
    console.error(`[${service}] could not say its BILLING setting to the other service: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}

/** What each service last said, of those that said it within `MODE_HOURS`. */
export async function billingModesSeen(db: Database, withinMinutes = MODE_HOURS * 60): Promise<Partial<Record<BillingService, string>>> {
  const rows = await db
    .select({ name: jobRuns.name })
    .from(jobRuns)
    .where(and(like(jobRuns.name, `${PREFIX}%`), sql`${jobRuns.lastRunAt} > now() - make_interval(mins => ${withinMinutes})`))
    .orderBy(jobRuns.lastRunAt);
  return modesFrom(rows.map((row) => row.name));
}

/** Reads `billing-mode:<service>:<mode>` names, oldest first, into what each service said last. */
export function modesFrom(names: readonly string[]): Partial<Record<BillingService, string>> {
  const seen: Partial<Record<BillingService, string>> = {};
  for (const name of names) {
    if (name === WORKER_GUARD) continue;
    const [service, mode] = name.slice(PREFIX.length).split(':');
    if (service === 'api' && mode) seen.api = mode;
    if ((service === 'worker' || service === 'worker-v2') && mode) seen.worker = mode;
  }
  return seen;
}

/** A sentence when both services have said their setting and the two differ. */
export function billingDisagreement(seen: Partial<Record<BillingService, string>>): string | undefined {
  if (seen.api === undefined || seen.worker === undefined || seen.api === seen.worker) return undefined;
  return `BILLING is "${seen.api}" on the API and "${seen.worker}" on the worker. Plans are not applied until both are set the same.`;
}

/** New hosted signups need a publishing worker that recently reported the same plan policy. */
export async function hostedSignupsHavePlan(db: Database, appUrl: string, mode: BillingMode): Promise<boolean> {
  try {
    // The plan gate follows the hosted DNS name even if the configured scheme or port changes.
    const hostname = new URL(appUrl).hostname.replace(/\.$/, '');
    if (hostname !== 'app.builtiz.com') return true;
    if (mode !== 'free' && mode !== 'live') return false;
    const result = await db.execute<{ mode: string | null }>(sql`select ${verifiedWorkerMode} as mode`);
    return result.rows[0]?.mode === mode;
  } catch {
    return false;
  }
}
