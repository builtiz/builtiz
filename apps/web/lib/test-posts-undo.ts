/**
 * What Undo does after "Move it to Bluesky" / "Move them to Bluesky" on the Social accounts screen, as plain
 * code with tests (test-posts-undo.test.ts). The screen only shows what this answers.
 *
 * - Undo names exactly the posts the move answered, so a post scheduled on that account for any other reason
 *   is never touched. The API puts each back only while it is still scheduled on that account.
 * - The Undo belongs to the account the move was made for: once another account is signed in on this browser,
 *   pressing it sends nothing, and an answer that arrives then is put on no screen.
 * - Fewer may come back than were moved (some were posted or changed meanwhile): the sentence says how many.
 */

import { NotThisAccount } from './owned-work';
import { TEST_POSTS_UNDO_FAILED, testPostsUndoneWords } from './social-accounts';

/** What the move answered: the social account the posts were moved to, and which posts. */
export interface MovedPosts {
  accountId: string;
  postIds: readonly string[];
}

export interface UndoMoveDeps {
  /** The undo call, bound to the account the move was made for. Answers how many posts were put back. */
  undo(accountId: string, postIds: readonly string[]): Promise<{ moved: number }>;
  /** False once another account is signed in on this browser. */
  stillTheirs(): boolean;
  /** The posts are back: the social accounts are read again quietly (the notice returns), and the lists of posts and the Calendar too. */
  putBack(): void;
}

export type UndoMoveResult =
  /** Put back (all, some or none): the sentence says how many. The Undo is used up. */
  | { kind: 'done'; words: string }
  /** The call did not work: nothing was changed, and the Undo stays to try again. */
  | { kind: 'failed'; words: string }
  /** Another account is signed in now: nothing is said and nothing is put on screen. */
  | { kind: 'not_theirs' };

/** Whether the message after the move offers Undo: only when it moved something. */
export function offersUndo(moved: { moved: number; postIds: readonly string[] }): boolean {
  return moved.moved > 0 && moved.postIds.length > 0;
}

export async function undoTestPostsMove(deps: UndoMoveDeps, move: MovedPosts): Promise<UndoMoveResult> {
  if (!deps.stillTheirs()) return { kind: 'not_theirs' };
  let back: number;
  try {
    back = (await deps.undo(move.accountId, move.postIds)).moved;
  } catch (problem) {
    if (problem instanceof NotThisAccount || !deps.stillTheirs()) return { kind: 'not_theirs' };
    return { kind: 'failed', words: TEST_POSTS_UNDO_FAILED };
  }
  // Asked again: the answer took time, and it is the first account's.
  if (!deps.stillTheirs()) return { kind: 'not_theirs' };
  deps.putBack();
  return { kind: 'done', words: testPostsUndoneWords(back, move.postIds.length) };
}
