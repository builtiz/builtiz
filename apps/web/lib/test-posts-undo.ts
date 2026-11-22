/**
 * What Undo does after "Move it to Bluesky" / "Move them to Bluesky" on the Social accounts screen, as plain
 * code with tests (test-posts-undo.test.ts). The screen only shows what this answers.
 *
 * - Undo sends back the value the move answered, which names exactly the posts it moved, so a post scheduled on
 *   that account for any other reason is never touched. The API puts each back only while it is still scheduled
 *   on that account, and only for 2 minutes after the move.
 * - One Undo, one message: once it worked, or the API said it no longer works, every later press does nothing
 *   and the message with Undo closes. A press while one is on its way does nothing either.
 * - The Undo belongs to the account the move was made for: once another account is signed in on this browser,
 *   pressing it sends nothing, and an answer that arrives then is put on no screen.
 * - Fewer may come back than were moved (some were posted or changed meanwhile): the sentence says how many.
 */

import { NotThisAccount } from './owned-work';
import { TEST_POSTS_UNDO_FAILED, testPostsUndoneWords } from './social-accounts';

/** What the move answered: the social account the posts were moved to, how many, and the value its Undo sends. */
export interface MovedPosts {
  accountId: string;
  moved: number;
  undo: string;
}

export interface UndoMoveDeps {
  /** The undo call, bound to the account the move was made for. Answers how many posts were put back. */
  undo(accountId: string, undo: string): Promise<{ moved: number }>;
  /** False once another account is signed in on this browser. */
  stillTheirs(): boolean;
  /** The posts are back: the social accounts are read again quietly (the notice returns), and the lists of posts and the Calendar too. */
  putBack(): void;
}

export type UndoMoveResult =
  /** Put back (all, some or none): the sentence says how many. The Undo is used up. */
  | { kind: 'done'; words: string }
  /** The API said this Undo no longer works: its sentence is shown as a refusal. The Undo is used up. */
  | { kind: 'refused'; words: string }
  /** The call did not work: nothing was changed, and the Undo stays to try again. */
  | { kind: 'failed'; words: string }
  /** Used up already, or a press is on its way: this press does nothing (the message with Undo closes when used up). */
  | { kind: 'used' }
  | { kind: 'busy' }
  /** Another account is signed in now: nothing is said and nothing is put on screen. */
  | { kind: 'not_theirs' };

/** Whether the message after the move offers Undo: only when it moved something and answered a value to undo it with. */
export function offersUndo(moved: { moved: number; undo: string | null }): moved is { moved: number; undo: string } {
  return moved.moved > 0 && typeof moved.undo === 'string';
}

/** The refusal's own sentence, when the API gave one (a 409: this Undo no longer works). */
function refusalSentence(problem: unknown): string | null {
  if (typeof problem !== 'object' || problem === null) return null;
  const { status, sentence } = problem as { status?: unknown; sentence?: unknown };
  return status === 409 && typeof sentence === 'string' && sentence !== '' ? sentence : null;
}

/** The Undo of one move. Each press of its button calls the answer; the answer keeps whether it was used. */
export function undoForMove(deps: UndoMoveDeps, move: MovedPosts): () => Promise<UndoMoveResult> {
  let used = false;
  let busy = false;
  return async () => {
    if (used) return { kind: 'used' };
    if (busy) return { kind: 'busy' };
    if (!deps.stillTheirs()) return { kind: 'not_theirs' };
    busy = true;
    let back: number;
    try {
      back = (await deps.undo(move.accountId, move.undo)).moved;
    } catch (problem) {
      if (problem instanceof NotThisAccount || !deps.stillTheirs()) return { kind: 'not_theirs' };
      const sentence = refusalSentence(problem);
      if (sentence) {
        used = true;
        return { kind: 'refused', words: sentence };
      }
      return { kind: 'failed', words: TEST_POSTS_UNDO_FAILED };
    } finally {
      busy = false;
    }
    used = true;
    // Asked again: the answer took time, and it is the first account's.
    if (!deps.stillTheirs()) return { kind: 'not_theirs' };
    deps.putBack();
    return { kind: 'done', words: testPostsUndoneWords(back, move.moved) };
  };
}
