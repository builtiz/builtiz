import { RULES, type PostNetwork } from '@builtiz/connectors';
import { accounts, inTransaction, posts, socialAccounts, type SocialNetwork } from '@builtiz/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { cityName, dayTime } from './city-time.js';
import { box, button, say, writeEmail } from './email-template.js';
import { nothingCanStillPost } from './late-success.js';
import { accountForEmail, privateMailResult, type Email } from './sign-in/mailer.js';
import { tellOwners, type TellDeps } from './tell-owners.js';

/** One post that failed on one social account. */
export interface FailedPost {
  /** One draft that failed on two accounts is one post to the person. */
  draftId: string;
  network: string;
  handle: string;
  name: string;
  publishAt: Date;
  /** Builtiz looked for it and did not find it (`not_found_after_check`): it may still appear, so nothing says it was not posted. */
  notFound?: boolean;
}

const SHOWN = 5;

/**
 * The email an account's owners get when posts failed: a network refused them, or Builtiz could not find them there.
 * One email for all of them, never one a post. Why each failed is in the app, which has the words for every reason and
 * the way to fix it. Posts more than 24 hours late have an email of their own (late-posts-email.ts).
 */
export function failedPostsEmail(input: { to: string; posts: FailedPost[]; timeZone: string | null; appUrl: string; now?: Date }): Email {
  const count = new Set(input.posts.map((post) => post.draftId)).size;
  const one = count === 1;
  const of = `${count} of your posts`;
  const networks = new Set(input.posts.map((post) => post.network));
  const [only] = networks;
  const where = networks.size === 1 && only && only in RULES ? `on ${RULES[only as PostNetwork].name}` : 'on the accounts listed below';
  const notFound = input.posts.filter((post) => post.notFound).length;
  const noneRefused = notFound === input.posts.length;
  const lines = input.posts
    .slice(0, SHOWN)
    .map((post) => `${accountForEmail({ network: post.network as SocialNetwork, handle: post.handle, name: post.name })}, ${dayTime(post.publishAt, input.timeZone, input.now)}${post.notFound && !noneRefused ? ' (not found there)' : ''}`);
  const more = input.posts.length - lines.length;
  return writeEmail({
    to: input.to,
    subject: noneRefused ? `Check ${of}` : `${of} failed`,
    preview: noneRefused ? `Builtiz could not find ${one ? 'it' : 'them'} where ${one ? 'it' : 'they'} should be.` : `Open Builtiz to see why, and to schedule ${one ? 'it' : 'them'} again.`,
    blocks: [
      say(
        noneRefused
          ? `Builtiz could not find ${of} ${where}. ${one ? 'It' : 'They'} may still appear.`
          : `${of} failed ${where}.${notFound === 0 ? ' Nothing was posted there.' : ''}`,
      ),
      // Before the way to schedule again: pressing it for a post that then appears would post it twice.
      ...(notFound > 0 ? [say(noneRefused ? `Look at your social account before you schedule ${one ? 'it' : 'them'} again.` : 'A post Builtiz could not find may still appear. Look at your social account before you schedule it again.')] : []),
      say(`Open Failed to see why, and what to do next:`),
      button('Open Failed', `${input.appUrl}/?view=failed`),
      say(`${input.posts.length === 1 ? 'Which one' : 'Which ones'}, in ${cityName(input.timeZone)}:`),
      box(`${lines.join('\n')}${more > 0 ? `\nand ${more} more` : ''}`),
    ],
  });
}

/** How long after its time a failed post is still news. A copy that turns email on does not write about old ones. */
const NEWS_DAYS = 3;

/**
 * Emails the owners of each account whose posts failed since the last sweep. Answers how many emails went out. A
 * failure is logged and never thrown.
 *
 * An account hears at most once an hour (`tellOwners`), and not while one of its posts is being sent: one draft refused
 * by three networks is one email. Left out: a post whose late "posted" may still arrive (`nothingCanStillPost`), until
 * it no longer can; Builtiz's test network; and a post the person themselves said is not there. The accounts are taken
 * in no order, so none is always first when a sweep stops early.
 */
export async function emailFailedPosts(deps: TellDeps, appUrl: string): Promise<number> {
  const { db } = deps;
  let sent = 0;
  await privateMailResult('failedPosts', () => undefined, async () => {
    const untold = sql`posts.status = 'failed' and posts.failure_told_at is null and posts.social_account_id is not null
      and posts.problem is distinct from 'not_on_network' and posts.publish_at > now() - make_interval(days => ${NEWS_DAYS})
      and ${nothingCanStillPost}`;
    const due = await db.execute<{ account_id: string }>(sql`
      select posts.account_id from posts
      where ${untold} and not exists (select 1 from posts q where q.account_id = posts.account_id and q.status = 'publishing')
      group by posts.account_id order by random() limit 200`);
    for (const { account_id: accountId } of due.rows) {
      const { told, stop } = await tellOwners(deps, 'failedPosts', accountId, {
        // In one transaction: a read that fails takes the mark back with it.
        claim: () => inTransaction(db, async ({ db: tx }) => {
          const claimed = await tx.execute<{ id: string }>(sql`update posts set failure_told_at = now() where posts.account_id = ${accountId} and ${untold} returning posts.id`);
          if (claimed.rows.length === 0) return undefined;
          const ids = claimed.rows.map((row) => row.id);
          const failed = await tx
            .select({ draftId: posts.draftId, network: posts.network, handle: socialAccounts.handle, name: socialAccounts.name, publishAt: posts.publishAt, problem: posts.problem, timeZone: accounts.timeZone })
            .from(posts)
            .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
            .innerJoin(accounts, eq(accounts.id, posts.accountId))
            .where(and(eq(posts.accountId, accountId), inArray(posts.id, ids)))
            .orderBy(posts.publishAt, posts.network, posts.id);
          return { ids, failed };
        }),
        giveBack: ({ ids }) => db.update(posts).set({ failureToldAt: null }).where(and(eq(posts.accountId, accountId), inArray(posts.id, ids))),
        email: (to, { failed }) => failedPostsEmail({ to, posts: failed.map((post) => ({ ...post, notFound: post.problem === 'not_found_after_check' })), timeZone: failed[0]?.timeZone ?? null, appUrl }),
      });
      sent += told;
      if (stop) break;
    }
  });
  return sent;
}
