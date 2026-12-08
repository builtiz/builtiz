import { analyticsOn, IN_FLIGHT_MS, sendEvent, setPerson, SIGN_IN_METHODS, type DeleterSetup, type SignInMethod } from '@builtiz/analytics';
import type { AnalyticsSharing } from '@builtiz/contracts';
import { accounts, authSignInMethods, memberships, type Database } from '@builtiz/db';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { afterCommit } from './analytics-events.js';
import { askTurnedOff, deleteAnalytics, type AnalyticsDeletion } from './delete-account.js';
import { reportError } from './error-reports.js';

/**
 * "Share how I use Builtiz" in Settings > Privacy (decided 4 Dec 2026: on for accounts made under the new privacy
 * policy, off for those made before it). The choice is `accounts.analytics_off_at`: empty means counted.
 *
 * - Turned on: the next event is sent (the gate reads the account on every send), and PostHog is told what it may
 *   keep about the person (the sign-up day and how they sign in), with `account_created` from the account's row, the
 *   same event, with the same id, a sign-up while sharing was on would have sent.
 * - Turned off: the next event is dropped, and what PostHog holds for the account is deleted in the background,
 *   after `IN_FLIGHT_MS`, so an event sent just before has reached PostHog; nothing waits on it, and a failure is
 *   logged by its kind. Turned on again before then, nothing is deleted. PostHog's yes is recorded in
 *   `accounts.analytics_deleted_at`; every change of the switch empties it.
 * - Asked again: `sweepAnalyticsDeletions` (2 minutes after the API starts, then hourly) asks PostHog for every
 *   account turned off that has no yes yet, however long PostHog or the API was down, and again for 7 days after the
 *   yes, as for deleted accounts (`deleteAnalytics`). A deletion still not accepted a day after the switch is
 *   reported as an error, so someone looks.
 */

export interface SwitchDeps {
  /** How this process deletes at PostHog (`deleterFromEnv`). */
  deleter: DeleterSetup;
  /** How long to wait before deleting; `IN_FLIGHT_MS` by default. */
  waitMs?: number;
  /** Runs `job` after `ms` in the background; an unref'd timer by default. Tests run the job themselves. */
  schedule?: (job: () => Promise<void>, ms: number) => void;
  /** Where a failed deletion is reported, by its kind only. Default: `console.warn`. */
  log?: (line: string) => void;
  /** Where overdue deletions are reported as an error. Default: Sentry (`reportError`), when it is on. */
  report?: (error: Error) => void;
}

/**
 * `available` only where this copy counts (`POSTHOG_KEY`) and can delete what it counted (the personal key and the
 * project): the switch promises that turning it off deletes, so it shows only where that is true.
 */
export async function readSharing(db: Database, accountId: string, deps: SwitchDeps): Promise<AnalyticsSharing> {
  const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId));
  return { on: row ? row.offAt === null : false, available: analyticsOn() && deps.deleter.kind === 'on' };
}

/** Saves the choice. Only a change of it does anything more; sending the same choice twice is safe. */
export async function saveSharing(db: Database, accountId: string, on: boolean, deps: SwitchDeps): Promise<AnalyticsSharing> {
  if (on) {
    const [turned] = await db
      .update(accounts)
      .set({ analyticsOffAt: null, analyticsDeletedAt: null })
      .where(and(eq(accounts.id, accountId), isNotNull(accounts.analyticsOffAt)))
      .returning({ createdAt: accounts.createdAt });
    if (turned) await reportTurnedOn(db, accountId, turned.createdAt);
  } else {
    const [turned] = await db
      .update(accounts)
      .set({ analyticsOffAt: sql`clock_timestamp()`, analyticsDeletedAt: null })
      .where(and(eq(accounts.id, accountId), isNull(accounts.analyticsOffAt)))
      .returning({ offAt: sql<string>`${accounts.analyticsOffAt}::text` });
    if (turned?.offAt) deleteLater(db, accountId, turned.offAt, deps);
  }
  return readSharing(db, accountId, deps);
}

