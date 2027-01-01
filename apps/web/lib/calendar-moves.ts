/**
 * What a drag on the Calendar does, as plain code with tests (calendar-moves.test.ts). The screen only shows
 * what these answer.
 *
 * - Moving a post shows it at its new time at once, then sends Change time. If the API refuses (posting already
 *   started, or the time passed), the post goes back where it was and the API's sentence is shown. A post is
 *   claimed by the API before it posts, so a move can never make it post twice.
 * - A draft dropped on a day or a time is read first, so the dialog shows its words and the press schedules the
 *   revision the person saw. If the draft changed since, the API refuses and says so.
 */

import type { Draft, DraftVersions, Post, PostSummary, SocialNetwork } from '@builtiz/contracts';
import type { ActionDeps, LeftOut, Result, TargetAccount } from './schedule-actions';
import { NotThisAccount } from './owned-work';
import { leftByApi, mainButton, postsMade, refuseText, reviewTime, SCHEDULE_UNCONFIRMED, whatFits } from './schedule-actions';
import { CHOOSE_NOTHING_SCHEDULED, wordsFor } from './network-words';
import { refuseTime, TIME_CHANGE_UNCONFIRMED } from './schedule-times';

const NOTHING_SCHEDULED = 'Nothing was scheduled.';

/** How a move shows on screen, and how it learns where a post really is after a refusal. */
export interface MoveScreen {
  /** Puts a row on screen (the Calendar and the lists). */
  show(row: PostSummary): void;
  /** The post is no longer scheduled anywhere (moved to drafts elsewhere): its card goes. */
  gone(id: string): void;
  /** Reads the post as it is now: null when it is gone, undefined when it could not be read. */
  reread(id: string): Promise<PostSummary | null | undefined>;
  /** Marks the cached lists and Calendar out of date and reads their visible rows again. */
  invalidate?(): void;
  /** False once another account is signed in on this browser: nothing of this post is put on screen any more. Left out: always theirs. */
  stillTheirs?(): boolean;
}

/** The words when the same post is already moving: the second move or Undo is not sent. */
export const STILL_MOVING = 'Builtiz is still saving the last change to this post. Try again in a moment.';
/** A lost response leaves the actual time uncertain until it is checked. */
export const NO_ANSWER = TIME_CHANGE_UNCONFIRMED;

/**
 * Moves a post to `at`. It shows at its new time at once; then as the API answered. When the API refuses, the
 * post is read again and shown as it is now (posting may have started, or another tab moved it), never as the
 * copy the drag began with. If it cannot be read, the copy from before the move is shown. The API checks the
 * account and time the person saw. Once another account is signed in on this browser nothing is
 * put on screen, neither the answer nor the put-back: one account's posts never enter another's lists.
 */
export async function movePost(deps: ActionDeps, screen: MoveScreen, post: PostSummary, at: number): Promise<Result<Post>> {
  const refusal = refuseTime(at, deps.now());
  if (refusal) return { ok: false, message: refusal };
  const theirs = () => screen.stillTheirs?.() ?? true;
  if (!theirs()) return { ok: false, message: deps.sentenceOf(new NotThisAccount(), NO_ANSWER) };
  screen.show({ ...post, publishAt: new Date(at).toISOString() });
  try {
    const moved = await deps.api.changeTime(post.id, new Date(at).toISOString(), reviewTime(post));
    return { ok: true, value: moved };
  } catch (problem) {
    const message = deps.sentenceOf(problem, NO_ANSWER);
    if (!theirs()) return { ok: false, message };
    const now = await screen.reread(post.id).catch(() => undefined);
    // Asked again: the read took time, and its answer is the first account's too.
    if (!theirs()) return { ok: false, message };
    if (now === null) screen.gone(post.id);
    else screen.show(now ?? post);
    if (now === undefined || message === NO_ANSWER) screen.invalidate?.();
    return { ok: false, message };
  }
}

/**
 * One move per post at a time: a second drag of a post whose move is still on its way is not sent, so two moves
 * never race each other.
 */
export function createMoveGuard() {
  const moving = new Set<string>();
  return {
    begin(id: string): boolean {
      if (moving.has(id)) return false;
      moving.add(id);
      return true;
    },
    end(id: string): void {
      moving.delete(id);
    },
    busy: (id: string) => moving.has(id),
  };
}
export type MoveGuard = ReturnType<typeof createMoveGuard>;

