import { RULES } from '@builtiz/connectors/rules';
import type { PostNetwork } from '@builtiz/contracts';
import { LIVE_POST_STATUSES, posts, publishAttempts, socialAccounts, type Database } from '@builtiz/db';
import { postImageCount } from './billing/plans.js';
import type { Queue } from '@builtiz/queue';
import { and, eq, gt, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import { settleAfterChange } from './billing/billing-job.js';
import { FakeNetwork } from './fake-network.js';
import { networkRouter } from './networks/network-router.js';
import type { RefusalWithOutcome } from './networks/schedule-checks.js';
import type { Networks } from './networks/social-accounts.js';
import { cancel, threadsKeptDestination, threadsProviderKey } from './posts.js';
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
export type ReadFirst = (db: Database, accountId: string, which: { draftId: string; socialAccountIds?: string[] | null | undefined } | { postId: string }) => Promise<{ refusal: RefusalWithOutcome } | { absent: string[] }>;

/**
 * `reader` is who reads the refusal: a person gets the buttons' names, an AI assistant is told what to ask the person
 * (it has no such button). `queue`, given by every press: a refusal that changed a post's place in the plan month (a
 * new post stopped frees one, a failed post handed to the person takes one) runs the plan's settle before it answers,
 * so a post held for the plan goes back to waiting, or the next one waits (`settleAfterChange`, review 13 Dec). A post
 * the read finds Posted needs none here: the press goes on, and its own change settles; the claim asks the plan too.
 */
export function readBeforeNewPost(networks: Networks, timeoutMs = READ_FIRST_MS, reader: 'person' | 'assistant' = 'person', queue?: Pick<Queue, 'schedulePublish'>): ReadFirst {
  return async (db, accountId, which) => {
    const settle = () => (queue ? settleAfterChange({ db, queue, billing: networks.billing }, accountId) : Promise.resolve([]));
    // One limit for the whole press: several provider reads are made one after another, and the waits add up.
    const until = Date.now() + timeoutMs;

    // Before this guard shipped, Move to drafts could cancel a Threads row after the provider had returned a
    // container key. That container can still finish on its original account. Settle that saved key before a new
    // Threads account is allowed: clearly absent releases it; found or unreadable refuses the new delivery.
    if ('draftId' in which && Array.isArray(which.socialAccountIds) && which.socialAccountIds.length > 0) {
      const requestedThreads = await db
        .select({ id: socialAccounts.id, status: socialAccounts.status })
        .from(socialAccounts)
        .where(and(
          eq(socialAccounts.accountId, accountId),
          eq(socialAccounts.network, 'threads'),
          inArray(socialAccounts.id, which.socialAccountIds),
        ));
      if (requestedThreads.length > 0) {
        const live = await db
          .select({ socialAccountId: posts.socialAccountId, status: posts.status })
          .from(posts)
          .where(and(eq(posts.accountId, accountId), eq(posts.draftId, which.draftId),
            eq(posts.network, 'threads'), inArray(posts.status, [...LIVE_POST_STATUSES])));
        const existing = new Set(live.filter((row) => threadsKeptDestination(
          row.status, requestedThreads.some((place) => place.id === row.socialAccountId && place.status === 'connected')
        )).map((row) => row.socialAccountId));
        const added = requestedThreads.filter((place) => !existing.has(place.id));
        const earlier = await db
          .select({
            id: posts.id,
            postKey: posts.postKey,
            socialAccountId: posts.socialAccountId,
            status: posts.status,
          })
          .from(posts)
          .where(and(
            eq(posts.accountId, accountId),
            eq(posts.draftId, which.draftId),
            eq(posts.network, 'threads'),
            or(
              inArray(posts.status, ['canceled', 'unconfirmed']),
              and(eq(posts.status, 'posted'), isNotNull(posts.canceledAt)),
            ),
            threadsProviderKey,
            isNotNull(posts.socialAccountId),
          ));
        for (const post of earlier) {
          const postKey = post.postKey;
          if (!postKey || added.every((place) => place.id === post.socialAccountId)) continue;
          if (post.status === 'posted') {
            return {
              refusal: {
                reason: 'Builtiz found the earlier post on Threads after it was moved to drafts.',
                more: 'It is on Threads already. Do not schedule this draft on another Threads account.',
              },
            };
          }
          if (post.status === 'unconfirmed') {
            return {
              refusal: {
                reason: `Builtiz couldn't confirm whether the earlier Threads post went out.`,
                more:
                  reader === 'assistant'
                    ? 'That post waits for the person under Scheduled in Builtiz. Ask them to look for it on Threads, then to say in Builtiz whether it is there.'
                    : 'That post waits for you under Scheduled. Look for it on Threads, then press "It\'s on Threads" or "It\'s not there".',
              },
            };
          }
          let timer: NodeJS.Timeout | undefined;
          let result: Awaited<ReturnType<typeof checkPost>> | 'timeout' | 'threw';
          try {
            const network = networkRouter(db, networks, new FakeNetwork());
            const read = checkPost({ db, network, queue: NO_QUEUE }, post.id, { includeCanceled: true });
            read.catch(() => undefined);
            result = await Promise.race([
              read,
              new Promise<'timeout'>((resolve) => {
                timer = setTimeout(() => resolve('timeout'), Math.max(0, until - Date.now()));
              }),
            ]);
          } catch {
            console.error('[schedule] the read before changing a Threads account failed');
            result = 'threw';
          } finally {
            clearTimeout(timer);
          }
          if (result === 'absent') {
            const cleared = await db
              .update(posts)
              .set({ postKey: null })
              .where(and(
                eq(posts.id, post.id),
                eq(posts.accountId, accountId),
                eq(posts.status, 'canceled'),
                eq(posts.postKey, postKey),
              ))
              .returning({ id: posts.id });
            if (cleared.length > 0) continue;
          }
          if (result === 'posted') {
            return {
              refusal: {
                reason: 'Builtiz found the earlier post on Threads after it was moved to drafts.',
                more: 'It is on Threads already. Do not schedule this draft on another Threads account.',
              },
            };
          }
          // Time cannot prove that a post is absent: the container may have published before it expired.
          // After a day of unreadable checks, hand the existing row to the person instead of blocking invisibly.
          const asked = await db
            .update(posts)
            .set({ status: 'unconfirmed', problem: 'unclear', lastError: 'The read before changing a Threads account could not be made.' })
            .where(and(
              eq(posts.id, post.id),
              eq(posts.accountId, accountId),
              eq(posts.status, 'canceled'),
              eq(posts.postKey, postKey),
              sql`${posts.canceledAt} <= now() - interval '24 hours'`,
            ))
            .returning({ id: posts.id });
          if (asked.length > 0) {
            await settle();
            return {
              refusal: {
                reason: `Builtiz couldn't confirm whether the earlier Threads post went out.`,
                more:
                  reader === 'assistant'
                    ? 'That post now waits for the person under Scheduled in Builtiz. Ask them to look for it on Threads, then to say in Builtiz whether it is there.'
                    : 'That post now waits for you under Scheduled. Look for it on Threads, then press "It\'s on Threads" or "It\'s not there".',
              },
            };
          }
          return {
            refusal: {
              reason: `Builtiz couldn't confirm whether the earlier Threads post went out.`,
              more: 'Check the original Threads account before trying another one.',
            },
          };
        }
      }
    }

    const failed = await db
      .select({ id: posts.id, network: posts.network, socialAccountId: posts.socialAccountId, draftId: posts.draftId, createdAt: posts.createdAt, imageCount: postImageCount })
      .from(posts)
      .where(and(eq(posts.accountId, accountId), 'postId' in which ? eq(posts.id, which.postId) : eq(posts.draftId, which.draftId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check'), isNotNull(posts.socialAccountId)));
    const absent: string[] = [];
    for (const post of failed) {
      const rules = post.network ? RULES[post.network as PostNetwork] : undefined;
      if (!rules?.readAgainBeforeNewPost) continue;
      // X reads again only a post that went with images: words alone are listed at once.
      if (rules.readAgainBeforeNewPost === 'with_images' && post.imageCount === 0) continue;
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
      } catch {
        // A provider refusal can echo credentials, private post words or account details. Name only the safe step.
        console.error(`[schedule] the read before a new ${rules.name} post failed`);
        result = 'threw';
      } finally {
        clearTimeout(timer);
      }
      if (result === 'absent') absent.push(post.id);
      if (result === 'posted' || result === 'absent') continue;
      // The network has the post, and another press changed its row while it was read (two presses at once). This
      // press writes nothing new. When the other press read "not there" a moment earlier and scheduled the post again,
      // its new post is stopped while it still waits (Move to drafts' own conditional change, `cancel`), so nothing is
      // left to post a second time (decided 13 Dec). One already sent, being sent or tried cannot be taken back: the
      // person is told what is true of it, and to look.
      if (result === 'found_after_change') {
        const refusal = await foundAfterChange(db, accountId, post, rules.name, reader);
        if (refusal.outcome) await settle();
        return { refusal };
      }
      // Only a post still failed as not found: one another press settled meanwhile stays as it is, and this press
      // goes on to its own transaction, which answers what is there now.
      const asked = await db
        .update(posts)
        .set({ status: 'unconfirmed', problem: 'unclear', lastError: 'The read before a new post could not be made.' })
        .where(and(eq(posts.id, post.id), eq(posts.accountId, accountId), eq(posts.status, 'failed'), eq(posts.problem, 'not_found_after_check')))
        .returning({ id: posts.id });
      if (asked.length === 0) continue;
      await settle();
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

/** What a new post of the other press was, when this press could not stop it: the worst one decides the words. */
type NotStopped = 'posted' | 'publishing' | 'unconfirmed' | 'tried';
const WORST: NotStopped[] = ['posted', 'publishing', 'unconfirmed', 'tried'];

/**
 * The press found the failed post on the network after another press changed its row. Any post the other press
 * wrote in its place (same draft and social account, made after it) is stopped while it still waits; one that went
 * out, is going out or was tried is named as it is. Never marks the old row Posted (no new change of state): the
 * words say the post is on the network, and not to schedule this draft there again (Known gaps).
 */
async function foundAfterChange(db: Database, accountId: string, old: { id: string; draftId: string; socialAccountId: string | null; createdAt: Date }, name: string, reader: 'person' | 'assistant'): Promise<RefusalWithOutcome> {
  const tried = sql`exists (select 1 from ${publishAttempts} where ${publishAttempts.postId} = ${posts.id} and ${publishAttempts.armedAt} is not null)`;
  const others = await db
    .select({ id: posts.id, status: posts.status })
    .from(posts)
    .where(
      and(
        eq(posts.accountId, accountId),
        eq(posts.draftId, old.draftId),
        eq(posts.socialAccountId, old.socialAccountId!),
        ne(posts.id, old.id),
        gt(posts.createdAt, old.createdAt),
        or(inArray(posts.status, ['scheduled', 'on_hold', 'publishing', 'unconfirmed', 'posted']), and(eq(posts.status, 'failed'), tried)),
      ),
    );
  let stopped = 0;
  const left = new Set<NotStopped>();
  for (const one of others) {
    if ((one.status === 'scheduled' || one.status === 'on_hold') && (await cancel(db, accountId, one.id)).kind === 'done') {
      stopped += 1;
      continue;
    }
    // Scheduled or on hold, but no longer stoppable (claimed meanwhile, or a try whose answer may still come): tried.
    left.add(one.status === 'posted' || one.status === 'publishing' || one.status === 'unconfirmed' ? one.status : 'tried');
  }
  const assistant = reader === 'assistant';
  const notAgain = assistant ? 'do not schedule this draft there again.' : 'Do not schedule this draft there again.';
  const worst = WORST.find((state) => left.has(state));
  if (others.length === 0) {
    return {
      reason: `Builtiz found the post that failed on ${name}, after it was moved or scheduled again somewhere else.`,
      more: assistant ? `It is on ${name} already: tell the person, and ${notAgain}` : `It is on ${name} already: do not schedule this draft there again.`,
    };
  }
  const reason = `Builtiz found the post that failed on ${name}, after it had been scheduled again.`;
  // This press stopped a post: the caller's own "Nothing was moved to drafts." would deny it.
  const outcome = stopped > 0 ? { outcome: 'Nothing new was scheduled or posted.' } : {};
  if (!worst) return { reason, ...outcome, more: `Builtiz stopped the new post, so the post is on ${name} once. ${assistant ? `Tell the person, and ${notAgain}` : notAgain}` };
  if (worst === 'posted') return { reason, ...outcome, more: `Builtiz had already posted the new one, so the post is on ${name} twice. ${assistant ? 'Ask the person to delete one there.' : 'Delete one there.'}` };
  const fact = {
    publishing: 'Builtiz was posting the new one and could not stop it.',
    unconfirmed: 'Builtiz had sent the new one and is still checking whether it went out.',
    tried: 'Builtiz had already tried to post the new one.',
  }[worst];
  const look = assistant ? `Ask the person to look on ${name}: if the post is there twice, they delete one. Do not schedule this draft there again.` : `Look on ${name}: if the post is there twice, delete one. Do not schedule this draft there again.`;
  return { reason, ...outcome, more: `${fact} ${look}` };
}

/** A check reads and writes the post; it queues nothing. */
const NO_QUEUE = new Proxy({}, { get: () => () => Promise.reject(new Error('the read before a new post queues nothing')) }) as never;
