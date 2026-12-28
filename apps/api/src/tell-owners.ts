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
/** How many accounts in a row are refused, with no email taken in between, before it is the service and not them. */
const REFUSED_IN_A_ROW = 3;
/** The accounts refused since an email was last taken, in this process. An account counts once. */
const refusedSince = new WeakMap<CallLimits, Set<string>>();

/**
 * One email from the worker to each owner of an account, about something the database holds: posts that failed, a
 * plan. Answers how many went out, and `stop` when the caller must leave the other accounts for a later sweep.
 *
 * `claim` marks the thing as told by a conditional update, so two sweeps never both write, and answers nothing when
 * there is nothing left to tell. `giveBack` takes the mark away whenever nobody was told, so it is tried again. Every
 * try spends the day's emails, taken or not (`cappedMailer`), so an account is tried once an hour for each `kind`, and:
 * - the mail service failed (no answer, a sign-in refused): these emails rest for an hour, all of them;
 * - it refused the email to this address (`addressRefused`: a full mailbox, no such address): this account waits a
 *   day, and the others go on. The third account in a row is taken for the service refusing everyone: a rest. Any
 *   email taken in between starts that count again, so addresses that take no mail do not hold up everyone else's;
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
  const inARow = refusedSince.get(limits) ?? new Set<string>();
  refusedSince.set(limits, inARow);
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
      for (const owner of owners) {
        const email = step.email(owner.email, claimed);
        try {
          await mailer.send(email);
          told += 1;
          inARow.clear();
        } catch (error) {
          console.error(mailFailureLine(kind));
          if (error instanceof EmailCapReached) stop = true;
          else if (!addressRefused(error)) {
            limits.remember(REST, HOUR_SECONDS);
            stop = true;
          } else {
            limits.remember(refusedToday, DAY_SECONDS);
            inARow.add(accountId);
            if (inARow.size >= REFUSED_IN_A_ROW) {
              limits.remember(REST, HOUR_SECONDS);
              stop = true;
            }
          }
          if (stop) break;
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
