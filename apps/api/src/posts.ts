import { deletionRefusal, mayPublish } from './deletion-hold.js';
import { verifiedIfRestored } from './restore-evidence.js';
import { ordinaryMomentReached, ordinaryOrderCandidate, ordinaryLatePredecessor } from './late-drain-order.js';
import { destinationDisplayName } from './networks/destination-name.js';
import type { AttachedMedia, PlaceCheck, Post, PostCounts, PostPage, PostRange, PostState, PostSummary, PostView, ReviewedDestination, RetryReview, ScheduleLeftOut } from '@builtiz/contracts';
import { isMissedHold, type MissedHold, POST_NOW_SECONDS, POST_PROBLEMS, RANGE_LIMIT, SCHEDULE_EARLIEST_SECONDS, SCHEDULE_LATEST_DAYS, SOCIAL_NETWORKS, UNDO_SECONDS, type PostNetwork, type PostProblem } from '@builtiz/contracts';
import { linksOver, overLimit, RULES, tagsOver } from '@builtiz/connectors/rules';
import { accounts, assistants, draftSocialAccounts, draftTexts, draftVersions, drafts, inTransaction, LIVE_POST_STATUSES, postMedia, posts, socialAccounts, type Database, type PostStatus, type SocialAccountRow, type SocialAccountStatus, type SocialNetwork, type TxDatabase } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { reportScheduled, reportSettled, type ScheduledPost } from './analytics-events.js';
import { planMonth, type Billing } from './billing/plans.js';
import { laneOf } from './lane.js';
import { LATE_SUCCESS_MINUTES, nothingCanStillPost, nothingCanStillPostFor } from './late-success.js';
import { LATE_MINUTES, TOO_LATE_HOURS } from './publisher.js';
import type { ReadFirst } from './read-before-new-post.js';
import { leftOutReason, overCount, postsBefore, refusalSentence, type CheckPlace, type Refusal } from './networks/schedule-checks.js';
import { defaultFor, readConnected, readForNewPost, unchooseIfUnused } from './networks/social-accounts.js';
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { copyToPost, imagesOfDraft, mediaOfPosts, readPostMedia, refuseImages } from './media/post-media.js';
import { detailsOfDraft, refuseCharacters } from './networks/network-details.js';

/**
 * Schedule and approve: the queries behind `/api/drafts/:id/schedule` and `/api/posts`.
 *
 * Every change that can race the publisher is a conditional UPDATE on the post's status, the same way
 * the claim is (publisher.ts): a post moves only out of `scheduled` (or `failed`, for Move to drafts),
 * so a person's change and the worker's claim can never both win. The publishing engine itself is not
 * changed by any of this (docs/architecture.md, "Schedule and approve").
 */

type Reader = Database | TxDatabase;
const EXCERPT_CHARACTERS = 140;
export const PAGE_SIZE = 50;

/** The database's names for a post's state, in the words people see (docs/ui-copy.md). */
const STATE: Record<Exclude<PostStatus, 'canceled'>, PostState> = {
  scheduled: 'scheduled',
  publishing: 'posting',
  posted: 'posted',
  unconfirmed: 'checking',
  failed: 'failed',
  on_hold: 'on_hold',
};
/** Not posted yet: the Scheduled list. */
/** The Scheduled list: posts still on their way. Failed posts have their own list (`view=failed`). */
const WAITING: PostStatus[] = ['scheduled', 'publishing', 'unconfirmed', 'on_hold'];

const ownPost = (accountId: string, id: string) => and(eq(posts.id, id), eq(posts.accountId, accountId));

// Threads' generated UUID is written before preparing. Only a provider key can outlive a failed preparation.
const threadsPlaceholder = '^builtiz-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
export const threadsProviderKey = sql<boolean>`coalesce(${posts.postKey} !~ ${threadsPlaceholder}, false)`;

// Match Schedule's replacement rules: a failed or reconnected held destination can acquire a fresh delivery job.
export function threadsKeptDestination(status: PostStatus, connected: boolean): boolean {
  return status !== 'canceled' && status !== 'failed' && !(status === 'on_hold' && connected);
}


async function threadsAdditionBlocked(
  tx: TxDatabase,
  accountId: string,
  draftId: string,
  requested: readonly string[],
  retryConnected: readonly string[] = [],
): Promise<boolean> {
  if (requested.length === 0) return false;
  // A worker may claim a scheduled row without locking the draft. Lock all its Threads rows before deciding
  // whether a new account is safe, including ones whose preparation has not saved a provider key yet.
  const rows = await tx
    .select({
      socialAccountId: posts.socialAccountId,
      status: posts.status,
      providerKey: threadsProviderKey,
      canceledAt: posts.canceledAt,
      connected: sql<boolean>`exists (select 1 from ${socialAccounts} where ${socialAccounts.id} = ${posts.socialAccountId} and ${socialAccounts.status} = 'connected')`,
    })
    .from(posts)
    .where(and(eq(posts.draftId, draftId), eq(posts.accountId, accountId), eq(posts.network, 'threads')))
    .for('update');
  const inFlight = rows.filter((row) =>
    row.status === 'publishing' || row.status === 'unconfirmed' ||
    (row.providerKey && (
      row.status === 'scheduled' || row.status === 'canceled' || row.status === 'on_hold' ||
      (row.status === 'posted' && row.canceledAt !== null)
    ))
  );
  if (inFlight.length === 0) return false;
  const existing = new Set(rows.filter((row) => threadsKeptDestination(
    row.status, row.connected || (row.socialAccountId !== null && retryConnected.includes(row.socialAccountId))
  )).map((row) => row.socialAccountId));
  const original = new Set(inFlight.map((row) => row.socialAccountId));
  return requested.some((id) => !existing.has(id) && !original.has(id));
}

// Optimistic concurrency only. The owner check and scheduling rules still apply. xmin changes even
// when Undo brings an otherwise identical row back. Never expose the internal transaction ID.
// Use the same expression on the write so a restore or a competing edit cannot win between reads.
const restoreReview = sql<string | null>`case when posts.status = 'on_hold' and posts.problem = 'posting_paused'
  and posts.restored_at is not null and posts.social_account_id is not null and ${verifiedIfRestored}
  then encode(sha256(convert_to(concat_ws('|', posts.id, posts.account_id, posts.draft_id, posts.network,
    posts.social_account_id, extract(epoch from posts.publish_at), extract(epoch from posts.approved_at),
    extract(epoch from posts.restored_at), posts.xmin::text), 'UTF8')), 'hex') end`;

// These hints describe the read's snapshot. The worker still owns every claim, including its locks and retries.
const connectedOverdue = sql`${posts.status} = 'scheduled'
  and ${posts.socialAccountId} is not null
  and ${socialAccounts.accountId} = ${posts.accountId}
  and ${socialAccounts.network} = ${posts.network}
  and ${socialAccounts.status} = 'connected'
  and ${posts.problem} is null
  and ${posts.publishAt} <= now()
  and ${posts.publishAt} > now() - make_interval(hours => ${TOO_LATE_HOURS})
  and ${verifiedIfRestored}`;

// Match the unresolved-delivery and ordinary late-predecessor branches of laneDelay (publisher.ts).
// Every caller already names the owner. Compute that account's unresolved destinations as one uncorrelated
// set, so the database can reuse it across the rows of a list or calendar instead of scanning once per post.
const waitingForDeliveryFor = (accountId: string) => sql<boolean>`case when ${connectedOverdue}
  and (${posts.notBefore} is null or ${posts.notBefore} <= now())
  then (${posts.socialAccountId} in (
    select peer.social_account_id from posts peer
    where peer.account_id = ${accountId} and peer.social_account_id is not null
      and (peer.status in ('publishing', 'unconfirmed')
        or ((peer.status = 'failed' or (peer.status = 'on_hold' and peer.problem = 'posting_paused'))
          and not (${nothingCanStillPostFor(sql`peer.id`)})))
  ) or case when ${ordinaryOrderCandidate('posts', LATE_MINUTES, TOO_LATE_HOURS)}
    then exists (select 1 from posts peer
      where peer.account_id = ${accountId} and peer.social_account_id = ${posts.socialAccountId}
        and (peer.publish_at, peer.id) < (${posts.publishAt}, ${posts.id})
        and ${ordinaryLatePredecessor('peer', LATE_MINUTES, TOO_LATE_HOURS)}
        and (${posts.notBefore} is not null or ${ordinaryMomentReached('peer')}))
    else false end)
  else false end`;

// not_before also holds network limits, backoff and upload resumes. For a never-attempted connected post,
// a sweep timestamp plus a later moment after the overdue threshold identifies the late drain. Omit old
// slots and attempted rows whose delay may have another cause; never invent a new moment.
const assignedLaterSlot = sql<boolean>`case when ${connectedOverdue}
  and ${posts.attempts} = 0
  and ${posts.requeuedAt} >= ${posts.publishAt} + make_interval(mins => ${LATE_MINUTES})
  and ${posts.requeuedAt} <= now()
  and ${posts.notBefore} >= ${posts.requeuedAt}
  and ${posts.notBefore} > now()
  and ${posts.notBefore} < ${posts.publishAt} + make_interval(hours => ${TOO_LATE_HOURS})
  then true else false end`;

const columns = {
  restoreReview,
  id: posts.id,
  draftId: posts.draftId,
  title: drafts.title,
  text: posts.text,
  formatted: posts.formatted,
  status: posts.status,
  publishAt: posts.publishAt,
  notBefore: posts.notBefore,
  assignedLaterSlot,
  postedAt: posts.postedAt,
  url: posts.url,
  problem: posts.problem,
  socialAccountId: posts.socialAccountId,
  socialNetwork: socialAccounts.network,
  socialHandle: socialAccounts.handle,
  socialName: destinationDisplayName,
  socialStatus: socialAccounts.status,
  // The person's newest words for this post's network (its version, else the shared words) differ from the
  // approved ones: they have changes not in the post yet.
  changed: sql<boolean>`coalesce(${draftVersions.text}, ${draftTexts.text}, '') <> ${posts.text} or coalesce(${draftVersions.formatted}, ${draftTexts.formatted}, false) <> ${posts.formatted}`,
  scheduledBy: assistants.name,
  // Asked of the person because an earlier post here may still become this one (`Post.earlierMayPost`): the engine
  // sends nothing beside an upload an earlier post still holds (`earlierUpload`, network-router.ts), and that post
  // keeps the upload until it is settled.
  earlierMayPost: sql<boolean>`${posts.status} = 'unconfirmed' and ${posts.problem} = 'unclear' and exists (select 1 from posts earlier where earlier.draft_id = ${posts.draftId} and earlier.social_account_id = ${posts.socialAccountId} and earlier.id <> ${posts.id} and earlier.status in ('failed', 'canceled') and earlier.upload_session_url is not null)`,
};

type Row = {
  restoreReview: string | null;
  id: string;
  draftId: string;
  title: string;
  text: string;
  formatted: boolean;
  status: PostStatus;
  publishAt: Date;
  notBefore: Date | null;
  waitingForDelivery: boolean;
  assignedLaterSlot: boolean;
  postedAt: Date | null;
  url: string | null;
  problem: string | null;
  socialAccountId: string | null;
  socialNetwork: SocialNetwork | null;
  socialHandle: string | null;
  socialName: string | null;
  socialStatus: SocialAccountStatus | null;
  changed: boolean;
  scheduledBy: string | null;
  earlierMayPost: boolean;
};

