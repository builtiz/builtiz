import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import type { LateTold } from './publisher.js';
import type { Email, Mailer } from './sign-in/mailer.js';

const posts = (count: number) => (count === 1 ? '1 post' : `${count} posts`);

/**
 * The email an account's owner gets when the sweeper stopped posts that were more than 24 hours late (Register 13 Dec
 * 2026, 18), or failed posts whose network could not be reached for 24 hours. One email for a sweep's posts, never one a
 * post. The app says the same on each post; this is for the person who is not looking at it. Words follow
 * docs/ui-copy.md: the fact, that nothing was posted, and what to do.
 */
export function latePostsEmail(input: { to: string; tooLate: number; unreachable: number; link: string }): Email {
  const total = input.tooLate + input.unreachable;
  const facts = [
    input.tooLate > 0 ? `Builtiz was more than 24 hours late with ${posts(input.tooLate)}, so it did not post ${input.tooLate === 1 ? 'it' : 'them'}.` : null,
    input.unreachable > 0 ? `Builtiz could not reach the network for 24 hours, so ${posts(input.unreachable)} failed.` : null,
  ].filter((fact) => fact !== null);
  return {
    to: input.to,
    subject: total === 1 ? '1 post was not posted' : `${total} posts were not posted`,
    text: `${facts.join(' ')} Nothing was posted.\n\nPick a new time for ${total === 1 ? 'it' : 'each'}, or move it to drafts:\n\n${input.link}`,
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
    for (const owner of owners) await mailer.send(latePostsEmail({ to: owner.email, tooLate: late.tooLate, unreachable: late.unreachable, link: `${appUrl}/scheduled` }));
    return owners.length;
  } catch (error) {
    console.error(`[late-posts] the email about posts that were not posted was not sent: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
    return 0;
  }
}
