import { sql } from 'drizzle-orm';
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';

/** Quotes a list of words for a check constraint. The words are ours, never user input. */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * A post moves scheduled -> publishing -> posted, or ends failed, or waits in
 * unconfirmed ("Checking") until a check settles it. The worker claims a post by
 * moving it out of `scheduled` in one conditional UPDATE, so a second delivery of
 * the same job finds nothing to claim. Text with a check constraint, not an enum:
 * a new state is then an ordinary migration (docs/architecture.md, "How a post goes out").
 * `canceled` (moved back to drafts, or undone) is written only from `scheduled`
 * or `failed` with a conditional UPDATE, so a cancel and a claim never both win.
 * `on_hold` (Connect Bluesky, 22 Nov): the post waits because its social account
 * needs reconnecting or was disconnected; `problem` says which. Nothing is sent
 * while it waits. Reconnecting schedules it again if its time is still ahead.
 */
export const POST_STATUSES = ['scheduled', 'publishing', 'posted', 'failed', 'unconfirmed', 'canceled', 'on_hold'] as const;
/** The states in which a post still belongs to its draft: everything but `canceled`. A draft has at most one such post per social account (and one on the test network). */
export const LIVE_POST_STATUSES = ['scheduled', 'publishing', 'posted', 'failed', 'unconfirmed', 'on_hold'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose post it is. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** The draft this post was approved from. Its text is copied here at approval; later edits to the draft change the post only when the person presses Update post. */
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    /** Copied with the words at approval: Bold or Italic was used in them, so Telegram is sent them without the marks, as entities. */
    formatted: boolean('formatted').notNull().default(false),
    /** The network's name: `bluesky`, or `fake` for Builtiz's own test network (a post with no social account). */
    network: text('network').notNull().default('fake'),
    /** The social account the post goes to. Empty means the test network: nothing appears anywhere. */
    socialAccountId: uuid('social_account_id').references(() => socialAccounts.id),
    /**
     * The key Builtiz chose for the post at the network, saved before anything is sent, so a post whose
     * reply was lost is found again by exactly this key. Bluesky: the record key.
     */
    postKey: text('post_key'),
    /**
     * When a read made after nothing of this post could still land (`LATE_SUCCESS_MINUTES` after its last try) found
     * it absent from the network: it can never appear there, so a post that replaces it (Schedule again) does not read
     * for it again. Empty: never read so, or read while a late answer was still possible.
     */
    foundAbsentAt: timestamp('found_absent_at', { withTimezone: true, precision: 3 }),
    /** The address of the post on the network, once it is posted. */
    url: text('url'),
    /** Why the post failed or is on hold, as one of our own codes (`PROBLEMS` in packages/connectors). The person sees our sentence for it. */
    problem: text('problem'),
    status: text('status').$type<PostStatus>().notNull().default('scheduled'),
    /** Kept to the millisecond, so a page of the Scheduled list ends exactly where the next begins. */
    publishAt: timestamp('publish_at', { withTimezone: true, precision: 3 }).notNull(),
    /** After a "not sent" outcome, the claim waits until this time (the back-off). */
    notBefore: timestamp('not_before', { withTimezone: true }),
    /** When the sweeper last queued a fresh job for this post. */
    requeuedAt: timestamp('requeued_at', { withTimezone: true }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    externalId: text('external_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the person pressed Schedule, or last pressed Update post. */
    approvedAt: timestamp('approved_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** When it was moved back to drafts or undone. Set with the status `canceled`. */
    canceledAt: timestamp('canceled_at', { withTimezone: true, precision: 3 }),
    /**
     * The AI assistant that scheduled it, after the person's yes in the chat, or empty when the person scheduled it in
     * Builtiz: "Scheduled by Claude". Written only by Schedule; the publishing engine never reads it. Kept after
     * Disconnect (the row stays), so the post still says who scheduled it.
     */
    assistantId: uuid('assistant_id').references((): AnyPgColumn => assistants.id, { onDelete: 'set null' }),
    /**
     * When the settle step of a restore from a backup marked this post (`restore-settle`, docs/backup-and-restore.md).
     * A backup is a moment in the past: what the row says was not sent may have been sent after it. While set, a post
     * with no key is looked for on its network by its words, and one not found waits for the person; it is never
     * sent again unasked. Empty on every post no restore touched.
     */
    restoredAt: timestamp('restored_at', { withTimezone: true, precision: 3 }),
    /**
     * A network's own choices for this post, copied from the draft at approval as `text` is (`draft_network_details`):
     * on YouTube the video's title, who can see it, made for kids and made with AI. Empty for a network that has none.
     */
    networkDetails: jsonb('network_details').$type<Record<string, unknown>>(),
    /**
     * Where the network takes this post's file in parts (YouTube's resumable upload session), saved before the first
     * byte, encrypted with the sign-in keys: anyone holding it can send bytes into that upload, so it is never logged
     * or answered. A lost answer is settled by asking this address; never a second upload while it may still finish.
     * Cleared once the post is settled.
     */
    uploadSessionUrl: text('upload_session_url'),
    /**
     * When the account's owners were told of this failure by email (`failed-posts-email.ts`, or the late posts' email),
     * or the day of migration 0050 for one that failed before it. A failed post never goes back to scheduled (Schedule
     * again makes a new row), so once is enough. Empty: still to tell.
     */
    failureToldAt: timestamp('failure_told_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    check('posts_status_check', sql`${t.status} in (${oneOf(POST_STATUSES)})`),
    index('posts_status_publish_at_idx').on(t.status, t.publishAt),
    // Pressing Schedule twice, or in two tabs, makes one post per place: a draft has at most one post that is not
    // canceled per social account, and one on the test network (no social account, read as the zero id here).
    uniqueIndex('posts_draft_live_idx')
      .on(t.draftId, sql`coalesce(${t.socialAccountId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.status} <> 'canceled'`),
    // The Scheduled and Posted lists: one account's posts by time, then by id so no two tie.
    index('posts_account_publish_at_idx').on(t.accountId, t.publishAt, t.id),
    // The lists' counts, and the Drafts count, read this index alone. It carries the draft, so a draft posting to
    // several accounts is counted once without reading the rows.
    index('posts_account_status_idx').on(t.accountId, t.status, t.draftId),
    // A social account's waiting posts: put on hold at a disconnect, scheduled again at a reconnect.
    index('posts_social_account_status_idx').on(t.socialAccountId, t.status).where(sql`${t.socialAccountId} is not null`),
    // A social account's live posts from a time on: what a check before Schedule counts (X's link posts this month,
    // its posts a day). Walks one account's posts by time and reads no other.
    index('posts_social_account_publish_at_idx').on(t.socialAccountId, t.publishAt).where(sql`${t.socialAccountId} is not null and ${t.status} <> 'canceled'`),
    index('posts_assistant_id_idx').on(t.assistantId).where(sql`${t.assistantId} is not null`),
    // The failed posts nobody was emailed about, looked for every 5 minutes. The few that never get an email (failed
    // more than 3 days ago with mail off, the test network) stay in it: the search is by time, so it does not read them.
    index('posts_failure_not_told_idx').on(t.publishAt).where(sql`${t.status} = 'failed' and ${t.failureToldAt} is null`),
  ],
);

/**
 * Public counts reported by a network after publishing. At most one reading per post and UTC hour.
 * Deleting the post or the account removes its observations.
 */
export const postEngagementObservations = pgTable(
  'post_engagement_observations',
  {
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    postId: uuid('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
    hour: timestamp('hour', { withTimezone: true, precision: 3 }).notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true, precision: 3 }).notNull(),
    network: text('network').$type<'bluesky' | 'mastodon'>().notNull(),
    counts: jsonb('counts').$type<Record<string, number | null>>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.accountId, t.hour] }),
    index('post_engagement_observations_account_idx').on(t.accountId),
    check('post_engagement_observations_network_check', sql`${t.network} in ('bluesky', 'mastodon')`),
  ],
).enableRLS();

/**
 * One row per try at sending a post, written before any network call.
 * preparing: claimed, nothing sent. sending: the request may have left.
 * done: the outcome is recorded. abandoned: the sweeper took the post back, so
 * this attempt can never arm.
 */
export const ATTEMPT_PHASES = ['preparing', 'sending', 'done', 'abandoned'] as const;
export type AttemptPhase = (typeof ATTEMPT_PHASES)[number];

