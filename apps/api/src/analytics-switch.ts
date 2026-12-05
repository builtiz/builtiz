import { analyticsOn, DELETE_BATCH, IN_FLIGHT_MS, sendEvent, setPerson, SIGN_IN_METHODS, type DeleterSetup, type SignInMethod } from '@builtiz/analytics';
import type { AnalyticsSharing } from '@builtiz/contracts';
import { accounts, authSignInMethods, memberships, type Database } from '@builtiz/db';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { afterCommit } from './analytics-events.js';

/**
 * "Share how I use Builtiz" in Settings > Privacy (decided 4 Dec 2026: on for accounts made under the new privacy
 * policy, off for those made before it). The choice is `accounts.analytics_off_at`: empty means counted.
 *
 * - Turned on: the next event is sent (the gate reads the account on every send), and PostHog is told what it may
 *   keep about the person (the sign-up day and how they sign in), with `account_created` from the account's row, the
 *   same event, with the same id, a sign-up while sharing was on would have sent.
 * - Turned off: the next event is dropped, and what PostHog holds for the account is deleted in the background,
 *   after `IN_FLIGHT_MS`, so an event sent just before has reached PostHog; nothing waits on it, and a failure is
 *   logged by its kind. Turned on again before then, nothing is deleted. A restart in between loses that timer, so
 *   `sweepTurnedOff` (hourly in the API) asks again for every account turned off in the last `SWEEP_HOURS`, and
 *   `delete-account --analytics` for every one turned off this week.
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
      .set({ analyticsOffAt: null })
      .where(and(eq(accounts.id, accountId), isNotNull(accounts.analyticsOffAt)))
      .returning({ createdAt: accounts.createdAt });
    if (turned) await reportTurnedOn(db, accountId, turned.createdAt);
  } else {
    const [turned] = await db
      .update(accounts)
      .set({ analyticsOffAt: sql`clock_timestamp()` })
      .where(and(eq(accounts.id, accountId), isNull(accounts.analyticsOffAt)))
      .returning({ offAt: accounts.analyticsOffAt });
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
 * turned on again since, or turned off again later (that later switch deletes). Never throws, never blocks.
 */
function deleteLater(db: Database, accountId: string, offAt: Date, deps: SwitchDeps): void {
  const { deleter } = deps;
  // Off or missing: `available` is false, so Settings shows no switch and promises nothing.
  if (deleter.kind !== 'on') return;
  const log = deps.log ?? ((line: string) => console.warn(line));
  const run = async () => {
    try {
      const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId));
      // Gone (deletion asks PostHog itself), turned on again, or off again later: not this switch's to delete. A
      // turn back on in the milliseconds between this read and the call is caught by `account_created` being sent
      // again by the next turn on; the person's properties come back with the next event.
      if (!row || row.offAt === null || row.offAt.getTime() !== offAt.getTime()) return;
      const result = await deleter.deleter.deletePersons([accountId]);
      if (!result.deleted) log(`[analytics] sharing turned off, PostHog did not delete: ${result.kind}. The hourly sweep asks again.`);
    } catch (error) {
      log(`[analytics] sharing turned off, PostHog not asked: ${error instanceof Error ? error.name : 'unknown'}. The hourly sweep asks again.`);
    }
  };
  (deps.schedule ?? defaultSchedule)(run, deps.waitMs ?? IN_FLIGHT_MS);
}

const defaultSchedule = (job: () => Promise<void>, ms: number): void => {
  setTimeout(() => void job(), ms).unref();
};

/** How far back the hourly sweep looks for accounts turned off: a restart up to this long loses nothing. */
export const SWEEP_HOURS = 3;

/**
 * Asks PostHog again to delete what it holds for every account still turned off between `IN_FLIGHT_MS` and
 * `SWEEP_HOURS` ago (each is asked about 3 times; asking twice does no harm). Answers how many were asked and
 * deleted. Never throws.
 */
export async function sweepTurnedOff(db: Database, deps: SwitchDeps): Promise<{ asked: number; deleted: number }> {
  const { deleter } = deps;
  if (deleter.kind !== 'on') return { asked: 0, deleted: 0 };
  const log = deps.log ?? ((line: string) => console.warn(line));
  try {
    const waitMs = deps.waitMs ?? IN_FLIGHT_MS;
    const rows = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          isNotNull(accounts.analyticsOffAt),
          sql`${accounts.analyticsOffAt} > now() - make_interval(hours => ${SWEEP_HOURS})`,
          sql`${accounts.analyticsOffAt} <= clock_timestamp() - make_interval(secs => ${waitMs / 1000})`,
        ),
      );
    let deleted = 0;
    for (let at = 0; at < rows.length; at += DELETE_BATCH) {
      const batch = rows.slice(at, at + DELETE_BATCH).map((row) => row.id);
      const result = await deleter.deleter.deletePersons(batch);
      if (result.deleted) deleted += batch.length;
      else log(`[analytics] sweep of accounts turned off: PostHog did not delete ${batch.length}: ${result.kind}.`);
    }
    return { asked: rows.length, deleted };
  } catch (error) {
    log(`[analytics] sweep of accounts turned off failed: ${error instanceof Error ? error.name : 'unknown'}.`);
    return { asked: 0, deleted: 0 };
  }
}
