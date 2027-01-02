/**
 * The post pane when a post goes to several accounts, as plain code with tests (post-rows.test.ts): one row per
 * account, the line for the whole post, and the actions that act on the whole post in one press (Move to drafts,
 * Update post, Change time), each naming any account that had already started and so stayed as it was.
 */

import type { DraftVersions, MovedToDrafts, Post, ReviewedDestination, SocialNetwork, UpdatedPosts } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { connectionClosed, connectionClosedWords } from './connect-form';
import type { DraftSaver } from './draft-saver';
import { addToPostWhen, mutationFailure, reviewTime, tryAgainLabel, UNCONFIRMED_MOVE_TO_DRAFTS, UNCONFIRMED_UNDO_MOVE, type ActionApi, type ActionDeps, type Result, type TimeReview } from './schedule-actions';
import { canChangeTime, CHOOSE_TIME, refuseTime, TIME_CHANGE_UNCONFIRMED } from './schedule-times';
import { shownName } from './shown-name';
import { imagesDiffer, type Pictured } from './draft-images';
import { wordsFor } from './network-words';
import { couldStillAppear, fixFirst, heldPastItsTime, postLine, unclear, type PostLineWords } from './social-accounts';

export { couldStillAppear } from './social-accounts';

/** The one-account button and the action behind it must agree on whether a review opens first. */
export function reviewOneAccount(network: PostNetwork, retry?: Post): boolean {
  return network === 'tiktok' || (!!retry && couldStillAppear(retry));
}

/** The next step a row offers, beside the state words and any Reconnect or link of its line. */
export type RowNext = { kind: 'try_again'; label: string } | { kind: 'settle'; yes: string; no: string } | { kind: 'as_planned'; label: string } | null;

export interface AccountRow {
  /** The post's id. */
  id: string;
  network: PostNetwork;
  /** The account as people see it named, or the test network's name. */
  name: string;
  state: Post['state'];
  /** The words, button and link of its state (lib/social-accounts.ts `postLine`). */
  line: PostLineWords;
  next: RowNext;
  /** Under "Try again": the networks that posted already, which trying again does not post a second time. */
  note: string | null;
  /** A waiting post whose draft has words it lacks: the row says so ("Edited · post not updated"); the composer's one Update post puts them in. */
  edited: boolean;
  /** A waiting post at another time than the first waiting post (whose time the fields show): the row shows its own time. */
  ownTime: boolean;
}

/**
 * True when the rows can be said in one line ("Scheduled" and the accounts' marks): two or more accounts, every one
 * waiting at the same time, with nothing for the person to do or read, and no account to add. Otherwise each
 * account keeps its own row, so what differs or needs the person is never folded away.
 */
export function allAlike(rows: readonly AccountRow[], addable: number): boolean {
  if (rows.length < 2 || addable > 0) return false;
  return rows.every((row) => row.state === 'scheduled' && saysOnlyItsState(row));
}

/** True when a row says nothing beyond its state: no time of its own, no edit, nothing next, no words, button or link. */
export function saysOnlyItsState(row: AccountRow): boolean {
  return !row.ownTime && !row.edited && row.next === null && !row.line.words && !row.line.action && !row.line.link;
}

type Named = Pick<Post, 'network' | 'socialAccount'>;

/** A list in words: "A", "A and B", "A, B and C". */
function listWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

const accountKey = (post: Named) => post.socialAccount?.id ?? `network-${post.network}`;

/**
 * Where some posts are, once each: the network's name, and the account in brackets when the post has another
 * account on the same network (`all`: every post of the draft that is known), as `targetNames` names a press:
 * "Bluesky", "Bluesky (@a) and Bluesky (@b)".
 */
function accountNames(posts: readonly Named[], all: readonly Named[] = posts): string {
  const shared = (post: Named) => new Set([...all, ...posts].filter((other) => other.network === post.network).map(accountKey)).size > 1;
  return listWords([...new Set(posts.map((post) => (shared(post) && post.socialAccount ? `${RULES[post.network].name} (${shownName(post.socialAccount)})` : RULES[post.network].name)))]);
}

