import { RULES } from '@builtiz/connectors/rules';
import type { PostNetwork } from '@builtiz/contracts';
import { posts, type Database } from '@builtiz/db';
import { and, eq, isNotNull } from 'drizzle-orm';
import { FakeNetwork } from './fake-network.js';
import { networkRouter } from './networks/network-router.js';
import type { Refusal } from './networks/schedule-checks.js';
import type { Networks } from './networks/social-accounts.js';
import { checkPost } from './publisher.js';

/** How long the read may take before the press is answered "couldn't check": the person is waiting on a button. */
export const READ_FIRST_MS = 20_000;

/**
 * Before a post that failed as "not found" is replaced by Schedule again or moved to drafts (Register 13 Dec 2026, 27
 * and 42): the network is read once more, on a network whose rules ask for it (`readAgainBeforeNewPost`, Mastodon: a
 * server can store a post after the first read said it was not there, and a new post would carry a new key).
 * - Found: the old post is Posted, and the press then answers it as it is, with nothing new.
 * - Clearly not there: the press goes ahead. `posts.ts` sets such a post aside only for a caller that says it read.
 * - The read fails, or takes too long: the post is handed to the person, as any post Builtiz cannot settle
 *   (`unconfirmed` with `unclear`: the screen asks whether it is there), and the press is refused. "It's there" marks
 *   it Posted; "It's not there" fails it as `not_on_network`, which no read guards, so both presses then go ahead.
 * Run before the press's transaction: a network is never called under the draft's lock, and each write is conditional.
 */
export type ReadFirst = (db: Database, accountId: string, which: { draftId: string; socialAccountIds?: string[] | null | undefined } | { postId: string }) => Promise<Refusal | undefined>;

export function readBeforeNewPost(networks: Networks, timeoutMs = READ_FIRST_MS): ReadFirst {
  return async (db, accountId, which) => {
    const failed = await db
      .select({ id: posts.id, network: posts.network, socialAccountId: posts.socialAccountId })
      .from(posts)
      .where(and(eq(posts.accountId, accountId), 'postId' in which ? eq(posts.id, which.postId) : eq(posts.draftId, which.draftId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check'), isNotNull(posts.socialAccountId)));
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
        result = await Promise.race([read, new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), timeoutMs)))]);
      } catch (error) {
        console.error(`[schedule] the read before a new post failed: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
        result = 'threw';
      } finally {
        clearTimeout(timer);
      }
      if (result === 'posted' || result === 'absent') continue;
      // Only a post still failed as not found: one the read (or anyone) settled meanwhile stays as it is.
      await db
        .update(posts)
        .set({ status: 'unconfirmed', problem: 'unclear', lastError: 'The read before a new post could not be made.' })
        .where(and(eq(posts.id, post.id), eq(posts.accountId, accountId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check')));
      return { reason: `Builtiz couldn't check ${rules.name} for the post that failed.`, more: `Look at your posts on ${rules.name}, then say whether it is there.` };
    }
    return undefined;
  };
}

/** A check reads and writes the post; it queues nothing. */
const NO_QUEUE = new Proxy({}, { get: () => () => Promise.reject(new Error('the read before a new post queues nothing')) }) as never;