function toPost(row: Row): Post {
  return {
    id: row.id,
    ...(row.restoreReview ? { restoreReview: row.restoreReview } : {}),
    draftId: row.draftId,
    title: row.title,
    text: row.text,
    formatted: row.formatted,
    state: STATE[row.status as Exclude<PostStatus, 'canceled'>],
    publishAt: row.publishAt.toISOString(),
    ...(row.waitingForDelivery ? { waitingForDelivery: true as const } : {}),
    ...(row.assignedLaterSlot && row.notBefore ? { rescheduledFor: row.notBefore.toISOString() } : {}),
    postedAt: row.postedAt?.toISOString() ?? null,
    network: row.socialNetwork ?? 'test',
    socialAccount:
      row.socialAccountId && row.socialNetwork && row.socialStatus
        ? { id: row.socialAccountId, network: row.socialNetwork, handle: row.socialHandle ?? '', name: row.socialName ?? '', state: row.socialStatus }
        : null,
    url: row.url,
    // Only our own codes are answered. A waiting note that no longer applies (a limit that has passed) is not one.
    problem: (POST_PROBLEMS as readonly string[]).includes(row.problem ?? '') && row.status !== 'posted' ? (row.problem as PostProblem) : null,
    changed: row.changed,
    scheduledBy: row.scheduledBy,
    ...(row.earlierMayPost ? { earlierMayPost: true as const } : {}),
  };
}

function selectPosts(db: Reader, accountId: string) {
  return db
    .select({ ...columns, waitingForDelivery: waitingForDeliveryFor(accountId) })
    .from(posts)
    .innerJoin(drafts, eq(drafts.id, posts.draftId))
    .leftJoin(socialAccounts, and(eq(socialAccounts.id, posts.socialAccountId), eq(socialAccounts.accountId, posts.accountId), eq(socialAccounts.network, posts.network)))
    .leftJoin(assistants, eq(assistants.id, posts.assistantId))
    .leftJoin(draftTexts, and(eq(draftTexts.draftId, posts.draftId), eq(draftTexts.networkFamily, 'short')))
    .leftJoin(draftVersions, and(eq(draftVersions.draftId, posts.draftId), eq(draftVersions.network, posts.network)));
}

/** One post of the account that is not canceled. A canceled one answers "not found", as a missing one does. */
export async function readPost(db: Reader, accountId: string, id: string): Promise<Post | undefined> {
  const [row] = await selectPosts(db, accountId).where(and(ownPost(accountId, id), inArray(posts.status, [...LIVE_POST_STATUSES])));
  return row ? (await withMedia(db, [toPost(row)]))[0] : undefined;
}

/** A confirmed delivery. Mastodon status IDs are local to the publishing account's server. */
export async function readPostForEngagement(db: Reader, accountId: string, id: string) {
  const [row] = await db.select({
    network: posts.network, externalId: posts.externalId,
    serverUrl: socialAccounts.serverUrl, networkAccountId: socialAccounts.networkAccountId, handle: socialAccounts.handle,
  }).from(posts)
    .leftJoin(socialAccounts, and(eq(socialAccounts.id, posts.socialAccountId), eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, posts.network)))
    .where(and(ownPost(accountId, id), inArray(posts.network, ['bluesky', 'mastodon']), eq(posts.status, 'posted'), isNotNull(posts.postedAt)));
  return row;
}

/**
 * Adds each post's images, and counts a change of the draft's images as "changed", as a change of its words is.
 * A few reads for the whole list, however long it is.
 */
async function withMedia<T extends Pick<Post, 'id' | 'draftId' | 'network' | 'changed'>>(db: Reader, list: T[]): Promise<Array<T & { media: AttachedMedia[] }>> {
  const found = await mediaOfPosts(db, list);
  return list.map((post) => ({ ...post, media: found.get(post.id)?.media ?? [], changed: post.changed || (found.get(post.id)?.changed ?? false) }));
}

/** The draft's posts that are not canceled, one per social account (and one on the test network), oldest first. */
export async function readPostsOfDraft(db: Reader, accountId: string, draftId: string): Promise<Post[]> {
  const rows = await selectPosts(db, accountId)
    .where(and(eq(posts.draftId, draftId), eq(posts.accountId, accountId), inArray(posts.status, [...LIVE_POST_STATUSES])))
    .orderBy(asc(posts.createdAt), asc(posts.id));
  return withMedia(db, rows.map(toPost));
}

/**
 * A draft's words for one network: its version for that network, else the shared words; and whether the person used
 * Bold or Italic in those words (`formatted`, copied to the post with them).
 */
async function wordsOf(db: Reader, draftId: string): Promise<{ words: (network: PostNetwork) => string; formatted: (network: PostNetwork) => boolean }> {
  const [shared] = await db.select({ text: draftTexts.text, formatted: draftTexts.formatted }).from(draftTexts).where(and(eq(draftTexts.draftId, draftId), eq(draftTexts.networkFamily, 'short')));
  const versions = await db.select({ network: draftVersions.network, text: draftVersions.text, formatted: draftVersions.formatted }).from(draftVersions).where(eq(draftVersions.draftId, draftId));
  const of = (network: PostNetwork) => versions.find((version) => version.network === network) ?? shared;
  return { words: (network) => of(network)?.text ?? '', formatted: (network) => of(network)?.formatted ?? false };
}

/** A chosen social account that cannot take a post, said for the one id sent or for a list. */
export const notConnected = (sent: number): string => (sent > 1 ? 'One of those social accounts is not connected.' : 'That social account is not connected.');

/**
 * Locks the draft a post comes from, before the post's own row: every change to a draft's posts takes the draft
 * first (Schedule, Move to drafts, Update post), so they take turns in one order, and a save of the draft (which
 * updates its row) waits until this transaction has read the words it copies.
 */
async function lockDraftOf(tx: TxDatabase, accountId: string, postId: string): Promise<{ id: string; revision: number } | undefined> {
  const [post] = await tx.select({ draftId: posts.draftId }).from(posts).where(ownPost(accountId, postId));
  if (!post) return undefined;
  const [draft] = await tx
    .select({ id: drafts.id, revision: drafts.revision })
    .from(drafts)
    .where(and(eq(drafts.id, post.draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)))
    .for('update');
  return draft;
}

/** Thrown inside a transaction to undo everything it wrote, then answered as `result`. */
class Undone<T> extends Error {
  constructor(readonly result: T) {
    super('undone');
  }
}
async function undoneAs<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Undone) return error.result as T;
    throw error;
  }
}

/** Why a time cannot be used, as a sentence, or undefined when it can. Times are judged by the API's clock. */
export function refuseTime(publishAt: Date, now = Date.now()): string | undefined {
  if (publishAt.getTime() < now + SCHEDULE_EARLIEST_SECONDS * 1000) return 'That time has passed. Choose a later time.';
  if (publishAt.getTime() > now + SCHEDULE_LATEST_DAYS * 86_400_000) return 'Choose a time within a year from now.';
  return undefined;
}

/**
 * Why words cannot be posted on a network, as a sentence, or undefined when they can. The count is the network's own
 * (packages/connectors, rules); `textMax` is the account's own limit where it has one (a Mastodon server's).
 * `images`: how many images the post goes out with on that network.
 */
/** A network's details as the post keeps them: only a network that asks for some sets the column. */
/**
 * TikTok's choices and its declaration are shown only on the post in Builtiz, and pressing Schedule there is the
 * person's consent (TikTok's Content Sharing Guidelines): any other way to schedule a TikTok post is refused.
 */
const TIKTOK_ELSEWHERE: Required<Refusal> = {
  reason: "Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown.",
  more: 'Open the post in Builtiz and schedule it there.',
};

/** A TikTok post changed after the person agreed to it is agreed again: it goes back to drafts and is scheduled anew. */
const TIKTOK_CHANGED: Required<Refusal> = {
  reason: "Builtiz can't change a scheduled TikTok post: TikTok asks you to agree to what it posts.",
  more: 'Unschedule it, change it, then schedule it again.',
};

function detailsToCopy(chosen: { details: Record<string, unknown> | null } | { refusal: unknown }): { networkDetails?: Record<string, unknown> } {
  return 'details' in chosen && chosen.details ? { networkDetails: chosen.details } : {};
}

export function refuseText(text: string, network: PostNetwork = 'test', textMax?: number | null, images = 0, formatted = false): string | undefined {
  // Images and no words is a post; no words and no images is nothing to post.
  if (text.trim() === '') return images > 0 ? undefined : 'Write something first.';
  const extra = linksOver(network, text);
  if (extra > 0) return extra === 1 ? `Remove 1 link to post this on ${RULES[network].name}.` : `Remove ${extra} links to post this on ${RULES[network].name}.`;
  const tags = tagsOver(network, text);
  if (tags) {
    const extra = tags.count - tags.max;
    const on = RULES[network].name;
    if (tags.kind === 'tags') return extra === 1 ? `Remove 1 tag to post this on ${on}.` : `Remove ${extra} tags to post this on ${on}.`;
    return extra === 1 ? `Remove 1 @name to post this on ${on}.` : `Remove ${extra} @names to post this on ${on}.`;
  }
  const over = overLimit(network, text, textMax, formatted);
  if (over > 0 && network === 'test') return over === 1 ? 'Cut 1 character to post this.' : `Cut ${over} characters to post this.`;
  if (over > 0) return over === 1 ? `Cut 1 character to post this on ${RULES[network].name}.` : `Cut ${over} characters to post this on ${RULES[network].name}.`;
  return undefined;
}

/**
 * A network that takes one account per post (X bars the same words on several accounts): two of its accounts for one
 * draft are refused. Undefined when every network has at most one, or takes several.
 */
export function refuseTwoOnOne(places: ReadonlyArray<{ id: string; network: SocialNetwork }>): Required<Refusal> | undefined {
  for (const network of new Set(places.map((place) => place.network))) {
    if (!RULES[network].onePerPost) continue;
    if (new Set(places.filter((place) => place.network === network).map((place) => place.id)).size > 1) {
      return { reason: `${RULES[network].name} takes one account per post.`, more: `Choose one ${RULES[network].name} account.` };
    }
  }
  return undefined;
}

export type ScheduleResult =
  /**
   * At least one new post was written. `posts`: every live post of the draft. `written`: the ids of the posts this
   * press wrote, the only ones its Undo may move back. `leftOut`: chosen accounts whose network's count was full;
   * nothing was written for them, and they stay chosen.
   */
  | { kind: 'created'; posts: Post[]; written: string[]; leftOut: ScheduleLeftOut[] }
  /**
   * Every chosen place already has a live post: Schedule was pressed twice, or in two tabs. Or the rest of them were
   * full (`leftOut`) and at least one chosen place has its live post: a second press after one left an account out.
   */
  | { kind: 'existing'; posts: Post[]; leftOut?: ScheduleLeftOut[] }
  | { kind: 'not_found' }
  | { kind: 'changed_elsewhere'; restoreReviewRequired?: true; retryReviewRequired?: true }
  /** A chosen place's post failed, but a send whose reply was lost could still be recorded as posted for a while. */
  | { kind: 'not_yet' }
  /** `more`: what to do, said after "Nothing was scheduled." */
  | { kind: 'refused'; reason: string; outcome?: string | undefined; more?: string | undefined };

/**
 * The sentence for a Schedule that wrote nothing, said the same way by the route, Approve all and an assistant's
 * tools. `nothing` is the outcome sentence ("Nothing was scheduled." or "Nothing was posted.").
 */
