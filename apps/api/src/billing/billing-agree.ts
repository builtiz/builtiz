import { jobRuns, type Database } from '@builtiz/db';
import { and, like, ne, sql } from 'drizzle-orm';
import { recordRun } from '../job-runs.js';
import type { BillingMode } from './plans.js';

/**
 * BILLING is read by the API and by the worker, each from its own settings. Set on one only, plans are never applied
 * (the API stores the provider's events and the worker works none) or are applied where the API shows none, and
 * nothing said so. Each service says its setting through the database, at start and again while it runs
 * (`job_runs`, name `billing-mode:<service>:<mode>`); the status check fails while the two differ (status.ts).
 * A word not said again for `MODE_HOURS` is not counted: that service is stopped, or starting with another setting.
 */
export type BillingService = 'api' | 'worker';
export const MODE_HOURS = 2;
const PREFIX = 'billing-mode:';

/** Says this service's BILLING setting, and takes back any other it said before. */
export async function markBillingMode(db: Database, service: BillingService, mode: BillingMode): Promise<void> {
  const mine = `${PREFIX}${service}:${mode}`;
  await db.delete(jobRuns).where(and(like(jobRuns.name, `${PREFIX}${service}:%`), ne(jobRuns.name, mine)));
  await recordRun(db, mine, 3600);
}

/** The same, for a start and a timer: a database that does not answer is logged, never a reason to stop. */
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
    const [service, mode] = name.slice(PREFIX.length).split(':');
    if ((service === 'api' || service === 'worker') && mode) seen[service] = mode;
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
    const seen = await billingModesSeen(db, 10);
    return seen.worker === mode;
  } catch {
    return false;
  }
}
