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

import type { Draft, Post, PostSummary } from '@builtiz/contracts';
import type { ActionDeps, Result } from './schedule-actions';
import { refuseText } from './schedule-actions';
import { refuseTime } from './schedule-times';

const NOTHING_CHANGED = 'Nothing was changed.';
const NOTHING_SCHEDULED = 'Nothing was scheduled.';

/** How a move shows on screen, and how it learns where a post really is after a refusal. */
export interface MoveScreen {
  /** Puts a row on screen (the Calendar and the lists). */
  show(row: PostSummary): void;
  /** The post is no longer scheduled anywhere (moved to drafts elsewhere): its card goes. */
  gone(id: string): void;
  /** Reads the post as it is now: null when it is gone, undefined when it could not be read. */
  reread(id: string): Promise<PostSummary | null | undefined>;
}

/**
 * Moves a post to `at`. It shows at its new time at once; then as the API answered. When the API refuses, the
 * post is read again and shown as it is now (posting may have started, or another tab moved it), never as the
 * copy the drag began with. If it cannot be read, the copy from before the move is shown.
 */
export async function movePost(deps: ActionDeps, screen: MoveScreen, post: PostSummary, at: number): Promise<Result<Post>> {
  const refusal = refuseTime(at, deps.now());
  if (refusal) return { ok: false, message: refusal };
  screen.show({ ...post, publishAt: new Date(at).toISOString() });
  try {
    const moved = await deps.api.changeTime(post.id, new Date(at).toISOString());
    return { ok: true, value: moved };
  } catch (problem) {
    const now = await screen.reread(post.id).catch(() => undefined);
    if (now === null) screen.gone(post.id);
    else screen.show(now ?? post);
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_CHANGED} Try again.`) };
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

/**
 * Whether Undo of a move may still put the post back: only while it is still scheduled at the time that move
 * gave it. After a newer change (another move, Change time elsewhere, posting started) Undo changes nothing.
 */
export function undoStillFits(current: Pick<PostSummary, 'state' | 'publishAt'> | null | undefined, movedTo: string): boolean {
  return !!current && current.state === 'scheduled' && Date.parse(current.publishAt) === Date.parse(movedTo);
}

/** A draft dropped on the Calendar, as the dialog shows it: its words and the save the press approves. */
export interface DroppedDraft {
  id: string;
  title: string;
  text: string;
  revision: number;
}

/**
 * Reads the dropped draft, after sending what was typed in it on this tab. Answers why it cannot be scheduled
 * (no words, too long) as a sentence, or the draft.
 */
export async function readDroppedDraft(read: (id: string) => Promise<Draft>, flush: (id: string) => Promise<void>, id: string): Promise<Result<DroppedDraft>> {
  try {
    await flush(id);
    const draft = await read(id);
    if (draft.post) return { ok: false, message: 'This draft is already scheduled. Nothing was changed.' };
    const words = refuseText(draft.text);
    if (words) return { ok: false, message: `${words} ${NOTHING_SCHEDULED}` };
    return { ok: true, value: { id: draft.id, title: draft.title, text: draft.text, revision: draft.revision } };
  } catch {
    return { ok: false, message: `Builtiz couldn't open this draft. ${NOTHING_SCHEDULED} Try again.` };
  }
}

/** Schedule from the dialog: the draft's revision the dialog showed, at `at`. */
export async function scheduleDropped(deps: ActionDeps, draft: DroppedDraft, at: number): Promise<Result<{ post: Post; existed: boolean }>> {
  const refusal = refuseTime(at, deps.now());
  if (refusal) return { ok: false, message: refusal };
  try {
    return { ok: true, value: await deps.api.schedule(draft.id, { revision: draft.revision, publishAt: new Date(at).toISOString() }) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_SCHEDULED} Try again.`) };
  }
}