/** `auth`: the network refused our sign-in before writing anything. `limited`: it asked us to wait, before writing anything. */
export const ATTEMPT_OUTCOMES = ['posted', 'not_sent', 'rejected', 'unknown', 'auth', 'limited', 'held_by_builtiz'] as const;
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

/**
 * Whose data it is. Drafts, posts and later social accounts and the plan belong
 * to an account, not to a person, so a team can share one later. A person
 * reaches an account through `memberships`.
 */
export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The account's time zone, as a city name such as `America/Los_Angeles`. Empty until the first post is scheduled, when the browser's zone is taken. */
  timeZone: text('time_zone'),
  /** When the operator confirmed this person's request to delete the account. Publishing cannot resume automatically. */
  deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true, precision: 3 }),
  /** Enrolled at creation when new accounts receive Free without a payment provider. */
  freePlanEnrolled: boolean('free_plan_enrolled').notNull().default(false),
  /**
   * Email notices before an AI assistant posts: the email with Undo when an assistant posts now or schedules a post due
   * within the hour. On unless the person turns it off, on the permission screen or in Settings (decided 5 Dec 2026).
   */
  assistantPostEmails: boolean('assistant_post_emails').notNull().default(true),
  /**
   * When "Share how I use Builtiz" was turned off; empty means what the account does is counted (PostHog, keyed by
   * this account's id; never what it writes). On for accounts made after app analytics start; migration 0017 set it
   * on every account that existed then, so nothing about them is sent until the person turns it on (decided 4 Dec 2026).
   */
  analyticsOffAt: timestamp('analytics_off_at', { withTimezone: true, precision: 3 }),
  /**
   * When PostHog first accepted the deletion of what it held for the account since `analytics_off_at`; empty while
   * the deletion waits for that yes. Emptied by every change of the switch. The API's hourly sweep asks PostHog
   * until it says yes, then again for 7 days. `1970-01-01` means there was nothing to delete (migration 0020 set it
   * on the accounts migration 0017 turned off: nothing was ever sent for them).
   */
  analyticsDeletedAt: timestamp('analytics_deleted_at', { withTimezone: true, precision: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * The tables below whose names start with `auth_` belong to Better Auth, the
 * sign-in library. Their property names here are the library's own, because it
 * reads them by those names. Their column names in the database are ours, so a
 * person reading the database understands them without the library's docs.
 */

/** A person who can sign in. */
export const authUsers = pgTable('auth_users', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().default(''),
  email: text('email').notNull().unique('auth_users_email_unique'),
  /** True once the person showed the address is theirs: by our emailed link, or a network that confirms addresses said so. */
  emailVerified: boolean('email_confirmed').notNull().default(false),
  /**
   * When the mail service last said that this address takes no more emails from Builtiz (it bounced for good, or its
   * owner marked one as spam), and when it last said that one arrived. Emails do not arrive while the first is the later
   * one. Both are kept, so an event told twice or late changes nothing. Empty where no mail service tells
   * (`mail-webhook.ts`).
   */
  emailRefusedAt: timestamp('email_refused_at', { withTimezone: true, precision: 3 }),
  emailArrivedAt: timestamp('email_arrived_at', { withTimezone: true, precision: 3 }),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** One signed-in browser. Deleting the row signs that browser out at once. */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    /** What the browser's cookie carries. Whoever holds it is signed in, so this table is never shown or logged. */
    token: text('token').notNull().unique('auth_sessions_token_unique'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_sessions_user_id_idx').on(t.userId)],
).enableRLS();

/**
 * One way a person signs in: a password (stored hashed, never as typed), or a
 * network such as Google. The library calls this table `account`; here that
 * word means whose data it is, so the table is named for what it holds.
 */
export const authSignInMethods = pgTable(
  'auth_sign_in_methods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    /** `credential` for a password, or the network's name: `google`, `github`, `microsoft`, `twitter`, `linkedin`. */
    providerId: text('method').notNull(),
    /** The person's id at that method. For a password it is their own user id. */
    accountId: text('method_user_id').notNull(),
    password: text('password_hash'),
    /** What the network gave us at sign-in. Stored encrypted. Builtiz does not post with these: posting has its own connections. */
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auth_sign_in_methods_user_id_idx').on(t.userId),
    uniqueIndex('auth_sign_in_methods_method_user_idx').on(t.providerId, t.accountId),
  ],
).enableRLS();

/**
 * A code or link that works once and expires: the code for the first account
 * on a new copy, a password-reset link, a network sign-in in progress.
 */
export const authOneTimeCodes = pgTable(
  'auth_one_time_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** What the code is for and whose it is, stored hashed where the library allows. */
    identifier: text('purpose_and_owner').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_one_time_codes_purpose_and_owner_idx').on(t.identifier)],
).enableRLS();

/** How many times an address tried something lately, to slow down guessing. Both copies of the API share it. */
export const authRateLimits = pgTable('auth_rate_limits', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique('auth_rate_limits_key_unique'),
  count: integer('count').notNull(),
  /** When the address last tried, in milliseconds. */
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
}).enableRLS();

/** Which person may use which account, and as what. One owner per account today. */
export const MEMBERSHIP_ROLES = ['owner'] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const memberships = pgTable(
  'memberships',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    role: text('role').$type<MembershipRole>().notNull().default('owner'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.accountId] }),
    check('memberships_role_check', sql`${t.role} in (${oneOf(MEMBERSHIP_ROLES)})`),
    // One account per person today. Dropped when a person can belong to several.
    uniqueIndex('memberships_user_id_idx').on(t.userId),
    index('memberships_account_id_idx').on(t.accountId),
  ],
).enableRLS();

/**
 * A person's account on a network, connected to Builtiz so it can post there.
 * People see these as "Social accounts". The sign-in Builtiz holds for one is
 * never on this row: it is in `social_account_secrets`, encrypted.
 */
export const SOCIAL_NETWORKS = ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
/** Which reminder email was sent before a sign-in ends: a week before, then a day before. */
export const SIGN_IN_REMINDERS = ['week', 'day'] as const;
export type SignInReminder = (typeof SIGN_IN_REMINDERS)[number];
/** connected: Builtiz can post. needs_reconnecting: the network refused our sign-in. disconnected: the person disconnected it. */
export const SOCIAL_ACCOUNT_STATUSES = ['connected', 'needs_reconnecting', 'disconnected'] as const;
export type SocialAccountStatus = (typeof SOCIAL_ACCOUNT_STATUSES)[number];

export const socialAccounts = pgTable(
  'social_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose it is. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    network: text('network').$type<SocialNetwork>().notNull(),
    /** The account's permanent id at the network. A handle can change; this cannot. */
    networkAccountId: text('network_account_id').notNull(),
    /** The server ID for opening a Discord channel. The channel's ID is networkAccountId. */
    discordGuildId: text('discord_guild_id'),
    /** The @name people know the account by, without the @. */
    handle: text('handle').notNull(),
    /** The name the person shows on the network. May be empty. */
    name: text('name').notNull().default(''),
    /** An owner-provided label for a private Telegram destination in Builtiz. */
    telegramLabel: text('telegram_label'),
    /** The address of the picture the person shows on the network, read when they connect. Empty when they have none. */
    avatarUrl: text('avatar_url'),
    /**
     * The name its posts show as sent by, when it is not the account's own: in a Telegram group, the person's bot.
     * Read at connect. Empty: the account's name (a channel, and every other network).
     */
    senderName: text('sender_name'),
    /** Where the account's data lives at the network (Bluesky: the person's own server). */
    serverUrl: text('server_url').notNull().default(''),
    status: text('status').$type<SocialAccountStatus>().notNull().default('connected'),
    /** Why it needs reconnecting, as one of our own codes. Empty while connected. */
    problem: text('problem'),
    connectedAt: timestamp('connected_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /**
     * When the network stops accepting Builtiz's sign-in unless the person signs in again (LinkedIn: 60 days after
     * they last signed in). Empty for a network whose sign-in Builtiz renews itself (Bluesky).
     */
    signInEndsAt: timestamp('sign_in_ends_at', { withTimezone: true, precision: 3 }),
    /** The last reminder email sent about that end: `week` or `day`. Cleared when the person signs in again. */
    signInReminder: text('sign_in_reminder').$type<SignInReminder>(),
    /** Allowlisted provider confirmations from the last sign-in. No permission receipt was stored on legacy rows. */
    permissionReceipt: jsonb('permission_receipt').$type<{ checkedAt: string; capabilities: string[] }>(),
    /**
     * The account's own text limit, where it differs from its network's (a Mastodon server's limit, X Premium's).
     * Read at connect. Empty: the network's limit.
     */
    textMax: integer('text_max'),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true, precision: 3 }),
    /**
     * When Builtiz last read the account's name, handle and picture from the network: at connect, and at each renewal
     * where the network's connector reads them again (YouTube). A network with `profileDays` in its rules has them
     * deleted once this is older (YouTube's Developer Policies, III.E.4).
     */
    profileReadAt: timestamp('profile_read_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    check('social_accounts_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    check('social_accounts_status_check', sql`${t.status} in (${oneOf(SOCIAL_ACCOUNT_STATUSES)})`),
    check('social_accounts_text_max_check', sql`${t.textMax} is null or ${t.textMax} between 1 and 100000`),
    check('social_accounts_sign_in_reminder_check', sql`${t.signInReminder} is null or ${t.signInReminder} in (${oneOf(SIGN_IN_REMINDERS)})`),
    // The worker's look for sign-ins that end soon or ended: only connected accounts with an end date.
    index('social_accounts_sign_in_ends_at_idx').on(t.signInEndsAt).where(sql`${t.status} = 'connected' and ${t.signInEndsAt} is not null`),
    // Connecting the same account again is a reconnect of this row, never a second row.
    uniqueIndex('social_accounts_account_network_idx').on(t.accountId, t.network, t.networkAccountId),
  ],
).enableRLS();

