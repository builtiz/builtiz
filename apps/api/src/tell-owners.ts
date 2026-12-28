import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import type { CallLimits } from './call-limit.js';
import { addressRefused, EmailCapReached, mailFailureLine, type Email, type Mailer, type MailFailure } from './sign-in/mailer.js';

export interface TellDeps {
  db: Database;
  limits: CallLimits;
  mailer: Mailer;
}

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 86_400;
/** Remembered by this process for an hour after the mail service failed. */
const REST = 'tell-owners-rest';
/** How many accounts are refused in a row before it is the service and not them. */
const REFUSED_IN_A_ROW = 3;
/** The accounts refused in a row, in this process, and until when the next one still counts with them. */
const refusedInARow = new WeakMap<CallLimits, { accounts: Set<string>; until: number }>();

/**
 * One email from the worker to each owner of an account, about something the database holds: posts that failed, a
 * plan. Answers how many went out, and `stop` when the caller must leave the other accounts for a later sweep.
 *
 * `claim` marks the thing as told by a conditional update, so two sweeps never both write, and answers nothing when
 * there is nothing left to tell. `giveBack` takes the mark away whenever nobody was told, so it is tried again. Every
 * try spends the day's emails, taken or not (`cappedMailer`), so an account is tried once an hour for each `kind`, and:
 * - the mail service failed (no answer, a sign-in refused): these emails rest for an hour, all of them;
 * - it refused every address of the account (`addressRefused`: a full mailbox, no such address): this account waits a
 *   day, and the others go on. The third account in a row (`refusedAgain`) is taken for the service refusing everyone:
 *   a rest. The accounts it refused still wait their day, or a few dead addresses could call one rest after another;
 * - a cap was reached: nothing was sent, and the sweep stops.
 *
 * The rest, the day and the count are kept by this process: a restart forgets them, which costs a few more tries.
 *
 * At most once, on purpose. The mark stays, and nobody else is told, when the worker is killed or the database fails
 * between the claim and the send, and for a second owner whose email failed after the first one's was sent.
 */
export async function tellOwners<T>(
  { db, limits, mailer }: TellDeps,
  kind: MailFailure,
  accountId: string,
  step: { claim: () => Promise<T | undefined>; giveBack: (claimed: T) => Promise<unknown>; email: (to: string, claimed: T) => Email },
): Promise<{ told: number; stop: boolean }> {
  const refusedToday = `tell-owners-refused:${kind}:${accountId}`;
  let told = 0;
  let stop = false;
  try {
    if (limits.refused(REST)) return { told, stop: true };
    if (limits.refused(refusedToday)) return { told, stop };
    if (!(await limits.take(`tell-owners:${kind}:${accountId}`, 1, HOUR_SECONDS)).allowed) return { told, stop };
    const claimed = await step.claim();
    if (claimed === undefined) return { told, stop };
    try {
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      let refused = false;
      for (const owner of owners) {
        const email = step.email(owner.email, claimed);
        try {
          await mailer.send(email);
          told += 1;
          refusedInARow.delete(limits);
        } catch (error) {
          console.error(mailFailureLine(kind));
          if (error instanceof EmailCapReached) stop = true;
          else if (!addressRefused(error)) {
            limits.remember(REST, HOUR_SECONDS);
            stop = true;
          } else refused = true;
          if (stop) break;
        }
      }
      if (refused && told === 0 && !stop) {
        limits.remember(refusedToday, DAY_SECONDS);
        if (refusedAgain(limits, accountId)) {
          limits.remember(REST, HOUR_SECONDS);
          stop = true;
        }
      }
    } finally {
      if (told === 0) await step.giveBack(claimed);
    }
  } catch {
    // Never the error itself: a mail or a database failure can carry an address.
    console.error(mailFailureLine(kind));
  }
  return { told, stop };
}

/**
 * Counts an account whose every address was refused, and answers whether that makes three in a row: each within an hour
 * of the one before, with no email taken in between. Once it does, the next one also counts for the hour after the
 * rest, so a service that goes on refusing gets one try an hour, not three.
 */
function refusedAgain(limits: CallLimits, accountId: string): boolean {
  const now = Date.now();
  const before = refusedInARow.get(limits);
  const accounts = before && now <= before.until ? before.accounts : new Set<string>();
  accounts.add(accountId);
  const everyone = accounts.size >= REFUSED_IN_A_ROW;
  refusedInARow.set(limits, { accounts, until: now + (everyone ? 2 : 1) * HOUR_SECONDS * 1000 });
  return everyone;
}