export function scheduleRefusal(result: Exclude<ScheduleResult, { kind: 'created' | 'existing' }>, nothing: string): string {
  switch (result.kind) {
    case 'not_found':
      return `Builtiz couldn't find this draft. It may have been deleted. ${nothing}`;
    case 'changed_elsewhere':
      if (result.retryReviewRequired) return `This post changed. ${nothing === 'Nothing was posted.' ? 'Nothing new was posted.' : nothing} Check the post before trying again.`;
      if (result.restoreReviewRequired) return 'Nothing new was scheduled. Open the restored post and check its social account before approving it again.';
      return `This draft changed somewhere else after you opened it. ${nothing} Read the draft again, then schedule it.`;
    case 'not_yet':
      return `The earlier post may still appear. Nothing new was sent or scheduled. Check your social account again in ${LATE_SUCCESS_MINUTES} minutes.`;
    case 'refused':
      return refusalSentence(result, nothing);
  }
}

/**
 * Where Schedule sends a draft. `socialAccountIds`: those social accounts (each connected, or needing a
 * reconnect: its post then waits on hold). `null`: the test network, refused once a social account could take
 * the post, so a screen that still says "test network" never sends a post somewhere it did not name. Left out
 * (a caller that names nothing): the oldest connected social account, else the oldest that needs reconnecting,
 * else the test network.
 */
export type ScheduleTargets = string[] | null | undefined;

/**
 * Pressing Schedule: the approval. In one transaction the draft's row is locked (so two tabs pressing at once
 * take turns), and for each chosen place that has no live post a post is written with that network's words
 * (its version, else the shared words) and the chosen time, with its publish job in that social account's
 * lane. A place that already has a live post keeps it as it is, so pressing twice, in two tabs, or with one
 * more account ("Add to this post") never makes a second post for a place. All or nothing: if one network's
 * words do not fit, the answer names it and nothing is written. The partial unique index
 * `posts_draft_live_idx` is the backstop: one live post per draft and social account.
 *
 * Schedule again: when a chosen place's post failed or is on hold, the same press sets that post aside
 * (canceled, by the same rule as Move to drafts: only once nothing can still turn it into "posted") and writes
 * the new one.
 */