/**
 * The sign-in Builtiz holds for one social account, encrypted (AES-256-GCM,
 * bound to this row). Read only by the code that posts and renews; no route
 * ever answers it. Deleted when the person disconnects. A Bluesky app password
 * is never stored: only the pass Bluesky gave for it.
 */
export const socialAccountSecrets = pgTable('social_account_secrets', {
  socialAccountId: uuid('social_account_id')
    .primaryKey()
    .references(() => socialAccounts.id, { onDelete: 'cascade' }),
  secrets: text('secrets').notNull(),
  /** When the sign-in was last renewed. A sign-in not renewed for 30 days is renewed quietly, so it never runs out. */
  renewedAt: timestamp('renewed_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * A connect the person started on the network's own sign-in page and has not come back from yet. It ties the
 * return to the person who pressed Connect: the network sends back a `state`, and only a row made by this
 * account with that state (kept as a hash) finishes the connect. Used once, and good for 10 minutes.
 */
export const connectStarts = pgTable(
  'connect_starts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose connect it is. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    network: text('network').$type<SocialNetwork>().notNull(),
    /** The SHA-256 of the `state` sent to the network. The state itself is never stored. */
    stateHash: text('state_hash').notNull(),
    /** The social account being reconnected. Empty for a new one. */
    socialAccountId: uuid('social_account_id').references(() => socialAccounts.id, { onDelete: 'cascade' }),
    /** The page of Builtiz to go back to afterwards, a path such as `/calendar`. */
    returnPath: text('return_path').notNull().default('/social-accounts'),
    /**
     * The person's server, for a network where each server has its own sign-in page (Mastodon): the return is
     * finished there, with Builtiz's app on that server (`server_apps`). Empty for every other network.
     */
    serverUrl: text('server_url'),
    /**
     * The PKCE verifier of the challenge sent with the person, encrypted with `TOKEN_KEYS` and bound to this row's
     * state hash. The return hands it to the network with the code, so a code taken on the way is of no use.
     */
    codeVerifier: text('code_verifier'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('connect_starts_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    uniqueIndex('connect_starts_state_hash_idx').on(t.stateHash),
    index('connect_starts_created_at_idx').on(t.createdAt),
  ],
).enableRLS();

/**
 * Builtiz's own app on one server of a network where every server registers apps itself (Mastodon). Written the
 * first time someone from that server connects, then used for every account there. Not a person's data: one row
 * serves everyone on the server. The app's secret is encrypted with `TOKEN_KEYS`, bound to the server's address.
 */
export const serverApps = pgTable(
  'server_apps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    network: text('network').$type<SocialNetwork>().notNull(),
    /** The server's address, such as `https://mastodon.social`, with no path or trailing slash. */
    serverUrl: text('server_url').notNull(),
    /** The id the server gave Builtiz's app. */
    clientId: text('client_id').notNull(),
    /** The secret the server gave Builtiz's app, encrypted. */
    clientSecret: text('client_secret').notNull(),
    /**
     * The return address the app was registered with: the server sends people back only there. When Builtiz's own
     * address changes, the app is registered again with the new one.
     */
    returnTo: text('return_to').notNull(),
    /**
     * The scopes the app was registered with, as sent (space between them). A server lets the app ask only for these,
     * so when Builtiz asks for others (`write:media` for images, 13 Dec 2026) the app is registered again. Empty: an
     * app registered before the scopes were kept, registered again at the next connect there.
     */
    scopes: text('scopes'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    check('server_apps_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    // One app per server: two people from one server connecting at once register it once.
    uniqueIndex('server_apps_network_server_url_idx').on(t.network, t.serverUrl),
  ],
).enableRLS();

/**
 * The character limit of each Mastodon server the public page "Mastodon character limit by server" lists, read from
 * the server's own answer when the page asks for the list (apps/api/src/mastodon-limits.ts). Not a person's data: the servers
 * are Builtiz's own list, never one someone typed. A server that did not answer keeps its last limit and its date.
 */
export const mastodonServerLimits = pgTable(
  'mastodon_server_limits',
  {
    /** The server's name, such as `mastodon.social`. */
    server: text('server').primaryKey(),
    /** The most characters a post can have there, as the server said; empty until it first said so. */
    maxCharacters: integer('max_characters'),
    /** When the server last said its limit. Empty until it first did. */
    readAt: timestamp('read_at', { withTimezone: true, precision: 3 }),
    /** When Builtiz last asked, whatever the answer: a server that did not answer is asked again an hour later. */
    triedAt: timestamp('tried_at', { withTimezone: true, precision: 3 }).notNull(),
  },
  (t) => [
    check('mastodon_server_limits_max_characters_check', sql`${t.maxCharacters} > 0`),
    // A limit always comes with the time it was read.
    check('mastodon_server_limits_read_check', sql`(${t.maxCharacters} is null) = (${t.readAt} is null)`),
  ],
).enableRLS();

/**
 * A network where Builtiz's own account cannot post for now (X: out of credit, or its spending limit reached):
 * Builtiz's problem, not a person's. Posts there wait, scheduled. `/api/status` says so while a row is here, and
 * the instance's owner is emailed once (`owner_told_at`). Removed when a post goes out there again.
 */
export const heldNetworks = pgTable(
  'held_networks',
  {
    network: text('network').$type<SocialNetwork>().primaryKey(),
    /** When it was first held, this time. */
    heldAt: timestamp('held_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** When the waiting posts are tried again. */
    retryAt: timestamp('retry_at', { withTimezone: true, precision: 3 }).notNull(),
    /** The network's own words, for the owner and support. Never shown to a person. */
    detail: text('detail').notNull().default(''),
    /** When the owner was emailed about it. Empty: not yet. */
    ownerToldAt: timestamp('owner_told_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [check('held_networks_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`)],
).enableRLS();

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
    /** Whose draft it is. No default: a draft saved with no account fails loudly. Deleted with its account. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    revision: integer('revision').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Kept to the millisecond, the unit the API answers in. The list is ordered
     * and paged by this time, so what the API reads back is exactly what is stored.
     */
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * The AI assistant that wrote the draft, or empty: Approvals lists these, each "From {name}". Kept after the
     * assistant is disconnected (its row stays), so the draft still says who wrote it.
     */
    assistantId: uuid('assistant_id').references((): AnyPgColumn => assistants.id, { onDelete: 'set null' }),
    /** When the assistant that wrote it proposed to post it, or empty. Approvals offers this time; nothing reads it to post. */
    proposedPublishAt: timestamp('proposed_publish_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    // Approvals: one account's drafts written by an assistant and not deleted, oldest first, as they were written.
    index('drafts_account_assistant_idx')
      .on(t.accountId, t.createdAt, t.id)
      .where(sql`${t.assistantId} is not null and ${t.deletedAt} is null`),
    index('drafts_assistant_id_idx').on(t.assistantId),
    check('drafts_title_length_check', sql`char_length(${t.title}) <= ${sql.raw(String(DRAFT_TITLE_MAX))}`),
    // The drafts list: one account's drafts that are not deleted, newest edit first, then by id so no two tie.
    // `nullsFirst` is how Postgres reads a plain `ORDER BY … DESC`, so the list query walks this index and sorts nothing.
    index('drafts_account_updated_idx')
      .on(t.accountId, t.updatedAt.desc().nullsFirst(), t.id.desc().nullsFirst())
      .where(sql`${t.deletedAt} is null`),
  ],
  // Row-level security is on with no policy: only the role that owns the table reads or writes these rows.
  // The app must connect as that role (docs/architecture.md, Known gaps, Data).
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
    /** The person used Bold or Italic in these words, so `**` and `*` are marks (Telegram is sent them as entities). Set on the first press; false: every star is a star. */
    formatted: boolean('formatted').notNull().default(false),
  },
  (t) => [
    check('draft_texts_network_family_check', sql`${t.networkFamily} in (${oneOf(NETWORK_FAMILIES)})`),
    check('draft_texts_text_length_check', sql`char_length(${t.text}) <= ${sql.raw(String(DRAFT_TEXT_MAX))}`),
    uniqueIndex('draft_texts_draft_network_family_idx').on(t.draftId, t.networkFamily),
  ],
).enableRLS();

/**
 * A draft's words for one network when they differ from its shared words (`draft_texts`): a version, in the
 * glossary's sense, a network's wording as people see it. No row: the network posts the shared words. Editing
 * the shared words never changes a version. Reached only through its draft, which carries the account.
 */
export const draftVersions = pgTable(
  'draft_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    network: text('network').$type<SocialNetwork>().notNull(),
    text: text('text').notNull(),
    /** The person used Bold or Italic in these words, so `**` and `*` are marks (Telegram is sent them as entities). Set on the first press; false: every star is a star. */
    formatted: boolean('formatted').notNull().default(false),
  },
  (t) => [
    check('draft_versions_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    check('draft_versions_text_length_check', sql`char_length(${t.text}) <= ${sql.raw(String(DRAFT_TEXT_MAX))}`),
    uniqueIndex('draft_versions_draft_network_idx').on(t.draftId, t.network),
  ],
).enableRLS();

/**
 * The social accounts a draft is set to post to: the chips ticked in the composer. Not words, so not part of
 * the draft's revision. Reached only through its draft, which carries the account; deleted with either side.
 */
export const draftSocialAccounts = pgTable(
  'draft_social_accounts',
  {
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    socialAccountId: uuid('social_account_id')
      .notNull()
      .references(() => socialAccounts.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.socialAccountId] }),
    // Deleting a social account removes its rows here without reading the whole table.
    index('draft_social_accounts_social_account_idx').on(t.socialAccountId),
  ],
).enableRLS();

/**
 * A draft's own choices for one network that are not words or files (the editor design, 14 Dec 2026): on YouTube
 * the video's title, who can see it (`public`, `unlisted`, `private`), made for kids and made with AI. The shape of
 * `details` is the network's own, checked by the API. Copied to `posts.network_details` at approval. Not words, so
 * not part of the draft's revision. Reached only through its draft, which carries the account.
 */
export const draftNetworkDetails = pgTable(
  'draft_network_details',
  {
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    network: text('network').$type<SocialNetwork>().notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull(),
    /** When the person last chose them. */
    chosenAt: timestamp('chosen_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.draftId, t.network] }), check('draft_network_details_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`)],
).enableRLS();

/** What a stored file is: an image, or a video (the video base, 14 Dec 2026). */
export const MEDIA_KINDS = ['image', 'video'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** The longest description (a network's "alt text") Builtiz keeps for one image. The API refuses longer ones in words. */
export const MEDIA_DESCRIPTION_MAX = 4000;

/**
 * One file a person uploaded. The browser sends the file straight to storage, under `uploads/<id>`; the worker then
 * reads it, refuses it (`problem`) or turns it into the one file Builtiz stores (`storage_key`), and removes the
 * upload. Three states, read from the columns: open (`received_at` empty: the browser has not said the file is
 * there), being checked (`received_at` set, `uploaded_at` and `problem` empty), then ready (`uploaded_at`) or
 * refused (`problem`). `content_type`, `bytes`, `width`, `height` and `etag` describe the stored file, never what
 * the browser claimed. A deleted file keeps its row (`deleted_at`) until its account goes.
 */
export const media = pgTable(
  'media',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Whose file it is. Deleted with its account; the stored files go through `storage_deletions`. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<MediaKind>().notNull().default('image'),
    /** The stored file's type, read from its own first bytes. */
    contentType: text('content_type'),
    bytes: bigint('bytes', { mode: 'number' }),
    width: integer('width'),
    height: integer('height'),
    /** A video's length in milliseconds, read from the stored file. Empty for an image. */
    durationMs: integer('duration_ms'),
    /**
     * A video goes to storage in parts: storage's id for that upload while it is open, so Builtiz can finish it with
     * the parts that arrived, or stop it. Empty for an image, and once the upload is finished or stopped.
     */
    uploadId: text('upload_id'),
    /** Storage's own mark for the stored file's bytes. The worker compares it before a post sends the file. */
    etag: text('etag'),
    /** Where the stored file is. Empty until the upload was checked. */
    storageKey: text('storage_key'),
    /**
     * Where the file's small copy is: a picture of at most 640 px for tiles and previews (a video's is its first
     * frame). Empty for a file stored before small copies existed, and for a video whose first frame could not be read.
     */
    smallKey: text('small_key'),
    /** When the browser said the upload was in storage and its check was queued. */
    receivedAt: timestamp('received_at', { withTimezone: true, precision: 3 }),
    /** When the worker first began converting a video; empty for an image. A video still not ready 4 hours later is refused. */
    convertStartedAt: timestamp('convert_started_at', { withTimezone: true, precision: 3 }),
    /** When the upload was checked and stored: from then on a draft can carry it. */
    uploadedAt: timestamp('uploaded_at', { withTimezone: true, precision: 3 }),
    /** Why the file was refused, as one of our own codes (`MEDIA_PROBLEMS` in packages/contracts). */
    problem: text('problem'),
    /** When the nightly copy last put this file in the backup bucket. */
    backedUpAt: timestamp('backed_up_at', { withTimezone: true, precision: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    check('media_kind_check', sql`${t.kind} in (${oneOf(MEDIA_KINDS)})`),
    index('media_account_idx').on(t.accountId, t.createdAt),
    // The sweep: uploads never finished, and files not deleted yet, oldest first.
    index('media_open_idx').on(t.createdAt).where(sql`${t.uploadedAt} is null and ${t.deletedAt} is null`),
    index('media_kept_idx').on(t.uploadedAt).where(sql`${t.uploadedAt} is not null and ${t.deletedAt} is null`),
    // The sweep: video uploads in parts still open in storage (few at any time).
    index('media_open_parts_idx').on(t.id).where(sql`${t.uploadId} is not null`),
    // The nightly copy: kept files not yet in the backup bucket, oldest first.
    index('media_not_backed_up_idx')
      .on(t.uploadedAt, t.id)
      .where(sql`${t.uploadedAt} is not null and ${t.deletedAt} is null and ${t.backedUpAt} is null`),
  ],
).enableRLS();

/**
 * The files a draft carries, in order, each with its description (shown to people who cannot see the image; a
 * network's "alt text"). Part of what posts, so a change counts in the draft's `revision`. Reached only through its
 * draft, which carries the account. The row keeps its id while the image stays on the draft.
 */
export const draftMedia = pgTable(
  'draft_media',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    /** Its place in the draft's order, from 0. */
    position: integer('position').notNull(),
    description: text('description').notNull().default(''),
  },
  (t) => [
    check('draft_media_description_length_check', sql`char_length(${t.description}) <= ${sql.raw(String(MEDIA_DESCRIPTION_MAX))}`),
    // A constraint, not only an index: `draft_media_networks` points at this pair.
    unique('draft_media_draft_media_key').on(t.draftId, t.mediaId),
    // Whether a file is still used, without reading the whole table.
    index('draft_media_media_idx').on(t.mediaId),
  ],
).enableRLS();

/** How one network takes a draft's files when it is not the default. Later: `images`, `video`. */
/** `first`: the first images the network takes, which is also what no row means; `chosen`: the ticked ones; `none`: the words alone. */
export const MEDIA_CHOICE_MODES = ['first', 'chosen', 'none'] as const;
export type MediaChoiceMode = (typeof MEDIA_CHOICE_MODES)[number];

/**
 * How one network takes this draft's files when it is not the default. No row: the first ones the network can take.
 * `chosen`: the ticked rows of `draft_media_networks`. `none`: the words alone. Reached only through its draft.
 */
export const draftMediaChoices = pgTable(
  'draft_media_choices',
  {
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    network: text('network').$type<SocialNetwork>().notNull(),
    mode: text('mode').$type<MediaChoiceMode>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.network] }),
    check('draft_media_choices_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    check('draft_media_choices_mode_check', sql`${t.mode} in (${oneOf(MEDIA_CHOICE_MODES)})`),
  ],
).enableRLS();

/**
 * The files a person ticked for one network, read only when that network's choice is `chosen`. A tick goes when its
 * image leaves the draft. Reached only through its draft.
 */
export const draftMediaNetworks = pgTable(
  'draft_media_networks',
  {
    draftId: uuid('draft_id').notNull(),
    network: text('network').$type<SocialNetwork>().notNull(),
    mediaId: uuid('media_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.draftId, t.network, t.mediaId] }),
    check('draft_media_networks_network_check', sql`${t.network} in (${oneOf(SOCIAL_NETWORKS)})`),
    foreignKey({ name: 'draft_media_networks_draft_media_fk', columns: [t.draftId, t.mediaId], foreignColumns: [draftMedia.draftId, draftMedia.mediaId] }).onDelete('cascade'),
    foreignKey({ name: 'draft_media_networks_choice_fk', columns: [t.draftId, t.network], foreignColumns: [draftMediaChoices.draftId, draftMediaChoices.network] }).onDelete('cascade'),
  ],
).enableRLS();

/**
 * The files a post goes out with, copied at approval as `posts.text` is: later changes to the draft reach the post
 * only when the person presses Update post. Reached only through its post, which carries the account.
 */
export const postMedia = pgTable(
  'post_media',
  {
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    description: text('description').notNull().default(''),
    /**
     * What the network called its copy of the file (X's media id, LinkedIn's image URN), saved before the create, as
     * `posts.post_key` is: a retry within the network's stated lifetime sends the same upload again instead of a
     * new one. Cleared when the network says it no longer knows it, and when the post moves to another account.
     */
    networkMediaId: text('network_media_id'),
    networkMediaSavedAt: timestamp('network_media_saved_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.mediaId] }),
    check('post_media_description_length_check', sql`char_length(${t.description}) <= ${sql.raw(String(MEDIA_DESCRIPTION_MAX))}`),
    index('post_media_media_idx').on(t.mediaId),
  ],
).enableRLS();

/**
 * Stored files that must be removed from storage: written in the same transaction that stopped pointing at them (a
 * deleted file, a deleted account), and removed by the sweep once that has committed. Holds a key and nothing of
 * a person. A row goes when its object is gone. With a backup bucket set, the row stays after the file is removed
 * (`removed_at`) until its copy in the backup bucket is removed too, 7 days later.
 */
export const storageDeletions = pgTable(
  'storage_deletions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storageKey: text('storage_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /** When the file was removed from the main bucket. Empty: it is still to remove. */
    removedAt: timestamp('removed_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    // The sweep: files still to remove, oldest first; and backup copies whose 7 days may have ended, oldest first.
    index('storage_deletions_to_remove_idx').on(t.createdAt).where(sql`${t.removedAt} is null`),
    index('storage_deletions_removed_idx').on(t.removedAt).where(sql`${t.removedAt} is not null`),
  ],
).enableRLS();

export type MediaRow = typeof media.$inferSelect;
export type PostMediaRow = typeof postMedia.$inferSelect;

export type Post = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type PublishAttempt = typeof publishAttempts.$inferSelect;
export type DraftRow = typeof drafts.$inferSelect;
export type DraftTextRow = typeof draftTexts.$inferSelect;
export type AuthUser = typeof authUsers.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type SocialAccountRow = typeof socialAccounts.$inferSelect;
export type ConnectStartRow = typeof connectStarts.$inferSelect;

/** The longest name a saved choice can have, and how many one account can keep. The API refuses more in plain words. */
export const SAVED_CHOICE_NAME_MAX = 40;
export const SAVED_CHOICES_MAX = 20;

/**
 * A saved choice: a name the person gave to a set of their social accounts in the composer ("Save this choice"),
 * so one press chooses those accounts again. The caller chooses the id, so saving twice is safe. Each id in
 * `social_account_ids` was one of the account's own social accounts when it was saved; one that is later
 * disconnected or removed is left out when the choice is read, and comes back if the account is connected again.
 */
export const savedChoices = pgTable(
  'saved_choices',
  {
    id: uuid('id').primaryKey(),
    /** Whose it is. Deleted with its account. */
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** As the person typed it, trimmed. */
    name: text('name').notNull(),
    /** The social accounts it chooses, in the order they were chosen. */
    socialAccountIds: uuid('social_account_ids').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    check('saved_choices_name_length_check', sql`char_length(${t.name}) between 1 and ${sql.raw(String(SAVED_CHOICE_NAME_MAX))}`),
    // One name once per account, whatever its capitals.
    uniqueIndex('saved_choices_account_name_idx').on(t.accountId, sql`lower(${t.name})`),
    // The list: one account's choices, oldest first.
    index('saved_choices_account_created_idx').on(t.accountId, t.createdAt, t.id),
  ],
).enableRLS();

/** Plain shared words saved for reuse across the account's devices. */
export const postTemplates = pgTable(
  'post_templates',
  {
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    /** The caller chooses the id, so that a save may be sent twice. */
    id: uuid('id').notNull(),
    name: text('name'),
    text: text('text'),
    /** A deleted id cannot be created by a delayed save. The name and text are cleared at deletion. */
    deletedAt: timestamp('deleted_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.id] }),
    check('post_templates_content_check', sql`
      (${t.deletedAt} is null and ${t.name} is not null and ${t.text} is not null
        and char_length(${t.name}) between 1 and 60 and char_length(${t.text}) between 1 and ${sql.raw(String(DRAFT_TEXT_MAX))})
      or (${t.deletedAt} is not null and ${t.name} is null and ${t.text} is null)
    `),
    uniqueIndex('post_templates_account_name_idx').on(t.accountId, sql`lower(${t.name})`).where(sql`${t.deletedAt} is null`),
  ],
).enableRLS();

/**
 * "Email me at launch" (the public pages, before launch): one row per email address. Nothing else about the person
 * is kept. `consent_text` is the exact sentence shown beside the field when the address was given. `notified_at`
 * stays empty until the one launch email is sent, so that email goes once.
 */
export const earlyAccessSignups = pgTable(
  'early_access_signups',
  {
    /** Trimmed and in lower case, so one address is on the list once. */
    email: text('email').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    consentText: text('consent_text').notNull(),
    notifiedAt: timestamp('notified_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [check('early_access_signups_email_check', sql`${t.email} = lower(${t.email}) and char_length(${t.email}) between 3 and 254`)],
).enableRLS();

/**
 * How many calls one caller made in the window that is open now, so a script cannot flood Builtiz and so the count
 * outlives a restart and is shared by every copy of the API and the worker (`apps/api/src/call-limit.ts`). `key`
 * names what is limited and for whom: an account's or an assistant's id, a keyed hash of a caller's address (never
 * the address itself), or one word for everyone together. A row whose window has passed is started again by the
 * next call, and rows untouched for two days are deleted.
 */
export const callLimits = pgTable(
  'call_limits',
  {
    key: text('key').primaryKey(),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true, precision: 3 }).notNull(),
    calls: integer('calls').notNull(),
  },
  (t) => [index('call_limits_window_started_at_idx').on(t.windowStartedAt)],
).enableRLS();

/**
 * How many emails one caller sent to the list in the last hour, so a script cannot fill it. `key` is a hash of the
 * caller's address (never the address itself), or `all` for every caller together. A row whose hour has passed is
 * started again, and old rows are deleted as new ones come.
 */
export const earlyAccessLimits = pgTable(
  'early_access_limits',
  {
    key: text('key').primaryKey(),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true, precision: 3 }).notNull(),
    attempts: integer('attempts').notNull(),
  },
  (t) => [index('early_access_limits_window_started_at_idx').on(t.windowStartedAt)],
).enableRLS();

/**
 * Every account deleted on a person's request: its id and when it was last deleted (`--again` renews the time), and nothing else about it, so no address or name
 * outlives the deletion. A restore from a backup made before the deletion brings the account back; the
 * `delete-account` command reads this log and deletes it again (docs/account-deletion.md). No link to `accounts`,
 * since the row it names is gone.
 */
export const deletedAccounts = pgTable('deleted_accounts', {
  accountId: uuid('account_id').primaryKey(),
  deletedAt: timestamp('deleted_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  /**
   * When PostHog accepted the deletion of what it held for the account; empty means the API's hourly sweep (and
   * `delete-account --analytics`) asks again. Migration 0017 filled it with `deleted_at` on rows that existed then: nothing was ever sent for them.
   */
  analyticsDeletedAt: timestamp('analytics_deleted_at', { withTimezone: true, precision: 3 }),
}).enableRLS();

/**
 * AI assistants (the assistant connection, 4 Dec 2026). An assistant such as Claude signs in with OAuth: the sign-in
 * library is the authorization server, and the tables below whose names start with `auth_oauth_` are its own, with
 * the library's property names and our column names (as for the `auth_` tables above). What an assistant may do is
 * ours: `assistants` and `assistant_social_accounts`, read on every call, so Disconnect works at the assistant's
 * next call, whatever its token says.
 */

/**
 * An app that may ask a person to let it in: registered by the app itself, from its published description (a
 * Client ID Metadata Document, whose address is its `client_id`) or by Dynamic Client Registration. Registering
 * lets nothing in by itself; a person allows it on the permission screen. One nobody allowed within 24 hours is deleted.
 */
export const authOauthClients = pgTable(
  'auth_oauth_clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** The app's public id: the address of its description for a described app, or a random id for a registered one. */
    clientId: text('client_id').notNull().unique('auth_oauth_clients_client_id_unique'),
    /** Only an app that keeps a secret has one, stored hashed. Assistants are public apps and have none. */
    clientSecret: text('client_secret_hash'),
    clientDiscoveryId: text('discovery_id'),
    disabled: boolean('disabled').default(false),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array(),
    /** The person who made it, for an app made by a signed-in person. Registered assistants have none. */
    userId: uuid('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).defaultNow(),
    /** The name the app gives itself. Never trusted alone: the permission screen shows its address beside it. */
    name: text('name'),
    uri: text('home_address'),
    icon: text('icon_address'),
    contacts: text('contacts').array(),
    tos: text('terms_address'),
    policy: text('privacy_address'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    /** Where the app's sign-in may return. The permission screen shows the first one's host beside the name. */
    redirectUris: text('redirect_addresses').array().notNull(),
    postLogoutRedirectUris: text('sign_out_redirect_addresses').array(),
    backchannelLogoutUri: text('backchannel_sign_out_address'),
    backchannelLogoutSessionRequired: boolean('backchannel_sign_out_session_required'),
    tokenEndpointAuthMethod: text('token_auth_method'),
    applicationType: text('application_type'),
    jwks: text('public_keys'),
    jwksUri: text('public_keys_address'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens'),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
  },
  (t) => [index('auth_oauth_clients_user_id_idx').on(t.userId), index('auth_oauth_clients_created_at_idx').on(t.createdAt)],
).enableRLS();

/** What tokens are for: the one address of Builtiz's MCP server. Tokens name it, and are refused anywhere else. */
export const authOauthResources = pgTable('auth_oauth_resources', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('address').notNull().unique('auth_oauth_resources_address_unique'),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_seconds'),
  refreshTokenTtl: integer('refresh_token_seconds'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required'),
  disabled: boolean('disabled'),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).defaultNow(),
  policyVersion: integer('policy_version'),
  metadata: jsonb('metadata'),
}).enableRLS();

/** Which app may ask for tokens for which address. */
export const authOauthClientResources = pgTable(
  'auth_oauth_client_resources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClients.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_address')
      .notNull()
      .references(() => authOauthResources.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
  },
  (t) => [index('auth_oauth_client_resources_client_id_idx').on(t.clientId), index('auth_oauth_client_resources_resource_address_idx').on(t.resourceId)],
).enableRLS();

/**
 * What lets an assistant get new access without the person: rotated on every use, and a used one shown again
 * revokes the whole line. Stored hashed. Disconnect marks them revoked.
 */
export const authOauthRefreshTokens = pgTable(
  'auth_oauth_refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    token: text('token_hash').notNull().unique('auth_oauth_refresh_tokens_token_hash_unique'),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClients.clientId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => authSessions.id, { onDelete: 'set null' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
    revoked: timestamp('revoked_at', { withTimezone: true, precision: 3 }),
    rotatedAt: timestamp('rotated_at', { withTimezone: true, precision: 3 }),
    rotationReplayResponse: text('rotation_replay_answer'),
    rotationReplayExpiresAt: timestamp('rotation_replay_expires_at', { withTimezone: true, precision: 3 }),
    authTime: timestamp('signed_in_at', { withTimezone: true, precision: 3 }),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('auth_oauth_refresh_tokens_client_id_idx').on(t.clientId),
    index('auth_oauth_refresh_tokens_session_id_idx').on(t.sessionId),
    index('auth_oauth_refresh_tokens_user_id_idx').on(t.userId),
    index('auth_oauth_refresh_tokens_authorization_code_id_idx').on(t.authorizationCodeId),
    // The sweep deletes spent tokens by these (forgetSpentTokens).
    index('auth_oauth_refresh_tokens_expires_at_idx').on(t.expiresAt),
    index('auth_oauth_refresh_tokens_revoked_at_idx').on(t.revoked),
  ],
).enableRLS();

/**
 * Opaque access tokens, only when one is asked for without an address. Assistants get signed tokens for the MCP
 * server instead, which are not stored; this table stays for the library.
 */
export const authOauthAccessTokens = pgTable(
  'auth_oauth_access_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    token: text('token_hash').unique('auth_oauth_access_tokens_token_hash_unique'),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClients.clientId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').references(() => authSessions.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: uuid('refresh_token_id').references(() => authOauthRefreshTokens.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
    revoked: timestamp('revoked_at', { withTimezone: true, precision: 3 }),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('auth_oauth_access_tokens_client_id_idx').on(t.clientId),
    index('auth_oauth_access_tokens_session_id_idx').on(t.sessionId),
    index('auth_oauth_access_tokens_user_id_idx').on(t.userId),
    index('auth_oauth_access_tokens_authorization_code_id_idx').on(t.authorizationCodeId),
    index('auth_oauth_access_tokens_refresh_token_id_idx').on(t.refreshId),
    index('auth_oauth_access_tokens_expires_at_idx').on(t.expiresAt),
  ],
).enableRLS();

/** A person's yes to an app, as the library keeps it. Disconnect deletes it, so connecting again asks again. */
export const authOauthConsents = pgTable(
  'auth_oauth_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClients.clientId, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).defaultNow(),
  },
  (t) => [index('auth_oauth_consents_client_id_idx').on(t.clientId), index('auth_oauth_consents_user_id_idx').on(t.userId)],
).enableRLS();

/** A signed proof an app already used, kept until it expires so it cannot be used twice. */
export const authOauthClientAssertions = pgTable('auth_oauth_client_assertions', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
}).enableRLS();

/**
 * A sign-in started in a terminal (`builtiz login`, RFC 8628): the code the person compares on Builtiz's screen
 * (`user_code`) and the secret one the command line collects its key with (`device_code`). Lives 10 minutes; once
 * the person allows it the command line collects its key once and the row is gone. Only Builtiz's own command line
 * client may start one. Read and written by the sign-in library by property name, and by Builtiz's Allow.
 */
export const authDeviceCodes = pgTable(
  'auth_device_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceCode: text('device_code').notNull(),
    userCode: text('user_code').notNull(),
    /** The person who allowed it, set at Allow. */
    userId: uuid('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    /** `pending`, `approved` or `denied`. */
    status: text('status').notNull(),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true, precision: 3 }),
    pollingInterval: integer('polling_interval_ms'),
    clientId: text('client_id'),
    /** The scopes asked for, narrowed at Allow to what the person chose. */
    scope: text('scopes'),
    oauthClientId: text('oauth_client_id').references(() => authOauthClients.clientId, { onDelete: 'cascade' }),
    /** The MCP server's address: the one place its key is for. */
    resources: text('resources').array(),
  },
  (t) => [uniqueIndex('auth_device_codes_device_code_unique').on(t.deviceCode), uniqueIndex('auth_device_codes_user_code_unique').on(t.userCode), index('auth_device_codes_expires_at_idx').on(t.expiresAt)],
).enableRLS();

/** The keys that sign assistants' access tokens. The private half is stored encrypted with the sign-in secret. */
export const authSigningKeys = pgTable('auth_signing_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key_encrypted').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }),
  alg: text('algorithm'),
  crv: text('curve'),
}).enableRLS();

