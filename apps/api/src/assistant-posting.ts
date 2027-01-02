import { destinationDisplayName } from './networks/destination-name.js';
import { createHash, randomBytes } from 'node:crypto';
import { RULES, youtubeDetailsProblem, youtubeDetailsSentence } from '@builtiz/connectors/rules';
import { ASSISTANT_POST_NOW_MINUTES, ASSISTANT_POSTS_PER_DAY, POST_PROBLEMS, reviewAccessPath, type Draft, type Post, type ScheduleLeftOut, type UndoLinkAnswer } from '@builtiz/contracts';
import { accounts, assistantActions, assistants, assistantSocialAccounts, authUsers, draftSocialAccounts, drafts, inTransaction, posts, socialAccounts, undoLinks, type Database, type TxDatabase } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, desc, eq, gt, inArray, isNull, ne, notInArray, notLike, or, sql } from 'drizzle-orm';
import { anyTikTok, localTime, zoneOf } from './assistant-time.js';
import { xAccountLabel, X_PERSON_ONLY } from './assistant-account-label.js';
import type { LiveAssistant } from './assistants.js';
import { cityName, cityTime, knownZone } from './city-time.js';
import { box, button, link, say, writeEmail } from './email-template.js';
import { placeNameForEmail } from './networks/email-name.js';
import { readDraft } from './drafts.js';
import { refusalSentence, type CheckPlace, type Refusal } from './networks/schedule-checks.js';
import type { ReadFirst } from './read-before-new-post.js';
import { chooseImages } from './media/post-media.js';
import { LATE_SUCCESS_MINUTES } from './late-success.js';
import { cancel, readPost, readPostsOfDraft, refuseTime, schedule, scheduleRefusal, type ScheduledBy } from './posts.js';
import type { Email, Mailer } from './sign-in/mailer.js';

/**
 * The tool instructions require explicit confirmation in chat. Builtiz cannot verify that conversation.
 * X destinations require the signed-in person's confirmation in Builtiz before any new post can be scheduled.
 * These are the checks enforced by the server (docs/architecture.md, "AI assistants"):
 *
 * - Only a connected assistant that may post ("Allow scheduling"), and only to the social
 *   accounts the person allowed for it. Read again inside the transaction, under a share lock on the assistant's row,
 *   so a Disconnect or a change in Settings at the same moment wins.
 * - At most `ASSISTANT_POSTS_PER_DAY` a day per account, all assistants together, on the account's calendar day by
 *   the database clock. Counted and recorded under a lock on the account's row, so two calls at the same moment
 *   cannot both take the last one. One scheduling or posting request can cover several social accounts.
 * - Post now waits `ASSISTANT_POST_NOW_MINUTES`. A time sooner than that is refused (use Post now). Any post due within
 *   `ASSISTANT_EMAIL_WITHIN_MINUTES`, Post now included, is emailed to the person at once with an Undo that works
 *   without sign-in, so a post the person may not see coming can be stopped first. An account that turned these
 *   email notices off (`accounts.assistant_post_emails`, decided 5 Dec 2026) gets no email and no Undo link.
 * - A completed call repeated within `REPEAT_MINUTES` gets the same answer while the post is unchanged: no second
 *   email or count. The posts themselves are protected by the draft's lock and `posts_draft_live_idx`, as Schedule is.
 */

/** How long a repeated call gets the stored answer instead of acting again (as create_draft). */
export const REPEAT_MINUTES = 10;
/**
 * An assistant's post due within this long gets the email with Undo, as Post now does (decided 4 Dec 2026): a time
 * a few minutes away is too soon for the person to find it in Builtiz by chance.
 */
export const ASSISTANT_EMAIL_WITHIN_MINUTES = 60;
/** How long after the posts' time the Undo link still answers (then it says the link ended). */
const UNDO_LINK_AFTER_MINUTES = 60;

export interface PostingDeps {
  db: Database;
  queue: Pick<Queue, 'schedulePublish'>;
  mailer: Mailer;
  appUrl: string;
  /** A network's own count before Schedule (X's allowance and daily cap), as the Schedule button has. */
  check?: CheckPlace;
  /** The read before a post failed as not found is replaced, as the Schedule button has. */
  readFirst?: ReadFirst;
  /** Where a mail failure is written. It never stops the post's wait. */
  log?: (message: string) => void;
  /** After a change to the account's waiting posts has committed: the plan's settle (`settleAfterChange`). Never throws. */
  changed?: (accountId: string) => Promise<unknown>;
  /** The same settle for schedule_post and post_now, which answer what they know: false when it did not run to its end in the request. */
  settled?: (accountId: string) => Promise<boolean>;
}

export interface ToolAnswer {
  sentence: string;
  data?: Record<string, unknown>;
  refused?: boolean;
}

type StoredScheduleAnswer = ToolAnswer & {
  data?: { posts?: Array<{ id: string; state: string; publishAt: string; network?: string }> };
  canonicalHash?: string;
  destinations?: Record<string, string | null>;
  holdProblems?: Record<string, string | null>;
  undoVersions?: Record<string, string>;
  undoWithheld?: boolean;
};

const TIMED_REQUEST_PREFIX = 'schedule-time-v1:';
// A restore and a new cancellation write a different version, even if they happen in the same millisecond.
const postVersion = sql<string>`${posts}.xmin::text`;

// Transaction timestamps can be older than writes that happened first. Hash the post IDs and versions the
// assistant saw, including canceled posts, so a replacement counts even if it is already back in drafts.
async function destinationHistory(reader: Database | TxDatabase, accountId: string, draftId: string, socialAccountId: string) {
  const [history] = await reader.select({
    count: sql<number>`count(*)::int`,
    fingerprint: sql<string>`encode(sha256(convert_to(coalesce(string_agg(${posts.id}::text || ':' || ${postVersion}, ',' order by ${posts.id}), ''), 'UTF8')), 'hex')`,
  }).from(posts).where(and(eq(posts.accountId, accountId), eq(posts.draftId, draftId), eq(posts.socialAccountId, socialAccountId)));
  return history!;
}

// Moving a replacement off this account can make its post history look unchanged. The draft's account
// selection still changes, even if the person later chooses that account again without revising the words.
async function selectionVersion(reader: Database | TxDatabase, accountId: string, draftId: string, socialAccountId: string) {
  const [selection] = await reader.select({ version: sql<string>`${draftSocialAccounts}.xmin::text` })
    .from(draftSocialAccounts)
    .innerJoin(drafts, eq(draftSocialAccounts.draftId, drafts.id))
    .where(and(eq(drafts.accountId, accountId), eq(draftSocialAccounts.draftId, draftId), eq(draftSocialAccounts.socialAccountId, socialAccountId)));
  return selection?.version;
}

const refused = (sentence: string): ToolAnswer => ({ sentence, refused: true });

/** The same call: the tool and its arguments, with keys in one order, hashed. */
export function requestHash(tool: string, args: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
    return value;
  };
  return createHash('sha256').update(JSON.stringify([tool, canonical(args)])).digest('hex');
}

/**
 * How many posts the account's assistants scheduled or posted on the account's calendar day that holds `at` (the
 * database's `now()` when left out). The day is the account's time zone's, or UTC for an account that has none yet
 * (a person who has only used an assistant). Daylight saving is the zone's own: a day may be 23 or 25 hours long.
 */
export async function assistantPostsToday(db: Database | TxDatabase, accountId: string, at?: Date): Promise<number> {
  // `now()` is when the transaction began. A call that began before another committed must still count that one's
  // record (written at its own, later `now()`), so with no fixed moment there is no upper bound.
  const moment = at ? sql`${at.toISOString()}::timestamptz` : sql`now()`;
  const result = await (db as Database).execute(sql`
    select count(*)::int as n
    from assistant_actions a, accounts c
    where c.id = ${accountId}
      and a.account_id = ${accountId}
      and a.outcome in ('scheduled', 'posting_soon')
      and a.created_at >= (date_trunc('day', ${moment} at time zone coalesce(c.time_zone, 'UTC')) at time zone coalesce(c.time_zone, 'UTC'))
      ${at ? sql`and a.created_at <= ${moment}` : sql``}`);
  const rows = (result as unknown as { rows?: Array<{ n: number }> }).rows ?? (result as unknown as Array<{ n: number }>);
  return Number(rows[0]?.n ?? 0);
}