/** How many accounts some posts are on: a sentence says "its post" for one and "their posts" for more. */
const accountCount = (posts: readonly Named[]) => new Set(posts.map(accountKey)).size;

const hasStarted = (post: Pick<Post, 'state'>) => post.state === 'posted' || post.state === 'posting' || post.state === 'checking';
const notPosted = (post: Pick<Post, 'state'>) => post.state === 'failed' || post.state === 'on_hold';

/**
 * True when a row offers "Try again": a failed post, or one on hold whose account is connected again. Never on a
 * post with no social account (the test network): there is no account to post it on.
 */
// Not for a duplicate: the same words would be refused again, so the person edits them first. Nor for a post Builtiz
// paused after it went back to a copy of its data: it may be on its network, so the person looks there, then picks a
// time in the bar below; one press here would post it at once.
const offersTryAgain = (post: Pick<Post, 'state' | 'socialAccount' | 'problem' | 'publishAt'>, now?: number) =>
  post.socialAccount !== null && post.problem !== 'posting_paused' && ((post.state === 'failed' && post.problem !== 'duplicate') || (heldPastItsTime(post, now) && !fixFirst(post)));

/** One row per live post of the draft, oldest first, as the API answers them. */
export function postRows(posts: readonly Post[], when?: { zone: string; now: number }, offered?: readonly SocialNetwork[]): AccountRow[] {
  const firstTime = posts.find((post) => post.state === 'scheduled')?.publishAt ?? null;
  return posts.map((post) => {
    const closed = post.socialAccount && offered && connectionClosed(post.socialAccount, offered)
      ? connectionClosedWords(post.socialAccount.network) : undefined;
    const line = postLine(post, when, closed);
    let next: RowNext = null;
    if (line.asPlanned) next = { kind: 'as_planned', label: line.asPlanned };
    else if (!closed && offersTryAgain(post, when?.now)) {
      const label = reviewOneAccount(post.network, post) ? `Review retry on ${RULES[post.network].name}` : tryAgainLabel(post.network);
      next = { kind: 'try_again', label };
    } else if (unclear(post) && line.settle) next = { kind: 'settle', ...line.settle };
    const started = next?.kind === 'try_again' ? posts.filter((other) => other.id !== post.id && hasStarted(other)) : [];
    const note = started.length === 0 ? null : accountCount(started) === 1 ? `The ${accountNames(started, posts)} post will not be posted again.` : `The ${accountNames(started, posts)} posts will not be posted again.`;
    const waiting = post.state === 'scheduled';
    return {
      id: post.id,
      network: post.network,
      name: post.socialAccount ? shownName(post.socialAccount) : RULES.test.name,
      state: post.state,
      line,
      next,
      note,
      edited: waiting && post.changed,
      ownTime: waiting && firstTime !== null && Date.parse(post.publishAt) !== Date.parse(firstTime),
    };
  });
}

/**
 * The line for the whole post: "Partly posted", with the outcome sentence, when some accounts posted and some did
 * not. Nothing of its own otherwise: the rows say it.
 */
export function wholeLine(posts: readonly Stayed[], all: readonly Named[] = posts): { badge: 'Partly posted' | null; words: string | null } {
  const posted = posts.filter((post) => post.state === 'posted');
  const missed = posts.filter((post) => notPosted(post) && !deliveryNeedsCheck(post));
  const uncertain = posts.filter((post) => notPosted(post) && deliveryNeedsCheck(post));
  if (posted.length === 0 || missed.length + uncertain.length === 0) return { badge: null, words: null };
  const words = [
    `Posted on ${accountNames(posted, all)}.`,
    ...(missed.length ? [`Not posted on ${accountNames(missed, all)}.`] : []),
    ...(uncertain.length ? [`Delivery is uncertain on ${accountNames(uncertain, all)}.`] : []),
  ];
  return { badge: 'Partly posted', words: words.join(' ') };
}

/**
 * A chosen account with no post of this draft yet, as its row offers it: posted at once when no post of the draft
 * still waits (`addToPostWhen` answers 'now'), so the button says so; else scheduled at the waiting post's time.
 */