/** What a sign-up with sharing on would have sent: the person's sign-up day and way in, and `account_created`. */
async function reportTurnedOn(db: Database, accountId: string, createdAt: Date): Promise<void> {
  if (!analyticsOn()) return;
  try {
    // How the account's first person first signed in (`credential` is Builtiz's own email sign-in).
    const [first] = await db
      .select({ providerId: authSignInMethods.providerId })
      .from(memberships)
      .innerJoin(authSignInMethods, eq(authSignInMethods.userId, memberships.userId))
      .where(eq(memberships.accountId, accountId))
      .orderBy(asc(authSignInMethods.createdAt), asc(authSignInMethods.id))
      .limit(1);
    const method = first ? (first.providerId === 'credential' ? 'email' : first.providerId) : null;
    const known = method !== null && (SIGN_IN_METHODS as readonly string[]).includes(method) ? (method as SignInMethod) : null;
    afterCommit(() => {
      setPerson(db, accountId, { signed_up_on: createdAt.toISOString().slice(0, 10), ...(known ? { sign_in_method: known } : {}) });
      if (known) sendEvent(db, accountId, 'account_created', { sign_in_method: known }, { seed: accountId, at: createdAt });
    });
  } catch (error) {
    console.warn(`[analytics] sharing turned on, person not set: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}

/**
 * Deletes at PostHog in the background, once events sent before the switch have arrived, unless sharing was
 * turned on again since, or turned off again later (that later switch deletes). PostHog's yes is recorded for this
 * switch only. Never throws, never blocks.
 */
function deleteLater(db: Database, accountId: string, offAt: string, deps: SwitchDeps): void {
  const { deleter } = deps;
  // Off or missing: `available` is false, so Settings shows no switch and promises nothing.
  if (deleter.kind !== 'on') return;
  const log = deps.log ?? ((line: string) => console.warn(line));
  const run = async () => {
    try {
      // Read again just before the call: gone (deletion asks PostHog itself), turned on again, or off again later is
      // not this switch's to delete. A turn back on in the milliseconds between this read and the call loses the
      // person that turn on just set: an accepted limit.
      const result = await askTurnedOff(db, deleter.deleter, [{ id: accountId, off_at: offAt }]);
      if (result.failed > 0) log(`[analytics] sharing turned off, PostHog did not delete: ${result.failure}. The hourly sweep asks again until it does.`);
    } catch (error) {
      log(`[analytics] sharing turned off, PostHog not asked: ${error instanceof Error ? error.name : 'unknown'}. The hourly sweep asks again until it does.`);
    }
  };
  (deps.schedule ?? defaultSchedule)(run, deps.waitMs ?? IN_FLIGHT_MS);
}

const defaultSchedule = (job: () => Promise<void>, ms: number): void => {
  setTimeout(() => void job(), ms).unref();
};

/** A deletion PostHog has not accepted this long after the switch or the account's deletion is reported as an error. */
export const OVERDUE_HOURS = 24;

/** When this process last reported overdue deletions to Sentry; emptied once none is overdue. */
const overdueIncident: { reportedAt?: number | undefined } = {};

/** Reported to Sentry (by its type only) when deletions at PostHog are overdue. */
export class AnalyticsDeletionOverdue extends Error {
  constructor() {
    super('analytics deletion overdue');
    this.name = 'AnalyticsDeletionOverdue';
  }
}

/**
 * The hourly sweep: asks PostHog again, as `delete-account --analytics --confirm` does, for every deleted account and
 * every account turned off that waits for its yes or got it within the last 7 days, leaving those younger than the
 * wait to the deletion already waiting for them. Then counts deletions still without a yes after `OVERDUE_HOURS`:
 * they are logged every sweep and reported as an error once a day while they last. Never throws: a sweep that failed
 * answers `failed`.
 */
export async function sweepAnalyticsDeletions(
  db: Database,
  deps: SwitchDeps & { batch?: number; overdue?: { reportedAt?: number | undefined } },
): Promise<AnalyticsDeletion> {
  const { deleter } = deps;
  if (deleter.kind === 'off') return { kind: 'off' };
  if (deleter.kind === 'missing') return { kind: 'missing', names: deleter.names };
  const log = deps.log ?? ((line: string) => console.warn(line));
  const report = deps.report ?? ((error: Error) => reportError(error, { where: 'api', route: 'analytics-sweep' }));
  try {
    const result = await deleteAnalytics(db, deleter, { confirm: true, skipYoung: true, waitMs: deps.waitMs ?? IN_FLIGHT_MS, ...(deps.batch ? { batch: deps.batch } : {}) });
    if (result.kind === 'done' && result.failed > 0) log(`[analytics] sweep: PostHog did not delete for ${result.failed} accounts: ${result.failure}. The next sweep asks again.`);
    const [overdue] = (
      await db.execute<{ count: number }>(sql`
        select (
          (select count(*) from accounts where analytics_off_at is not null and analytics_deleted_at is null
             and analytics_off_at < now() - make_interval(hours => ${OVERDUE_HOURS}))
          + (select count(*) from deleted_accounts d where d.analytics_deleted_at is null
             and d.deleted_at < now() - make_interval(hours => ${OVERDUE_HOURS})
             and not exists (select 1 from accounts a where a.id = d.account_id))
        )::int as count`)
    ).rows;
    const incident = deps.overdue ?? overdueIncident;
    if ((overdue?.count ?? 0) > 0) {
      log(`[analytics] ${overdue!.count} deletions at PostHog still not accepted after ${OVERDUE_HOURS} hours. Check PostHog's status and the personal key, then run delete-account --analytics --confirm.`);
      // Once a day while it lasts: the log says it every hour, Sentry hears it once.
      const now = Date.now();
      if (incident.reportedAt === undefined || now - incident.reportedAt >= 24 * 3_600_000) {
        incident.reportedAt = now;
        report(new AnalyticsDeletionOverdue());
      }
    } else {
      // Over: the next one is a new incident, reported at once.
      incident.reportedAt = undefined;
    }
    return result;
  } catch (error) {
    const failure = error instanceof Error ? error.name : 'unknown';
    log(`[analytics] sweep of deletions at PostHog failed: ${failure}. The next sweep asks again.`);
    return { kind: 'failed', failure };
  }
}