export async function schedule(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  draftId: string,
  /** `publishAt: 'now'` is Post now: the post waits `POST_NOW_SECONDS`, so the person can still undo it. */
  input: {
    revision: number;
    publishAt: Date | 'now';
    socialAccountIds?: string[] | null;
    /** Versions of the paused posts the person actually saw for the chosen destinations. */
    restoreReviews?: readonly string[];
    /** The delivery shown before the person pressed Try again. */
    retryReview?: RetryReview;
    /** A general browser or batch approval cannot replace a failed delivery it did not review. */
    requireFailedReview?: boolean;
    /** Every failed delivery shown for the selected destinations in the general approval. */
    failedReviews?: readonly RetryReview[];
    /** Give a missed post a new time only if this exact connection hold still stands. */
    missed?: { id: string; publishAt: Date; problem: MissedHold };
    /**
     * The networks whose own declaration the person saw on Builtiz's Schedule dialog before pressing (TikTok's).
     * Only the composer's dialog sends it; every other way to schedule leaves it out, so TikTok is refused there.
     */
    consent?: readonly SocialNetwork[];
  },
  /** A network's own check before Schedule (an allowance, a daily cap). Left out: no network checks. */
  check?: CheckPlace,
  /** Scheduled by an AI assistant after the person's yes in the chat (assistant-posting.ts). Left out: the person. */
  by?: ScheduledBy,
  /** The read before a post failed as not found is replaced (read-before-new-post.ts). Left out: no read. */
  readFirst?: ReadFirst,
): Promise<ScheduleResult> {
  const { missed, retryReview, failedReviews } = input;
  const retryChanged = { kind: 'changed_elsewhere', retryReviewRequired: true } as const;
  // This guard is for a single, explicit destination. A row retry cannot choose another place.
  if (retryReview && (missed ||
    !(retryReview.state === 'failed' || retryReview.state === 'on_hold') ||
    (retryReview.socialAccountId === null
      ? input.socialAccountIds !== null || retryReview.network !== 'test'
      : input.socialAccountIds?.length !== 1 || input.socialAccountIds[0] !== retryReview.socialAccountId || retryReview.network === 'test')
  )) return retryChanged;
  const matchesReview = (review: RetryReview) => and(
    ownPost(accountId, review.postId),
    eq(posts.draftId, draftId),
    review.socialAccountId === null ? isNull(posts.socialAccountId) : eq(posts.socialAccountId, review.socialAccountId),
    eq(posts.network, review.network === 'test' ? 'fake' : review.network),
    eq(posts.status, review.state as 'failed' | 'on_hold'),
    review.problem === null ? isNull(posts.problem) : eq(posts.problem, review.problem),
    sql`date_trunc('milliseconds', ${posts.publishAt}) = ${review.publishAt}::timestamptz`,
  );
  const sameRetry = retryReview && matchesReview(retryReview);
  const failedByDestination = new Map(failedReviews?.map((review) => [review.socialAccountId, { review, predicate: matchesReview(review) }]));
  if (failedReviews && (missed || retryReview || by || failedReviews.length !== failedByDestination.size ||
      new Set(failedReviews.map(review => review.postId)).size !== failedReviews.length ||
      failedReviews.some(review => review.state !== 'failed' || (review.socialAccountId === null) !== (review.network === 'test')))) return retryChanged;
  // Refuse stale reviews before asking a provider to check an earlier delivery.
  if (sameRetry && !(await db.select({ id: posts.id }).from(posts).where(sameRetry))[0]) return retryChanged;
  for (const { predicate } of failedByDestination.values()) {
    if (!(await db.select({ id: posts.id }).from(posts).where(predicate))[0]) return retryChanged;
  }
  // A failed-post lookup can change the row. Recovery must never touch a newer failed attempt.
  if (missed && (input.socialAccountIds?.length !== 1 || input.publishAt === 'now' || !isMissedHold(missed.problem))) return { kind: 'changed_elsewhere' };
  // The API permits an omitted destination and then chooses the default account. Resolve that same account before
  // the provider read, or a canceled Threads key can miss its bounded settlement and block fallback forever.
  let checkedDefaultId: string | null | undefined;
  let readSocialAccountIds = input.socialAccountIds;
  if (readFirst && input.socialAccountIds === undefined) {
    const defaultPlace = await defaultFor(db, accountId);
    checkedDefaultId = defaultPlace?.id ?? null;
    readSocialAccountIds = defaultPlace ? [defaultPlace.id] : undefined;
  }
  const read = missed ? undefined : await readFirst?.(db, accountId, { draftId, socialAccountIds: readSocialAccountIds });
  if (read && 'refusal' in read) {
    // A read can leave an earlier post unresolved. In Post now's refusal, describe only this attempt.
    const outcome = by === undefined && input.publishAt === 'now' && read.refusal.outcome === undefined
      ? { outcome: 'Nothing new was posted.' }
      : {};
    return { kind: 'refused', ...read.refusal, ...outcome };
  }
  // The posts this press wrote, for the event sent once the press has committed.
  let scheduled: ScheduledPost[] = [];
  const result = await undoneAs(() =>
    inTransaction(db, async ({ db: tx, executor }): Promise<ScheduleResult> => {
      if (!(await mayPublish(tx, accountId))) return deletionRefusal;
      scheduled = [];
      const [draft] = await tx
        .select({ id: drafts.id, revision: drafts.revision })
        .from(drafts)
        .where(and(eq(drafts.id, draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)))
        .for('update', { of: drafts });
      if (!draft) return { kind: 'not_found' };
      // The places, each a social account, or null for the test network.
      let places: Array<SocialAccountRow | null>;
      if (input.socialAccountIds === undefined) {
        const defaultPlace = (await defaultFor(tx, accountId)) ?? null;
        if (checkedDefaultId !== undefined && (defaultPlace?.id ?? null) !== checkedDefaultId) {
          return { kind: 'refused', reason: 'Your social accounts changed.', more: 'Check where this post goes, then try again.' };
        }
        places = [defaultPlace];
      } else if (input.socialAccountIds === null) {
        if (await defaultFor(tx, accountId)) return { kind: 'refused', reason: 'Your social accounts changed.', more: 'Check where this post goes, then try again.' };
        places = [null];
      } else {
        places = [];
        const ids = [...new Set(input.socialAccountIds)];
        for (const id of ids) {
          const place = await readForNewPost(tx, accountId, id);
          if (missed && place?.status !== 'connected') return { kind: 'changed_elsewhere' };
          if (!place) return { kind: 'refused', reason: notConnected(ids.length) };
          places.push(place);
        }
      }
      // A Threads container belongs to the account that created it. Keep the already chosen destinations,
      // but do not introduce a new Threads account while the original account's delivery is unresolved.
      if (await threadsAdditionBlocked(tx, accountId, draftId, places.flatMap((place) =>
        place?.network === 'threads' ? [place.id] : []
      ), places.flatMap((place) => place?.status === 'connected' ? [place.id] : []))) {
        return {
          kind: 'refused',
          reason: 'Builtiz has already started posting this.',
          more: 'Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
        };
      }
      const live = await readPostsOfDraft(tx, accountId, draftId);
      const postOf = (place: (typeof places)[number]) => live.find((post) => (post.socialAccount?.id ?? null) === (place?.id ?? null));
      // The revision protects the draft's words, not the held post. Check before the ordinary
      // create/retry paths, then repeat the predicate in the write in case a hold changed meanwhile.
      const place = places[0];
      const sameHold = missed && place ? and(
        ownPost(accountId, missed.id),
        eq(posts.draftId, draftId),
        eq(posts.socialAccountId, place.id),
        eq(posts.network, place.network),
        eq(posts.status, 'on_hold'),
        eq(posts.problem, missed.problem),
        sql`date_trunc('milliseconds', ${posts.publishAt}) = ${missed.publishAt.toISOString()}::timestamptz`,
        sql`${posts.publishAt} <= now()`,
      ) : undefined;
      if (missed) {
        if (!place || !sameHold || postOf(place)?.id !== missed.id) return { kind: 'changed_elsewhere' };
        const [held] = await tx.select({ id: posts.id }).from(posts).where(sameHold);
        if (!held) return { kind: 'changed_elsewhere' };
      }
      if (retryReview) {
        if (!sameRetry || place?.network !== (retryReview.network === 'test' ? undefined : retryReview.network) ||
            postOf(place ?? null)?.id !== retryReview.postId) return retryChanged;
        const [reviewed] = await tx.select({ id: posts.id }).from(posts).where(sameRetry);
        if (!reviewed) return retryChanged;
      }
      const paused = places.flatMap((target) => {
        const post = postOf(target);
        return post?.state === 'on_hold' && post.problem === 'posting_paused' ? [post] : [];
      });
      const reviews = input.restoreReviews ?? [];
      // Bulk approval supplies no reviews. Keep the assistant's more specific refusal in beforeWrite.
      if (!by && (reviews.length !== paused.length || paused.some(post => !post.restoreReview || !reviews.includes(post.restoreReview)))) {
        return { kind: 'changed_elsewhere', restoreReviewRequired: true };
      }
      // A post on hold is replaced only once its account can post again (a retry). While the account still needs
      // reconnecting it keeps its time, and the reconnect schedules it (social-accounts.ts, `saveConnection`).
      const due = places.filter((place) => {
        const post = postOf(place);
        return !post || post.state === 'failed' || (post.state === 'on_hold' && place?.status === 'connected');
      });
      if ((failedReviews !== undefined || input.requireFailedReview) && !retryReview) {
        const failed = due.flatMap((place) => {
          const post = postOf(place);
          return post?.state === 'failed' ? [post] : [];
        });
        if (failed.length !== failedByDestination.size) return retryChanged;
        for (const post of failed) {
          const reviewed = failedByDestination.get(post.socialAccount?.id ?? null);
          if (!reviewed || reviewed.review.postId !== post.id ||
              !(await tx.select({ id: posts.id }).from(posts).where(reviewed.predicate))[0]) return retryChanged;
        }
      }
      if (due.length === 0) return retryReview ? retryChanged : { kind: 'existing', posts: live };
      if (draft.revision !== input.revision) return { kind: 'changed_elsewhere' };
      // After the shared deletion check and the draft lock, an assistant locks the account for its daily limit.
      // This second lock (FOR NO KEY UPDATE) is compatible with other shared deletion checks.
      if (by) {
        const refusal = await by.beforeWrite(tx);
        if (refusal) return { kind: 'refused', ...refusal };
      }
      // One account per post on a network that asks for it (X), counting the accounts that already have a post.
      const twice = refuseTwoOnOne([
        ...places.filter((place) => place !== null),
        ...live.flatMap((post) => (post.socialAccount && post.state !== 'failed' ? [{ id: post.socialAccount.id, network: post.socialAccount.network }] : [])),
      ]);
      if (twice) return { kind: 'refused', ...twice };
      const { words, formatted } = await wordsOf(tx, draftId);
      const images = await imagesOfDraft(tx, draftId);
      const details = await detailsOfDraft(tx, draftId);
      for (const place of due) {
        // TikTok first: any other way in is refused before it is told what to fix or choose.
        if (place?.network === 'tiktok' && !input.consent?.includes('tiktok')) return { kind: 'refused', ...TIKTOK_ELSEWHERE };
        // The draft's images for this network, by the rules the composer shows: a network that cannot take them
        // is refused in words, never posted with the images quietly left off.
        const pictured = images(place?.network ?? 'test', words(place?.network ?? 'test'));
        const reason = refuseText(words(place?.network ?? 'test'), place?.network ?? 'test', place?.textMax, 'images' in pictured ? pictured.images.length : 0, formatted(place?.network ?? 'test'));
        if (reason) return { kind: 'refused', reason };
        if ('refusal' in pictured) return { kind: 'refused', ...pictured.refusal };
        const characters = refuseCharacters(place?.network ?? 'test', words(place?.network ?? 'test'));
        if (characters) return { kind: 'refused', reason: characters };
        const chosen = details(place?.network ?? 'test', place?.id);
        if ('refusal' in chosen) return { kind: 'refused', ...chosen.refusal };
      }
      if (input.publishAt !== 'now') {
        const reason = refuseTime(input.publishAt);
        if (reason) return { kind: 'refused', reason };
      }
      // A network that counts an account's posts (X's allowance and daily cap) says whether this one fits, under a
      // lock on the account, so two drafts pressed at once cannot both take the last one. A full account is left
      // out and the others still go, as the check before the press shows it; only a press where nothing fits is
      // refused. Left out here too: an account the screen showed as fitting a moment before (a press just after
      // typing, a Calendar drop, Post now on a day that filled up).
      const leftOut: ScheduleLeftOut[] = [];
      let firstRefusal: Refusal | null = null;
      // The account's zone, read once for every place this press leaves out.
      let zone: Promise<string | null> | undefined;
      const zoneOnce = () => (zone ??= zoneOf(tx, accountId));
      const waitSeconds = by?.postNowSeconds ?? POST_NOW_SECONDS;
      // Every multi-account press takes count locks in the same destination order, after the plan's lock
      // (held by the checker), so opposite selections cannot deadlock. Keep the chosen order for counts,
      // partial success and the writes below. The destination rows are already held shared.
      // Post now also takes these locks for a single account before reading the clock, so a wait never
      // changes the day or month counted or shortens the Undo window.
      if (check && (input.publishAt === 'now' || due.length > 1)) {
        const lockOrder = due.filter((place) => place !== null).sort((a, b) => a.id.localeCompare(b.id));
        for (const place of lockOrder) {
          await check(tx, { place, text: '', publishAt: new Date(), draftId, lock: 'only' });
        }
      }
      // Post now: 15 seconds by the database clock, the clock the claim reads: never the server's, which could put a
      // press at a month's edge in one month for the count and the next for the post. Every account's post takes this
      // one time, so one press is one time.
      const postNowAt = async () => new Date(((await tx.execute(sql`select date_trunc('milliseconds', clock_timestamp()) + make_interval(secs => ${waitSeconds}) as at`)).rows as Array<{ at: string | Date }>)[0]!.at);
      const publishAt = input.publishAt === 'now' ? await postNowAt() : input.publishAt;
      if (check) {
        // The places this press already let through, not written yet: a plan's monthly count includes them.
        const earlier: SocialNetwork[] = [];
        for (const place of [...due]) {
          if (!place) continue;
          // The images it goes with there, as the press will write them: X counts a post with images as one with a link.
          const pictured = images(place.network, words(place.network));
          const answer = await check(tx, { place, text: words(place.network), imageCount: 'images' in pictured ? pictured.images.length : 0, publishAt, draftId, lock: true, earlier });
          if (answer.kind !== 'left_out') {
            earlier.push(place.network);
            continue;
          }
          // Another network in the same press: used-up posts with links are fixed by a version of its own without the link.
          const withOthers = places.some((other) => other !== null && other.network !== place.network);
          const refusal = leftOutReason(place.network, answer, input.publishAt === 'now', withOthers, { timeZone: await zoneOnce() });
          firstRefusal ??= refusal;
          leftOut.push({ socialAccountId: place.id, problem: answer.problem, until: answer.until?.toISOString() ?? null, ...(answer.from ? { from: answer.from.toISOString() } : {}), ...(answer.firstWeekPerDay ? { firstWeekPerDay: answer.firstWeekPerDay } : {}), ...(answer.planCount ? { planCount: true } : {}), ...(answer.images ? { images: answer.images } : {}), reason: `${refusal.reason} ${refusal.more}` });
          due.splice(due.indexOf(place), 1);
        }
        if (due.length === 0 && firstRefusal) {
          // Pressed again (a lost answer, a second tab) after a press that left this account out: what is there
          // stands, and the account is named again. A press that sent only full accounts is refused.
          const stands = places.some((place) => {
            const post = place && !leftOut.some((left) => left.socialAccountId === place.id) ? postOf(place) : undefined;
            return post !== undefined && post.state !== 'failed';
          });
          return stands ? { kind: 'existing', posts: live, leftOut } : { kind: 'refused', ...firstRefusal };
        }
      }
      const written: string[] = [];
      for (const place of due) {
        const earlier = postOf(place);
        if (earlier) {
          const reviewed = earlier.problem === 'posting_paused' && earlier.state === 'on_hold';
          const stillReviewed = reviewed
            ? sql`${restoreReview} = ${by ? '' : earlier.restoreReview ?? ''}`
            : sql`${posts.problem} is distinct from 'posting_paused' and ${verifiedIfRestored}`;
          const failedReview = failedByDestination.get(place?.id ?? null)?.predicate;
          const reviewedState = (failedReviews !== undefined || input.requireFailedReview) && !retryReview
            ? failedReview ?? eq(posts.status, 'on_hold')
            : inArray(posts.status, ['failed', 'on_hold']);
          const setAside = await tx
            .update(posts)
            .set({ status: 'canceled', canceledAt: sql`now()` })
            .where(and(ownPost(accountId, earlier.id), sameHold, sameRetry, stillReviewed,
              reviewedState, nothingCanStillPost, readOrNotNeeded(read?.absent)))
            .returning({ id: posts.id });
          // Nothing of this press is kept: the posts set aside before this one come back as they were.
          if (setAside.length === 0 && reviewed) throw new Undone<ScheduleResult>({ kind: 'changed_elsewhere', restoreReviewRequired: true });
          if (setAside.length === 0 && sameRetry && !(await tx.select({ id: posts.id }).from(posts).where(sameRetry))[0]) {
            throw new Undone<ScheduleResult>(retryChanged);
          }
          if (setAside.length === 0 && failedReview && !(await tx.select({ id: posts.id }).from(posts).where(failedReview))[0]) {
            throw new Undone<ScheduleResult>(retryChanged);
          }
          if (setAside.length === 0 && !failedReview && (failedReviews !== undefined || input.requireFailedReview) && !retryReview &&
              (await tx.select({ id: posts.id }).from(posts).where(and(ownPost(accountId, earlier.id), eq(posts.status, 'failed'))))[0]) {
            throw new Undone<ScheduleResult>(retryChanged);
          }
          if (setAside.length === 0) throw new Undone<ScheduleResult>({ kind: missed ? 'changed_elsewhere' : 'not_yet' });
        }
        // A social account that needs reconnecting takes the post on hold: it posts at its time once the person
        // reconnects, and has no job until then.
        const waits = place !== null && place.status !== 'connected';
        const hold = waits ? { status: 'on_hold' as const, problem: place.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting' } : {};
        const [row] = await tx
          .insert(posts)
          .values({ accountId, draftId, text: words(place?.network ?? 'test'), formatted: formatted(place?.network ?? 'test'), publishAt, ...(place ? { socialAccountId: place.id, network: place.network } : {}), ...hold, ...(by ? { assistantId: by.assistantId } : {}), ...detailsToCopy(details(place?.network ?? 'test')) })
          .returning({ id: posts.id, publishAt: posts.publishAt, approvedAt: posts.approvedAt });
        if (!row) throw new Error('Insert returned no row.');
        // The images are approved with the words: copied now, as `text` is.
        const pictured = images(place?.network ?? 'test', words(place?.network ?? 'test'));
        if ('images' in pictured) await copyToPost(tx, accountId, row.id, pictured.images);
        written.push(row.id);
        scheduled.push({ id: row.id, network: place?.network ?? null, publishAt: row.publishAt, approvedAt: row.approvedAt, assistantId: by?.assistantId ?? null, ...(waits ? { heldFor: hold.problem as 'needs_reconnecting' | 'account_cannot_post' } : {}) });
        if (!waits) await queue.schedulePublish(row.id, laneOf({ socialAccountId: place?.id ?? null, accountId }), row.publishAt, executor);
      }
      // The draft answers the accounts it was scheduled on as chosen, also for a caller that never chose them
      // (drafts.ts, `chooseSocialAccounts`). Added after any already chosen, in the order sent; none is removed.
      const chosen = places.filter((place) => place !== null);
      if (chosen.length > 0) {
        await tx
          .insert(draftSocialAccounts)
          .values(chosen.map((place, index) => ({ draftId, socialAccountId: place.id, createdAt: sql`now() + make_interval(secs => ${index / 1000})` })))
          .onConflictDoNothing();
      }
      const all = await readPostsOfDraft(tx, accountId, draftId);
      // The assistant's record of what it did, in the same transaction: the daily limit counts it.
      if (by) await by.afterWrite(tx, all.filter((post) => written.includes(post.id)), leftOut);
      return { kind: 'created', posts: all, written, leftOut };
    }),
  );
  if (result.kind === 'created') reportScheduled(db, accountId, scheduled, input.publishAt === 'now');
  return result;
}

/**
 * Schedule by an AI assistant: the same approval, with the assistant's rules inside the same transaction. The
 * account's deletion check comes before the draft lock, then `beforeWrite` checks the daily limit, then the posts are
 * written with `assistant_id`, then `afterWrite` gets only the posts this call wrote. Post now waits
 * `postNowSeconds` instead of `POST_NOW_SECONDS`.
 */
export interface ScheduledBy {
  assistantId: string;
  postNowSeconds: number;
  beforeWrite(tx: TxDatabase): Promise<Refusal | undefined>;
  afterWrite(tx: TxDatabase, written: Post[], leftOut: ScheduleLeftOut[]): Promise<void>;
}

/**
 * Before Schedule, without changing anything: what a network that counts an account's posts (X) says of each chosen
 * account, for the words given. An account that is not the person's, or is disconnected, is left out of the answer.
 */
export async function checkPlaces(
  db: Database,
  accountId: string,
  draftId: string,
  places: Array<{ socialAccountId: string; text: string; imageCount?: number }>,
  publishAt: Date,
  check: CheckPlace,
): Promise<{ kind: 'done'; places: PlaceCheck[] } | { kind: 'not_found' }> {
  return inTransaction(db, async ({ db: tx }) => {
    const [draft] = await tx.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.id, draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)));
    if (!draft) return { kind: 'not_found' };
    const answers: PlaceCheck[] = [];
    // As Schedule counts them: the places before this one that fit and would get a new post count toward a plan's
    // month. A place where the draft already has its post adds nothing: that post is read from the table.
    const earlier: SocialNetwork[] = [];
    const live = await readPostsOfDraft(tx, accountId, draftId);
    // The images the screen shows going there, as it sends the words; else the draft's saved ones, as Schedule reads them.
    const images = await imagesOfDraft(tx, draftId);
    for (const { socialAccountId, text, imageCount } of places) {
      const place = await readForNewPost(tx, accountId, socialAccountId);
      if (!place) continue;
      const pictured = images(place.network, text);
      const answer = await check(tx, { place, text, imageCount: imageCount ?? ('images' in pictured ? pictured.images.length : 0), publishAt, draftId, lock: false, earlier });
      const post = live.find((one) => one.socialAccount?.id === place.id);
      const adds = !post || post.state === 'failed' || (post.state === 'on_hold' && place.status === 'connected');
      if (answer.kind === 'fits' && adds) earlier.push(place.network);
      answers.push({
        socialAccountId,
        leftOut: answer.kind === 'left_out' ? { problem: answer.problem, until: answer.until?.toISOString() ?? null, ...(answer.from ? { from: answer.from.toISOString() } : {}), ...(answer.firstWeekPerDay ? { firstWeekPerDay: answer.firstWeekPerDay } : {}), ...(answer.planCount ? { planCount: true } : {}), ...(answer.images ? { images: answer.images } : {}) } : null,
        uses: answer.kind === 'fits' ? (answer.uses ?? null) : null,
        ...(answer.kind === 'fits' && answer.planUses ? { planUses: answer.planUses } : {}),
        ...(answer.kind === 'fits' && answer.monthUntil ? { monthUntil: answer.monthUntil.toISOString() } : {}),
      });
    }
    return { kind: 'done', places: answers };
  });
}