export function addRow(posts: readonly Pick<Post, 'state' | 'publishAt'>[], network: PostNetwork, now: number): { words: string; label: string; busy: string; at: number | 'now' } {
  const at = addToPostWhen(posts, now);
  const name = RULES[network].name;
  return at === 'now' ? { words: 'Not posted on this account', label: `Post now on ${name}`, busy: 'Posting…', at } : { words: 'Not scheduled on this account', label: `Schedule on ${name}`, busy: 'Scheduling…', at };
}

/** What acts on the whole post: the drafts calls for every account at once, and the per-post calls behind them. */
export type ReviewedScheduledTime = ReviewedDestination & { ifPublishAt: string };

export interface WholePostApi {
  /** POST /api/drafts/:id/cancel. */
  cancelDraft(draftId: string): Promise<MovedToDrafts>;
  /** POST /api/drafts/:id/update. */
  updateDraft(draftId: string, revision: number, reviewed: readonly ReviewedDestination[]): Promise<UpdatedPosts>;
  updateAndMoveDraft(draftId: string, revision: number, publishAt: string, reviewed: readonly ReviewedScheduledTime[]): Promise<UpdatedPosts>;
}

export type WholePostDeps = Omit<ActionDeps, 'api'> & { api: WholePostApi & Pick<ActionApi, 'restore' | 'changeTime'> };


/** Move to drafts for the whole post: every account still waiting, in one press. Undo is `undoWholeMove` with `canceled`. */
export async function moveWholeToDrafts(deps: WholePostDeps, draftId: string): Promise<Result<MovedToDrafts>> {
  try {
    return { ok: true, value: await deps.api.cancelDraft(draftId) };
  } catch (problem) {
    return mutationFailure(deps, problem, UNCONFIRMED_MOVE_TO_DRAFTS);
  }
}

type Stayed = Pick<Post, 'network' | 'socialAccount' | 'state'> & Partial<Pick<Post, 'problem'>>;

const deliveryNeedsCheck = (post: Stayed) => unclear(post) || couldStillAppear(post) ||
  (post.state === 'on_hold' && post.problem === 'posting_paused');

/** Write has the full network replies. Leave uncertain accounts to their own instructions below. */
export function writeSummary(posts: readonly Post[]) {
  return wholeLine(posts.filter((post) => !deliveryNeedsCheck(post)), posts);
}

/** What became of the posts that stayed, by why they stayed: one phrase for one post and one for more. */
type StayedTail = (why: 'posting' | 'posted' | 'failed' | 'other') => [one: string, many: string];

/**
 * The posts an action on the whole post left as they were, said by why, one sentence each: still posting, posted
 * already, did not post (failed), or anything else (on hold). `all`: every post of the draft that is known, so two
 * accounts on one network are told apart.
 */
function stayedWords(stayed: readonly Stayed[], all: readonly Named[], tail: StayedTail): string | null {
  const uncertain = stayed.filter(deliveryNeedsCheck);
  const known = stayed.filter((post) => !deliveryNeedsCheck(post));
  const groups = [
    { why: 'posting' as const, posts: known.filter((post) => post.state === 'posting' || post.state === 'checking'), lead: (names: string, one: boolean) => `${names} ${one ? 'was' : 'were'} already posting, so` },
    { why: 'posted' as const, posts: known.filter((post) => post.state === 'posted'), lead: (names: string) => `${names} already posted it, so` },
    { why: 'failed' as const, posts: known.filter((post) => post.state === 'failed'), lead: (names: string) => `${names} did not post, so` },
    { why: 'other' as const, posts: known.filter((post) => post.state === 'scheduled' || post.state === 'on_hold'), lead: (names: string, one: boolean) => `The ${one ? 'post' : 'posts'} on ${names}` },
  ];
  const sentences = groups.flatMap(({ why, posts, lead }) => {
    if (posts.length === 0) return [];
    const one = accountCount(posts) === 1;
    const [single, more] = tail(why);
    const names = accountNames(posts, [...all, ...stayed]);
    return why === 'other' ? [`${lead(names, one)} ${one ? single : more}.`] : [`${lead(names, one)} ${one ? `its post ${single}` : `their posts ${more}`}.`];
  });
  if (uncertain.length > 0) sentences.push(`Check ${accountNames(uncertain, [...all, ...stayed])} again.`);
  return sentences.length === 0 ? null : sentences.join(' ');
}

