import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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

/** The longest title and text a draft can hold. The API refuses longer ones in plain words; these are the backstop. */
export const DRAFT_TITLE_MAX = 120;
export const DRAFT_TEXT_MAX = 10_000;

/**
 * One thing to say, before it is approved or has a time. Its words live in
 * `draft_texts`. `revision` counts the saves: it goes up by one on every save,
 * so a save made from an older copy is refused instead of silently replacing a
 * newer one. It is not a history: earlier words are not kept. A deleted draft
 * keeps its row (`deleted_at`) and is hidden everywhere.
 */
export const drafts = pgTable(
  'drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose draft it is. Until sign-in exists every draft belongs to one local account, as posts do. */
    accountId: text('account_id').notNull().default('local'),
    title: text('title').notNull().default(''),
    revision: integer('revision').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Kept to the millisecond, the unit the API answers in. The list is ordered
     * and paged by this time, so what the API reads back is exactly what is stored.
     */
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    check('drafts_title_length_check', sql`char_length(${t.title}) <= ${sql.raw(String(DRAFT_TITLE_MAX))}`),
    // The drafts list: one account's drafts that are not deleted, newest edit first, then by id so no two tie.
    // `nullsFirst` is how Postgres reads a plain `ORDER BY … DESC`, so the list query walks this index and sorts nothing.
    index('drafts_account_updated_idx')
      .on(t.accountId, t.updatedAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`${t.deletedAt} is null`),
  ],
  // Row-level security is on with no policy: only the role that owns the table reads or writes these rows.
  // The app must connect as that role (docs/architecture.md, Known gaps).
).enableRLS();

/**
 * A draft's words for one family of networks: networks that take the same kind
 * of text. `short` (X, Bluesky) is the only family today, so every draft has
 * one row here. A family added later is one more row per draft, not a new
 * column. People see this as "the short version"; in the database it is a
 * text, so that "version" never reads as "an earlier save".
 */
export const NETWORK_FAMILIES = ['short'] as const;
export type NetworkFamily = (typeof NETWORK_FAMILIES)[number];

export const draftTexts = pgTable(
  'draft_texts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    networkFamily: text('network_family').$type<NetworkFamily>().notNull().default('short'),
    text: text('text').notNull().default(''),
  },
  (t) => [
    check('draft_texts_network_family_check', sql`${t.networkFamily} in (${oneOf(NETWORK_FAMILIES)})`),
    check('draft_texts_text_length_check', sql`char_length(${t.text}) <= ${sql.raw(String(DRAFT_TEXT_MAX))}`),
    uniqueIndex('draft_texts_draft_network_family_idx').on(t.draftId, t.networkFamily),
  ],
).enableRLS();

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type PublishAttempt = typeof publishAttempts.$inferSelect;
export type DraftRow = typeof drafts.$inferSelect;
export type DraftTextRow = typeof draftTexts.$inferSelect;
