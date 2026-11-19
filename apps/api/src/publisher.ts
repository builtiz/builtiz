import { posts, type Database, type Post } from '@builtiz/db';
import { and, eq, sql } from 'drizzle-orm';

export interface NetworkAdapter {
  readonly name: string;
  publish(post: Post): Promise<{ externalId: string }>;
}

export type PublishResult = 'posted' | 'skipped' | 'failed';

/**
 * Publishes one post at most once.
 *
 * The claim is a single UPDATE that only matches a post still in `scheduled`.
 * A second delivery of the same job, or two workers racing, find nothing to
 * claim and return `skipped`, so the network is called once.
 *
 * Known gap (to close before real networks): if the process dies after the
 * claim and before the final update, the post stays in `publishing`. The plan
 * is an `unconfirmed` state that the owner resolves; the network call is never
 * retried automatically.
 */
export async function publishPost(db: Database, network: NetworkAdapter, postId: string): Promise<PublishResult> {
  const [claimed] = await db
    .update(posts)
    .set({ status: 'publishing', attempts: sql`${posts.attempts} + 1` })
    .where(and(eq(posts.id, postId), eq(posts.status, 'scheduled')))
    .returning();

  if (!claimed) return 'skipped';

  try {
    await network.publish(claimed);
    await db.update(posts).set({ status: 'posted', postedAt: new Date() }).where(eq(posts.id, postId));
    return 'posted';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db
      .update(posts)
      .set({ status: 'failed', lastError: message.slice(0, 500) })
      .where(eq(posts.id, postId));
    return 'failed';
  }
}