/** The posts that stayed as they were, named by why. `what`: what they keep. `all`: every post of the draft that is known. */
export function keptWords(kept: readonly Stayed[], what: 'words' | 'time', all: readonly Named[] = kept): string | null {
  return stayedWords(kept, all, () => [`keeps its ${what}`, `keep their ${what}`]);
}

/** The message after Move to drafts for the whole post, with Undo. `all`: every post of the draft that is known. */
export function movedWholeWords(moved: MovedToDrafts, all: readonly Named[] = moved.kept, first = 'Moved to drafts.'): string {
  const rest = stayedWords(moved.kept, all, (why) => (why === 'failed' ? ['stays in Failed', 'stay in Failed'] : ['was not moved', 'were not moved']));
  return rest ? `${first} ${rest}` : first;
}

/** The message after "Unschedule" in the open post's bar (the same action as Move to drafts), with Undo. */
export function unscheduledWholeWords(moved: MovedToDrafts, all: readonly Named[] = moved.kept): string {
  return movedWholeWords(moved, all, 'Unscheduled.');
}

/** Said when an Undo could put back only some of the accounts. */
export const UNDO_NOT_EVERY_ACCOUNT = "Builtiz couldn't undo this for every account. Open the post to check each account.";
const UNCONFIRMED_WHOLE_UNDO = "Builtiz couldn't confirm the undo for every account. Open the post to check each account.";

/** Undo of Move to drafts for the whole post: return confirmed posts and identify uncertain replies for a reread. */
export async function undoWholeMove(deps: WholePostDeps, canceled: readonly string[]): Promise<{ restored: Post[]; problem: string | null }> {
  const answers = await Promise.allSettled(canceled.map((id) => deps.api.restore(id)));
  const restored: Post[] = [];
  let uncertain = false;
  for (const answer of answers) {
    if (answer.status === 'fulfilled') restored.push(answer.value);
    else if (mutationFailure(deps, answer.reason, UNCONFIRMED_UNDO_MOVE).uncertain) uncertain = true;
  }
  const problem = uncertain ? UNCONFIRMED_WHOLE_UNDO : restored.length < canceled.length ? UNDO_NOT_EVERY_ACCOUNT : null;
  return { restored, problem };
}

/** The scheduled copies on screen. Saving can re-read the draft and replace its posts, even after a lost answer. */
export interface ScheduledReview {
  draftId: string | null;
  reviewed: readonly ReviewedDestination[];
  times: ReadonlyMap<string, string>;
}

export function reviewScheduled(draftId: string | null, posts: readonly Post[]): ScheduledReview {
  const waiting = posts.filter((post) => post.state === 'scheduled');
  const reviewed = waiting.map((post) => ({ postId: post.id, socialAccountId: post.socialAccount?.id ?? null }));
  const times = new Map(waiting.map((post) => [post.id, post.publishAt]));
  return { draftId, reviewed, times };
}

/** Keep the destinations the editor showed when the changes were made, even if no copies were scheduled before the save. */
export function keepScheduledReview(previous: ScheduledReview | null, current: ScheduledReview, unapplied: boolean): ScheduledReview {
  return unapplied && previous?.draftId === current.draftId ? previous : current;
}

export const REVIEW_TIMES = 'The time was not changed. Check the accounts and their current times before you try again.';
export const REVIEW_ACCOUNTS = 'The post was not changed. Refresh the page and check which accounts will get the post before updating it.';
export const UNCONFIRMED_UPDATE = "Builtiz couldn't confirm the update. Open the post to check its text and time.";

