/**
 * The rules of Schedule, Update post, Change time and Move to drafts, as plain code with tests
 * (schedule-actions.test.ts). The screens only show what these answer.
 *
 * The rules:
 * - A draft is scheduled, or its post updated, only from text the API has: the saver sends what was typed
 *   first, and the call names the revision it saved. If that save did not land, nothing is sent.
 * - Text the API would refuse (empty, over the limit) and a time that has passed are refused here first, in
 *   the API's own words, and asked again at the moment of the press.
 * - Every refusal is one sentence the person can act on; the API's own sentences are shown as they are.
 */

import { POST_NOW_SECONDS, type Post, type ScheduleLeftOut } from '@builtiz/contracts';
import { linksOver, overLimit, RULES, tagsOver, tiktokDetailsProblem, tiktokDetailsSentence, youtubeDetailsProblem, youtubeDetailsSentence, type ImageProblem, type PostNetwork } from '@builtiz/connectors/rules';
import { imageLeftSentence, imageProblemOn, imagesOn, type Pictured } from './draft-images';
import type { DraftSaver, Snapshot } from './draft-saver';
import { refuseTime, waitsForPlanAhead, whenWithCity } from './schedule-times';
import type { NetworkDetails, RetryReview, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { CHOOSE_NOTHING_POSTED, CHOOSE_NOTHING_SCHEDULED, CHOOSE_WHERE, formattedFor, wordsFor } from './network-words';
import { leftOutSentence } from './schedule-checks';
import { shownName } from './shown-name';
import { sameDelivery } from './delivery-row';
import { cannotPostWords, FAILED_LINE, NO_SOCIAL_ACCOUNT, planEnd, POSTS_IF_COVERED, TEST_NETWORK_LINE } from './social-accounts';

export { FAILED_LINE, NO_SOCIAL_ACCOUNT, TEST_NETWORK_LINE };

/**
 * What Schedule and Post now send: the saved revision, when, and where: `socialAccountIds`, the accounts the chips
 * showed (empty for the test network), or `socialAccountId` from older callers. Where is never left out, so the API
 * never chooses a place the screen did not name; an account no longer connected is refused.
 */
export type ScheduleInput = ({ revision: number; publishAt: string } | { revision: number; now: true }) & ({ socialAccountId: string | null } | { socialAccountIds: string[] }) & {
  /** The networks whose declaration the check before Schedule showed (TikTok's): the API schedules TikTok only with it. */
  consent?: SocialNetwork[];
  /** Reviews of the restore pauses on the posts being replaced. */
  restoreReviews?: string[];
  /** The delivery the person reviewed before trying again. */
  retryReview?: RetryReview;
  /** Failed deliveries shown in the general confirmation, for the accounts being sent. */
  failedReviews?: RetryReview[];
};

/** The answer to Schedule: every live post of the draft after the press. `existed`: every account sent already had one. */
export interface ScheduledPosts {
  posts: Post[];
  existed: boolean;
  /** A freshly created schedule with no earlier post history, confirmed by the API. */
  firstSchedule?: boolean;
  /** Chosen accounts the API left out because their network's count was full at the press. */
  leftOut?: ScheduleLeftOut[];
}

/** Both conditions travel together, even for an Undo or a time chosen before leaving the editor. */
export interface TimeReview {
  network: PostNetwork;
  ifPublishAt: string;
  ifSocialAccountId: string | null;
}

export function reviewTime(post: Pick<Post, 'network' | 'socialAccount' | 'publishAt'>): TimeReview {
  return { network: post.network, ifPublishAt: post.publishAt, ifSocialAccountId: post.socialAccount?.id ?? null };
}

export interface ActionApi {
  /** At a time (`publishAt`), or now (`now`): posted a few seconds after the press, so Undo still works. */
  schedule(draftId: string, input: ScheduleInput): Promise<ScheduledPosts>;
  /** Only while the post is still on the reviewed account at the reviewed time. */
  changeTime(postId: string, publishAt: string, review: TimeReview): Promise<Post>;
  cancel(postId: string): Promise<{ draftId: string }>;
  restore(postId: string): Promise<Post>;
}

export interface ActionDeps {
  api: ActionApi;
  now(): number;
  /** The sentence of a refusal, or `otherwise` when there was none (no answer). */
  sentenceOf(problem: unknown, otherwise: string): string;
  /**
   * The schedule call was refused or not answered: the social accounts may have changed in another tab, so the
   * list is read again, quietly, and the chip then shows what is true.
   */
  scheduleRefused?(): void;
}

export type MutationFailure = { ok: false; message: string; uncertain?: true };
export type Result<T> = { ok: true; value: T } | MutationFailure;

/** No refusal sentence means the request may have taken effect. */
export function mutationFailure(deps: Pick<ActionDeps, 'sentenceOf'>, problem: unknown, fallback: string): MutationFailure {
  const message = deps.sentenceOf(problem, fallback);
  return message === fallback ? { ok: false, message, uncertain: true } : { ok: false, message };
}

const NOTHING_SCHEDULED = 'Nothing was scheduled.';
const NOTHING_POSTED = 'Nothing was posted.';

// A lost reply can follow a successful write, even for Post now.
export const SCHEDULE_UNCONFIRMED = "Builtiz didn't confirm your request. Reload Calendar to check before trying again.";

/**
 * Why words cannot be posted, in the API's words, or null when they can. Counted by the rules of the network the
 * post goes to (`@builtiz/connectors/rules`), which the API reads too; the test network when none is named.
 * `images`: how many images the post goes out with there.
 */
export function refuseText(text: string, network: PostNetwork = 'test', images = 0, formatted = false): string | null {
  // Images and no words is a post.
  if (text.trim() === '') return images > 0 ? null : 'Write something first.';
  const extra = linksOver(network, text);
  if (extra > 0) return extra === 1 ? `Remove 1 link to post this on ${RULES[network].name}.` : `Remove ${extra} links to post this on ${RULES[network].name}.`;
  const tags = tagsOver(network, text);
  if (tags) {
    const extra = tags.count - tags.max;
    const on = RULES[network].name;
    if (tags.kind === 'tags') return extra === 1 ? `Remove 1 tag to post this on ${on}.` : `Remove ${extra} tags to post this on ${on}.`;
    return extra === 1 ? `Remove 1 @name to post this on ${on}.` : `Remove ${extra} @names to post this on ${on}.`;
  }
  const over = overLimit(network, text, undefined, formatted);
  if (over <= 0) return null;
  // On a social account the sentence names the network, as the API's does.
  if (network !== 'test') return over === 1 ? `Cut 1 character to post this on ${RULES[network].name}.` : `Cut ${over} characters to post this on ${RULES[network].name}.`;
  return over === 1 ? 'Cut 1 character to post this.' : `Cut ${over} characters to post this.`;
}

type SaverView = Pick<DraftSaver, 'flush' | 'snapshot'>;

/** The post on a social account (by id), or on the test network (null), among a draft's posts. */
export function postOn<T extends Pick<Post, 'socialAccount'>>(posts: readonly T[], socialAccountId: string | null): T | null {
  return posts.find((post) => (post.socialAccount?.id ?? null) === socialAccountId) ?? null;
}

/** The message after Post now, for as long as Undo works. It names the network when the post has a social account. */
export const POSTING_SOON = `Posting in ${POST_NOW_SECONDS} seconds.`;
export function postingSoonWords(post: Pick<Post, 'network'>, seconds = POST_NOW_SECONDS): string {
  if (seconds === 0) return 'Checking whether it posted.';
  const wait = seconds === 1 ? '1 second' : `${seconds} seconds`;
  const where = post.network === 'test' ? '' : ` on ${RULES[post.network].name}`;
  return `Posting${where} in ${wait}.`;
}

/** A scheduled post this close to its time is about to be posted: the pane says so and offers Undo, not a time to change. */
export const SOON_MS = (POST_NOW_SECONDS + 5) * 1000;
const OVERDUE_MS = 60_000;

/**
 * How long until a scheduled post is "about to be posted": 0 when it already is, null when the post is not
 * waiting for a time at all. Post now lands here at once; a post scheduled for later arrives here by itself.
 */
export function msUntilSoon(post: Pick<Post, 'state' | 'publishAt'> | null, now: number): number | null {
  if (!post || post.state !== 'scheduled') return null;
  const at = Date.parse(post.publishAt);
  // Well past its time and still waiting (posting is paused, or the queue is busy): "in a few seconds" would not be true.
  if (now - at > OVERDUE_MS) return null;
  return Math.max(0, at - SOON_MS - now);
}
/**
 * The longest wait a browser's timer keeps: a longer one fires at once. A post scheduled 25 or more days ahead
 * would say "This will be posted in a few seconds" and lose its date and time fields.
 */
export const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * How long to set the timer for, when `wait` is how long is left: never longer than a timer keeps. When it
 * fires, `msUntilSoon` is asked again, and the timer is set again until nothing is left.
 */
export function nextTimerWait(wait: number): number {
  return Math.min(Math.max(0, wait), LONGEST_TIMER_MS);
}

/** The message after that Undo. */
export const NOT_POSTED_IN_DRAFTS = 'Not posted. It is in your drafts.';

/** Command or Control with Enter, and nothing else held: it presses the pane's main button from the title or the text. */
export function pressesMainButton(key: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return key.key === 'Enter' && (key.metaKey || key.ctrlKey) && !key.altKey && !key.shiftKey;
}

export const UNCONFIRMED_MOVE_TO_DRAFTS = "Builtiz couldn't confirm the move to drafts. Open the post to check its status.";
export const UNCONFIRMED_UNDO_MOVE = "Builtiz couldn't confirm the undo. Open the post to check its status.";

/** Move to drafts, also the Undo of Schedule. */
export async function moveToDrafts(deps: ActionDeps, postId: string): Promise<Result<{ draftId: string }>> {
  try {
    return { ok: true, value: await deps.api.cancel(postId) };
  } catch (problem) {
    return mutationFailure(deps, problem, UNCONFIRMED_MOVE_TO_DRAFTS);
  }
}

/** The Undo of Move to drafts. */
export async function undoMoveToDrafts(deps: ActionDeps, postId: string): Promise<Result<Post>> {
  try {
    return { ok: true, value: await deps.api.restore(postId) };
  } catch (problem) {
    return mutationFailure(deps, problem, UNCONFIRMED_UNDO_MOVE);
  }
}

export type MenuAction = 'schedule_again' | 'change_time' | 'move_to_drafts';

/** What a row of the Scheduled list offers in its "…" menu. */
export function rowActions(post: Pick<Post, 'state'> & Partial<Pick<Post, 'problem' | 'publishAt' | 'planUntil'>>, now = Date.now()): MenuAction[] {
  if (post.state === 'scheduled') return ['change_time', 'move_to_drafts'];
  if (post.state === 'failed') return ['schedule_again', 'move_to_drafts'];
  // Waiting for the plan ahead of its time: a time with room posts it, so its time can change.
  if (waitsForPlanAhead(post, now)) return ['change_time', 'move_to_drafts'];
  // Any other post on hold is opened to see what it waits for; it has no time to change until then.
  if (post.state === 'on_hold') return ['move_to_drafts'];
  return [];
}

type MaybeHeld = Partial<Pick<Post, 'state' | 'network' | 'problem' | 'planUntil'>>;

const EACH_POSTS_IF_COVERED = 'Builtiz posts each at its time if your plan covers it by then.';

/**
 * Why a post a change left waiting for the plan waits (the plan covers a month's earliest posts, and after a new
 * time or an Undo this one comes after them), without "On hold" before it. Null for any other post. A reconnect never
 * sends it, so none is named. It promises only what is always true: which count held it (posts, or X posts with
 * links) and whether an earlier post still waits are not known here, so no count is named and no post is said to
 * free it by name (so "does not cover this post", never a count: plain X posts may remain when the links' count held
 * it). With no month from the API (a plan with no X) nothing would free it, and nothing is promised.
 */
export function planHoldWhy(post: MaybeHeld, zone: string | null, now: number): string | null {
  if (post.state !== 'on_hold' || post.problem !== 'needs_plan') return null;
  const name = RULES[post.network ?? 'test'].name;
  // With no month to show, X can be on hold because of Free or an overdue payment.
  if (!post.planUntil) return `Your plan does not cover this ${name} post. Nothing was posted. ${post.network === 'x' ? 'Review Plan & billing or move it to drafts.' : 'Move it to drafts.'}`;
  // Where the caller has no time zone to say a day in (the Undo of Move to drafts), the month is not named by its end.
  const end = zone ? planEnd(post, { zone, now }) : null;
  return `Your plan does not cover this ${name} post in ${end ? `the month ending ${end}` : 'its month'}. ${POSTS_IF_COVERED} You can change its time, or move it to drafts.`;
}

/**
 * The line Change time shows for a post waiting for the plan: the day from which the plan covers a time, so the
 * person does not pick another time in the full month. Null for any other post.
 */
export function planRoomNote(posts: readonly MaybeHeld[], zone: string, now: number): string | null {
  const held = posts.filter((post) => post.state === 'on_hold' && post.problem === 'needs_plan' && post.planUntil);
  const last = held.reduce<MaybeHeld | null>((latest, post) => (!latest || Date.parse(post.planUntil!) > Date.parse(latest.planUntil!) ? post : latest), null);
  const end = last ? planEnd(last, { zone, now }) : null;
  if (!last || !end) return null;
  return `Your plan does not cover more posts in the month ending ${end}. Choose a time after that.`;
}

/**
 * Change time for a post none of whose accounts can take a new time, said by why: each started or posted (nothing
 * is left to do), failed, or is on hold for something a new time does not end. The post's own line says what it
 * needs, so a post with a step left is sent there.
 */
export function noneCanMoveWords(posts: readonly Pick<Post, 'state'>[]): string {
  const all = (...states: Post['state'][]) => posts.length > 0 && posts.every((post) => states.includes(post.state));
  if (all('failed')) return "This post failed, so its time can't change. Nothing was changed. Open the post to see what you can do.";
  if (all('on_hold')) return "This post is on hold, so its time can't change now. Nothing was changed. Open the post to see what it needs.";
  if (all('posting', 'checking', 'posted')) return 'Builtiz is posting this post or has posted it, so its time can no longer change. Nothing was changed.';
  return "This post's time can no longer change. Nothing was changed. Open the post to see each account.";
}

/** The toast after an Undo that left the post waiting for the plan; null for any other post, which needs no words. */
export function planHoldSentence(post: MaybeHeld, zone: string | null, now: number): string | null {
  const why = planHoldWhy(post, zone, now);
  return why ? `On hold. ${why}` : null;
}

/**
 * The toast when a change left other posts waiting for the plan (`Post.alsoChanged`: an Undo or a new time took
 * their place among the month's earliest). Names the one post by its network and time; counts several. Null when
 * none of them waits for the plan (a post the change sent back to waiting needs no words: its row says it).
 */
export function alsoHeldSentence(posts: readonly (Pick<Post, 'publishAt'> & Partial<Pick<Post, 'draftId'>> & MaybeHeld)[], zone: string, now: number): string | null {
  const held = posts.filter((post) => post.state === 'on_hold' && post.problem === 'needs_plan');
  const [one] = held;
  if (!one) return null;
  // With no month from the API (a plan with no X) nothing would free it, and nothing is promised (as `planHoldWhy`).
  const mayPost = held.every((post) => post.planUntil);
  // A post on several accounts is one post.
  const several = new Set(held.map((post) => post.draftId ?? post)).size;
  if (several > 1) {
    const start = `${several} other posts are now on hold.`;
    if (mayPost) return `${start} Your plan does not cover them in their month. ${EACH_POSTS_IF_COVERED} You can change their times, or move them to drafts.`;
    // Some can take a new time and some cannot: none is told its only step is a move to drafts.
    if (held.some((post) => post.planUntil)) return `${start} Your plan does not cover them. Nothing was posted. You can change the time of some, or move them to drafts.`;
    return `${start} Your plan does not cover them. Nothing was posted. Move them to drafts.`;
  }
  // One post on several accounts is named without a network.
  const name = held.length > 1 ? '' : `${RULES[one.network ?? 'test'].name} `;
  const end = one.planUntil ? planEnd(one, { zone, now }) : null;
  return `${name ? `Your ${name}post` : 'Another post'} for ${whenWithCity(Date.parse(one.publishAt), zone, now)} is now on hold. ${mayPost ? `Your plan does not cover it in ${end ? `the month ending ${end}` : 'its month'}. ${POSTS_IF_COVERED} You can change its time, or move it to drafts.` : 'Your plan does not cover it. Nothing was posted. Move it to drafts.'}`;
}

/** The toast after Schedule, Change time or Update post: the post's time, with its city. */
export function scheduledSentence(post: Pick<Post, 'publishAt'> & MaybeHeld, zone: string, now: number): string {
  // Left waiting for the plan by this change: the plan is the reason, never a reconnect.
  const forPlan = planHoldSentence(post, zone, now);
  if (forPlan) return forPlan;
  // Its network blocks the account: a reconnect would not help, so none is promised.
  if (post.state === 'on_hold' && post.problem === 'account_cannot_post') return `On hold. ${cannotPostWords(post.network ?? 'test').what}`;
  // Its social account needs reconnecting: the post waits for that, and "Scheduled" would promise too much.
  if (post.state === 'on_hold') return `On hold until you reconnect ${RULES[post.network ?? 'test'].name}. It then posts on ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
  // A post on a social account names its network; one on the test network appears nowhere, and names none.
  if (post.network && post.network !== 'test') return `Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)} on ${RULES[post.network].name}.`;
  return `Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
}