/**
 * A social account as an answer names it: "@name on Bluesky", "LinkedIn" where there is no @name, and a place the
 * person named by that name ("#releases on Discord"), so two Discord channels read apart.
 */
function placeName(network: string, handle: string | null | undefined, given?: string | null, { inEmail = false, id }: { inEmail?: boolean; id?: string | undefined } = {}): string {
  if (network === 'x' && !inEmail) return xAccountLabel(id);
  const name = network === 'test' || network === 'fake' ? 'the test network' : RULES[network as keyof typeof RULES].name;
  if (handle) return `@${handle} on ${name}`;
  const place = network === 'test' || network === 'fake' ? undefined : RULES[network as keyof typeof RULES].place;
  // In an email, a typed name is written only when it is safe there (never a link): else "a Discord channel".
  const shown = inEmail ? placeNameForEmail(given ?? undefined) : given?.replace(/\s+/g, ' ').trim();
  if (network === 'telegram' && !inEmail && shown) return `${shown} on Telegram`;
  if (place) return shown ? `${shown} on ${name}` : `a ${name} ${place}`;
  return name;
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The time alone, for Post now on the same day: "2:08 PM (Los Angeles time)". */
function cityClock(at: Date, timeZone: string | null): string {
  const when = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: knownZone(timeZone) ?? 'UTC' }).format(at);
  return `${when} (${cityName(timeZone)})`;
}

/** The assistant's name at the start of a sentence ("This AI assistant" for one that gave none). */
const sentenceName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

const settingsLink = (appUrl: string) => `${appUrl}/settings#ai-assistants`;

// Only offer access for rows belonging to the signed-in owner. A request can
// contain stale or foreign IDs. Neither a draft ID nor the tool input proves ownership.
async function accessDestinations(db: Database | TxDatabase, assistant: LiveAssistant, ids: string[]) {
  return db
    .select({ id: socialAccounts.id, network: socialAccounts.network, handle: socialAccounts.handle, name: destinationDisplayName, allowed: assistantSocialAccounts.socialAccountId })
    .from(socialAccounts)
    .leftJoin(assistantSocialAccounts, and(eq(assistantSocialAccounts.socialAccountId, socialAccounts.id), eq(assistantSocialAccounts.assistantId, assistant.id)))
    .where(and(eq(socialAccounts.accountId, assistant.accountId), inArray(socialAccounts.id, ids), ne(socialAccounts.status, 'disconnected')));
}

function accessLink(appUrl: string, assistant: LiveAssistant, id: string): string {
  return `${appUrl}${reviewAccessPath('assistant', assistant.id, id)}`;
}

async function draftsOnlyHelp(db: Database | TxDatabase, assistant: LiveAssistant, ids: string[] | undefined, appUrl: string, draftId: string) {
  const [own] = UUID.test(draftId) ? await db.select({ id: drafts.id }).from(drafts)
    .where(and(eq(drafts.id, draftId), eq(drafts.accountId, assistant.accountId), isNull(drafts.deletedAt))) : [];
  if (!own) return "Builtiz couldn't find this draft. Use list_drafts to find a current draft.";
  const schedule = `The person can schedule the draft in Builtiz: ${appUrl}/drafts/${own.id}`;
  const targets = [...new Set(ids?.map(id => id.toLowerCase()))];
  if (!targets.length || !targets.every(id => UUID.test(id))) return schedule;
  const rows = await accessDestinations(db, assistant, targets);
  if (rows.length !== targets.length) return schedule;
  const links = rows.filter(row => row.network !== 'tiktok' && row.network !== 'x').map(row =>
    `${placeName(row.network, row.handle, row.name, { id: row.id })}: ${accessLink(appUrl, assistant, row.id)}`);
  if (!links.length) return schedule;
  return `${schedule}\nTo allow posting, review access for each account and reconnect Builtiz in this assistant if needed. Review the post again before confirming.\n${links.join('\n')}`;
}

export type PostingArgs = { draftId: string; revision: number; publishAt?: string; socialAccountIds: string[] };

/** A date and time with its offset or `Z`. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * schedule_post (`now: false`, at `publishAt`) and post_now (`now: true`): the draft at the revision the assistant
 * read, on just the social accounts it names, through the same `schedule()` as the Schedule button.
 */
/** Checks the signed-in person's reviewed proposal under the same locks used to schedule it. */
export type VerifyReview = (tx: TxDatabase, assistant: LiveAssistant) => Promise<Refusal | undefined>;

class ReviewTargetsChanged extends Error {}

async function hasXDestination(db: Database | TxDatabase, accountId: string, ids: string[]): Promise<boolean> {
  const [destination] = await db.select({ id: socialAccounts.id }).from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, ids), eq(socialAccounts.network, 'x')))
    .limit(1);
  return destination !== undefined;
}

