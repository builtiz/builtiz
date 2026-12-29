import { RULES, type PostNetwork } from '@builtiz/connectors';
import { authUsers, memberships, type Database } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { button, link, say, writeEmail } from './email-template.js';
import type { LateTold } from './publisher.js';
import { privateMailResult, type Email, type Mailer } from './sign-in/mailer.js';

const posts = (count: number) => (count === 1 ? '1 post' : `${count} posts`);
/**
 * The fact for posts a network was still asking Builtiz to wait with. Each is a whole sentence with at most the
 * network's name put in (docs/ui-copy.md rule 15): one network is named, several are not listed.
 */
function waited(count: number, networks: string[]): string {
  const [only] = networks;
  if (networks.length === 1 && only && only in RULES) return `Builtiz could not post ${posts(count)} for 24 hours, because ${RULES[only as PostNetwork].name} was still asking it to wait.`;
  return count === 1
    ? 'Builtiz could not post 1 post for 24 hours, because its network was still asking it to wait.'
    : `Builtiz could not post ${count} posts for 24 hours, because their networks were still asking it to wait.`;
}

/**
 * The email an account's owner gets when the sweeper stopped posts that were more than 24 hours late (Register 13 Dec
 * 2026, 18), failed posts Builtiz kept trying and could not post for 24 hours, or handed the person posts it could
 * not read on their network for 24 hours (Register 13 Dec 2026, 28). One email for a sweep's posts, never
 * one a post. The app says the same on each post; this is for the person who is not looking at it. Words follow
 * docs/ui-copy.md: the fact, that nothing was posted, and what to do. A network is named only for posts it kept
 * asking Builtiz to wait with; for the rest none is, since a try can fail for more reasons than a network that is down.
 *
 * `appUrl` is the web app's address with no path. The link opens the list that holds the posts: Scheduled, whose
 * notice gives posts that missed their time new times, or Failed when every post failed.
 */
export function latePostsEmail(input: { to: string; tooLate: number; unreachable: number; limitedOn?: Record<string, number>; unclear?: number; appUrl: string }): Email {
  const limitedOn = Object.entries(input.limitedOn ?? {}).filter(([, count]) => count > 0);
  const limited = limitedOn.reduce((sum, [, count]) => sum + count, 0);
  const unclear = input.unclear ?? 0;
  const settled = input.tooLate + input.unreachable + limited;
  const total = settled + unclear;
  const facts = [
    // The network would not take the post at the last try, so it is named and Builtiz is not called late. Only the
    // last try is known (sweeper.ts), so the words do not say the network asked all day.
    limited > 0 ? waited(limited, limitedOn.map(([network]) => network)) : null,
    input.tooLate > 0 ? `Builtiz was more than 24 hours late with ${posts(input.tooLate)}, so it did not post ${input.tooLate === 1 ? 'it' : 'them'}.` : null,
    input.unreachable > 0 ? `${input.unreachable === 1 ? '1 post' : `${input.unreachable} posts`} failed, because Builtiz could not post ${input.unreachable === 1 ? 'it' : 'them'} for 24 hours.` : null,
    // Beside posts it could not read, "Nothing was posted." would deny that those may be there: the posts it settled are named.
    settled > 0 && unclear > 0 ? (settled === 1 ? 'That post was not posted.' : 'Those posts were not posted.') : null,
    // A post Builtiz could not read on its network for 24 hours (Register 13 Dec 2026, 28): it may be there, so this
    // email never says nothing was posted.
    unclear > 0 ? `Builtiz tried for 24 hours and could not see whether ${posts(unclear)} ${unclear === 1 ? 'was' : 'were'} posted.` : null,
  ].filter((fact) => fact !== null);
  const one = settled === 1;
  const next =
    settled === 0
      ? `Open Scheduled, look at your social account, then say whether the ${unclear === 1 ? 'post is' : 'posts are'} there:`
      : input.tooLate + limited === 0
        ? `Open Failed to schedule ${one ? 'it' : 'them'} again, or move ${one ? 'it' : 'them'} to drafts:`
        : `Open Scheduled to give ${one ? 'it a new time' : 'them new times'}, or move ${one ? 'it' : 'them'} to drafts:`;
  const scheduled = `${input.appUrl}/?view=scheduled`;
  const failed = `${input.appUrl}/?view=failed`;
  const onlyFailed = settled > 0 && input.tooLate + limited === 0;
  const place = onlyFailed ? button('Open Failed', failed) : button('Open Scheduled', scheduled);
  // Posts in the other list have their own link: the button opens only one.
  const alsoFailed = input.unreachable > 0 && !onlyFailed ? [say(input.unreachable === 1 ? 'The failed one is under Failed:' : 'The failed ones are under Failed:'), link('Open Failed', failed)] : [];
  const alsoCheck = settled > 0 && unclear > 0 ? [say(`For the ${unclear === 1 ? 'post' : 'posts'} Builtiz could not check, look at your social account, then say under Scheduled whether ${unclear === 1 ? 'it is' : 'they are'} there${onlyFailed ? ':' : '.'}`), ...(onlyFailed ? [link('Open Scheduled', scheduled)] : [])] : [];
  return writeEmail({
    to: input.to,
    subject: unclear === 0 ? (total === 1 ? '1 post was not posted' : `${total} posts were not posted`) : settled === 0 ? `${unclear === 1 ? '1 post needs' : `${unclear} posts need`} you to check` : `${total} posts need a check or a new time`,
    preview: unclear === 0 ? 'Nothing was posted. Open Builtiz to choose what happens next.' : 'Look at your social account, then tell Builtiz what you see.',
    blocks: [say(`${facts.join(' ')}${unclear === 0 ? ' Nothing was posted.' : ''}`), say(next), place, ...alsoFailed, ...alsoCheck],
  });
}

/** Sends that email to every owner of the account. A failure is logged and never thrown: the posts are settled either way. */
export async function emailLatePosts(db: Database, mailer: Mailer, appUrl: string, late: LateTold): Promise<number> {
  return privateMailResult('latePosts', () => 0, async () => {
    const owners = await db
      .select({ email: authUsers.email })
      .from(memberships)
      .innerJoin(authUsers, eq(authUsers.id, memberships.userId))
      .where(and(eq(memberships.accountId, late.accountId), eq(memberships.role, 'owner')));
    for (const owner of owners) await mailer.send(latePostsEmail({ to: owner.email, tooLate: late.tooLate, unreachable: late.unreachable, ...(late.limitedOn ? { limitedOn: late.limitedOn } : {}), unclear: late.unclear, appUrl }));
    return owners.length;
  });
}
