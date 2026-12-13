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
 * Before Schedule again replaces a post that failed as "not found" (Register 13 Dec 2026, 27): the network is read
 * once more, on a network whose rules ask for it (`readAgainBeforeNewPost`, Mastodon: a server can store a post after
 * the first read said it was not there, and the new post would carry a new key). Found: the old post is Posted, and
 * Schedule then answers it as it is, with nothing new. A read that fails refuses the press. Only a clear "not there"
 * lets it go ahead. Run before Schedule's transaction: a network is never called under the draft's lock, and the
 * read's own write and Schedule's set-aside are each conditional.
 */
export type ReadFirst = (db: Database, accountId: string, draftId: string, socialAccountIds: string[] | null | undefined) => Promise<Refusal | undefined>;

export function readBeforeNewPost(networks: Networks, timeoutMs = READ_FIRST_MS): ReadFirst {
  return async (db, accountId, draftId, socialAccountIds) => {
    const failed = await db
      .select({ id: posts.id, network: posts.network, socialAccountId: posts.socialAccountId })
      .from(posts)
      .where(and(eq(posts.accountId, accountId), eq(posts.draftId, draftId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check'), isNotNull(posts.socialAccountId)));
    for (const post of failed) {
      const rules = post.network ? RULES[post.network as PostNetwork] : undefined;
      if (!rules?.readAgainBeforeNewPost) continue;
      // Only a place this press names: another account's failed post is not replaced by it.
      if (Array.isArray(socialAccountIds) && !socialAccountIds.includes(post.socialAccountId!)) continue;
      const refusal: Refusal = { reason: `Builtiz couldn't check ${rules.name} for the post that failed.`, more: 'Try again in a few minutes.' };
      let timer: NodeJS.Timeout | undefined;
      try {
        const network = networkRouter(db, networks, new FakeNetwork());
        const read = checkPost({ db, network, queue: NO_QUEUE }, post.id, { includeFailed: true });
        // A read still running after the limit is left to finish: found, it marks the post Posted all the same.
        read.catch(() => undefined);
        const result = await Promise.race([read, new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), timeoutMs)))]);
        if (result !== 'posted' && result !== 'absent') return refusal;
      } catch (error) {
        console.error(`[schedule] the read before a new post failed: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
        return refusal;
      } finally {
        clearTimeout(timer);
      }
    }
    return undefined;
  };
}

/** A check reads and writes the post; it queues nothing. */
const NO_QUEUE = new Proxy({}, { get: () => () => Promise.reject(new Error('the read before a new post queues nothing')) }) as never;