export async function scheduleForAssistant(
  deps: PostingDeps, assistant: LiveAssistant, args: PostingArgs, now: boolean, verifyReview?: VerifyReview,
): Promise<ToolAnswer> {
  const { db, appUrl } = deps;
  const tool = now ? 'post_now' : 'schedule_post';
  const nothing = now ? 'Nothing was posted.' : 'Nothing was scheduled.';
  const nothingNew = now ? 'Nothing new was posted.' : nothing;
  const draftLink = `${appUrl}/drafts/${args.draftId.toLowerCase()}`;
  if (!assistant.canPost) {
    const help = await draftsOnlyHelp(db, assistant, args.socialAccountIds, appUrl, args.draftId);
    return refused(`${sentenceName(assistant.name)} can only write drafts. ${nothing} ${help}`);
  }
  // Changing a draft's selected accounts does not change its revision. Never fill in the audience from the draft.
  if (!args.socialAccountIds?.length) return refused(`${nothing} Send the exact \`socialAccountIds\` the person approved.`);
  // Check the shape of a timed request before looking for a saved answer.
  let at: Date | 'now' = 'now';
  if (!now) {
    if (args.publishAt === undefined) return refused(`The request had no time in it. ${nothing} Send \`publishAt\`, or use post_now.`);
    if (!ISO_TIME.test(args.publishAt) || Number.isNaN(Date.parse(args.publishAt))) {
      return refused(`Builtiz couldn't read the time. ${nothing} Send \`publishAt\` as a date and time with its offset, like \`2027-01-12T09:05:00-08:00\`.`);
    }
    at = new Date(args.publishAt);
  } else if (args.publishAt !== undefined) {
    return refused(`post_now has no time. ${nothing} Use schedule_post to choose a time.`);
  }

  // The same draft and social accounts whatever the case or order of their ids, so a repeat is found.
  const targets = [...new Set(args.socialAccountIds.map((id) => id.toLowerCase()))];
  const explicit = {
    ...args,
    draftId: args.draftId.toLowerCase(),
    socialAccountIds: [...targets].sort(),
  };
  const includesX = await hasXDestination(db, assistant.accountId, targets);
  const reviewInBuiltiz = `The person can review the exact destinations, words, files and time, then confirm in Builtiz: ${draftLink}`;
  const literalHash = requestHash(tool, explicit);
  const publishAt = at === 'now' ? undefined : at.toISOString();
  const canonicalHash = publishAt === undefined ? undefined : TIMED_REQUEST_PREFIX + requestHash(tool, { ...explicit, publishAt });
  // Keep the literal hash readable by the previous API during a rollout or rollback.
  const savedCanonicalHash = sql<string | null>`${assistantActions.answer}->>'canonicalHash'`;
  // A host may retry an old, implicit-audience call with explicit IDs after refreshing its tool list.
  // The older action has no account list to compare. Never let a retry override an Undo.
  const implicit = requestHash(tool, { draftId: explicit.draftId, revision: args.revision, publishAt: args.publishAt });
  const hashes = canonicalHash === undefined ? [literalHash, implicit] : [canonicalHash, literalHash, implicit];
  // Only the rows this request wrote. Read their approval and destination together, without replacement account details.
  const currentPosts = (reader: Database | TxDatabase, ids: string[]) => reader
    .select({ id: posts.id, status: posts.status, problem: posts.problem, socialAccountId: posts.socialAccountId, network: posts.network, publishAt: posts.publishAt, approvedAt: posts.approvedAt, version: postVersion })
    .from(posts)
    .where(and(eq(posts.accountId, assistant.accountId), eq(posts.draftId, args.draftId.toLowerCase()), inArray(posts.id, ids)));
  type CurrentPost = Awaited<ReturnType<typeof currentPosts>>[number];
  const matchesApproval = (row: CurrentPost, original: { publishAt: string }, destination: string | null | undefined, approvedAt: number | undefined) =>
    row.socialAccountId === destination && row.publishAt.toISOString() === original.publishAt && row.approvedAt.getTime() === approvedAt;
  const checkPost = () => refused(`Builtiz received this request. The post may have changed. Check the post in Builtiz before trying again: ${draftLink}`);
  // Only a cancellation by this assistant that predates the initial check can allow a fresh request.
  // A person's Undo or Unschedule always stops a repeat.
  let initialCancellation: string | undefined;
  const repeat = async (reader: Database | TxDatabase, phase: 'initial' | 'recheck'): Promise<ToolAnswer | undefined> => {
    // An older hash used the timestamp exactly as written. Its time can be checked from the saved answer, but a
    // different spelling of that time cannot prove the old revision or targets. Ask the person to check the post.
    const matchesHash = inArray(assistantActions.requestHash, hashes);
    const timedActions = canonicalHash === undefined ? undefined : and(
      eq(assistantActions.draftId, explicit.draftId),
      eq(assistantActions.tool, tool),
      or(eq(savedCanonicalHash, canonicalHash), and(isNull(savedCanonicalHash), notLike(assistantActions.requestHash, `${TIMED_REQUEST_PREFIX}%`))),
    );
    const recent = await reader
      .select({ id: assistantActions.id, hash: assistantActions.requestHash, canonicalHash: savedCanonicalHash, answer: assistantActions.answer, postId: assistantActions.postId, createdAt: assistantActions.createdAt })
      .from(assistantActions)
      .where(and(eq(assistantActions.assistantId, assistant.id), or(matchesHash, timedActions), gt(assistantActions.createdAt, sql`now() - make_interval(mins => ${REPEAT_MINUTES})`)))
      .orderBy(desc(assistantActions.createdAt));
    const matches = (action: (typeof recent)[number]) => hashes.includes(action.hash) || (canonicalHash !== undefined && action.canonicalHash === canonicalHash);
    const before = recent.find((action) => {
      if (matches(action)) return true;
      const savedPosts = (action.answer as StoredScheduleAnswer).data?.posts;
      return !savedPosts?.length || savedPosts.some((post) => post.publishAt === publishAt);
    });
    if (!before) return initialCancellation === undefined ? undefined : checkPost();
    if (before.hash === implicit) {
      return refused(`Builtiz received an earlier request without a list of accounts. ${nothingNew} Check the post in Builtiz before trying again: ${draftLink}`);
    }
    if (!matches(before)) return checkPost();
    const saved = before.answer as StoredScheduleAnswer | { pending: true };
    if ('pending' in saved) return checkPost();
    const { canonicalHash: _canonicalHash, destinations, holdProblems, undoWithheld, undoVersions: _undoVersions, ...stored } = saved;
    const confirmed = stored.data?.posts ?? [];
    const ids = confirmed.map((one) => one.id);
    if (ids.length === 0 && before.postId) ids.push(before.postId);
    if (ids.length === 0) return checkPost();
    const rows = await currentPosts(reader, ids);
    // Earlier receipts may contain X-provided handles. A retry can check the existing post without returning old text.
    if (!verifyReview && (includesX || rows.some(row => row.network === 'x') || confirmed.some(post => post.network === 'X'))) return checkPost();
    // A move keeps the post ID. Never repeat the old destination or name its replacement, even if the assistant
    // was allowed both. Before we stored the pairs, only a single explicit target proves which account it was.
    for (const row of rows) {
      if (row.status !== 'scheduled' && row.status !== 'on_hold' && row.status !== 'canceled') continue;
      const original = confirmed.find((one) => one.id === row.id);
      const account = destinations ? destinations[row.id] : targets.length === 1 ? targets[0] : undefined;
      // Both timestamps start at the same transaction's now(). Update post renews the approval, even for images.
      if (!original || !matchesApproval(row, original, account, before.createdAt.getTime())) return checkPost();
      if (row.status !== 'canceled' && original.state !== row.status) return checkPost();
      if (row.status === 'on_hold' && holdProblems?.[row.id] !== row.problem) return checkPost();
    }
    const moved = ids.filter((id) => {
      const row = rows.find((one) => one.id === id);
      return !row || row.status === 'canceled';
    });
    if (moved.length === 0) {
      // Still as answered: the stored words. Once one started, posted or failed, its state now, never "not posted yet".
      if (rows.every((row) => row.status === 'scheduled' || row.status === 'on_hold')) return undoWithheld ? checkPost() : stored;
      return refused(`You already asked for this, and Builtiz did it. ${now ? 'Nothing else was posted.' : 'Nothing else was scheduled.'} Its post may be posting or posted now: read it with get_draft, or the person can see it in Builtiz: ${draftLink}`);
    }
    if (verifyReview) return checkPost();
    const own = await reader
      .select({
        id: assistantActions.id,
        postId: assistantActions.postId,
        version: sql<string | null>`${assistantActions.answer}->>'canceledVersion'`,
        history: sql<string | null>`${assistantActions.answer}->>'destinationHistory'`,
        selectionVersion: sql<string | null>`${assistantActions.answer}->>'selectionVersion'`,
      })
      .from(assistantActions)
      .where(and(eq(assistantActions.assistantId, assistant.id), eq(assistantActions.outcome, 'unscheduled'), inArray(assistantActions.postId, moved)));
    const cancellations = moved.map((id) => {
      const row = rows.find((row) => row.id === id && row.status === 'canceled');
      const receipt = row && own.find((action) => action.postId === id && action.version === row.version);
      return row?.socialAccountId && receipt ? { account: row.socialAccountId, receipt } : undefined;
    });
    if (cancellations.every((one) => one !== undefined)) {
      // A partial receipt only records newly written posts, so it can't prove the person left the other targets alone.
      if (!targets.every((target) => rows.some((row) => row.socialAccountId === target))) return checkPost();

      if (cancellations.some(({ receipt }) => receipt.selectionVersion === null)) {
        // A receipt without the choice version cannot distinguish another post on an unrelated account
        // from a replacement moved there. Only allow a repeat when there is no unrecorded post at all.
        const [other] = await reader.select({ id: posts.id }).from(posts)
          .where(and(eq(posts.accountId, assistant.accountId), eq(posts.draftId, explicit.draftId), notInArray(posts.id, ids)))
          .limit(1);
        if (other) return checkPost();
      }
      for (const canceled of cancellations) {
        const version = await selectionVersion(reader, assistant.accountId, explicit.draftId, canceled.account);
        if (!version || (canceled.receipt.selectionVersion !== null && version !== canceled.receipt.selectionVersion)) return checkPost();
        const history = await destinationHistory(reader, assistant.accountId, explicit.draftId, canceled.account);
        // Older receipts only prove the canceled row. Any sibling makes their destination history ambiguous.
        if (canceled.receipt.history === null ? history.count !== 1 : history.fingerprint !== canceled.receipt.history) return checkPost();
      }
      // A slow duplicate can span a whole schedule and cancellation, even after an earlier cancellation.
      // Only the exact actions already visible when this call began can justify starting again.
      const cancellation = JSON.stringify([before.id, ...cancellations.map(({ receipt }) => receipt.id).sort()]);
      if (phase === 'initial') initialCancellation = cancellation;
      else if (cancellation !== initialCancellation) return checkPost();
      return undefined;
    }
    if (moved.length !== ids.length || rows.length !== ids.length) return checkPost();
    return refused(`This post was moved back to drafts in Builtiz after you asked for it. ${nothingNew} If the person wants it again, they can schedule it in Builtiz: ${draftLink}`);
  };
  // Read the schedule and any cancellations from one snapshot. Release it before external checks.
  const earlier = await inTransaction(db, async ({ db: tx }) => {
    await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`);
    return repeat(tx, 'initial');
  });
  if (earlier) return earlier;

  // Only new requests need enough lead time. A repeat can ask about a post that is already due.
  if (at !== 'now') {
    const reason = refuseTime(at);
    if (reason) return refused(reason.startsWith('That time has passed') ? `That time has passed. ${nothing} Send a later \`publishAt\`, or use post_now.` : `That time is more than a year away. ${nothing} Send a time within a year.`);
    if (at.getTime() < Date.now() + ASSISTANT_POST_NOW_MINUTES * 60_000) {
      return refused(`That time is less than ${ASSISTANT_POST_NOW_MINUTES} minutes away. ${nothing} Send a later \`publishAt\`, or use post_now. It waits ${ASSISTANT_POST_NOW_MINUTES} minutes, and the person can undo it until then.`);
    }
  }

  const draft = await readDraft(db, assistant.accountId, args.draftId.toLowerCase());
  if (!draft) return refused(`Builtiz couldn't find this draft. It may have been deleted. ${nothing}`);
  // No part of a multi-network request that includes X may be scheduled without the person's in-app review.
  if (includesX && !verifyReview) return refused(`${X_PERSON_ONLY} ${nothing} ${reviewInBuiltiz}`);
  // TikTok's terms are agreed to on the post in Builtiz, by the person (posts.ts, `TIKTOK_ELSEWHERE`): said in the
  // assistant's own terms, with what it can send instead.
  if (await anyTikTok(db, assistant.accountId, targets)) {
    return refused(`Only the person can schedule a TikTok post, in Builtiz, where TikTok asks them to agree to its terms. ${nothing} To ${now ? 'post' : 'schedule'} the rest, send \`socialAccountIds\` without the TikTok account. The person schedules the TikTok post here: ${draftLink}`);
  }

  // Named before the transaction so the refusal can say which account; checked again inside it.
  const notAllowed = await refuseAccounts(db, assistant, targets, appUrl);
  if (notAllowed) return refused(`${notAllowed.reason} ${nothing} ${notAllowed.more}`);
  const youtube = await refuseYoutube(db, assistant.accountId, draft, targets, nothing, draftLink);
  if (youtube) return refused(youtube);

  const timeZone = await zoneOf(db, assistant.accountId);
  let undo: { id: string; token: string } | undefined;
  // Post now, or a time within the hour by the database clock (read in `beforeWrite`): the person is emailed at once
  // with an Undo, unless the account turned these email notices off (also read there, under the account's lock).
  let emails = now;
  let writtenPosts: Post[] = [];
  let writtenLeftOut: ScheduleLeftOut[] = [];
  let storedAs: string | undefined;
  let approvalTime: number | undefined;
  let repeatAtWrite: ToolAnswer | undefined;
  // Kept only in the action record, outside the tool's public data, including when the plan changes the answer.
  let destinations: Record<string, string | null> = {};
  let undoVersions: Record<string, string> = {};
  const receipt = (answer: ToolAnswer): StoredScheduleAnswer => ({
    ...answer,
    ...(canonicalHash === undefined ? {} : { canonicalHash }),
    destinations,
    undoVersions,
    holdProblems: Object.fromEntries(writtenPosts.filter((post) => post.state === 'on_hold').map((post) => [post.id, post.problem])),
  });
  const by: ScheduledBy = {
    assistantId: assistant.id,
    postNowSeconds: ASSISTANT_POST_NOW_MINUTES * 60,
    async beforeWrite(tx) {
      // Disconnect and Settings change this row under its lock; a call that comes after them sees what they wrote.
      const [live] = await tx
        .select({ canPost: assistants.canPost })
        .from(assistants)
        .where(and(eq(assistants.id, assistant.id), isNull(assistants.disconnectedAt)))
        .for('share');
      if (!live) return { reason: 'This AI assistant is no longer connected to Builtiz.', more: 'Connect Builtiz again in your AI assistant.' };
      if (!live.canPost) return { reason: `${sentenceName(assistant.name)} can only write drafts.`, more: await draftsOnlyHelp(tx, assistant, targets, appUrl, draft.id) };
      // The draft lock makes this check and the action insert take turns. A slower duplicate must see the first
      // action even if its posts have since been moved back to drafts and there is room for a new one.
      repeatAtWrite = await repeat(tx, 'recheck');
      if (repeatAtWrite) return { reason: repeatAtWrite.sentence };
      // The 5-minute floor again by the database's clock, after any wait for the draft's lock: the API's clock can run ahead.
      if (at !== 'now') {
        // The same clock says whether it is due within the hour, so it gets the email and its Undo.
        const [{ tooSoon, within } = { tooSoon: false, within: false }] = (
          await tx.execute(
            sql`select ${at.toISOString()}::timestamptz < clock_timestamp() + make_interval(mins => ${ASSISTANT_POST_NOW_MINUTES}) as "tooSoon", ${at.toISOString()}::timestamptz <= clock_timestamp() + make_interval(mins => ${ASSISTANT_EMAIL_WITHIN_MINUTES}) as within`,
          )
        ).rows as Array<{ tooSoon: boolean; within: boolean }>;
        emails = within;
        if (tooSoon) return { reason: `That time is less than ${ASSISTANT_POST_NOW_MINUTES} minutes away.`, more: `Send a later \`publishAt\`, or use post_now. It waits ${ASSISTANT_POST_NOW_MINUTES} minutes, and the person can undo it until then.` };
      }
      // The destination rows are already locked by schedule. Confirm that the X requirement still holds.
      if (!verifyReview && await hasXDestination(tx, assistant.accountId, targets)) {
        return { reason: X_PERSON_ONLY, more: reviewInBuiltiz };
      }
      const again = await refuseAccounts(tx, assistant, targets, appUrl);
      if (again) return again;
      // A post Builtiz paused after a restore (restore-settle.ts) may be on its network already, and the person may
      // have changed it after the backup: only they settle it, in the app. The app's own Schedule would set it aside
      // for a new post; an assistant's call never does.
      const [paused] = await tx
        .select({ id: posts.id })
        .from(posts)
        .where(and(eq(posts.accountId, assistant.accountId), eq(posts.draftId, draft.id), eq(posts.status, 'on_hold'), eq(posts.problem, 'posting_paused'), inArray(posts.socialAccountId, targets)))
        .limit(1);
      if (paused) return { reason: 'Builtiz paused this post after it went back to a copy of its data.', more: `The person can post it as planned or change it in Builtiz: ${draftLink}` };
      // The account's row, then the count: two calls at once take turns here. `no key update` leaves the inserts of
      // other rows that name the account (a draft saved meanwhile) free.
      const [settings] = await tx.select({ assistantPostEmails: accounts.assistantPostEmails }).from(accounts).where(eq(accounts.id, assistant.accountId)).for('no key update');
      // Email notices off (the account's setting): no email and no Undo link, whose secret lives only in the email.
      // The wait, "Scheduled by" and the app's own Unschedule stay.
      if (settings && !settings.assistantPostEmails) emails = false;
      if ((await assistantPostsToday(tx, assistant.accountId)) >= ASSISTANT_POSTS_PER_DAY) {
        return { reason: `The person's AI assistants have used all ${ASSISTANT_POSTS_PER_DAY} scheduling or posting requests today.`, more: `The limit resets tomorrow. The person can schedule it in Builtiz: ${draftLink}` };
      }
      // Schedule already holds the draft and destination rows. This also runs while the assistant and account are locked.
      if (verifyReview) return verifyReview(tx, { ...assistant, canPost: live.canPost });
      return undefined;
    },
    async afterWrite(tx, written, leftOut) {
      if (verifyReview && written.length !== targets.length) {
        throw new ReviewTargetsChanged(leftOut[0]?.reason ?? 'The reviewed social accounts changed.');
      }
      if (emails) {
        const token = randomBytes(32).toString('base64url');
        const last = Math.max(...written.map((post) => Date.parse(post.publishAt)));
        const [row] = await tx
          .insert(undoLinks)
          .values({
            accountId: assistant.accountId,
            draftId: draft.id,
            postIds: written.map((post) => post.id),
            tokenHash: hashToken(token),
            expiresAt: new Date(last + UNDO_LINK_AFTER_MINUTES * 60_000),
          })
          .returning({ id: undoLinks.id });
        undo = { id: row!.id, token };
      }
      // In the order the assistant named the social accounts, as the answer and the email say them.
      written = [...written].sort((a, b) => targets.indexOf(a.socialAccount?.id ?? '') - targets.indexOf(b.socialAccount?.id ?? ''));
      writtenPosts = written;
      writtenLeftOut = leftOut;
      destinations = Object.fromEntries(written.map((post) => [post.id, post.socialAccount?.id ?? null]));
      undoVersions = Object.fromEntries((await currentPosts(tx, written.map(({ id }) => id))).map(({ id, version }) => [id, version]));
      const [action] = await tx.insert(assistantActions).values({
        accountId: assistant.accountId,
        assistantId: assistant.id,
        tool,
        requestHash: literalHash,
        draftId: draft.id,
        postId: written[0]?.id ?? null,
        outcome: now ? 'posting_soon' : 'scheduled',
        // Repeats must see the action while the plan and Undo notice are still being checked.
        answer: {
          ...checkPost(),
          data: { posts: written.map(({ id }) => ({ id })) },
          pending: true,
          ...(canonicalHash === undefined ? {} : { canonicalHash }),
        },
      }).returning({ id: assistantActions.id, createdAt: assistantActions.createdAt });
      storedAs = action!.id;
      approvalTime = action!.createdAt.getTime();
    },
  };

  const readEarlier = deps.readFirst;
  const readFirst: ReadFirst | undefined = now && readEarlier
    ? async (...input) => {
        const read = await readEarlier(...input);
        if ('refusal' in read && read.refusal.outcome === undefined) {
          return { refusal: { ...read.refusal, outcome: nothingNew } };
        }
        return read;
      }
    : readEarlier;
  const result = await schedule(db, deps.queue, assistant.accountId, draft.id, { revision: args.revision, publishAt: at, socialAccountIds: targets }, deps.check, by, readFirst).catch((error: unknown) => {
    if (error instanceof ReviewTargetsChanged) return { kind: 'refused' as const, reason: error.message };
    throw error;
  });
  if (repeatAtWrite) return repeatAtWrite;
  switch (result.kind) {
    case 'created': {
      let stored = postedAnswer(writtenPosts, writtenLeftOut, now, emails, timeZone, appUrl, assistant.id, storedAs!);
      let postChanged = false;
      let undoWithheld = false;
      // Scheduling again into another plan month frees the place the replaced post had (`settleAfterChange`).
      const ran = deps.settled ? await deps.settled(assistant.accountId) : (await deps.changed?.(assistant.accountId), true);
      // The settle may have put one of these posts on hold for the plan, or sent a held one back to waiting: the
      // answer, and the one kept for the same call again, say the posts as they stand after it. A settle that did
      // not run to its end proves nothing: the answer then says the plan is still being checked, never "Scheduled".
      if (deps.settled || deps.changed) {
        const rows = await currentPosts(db, writtenPosts.map((post) => post.id));
        const settled: Post[] = [];
        for (const post of writtenPosts) {
          const row = rows.find((one) => one.id === post.id);
          if (!row || (row.status !== 'scheduled' && row.status !== 'on_hold')) continue;
          if (!matchesApproval(row, post, destinations[post.id], approvalTime)) continue;
          // The plan can hold or release a post. Keep the approved account and content, never a replacement's.
          settled.push({ ...post, state: row.status, problem: POST_PROBLEMS.find((problem) => problem === row.problem) ?? null });
        }
        if (settled.length !== writtenPosts.length) {
          postChanged = true;
          // Keep Undo for any remaining post, without repeating a time or account that may have changed.
          if (undo && !rows.some((row) => row.status === 'scheduled' || row.status === 'on_hold')) {
            undo = undefined;
            // If the person restores a canceled row, the saved schedule must not promise the withheld email.
            undoWithheld = true;
          }
        } else if (!ran || settled.some((post, at) => post.state !== writtenPosts[at]!.state || post.problem !== writtenPosts[at]!.problem)) {
          writtenPosts = settled;
          stored = postedAnswer(settled, writtenLeftOut, now, emails, timeZone, appUrl, assistant.id, storedAs!, !ran);
        }
      }
      // The mail is given a moment, never the answer: a slow mail service would keep the assistant waiting past the
      // web app's 15 seconds, and it would be told to try again for a post that is already going.
      if (undo) await Promise.race([emailUndo(deps, assistant, writtenPosts, undo, timeZone, now, postChanged), new Promise((resolve) => setTimeout(resolve, UNDO_EMAIL_WAIT_MS).unref())]);
      if (storedAs) await db.update(assistantActions).set({ answer: { ...receipt(stored), undoWithheld } }).where(eq(assistantActions.id, storedAs));
      if (undo && !postChanged) {
        const rows = await currentPosts(db, writtenPosts.map((post) => post.id));
        postChanged = writtenPosts.some((post) => {
          const row = rows.find((one) => one.id === post.id);
          return !row || row.status !== post.state || row.problem !== post.problem || !matchesApproval(row, post, destinations[post.id], approvalTime);
        });
      }
      return postChanged ? checkPost() : stored;
    }
    case 'existing': {
      // The same call at the same moment: the first one's answer, now that it is written.
      const first = await repeat(db, 'recheck');
      if (first) return first;
      // Only the social accounts this call named, and what a network's own check left out.
      const mine = result.posts.filter((post) => post.socialAccount && targets.includes(post.socialAccount.id));
      const left = (result.leftOut ?? []).map((one) => one.reason).join(' ');
      const answer = (sentence: string) => refused(left ? `${sentence} ${left}` : sentence);
      const unclear = mine.find((post) => post.state === 'checking' && post.problem === 'unclear');
      if (unclear) {
        const name = RULES[unclear.network].name;
        return answer(`Builtiz couldn't confirm an earlier post on ${name}. ${nothingNew} Ask the person to look on ${name}, then say in Builtiz whether the post is there: ${draftLink}`);
      }
      if (mine.some((post) => post.state === 'checking')) {
        return answer(`Builtiz is still checking whether an earlier post went out. ${nothingNew} Check the post in Builtiz: ${draftLink}`);
      }
      if (mine.some((post) => post.state === 'posting')) {
        return answer(`Builtiz is already posting this draft. ${nothingNew} Check the post in Builtiz: ${draftLink}`);
      }
      const waiting = mine.filter((post) => post.state === 'scheduled' || post.state === 'on_hold');
      if (waiting.length > 0) {
        const when = cityTime(new Date(waiting[0]!.publishAt), timeZone);
        return answer(`This draft is already scheduled for ${when} on ${list(waiting.map((post) => placeName(post.network, post.socialAccount?.handle, post.socialAccount?.name, { id: post.socialAccount?.id })))}. ${now ? 'Nothing else was posted.' : 'Nothing else was scheduled.'} To change its time, the person opens it in Builtiz: ${draftLink}`);
      }
      if (mine.length > 0 && mine.every((post) => post.state === 'posted')) {
        return answer(`This draft was already posted on those social accounts. ${nothingNew}`);
      }
      return checkPost();
    }
    case 'changed_elsewhere':
      return refused(`This draft changed after you read it. ${nothing} Read it again with get_draft, show the person the newest words, and send its revision.`);
    case 'not_yet':
      return refused(scheduleRefusal(result, nothingNew));
    case 'not_found':
    case 'refused':
      return refused(scheduleRefusal(result, nothing));
  }
}

