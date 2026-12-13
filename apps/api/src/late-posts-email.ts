import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import type { LateTold } from './publisher.js';
import type { Email, Mailer } from './sign-in/mailer.js';

const posts = (count: number) => (count === 1 ? '1 post' : `${count} posts`);

/**
 * The email an account's owner gets when the sweeper stopped posts that were more than 24 hours late (Register 13 Dec
 * 2026, 18), failed posts Builtiz kept trying and could not post for 24 hours, or handed the person posts it could
 * not read on their network for 24 hours (Register 13 Dec 2026, 28). One email for a sweep's posts, never
 * one a post. The app says the same on each post; this is for the person who is not looking at it. Words follow
 * docs/ui-copy.md: the fact, that nothing was posted, and what to do. No network is named: the posts may be on
 * several, and a try can fail for more reasons than a network that is down.
 *
 * `appUrl` is the web app's address with no path. The link opens the list that holds the posts: Scheduled, whose
 * notice gives posts that missed their time new times, or Failed when every post failed.
 */
export function latePostsEmail(input: { to: string; tooLate: number; unreachable: number; unclear?: number; appUrl: string }): Email {
  const unclear = input.unclear ?? 0;
  const settled = input.tooLate + input.unreachable;
  const total = settled + unclear;
  const facts = [
    input.tooLate > 0 ? `Builtiz was more than 24 hours late with ${posts(input.tooLate)}, so it did not post ${input.tooLate === 1 ? 'it' : 'them'}.` : null,
    input.unreachable > 0 ? `${input.unreachable === 1 ? '1 post' : `${input.unreachable} posts`} failed, because Builtiz could not post ${input.unreachable === 1 ? 'it' : 'them'} for 24 hours.` : null,
    // A post Builtiz could not read on its network for 24 hours (Register 13 Dec 2026, 28): it may be there, so this
    // email never says nothing was posted.
    unclear > 0 ? `Builtiz could not find out for 24 hours whether ${posts(unclear)} ${unclear === 1 ? 'was' : 'were'} posted. We don't know if ${unclear === 1 ? 'it was' : 'they were'} posted.` : null,
  ].filter((fact) => fact !== null);
  const one = settled === 1;
  const next =
    settled === 0
      ? `Open Scheduled, look at your social account, then say whether the ${unclear === 1 ? 'post is' : 'posts are'} there:\n\n${input.appUrl}/?view=scheduled`
      : input.tooLate === 0
        ? `Open Failed to schedule ${one ? 'it' : 'them'} again, or move ${one ? 'it' : 'them'} to drafts:\n\n${input.appUrl}/?view=failed`
        : `Open Scheduled to give ${one ? 'it a new time' : 'them new times'}, or move ${one ? 'it' : 'them'} to drafts${input.unreachable > 0 ? '. The failed ones are under Failed' : ''}:\n\n${input.appUrl}/?view=scheduled`;
  const alsoCheck = settled > 0 && unclear > 0 ? `\n\nFor the ${unclear === 1 ? 'post' : 'posts'} Builtiz could not check, look at your social account, then say under Scheduled whether ${unclear === 1 ? 'it is' : 'they are'} there.` : '';
  return {
    to: input.to,
    subject: unclear === 0 ? (total === 1 ? '1 post was not posted' : `${total} posts were not posted`) : settled === 0 ? `${unclear === 1 ? '1 post needs' : `${unclear} posts need`} you to check` : `${total} posts need you`,
    text: `${facts.join(' ')}${unclear === 0 ? ' Nothing was posted.' : ''}\n\n${next}${alsoCheck}`,
  };
}

/** Sends that email to every owner of the account. A failure is logged and never thrown: the posts are settled either way. */
export async function emailLatePosts(db: Database, mailer: Mailer, appUrl: string, late: LateTold): Promise<number> {
  try {
    const owners = await db
      .select({ email: authUsers.email })
      .from(memberships)
      .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
      .where(and(eq(memberships.accountId, late.accountId), eq(memberships.role, 'owner')));
    for (const owner of owners) await mailer.send(latePostsEmail({ to: owner.email, tooLate: late.tooLate, unreachable: late.unreachable, unclear: late.unclear, appUrl }));
    return owners.length;
  } catch (error) {
    console.error(`[late-posts] the email about posts that were not posted was not sent: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
    return 0;
  }
}