/**
 * An AI assistant a person allowed on an account. The name is the one the person saw on the permission screen,
 * kept as it was, and `client_address` is where the app's sign-in returns, shown beside the name so a look-alike
 * name is visible. `can_post` false is "Drafts only". Disconnect sets `disconnected_at`; the row stays, so a post
 * it scheduled can still say which assistant scheduled it. Connecting the same app again makes a new row.
 */
export const assistants = pgTable(
  'assistants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** Who allowed it. */
    userId: uuid('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    /** Its sign-in app. Not deleted while an assistant names it. */
    clientId: text('client_id')
      .notNull()
      .references(() => authOauthClients.clientId),
    name: text('name').notNull(),
    clientAddress: text('client_address').notNull(),
    canPost: boolean('can_post').notNull(),
    /** Explicit permission to read reusable content beyond existing draft and post access. */
    canReadSavedContent: boolean('can_read_saved_content').notNull().default(false),
    /** When the person allowed it (Allow again restarts it while its app has not yet connected). */
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    /**
     * When its app first collected a key after Allow: from then on it is connected. Null while the sign-in is not
     * finished; such a row is not shown in Settings, and the worker's sweep deletes it once its code can no longer work.
     */
    connectedAt: timestamp('connected_at', { withTimezone: true, precision: 3 }),
    /** When it last called Builtiz, to within an hour: it is written once an hour at most, not at every call. */
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, precision: 3 }),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    // One live assistant per account and app: allowing it again changes the live row, never adds a second.
    uniqueIndex('assistants_live_idx').on(t.accountId, t.clientId).where(sql`${t.disconnectedAt} is null`),
    index('assistants_account_idx').on(t.accountId, t.createdAt),
    index('assistants_client_id_idx').on(t.clientId),
    index('assistants_user_id_idx').on(t.userId),
    check('assistants_name_check', sql`char_length(${t.name}) between 1 and 100`),
  ],
).enableRLS();