export type ChangeResult = { kind: 'done'; post: Post } | { kind: 'not_found' } | { kind: 'too_late'; post: Post } | ({ kind: 'refused' } & Refusal);
/**
 * Posts on hold because the plan did not cover them, each with the end of its plan month (`Post.planUntil`), so the
 * screen names the day the count starts again. One plan read for the whole list; with billing off, the list as it is.
 */
export async function withPlanUntil<T extends Pick<Post, 'state' | 'problem' | 'publishAt' | 'network'>>(db: Reader, billing: Billing | undefined, accountId: string, list: T[]): Promise<T[]> {
  const held = (post: T) => post.state === 'on_hold' && post.problem === 'needs_plan';
  if (!billing || !list.some(held)) return list;
  const plan = await billing.planOf(db, accountId);
  if (!plan) return list;
  // Only where the plan in force counts that network by the month: on a plan with no X, an X post's month says
  // nothing about when it could post, and a month from an ended plan would be a wrong day.
  const counted = (post: T) => (post.network === 'x' ? plan.limits.xPostsPerMonth > 0 : plan.limits.postsPerMonth !== null);
  return list.map((post) => (held(post) && counted(post) ? { ...post, planUntil: planMonth(plan, new Date(post.publishAt)).next.toISOString() } : post));
}

/** The account's zone, for the day a monthly count starts again in a refusal; null until the first schedule. */
async function zoneOf(tx: Reader, accountId: string): Promise<string | null> {
  const [row] = await tx.select({ timeZone: accounts.timeZone }).from(accounts).where(eq(accounts.id, accountId));
  return row?.timeZone ?? null;
}

export type TimeChangeResult = ChangeResult | { kind: 'changed_elsewhere'; post: Post } | { kind: 'review_required' };

/** Answers why a post that is not `scheduled` (or not the account's) could not be changed. */
async function whyNot(db: Reader, accountId: string, id: string): Promise<ChangeResult> {
  const post = await readPost(db, accountId, id);
  return post ? { kind: 'too_late', post } : { kind: 'not_found' };
}

/**
 * Change time. Only a post still `scheduled` moves; a fresh job is written in the same transaction. The
 * job queued for the old time may still run: if it runs first, the claim finds the post not yet due and
 * skips it (publisher.ts checks `publish_at <= now()`), so the post is claimed once, at its new time.
 */
export async function changeTime(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  id: string,
  publishAt: Date,
  /** The reviewed destination. Only the test network is null. Older pages omit it and must refresh. */
  ifSocialAccountId: string | null | undefined,
  /** When sent, the time the caller last saw: the change is made only if the post is still at it (an Undo must not undo someone else's later change). */
  ifPublishAt?: Date,
  /** A network's own count of an account's posts (X): a new day may be past it. */
  check?: CheckPlace,
): Promise<TimeChangeResult> {
  const reason = refuseTime(publishAt);
  if (reason) return (await readPost(db, accountId, id)) ? { kind: 'refused', reason } : { kind: 'not_found' };
  return undoneAs(() => inTransaction(db, async ({ db: tx, executor }): Promise<TimeChangeResult> => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    const still = ifPublishAt ? eq(posts.publishAt, ifPublishAt) : undefined;
    // A waiting post, or one held ahead of its time for the plan: that hold is only the plan's count, which a new
    // time may change (and the toast's Undo must be able to move back a post its move left held).
    const heldForPlan = and(eq(posts.status, 'on_hold'), eq(posts.problem, 'needs_plan'), sql`${posts.publishAt} > now()`);
    const movable = and(ownPost(accountId, id), or(eq(posts.status, 'scheduled'), heldForPlan));
    // A move can leave the time intact. Compare the account under the same lock that protects the time change.
    const [locked] = await tx.select({ socialAccountId: posts.socialAccountId }).from(posts).where(movable).for('update');
    if (!locked) return whyNot(tx, accountId, id);
    if (locked.socialAccountId !== ifSocialAccountId) return { kind: 'review_required' };
    const [row] = await tx
      .update(posts)
      // A back-off wait, and a wait a network asked for, belong to the old time. A hold for the plan stays a hold:
      // the settle after this change releases it if the plan covers it at its new time.
      .set({ publishAt, notBefore: null, problem: sql`case when ${posts.status} = 'on_hold' then ${posts.problem} else null end` })
      .where(and(movable, still))
      .returning({ id: posts.id, status: posts.status });
    if (!row) {
      const post = await readPost(tx, accountId, id);
      if (!post) return { kind: 'not_found' };
      if (ifPublishAt && (post.state === 'scheduled' || (post.state === 'on_hold' && post.problem === 'needs_plan' && new Date(post.publishAt).getTime() > Date.now()))) return { kind: 'changed_elsewhere', post };
      return { kind: 'too_late', post };
    }
    // Never refused for the plan's count of posts (decided 13 Dec 2026): after the change the plan covers the month's
    // earliest posts, so a post moved past it waits for the plan (`settleAfterChange`). A network's own count of a
    // day (X's daily cap) is still asked.
    const over = await overCount(tx, check, [id], true);
    if (over) throw new Undone<TimeChangeResult>({ kind: 'refused', ...over });
    const post = (await readPost(tx, accountId, id))!;
    if (row.status === 'scheduled') await queue.schedulePublish(id, laneOf({ socialAccountId: post.socialAccount?.id ?? null, accountId }), publishAt, executor);
    return { kind: 'done', post };
  }));
}

/**
 * Move to drafts: the post is canceled and will never post; the draft is back in Drafts. Only from
 * `scheduled` or `failed`. Posting now, Checking and Posted are refused: the claim already won.
 */
export type CancelResult =
  | { kind: 'done'; draftId: string }
  | { kind: 'not_found' }
  | ({ kind: 'refused' } & Refusal)
  | { kind: 'too_late'; post: Post }
  /** Failed, but a send whose reply was lost could still be recorded as posted for a while. */
  | { kind: 'not_yet' }
  /** Failed as "not found" on a network that is read again first, and this caller did not read it (or not this post). */
  | { kind: 'needs_read'; network: SocialNetwork };

/**
 * A post that failed as "not found" on a network that can show a post late (`readAgainBeforeNewPost`, Mastodon) is
 * set aside, by Schedule again or Move to drafts, only when the caller just read the network and it clearly did not
 * have that post (`readAbsent`, the ids read-before-new-post.ts answers; Register 13 Dec 2026, 42). Any other such
 * post stays: "not yet". By id, never a yes for the whole press: a post that failed as not found after the read
 * began was not read.
 */
const READ_AGAIN_NETWORKS = SOCIAL_NETWORKS.filter((network) => RULES[network].readAgainBeforeNewPost === true);
/** Why a post cannot change while its delivery is still being checked. */
export function checkingPostRefusal(problem: Post['problem']): string {
  return problem === 'unclear'
    ? "Builtiz couldn't confirm whether this post went out. Nothing was changed. Check the social account, then tell Builtiz whether the post is there."
    : 'Builtiz is checking whether this post went out. Nothing was changed.';
}

export const MOVE_TO_DRAFTS_UNCERTAIN = `This post may still appear. Nothing was changed. Check your social account again in ${LATE_SUCCESS_MINUTES} minutes.`;

/** Read again only for a post that went with images (X). */
const READ_AGAIN_WITH_IMAGES = SOCIAL_NETWORKS.filter((network) => RULES[network].readAgainBeforeNewPost === 'with_images');
const readOrNotNeeded = (readAbsent: readonly string[] = []): SQL => {
  if (READ_AGAIN_NETWORKS.length === 0 && READ_AGAIN_WITH_IMAGES.length === 0) return sql`true`;
  const always = READ_AGAIN_NETWORKS.length > 0 ? inArray(posts.network, READ_AGAIN_NETWORKS) : sql`false`;
  const pictured = READ_AGAIN_WITH_IMAGES.length > 0 ? sql`(${inArray(posts.network, READ_AGAIN_WITH_IMAGES)} and exists (select 1 from ${postMedia} where ${postMedia.postId} = ${posts.id}))` : sql`false`;
  const unread = sql`(${posts.status} = 'failed' and ${posts.problem} is not distinct from 'not_found_after_check' and (${always} or ${pictured}))`;
  return readAbsent.length > 0 ? sql`(not ${unread} or ${inArray(posts.id, [...readAbsent])})` : sql`not ${unread}`;
};