/**
 * Explain what a YouTube post still needs. Assistants can reuse a saved video and set its title and visibility.
 * The person uploads new files and answers made for kids in Builtiz.
 * Read before the schedule only to say whose step it is: `schedule()` checks the same again inside its transaction,
 * after the draft's lock, and refuses with nothing written.
 */
async function refuseYoutube(db: Database, accountId: string, draft: Draft, targets: string[], nothing: string, draftLink: string): Promise<string | undefined> {
  const [toYoutube] = await db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(and(eq(socialAccounts.accountId, accountId), inArray(socialAccounts.id, targets), eq(socialAccounts.network, 'youtube')))
    .limit(1);
  if (!toYoutube) return undefined;
  if (!chooseImages('youtube', draft.media ?? [], draft.mediaChoices ?? {}).some((one) => one.kind === 'video')) return `YouTube needs a video. ${nothing} Reuse a saved video with attach_draft_media or ask the person to upload it in Builtiz: ${draftLink}`;
  const problem = youtubeDetailsProblem(draft.networkDetails?.youtube);
  if (!problem) return undefined;
  const { reason } = youtubeDetailsSentence(problem);
  const show = 'with update_draft, and show the person the new revision.';
  switch (problem) {
    case 'made_for_kids_missing':
      return `${reason} ${nothing} Only the person can answer it, in Builtiz: ${draftLink}`;
    case 'title_missing':
    case 'visibility_missing':
      return `${reason} ${nothing} Send \`videoTitle\` and \`visibility\` in \`youtube\` ${show}`;
    case 'title_too_long':
      return `${reason} ${nothing} Send a shorter \`videoTitle\` ${show}`;
    case 'title_characters':
      return `${reason} ${nothing} Remove them from \`videoTitle\` ${show}`;
  }
}

