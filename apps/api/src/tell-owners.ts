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
/** Remembered by this process for an hour after the mail service did not take an email. */
const REST = 'tell-owners-rest';

/**
 * One email from the worker to each owner of an account, about something the database holds: posts that failed, a
 * plan. Answers how many went out, and `stop` when the caller must leave the other accounts for a later sweep.
 *
 * Every try spends the day's emails, taken or not (`cappedMailer`), so an account is tried once an hour for each
 * `kind`, and:
 * - the mail service is down (no answer, a sign-in refused): these emails rest for an hour, then go on. A day of that
 *   costs 24 emails at most, and each wait for a service that hangs holds one sweep, not every one;
 * - the service says this address takes no mail: that email ends there. The others go on, so one dead address never
 *   holds anyone else's;
 * - a cap was reached: nothing was sent, and it is tried again.
 *
 * `claim` marks the thing as told by a conditional update, so two sweeps never both write, and answers nothing when
 * there is nothing left to tell. `giveBack` takes the mark away when the email reached nobody and is tried again.
 */
export async function tellOwners<T>(
  { db, limits, mailer }: TellDeps,
  kind: MailFailure,
  accountId: string,
  step: { claim: () => Promise<T | undefined>; giveBack: (claimed: T) => Promise<unknown>; email: (to: string, claimed: T) => Email },
): Promise<{ told: number; stop: boolean }> {
  let told = 0;
  let stop = false;
  try {
    if (limits.refused(REST)) return { told, stop: true };
    if (!(await limits.take(`tell-owners:${kind}:${accountId}`, 1, HOUR_SECONDS)).allowed) return { told, stop };
    const claimed = await step.claim();
    if (claimed === undefined) return { told, stop };
    let refused = 0;
    try {
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      for (const owner of owners) {
        const email = step.email(owner.email, claimed);
        try {
          await mailer.send(email);
          told += 1;
        } catch (error) {
          console.error(mailFailureLine(kind));
          if (addressRefused(error)) {
            refused += 1;
            continue;
          }
          stop = true;
          if (!(error instanceof EmailCapReached)) limits.remember(REST, HOUR_SECONDS);
          break;
        }
      }
    } finally {
      // Kept when every owner's address takes no mail: trying it each hour would spend the day's emails on nobody.
      if (told === 0 && (stop || refused === 0)) await step.giveBack(claimed);
    }
  } catch {
    // Never the error itself: a mail or a database failure can carry an address.
    console.error(mailFailureLine(kind));
  }
  return { told, stop };
}