/**
 * The social accounts an assistant may post to: ticked on the permission screen or in Settings. Reached only
 * through its assistant, which carries the account; deleted with either side. A social account that is
 * disconnected stays listed but cannot be posted to, as everywhere else.
 */
export const assistantSocialAccounts = pgTable(
  'assistant_social_accounts',
  {
    assistantId: uuid('assistant_id')
      .notNull()
      .references(() => assistants.id, { onDelete: 'cascade' }),
    socialAccountId: uuid('social_account_id')
      .notNull()
      .references(() => socialAccounts.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.assistantId, t.socialAccountId] }), index('assistant_social_accounts_social_account_idx').on(t.socialAccountId)],
).enableRLS();

export type AssistantRow = typeof assistants.$inferSelect;

/**
 * What an assistant's change ended as. `scheduled` and `posting_soon` (Post now, waiting its 5 minutes) are what the
 * daily limit counts; `unscheduled` is a post it moved back to drafts. `refused` is not written yet.
 */
export const ASSISTANT_ACTION_OUTCOMES = ['drafted', 'changed', 'scheduled', 'posting_soon', 'unscheduled', 'refused'] as const;
export type AssistantActionOutcome = (typeof ASSISTANT_ACTION_OUTCOMES)[number];

/**
 * Each tool call of an assistant that changed something: which tool, a one-way hash of what it sent
 * (`request_hash`), the draft or post it touched, how it ended, and the answer it got. The same call sent again
 * within 10 minutes gets the stored answer instead of a second draft. The daily limit and the activity list read it
 * too. Deleted with the account or the assistant's row.
 */
