import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Quotes a list of words for a check constraint. The words are ours, never user input. */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * A post moves scheduled -> publishing -> posted, or ends failed, or waits in
 * unconfirmed ("Checking") until a check settles it. The worker claims a post by
 * moving it out of `scheduled` in one conditional UPDATE, so a second delivery of
 * the same job finds nothing to claim. Text with a check constraint, not an enum:
 * a new state is then an ordinary migration (docs/publishing-core.md).
 */
export const POST_STATUSES = ['scheduled', 'publishing', 'posted', 'failed', 'unconfirmed'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose post it is. Until sign-in exists every post belongs to one local account. */
    accountId: text('account_id').notNull().default('local'),
    text: text('text').notNull(),
    network: text('network').notNull().default('fake'),
    status: text('status').$type<PostStatus>().notNull().default('scheduled'),
    publishAt: timestamp('publish_at', { withTimezone: true }).notNull(),
    /** After a "not sent" outcome, the claim waits until this time (the back-off). */
    notBefore: timestamp('not_before', { withTimezone: true }),
    /** When the sweeper last queued a fresh job for this post. */
    requeuedAt: timestamp('requeued_at', { withTimezone: true }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    externalId: text('external_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('posts_status_check', sql`${t.status} in (${oneOf(POST_STATUSES)})`),
    index('posts_status_publish_at_idx').on(t.status, t.publishAt),
  ],
);

/**
 * One row per try at sending a post, written before any network call.
 * preparing: claimed, nothing sent. sending: the request may have left.
 * done: the outcome is recorded. abandoned: the sweeper took the post back, so
 * this attempt can never arm.
 */
export const ATTEMPT_PHASES = ['preparing', 'sending', 'done', 'abandoned'] as const;
export type AttemptPhase = (typeof ATTEMPT_PHASES)[number];

export const ATTEMPT_OUTCOMES = ['posted', 'not_sent', 'rejected', 'unknown'] as const;
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];

export const publishAttempts = pgTable(
  'publish_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    phase: text('phase').$type<AttemptPhase>().notNull().default('preparing'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
    armedAt: timestamp('armed_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    outcome: text('outcome').$type<AttemptOutcome>(),
    /** The network's own error text, for support. Never shown to the person. */
    error: text('error'),
  },
  (t) => [
    check('publish_attempts_phase_check', sql`${t.phase} in (${oneOf(ATTEMPT_PHASES)})`),
    check('publish_attempts_outcome_check', sql`${t.outcome} is null or ${t.outcome} in (${oneOf(ATTEMPT_OUTCOMES)})`),
    index('publish_attempts_post_id_idx').on(t.postId),
  ],
);

/**
 * When each background job last ran, so the status check can tell that the
 * worker has stopped or a scheduled job is late. `worker` is the worker's
 * 30-second heartbeat; `sweep` is the sweeper. `first_run_at` never changes.
 */
export const jobRuns = pgTable('job_runs', {
  name: text('name').primaryKey(),
  periodSeconds: integer('period_seconds').notNull(),
  firstRunAt: timestamp('first_run_at', { withTimezone: true }).notNull().defaultNow(),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }).notNull().defaultNow(),
});

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type PublishAttempt = typeof publishAttempts.$inferSelect;
