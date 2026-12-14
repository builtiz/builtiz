import { RULES } from '@builtiz/connectors/rules';
import type { PostNetwork } from '@builtiz/contracts';
import { posts, type Database } from '@builtiz/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import { FakeNetwork } from './fake-network.js';
import { networkRouter } from './networks/network-router.js';
import type { Refusal } from './networks/schedule-checks.js';
import type { Networks } from './networks/social-accounts.js';
import { checkPost } from './publisher.js';

/**
 * How long the reads of one press may take, all together, before the person is asked instead: they are waiting on a button, and the web app stops
 * waiting for the API after 15 seconds (`TIMEOUT_MS` in its proxy route, `CALL_WAIT_MS` for an assistant's call).
 */
export const READ_FIRST_MS = 10_000;

/**
 * Before a post that failed as "not found" is replaced by Schedule again or moved to drafts (Register 13 Dec 2026, 27
 * and 42): the network is read once more, on a network whose rules ask for it (`readAgainBeforeNewPost`, Mastodon: a
 * server can store a post after the first read said it was not there, and a new post would carry a new key).
 * - Found: the old post is Posted, and the press then answers it as it is, with nothing new.
 * - Clearly not there: the press goes ahead. The answer names the posts read as not there (`absent`), and `posts.ts`
 *   sets aside only those: a post that failed as not found after this read began was not read, and stays ("not yet").
 * - Found, but another press changed the post's row while Mastodon was read (two presses at once): the press is
 *   refused and writes nothing; the sentence sends the person to the draft's posts.
 * - The read fails, or takes too long: the post is handed to the person, as any post Builtiz cannot settle
 *   (`unconfirmed` with `unclear`: the screen asks whether it is there), and the press is refused. "It's there" marks
 *   it Posted; "It's not there" fails it as `not_on_network`, which no read guards, so both presses then go ahead.
 * Run before the press's transaction: a network is never called under the draft's lock, and each write is conditional.
 */
export type ReadFirst = (db: Database, accountId: string, which: { draftId: string; socialAccountIds?: string[] | null | undefined } | { postId: string }) => Promise<{ refusal: Refusal } | { absent: string[] }>;

/**
 * `reader` is who reads the refusal: a person gets the buttons' names, an AI assistant is told what to ask the person
 * (it has no such button).
 */
export function readBeforeNewPost(networks: Networks, timeoutMs = READ_FIRST_MS, reader: 'person' | 'assistant' = 'person'): ReadFirst {
  return async (db, accountId, which) => {
    const failed = await db
      .select({ id: posts.id, network: posts.network, socialAccountId: posts.socialAccountId })
      .from(posts)
      .where(and(eq(posts.accountId, accountId), 'postId' in which ? eq(posts.id, which.postId) : eq(posts.draftId, which.draftId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check'), isNotNull(posts.socialAccountId)));
    const absent: string[] = [];
    // One limit for the whole press: several failed posts are read one after another, and the waits add up.
    const until = Date.now() + timeoutMs;
    for (const post of failed) {
      const rules = post.network ? RULES[post.network as PostNetwork] : undefined;
      if (!rules?.readAgainBeforeNewPost) continue;
      // Only a place this press names: another account's failed post is not replaced by it.
      if ('draftId' in which && Array.isArray(which.socialAccountIds) && !which.socialAccountIds.includes(post.socialAccountId!)) continue;
      let timer: NodeJS.Timeout | undefined;
      let result: Awaited<ReturnType<typeof checkPost>> | 'timeout' | 'threw';
      try {
        const network = networkRouter(db, networks, new FakeNetwork());
        const read = checkPost({ db, network, queue: NO_QUEUE }, post.id, { includeFailed: true });
        // A read still running after the limit is left to finish: found, it marks the post Posted all the same.
        read.catch(() => undefined);
        result = await Promise.race([read, new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), Math.max(0, until - Date.now()))))]);
      } catch (error) {
        console.error(`[schedule] the read before a new post failed: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
        result = 'threw';
      } finally {
        clearTimeout(timer);
      }
      if (result === 'absent') absent.push(post.id);
      if (result === 'posted' || result === 'absent') continue;
      // The network has the post, and another press changed its row while it was read (set aside by Schedule again,
      // or moved to drafts): this press writes nothing, so it never adds a post to one that is already there.
      if (result === 'found_after_change') {
        return {
          refusal: {
            reason: `Builtiz found the post that failed on ${rules.name}, after another press had changed it.`,
            more:
              reader === 'assistant'
                ? `Ask the person to open this draft in Builtiz and look at its posts: if one is scheduled on ${rules.name}, they move it to drafts, so it is not posted twice.`
                : `Open this draft and look at its posts: if one is scheduled on ${rules.name}, move it to drafts, so it is not posted twice.`,
          },
        };
      }
      // Only a post still failed as not found: one another press settled meanwhile stays as it is, and this press
      // goes on to its own transaction, which answers what is there now.
      const asked = await db
        .update(posts)
        .set({ status: 'unconfirmed', problem: 'unclear', lastError: 'The read before a new post could not be made.' })
        .where(and(eq(posts.id, post.id), eq(posts.accountId, accountId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check')))
        .returning({ id: posts.id });
      if (asked.length === 0) continue;
      return {
        refusal: {
          reason: `Builtiz couldn't check whether the post that failed is on ${rules.name}.`,
          more:
            reader === 'assistant'
              ? `That post now waits for the person under Scheduled in Builtiz. Ask them to look for it on ${rules.name}, then to say in Builtiz whether it is there.`
              : `That post now waits for you under Scheduled. Look for it on ${rules.name}, then press "It's on ${rules.name}" or "It's not there".`,
        },
      };
    }
    return { absent };
  };
}

/** A check reads and writes the post; it queues nothing. */
const NO_QUEUE = new Proxy({}, { get: () => () => Promise.reject(new Error('the read before a new post queues nothing')) }) as never;