export async function cancel(db: Database, accountId: string, id: string, /** The posts the caller just read as not on their network (read-before-new-post.ts). */ readAbsent: readonly string[] = []): Promise<CancelResult> {
  const [row] = await db
    .update(posts)
    // An upload opened for it is kept: it may hold every byte and still become a video, so the post that replaces
    // this one asks it before sending anything (`earlierUpload`, network-router.ts), and a post brought back goes on
    // with it.
    .set({ status: 'canceled', canceledAt: sql`now()` })
    .where(and(
      ownPost(accountId, id),
      or(
        and(eq(posts.status, 'scheduled'), or(ne(posts.network, 'threads'), sql`not ${threadsProviderKey}`)),
        and(inArray(posts.status, ['failed', 'on_hold']), nothingCanStillPost, readOrNotNeeded(readAbsent)),
      ),
    ))
    .returning({ draftId: posts.draftId });
  if (row) return { kind: 'done', draftId: row.draftId };
  const [startedThreads] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(ownPost(accountId, id), eq(posts.network, 'threads'), eq(posts.status, 'scheduled'), threadsProviderKey));
  if (startedThreads) return {
    kind: 'refused',
    reason: 'Builtiz has already started posting this.',
    more: 'Leave it scheduled until Builtiz confirms what happened.',
  };
  const post = await readPost(db, accountId, id);
  if (!post) return { kind: 'not_found' };
  if (post.state !== 'failed' && post.state !== 'on_hold') return { kind: 'too_late', post };
  // Waiting 15 minutes does not help a post that only a read can release: the caller says so in its own words.
  const [unread] = await db
    .select({ network: posts.network })
    .from(posts)
    .where(and(ownPost(accountId, id), eq(posts.status, 'failed'), nothingCanStillPost, sql`not ${readOrNotNeeded(readAbsent)}`));
  return unread?.network && unread.network !== 'test' ? { kind: 'needs_read', network: unread.network as SocialNetwork } : { kind: 'not_yet' };
}

export type SettleResult = { kind: 'done'; post: Post } | { kind: 'not_found' } | { kind: 'not_unclear'; post: Post };

/**
 * The person's answer for a post whose reply was lost on a network that cannot be asked (LinkedIn): "It's on
 * LinkedIn" marks it posted, with no address (Builtiz never learned it); "It's not there" marks it failed, so
 * the person can post it again themselves. Builtiz never sends it again on its own. Only a post still waiting
 * for this answer changes; pressing twice changes nothing more.
 */
export async function settle(db: Database, accountId: string, id: string, posted: boolean): Promise<SettleResult> {
  const [row] = await db
    .update(posts)
    .set(
      posted
        ? { status: 'posted', postedAt: sql`now()`, problem: null, lastError: null, uploadSessionUrl: null }
        : // Its upload is kept: the person looked, but an upload holding every byte may finish after they did, and the
          // post that replaces this one asks it first (`earlierUpload`, network-router.ts).
          { status: 'failed', problem: 'not_on_network', lastError: 'The person found no such post on the network.' },
    )
    .where(and(ownPost(accountId, id), eq(posts.status, 'unconfirmed'), eq(posts.problem, 'unclear')))
    .returning({ id: posts.id, network: posts.network, assistantId: posts.assistantId, publishAt: posts.publishAt, attempts: posts.attempts, postedAt: posts.postedAt, at: sql<Date>`now()` });
  if (row) reportSettled(db, accountId, row, posted);
  const post = await readPost(db, accountId, id);
  if (!post) return { kind: 'not_found' };
  if (row || post.state === (posted ? 'posted' : 'failed')) return { kind: 'done', post };
  return { kind: 'not_unclear', post };
}

export type PostAsPlannedResult = { kind: 'review_changed' } | { kind: 'done'; post: Post } | { kind: 'not_found' } | { kind: 'not_paused'; post: Post } | { kind: 'time_passed'; post: Post } | ({ kind: 'refused' } & Refusal);

/**
 * "Post as planned": the person's yes for a post Builtiz paused after a restore from a backup (restore-settle.ts). The
 * post is scheduled again at its own time, with its job, in one transaction; only while that time is still ahead,
 * since Builtiz never posts at a moment the person did not choose (then they pick a new time). A post whose social
 * account is not connected stays on hold for that reason, and goes at the reconnect if that comes before its time.
 * Only a post still paused changes: a second press, or two at once, find it done and queue nothing more.
 * The plan and the network's counts are asked again, as for a post brought back: the restore's hold may have taken the
 * place of one for the plan, and a post the plan does not cover must not read "Scheduled". Refused, it stays paused.
 */
export async function postAsPlanned(db: Database, queue: Pick<Queue, 'schedulePublish'>, accountId: string, id: string, review: string | undefined, check?: CheckPlace): Promise<PostAsPlannedResult> {
  return undoneAs(() => inTransaction(db, async ({ db: tx, executor }): Promise<PostAsPlannedResult> => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    // The social account first, shared, then the post: the order a reconnect takes them in (social-accounts.ts).
    const [place] = await tx
      .select({ id: socialAccounts.id, status: socialAccounts.status, problem: socialAccounts.problem, restoredAt: posts.restoredAt })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(ownPost(accountId, id))
      .for('share', { of: socialAccounts });
    const waits = place !== undefined && place.status !== 'connected';
    const waitsFor = place?.status === 'disconnected' ? 'disconnected' : place?.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting';
    const [row] = await tx
      .update(posts)
      .set(waits ? { problem: waitsFor } : { status: 'scheduled', problem: null, notBefore: null })
      .where(and(ownPost(accountId, id), eq(posts.status, 'on_hold'), eq(posts.problem, 'posting_paused'), sql`${restoreReview} = ${review ?? ''}`, sql`${posts.publishAt} > now()`))
      .returning({ publishAt: posts.publishAt, socialAccountId: posts.socialAccountId });
    if (row && !waits) {
      const over = await overCount(tx, check, [id]);
      if (over) throw new Undone<PostAsPlannedResult>({ kind: 'refused', ...over });
      await queue.schedulePublish(id, laneOf({ socialAccountId: row.socialAccountId, accountId }), row.publishAt, executor);
    }
    const post = await readPost(tx, accountId, id);
    if (!post) return { kind: 'not_found' };
    if (row) return { kind: 'done', post };
    // Pressed twice: the first press did it.
    if (post.state === 'scheduled') return { kind: 'done', post };
    // Pressed twice on an account that is not connected: the first press left it on hold for the account.
    if (waits && place?.restoredAt && post.state === 'on_hold' && post.problem === waitsFor && Date.parse(post.publishAt) > Date.now()) return { kind: 'done', post };
    if (post.state === 'on_hold' && post.problem === 'posting_paused') {
      if (!review || post.restoreReview !== review) return { kind: 'review_changed' };
      return { kind: 'time_passed', post };
    }
    return { kind: 'not_paused', post };
  }));
}

export type RestoreResult = { kind: 'done'; post: Post } | { kind: 'not_found' } | { kind: 'too_late' } | ({ kind: 'refused' } & Refusal);

/**
 * Undo of Move to drafts, within a short time of it: the post is scheduled again at its time, with a
 * fresh job. Refused when its time has passed meanwhile (Builtiz never posts at a moment the person did
 * not choose), when the draft was scheduled again or deleted, or when the Undo came too late.
 */
export async function restore(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  id: string,
  /** A network's own count of an account's posts (X): bringing a post back may be past it. */
  check?: CheckPlace,
): Promise<RestoreResult> {
  return undoneAs(() => inTransaction(db, async ({ db: tx, executor }): Promise<RestoreResult> => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    const [canceled] = await tx
      .select({ draftId: posts.draftId, socialAccountId: posts.socialAccountId, network: posts.network, publishAt: posts.publishAt, problem: posts.problem, recent: sql<boolean>`${posts.canceledAt} > now() - make_interval(secs => ${UNDO_SECONDS * 2})`, ahead: sql<boolean>`${posts.publishAt} > now() + interval '1 second'` })
      .from(posts)
      .innerJoin(drafts, and(eq(drafts.id, posts.draftId), isNull(drafts.deletedAt)))
      .where(and(ownPost(accountId, id), eq(posts.status, 'canceled')))
      .for('update', { of: drafts });
    if (!canceled) return (await readPost(tx, accountId, id)) ? { kind: 'too_late' } : { kind: 'not_found' };
    // Too late once the draft has a live post on the same place again (it was scheduled again meanwhile).
    const live = await readPostsOfDraft(tx, accountId, canceled.draftId);
    const again = live.some((post) => (post.socialAccount?.id ?? null) === canceled.socialAccountId);
    if (!canceled.recent || again) return { kind: 'too_late' };
    if (canceled.network === 'threads' && canceled.socialAccountId &&
        await threadsAdditionBlocked(tx, accountId, canceled.draftId, [canceled.socialAccountId])) return {
      kind: 'refused',
      reason: 'Builtiz has already started posting this.',
      more: 'Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
    };
    // One account per post (X): another account of the network took the post meanwhile.
    if (canceled.socialAccountId && canceled.network in RULES) {
      const twice = refuseTwoOnOne([
        { id: canceled.socialAccountId, network: canceled.network as SocialNetwork },
        ...live.flatMap((post) => (post.socialAccount && post.state !== 'failed' ? [{ id: post.socialAccount.id, network: post.socialAccount.network }] : [])),
      ]);
      if (twice) return { kind: 'refused', reason: twice.reason };
    }
    // Its time may be close, but it must still be ahead: never post at a moment that has passed.
    if (!canceled.ahead) return { kind: 'refused', reason: 'That time has passed. Choose a later time.' };
    // A post whose social account is not connected comes back on hold, with no job: it waits for the reconnect, as before.
    const [place] = await tx
      .select({ status: socialAccounts.status, problem: socialAccounts.problem })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(ownPost(accountId, id))
      .for('share', { of: socialAccounts });
    const waits = place !== undefined && place.status !== 'connected';
    const held = place?.status === 'disconnected' ? 'disconnected' : place?.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting';
    // A post Builtiz paused after a restore comes back paused: Undo puts back what was, and only "Post as planned"
    // is the person's yes to send it (restore-settle.ts).
    const paused = canceled.problem === 'posting_paused';
    await tx
      .update(posts)
      .set({ status: waits || paused ? 'on_hold' : 'scheduled', problem: paused ? 'posting_paused' : waits ? held : null, canceledAt: null })
      .where(and(ownPost(accountId, id), eq(posts.status, 'canceled')));
    // Undo never refuses for the plan's count of posts (decided 13 Dec 2026): the post is back, and the settle after
    // it decides which posts the plan covers (`settleAfterChange`), which may leave this one waiting for the plan.
    const over = await overCount(tx, check, [id], true);
    if (over) throw new Undone<RestoreResult>({ kind: 'refused', ...over });
    if (!waits && !paused) await queue.schedulePublish(id, laneOf({ socialAccountId: canceled.socialAccountId, accountId }), canceled.publishAt, executor);
    return { kind: 'done', post: (await readPost(tx, accountId, id))! };
  }));
}

export type UpdateResult = ChangeResult | { kind: 'changed_elsewhere' } | { kind: 'review_required' };

/** Only the locked, still scheduled rows take new words. A reviewed post that already started keeps its old words. */
function reviewedPosts(rows: readonly { id: string; socialAccountId: string | null; status: string }[], reviewed: readonly ReviewedDestination[]): boolean {
  if (reviewed.length === 0) return false;
  const accounts = new Map(reviewed.map(({ postId, socialAccountId }) => [postId, socialAccountId]));
  return rows.every((row) => row.status !== 'scheduled' || accounts.get(row.id) === row.socialAccountId);
}

/**
 * Update post: the new approval of an edited scheduled post. The draft's words at the revision the person
 * saw are copied into the post, which keeps its time. The post's row is locked first, so the claim waits
 * for this to finish and then posts the new words; or the claim came first, and this is refused with the
 * outcome sentence for an edit that came too late.
 */