/** The answer for posts just written: when, where, and what waits on hold or was left out. */
function postedAnswer(written: Post[], leftOut: ScheduleLeftOut[], now: boolean, emails: boolean, timeZone: string | null, appUrl: string, assistantId: string, submissionId: string, planUnchecked = false): ToolAnswer {
  const going = written.filter((post) => post.state === 'scheduled');
  const held = written.filter((post) => post.state === 'on_hold');
  const first = written[0]!;
  const at = new Date(first.publishAt);
  const where = (some: Post[]) => list(some.map((post) => placeName(post.network, post.socialAccount?.handle, post.socialAccount?.name, { id: post.socialAccount?.id })));
  const parts: string[] = [];
  const draftLink = `${appUrl}/drafts/${first.draftId}`;
  if (going.length > 0 && planUnchecked) {
    // The plan's settle yielded to another change: whether the plan covers these posts is not known yet.
    const undo = emails ? 'Builtiz is emailing the person a link to undo it. The person can also unschedule it in Builtiz until then' : 'The person can unschedule it in Builtiz until then';
    const start = `Builtiz is still checking the person's plan for this post on ${where(going)}. Its time is ${now ? cityClock(at, timeZone) : cityTime(at, timeZone)}. It waits on hold if the plan does not cover it.`;
    parts.push(now ? `${start} Nothing is posted yet. Read it with get_post before you tell the person it will post. ${undo}: ${draftLink}` : `${start} Read it with get_post before you tell the person it is scheduled. ${undo}: ${draftLink}`);
  } else if (going.length > 0) {
    // Said before the email is sent: "is emailing", never "emailed", and the way to stop it in Builtiz too.
    parts.push(
      now
        ? emails
          ? `Builtiz will post this on ${where(going)} at ${cityClock(at, timeZone)}. Nothing is posted yet. Builtiz is emailing the person a link to undo it, and the person can also unschedule it in Builtiz until then: ${draftLink}`
          : `Builtiz will post this on ${where(going)} at ${cityClock(at, timeZone)}. Nothing is posted yet. The person can unschedule it in Builtiz until then: ${draftLink}`
        : emails
          ? `Scheduled for ${cityTime(at, timeZone)} on ${where(going)}. Builtiz is emailing the person a link to undo it. The person can also unschedule it in Builtiz until then.`
          : `Scheduled for ${cityTime(at, timeZone)} on ${where(going)}. The person can unschedule it in Builtiz until then.`,
    );
  } else {
    parts.push(now ? 'Nothing is posted yet.' : 'Nothing is scheduled to post yet.');
  }
  // Each account on hold by its own name, with what reconnecting does: it posts at its time only if that is still ahead.
  for (const post of held) {
    // Held for the plan: why, what Builtiz does, and the steps for the assistant to tell the person. No way the plan
    // comes to cover it is named (docs/ui-copy.md).
    if (post.problem === 'needs_plan') {
      parts.push(`The post for ${placeName(post.network, post.socialAccount?.handle, post.socialAccount?.name, { id: post.socialAccount?.id })} is on hold, because the person's plan does not cover it in its month. Builtiz posts it at its time if the plan covers it by then. Tell the person they can change its time or move it to drafts in Builtiz: ${draftLink}`);
      continue;
    }
    const network = post.network === 'test' ? 'This network' : RULES[post.network].name;
    const reconnect = post.socialAccount && post.socialAccount.state !== 'disconnected'
      ? reviewAccessPath('social', assistantId, post.socialAccount.id)
      : '/social-accounts';
    parts.push(`The post for ${placeName(post.network, post.socialAccount?.handle, post.socialAccount?.name, { id: post.socialAccount?.id })} is on hold, because ${network} needs reconnecting. It posts at its time only if the person reconnects it first: ${appUrl}${reconnect}`);
  }
  for (const left of leftOut) parts.push(left.reason);
  return {
    sentence: parts.join(' '),
    data: {
      submissionId,
      posts: written.map((post) => ({ id: post.id, ...(post.state === 'scheduled' ? { undoUntil: post.publishAt } : {}), state: post.state, publishAt: post.publishAt, ...(timeZone ? { publishAtLocal: localTime(post.publishAt, timeZone) } : {}), network: post.network === 'test' ? 'test' : RULES[post.network].name, handle: post.network === 'x' ? null : post.socialAccount?.handle ?? null, ...(post.network === 'x' ? { accountName: xAccountLabel(post.socialAccount?.id) } : {}), ...(post.network === 'telegram' && !post.socialAccount?.handle ? { accountName: post.socialAccount?.name ?? null } : {}) })),
      leftOut: leftOut.map((left) => ({ socialAccountId: left.socialAccountId, reason: left.reason })),
      ...(planUnchecked && going.length > 0 ? { planCheck: 'pending' } : {}),
      link: `${appUrl}/drafts/${first.draftId}`,
      timeZone,
    },
  };
}

