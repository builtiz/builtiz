/**
 * The post pane when a post goes to several accounts, as plain code with tests (post-rows.test.ts): one row per
 * account, the line for the whole post, and the actions that act on the whole post in one press (Move to drafts,
 * Update post, Change time), each naming any account that had already started and so stayed as it was.
 */

import type { MovedToDrafts, Post, UpdatedPosts } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import type { DraftSaver } from './draft-saver';
import { tryAgainLabel, type ActionApi, type ActionDeps, type Result } from './schedule-actions';
import { refuseTime } from './schedule-times';
import { shownName } from './shown-name';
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