/** A reviewed post may already have started. No new or moved post can take its place. */
export function stillReviewed(posts: readonly Post[], reviewed: readonly ReviewedDestination[], times?: ReadonlyMap<string, string>): boolean {
  const accounts = new Map(reviewed.map(({ postId, socialAccountId }) => [postId, socialAccountId]));
  return posts.every((post) => post.state !== 'scheduled' || (
    accounts.get(post.id) === (post.socialAccount?.id ?? null) && (!times || times.get(post.id) === post.publishAt)
  ));
}

/** Update post for the whole post: what was typed is saved first; then every post still scheduled takes its network's words. */
export async function updateWholePost(deps: WholePostDeps, saver: Pick<DraftSaver, 'flush' | 'snapshot'>, { draftId, reviewed, times }: ScheduledReview, at: number | null = null): Promise<Result<UpdatedPosts>> {
  await saver.flush();
  const saved = saver.snapshot();
  if (!draftId || saved.saveState !== 'saved' || saved.revision === null || saved.id !== draftId) {
    return { ok: false, message: "Builtiz couldn't save this draft, so the post was not changed. Try again." };
  }
  if (at !== null) {
    const waiting = saved.posts.filter((post) => post.state === 'scheduled');
    if (waiting.length !== reviewed.length || !stillReviewed(waiting, reviewed, times)) return { ok: false, message: REVIEW_TIMES };
    return updateAndMoveReviewed(deps, draftId, saved.revision, at, reviewed, times);
  }
  if (!reviewed.length || !stillReviewed(saved.posts, reviewed)) return { ok: false, message: REVIEW_ACCOUNTS };
  try {
    return { ok: true, value: await deps.api.updateDraft(draftId, saved.revision, reviewed) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, UNCONFIRMED_UPDATE) };
  }
}

/** Send all the reviewed time preconditions with the words, even for copies already at the chosen time. */
export async function updateAndMoveReviewed(deps: WholePostDeps, draftId: string, revision: number, at: number, reviewed: readonly ReviewedDestination[], times: ReadonlyMap<string, string>): Promise<Result<UpdatedPosts>> {
  const refusal = Number.isFinite(at) ? refuseTime(at, deps.now()) : CHOOSE_TIME;
  if (refusal) return { ok: false, message: refusal };
  const checked = reviewed.flatMap((post) => {
    const ifPublishAt = times.get(post.postId);
    return ifPublishAt ? [{ ...post, ifPublishAt }] : [];
  });
  if (checked.length === 0 || checked.length !== reviewed.length) return { ok: false, message: REVIEW_TIMES };
  try {
    return { ok: true, value: await deps.api.updateAndMoveDraft(draftId, revision, new Date(at).toISOString(), checked) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, UNCONFIRMED_UPDATE) };
  }
}

/** A post moved by Change time, and the time it had, for Undo. */
export interface MovedPost {
  post: Post;
  from: string;
}

/** A waiting post the API refused to move (or did not answer for), with the API's own sentence. */
export interface RefusedPost<T> {
  post: T;
  sentence: string;
}

/**
 * Change time for the whole post (the pane, or a Calendar block dragged): every account still waiting moves, each
 * only from the time the person saw (the API refuses a post that moved meanwhile). Accounts that were not waiting
 * stay, and are named by why (`keptWords`); accounts the API refused are kept apart, with its sentence
 * (`refusedWords`). `problem`: the first refusal's sentence, for when nothing moved. Undo is per post (`undoWholeTime`).
 */
export async function changeWholeTime<T extends Pick<Post, 'id' | 'state' | 'publishAt' | 'network' | 'socialAccount'> & Partial<Pick<Post, 'problem' | 'planUntil'>>>(
  deps: WholePostDeps,
  posts: readonly T[],
  at: number,
): Promise<{ moved: MovedPost[]; stayed: T[]; refused: RefusedPost<T>[]; problem: string | null }> {
  const time = refuseTime(at, deps.now());
  if (time) return { moved: [], stayed: [], refused: [], problem: time };
  // Waiting for its time, or for the plan ahead of its time (`canChangeTime`).
  const waiting = posts.filter((post) => canChangeTime(post, deps.now()));
  const stayed = posts.filter((post) => !waiting.includes(post));
  const publishAt = new Date(at).toISOString();
  const answers = await Promise.allSettled(waiting.map((post) => deps.api.changeTime(post.id, publishAt, reviewTime(post))));
  const moved: MovedPost[] = [];
  const refused: RefusedPost<T>[] = [];
  answers.forEach((answer, index) => {
    const before = waiting[index]!;
    if (answer.status === 'fulfilled') moved.push({ post: answer.value, from: before.publishAt });
    else refused.push({ post: before, sentence: deps.sentenceOf(answer.reason, TIME_CHANGE_UNCONFIRMED) });
  });
  return { moved, stayed, refused, problem: refused.some(one => one.sentence === TIME_CHANGE_UNCONFIRMED) ? TIME_CHANGE_UNCONFIRMED : refused[0]?.sentence ?? null };
}

