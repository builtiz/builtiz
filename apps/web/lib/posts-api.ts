/** Calls to the posts API (Schedule, the Scheduled and Posted lists, Change time, Update post, Move to drafts) and the account's time zone. */

import {
  isMovedPostToDrafts,
  isMovedToDrafts,
  isPost,
  isPostCounts,
  isPostEngagement,
  isPostPage,
  isPostRange,
  isScheduled,
  isUpdatedPosts,
  type MovedToDrafts,
  type Post,
  type ReviewedDestination,
  type ScheduleLeftOut,
  type PostCounts,
  type PostEngagement,
  type PostPage,
  type PostRange,
  type PostSummary,
  type PostView,
  type UpdatedPosts,
} from '@builtiz/contracts';
import { ACCOUNT_HEADER, ApiProblem } from './drafts-api';
import type { ReviewedScheduledTime } from './post-rows';
import type { RecoverMissedInput } from './missed-posts';
import type { ScheduleInput, TimeReview } from './schedule-actions';
import { currentAccount } from './current-account';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

export type { MovedToDrafts, Post, PostPage, PostRange, PostSummary, PostView, UpdatedPosts };

/**
 * The API refused, and said why in a sentence. The API's refusals about posts are already plain words
 * (docs/ui-copy.md), so a screen shows `sentence` as it is. Null when the answer had none (a lost connection).
 */
export class ApiRefusal extends ApiProblem {
  constructor(
    status: number,
    readonly sentence: string | null,
    readonly code?: string,
  ) {
    super(status);
  }
}

/** The sentence to show for a failed call, or `otherwise` when the API gave none. */
export function sentenceOf(problem: unknown, otherwise: string): string {
  return problem instanceof ApiRefusal && problem.sentence ? problem.sentence : otherwise;
}

async function send(path: string, init: { method?: 'POST' | 'PATCH'; body?: object } = {}, account: string | null = currentAccount()): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.method ? { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}),
        ...(account ? { [ACCOUNT_HEADER]: account } : {}),
      },
      ...(init.method ? { body: JSON.stringify(init.body ?? {}) } : {}),
      cache: 'no-store',
    });
  } catch {
    throw new ApiRefusal(0, null);
  }
  // An earlier account's reply cannot end the session now using this tab.
  if (response.status === 401 && account === currentAccount()) refusedForNotSignedIn();
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { message?: unknown; code?: unknown } | null;
    // Only the proxy's and the API's own sentences are shown; a 5xx may carry a library's words, which are not.
    const sentence = response.status < 500 && typeof answer?.message === 'string' ? answer.message : null;
    throw new ApiRefusal(response.status, sentence, typeof answer?.code === 'string' ? answer.code : undefined);
  }
  return response;
}

/**
 * A change's answer may name the account's other posts the plan's settle changed (`alsoChanged`: put on hold for the
 * plan, or taken off that hold). Whoever holds the lists listens here once (`post-actions.ts`), so every change's
 * answer updates their rows whichever screen made it.
 */
let alsoChangedSeen: ((posts: Post[], account: string | null) => void) | undefined;
export function onAlsoChanged(listener: (posts: Post[], account: string | null) => void): void {
  alsoChangedSeen = listener;
}
function noted<T extends { alsoChanged?: Post[] }>(answer: T, account?: string | null): T {
  if (answer.alsoChanged && answer.alsoChanged.length > 0) alsoChangedSeen?.(answer.alsoChanged, account ?? null);
  return answer;
}

async function readAs<T>(response: Response, hasShape: (value: unknown) => value is T): Promise<T> {
  const value: unknown = await response.json().catch(() => null);
  if (!hasShape(value)) throw new ApiRefusal(502, null);
  return value;
}

/**
 * Schedule: the approval of a draft at its saved `revision`, on the social accounts named (`socialAccountIds`, or
 * the older single `socialAccountId`, null for the test network). Answers every live post of the draft after the
 * press. `existed` is true when every account named already had a live post: nothing was scheduled now.
 */
