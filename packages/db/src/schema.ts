import { integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * A post moves scheduled -> publishing -> posted, or ends in failed.
 * The worker claims a post by moving it out of `scheduled` in one UPDATE,
 * so a second delivery of the same job finds nothing to claim.
 */
export const postStatus = pgEnum('post_status', ['scheduled', 'publishing', 'posted', 'failed']);

export const posts = pgTable('posts', {
  id: uuid('id').primaryKey().defaultRandom(),
  text: text('text').notNull(),
  network: text('network').notNull().default('fake'),
  status: postStatus('status').notNull().default('scheduled'),
  publishAt: timestamp('publish_at', { withTimezone: true }).notNull(),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