/**
 * The accounts Change time could not move while others moved: "Bluesky was not moved. {the API's sentence}", one
 * sentence per reason. The API's "Nothing was changed." is left out: the other accounts did change.
 */
export function refusedWords(refused: readonly RefusedPost<Named>[], all: readonly Named[]): string | null {
  if (refused.length === 0) return null;
  const reasons = [...new Set(refused.map((one) => one.sentence))];
  return reasons
    .map((sentence) => {
      const posts = refused.filter((one) => one.sentence === sentence).map((one) => one.post);
      if (sentence === TIME_CHANGE_UNCONFIRMED) {
        return `Builtiz could not confirm the time change for ${accountNames(posts, [...all, ...posts])}. Check Calendar before trying again.`;
      }
      const rest = sentence.replace(/\s*Nothing was changed\.\s*/, ' ').trim();
      const head = `${accountNames(posts, [...all, ...posts])} ${accountCount(posts) === 1 ? 'was' : 'were'} not moved.`;
      return rest ? `${head} ${rest}` : head;
    })
    .join(' ');
}

/** Undo of Change time for the whole post: each post moves back, only while it is still at the time it was moved to. */
export async function undoWholeTime(deps: WholePostDeps, moved: readonly MovedPost[]): Promise<{ back: Post[]; problem: string | null }> {
  const answers = await Promise.allSettled(moved.map(({ post, from }) => deps.api.changeTime(post.id, from, reviewTime(post))));
  const back = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
  return { back, problem: back.length === moved.length ? null : "Builtiz couldn't change the time back on every account. Open the post to check each time." };
}

// ---------------------------------------------------------------------------------------------------------
// The open draft's pane, for every account at once
// ---------------------------------------------------------------------------------------------------------

/** The open draft's words and posts, as the pane reads them. */
export interface PaneDraft extends Pictured {
  text: string;
  versions: DraftVersions;
  posts: readonly Post[];
}

export interface WholePane {
  /**
   * `schedule`: nothing waits or went out (no post, or only failed ones and ones on hold): the main button schedules
   * what fits. `update`: a post still waits for its time: the time fields show it, and Update post puts in what changed.
   * `none`: every post went out or is going: nothing to press for the whole post.
   */
  mode: 'schedule' | 'update' | 'none';
  /** Whether the words can be typed in: while a post waits, or can be scheduled again. */
  editable: boolean;
  /** The words shown when they cannot be typed in: the first post's own. */
  text: string;
  /** One line when the draft holds words a post that went out does not have. */
  unposted: string | null;
  copy: boolean;
  /** The posts still waiting for their time, oldest first. */
  waiting: Post[];
  /** True when a waiting post lacks its network's newest words, compared with the words on screen as they are typed. */
  changed: boolean;
  /** The time the fields show for the whole post: the first waiting post's. */
  publishAt: string | null;
}

const canAgain = (post: Pick<Post, 'state' | 'socialAccount' | 'problem'>) => post.state === 'failed' || heldPastItsTime(post);

/**
 * The pane for the whole post. While a post waits, or one can be scheduled again, the draft is edited and the words go
 * where Update post or Schedule sends them. Once every post has gone out (or waits on hold for a reconnect), the
 * words that went are shown, and newer words are named as not posted, never shown under "Posted" as if they were.
 */
