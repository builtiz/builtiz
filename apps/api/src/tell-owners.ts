import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import type { CallLimits } from './call-limit.js';
import { EmailCapReached, mailFailureLine, type Email, type Mailer, type MailFailure } from './sign-in/mailer.js';

export interface TellDeps {
  db: Database;
  limits: CallLimits;
  mailer: Mailer;
}

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 86_400;
/** Emails the mail service did not take that are tried again in a day, all accounts together. Past it, the app alone says so. */
export const TRIED_AGAIN_PER_DAY = 10;

/**
 * One email from the worker to each owner of an account, about something the database holds: posts that failed, a
 * plan. Answers how many went out, and `stop` when one was not taken: the caller then leaves the other accounts for
 * the next sweep, since the mail service may be down and each wait holds the sweep.
 *
 * Every try spends the day's emails, taken or not (`cappedMailer`), so tries are few: one an hour for each account and
 * `kind`, and `TRIED_AGAIN_PER_DAY` more in a day. `claim` marks the thing as told by a conditional update, so two
 * sweeps never both write, and answers nothing when there is nothing left to tell. `giveBack` takes the mark away when
 * the email reached nobody and may be tried again.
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
    if (!(await limits.take(`tell-owners:${kind}:${accountId}`, 1, HOUR_SECONDS)).allowed) return { told, stop };
    const claimed = await step.claim();
    if (claimed === undefined) return { told, stop };
    let again = true;
    try {
      const owners = await db
        .select({ email: authUsers.email })
        .from(memberships)
        .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
        .where(and(eq(memberships.accountId, accountId), eq(memberships.role, 'owner')));
      // Each owner on their own: one address that fails never stops the others.
      for (const owner of owners) {
        const email = step.email(owner.email, claimed);
        try {
          await mailer.send(email);
          told += 1;
        } catch (error) {
          stop = true;
          console.error(mailFailureLine(kind));
          // An email held by a cap never reached the mail service: it waits for the next hour, and is no wasted try.
          if (!(error instanceof EmailCapReached)) again = false;
        }
      }
    } finally {
      if (told === 0 && (again || (await limits.take('tell-owners-again', TRIED_AGAIN_PER_DAY, DAY_SECONDS)).allowed)) await step.giveBack(claimed);
    }
  } catch {
    // Never the error itself: a mail or a database failure can carry an address.
    console.error(mailFailureLine(kind));
  }
  return { told, stop };
}