export async function schedulePost(draftId: string, input: ScheduleInput, account?: string | null): Promise<{ posts: Post[]; existed: boolean; leftOut: ScheduleLeftOut[]; firstSchedule?: boolean }> {
  const response = await send(`drafts/${draftId}/${input.retryReview ? 'retry-reviewed' : input.failedReviews !== undefined ? 'schedule-reviewed' : 'schedule'}`, { method: 'POST', body: input }, account);
  const answer = noted(await readAs(response, isScheduled), account);
  return { posts: answer.posts, existed: response.status === 200, leftOut: answer.leftOut ?? [], ...(answer.firstSchedule === true ? { firstSchedule: true } : {}) };
}

/** A missed post must replace the exact hold the person saw. Never retry through ordinary Schedule. */
export async function recoverMissedPost(draftId: string, input: RecoverMissedInput, account?: string | null): Promise<{ posts: Post[] }> {
  const response = await send(`drafts/${draftId}/recover-missed`, { method: 'POST', body: input }, account);
  if (response.status !== 201) throw new ApiRefusal(502, null);
  const answer = await readAs(response, isScheduled);
  const matches = answer.posts.filter(post => post.socialAccount?.id === input.socialAccountId);
  const post = matches[0];
  if (matches.length !== 1 || !post || post.draftId !== draftId || post.id === input.heldPostId ||
      Date.parse(post.publishAt) !== Date.parse(input.publishAt)) throw new ApiRefusal(502, null);
  return noted(answer, account);
}

/** Move to drafts for the whole post: every account still waiting. Those that started or posted stay, in `kept`. Undo restores each id in `canceled`. */
export const cancelDraft = async (draftId: string, account?: string | null): Promise<MovedToDrafts> =>
  noted(await readAs(await send(`drafts/${draftId}/cancel`, { method: 'POST' }, account), isMovedToDrafts), account);

/** Guard the time Undo will use. Settlement can reread a post after a competing change. */
export async function updateAndMoveDraftPosts(draftId: string, revision: number, publishAt: string, reviewed: readonly ReviewedScheduledTime[], account?: string | null): Promise<UpdatedPosts> {
  const response = await send(`drafts/${draftId}/update-and-move`, { method: 'POST', body: { revision, publishAt, reviewed } }, account);
  return reviewedUpdate(response, draftId, reviewed, account, publishAt);
}

/** Update every waiting post's content while keeping its time. */
export async function updateDraftPosts(draftId: string, revision: number, reviewed: readonly ReviewedDestination[], account?: string | null): Promise<UpdatedPosts> {
  const response = await send(`drafts/${draftId}/update-reviewed`, { method: 'POST', body: { revision, reviewed } }, account);
  return reviewedUpdate(response, draftId, reviewed, account);
}

async function reviewedUpdate(response: Response, draftId: string, reviewed: readonly ReviewedDestination[], account?: string | null, publishAt?: string): Promise<UpdatedPosts> {
  const answer = await readAs(response, isUpdatedPosts);
  const expected = new Map(reviewed.map(({ postId, socialAccountId }) => [postId, socialAccountId]));
  // A content edit can skip posts that already started. Moving the time must cover every reviewed post.
  if (response.status !== 200 || answer.updated.length === 0 || answer.kept.some((post) => post.draftId !== draftId) ||
      (publishAt !== undefined && answer.updated.length !== expected.size)) throw new ApiRefusal(502, null);
  for (const post of answer.updated) {
    if (post.draftId !== draftId || expected.get(post.id) !== (post.socialAccount?.id ?? null) ||
        (post.network === 'test') !== (post.socialAccount == null) ||
        (publishAt !== undefined && Date.parse(post.publishAt) !== Date.parse(publishAt))) {
      throw new ApiRefusal(502, null);
    }
    expected.delete(post.id);
  }
  return noted(answer, account);
}

/** One page of a list. `search`: only posts whose words or title hold these words; `total` still counts the whole list. */
export async function listPosts(view: PostView, after: string | null = null, account?: string | null, search = ''): Promise<PostPage> {
  const query = new URLSearchParams({ view });
  if (after) query.set('after', after);
  if (search.trim() !== '') query.set('q', search.trim());
  return readAs(await send(`posts?${query.toString()}`, {}, account), isPostPage);
}