export function wholePane(draft: PaneDraft): WholePane {
  const { posts } = draft;
  const waiting = posts.filter((post) => post.state === 'scheduled');
  const changed = waiting.some((post) => post.text !== wordsFor(post.network, draft) || imagesDiffer(post, draft));
  const publishAt = waiting[0]?.publishAt ?? null;
  const live = posts.some((post) => post.state !== 'failed' && post.state !== 'on_hold');
  const mode = waiting.length > 0 ? 'update' : live ? 'none' : 'schedule';
  const editable = posts.length === 0 || waiting.length > 0 || posts.some(canAgain);
  if (editable) return { mode, editable, text: draft.text, unposted: null, copy: false, waiting, changed, publishAt };
  const first = posts[0]!;
  const differs = posts.some((post) => post.text !== wordsFor(post.network, draft) || imagesDiffer(post, draft));
  const unposted = !differs
    ? null
    : posts.some((post) => post.state === 'on_hold')
      ? 'This post is on hold with its earlier text. Your changes are not in it.'
      : posts.some((post) => post.state === 'posted')
        ? 'The earlier text was posted. Your changes were not.'
        : 'Builtiz is posting the earlier text. Your changes were not added.';
  return { mode: live ? 'none' : 'schedule', editable, text: first.text, unposted, copy: differs, waiting, changed, publishAt };
}

/**
 * Leaving a post whose waiting posts lack the newest words, or with a time chosen in the fields but not applied:
 * what "Update post" in the message that follows sends, a refusal if the accounts changed, or null when nothing
 * waits. Words are offered only once saved, by their revision. A time is offered only while it can still be used,
 * and only from the time each post had.
 */
export interface WholeLeavingOffer {
  draftId: string;
  reviewed: readonly ReviewedDestination[];
  revision: number | null;
  time: { at: number; posts: { id: string; review: TimeReview }[] } | null;
}

export function wholeLeavingOffer(
  draft: PaneDraft & { id: string | null; revision: number | null; saveState: string },
  chosenAt: number | string | null,
  now: number,
  { draftId, reviewed, times }: ScheduledReview,
): WholeLeavingOffer | string | null {
  const pane = wholePane(draft);
  if (!draft.id || draft.id !== draftId || pane.waiting.length === 0) return null;
  const revision = pane.changed && draft.saveState === 'saved' && draft.revision !== null ? draft.revision : null;
  if (typeof chosenAt === 'string') return chosenAt;
  const timeRefusal = chosenAt === null ? null : Number.isFinite(chosenAt) ? refuseTime(chosenAt, now) : CHOOSE_TIME;
  if (timeRefusal) return timeRefusal;
  const moving = chosenAt === null ? [] : pane.waiting.filter((post) => Date.parse(post.publishAt) !== chosenAt);
  if (moving.length > 0 && pane.changed && revision === null) return "Builtiz couldn't save this draft. Open it to check the text and time.";
  // Saving the draft can refresh the copies. A change to the time is still pending if it differed on the screen we left.
  const changeBoth = revision !== null && chosenAt !== null && [...times.values()].some((before) => Date.parse(before) !== chosenAt);
  const timePosts = changeBoth ? pane.waiting : moving;
  const time = timePosts.length > 0 && chosenAt !== null ? { at: chosenAt, posts: timePosts.map((post) => ({ id: post.id, review: reviewTime(post) })) } : null;
  if (time && revision !== null && time.posts.length !== reviewed.length) return REVIEW_TIMES;
  if (revision === null && time === null) return null;
  if (!stillReviewed(pane.waiting, reviewed, time ? times : undefined)) return time ? REVIEW_TIMES : REVIEW_ACCOUNTS;
  return { draftId: draft.id, revision, reviewed, time };
}

/** The line over posts about to be posted (their time is here, or Post now was pressed): on which networks, and whether the line offers "Don't post". */
export function aboutToPostAll(posts: readonly Named[], messageShown: boolean): { words: string; stop: boolean } {
  const social = posts.filter((post) => post.network !== 'test');
  return { words: social.length === 0 ? 'This will be posted in a few seconds.' : `Posting on ${accountNames(social)} in a few seconds.`, stop: !messageShown };
}