export const assistantActions = pgTable(
  'assistant_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    assistantId: uuid('assistant_id')
      .notNull()
      .references(() => assistants.id, { onDelete: 'cascade' }),
    tool: text('tool').notNull(),
    requestHash: text('request_hash').notNull(),
    draftId: uuid('draft_id').references(() => drafts.id, { onDelete: 'set null' }),
    postId: uuid('post_id').references(() => posts.id, { onDelete: 'set null' }),
    outcome: text('outcome').$type<AssistantActionOutcome>().notNull(),
    /** The answer sent, so a repeated call gets the same one. */
    answer: jsonb('answer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    // The repeat check: this assistant's calls with this hash, newest first.
    index('assistant_actions_repeat_idx').on(t.assistantId, t.requestHash, t.createdAt.desc().nullsFirst()),
    index('assistant_actions_account_idx').on(t.accountId, t.createdAt),
    index('assistant_actions_draft_id_idx').on(t.draftId),
    index('assistant_actions_post_id_idx').on(t.postId),
    check('assistant_actions_outcome_check', sql`${t.outcome} in (${oneOf(ASSISTANT_ACTION_OUTCOMES)})`),
  ],
).enableRLS();

/**
 * The Undo in the email Builtiz sends for an AI assistant's post due within 1 hour (Post now, or schedule_post that
 * soon): one row per such call, for the posts it wrote
 * (one per social account). The link carries a secret only its hash is kept of, works without sign-in, and works
 * once (`used_at`). Pressing it moves those posts back to drafts while they still wait. Kept until a week after
 * it ends, then deleted by the worker's sweep.
 */
