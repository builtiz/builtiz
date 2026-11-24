/**
 * The post pane when a post goes to several accounts, as plain code with tests (post-rows.test.ts): one row per
 * account, the line for the whole post, and the actions that act on the whole post in one press (Move to drafts,
 * Update post, Change time), each naming any account that had already started and so stayed as it was.
 */

import type { DraftVersions, MovedToDrafts, Post, UpdatedPosts } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import type { DraftSaver } from './draft-saver';
import { tryAgainLabel, type ActionApi, type ActionDeps, type Result } from './schedule-actions';
import { refuseTime } from './schedule-times';
import { shownName } from './shown-name';
import { wordsFor } from './network-words';
import { heldPastItsTime, postLine, unclear, type PostLineWords } from './social-accounts';

/** The next step a row offers, beside the state words and any Reconnect or link of its line. */
export type RowNext = { kind: 'try_again'; label: string } | { kind: 'settle'; yes: string; no: string } | { kind: 'update'; label: 'Update post' } | null;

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
}

/** The names of the networks of some posts, once each: "Bluesky", "Bluesky and LinkedIn". */
function networkNames(posts: readonly Pick<Post, 'network'>[]): string {
  const names = [...new Set(posts.map((post) => RULES[post.network].name))];
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

const hasStarted = (post: Pick<Post, 'state'>) => post.state === 'posted' || post.state === 'posting' || post.state === 'checking';
const notPosted = (post: Pick<Post, 'state'>) => post.state === 'failed' || post.state === 'on_hold';

/** True when a row offers "Try again": a failed post, or one on hold whose account is connected again. */
const offersTryAgain = (post: Pick<Post, 'state' | 'socialAccount'>) => post.state === 'failed' || heldPastItsTime(post);

/** One row per live post of the draft, oldest first, as the API answers them. */
export function postRows(posts: readonly Post[], when?: { zone: string; now: number }): AccountRow[] {
  return posts.map((post) => {
    const line = postLine(post, when);
    let next: RowNext = null;
    if (offersTryAgain(post)) next = { kind: 'try_again', label: tryAgainLabel(post.network) };
    else if (unclear(post) && line.settle) next = { kind: 'settle', ...line.settle };
    else if (post.state === 'scheduled' && post.changed) next = { kind: 'update', label: 'Update post' };
    const started = next?.kind === 'try_again' ? posts.filter((other) => other.id !== post.id && other.network !== post.network && hasStarted(other)) : [];
    const note = started.length === 0 ? null : started.length === 1 || new Set(started.map((other) => other.network)).size === 1 ? `The ${networkNames(started)} post will not be posted again.` : `The ${networkNames(started)} posts will not be posted again.`;
    return { id: post.id, network: post.network, name: post.socialAccount ? shownName(post.socialAccount) : RULES.test.name, state: post.state, line, next, note };
  });
}

/**
 * The line for the whole post: "Partly posted", with the outcome sentence, when some accounts posted and some did
 * not. Nothing of its own otherwise: the rows say it.
 */
export function wholeLine(posts: readonly Pick<Post, 'state' | 'network'>[]): { badge: 'Partly posted' | null; words: string | null } {
  const posted = posts.filter((post) => post.state === 'posted');
  const missed = posts.filter(notPosted);
  if (posted.length === 0 || missed.length === 0) return { badge: null, words: null };
  return { badge: 'Partly posted', words: `Posted on ${networkNames(posted)}. Not posted on ${networkNames(missed)}.` };
}

/** What acts on the whole post: the drafts calls for every account at once, and the per-post calls behind them. */
export interface WholePostApi {
  /** POST /api/drafts/:id/cancel. */
  cancelDraft(draftId: string): Promise<MovedToDrafts>;
  /** POST /api/drafts/:id/update. */
  updateDraft(draftId: string, revision: number): Promise<UpdatedPosts>;
}

export type WholePostDeps = Omit<ActionDeps, 'api'> & { api: WholePostApi & Pick<ActionApi, 'restore' | 'changeTime'> };

const NOTHING_CHANGED = 'Nothing was changed.';

/** Move to drafts for the whole post: every account still waiting, in one press. Undo is `undoWholeMove` with `canceled`. */
export async function moveWholeToDrafts(deps: WholePostDeps, draftId: string): Promise<Result<MovedToDrafts>> {
  try {
    return { ok: true, value: await deps.api.cancelDraft(draftId) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_CHANGED} Try again.`) };
  }
}

/** The posts that had started, so stayed as they were, named in one sentence. `what`: what they keep. */
export function keptWords(kept: readonly Pick<Post, 'network'>[], what: 'words' | 'time'): string | null {
  if (kept.length === 0) return null;
  const one = kept.length === 1 || new Set(kept.map((post) => post.network)).size === 1;
  return one ? `The ${networkNames(kept)} post had already started, so it keeps its ${what}.` : `The ${networkNames(kept)} posts had already started, so they keep their ${what}.`;
}

/** The message after Move to drafts for the whole post, with Undo. */
export function movedWholeWords(moved: MovedToDrafts): string {
  if (moved.kept.length === 0) return 'Moved to drafts.';
  const one = moved.kept.length === 1 || new Set(moved.kept.map((post) => post.network)).size === 1;
  return one ? `Moved to drafts. The ${networkNames(moved.kept)} post had already started, so it stays.` : `Moved to drafts. The ${networkNames(moved.kept)} posts had already started, so they stay.`;
}

/** Undo of Move to drafts for the whole post: each post that moved comes back. */
export async function undoWholeMove(deps: WholePostDeps, canceled: readonly string[]): Promise<{ restored: Post[]; problem: string | null }> {
  const answers = await Promise.allSettled(canceled.map((id) => deps.api.restore(id)));
  const restored = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
  return { restored, problem: restored.length === canceled.length ? null : "Builtiz couldn't undo this on every network. Open the post and schedule it again there." };
}

/** Update post for the whole post: what was typed is saved first; then every post still scheduled takes its network's words. */
export async function updateWholePost(deps: WholePostDeps, saver: Pick<DraftSaver, 'flush' | 'snapshot'>, draftId: string): Promise<Result<UpdatedPosts>> {
  await saver.flush();
  const saved = saver.snapshot();
  if (saved.saveState !== 'saved' || saved.revision === null || saved.id !== draftId) {
    return { ok: false, message: "Builtiz couldn't save this draft, so the post was not changed. Try again." };
  }
  try {
    return { ok: true, value: await deps.api.updateDraft(draftId, saved.revision) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, 'Builtiz did not answer. The post was not changed. Try again.') };
  }
}

/** A post moved by Change time, and the time it had, for Undo. */
export interface MovedPost {
  post: Post;
  from: string;
}

/**
 * Change time for the whole post (the pane, or a Calendar block dragged): every account still waiting moves, each
 * only from the time the person saw (the API refuses a post that moved meanwhile). Accounts that had started, or
 * that the API refused, stay, and are named (`keptWords`). Undo is per post (`undoWholeTime`).
 */
export async function changeWholeTime<T extends Pick<Post, 'id' | 'state' | 'publishAt' | 'network'>>(deps: WholePostDeps, posts: readonly T[], at: number): Promise<{ moved: MovedPost[]; stayed: T[]; problem: string | null }> {
  const time = refuseTime(at, deps.now());
  if (time) return { moved: [], stayed: [], problem: time };
  const waiting = posts.filter((post) => post.state === 'scheduled');
  const stayed = posts.filter((post) => post.state !== 'scheduled');
  const publishAt = new Date(at).toISOString();
  const answers = await Promise.allSettled(waiting.map((post) => deps.api.changeTime(post.id, publishAt, post.publishAt)));
  const moved: MovedPost[] = [];
  let problem: string | null = null;
  answers.forEach((answer, index) => {
    const before = waiting[index]!;
    if (answer.status === 'fulfilled') moved.push({ post: answer.value, from: before.publishAt });
    else {
      stayed.push(before);
      problem ??= deps.sentenceOf(answer.reason, `Builtiz did not answer. ${NOTHING_CHANGED} Try again.`);
    }
  });
  return { moved, stayed, problem };
}

/** Undo of Change time for the whole post: each post moves back, only while it is still at the time it was moved to. */
export async function undoWholeTime(deps: WholePostDeps, moved: readonly MovedPost[]): Promise<{ back: Post[]; problem: string | null }> {
  const answers = await Promise.allSettled(moved.map(({ post, from }) => deps.api.changeTime(post.id, from, post.publishAt)));
  const back = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
  return { back, problem: back.length === moved.length ? null : "Builtiz couldn't move every network back. Check the post's time." };
}

// ---------------------------------------------------------------------------------------------------------
// The open draft's pane, for every account at once
// ---------------------------------------------------------------------------------------------------------

/** The open draft's words and posts, as the pane reads them. */
export interface PaneDraft {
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

const canAgain = (post: Pick<Post, 'state' | 'socialAccount'>) => post.state === 'failed' || heldPastItsTime(post);

/**
 * The pane for the whole post. While a post waits, or one can be scheduled again, the draft is edited and the words go
 * where Update post or Schedule sends them. Once every post has gone out (or waits on hold for a reconnect), the
 * words that went are shown, and newer words are named as not posted, never shown under "Posted" as if they were.
 */
export function wholePane(draft: PaneDraft): WholePane {
  const { posts } = draft;
  const waiting = posts.filter((post) => post.state === 'scheduled');
  const changed = waiting.some((post) => post.text !== wordsFor(post.network, draft));
  const publishAt = waiting[0]?.publishAt ?? null;
  const live = posts.some((post) => post.state !== 'failed' && post.state !== 'on_hold');
  const mode = waiting.length > 0 ? 'update' : live ? 'none' : 'schedule';
  const editable = posts.length === 0 || waiting.length > 0 || posts.some(canAgain);
  if (editable) return { mode, editable, text: draft.text, unposted: null, copy: false, waiting, changed, publishAt };
  const first = posts[0]!;
  const differs = posts.some((post) => post.text !== wordsFor(post.network, draft));
  const unposted = !differs
    ? null
    : posts.some((post) => post.state === 'on_hold')
      ? 'This post is on hold with its earlier text. Your changes are not in it.'
      : posts.some((post) => post.state === 'posted')
        ? 'The earlier version was posted. Your changes were not.'
        : 'Builtiz is posting the earlier version. Your changes were not added.';
  return { mode: live ? 'none' : 'schedule', editable, text: first.text, unposted, copy: differs, waiting, changed, publishAt };
}

/**
 * Leaving a post whose waiting posts lack the newest words, or with a time chosen in the fields but not applied:
 * what "Update post" in the message that follows sends, or null when nothing waits. Words are offered only once
 * saved, by their revision; a time only while it can still be used, and only from the time each post had.
 */
export interface WholeLeavingOffer {
  draftId: string;
  revision: number | null;
  time: { at: number; posts: { id: string; from: string }[] } | null;
}

export function wholeLeavingOffer(
  draft: PaneDraft & { id: string | null; revision: number | null; saveState: string },
  chosenAt: number | null,
  now: number,
): WholeLeavingOffer | null {
  const pane = wholePane(draft);
  if (!draft.id || pane.waiting.length === 0) return null;
  const revision = pane.changed && draft.saveState === 'saved' && draft.revision !== null ? draft.revision : null;
  const moving = chosenAt === null || refuseTime(chosenAt, now) !== null ? [] : pane.waiting.filter((post) => Date.parse(post.publishAt) !== chosenAt);
  const time = moving.length > 0 && chosenAt !== null ? { at: chosenAt, posts: moving.map((post) => ({ id: post.id, from: post.publishAt })) } : null;
  return revision === null && time === null ? null : { draftId: draft.id, revision, time };
}

/** The accounts named in a list of posts' networks: "Bluesky", "Bluesky and LinkedIn". */
export function postNames(posts: readonly Pick<Post, 'network'>[]): string {
  return networkNames(posts);
}

/** The line over posts about to be posted (their time is here, or Post now was pressed): on which networks, and whether the line offers "Don't post". */
export function aboutToPostAll(posts: readonly Pick<Post, 'network'>[], messageShown: boolean): { words: string; stop: boolean } {
  const social = posts.filter((post) => post.network !== 'test');
  return { words: social.length === 0 ? 'This will be posted in a few seconds.' : `Posting on ${networkNames(social)} in a few seconds.`, stop: !messageShown };
}
