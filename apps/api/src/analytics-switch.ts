import { analyticsOn, IN_FLIGHT_MS, sendEvent, setPerson, SIGN_IN_METHODS, type DeleterSetup, type SignInMethod } from '@builtiz/analytics';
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
 *   logged by its kind. `delete-account --analytics` asks PostHog again for every account turned off this week.
 *   Turned on again before then, nothing is deleted.
 */

export interface SwitchDeps {
  /** How this process deletes at PostHog (`deleterFromEnv`). */
  deleter: DeleterSetup;
  /** How long to wait before deleting; `IN_FLIGHT_MS` by default. Tests set it short. */
  waitMs?: number;
  /** Where a failed deletion is reported, by its kind only. Default: `console.warn`. */
  log?: (line: string) => void;
}

export async function readSharing(db: Database, accountId: string): Promise<AnalyticsSharing> {
  const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId));
  return { on: row ? row.offAt === null : false, available: analyticsOn() };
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
  return readSharing(db, accountId);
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
      .orderBy(asc(authSignInMethods.createdAt))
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
  if (deleter.kind !== 'on') {
    // `missing`: POSTHOG_KEY without the deleting key; `delete-account --analytics` refuses the same way, loudly.
    if (deleter.kind === 'missing') (deps.log ?? console.warn)(`[analytics] sharing turned off, PostHog not asked: ${deleter.names.join(' and ')} not set.`);
    return;
  }
  const log = deps.log ?? ((line: string) => console.warn(line));
  const run = async () => {
    try {
      const [row] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, accountId));
      // Gone (deletion asks PostHog itself), turned on again, or off again later: not this switch's to delete.
      if (!row || row.offAt === null || row.offAt.getTime() !== offAt.getTime()) return;
      const result = await deleter.deleter.deletePersons([accountId]);
      if (!result.deleted) log(`[analytics] sharing turned off, PostHog did not delete: ${result.kind}. delete-account --analytics asks again.`);
    } catch (error) {
      log(`[analytics] sharing turned off, PostHog not asked: ${error instanceof Error ? error.name : 'unknown'}. delete-account --analytics asks again.`);
    }
  };
  setTimeout(() => void run(), deps.waitMs ?? IN_FLIGHT_MS).unref();
}