/** Read one consistent report by actual delivery time, independently of scheduled times. */
export function listDeliveries(from: number, to: number, owner: string): Promise<PostPage> {
  const query = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  return send(`posts/deliveries?${query}`, {}, owner).then((response) => readAs(response, isPostPage));
}

/** Current network totals, looked up only when the account asks. */
export const readEngagement = async (id: string, account: string): Promise<PostEngagement> =>
  readAs(await send(`posts/${encodeURIComponent(id)}/engagement`, {}, account), isPostEngagement);

/** How many posts each of Write's lists holds, in one light read. */
export const readPostCounts = async (account?: string | null): Promise<PostCounts> => readAs(await send('posts/counts', {}, account), isPostCounts);

/** The Calendar's posts from `from` (included) to `to` (left out), soonest first. */
export async function listPostRange(from: number, to: number, account?: string | null): Promise<PostRange> {
  const query = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  return readAs(await send(`posts?${query.toString()}`, {}, account), isPostRange);
}

export const readPost = async (id: string, account?: string | null) => readAs(await send(`posts/${id}`, {}, account), isPost);

/** Change time only for the reviewed destination. Only the test network has no account. */
export async function changePostTime(id: string, publishAt: string, review: TimeReview, account?: string | null): Promise<Post> {
  const { network, ifPublishAt, ifSocialAccountId } = review;
  if ((network === 'test') !== (ifSocialAccountId === null)) {
    throw new ApiRefusal(409, 'The time was not changed. Refresh the page and check the account for this post.');
  }
  const post = await readAs(await send(`posts/${id}/move-reviewed`, { method: 'PATCH', body: { publishAt, ifPublishAt, ifSocialAccountId } }, account), isPost);
  // The API can reread after committing. Never let Undo adopt another move's time or account.
  if (post.id !== id || post.network !== network || (post.socialAccount?.id ?? null) !== ifSocialAccountId || Date.parse(post.publishAt) !== Date.parse(publishAt)) {
    throw new ApiRefusal(409, "Builtiz couldn't confirm the new time. Refresh the page and check the post.");
  }
  return noted(post, account);
}

/** Move to drafts. Answers the draft the post came from. */
export const cancelPost = async (id: string, account?: string | null) => noted(await readAs(await send(`posts/${id}/cancel`, { method: 'POST' }, account), isMovedPostToDrafts), account);

/** The person's answer when Builtiz could not tell whether a post reached its network: it is there, or it is not. */
/** "Post as planned": the person's yes for a post Builtiz paused; it goes at its own time. */
export async function postAsPlanned(id: string, restoreReview: string, account?: string | null): Promise<Post> {
  if (!restoreReview?.trim()) throw new ApiRefusal(409, 'Reload the page and check the post before approving again.');
  return noted(await readAs(await send(`posts/${id}/post-as-planned`, { method: 'POST', body: { restoreReview } }, account), isPost), account);
}
export const settlePost = async (id: string, posted: boolean, account?: string | null) => readAs(await send(`posts/${id}/settle`, { method: 'POST', body: { posted } }, account), isPost);

/** Undo of Move to drafts. */
export const restorePost = async (id: string, account?: string | null) => noted(await readAs(await send(`posts/${id}/restore`, { method: 'POST' }, account), isPost), account);

const isZone = (value: unknown): value is { timeZone: string | null } =>
  typeof value === 'object' && value !== null && (typeof (value as { timeZone?: unknown }).timeZone === 'string' || (value as { timeZone?: unknown }).timeZone === null);

/** `ifUnset`: save only when the account has no zone yet, and answer the one it has. */
export const saveAccountZone = async (timeZone: string, account?: string | null, ifUnset = false) =>
  readAs(await send('account', { method: 'PATCH', body: ifUnset ? { timeZone, ifUnset } : { timeZone } }, account), isZone);