/**
 * Why this assistant may not post to one of `ids`, naming the first such account, or undefined when it may post to
 * all of them. An id that is not a connected social account of the account is not named (it may be anyone's).
 */
async function refuseAccounts(db: Database | TxDatabase, assistant: LiveAssistant, ids: string[], appUrl: string): Promise<Required<Refusal> | undefined> {
  const rows = await accessDestinations(db, assistant, ids);
  if (rows.length < ids.length) return { reason: ids.length > 1 ? 'One of those social accounts is not connected.' : 'That social account is not connected.', more: 'Read them with list_social_accounts.' };
  const barred = rows.filter(row => row.allowed === null);
  if (barred.length) {
    const who = (row: typeof barred[number]) => placeName(row.network, row.handle, row.name, { id: row.id });
    return {
      reason: `${sentenceName(assistant.name)} may not post to ${list(barred.map(who))}.`,
      more: `Review assistant access in Builtiz. Confirm the post again after changing access.\n${barred.map(row => `${who(row)}: ${accessLink(appUrl, assistant, row.id)}`).join('\n')}`,
    };
  }
  return undefined;
}

// The owner can undo the pending post directly, without authorizing future posts.
function managePost(post: Post, assistant: LiveAssistant, appUrl: string): string {
  const direct = `The person can manage the post in Builtiz: ${appUrl}/drafts/${post.draftId}`;
  if (post.state !== 'scheduled' && post.state !== 'on_hold') return `Check the post in Builtiz: ${appUrl}/drafts/${post.draftId}`;
  if (!post.socialAccount || post.network === 'tiktok' || post.socialAccount.state === 'disconnected') return direct;
  return `${direct}\nReview assistant access: ${accessLink(appUrl, assistant, post.socialAccount.id)}`;
}