export const undoLinks = pgTable(
  'undo_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** The draft the posts came from. */
    draftId: uuid('draft_id')
      .notNull()
      .references(() => drafts.id, { onDelete: 'cascade' }),
    /** The posts that call wrote. Undo moves back only these, never the draft's other posts. */
    postIds: uuid('post_ids').array().notNull(),
    /** SHA-256 of the secret in the link, as hex. The secret itself is only in the email. */
    tokenHash: text('token_hash').notNull(),
    /** After this the link answers that it ended. An hour after the posts' time, so a late press can say they posted. */
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, precision: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [index('undo_links_account_idx').on(t.accountId), index('undo_links_draft_id_idx').on(t.draftId), index('undo_links_expires_at_idx').on(t.expiresAt)],
).enableRLS();

/** Billing (`apps/api/src/billing`): the payment provider, and which of its two worlds a row came from. */
export const PROVIDERS = ['paddle', 'dodo'] as const;
export const PROVIDER_ENVS = ['sandbox', 'live'] as const;
export const SUBSCRIPTION_PLANS = ['builder', 'pro'] as const;
export const BILLING_INTERVALS = ['month', 'year'] as const;
/** As the provider holds it, in Builtiz's words: a scheduled cancel stays `active` until its date. */
export const SUBSCRIPTION_STATUSES = ['active', 'past_due', 'paused', 'canceled'] as const;