/** What Post now answers when the post's social account needs reconnecting: it waits, and nothing is posted in 15 seconds. */
export function heldInsteadOfPosting(post: Pick<Post, 'network'> & Partial<Pick<Post, 'problem'>>): string {
  if (post.problem === 'account_cannot_post') return `On hold. ${cannotPostWords(post.network).what} Nothing was posted.`;
  return `On hold until you reconnect ${RULES[post.network].name}. Nothing was posted.`;
}

/** The toast after a post was moved on the Calendar: its new time, with its city. */
export function movedSentence(post: Pick<Post, 'publishAt'> & MaybeHeld, zone: string, now: number): string {
  const why = planHoldWhy(post, zone, now);
  if (why) return `Moved to ${whenWithCity(Date.parse(post.publishAt), zone, now)}, and on hold. ${why}`;
  return `Moved to ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
}

export const UNAPPLIED_ON_LEAVING = 'Your edits are saved, but this post will still be posted with the old text.';
export const UNAPPLIED_TIME_ON_LEAVING = 'The time was not changed. This post keeps the time it had.';

// ---------------------------------------------------------------------------------------------------------
// One post to several accounts: schedule what fits
// ---------------------------------------------------------------------------------------------------------

/** A social account a post can be sent to, as much as these rules need. */
/**
 * A chosen account. `textMax`: its own text limit, where it has one (a Mastodon server's); left out, the network's.
 * `leftOut`: why its network leaves it out before Schedule (X's allowance or daily cap), from the API's check.
 * `uses`: what the post uses of an allowance there ("This is post 1 of your 25 X posts with links. The count starts again …").
 */
export type TargetAccount = Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'> & {
  textMax?: number | null;
  leftOut?: string | null;
  /** The account is left out because its posts with links are used up (X's allowance): another version can drop the link. */
  leftOutLinks?: boolean;
  /** Left out among X's posts with links for its images alone (no link in its words): posting it without them fixes it. */
  leftOutImages?: boolean;
  /** The account is left out by the person's plan (its posts, its posts with links, or no X on it), not by the account's own count. */
  leftOutPlan?: boolean;
  uses?: string | null;
};

/** A chosen account that is not sent, and why, in the words of its row. */
export interface LeftOut {
  account: TargetAccount;
  reason: string;
  /** Set when the network's image rules leave it out: the left-out list offers that problem's fixes. */
  image?: ImageProblem;
  /** Set when the network's own choices are still to make (TikTok's who can see it, YouTube's title): its tab fixes it. */
  details?: true;
}

/** What the rules read of a draft: its words, each network's own, and its images with each network's choice. */
/** `formattedWords`: the words the person used Bold or Italic in, counted without their marks where the network takes them. */
/** `networkDetails`: each network's own choices; a draft read without them (the Calendar's) is not judged on them. */
export type FitDraft = { text: string; versions: Snapshot['versions']; formattedWords?: ReadonlyArray<string>; networkDetails?: NetworkDetails; tiktokIssues?: ReadonlyMap<string, string> } & Pictured;

/**
 * The network's own choices still to make for this account, in the words the API refuses a press with
 * (`apps/api/src/networks/network-details.ts`), or null. Without this the button invited a press the API refused.
 */
function choicesMissing(account: TargetAccount, draft: FitDraft): string | null {
  if (!draft.networkDetails) return null;
  if (account.network === 'tiktok') {
    const issue = draft.tiktokIssues?.get(account.id);
    if (issue) return issue;
    const problem = tiktokDetailsProblem(draft.networkDetails.tiktok, [account.id]);
    return problem ? tiktokDetailsSentence(problem).reason : null;
  }
  if (account.network === 'youtube') {
    const problem = youtubeDetailsProblem(draft.networkDetails.youtube);
    return problem ? youtubeDetailsSentence(problem).reason : null;
  }
  return null;
}

/** A post that has started or waits for its time: Schedule leaves its account as it is. A failed post or one on hold is set aside and replaced. */
const isLive = (post: Pick<Post, 'state'>) => post.state !== 'failed' && post.state !== 'on_hold';

/**
 * Why an account's words cannot be sent, as its row says it, or null when they fit. `named`: another chosen account
 * on its network has another limit, so a limit of its own (a Mastodon server's) is said of the account.
 */
function leftReason(account: TargetAccount, draft: FitDraft, named = false): string | { reason: string; image: ImageProblem } | { reason: string; details: true } | null {
  const name = RULES[account.network].name;
  const words = wordsFor(account.network, draft);
  const image = imageProblemOn(account.network, draft, words);
  // Images and no words is a post. No words and no images that can go is nothing to post.
  if (words.trim() === '' && (image !== null || imagesOn(account.network, draft).length === 0)) {
    if ((draft.media ?? []).length > 0 && image) return { reason: imageLeftSentence(account.network, image), image };
    return typeof draft.versions[account.network as SocialNetwork] === 'string' ? `The ${name} version is empty, so this will not post there.` : WRITE_FIRST;
  }
  const extra = linksOver(account.network, words);
  if (extra > 0) {
    const most = RULES[account.network].links!.max;
    return `${named ? `${shownName(account)} on ${name}` : name} takes at most ${most} different links, and this has ${most + extra}, so this will not post there.`;
  }
  const tags = tagsOver(account.network, words);
  if (tags) {
    const who = named ? `${shownName(account)} on ${name}` : name;
    if (tags.kind === 'tags') return `${who} takes at most ${tags.max} tags, and this has ${tags.count}, so this will not post there.`;
    return `${who} takes at most ${tags.max} @names, and this has ${tags.count}, so this will not post there.`;
  }
  const over = overLimit(account.network, words, account.textMax, formattedFor(account.network, draft));
  // The words fit: the images are asked next, by the rules the API reads.
  if (over <= 0 && image) return { reason: imageLeftSentence(account.network, image), image };
  // The words and images fit: the network's own choices are asked next, as the API asks them.
  const choices = over <= 0 ? choicesMissing(account, draft) : null;
  if (choices) return { reason: choices, details: true };
  if (over <= 0) return account.leftOut ?? null;
  const characters = over === 1 ? 'character' : 'characters';
  if (named) return `${shownName(account)} on ${name} is ${over} ${characters} over, so this will not post there.`;
  return `${name} is ${over} ${characters} over, so this will not post there.`;
}

/** Said when no chosen network has words yet: the empty editor already shows it, so it is said only at a press and to a screen reader. */
export const WRITE_FIRST = 'Write something first.';

/**
 * Of the chosen accounts: those whose network's words fit (`targets`, sent), those left out with the reason
 * (`left`), and those that already have a live post (`already`, neither sent again nor left out).
 */
export function whatFits(
  chosen: readonly TargetAccount[],
  draft: FitDraft,
  posts: readonly Pick<Post, 'state' | 'socialAccount'>[] = [],
): { targets: TargetAccount[]; left: LeftOut[]; already: TargetAccount[] } {
  const targets: TargetAccount[] = [];
  const left: LeftOut[] = [];
  const already: TargetAccount[] = [];
  for (const account of chosen) {
    if (posts.some((post) => post.socialAccount?.id === account.id && isLive(post))) {
      already.push(account);
      continue;
    }
    // Named when another chosen account on its network has a different limit: then the limit is the account's, not the network's.
    const limitOf = (one: TargetAccount) => one.textMax ?? RULES[one.network].text.max;
    const named = chosen.some((other) => other.id !== account.id && other.network === account.network && limitOf(other) !== limitOf(account));
    const reason = leftReason(account, draft, named);
    if (reason) left.push(typeof reason === 'string' ? { account, reason } : { account, ...reason });
    else targets.push(account);
  }
  return { targets, left, already };
}

/** A list in words: "A", "A and B", "A, B and C". */
function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Where a press sends the post: network names, and the account in brackets when two chosen accounts share a network. */
export function targetNames(targets: readonly TargetAccount[]): string {
  const shared = (account: TargetAccount) => targets.filter((other) => other.network === account.network).length > 1;
  return listWords(targets.map((account) => (shared(account) ? `${RULES[account.network].name} (${shownName(account)})` : RULES[account.network].name)));
}

export interface MainButton {
  label: string;
  disabled: boolean;
  /** Said with the button when it is disabled: why nothing can be sent. */
  description: string | null;
  /** True when the reason is plain on screen already (no words yet): it is not shown as a line, so nothing moves under the pointer. */
  quiet: boolean;
  targets: TargetAccount[];
  /** True when no social account is connected and none can be (a local or test build): the post goes to the test network, as before accounts existed. */
  testNetwork: boolean;
  /** True when no social account is connected yet but one can be: the button opens the connect form, and there is no Post now. */
  connect: boolean;
  /** The network whose own choices (YouTube's title, TikTok's who can see it) are why nothing can go: a press opens its tab at the field. */
  fixIn: PostNetwork | null;
}

/** Each network of some accounts once, in their order. */
const networksOfAccounts = (accounts: readonly TargetAccount[]) => [...new Set(accounts.map((account) => account.network))];

/** Where the button posts: a network's name when it is one, else "2 networks". It never names more than one. */
function buttonWhere(accounts: readonly TargetAccount[]): string {
  const networks = networksOfAccounts(accounts);
  return networks.length === 1 ? RULES[networks[0]!].name : `${networks.length} networks`;
}

/**
 * The orange button of a draft not scheduled yet: it says where it posts by the one count of networks ("Schedule on
 * 2 networks", "Schedule on Bluesky"), and only what fits. `canConnect`: social accounts can be connected here (the
 * API has network keys). With none connected the button then opens the connect form; without, a local or test
 * build posts to the test network as before.
 */
export function mainButton(input: {
  chosen: readonly TargetAccount[];
  connected: number;
  draft: FitDraft;
  now: boolean;
  posts?: readonly Pick<Post, 'state' | 'socialAccount'>[];
  canConnect?: boolean;
  /** How many files are still uploading or being checked (`filesNotReady`, lib/image-uploads.ts). */
  uploading?: number;
}): MainButton {
  const plain = input.now ? 'Post now' : 'Schedule';
  const base = { description: null, quiet: false, testNetwork: false, connect: false, fixIn: null };
  const uploading = input.uploading ?? 0;
  if (input.chosen.length === 0) {
    if (input.connected > 0) return { ...base, label: CHOOSE_WHERE, disabled: true, targets: [] };
    if (input.canConnect) return { ...base, label: CONNECT_ACCOUNT, disabled: false, targets: [], connect: true };
    if (uploading > 0) return { ...base, label: plain, disabled: true, description: waitForFiles(uploading), targets: [] };
    return { ...base, label: plain, disabled: false, targets: [], testNetwork: true };
  }
  const { targets, left } = whatFits(input.chosen, input.draft, input.posts);
  // A file not on the post yet: a press now would post without it, so the button waits and says why. It names the
  // networks the words fit today; which of them take the file is known once it is ready.
  if (uploading > 0) return { ...base, label: targets.length > 0 ? `${plain} on ${buttonWhere(targets)}` : plain, disabled: true, description: waitForFiles(uploading), targets: [] };
  if (targets.length === 0 && left.length > 0 && left.every((row) => row.reason === WRITE_FIRST)) {
    return { ...base, label: `${plain} on ${buttonWhere(left.map((row) => row.account))}`, disabled: true, description: WRITE_FIRST, quiet: true, targets };
  }
  if (targets.length === 0) return { ...base, label: plain, disabled: true, description: left[0]?.reason ?? null, targets, fixIn: left[0]?.details ? left[0].account.network : null };
  return { ...base, label: `${plain} on ${buttonWhere(targets)}`, disabled: false, targets };
}

/** Why the main button waits while a file is uploading or being checked. */
export const waitForFiles = (count: number): string => (count === 1 ? 'Wait for 1 file to finish uploading.' : `Wait for ${count} files to finish uploading.`);

/**
 * What a press answers while a file is still uploading or being checked: the post would be made without it. Said by
 * every way to press (the button, the keyboard, the check before Schedule, "Add to this post", Update post).
 */
export function stillUploading(count: number, nothing: string): string {
  return count === 1 ? `1 file is still uploading. ${nothing} Wait for it to finish, then try again.` : `${count} files are still uploading. ${nothing} Wait for them to finish, then try again.`;
}

/** The main button while no social account is connected and one can be. */
export const CONNECT_ACCOUNT = 'Connect a social account';

/** A press when every chosen account already has a live post: nothing is sent. */
export const ALREADY_ON_EVERY_ACCOUNT = 'This post is already scheduled or posted on every account you chose. Nothing was changed.';

/** What Schedule on several accounts answers: every live post of the draft, and the chosen accounts left out. */
export type ScheduledWhatFits = ScheduledPosts & { targets: TargetAccount[]; left: LeftOut[]; late: LeftOut[] };

type SaverWithPosts = SaverView & Pick<DraftSaver, 'setPosts'>;

export const WHERE_CHANGED = 'Where this post goes changed while it saved. Nothing was scheduled. Check where it goes, then try again.';
export const WHERE_CHANGED_NOW = 'Where this post goes changed while it saved. Nothing was posted. Check where it goes, then try again.';

/**
 * A new limit check or a save can make an excluded account eligible. It still needs a fresh review.
 * If any reviewed account can no longer go, stop the whole press.
 */
function asShown(targets: readonly TargetAccount[], shown: readonly Pick<TargetAccount, 'id'>[]): TargetAccount[] | null {
  if (shown.length === 0 || shown.some((account) => !targets.some((target) => target.id === account.id))) return null;
  return targets.filter((target) => shown.some((account) => account.id === target.id));
}

/** Capture the restore reviews for the targets in this press. A pause from an older API has no review. */
function restoreReviewsFor(posts: readonly Post[], targets: readonly Pick<TargetAccount, 'id'>[]): Map<string, string> | null {
  const reviews = new Map<string, string>();
  for (const post of posts) {
    if (post.state !== 'on_hold' || post.problem !== 'posting_paused' || !targets.some((target) => target.id === post.socialAccount?.id)) continue;
    if (!post.restoreReview || !post.restoreReview.trim()) return null;
    const key = JSON.stringify([post.id, post.socialAccount?.id]);
    if (reviews.has(key)) return null;
    reviews.set(key, post.restoreReview);
  }
  return reviews;
}

/** Freeze the failed deliveries shown for this press, including the local test destination. */
function failedReviewsFor(
  posts: readonly Post[],
  targets: readonly Pick<TargetAccount, 'id' | 'network'>[],
  onTest: boolean,
): Map<string | null, RetryReview> | null {
  const reviews = new Map<string | null, RetryReview>();
  for (const post of posts) {
    if (post.state !== 'failed') continue;
    const id = post.socialAccount?.id ?? null;
    const network = onTest && id === null ? 'test' : targets.find(target => target.id === id)?.network;
    if (!network) continue;
    if (post.network !== network || (post.socialAccount && post.socialAccount.network !== network) || reviews.has(id)) return null;
    reviews.set(id, { postId: post.id, socialAccountId: id, network: post.network,
      state: post.state, problem: post.problem, publishAt: post.publishAt });
  }
  return reviews;
}

function sameFailedReviews(shown: ReadonlyMap<string | null, RetryReview>, current: ReadonlyMap<string | null, RetryReview> | null): boolean {
  return !!current && current.size === shown.size && [...shown].every(([id, review]) => {
    const latest = current.get(id);
    return latest && latest.postId === review.postId && latest.socialAccountId === review.socialAccountId &&
      latest.network === review.network && latest.state === review.state &&
      latest.problem === review.problem && latest.publishAt === review.publishAt;
  });
}

/**
 * Schedule (at `at`) or Post now (`'now'`) on the chosen accounts whose network's words fit. Asked before the save
 * and again from the words then saved; only those accounts are sent, so the API never refuses the press for one
 * network's words. The answer's posts replace the posts shown (the saver keeps them by id).
 */
export async function scheduleWhatFits(
  deps: ActionDeps,
  saver: SaverWithPosts,
  at: number | 'now',
  input: {
    chosen: readonly TargetAccount[];
    connected: number;
    /** The person's zone, so a full day says when it comes back in their time. */
    zone?: string;
    /** The networks whose declaration the press was made under (TikTok's, said in the check before Schedule). */
    consent?: SocialNetwork[];
    /** Rendered rows at the press, before the composer waits for account and time zone checks. */
    shownPosts?: readonly Post[];
    /** The delivery row whose Try again button was pressed. */
    retry?: Post;
    /** Only accounts listed under Goes to at confirmation may be sent to the API for Schedule or Post now. */
    shown?: readonly Pick<TargetAccount, 'id' | 'network'>[];
    /** How many files are still uploading or being checked, asked at the press and again once the draft is saved. */
    uploading?: () => number;
    tiktokIssues?: () => ReadonlyMap<string, string>;
  },
): Promise<Result<ScheduledWhatFits>> {
  const now = at === 'now';
  const nothing = now ? NOTHING_POSTED : NOTHING_SCHEDULED;
  // A file not on the draft yet would be left out of the post without a word: nothing is saved or sent.
  const waited = (): string | null => {
    const count = input.uploading?.() ?? 0;
    return count > 0 ? stillUploading(count, nothing) : null;
  };
  const uploadingNow = waited();
  if (uploadingNow) return { ok: false, message: uploadingNow };
  if (input.chosen.length === 0 && input.connected > 0) return { ok: false, message: now ? CHOOSE_NOTHING_POSTED : CHOOSE_NOTHING_SCHEDULED };
  const onTest = input.chosen.length === 0;
  const fit = (draft: FitDraft, posts: readonly Post[]) =>
    whatFits(input.chosen, input.tiktokIssues ? { ...draft, tiktokIssues: input.tiktokIssues() } : draft, posts);
  // Why nothing can be sent, in the API's words: the first chosen account's reason.
  const refusal = (draft: FitDraft, posts: readonly Post[]): string | null => {
    if (onTest) {
      const image = imageProblemOn('test', draft, draft.text);
      if (image) return `${imageLeftSentence('test', image)} ${nothing}`;
      const words = refuseText(draft.text, 'test', imagesOn('test', draft).length);
      return words ? `${words} ${nothing}` : null;
    }
    const plan = fit(draft, posts);
    if (plan.targets.length > 0) return null;
    if (plan.left.length === 0) return ALREADY_ON_EVERY_ACCOUNT;
    const first = plan.left[0]?.account ?? input.chosen[0]!;
    return `${refuseText(wordsFor(first.network, draft), first.network, imagesOn(first.network, draft).length, formattedFor(first.network, draft)) ?? plan.left[0]?.reason ?? 'Write something first.'} ${nothing}`;
  };
  const retry = input.retry;
  const retryChanged = (snapshot: Snapshot): boolean => !!retry && !sameDelivery(
    retry, snapshot.posts.find((post) => post.socialAccount?.id === retry.socialAccount?.id),
  );
  const retryRefused = (): MutationFailure => ({
    ok: false,
    message: now
      ? 'This post changed. Nothing new was posted. Check the post before trying again.'
      : 'This post changed. Nothing was scheduled. Check the post before trying again.',
  });
  const before = saver.snapshot();
  if (retryChanged(before)) return retryRefused();
  const early = refusal(before, before.posts);
  if (early) return { ok: false, message: early };
  const reviewAgain = (): MutationFailure => ({
    ok: false, message: `A post paused after recovery needs your review. ${nothing} Reload the page and check the post on its network before approving again.`,
  });
  // Store the reviews before the save. A refresh while it saves must never approve a different pause.
  const beforeTargets = input.shown ?? fit(before, before.posts).targets;
  const failed = retry ? new Map<string | null, RetryReview>() : failedReviewsFor(input.shownPosts ?? before.posts, beforeTargets, onTest);
  if (!failed || (!retry && !sameFailedReviews(failed, failedReviewsFor(before.posts, beforeTargets, onTest)))) return retryRefused();
  const reviewed = restoreReviewsFor(input.shownPosts ?? before.posts, beforeTargets);
  if (!reviewed) return reviewAgain();
  const sameReviews = (rows: readonly Post[], targets: readonly Pick<TargetAccount, 'id'>[]) => {
    const current = restoreReviewsFor(rows, targets);
    return current && current.size === reviewed.size && [...reviewed].every(([key, review]) => current.get(key) === review);
  };
  if (input.shownPosts && !sameReviews(before.posts, beforeTargets)) return reviewAgain();
  if (!now) {
    const time = refuseTime(at, deps.now());
    if (time) return { ok: false, message: time };
  }
  await saver.flush();
  const saved = saver.snapshot();
  if (saved.saveState !== 'saved' || saved.revision === null || !saved.exists || !saved.id) {
    return { ok: false, message: now ? `Builtiz couldn't save this draft, so nothing was posted. Try again.` : `Builtiz couldn't save this draft, so nothing was scheduled. Try again.` };
  }
  if (retryChanged(saved)) return retryRefused();
  // Asked again: the saved words are what is approved, and the clock moved while it saved.
  const uploadingLate = waited();
  if (uploadingLate) return { ok: false, message: uploadingLate };
  const late = refusal(saved, saved.posts);
  if (late) return { ok: false, message: late };
  if (!now) {
    const time = refuseTime(at, deps.now());
    if (time) return { ok: false, message: time };
  }
  const fits = onTest ? { targets: [], left: [] } : fit(saved, saved.posts);
  const targets = input.shown ? asShown(fits.targets, input.shown) : fits.targets;
  if (!targets) return { ok: false, message: now ? WHERE_CHANGED_NOW : WHERE_CHANGED };
  if (!retry && !sameFailedReviews(failed, failedReviewsFor(saved.posts, targets, onTest))) return retryRefused();
  if (!sameReviews(saved.posts, targets)) return reviewAgain();
  const plan = { ...fits, targets };
  // A declaration is agreed to only for a network the press sends to.
  const consent = input.consent?.filter((network) => plan.targets.some((account) => account.network === network));
  const when = now ? { now: true as const } : { publishAt: new Date(at).toISOString() };
  const where = onTest ? { socialAccountId: null } : { socialAccountIds: plan.targets.map((account) => account.id) };
  try {
    const answer = await deps.api.schedule(saved.id, {
      revision: saved.revision, ...when, ...where,
      ...(consent && consent.length > 0 ? { consent } : {}),
      ...(reviewed.size > 0 ? { restoreReviews: [...reviewed.values()] } : {}),
      ...(failed.size ? { failedReviews: [...failed.values()] } : {}),
      ...(retry ? { retryReview: { postId: retry.id, socialAccountId: retry.socialAccount?.id ?? null,
        network: retry.network, state: retry.state, problem: retry.problem, publishAt: retry.publishAt } } : {}),
    });
    if (saver.snapshot().id === saved.id) saver.setPosts(answer.posts);
    return { ok: true, value: { ...answer, ...leftByApi(plan, answer.leftOut, now, input.zone ? { zone: input.zone, now: deps.now() } : undefined) } };
  } catch (problem) {
    deps.scheduleRefused?.();
    return { ok: false, message: deps.sentenceOf(problem, SCHEDULE_UNCONFIRMED) };
  }
}

/**
 * The accounts sent, less those the API left out at the press because their network's count was full (a day that
 * filled up since the check, a press just after typing): each joins the left-out list, named, in the check's words.
 * `late`: those alone, which the screen had shown as going.
 */
export function leftByApi(
  plan: { targets: readonly TargetAccount[]; left: readonly LeftOut[] },
  leftOut: readonly ScheduleLeftOut[] = [],
  now = false,
  when?: { zone: string; now: number },
): { targets: TargetAccount[]; left: LeftOut[]; late: LeftOut[] } {
  // Another network in the same press: used-up posts with links are fixed by a version of its own without the link.
  const chosen = new Set([...plan.targets, ...plan.left.map((row) => row.account)].map((account) => account.network));
  const full = leftOut.flatMap((row) => {
    const account = plan.targets.find((target) => target.id === row.socialAccountId);
    const withOthers = account ? [...chosen].some((network) => network !== account.network) : false;
    // Another account on this network still goes: the sentence names this one.
    const partly = account ? plan.targets.some((target) => target.id !== account.id && target.network === account.network && !leftOut.some((left) => left.socialAccountId === target.id)) : false;
    return account ? [{ account, reason: leftOutSentence(account.network, row, shownName(account), now, when, withOthers, partly) }] : [];
  });
  return { targets: plan.targets.filter((target) => !full.some((row) => row.account.id === target.id)), left: [...plan.left, ...full], late: full };
}

/**
 * "Add to this post": once a post has live posts, each chosen account with no post of its own offers it. It is
 * Schedule with that one account (`scheduleWhatFits` with `chosen: [account]`), at `addToPostWhen`.
 */
export function addToPostOffer(posts: readonly Pick<Post, 'state' | 'socialAccount'>[], chosen: readonly TargetAccount[]): TargetAccount[] {
  if (!posts.some(isLive)) return [];
  return chosen.filter((account) => !posts.some((post) => post.socialAccount?.id === account.id));
}

/** The button on a failed post's row (and one on hold once its account is connected again): Schedule with that one account. */
export function tryAgainLabel(network: PostNetwork): string {
  return `Try again now on ${RULES[network].name}`;
}

/** The networks of some posts, once each, in words: "Bluesky", "Bluesky and LinkedIn". */
function networksOf(posts: readonly Pick<Post, 'network'>[]): string {
  return listWords([...new Set(posts.map((post) => RULES[post.network].name))]);
}

type SaidPost = Pick<Post, 'publishAt' | 'network'> & Partial<Pick<Post, 'state' | 'problem' | 'planUntil'>>;

/**
 * The message after one press of Schedule that made posts on several accounts: one sentence for those that wait for
 * their time, and the sentence of each post that went straight on hold. One post: as before (`scheduledSentence`).
 */
export function scheduledAllSentence(posts: readonly SaidPost[], zone: string, now: number): string {
  if (posts.length === 1) return scheduledSentence(posts[0]!, zone, now);
  const held = posts.filter((post) => post.state === 'on_hold');
  const waiting = posts.filter((post) => post.state !== 'on_hold');
  const parts: string[] = [];
  if (waiting.length > 0) {
    const first = waiting[0]!;
    const social = waiting.filter((post) => post.network !== 'test');
    parts.push(social.length > 0 ? `Scheduled for ${whenWithCity(Date.parse(first.publishAt), zone, now)} on ${networksOf(social)}.` : scheduledSentence(first, zone, now));
  }
  // Each held post names itself: "It" would have several posts to point at.
  for (const post of held) parts.push(post.problem === 'account_cannot_post' ? scheduledSentence(post, zone, now) : post.problem === 'needs_plan' ? `The ${RULES[post.network].name} post is on hold. ${planHoldWhy(post, zone, now)}` : `The ${RULES[post.network].name} post is on hold until you reconnect ${RULES[post.network].name}. It then posts on ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`);
  return parts.join(' ');
}

/** The message after one press of Post now on several accounts, for as long as Undo works. One post: as before. */
export function postingSoonAllWords(posts: readonly (Pick<Post, 'network'> & Partial<Pick<Post, 'state' | 'problem'>>)[], seconds = POST_NOW_SECONDS): string {
  if (posts.length === 1) {
    const post = posts[0]!;
    return post.state === 'on_hold' ? heldInsteadOfPosting(post) : postingSoonWords(post, seconds);
  }
  const held = posts.filter((post) => post.state === 'on_hold');
  const going = posts.filter((post) => post.state !== 'on_hold' && post.network !== 'test');
  const parts: string[] = [];
  if (going.length > 0) {
    const wait = seconds === 1 ? '1 second' : `${seconds} seconds`;
    parts.push(seconds === 0 ? 'Checking whether each update was posted.' : `Posting on ${networksOf(going)} in ${wait}.`);
  } else if (posts.some((post) => post.state !== 'on_hold')) parts.push(postingSoonWords({ network: 'test' }, seconds));
  if (held.length > 0) parts.push(held.length === 1 ? `The ${networksOf(held)} post is on hold until you reconnect.` : `The ${networksOf(held)} posts are on hold until you reconnect.`);
  return parts.join(' ');
}

/** The posts a press made: of every live post the API answered, those on the accounts it sent. */
export function postsMade<T extends { socialAccount: { id: string } | null }>(posts: readonly T[], targets: readonly Pick<TargetAccount, 'id'>[]): T[] {
  if (targets.length === 0) return posts.filter((post) => post.socialAccount === null);
  return posts.filter((post) => targets.some((target) => target.id === post.socialAccount?.id));
}

/**
 * When "Add to this post" schedules the added account: at the post's own time while one of its posts still waits for
 * it and it can still be used, so it stays one post in the lists and the Calendar; else now ("now by default").
 */
export function addToPostWhen(posts: readonly Pick<Post, 'state' | 'publishAt'>[], now: number): number | 'now' {
  const waiting = posts.find((post) => post.state === 'scheduled' && refuseTime(Date.parse(post.publishAt), now) === null);
  return waiting ? Date.parse(waiting.publishAt) : 'now';
}

/** Before a press that is the approval (the Calendar's drop dialog): where the post will appear. */
export function targetsLine(targets: readonly TargetAccount[]): string {
  const waits = targets.filter((account) => account.state === 'needs_reconnecting');
  const ready = targets.filter((account) => account.state !== 'needs_reconnecting');
  const line = ready.length > 0 ? `This will post on ${targetNames(ready)}.` : null;
  if (waits.length === 0) return line ?? '';
  const held = waits.length === 1 ? `${targetNames(waits)} needs reconnecting, so its post will wait on hold until you reconnect.` : `${targetNames(waits)} need reconnecting, so their posts will wait on hold until you reconnect.`;
  return [line, held].filter(Boolean).join(' ');
}