async function draftsOnlyUnschedule(db: Database | TxDatabase, assistant: LiveAssistant, appUrl: string, id: string) {
  const post = await readPost(db, assistant.accountId, id);
  const help = post && (post.state === 'scheduled' || post.state === 'on_hold')
    ? managePost(post, assistant, appUrl)
    : `The person can check the calendar in Builtiz: ${appUrl}/calendar`;
  return refused(`${sentenceName(assistant.name)} can only write drafts, so it can't unschedule posts. Nothing was changed. ${help}`);
}

/**
 * unschedule_post: one waiting post back to drafts, as the app's Unschedule does for one social account, by the
 * same conditional update the claim races against. Only a post on a social account this assistant may post to.
 */
export async function unscheduleForAssistant(deps: PostingDeps, assistant: LiveAssistant, args: { id: string }): Promise<ToolAnswer> {
  const id = args.id.toLowerCase();
  if (!assistant.canPost) return draftsOnlyUnschedule(deps.db, assistant, deps.appUrl, id);
  const gone = 'This AI assistant is no longer connected to Builtiz. Nothing was changed. Connect Builtiz again in your AI assistant.';
  const answer = await unscheduleInOne(deps, assistant, args, id, gone);
  // The place it freed in a plan month: the next post held for the plan goes back to waiting.
  if (!answer.refused) await deps.changed?.(assistant.accountId);
  return answer;
}

async function unscheduleInOne({ db, appUrl }: PostingDeps, assistant: LiveAssistant, args: { id: string }, id: string, gone: string): Promise<ToolAnswer> {
  return inTransaction(db, async ({ db: tx }) => {
    const [live] = await tx
      .select({ canPost: assistants.canPost })
      .from(assistants)
      .where(and(eq(assistants.id, assistant.id), isNull(assistants.disconnectedAt)))
      .for('share');
    if (!live) return refused(gone);
    if (!live.canPost) return draftsOnlyUnschedule(tx, assistant, appUrl, id);
    // A destination change can hold the post lock. Wait for it before reading the destination and checking access.
    const [locked] = await tx
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.accountId, assistant.accountId), eq(posts.id, id)))
      .for('no key update');
    const post = locked && await readPost(tx, assistant.accountId, id);
    if (!post) return refused("Builtiz couldn't find this post. It may have been moved to drafts. Nothing was changed.");
    if (post.network === 'tiktok') {
      return refused(`Only the person can unschedule a TikTok post, in Builtiz. Nothing was changed. ${managePost(post, assistant, appUrl)}`);
    }
    if (!post.socialAccount) return refused(`This post has no social account, so ${assistant.name} can't change it. Nothing was changed. The person can unschedule it in Builtiz.`);
    const [allowed] = await tx
      .select({ id: assistantSocialAccounts.socialAccountId })
      .from(assistantSocialAccounts)
      .where(and(eq(assistantSocialAccounts.assistantId, assistant.id), eq(assistantSocialAccounts.socialAccountId, post.socialAccount.id)));
    if (!allowed) {
      return refused(`${sentenceName(assistant.name)} may not change posts on ${placeName(post.network, post.socialAccount.handle, post.socialAccount.name, { id: post.socialAccount.id })}. Nothing was changed. ${managePost(post, assistant, appUrl)}`);
    }
    const result = await cancel(tx as unknown as Database, assistant.accountId, id);
    switch (result.kind) {
      case 'not_found':
        return refused("Builtiz couldn't find this post. It may have been moved to drafts. Nothing was changed.");
      case 'not_yet':
        return refused(`This post may still appear. Nothing was changed. Ask the person to check their social account again in ${LATE_SUCCESS_MINUTES} minutes.`);
      case 'refused':
        return refused(refusalSentence(result, 'Nothing was changed.'));
      // Only a press in Builtiz reads the network first (read-before-new-post.ts): waiting would never help here.
      case 'needs_read':
        return refused(`Builtiz has to check ${RULES[result.network].name} for this post before it can be moved, and only the person can start that. Nothing was changed. Ask them to open Failed in Builtiz and press "Move to drafts" on the post.`);
      case 'too_late': {
        if (result.post.state === 'checking') {
          const link = `${appUrl}/drafts/${result.post.draftId}`;
          if (result.post.problem === 'unclear') {
            const name = RULES[result.post.network].name;
            return refused(`Builtiz couldn't confirm whether this post went out on ${name}. Nothing was changed. Ask the person to look on ${name}, then say in Builtiz whether the post is there: ${link}`);
          }
          return refused(`Builtiz is checking whether this post went out. Nothing was changed. Check the post in Builtiz: ${link}`);
        }
        return refused(result.post.state === 'posted' ? 'This post was posted. Nothing was changed.' : 'Builtiz is posting this now. Nothing was changed.');
      }
      case 'done': {
        // One social account: the same post may still wait on others, and the answer says where.
        const others = (await readPostsOfDraft(tx, assistant.accountId, result.draftId)).filter((one) => one.state === 'scheduled' || one.state === 'on_hold');
        const still = others.length > 0 ? ` It is still scheduled on ${list(others.map((one) => placeName(one.network, one.socialAccount?.handle, one.socialAccount?.name, { id: one.socialAccount?.id })))}.` : '';
        const where = placeName(post.network, post.socialAccount.handle, post.socialAccount.name, { id: post.socialAccount.id });
        const moved = post.problem === 'not_on_network'
          ? `Moved the post on ${where} back to drafts. Ask the person to check ${RULES[post.network].name} before trying to post it again.`
          : `Unscheduled the post on ${where}.`;
        const answer: ToolAnswer = {
          sentence: `${moved}${still} Its draft is in Builtiz: ${appUrl}/drafts/${result.draftId}`,
          data: { post: { id, state: 'unscheduled' }, draftId: result.draftId, link: `${appUrl}/drafts/${result.draftId}` },
        };
        const [canceled] = await tx.select({ version: postVersion }).from(posts)
          .where(and(eq(posts.accountId, assistant.accountId), eq(posts.id, id)));
        const history = await destinationHistory(tx, assistant.accountId, result.draftId, post.socialAccount.id);
        const choice = await selectionVersion(tx, assistant.accountId, result.draftId, post.socialAccount.id);
        await tx.insert(assistantActions).values({ accountId: assistant.accountId, assistantId: assistant.id, tool: 'unschedule_post', requestHash: requestHash('unschedule_post', args), draftId: result.draftId, postId: id, outcome: 'unscheduled', answer: { ...answer, canceledVersion: canceled!.version, destinationHistory: history.fingerprint, selectionVersion: choice ?? null } });
        return answer;
      }
    }
  });
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The email for an assistant's Post now, or a post it scheduled within the hour (`kind`), sent once the posts are
 * written. Builtiz's words first; the assistant's name and the post's words, which come from outside, only on their
 * own lines, never in the subject. The link opens a page and stops nothing by itself (a mail scanner opens links
 * too), so the button never says it does.
 */