/**
 * One row per subscription at the payment provider: what the account pays for. Written only by the billing job from
 * the provider's own current state (never from a webhook's body), and only when that state is newer than the one
 * applied (`provider_updated_at`). The account's plan is read from here (`planOf`): `active` or `past_due` in the
 * world BILLING names, else Free. A sandbox row never grants anything on live.
 */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    provider: text('provider').$type<(typeof PROVIDERS)[number]>().notNull(),
    providerEnv: text('provider_env').$type<(typeof PROVIDER_ENVS)[number]>().notNull(),
    /** The provider's id for the subscription (Paddle: `sub_…`). */
    providerSubscriptionId: text('provider_subscription_id').notNull(),
    /** The provider's id for the paying customer (Paddle: `ctm_…`), for its own billing page. */
    providerCustomerId: text('provider_customer_id').notNull(),
    plan: text('plan').$type<(typeof SUBSCRIPTION_PLANS)[number]>().notNull(),
    billingInterval: text('billing_interval').$type<(typeof BILLING_INTERVALS)[number]>().notNull(),
    status: text('status').$type<(typeof SUBSCRIPTION_STATUSES)[number]>().notNull(),
    /**
     * When the time paid for now started (the provider's billing period): the plan's months are counted from it
     * (11 Dec 2026). Empty while paused or canceled, and on rows written before it was kept (migration 0027).
     */
    currentPeriodStartsAt: timestamp('current_period_starts_at', { withTimezone: true, precision: 3 }),
    /** When the time paid for ends (the next renewal). Empty while paused or canceled. */
    currentPeriodEndsAt: timestamp('current_period_ends_at', { withTimezone: true, precision: 3 }),
    /** A cancel the person scheduled for this time; the plan runs until then. Empty if none. */
    endsAt: timestamp('ends_at', { withTimezone: true, precision: 3 }),
    /**
     * When the plan stopped being paid for (a cancel or a pause): Free's month starts then. Set once when the row ends,
     * kept while it stays ended, and emptied when it runs again (a resume). Empty while the plan runs.
     */
    stoppedAt: timestamp('stopped_at', { withTimezone: true, precision: 3 }),
    /** When a payment first failed in this spell of `past_due`: X keeps the plan for 7 days from it (8 Dec 2026). */
    pastDueSince: timestamp('past_due_since', { withTimezone: true, precision: 3 }),
    /** Last provider state before this payment failure. Reject notices from before the last recovery. */
    pastDueAfter: timestamp('past_due_after', { withTimezone: true, precision: 3 }),
    /**
     * The first failure (`past_due_since`) the owners were last emailed about (`billing/plan-email.ts`): the email names
     * the day X pauses, 7 days from it, so a later failure, or one put at an earlier time, is told again.
     */
    pastDueToldFor: timestamp('past_due_told_for', { withTimezone: true, precision: 3 }),
    /** The end (`ends_at`) the owners were last emailed about: a plan given another end is told again. */
    endToldFor: timestamp('end_told_for', { withTimezone: true, precision: 3 }),
    /** The founding-member discount applies. */
    founding: boolean('founding').notNull().default(false),
    /** When the founding discount ends. Empty if none. */
    foundingEndsAt: timestamp('founding_ends_at', { withTimezone: true, precision: 3 }),
    /** The provider's own time of the state written here: an older state never replaces a newer one. */
    providerUpdatedAt: timestamp('provider_updated_at', { withTimezone: true, precision: 3 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    check('subscriptions_provider_check', sql`${t.provider} in (${oneOf(PROVIDERS)})`),
    check('subscriptions_provider_env_check', sql`${t.providerEnv} in (${oneOf(PROVIDER_ENVS)})`),
    check('subscriptions_plan_check', sql`${t.plan} in (${oneOf(SUBSCRIPTION_PLANS)})`),
    check('subscriptions_billing_interval_check', sql`${t.billingInterval} in (${oneOf(BILLING_INTERVALS)})`),
    check('subscriptions_status_check', sql`${t.status} in (${oneOf(SUBSCRIPTION_STATUSES)})`),
    uniqueIndex('subscriptions_provider_id_idx').on(t.provider, t.providerEnv, t.providerSubscriptionId),
    // At most one subscription an account pays for, per world: a second one is canceled at once (stress case 5).
    uniqueIndex('subscriptions_one_live_idx').on(t.accountId, t.providerEnv).where(sql`${t.status} <> 'canceled'`),
    index('subscriptions_account_idx').on(t.accountId),
  ],
).enableRLS();

/**
 * A transaction Builtiz created for a signed-in account. Retained across plan changes so a provider event can
 * prove ownership with the exact transaction id. The provider and environment are part of that identity.
 */
export const checkoutTransactions = pgTable(
  'checkout_transactions',
  {
    /** Generated by Builtiz for this checkout. Older writers and historical rows leave it empty. */
    reference: uuid('reference'),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    provider: text('provider').$type<(typeof PROVIDERS)[number]>().notNull(),
    providerEnv: text('provider_env').$type<(typeof PROVIDER_ENVS)[number]>().notNull(),
    providerTransactionId: text('provider_transaction_id').notNull(),
    plan: text('plan').$type<(typeof SUBSCRIPTION_PLANS)[number]>().notNull(),
    billingInterval: text('billing_interval').$type<(typeof BILLING_INTERVALS)[number]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('checkout_transactions_reference_idx').on(t.reference),
    primaryKey({ columns: [t.provider, t.providerEnv, t.providerTransactionId] }),
    index('checkout_transactions_account_idx').on(t.accountId),
    check('checkout_transactions_provider_check', sql`${t.provider} in (${oneOf(PROVIDERS)})`),
    check('checkout_transactions_env_check', sql`${t.providerEnv} in (${oneOf(PROVIDER_ENVS)})`),
    check('checkout_transactions_plan_check', sql`${t.plan} in (${oneOf(SUBSCRIPTION_PLANS)})`),
    check('checkout_transactions_interval_check', sql`${t.billingInterval} in (${oneOf(BILLING_INTERVALS)})`),
  ],
).enableRLS();

/**
 * The single outstanding sandbox checkout for an account. Commit the row before asking Paddle so a timeout or a
 * restart cannot create a second transaction. A missing provider id means its outcome still needs checking.
 */
export const sandboxCheckouts = pgTable(
  'sandbox_checkouts',
  {
    /** Generated by Builtiz for this checkout. Older writers and historical rows leave it empty. */
    reference: uuid('reference'),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    providerEnv: text('provider_env').$type<(typeof PROVIDER_ENVS)[number]>().notNull().default('sandbox'),
    plan: text('plan').$type<(typeof SUBSCRIPTION_PLANS)[number]>().notNull(),
    billingInterval: text('billing_interval').$type<(typeof BILLING_INTERVALS)[number]>().notNull(),
    providerTransactionId: text('provider_transaction_id'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sandbox_checkouts_reference_idx').on(t.reference),
    primaryKey({ columns: [t.accountId, t.providerEnv] }),
    check('sandbox_checkouts_env_check', sql`${t.providerEnv} in (${oneOf(PROVIDER_ENVS)})`),
    check('sandbox_checkouts_plan_check', sql`${t.plan} in (${oneOf(SUBSCRIPTION_PLANS)})`),
    check('sandbox_checkouts_interval_check', sql`${t.billingInterval} in (${oneOf(BILLING_INTERVALS)})`),
  ],
).enableRLS();

/** What the billing job made of a webhook: still to do, applied, older than what was applied, or set aside. */
export const BILLING_EVENT_OUTCOMES = ['received', 'applied', 'older', 'unmatched', 'refused', 'ignored'] as const;

/**
 * Each webhook received from the payment provider, signed: recorded once by its id, then worked by a queued job. No
 * body and no person data are kept: the job reads the provider's current state itself.
 */
export const billingEvents = pgTable(
  'billing_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').$type<(typeof PROVIDERS)[number]>().notNull(),
    providerEnv: text('provider_env').$type<(typeof PROVIDER_ENVS)[number]>().notNull(),
    /** The provider's id for the event (Paddle: `evt_…`): a repeat of it changes nothing. */
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, precision: 3 }).notNull(),
    /** The subscription it is about (Paddle: `sub_…`), for the job. Empty when it names none. */
    providerSubscriptionId: text('provider_subscription_id'),
    /** What the event is, read from its body when it came, for the job (an adjustment's action, status and type). */
    detail: jsonb('detail').$type<Record<string, string | boolean | null>>(),
    /** The account it was matched to by the job. Empty while it matches none; kept empty when the account is deleted. */
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    outcome: text('outcome').$type<(typeof BILLING_EVENT_OUTCOMES)[number]>().notNull().default('received'),
    receivedAt: timestamp('received_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    doneAt: timestamp('done_at', { withTimezone: true, precision: 3 }),
  },
  (t) => [
    check('billing_events_provider_check', sql`${t.provider} in (${oneOf(PROVIDERS)})`),
    check('billing_events_provider_env_check', sql`${t.providerEnv} in (${oneOf(PROVIDER_ENVS)})`),
    check('billing_events_outcome_check', sql`${t.outcome} in (${oneOf(BILLING_EVENT_OUTCOMES)})`),
    uniqueIndex('billing_events_event_idx').on(t.provider, t.providerEnv, t.eventId),
    index('billing_events_account_idx').on(t.accountId),
  ],
).enableRLS();

/**
 * Who was sent the email about a change to the terms or the privacy policy (`terms-change-command.ts`), so a run that stops
 * part way (the day's emails used up) goes on where it stopped. A row is written once the mail service took the email.
 */
export const termsChangeEmails = pgTable(
  'terms_change_emails',
  {
    /** The change's name in `apps/api/src/terms-changes.ts`. */
    change: text('change').notNull(),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => authUsers.id, { onDelete: 'cascade' }),
    sentAt: timestamp('sent_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.change, t.userId] }), index('terms_change_emails_account_idx').on(t.accountId), index('terms_change_emails_user_idx').on(t.userId)],
).enableRLS();

/** One small, revisioned list per account. References, never copies of a template or a social account. */
export const publishingPreferences = pgTable('publishing_preferences', {
  accountId: uuid('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  slots: jsonb('slots').notNull(),
  setups: jsonb('setups').notNull(),
}).enableRLS();