export async function updateText(db: Database, accountId: string, id: string, revision: number, reviewed: readonly ReviewedDestination[], check?: CheckPlace): Promise<UpdateResult> {
  return undoneAs(() => inTransaction(db, async ({ db: tx }): Promise<UpdateResult> => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    const draft = await lockDraftOf(tx, accountId, id);
    if (!draft) return { kind: 'not_found' };
    const [row] = await tx
      .select({ id: posts.id, status: posts.status, draftId: posts.draftId, network: posts.network, socialAccountId: posts.socialAccountId, text: posts.text, textMax: socialAccounts.textMax })
      .from(posts)
      .leftJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(and(ownPost(accountId, id), inArray(posts.status, [...LIVE_POST_STATUSES])))
      .for('update', { of: posts });
    if (!row) return { kind: 'not_found' };
    if (reviewed.length !== 1 || !reviewedPosts([row], reviewed)) return { kind: 'review_required' };
    if (row.status !== 'scheduled') return { kind: 'too_late', post: (await readPost(tx, accountId, id))! };
    if (draft.revision !== revision) return { kind: 'changed_elsewhere' };
    const network = row.network === 'fake' ? 'test' : (row.network as PostNetwork);
    if (network === 'tiktok') return { kind: 'refused', ...TIKTOK_CHANGED };
    const draftWords = await wordsOf(tx, row.draftId);
    const text = draftWords.words(network);
    const formatted = draftWords.formatted(network);
    const pictured = (await imagesOfDraft(tx, row.draftId))(network, text);
    const reason = refuseText(text, network, row.textMax, 'images' in pictured ? pictured.images.length : 0, formatted) ?? refuseCharacters(network, text);
    if (reason) return { kind: 'refused', reason };
    if ('refusal' in pictured) return { kind: 'refused', ...pictured.refusal };
    const chosen = (await detailsOfDraft(tx, row.draftId))(network);
    if ('refusal' in chosen) return { kind: 'refused', ...chosen.refusal };
    // New words or images may spend an allowance the old ones did not (a link or an image added on X): read first.
    const before = await postsBefore(tx, [id]);
    // An upload opened for the old words, video or channel is never finished with new ones: the next try opens a new one.
    await tx.update(posts).set({ text, formatted, approvedAt: sql`now()`, ...detailsToCopy(chosen), uploadSessionUrl: null }).where(and(ownPost(accountId, id), eq(posts.status, 'scheduled')));
    await copyToPost(tx, accountId, id, pictured.images);
    const over = await overCount(tx, check, [id], true, before);
    if (over) throw new Undone<UpdateResult>({ kind: 'refused', ...over });
    return { kind: 'done', post: (await readPost(tx, accountId, id))! };
  }));
}

/**
 * Changes where a scheduled post goes: to one of the account's connected social accounts. Only while the
 * post is `scheduled`, under its row lock, so the claim either waits and posts to the new account or came
 * first and this is refused. The words must fit the new network, and the draft must not already post there
 * (one live post per draft and account; the draft's row is locked first, so Schedule cannot add one meanwhile).
 * A job is queued in the new account's lane (also for the same account: a wait the network asked for ends); the
 * job in the old lane finds the post claimed, or posts it once.
 */
export async function changeSocialAccount(
  db: Database,
  queue: Pick<Queue, 'schedulePublish'>,
  accountId: string,
  id: string,
  socialAccountId: string,
  /** A network's own check before Schedule (an allowance, a daily cap). */
  check?: CheckPlace,
): Promise<ChangeResult> {
  return inTransaction(db, async ({ db: tx, executor }) => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    const draft = await lockDraftOf(tx, accountId, id);
    if (!draft) return { kind: 'not_found' };
    const [row] = await tx
      .select({ status: posts.status, network: posts.network, text: posts.text, formatted: posts.formatted, publishAt: posts.publishAt, socialAccountId: posts.socialAccountId, networkDetails: posts.networkDetails, providerKey: threadsProviderKey })
      .from(posts)
      .where(and(ownPost(accountId, id), inArray(posts.status, [...LIVE_POST_STATUSES])))
      .for('update');
    if (!row) return { kind: 'not_found' };
    if (row.status !== 'scheduled') return { kind: 'too_late', post: (await readPost(tx, accountId, id))! };
    const place = await readConnected(tx, accountId, socialAccountId);
    if (!place) return { kind: 'refused', reason: 'That social account is not connected.' };
    // Once a try has a provider key, changing accounts must not discard it: an earlier provider operation may still
    // finish under that key. Keep it scheduled until Builtiz settles the provider result for the original account.
    if (row.network === 'threads' && place.id !== row.socialAccountId && row.providerKey) return {
      kind: 'refused',
      reason: 'Builtiz has already started posting this.',
      more: 'Leave it scheduled until Builtiz confirms what happened.',
    };
    if (place.network === 'threads' && place.id !== row.socialAccountId &&
        await threadsAdditionBlocked(tx, accountId, draft.id, [place.id])) return {
      kind: 'refused',
      reason: 'Builtiz has already started posting this.',
      more: 'Wait for Builtiz to confirm the original Threads post before choosing another Threads account.',
    };
    // The post's images, as approved, must fit the new network too.
    const pictures = (await readPostMedia(tx, [id])).get(id) ?? [];
    const reason = refuseText(row.text, place.network, place.textMax, RULES[place.network].images ? pictures.length : 0, row.formatted);
    if (reason) return { kind: 'refused', reason };
    const unfit = refuseImages(place.network, pictures, row.text);
    if (unfit) return { kind: 'refused', ...unfit };
    const characters = refuseCharacters(place.network, row.text);
    if (characters) return { kind: 'refused', reason: characters };
    // TikTok's choices belong to the account they were made for, and were agreed for it; a TikTok post keeps them.
    if (place.network === 'tiktok' || row.network === 'tiktok') return { kind: 'refused', ...TIKTOK_CHANGED };
    // YouTube's title and the rest were approved with the post: one going there must have them already.
    if (place.network === 'youtube' && !row.networkDetails) return { kind: 'refused', reason: "This post has no YouTube title yet.", more: "Move it to drafts, fill in YouTube's tab, then schedule it." };
    // One account per post on a network that asks for it (X): the draft's other live posts count.
    const others = await tx
      .select({ id: socialAccounts.id, network: socialAccounts.network })
      .from(posts)
      .innerJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(and(eq(posts.draftId, draft.id), inArray(posts.status, [...LIVE_POST_STATUSES]), sql`${posts.id} <> ${id}`, ne(posts.status, 'failed')));
    const twice = refuseTwoOnOne([...others, { id: place.id, network: place.network }]);
    if (twice) return { kind: 'refused', ...twice };
    if (check && place.id !== row.socialAccountId) {
      const answer = await check(tx, { place, text: row.text, imageCount: pictures.length, publishAt: row.publishAt, draftId: draft.id, lock: true, postId: id });
      if (answer.kind === 'left_out') return { kind: 'refused', ...leftOutReason(place.network, answer, false, false, { timeZone: await zoneOf(tx, accountId) }) };
    }
    const [taken] = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.draftId, draft.id), eq(posts.socialAccountId, place.id), inArray(posts.status, [...LIVE_POST_STATUSES]), sql`${posts.id} <> ${id}`));
    if (taken) return { kind: 'refused', reason: 'This post is already on that account.' };
    const [moved] = await tx
      .update(posts)
      // The key is the post's on one account: the same account chosen again keeps it, so an earlier try that reached
      // the network (a limit after it stored the post) is still found by it and never sent again (audit, 13 Dec).
      // An upload opened on the old channel is never finished with another's sign-in.
      .set({ socialAccountId: place.id, network: place.network, ...(place.id === row.socialAccountId ? {} : { postKey: null, uploadSessionUrl: null }), problem: null, notBefore: null })
      .where(and(ownPost(accountId, id), eq(posts.status, 'scheduled')))
      .returning({ id: posts.id });
    if (moved) {
      // A network's own copy of an image is the old account's: the new account uploads its own.
      if (place.id !== row.socialAccountId) await tx.update(postMedia).set({ networkMediaId: null, networkMediaSavedAt: null }).where(eq(postMedia.postId, id));
      await queue.schedulePublish(id, laneOf({ socialAccountId: place.id, accountId }), row.publishAt, executor);
      // The draft now goes to the new account, and no longer to the old one unless another of its posts is there.
      await tx.insert(draftSocialAccounts).values({ draftId: draft.id, socialAccountId: place.id }).onConflictDoNothing();
      if (row.socialAccountId && row.socialAccountId !== place.id) await unchooseIfUnused(tx, draft.id, row.socialAccountId);
    }
    return { kind: 'done', post: (await readPost(tx, accountId, id))! };
  });
}