export function undoEmail(input: { to: string; assistant: string; posts: Post[]; timeZone: string | null; undoLink: string; settingsLink: string; now?: Date; kind?: 'now' | 'scheduled' }): Email {
  const asked = input.kind === 'scheduled' ? 'An AI assistant asked Builtiz to schedule this.' : 'An AI assistant asked Builtiz to post this now.';
  const first = input.posts[0]!;
  const at = cityTime(new Date(first.publishAt), input.timeZone, input.now);
  // A network with its own words posts those: the email shows the first, and says when others differ.
  const ownWords = input.posts.some((post) => post.text !== first.text) ? [say('Some networks post their own words. Builtiz shows them in the post.')] : [];
  // On hold for two reasons, each in its own words: a reconnect does nothing for a post the plan does not cover.
  const names = (some: Post[]) => list(some.map((post) => placeName(post.network, post.socialAccount?.handle, post.socialAccount?.name, { inEmail: true })));
  const forPlan = input.posts.filter((post) => post.state === 'on_hold' && post.problem === 'needs_plan');
  const held = input.posts.filter((post) => post.state === 'on_hold' && post.problem !== 'needs_plan');
  const going = input.posts.filter((post) => post.state !== 'on_hold');
  const heldWhere = names(held);
  const heldWords = held.length > 0 ? ` On ${heldWhere} it is on hold until you reconnect. It posts there at its time only if you reconnect first.` : '';
  const planWords = forPlan.length > 0 ? ` On ${names(forPlan)} it is on hold, because your plan does not cover it in its month. Builtiz posts it at its time if your plan covers it by then.` : '';
  const where = names(going);
  // Every account on hold: nothing posts at the time unless the person reconnects first, or the plan covers it by
  // then, and the email says so.
  const posting = going.length > 0;
  const opening = posting
    ? `${asked} Nothing is posted yet. Builtiz will post it at ${at} on ${where}.${heldWords}${planWords}`
    : held.length === 0
      ? `${asked} Nothing is posted yet. It is on hold on ${names(forPlan)}, because your plan does not cover it in its month. Builtiz posts it at ${at} if your plan covers it by then.`
      : `${asked} Nothing is posted yet. It is on hold on ${heldWhere} until you reconnect. It posts at ${at} only if you reconnect first.${planWords}`;
  const closing = posting
    ? `If you do nothing, it posts at ${at}.`
    : forPlan.length === 0
      ? 'If you do nothing and do not reconnect, it does not post.'
      : held.length === 0
        ? 'If you do nothing, it posts only if your plan covers it by then.'
        : 'If you do nothing and do not reconnect, it posts only where your plan covers it by then.';
  const words = Array.from(first.text).length > 500 ? `${Array.from(first.text).slice(0, 500).join('')}…` : first.text;
  return writeEmail({
    to: input.to,
    // At most 50 characters and no time: the body gives the time with its city (docs/ui-copy.md, "Email").
    subject: posting ? 'An AI assistant will post for you soon' : 'An AI assistant asked to post for you',
    preview: 'Nothing is posted yet. You can still stop it.',
    // Builtiz cannot see the chat, so the email never says the person agreed: it is how they find out if they did not.
    // The Undo link comes before the post's words, which come from outside and could hold a link of their own.
    blocks: [
      say(opening),
      say("To stop it, open the Undo page before then and press Undo. You don't need to sign in, and it works once:"),
      button('Open the Undo page', input.undoLink),
      say('If you did not say yes to this in the chat, press Undo. Then disconnect the assistant in Settings, under AI assistants:'),
      link('Open AI assistants', input.settingsLink),
      say(closing),
      box(`Assistant: ${input.assistant}`),
      say('The words:'),
      box(words),
      ...ownWords,
    ],
  });
}

/** The same email when the post changed while Builtiz was checking it: no time and no words, since both may be old. */
export function undoChangedEmail(input: { to: string; assistant: string; undoLink: string; settingsLink: string }): Email {
  return writeEmail({
    to: input.to,
    subject: 'An AI assistant asked to post for you',
    preview: 'A post is still waiting. You can still stop it.',
    blocks: [
      say('An AI assistant asked Builtiz to post for you. The post changed while Builtiz was checking it. A post is still waiting.'),
      say("To stop any posts still waiting from this request, open the Undo page and press Undo. You don't need to sign in, and it works once:"),
      button('Open the Undo page', input.undoLink),
      say('If you did not say yes to this in the chat, press Undo. Then disconnect the assistant in Settings, under AI assistants:'),
      link('Open AI assistants', input.settingsLink),
      box(`Assistant: ${input.assistant}`),
    ],
  });
}

/**
 * The longest a schedule or Post now waits for its Undo email before answering. The email still goes after; it is
 * logged if it fails. An in-memory or healthy mail service answers well inside it.
 */
export const UNDO_EMAIL_WAIT_MS = 3_000;

async function emailUndo(deps: PostingDeps, assistant: LiveAssistant, written: Post[], undo: { id: string; token: string }, timeZone: string | null, now: boolean, changed: boolean): Promise<void> {
  // Every post it wrote, those on hold too: one posts at its time if the person reconnects first.
  const going = written;
  if (going.length === 0) return;
  try {
    const [person] = await deps.db.select({ email: authUsers.email }).from(authUsers).where(eq(authUsers.id, assistant.userId));
    if (!person) return;
    const undoLink = `${deps.appUrl}/undo/${undo.id}#${undo.token}`;
    const settings = settingsLink(deps.appUrl);
    if (changed) {
      await deps.mailer.send(undoChangedEmail({ to: person.email, assistant: assistant.name, undoLink, settingsLink: settings }));
      return;
    }
    await deps.mailer.send(undoEmail({ to: person.email, assistant: assistant.name, posts: going, timeZone, undoLink, settingsLink: settings, kind: now ? 'now' : 'scheduled' }));
  } catch {
    // The post still waits for its time; the tool's answer gave the link to unschedule it in Builtiz too.
    // A mail refusal can echo an address, credentials, provider replies or the post's words.
    (deps.log ?? console.error)('[assistant-posting] the Undo email was not sent; private details omitted');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Undo from the email, without sign-in: the link's secret names the row. In one transaction the row is marked used
 * by a conditional update (so two presses at once make one Undo), then each of its posts is moved back to drafts by
 * the same conditional update as Move to drafts, so the claim and the Undo never both win.
 */
export async function undoByLink(db: Database, id: string, token: string, changed?: (accountId: string) => Promise<unknown>): Promise<UndoLinkAnswer> {
  let account: string | undefined;
  const answer = await undoInOne(db, id, token, (accountId) => void (account = accountId));
  // Places it freed in a plan month: the next posts held for the plan go back to waiting.
  if (account && answer.moved > 0) await changed?.(account);
  return answer;
}

async function undoInOne(db: Database, id: string, token: string, of: (accountId: string) => void): Promise<UndoLinkAnswer> {
  const none: UndoLinkAnswer = { outcome: 'unknown', moved: 0, kept: 0, checking: 0 };
  if (!UUID.test(id) || token.length < 20 || token.length > 100) return none;
  const tokenHash = hashToken(token);
  return inTransaction(db, async ({ db: tx }) => {
    const [used] = await tx
      .update(undoLinks)
      .set({ usedAt: sql`now()` })
      .where(and(eq(undoLinks.id, id.toLowerCase()), eq(undoLinks.tokenHash, tokenHash), isNull(undoLinks.usedAt), gt(undoLinks.expiresAt, sql`now()`)))
      .returning({ accountId: undoLinks.accountId, postIds: undoLinks.postIds });
    if (!used) {
      const [row] = await tx.select({ usedAt: undoLinks.usedAt }).from(undoLinks).where(and(eq(undoLinks.id, id.toLowerCase()), eq(undoLinks.tokenHash, tokenHash)));
      if (!row) return none;
      return { outcome: row.usedAt ? 'used' : 'ended', moved: 0, kept: 0, checking: 0 };
    }
    of(used.accountId);
    let moved = 0;
    let kept = 0;
    let checking = 0;
    for (const postId of used.postIds) {
      const result = await cancel(tx as unknown as Database, used.accountId, postId);
      if (result.kind === 'done') moved += 1;
      else if (result.kind === 'too_late' || result.kind === 'refused') kept += 1;
      // A send whose reply was lost: it may still turn out posted, so it is neither moved nor said to have started.
      else if (result.kind === 'not_yet' || result.kind === 'needs_read') checking += 1;
      // not_found: already moved back in Builtiz, which is what the person wanted.
    }
    const stayed = kept + checking;
    return { outcome: stayed === 0 ? 'undone' : moved === 0 ? 'too_late' : 'partly', moved, kept, checking };
  });
}

/** The worker's sweep: Undo links a week past their end. */
export async function forgetEndedUndoLinks(db: Database): Promise<number> {
  const gone = await db.delete(undoLinks).where(sql`${undoLinks.expiresAt} < now() - interval '7 days'`).returning({ id: undoLinks.id });
  return gone.length;
}

/**
 * The worker's sweep: an assistant's records older than 90 days. The daily limit reads 1 day, the repeat check 10
 * minutes; 90 days is what an activity list in Settings will show.
 */
export const ACTIONS_KEPT_DAYS = 90;
export async function forgetOldAssistantActions(db: Database): Promise<number> {
  const gone = await db
    .delete(assistantActions)
    .where(sql`${assistantActions.createdAt} < now() - make_interval(days => ${ACTIONS_KEPT_DAYS})`)
    .returning({ id: assistantActions.id });
  return gone.length;
}
