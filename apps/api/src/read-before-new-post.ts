import { RULES } from '@builtiz/connectors/rules';
import type { PostNetwork } from '@builtiz/contracts';
import { posts, type Database } from '@builtiz/db';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { FakeNetwork } from './fake-network.js';
import { networkRouter } from './networks/network-router.js';
import type { Refusal } from './networks/schedule-checks.js';
import type { Networks } from './networks/social-accounts.js';
import { cancel } from './posts.js';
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
 *   refused and writes nothing, and a post the other press scheduled in its place is set aside while it still waits.
 *   The old post's row stays as the other press left it (canceled), though the post is on the network.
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
      .select({ id: posts.id, network: posts.network, socialAccountId: posts.socialAccountId, draftId: posts.draftId })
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
      // The network has the post, and another press changed its row while it was read (two presses at once). This
      // press writes nothing. And when the other press read "not there" a moment earlier and scheduled the post
      // again, its new post is set aside while it still waits (Move to drafts' own conditional change, `cancel`), so
      // nothing is left to post a second time (decided 13 Dec). One that is already being sent cannot be stopped.
      if (result === 'found_after_change') {
        const again = await db
          .select({ id: posts.id })
          .from(posts)
          .where(and(eq(posts.accountId, accountId), eq(posts.draftId, post.draftId), eq(posts.socialAccountId, post.socialAccountId!), ne(posts.id, post.id), inArray(posts.status, ['scheduled', 'on_hold', 'publishing', 'unconfirmed'])));
        let stopped = true;
        for (const one of again) stopped = (await cancel(db, accountId, one.id)).kind === 'done' && stopped;
        const forAssistant = reader === 'assistant';
        const more =
          again.length === 0
            ? forAssistant
              ? `It is on ${rules.name} already: tell the person, and do not schedule this draft there again.`
              : `It is on ${rules.name} already: do not schedule this draft there again.`
            : stopped
              ? forAssistant
                ? `The new post will not go out, so nothing is posted twice. Tell the person the post is on ${rules.name} already.`
                : 'The new post will not go out, so nothing is posted twice.'
              : forAssistant
                ? `Builtiz had already started posting the new one and could not stop it. Ask the person to look on ${rules.name}: if the post is there twice, they delete one.`
                : `Builtiz had already started posting the new one and could not stop it. Look on ${rules.name}: if the post is there twice, delete one.`;
        return { refusal: { reason: `Builtiz found the post that failed on ${rules.name}, after ${again.length === 0 ? 'another press had changed it' : 'it had been scheduled again'}.`, more } };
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
