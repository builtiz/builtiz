import { posts } from '@builtiz/db';
import { sql } from 'drizzle-orm';

/**
 * A post's lane in the publish queue: its social account, or the Builtiz account for a post on the test
 * network. One post per lane is sent at a time, so a slow send on one social account never holds back a post
 * on another (packages/queue, `schedulePublish`).
 */
export const publishLane = sql<string>`coalesce(${posts.socialAccountId}::text, ${posts.accountId}::text)`;

/** The same lane for a post already read. */
export const laneOf = (post: { socialAccountId: string | null; accountId: string }): string => post.socialAccountId ?? post.accountId;