/** A drag on the Calendar, or Change time from a sheet: one at a time per post. */
export async function guardedMove(deps: ActionDeps, guard: MoveGuard, screen: MoveScreen, post: PostSummary, at: number): Promise<Result<Post>> {
  if (!guard.begin(post.id)) return { ok: false, message: STILL_MOVING };
  try {
    // From the time on screen: if another tab moved it meanwhile, the API says so and nothing changes.
    return await movePost(deps, screen, post, at);
  } finally {
    guard.end(post.id);
  }
}

/** What an Undo of a move answers: done, or a sentence, and whether the Undo stays offered (nothing answered). */
export type UndoResult = { ok: true; value: Post } | { ok: false; message: string; keepUndo: boolean };

/**
 * Undo of a move: the post goes back to `back`, and only while it is still where the move put it (`moved`): the
 * API checks that in the same change (`ifPublishAt`), so a newer change in another tab is never overwritten. When
 * nothing answered, the time must be checked before another move.
 */
export async function undoMove(deps: ActionDeps, guard: MoveGuard, screen: MoveScreen, moved: PostSummary, back: string): Promise<UndoResult> {
  if (!guard.begin(moved.id)) return { ok: false, message: STILL_MOVING, keepUndo: true };
  try {
    const result = await movePost(deps, screen, moved, Date.parse(back));
    if (result.ok) return result;
    return { ok: false, message: result.message, keepUndo: false };
  } finally {
    guard.end(moved.id);
  }
}

/** A draft dropped on the Calendar, as the dialog shows it: its words, the save the press approves, and where it goes. */
export interface DroppedDraft {
  id: string;
  title: string;
  text: string;
  versions: DraftVersions;
  revision: number;
  /** The accounts the draft is set to post to (its own set, else the set chosen last), as they were read with it. */
  chosen: TargetAccount[];
  /** How many social accounts are connected: none means the test network, as before accounts existed. */
  connected: number;
}

/** The API's words for TikTok scheduled anywhere but the post itself (apps/api/src/posts.ts, TIKTOK_ELSEWHERE). */
export const TIKTOK_ONLY_FROM_POST = "Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown.";
const TIKTOK_OPEN_POST = 'Open the post in Builtiz and schedule it there.';

/** Where a dropped draft goes, worked out from the draft and the social accounts read with it. */
export type ChosenFor = (draft: Draft) => { chosen: TargetAccount[]; connected: number };

/**
 * Reads the dropped draft, after sending what was typed in it on this tab. Answers why it cannot be scheduled (no
 * account chosen, no words, every chosen network over its limit) as a sentence, or the draft. A draft whose words fit
 * some of its networks is offered: the dialog names where it goes and what is left out. `opens`: the refusal is fixed
 * in the draft itself (its accounts, its words, its choices), so the dialog offers the draft to open beside its sentence.
 */
export async function readDroppedDraft(read: (id: string) => Promise<Draft>, flush: (id: string) => Promise<void>, id: string, chosenFor: ChosenFor = () => ({ chosen: [], connected: 0 })): Promise<Result<DroppedDraft> | { ok: false; message: string; opens: true }> {
  try {
    await flush(id);
    const draft = await read(id);
    if (draft.posts.some((post) => post.state !== 'failed' && post.state !== 'on_hold')) return { ok: false, message: 'This draft is already scheduled. Nothing was changed.' };
    const { chosen, connected } = chosenFor(draft);
    // TikTok's declaration is shown only on the post itself, so the API refuses TikTok from here: said before the dialog.
    const others = chosen.filter((account) => account.network !== 'tiktok');
    if (chosen.length > 0 && others.length === 0) return { ok: false, message: `${TIKTOK_ONLY_FROM_POST} ${NOTHING_SCHEDULED} ${TIKTOK_OPEN_POST}`, opens: true };
    const plan = mainButton({ chosen: others, connected, draft, now: false, posts: draft.posts });
    if (plan.disabled) {
      if (chosen.length === 0) return { ok: false, message: CHOOSE_NOTHING_SCHEDULED, opens: true };
      const first = others[0]!;
      return { ok: false, message: `${refuseText(wordsFor(first.network, draft), first.network) ?? plan.description ?? 'Write something first.'} ${NOTHING_SCHEDULED}`, opens: true };
    }
    if (plan.testNetwork) {
      const words = refuseText(draft.text, 'test');
      if (words) return { ok: false, message: `${words} ${NOTHING_SCHEDULED}`, opens: true };
    }
    return { ok: true, value: { id: draft.id, title: draft.title, text: draft.text, versions: draft.versions, revision: draft.revision, chosen, connected } };
  } catch {
    return { ok: false, message: `Builtiz couldn't open this draft. ${NOTHING_SCHEDULED} Try again.` };
  }
}

