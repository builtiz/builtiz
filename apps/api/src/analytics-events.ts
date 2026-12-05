import { analyticsOn, delayOf, leadTimeOf, sendEvent, setPerson, TEST_NETWORK } from '@builtiz/analytics';
import type { Problem } from '@builtiz/connectors';
import { socialAccounts, type Database, type SocialNetwork } from '@builtiz/db';
import { and, eq, ne, sql } from 'drizzle-orm';

/**
 * The app's events, sent after the change they report has committed (docs/architecture.md, "Analytics"). Each
 * helper here only shapes an event from rows already read; sending never waits and never throws
 * (`@builtiz/analytics`). Nothing here reads a person's words.
 */

/** A post's network as the catalogue counts it: Builtiz's test network (no social account) is dropped there. */
export function countedNetwork(network: string | null | undefined): SocialNetwork | typeof TEST_NETWORK {
  return (network ?? TEST_NETWORK) as SocialNetwork | typeof TEST_NETWORK;
}

/**
 * Whether the person can try a failed post again as it is. Words a network refused as too long or a duplicate,
 * and an account that cannot post, need a change first.
 */
export function retryable(problem: Problem): boolean {
  return !(['too_long', 'duplicate', 'account_cannot_post'] as Problem[]).includes(problem);
}

/** One post written by Schedule, an assistant's schedule or Approve all. */
export interface ScheduledPost {
  id: string;
  network: string | null;
  publishAt: Date;
  approvedAt: Date;
  assistantId: string | null;
}

export function reportScheduled(db: Database, accountId: string, written: ScheduledPost[], postNow: boolean): void {
  for (const post of written) {
    sendEvent(
      db,
      accountId,
      'post_scheduled',
      {
        post_id: post.id,
        network: countedNetwork(post.network),
        made_by: post.assistantId ? 'assistant' : 'person',
        post_now: postNow,
        lead_time: leadTimeOf(post.approvedAt, post.publishAt),
      },
      { seed: `${post.id}:${post.approvedAt.toISOString()}`, at: post.approvedAt },
    );
  }
}

/** A post the network took, by the publish path (seed: its attempt) or a later check (seed: the post). */
export function reportPosted(
  db: Database,
  post: { id: string; accountId: string; network: string | null; assistantId: string | null; publishAt: Date; attempts: number },
  postedAt: Date,
  seed: string,
): void {
  sendEvent(
    db,
    post.accountId,
    'post_posted',
    {
      post_id: post.id,
      network: countedNetwork(post.network),
      made_by: post.assistantId ? 'assistant' : 'person',
      delay: delayOf(post.publishAt, postedAt),
      attempts: Math.max(post.attempts, 1),
    },
    { seed, at: postedAt },
  );
}

/**
 * The person property `networks_connected`: how many social accounts the account has connected (one that needs
 * reconnecting still counts). Read in the background after a connect or a disconnect; nothing waits on it, and
 * with analytics off nothing is read.
 */
export function refreshNetworksConnected(db: Database, accountId: string): void {
  if (!analyticsOn()) return;
  void (async () => {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, accountId), ne(socialAccounts.status, 'disconnected')));
    setPerson(db, accountId, { networks_connected: row?.count ?? 0 });
  })().catch(() => undefined);
}