/** Where a page of a list ended: the post's time and id. Times are kept to the millisecond, so the boundary is exact. */
export function encodeCursor(row: { publishAt: Date; id: string }): string {
  return Buffer.from(`${row.publishAt.toISOString()}|${row.id}`).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIME = /^[12]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function decodeCursor(cursor: string): { publishAt: Date; id: string } | undefined {
  const [time, id, ...rest] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (rest.length > 0 || !time || !id || !CURSOR_TIME.test(time) || !UUID.test(id)) return undefined;
  const publishAt = new Date(time);
  return Number.isNaN(publishAt.getTime()) ? undefined : { publishAt, id };
}

/** The longest search a list takes. Longer ones are cut, never refused. */
const SEARCH_MAX = 100;

/** Words to search for, as a pattern in which %, _ and the backslash are plain characters. */
function containing(search: string): string {
  return `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/**
 * How many posts each of Write's lists holds, as people see them: a draft posted to several accounts is one post,
 * counted once in each list one of its posts is in (a partly posted one is in Posted and in Failed). One walk of
 * `posts_account_status_idx`, which carries the draft, so no row is read.
 */
export async function countPosts(db: Reader, accountId: string): Promise<PostCounts> {
  const [row] = await db
    .select({
      scheduled: sql<number>`count(distinct ${posts.draftId}) filter (where ${posts.status} in ('scheduled', 'publishing', 'unconfirmed', 'on_hold'))::int`,
      posted: sql<number>`count(distinct ${posts.draftId}) filter (where ${posts.status} = 'posted')::int`,
      failed: sql<number>`count(distinct ${posts.draftId}) filter (where ${posts.status} = 'failed')::int`,
    })
    .from(posts)
    .where(and(eq(posts.accountId, accountId), inArray(posts.status, [...LIVE_POST_STATUSES])));
  return { scheduled: row?.scheduled ?? 0, posted: row?.posted ?? 0, failed: row?.failed ?? 0 };
}

/**
 * One page of a list. Scheduled: every post not posted yet, soonest first. Posted: newest first. Both
 * walk `posts_account_publish_at_idx` (one forwards, one backwards) and read one page and one more row.
 */
export async function listPosts(
  db: Reader,
  accountId: string,
  view: PostView,
  after?: { publishAt: Date; id: string },
  search = '',
): Promise<PostPage> {
  const words = search.replaceAll('\u0000', '').trim().slice(0, SEARCH_MAX);
  const matches = words ? or(ilike(drafts.title, containing(words)), ilike(posts.text, containing(words))) : undefined;
  const statuses: PostStatus[] = view === 'scheduled' ? WAITING : view === 'failed' ? ['failed'] : ['posted'];
  const mine = and(eq(posts.accountId, accountId), inArray(posts.status, statuses));
  const mark = after ? sql`(${after.publishAt.toISOString()}::timestamptz, ${after.id}::uuid)` : undefined;
  const beyond = mark
    ? view === 'scheduled'
      ? sql`(${posts.publishAt}, ${posts.id}) > ${mark}`
      : sql`(${posts.publishAt}, ${posts.id}) < ${mark}`
    : undefined;
  const order = view === 'scheduled' ? [asc(posts.publishAt), asc(posts.id)] : [desc(posts.publishAt), desc(posts.id)];
  const [rows, [total]] = await Promise.all([
    selectPosts(db, accountId).where(and(mine, beyond, matches)).orderBy(...order).limit(PAGE_SIZE + 1),
    // Posts as people see them: one per draft, however many accounts it posts to.
    db.select({ total: sql<number>`count(distinct ${posts.draftId})::int` }).from(posts).where(mine),
  ]);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    posts: await withMedia(db, page.map(toSummary)),
    total: total?.total ?? 0,
    next: rows.length > PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}

/** The Calendar's read: every live post of the account from `from` (included) to `to` (left out), soonest first. */
export async function listPostsBetween(db: Reader, accountId: string, from: Date, to: Date): Promise<PostRange> {
  const rows = await selectPosts(db, accountId)
    .where(and(eq(posts.accountId, accountId), gte(posts.publishAt, from), lt(posts.publishAt, to), inArray(posts.status, [...LIVE_POST_STATUSES])))
    .orderBy(asc(posts.publishAt), asc(posts.id))
    .limit(RANGE_LIMIT + 1);
  return { posts: await withMedia(db, rows.slice(0, RANGE_LIMIT).map(toSummary)), complete: rows.length <= RANGE_LIMIT };
}

const DELIVERY_RANGE_LIMIT = 2_000;

/** One snapshot of real deliveries in the period, ordered by when they posted. */
export async function listDeliveries(db: Reader, accountId: string, from: Date, to: Date): Promise<PostPage | null> {
  const rows = await selectPosts(db, accountId)
    .where(and(
      eq(posts.accountId, accountId), eq(posts.status, 'posted'), eq(socialAccounts.accountId, accountId),
      inArray(posts.network, [...SOCIAL_NETWORKS]), gte(posts.postedAt, from), lt(posts.postedAt, to),
    ))
    .orderBy(desc(posts.postedAt), desc(posts.id))
    .limit(DELIVERY_RANGE_LIMIT + 1);
  if (rows.length > DELIVERY_RANGE_LIMIT) return null;
  return { posts: rows.map(toSummary), total: new Set(rows.map(row => row.draftId)).size, next: null };
}

function toSummary(row: Row): PostSummary {
  const { text, ...rest } = toPost(row);
  const flat = Array.from(text.replace(/\s+/g, ' ').trim());
  const excerpt = flat.length > EXCERPT_CHARACTERS ? `${flat.slice(0, EXCERPT_CHARACTERS).join('').trimEnd()}…` : flat.join('');
  return { ...rest, excerpt };
}

export type CancelDraftResult =
  | { kind: 'done'; canceled: string[]; kept: Post[] }
  | { kind: 'not_found' }
  | ({ kind: 'refused' } & Refusal)
  /** Nothing could be moved: every post had started or posted (`kept`), or a failed one is still being made sure of. */
  | { kind: 'nothing'; kept: Post[]; notYet: boolean };

/**
 * Move to drafts for the whole post: every post of the draft that can still be stopped (scheduled; on hold once
 * nothing can still turn it into "posted") is canceled by a conditional UPDATE, so the claim and this never both
 * win. A failed post is canceled too (by the same rule) only when nothing else of the draft is left posting,
 * checking or posted: then the draft is back in Drafts with its words. When another account posted, the draft
 * does not come back, so its failed post stays in Failed instead of being lost (Undo cannot bring a failed post
 * back). Posts that stay are answered.
 */
export async function cancelDraft(db: Database, accountId: string, draftId: string, /** The posts the caller just read as not on their network (read-before-new-post.ts). */ readAbsent: readonly string[] = []): Promise<CancelDraftResult> {
  return inTransaction(db, async ({ db: tx }) => {
    const [draft] = await tx
      .select({ id: drafts.id })
      .from(drafts)
      .where(and(eq(drafts.id, draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)))
      .for('update');
    if (!draft) return { kind: 'not_found' };
    // Lock every destination before changing any of them. A started Threads container makes the whole action
    // refuse atomically, so another still-waiting destination is never moved while Threads may still finish.
    const draftPosts = await tx
      .select({ network: posts.network, status: posts.status, providerKey: threadsProviderKey })
      .from(posts)
      .where(and(eq(posts.draftId, draftId), eq(posts.accountId, accountId)))
      .for('update');
    const startedThreads = draftPosts.some((post) =>
      post.network === 'threads' && (post.status === 'publishing' || (post.status === 'scheduled' && post.providerKey))
    );
    if (startedThreads) return {
      kind: 'refused',
      reason: 'Builtiz has already started posting this.',
      more: 'Leave it scheduled until Builtiz confirms what happened.',
    };
    const moved = await tx
      .update(posts)
      .set({ status: 'canceled', canceledAt: sql`now()` })
      .where(
        and(
          eq(posts.draftId, draftId),
          eq(posts.accountId, accountId),
          or(
            and(eq(posts.status, 'scheduled'), or(ne(posts.network, 'threads'), sql`not ${threadsProviderKey}`)),
            and(eq(posts.status, 'on_hold'), nothingCanStillPost),
          ),
        ),
      )
      .returning({ id: posts.id });
    // A new statement, so a claim that won against the UPDATE above is seen here as posting.
    const started = sql`exists (select 1 from posts other where other.draft_id = ${draftId} and other.status in ('publishing', 'unconfirmed', 'posted'))`;
    const failed = await tx
      .update(posts)
      .set({ status: 'canceled', canceledAt: sql`now()` })
      .where(and(eq(posts.draftId, draftId), eq(posts.accountId, accountId), eq(posts.status, 'failed'), nothingCanStillPost, readOrNotNeeded(readAbsent), sql`not ${started}`))
      .returning({ id: posts.id });
    const canceled = [...moved, ...failed].map((row) => row.id);
    const kept = await readPostsOfDraft(tx, accountId, draftId);
    if (canceled.length > 0) return { kind: 'done', canceled, kept };
    if (kept.length === 0) return { kind: 'not_found' };
    const anyStarted = kept.some((post) => post.state === 'posting' || post.state === 'checking' || post.state === 'posted');
    return { kind: 'nothing', kept, notYet: kept.some((post) => post.state === 'on_hold' || (post.state === 'failed' && !anyStarted)) };
  });
}

export type UpdateDraftResult =
  | { kind: 'done'; updated: Post[]; kept: Post[] }
  | { kind: 'not_found' }
  | { kind: 'changed_elsewhere' }
  | { kind: 'review_required' }
  | ({ kind: 'refused' } & Refusal)
  /** No post was still waiting: every one had started or posted. */
  | { kind: 'too_late'; post: Post };

/**
 * Update post for the whole post: every post of the draft still `scheduled` takes the draft's words for its own
 * network, at the revision the person saw. The posts' rows are locked first, so the claim either waits and then
 * posts the new words, or came first and that post is kept. All or nothing: if one network's words do not fit,
 * the answer names it and no post changes.
 */
export async function updateDraftPosts(db: Database, accountId: string, draftId: string, revision: number, reviewed: readonly ReviewedDestination[], check?: CheckPlace, move?: {
  publishAt: Date;
  reviewedTimes: ReadonlyMap<string, Date>;
  queue: Pick<Queue, 'schedulePublish'>;
}): Promise<UpdateDraftResult> {
  return undoneAs(() => inTransaction(db, async ({ db: tx, executor }): Promise<UpdateDraftResult> => {
    if (!(await mayPublish(tx, accountId))) return deletionRefusal;
    // Locked first, as Schedule does: a save of newer words waits until the words of this revision are copied.
    const [draft] = await tx
      .select({ revision: drafts.revision })
      .from(drafts)
      .where(and(eq(drafts.id, draftId), eq(drafts.accountId, accountId), isNull(drafts.deletedAt)))
      .for('update');
    if (!draft) return { kind: 'not_found' };
    const rows = await tx
      .select({ id: posts.id, status: posts.status, network: posts.network, socialAccountId: posts.socialAccountId, publishAt: posts.publishAt, textMax: socialAccounts.textMax })
      .from(posts)
      .leftJoin(socialAccounts, eq(socialAccounts.id, posts.socialAccountId))
      .where(and(eq(posts.draftId, draftId), eq(posts.accountId, accountId), inArray(posts.status, [...LIVE_POST_STATUSES])))
      .for('update', { of: posts });
    if (rows.length === 0) return { kind: 'not_found' };
    if (!reviewedPosts(rows, reviewed)) return { kind: 'review_required' };
    if (draft.revision !== revision) return { kind: 'changed_elsewhere' };
    const waiting = rows.filter((row) => row.status === 'scheduled');
    if (move) {
      // Reject the entire request if any reviewed post started, moved, or was replaced before the lock.
      if (waiting.length !== move.reviewedTimes.size ||
          waiting.some((row) => row.publishAt.getTime() !== move.reviewedTimes.get(row.id)?.getTime())) {
        return { kind: 'review_required' };
      }
      const reason = refuseTime(move.publishAt);
      if (reason) return { kind: 'refused', reason };
    }
    if (waiting.length === 0) {
      const all = await readPostsOfDraft(tx, accountId, draftId);
      return { kind: 'too_late', post: all[0]! };
    }
    const { words, formatted } = await wordsOf(tx, draftId);
    const networkOf = (row: { network: string }) => (row.network === 'fake' ? 'test' : (row.network as PostNetwork));
    const images = await imagesOfDraft(tx, draftId);
    const details = await detailsOfDraft(tx, draftId);
    if (waiting.some((row) => networkOf(row) === 'tiktok')) return { kind: 'refused', ...TIKTOK_CHANGED };
    for (const row of waiting) {
      const pictured = images(networkOf(row), words(networkOf(row)));
      const reason = refuseText(words(networkOf(row)), networkOf(row), row.textMax, 'images' in pictured ? pictured.images.length : 0, formatted(networkOf(row))) ?? refuseCharacters(networkOf(row), words(networkOf(row)));
      if (reason) return { kind: 'refused', reason };
      if ('refusal' in pictured) return { kind: 'refused', ...pictured.refusal };
      const chosen = details(networkOf(row));
      if ('refusal' in chosen) return { kind: 'refused', ...chosen.refusal };
    }
    const before = await postsBefore(tx, waiting.map((row) => row.id));
    const movedTimes = new Map<string, Date>();
    for (const row of waiting) {
      // An upload opened for the old words, video or channel is never finished with new ones: the next try opens a new one.
      const timeChanged = move && row.publishAt.getTime() !== move.publishAt.getTime();
      if (timeChanged) movedTimes.set(row.id, row.publishAt);
      await tx.update(posts).set({
        text: words(networkOf(row)),
        formatted: formatted(networkOf(row)),
        approvedAt: sql`now()`,
        ...detailsToCopy(details(networkOf(row))),
        uploadSessionUrl: null,
        ...(timeChanged ? { publishAt: move.publishAt, notBefore: null, problem: null } : {}),
      }).where(and(ownPost(accountId, row.id), eq(posts.status, 'scheduled')));
      const pictured = images(networkOf(row), words(networkOf(row)));
      if ('images' in pictured) await copyToPost(tx, accountId, row.id, pictured.images);
    }
    const over = await overCount(tx, check, waiting.map((row) => row.id), true, before, movedTimes);
    if (over) throw new Undone<UpdateDraftResult>({ kind: 'refused', ...over });
    if (move) {
      for (const row of waiting) {
        if (movedTimes.has(row.id)) {
          await move.queue.schedulePublish(row.id, laneOf({ socialAccountId: row.socialAccountId, accountId }), move.publishAt, executor);
        }
      }
    }
    const all = await readPostsOfDraft(tx, accountId, draftId);
    const ids = new Set(waiting.map((row) => row.id));
    return { kind: 'done', updated: all.filter((post) => ids.has(post.id)), kept: all.filter((post) => !ids.has(post.id)) };
  }));
}