/**
 * What the dialog says about where the dropped draft goes: the accounts sent, and those left out with why.
 * `blocked` when nothing can go (every chosen account left out): the dialog then says why, and offers the draft to open.
 */
export function droppedPlan(draft: DroppedDraft): { targets: TargetAccount[]; left: LeftOut[]; testNetwork: boolean; blocked: boolean } {
  if (draft.chosen.length === 0) return { targets: [], left: [], testNetwork: draft.connected === 0, blocked: draft.connected !== 0 };
  const fit = whatFits(draft.chosen, draft);
  // TikTok is scheduled only from the post itself (`readDroppedDraft`): left out here in the API's words, never sent.
  const tiktok = (account: TargetAccount) => account.network === 'tiktok';
  const targets = fit.targets.filter((account) => !tiktok(account));
  const left = [...fit.left.filter((row) => !tiktok(row.account)), ...draft.chosen.filter(tiktok).map((account) => ({ account, reason: TIKTOK_ONLY_FROM_POST }))];
  return { targets, left, testNetwork: false, blocked: targets.length === 0 };
}

/**
 * The words the dialog shows, since its press approves them: the shared words when a network it posts to uses them
 * (or the test network), and each network with words of its own, once per network, in the order first chosen.
 */
export function droppedWords(draft: Pick<DroppedDraft, 'text' | 'versions'>, targets: readonly Pick<TargetAccount, 'network'>[]): { shared: string | null; own: { network: SocialNetwork; text: string }[] } {
  const networks = [...new Set(targets.map((account) => account.network))];
  const own = networks.map((network) => ({ network, text: wordsFor(network, draft) })).filter((words) => words.text !== draft.text);
  const shared = networks.length === 0 || own.length < networks.length ? draft.text : null;
  return { shared, own };
}

/** True when the accounts a press would send to are not the ones the dialog named (an account changed meanwhile). */
export function targetsChanged(shown: readonly Pick<TargetAccount, 'id' | 'state'>[], now: readonly Pick<TargetAccount, 'id' | 'state'>[]): boolean {
  return shown.length !== now.length || shown.some((account, index) => account.id !== now[index]?.id || account.state !== now[index]?.state);
}

/**
 * Schedule from the dialog: the draft's revision the dialog showed, at `at`, on the accounts it named whose words fit
 * (the test network, sent as null, when none is connected). Answers every live post of the draft and those it made.
 */
export async function scheduleDropped(deps: ActionDeps, draft: DroppedDraft, at: number): Promise<Result<{ made: Post[]; posts: Post[]; existed: boolean; left: LeftOut[] }>> {
  const refusal = refuseTime(at, deps.now());
  if (refusal) return { ok: false, message: refusal };
  const plan = droppedPlan(draft);
  if (plan.blocked) return { ok: false, message: CHOOSE_NOTHING_SCHEDULED };
  try {
    const where = plan.testNetwork ? { socialAccountId: null } : { socialAccountIds: plan.targets.map((account) => account.id) };
    const { posts, existed, leftOut } = await deps.api.schedule(draft.id, { revision: draft.revision, publishAt: new Date(at).toISOString(), ...where });
    const sent = leftByApi(plan, leftOut);
    const made = postsMade(posts, sent.targets);
    if (posts.length === 0) return { ok: false, message: SCHEDULE_UNCONFIRMED };
    return { ok: true, value: { made: made.length > 0 ? made : posts, posts, existed, left: sent.left } };
  } catch (problem) {
    deps.scheduleRefused?.();
    return { ok: false, message: deps.sentenceOf(problem, SCHEDULE_UNCONFIRMED) };
  }
}
