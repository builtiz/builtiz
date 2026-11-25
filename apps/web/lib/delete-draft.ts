'use client';

import { say } from './toasts';
import { deleteDraft, isNotFound, restoreDraft } from './drafts-api';
import { forgetKept } from './kept-text';
import { draftDeleted, loadDrafts } from './drafts-store';
import { deleteOpenDraft } from './use-draft-saver';
import { currentAccount } from './current-account';
import { dropDraft, putBack } from './last-place';
import { tabStorage } from './use-last-place';

/** After a delete: one sentence and Undo, for 10 seconds (docs/ui-copy.md, "Toast with Undo"). */
export function offerUndo(id: string): void {
  // The menu never leads to a deleted draft: what it remembered of this one is dropped, and put back by Undo.
  const account = currentAccount();
  const remembered = dropDraft(tabStorage(), account, id);
  say('Draft deleted.', {
    tone: 'done',
    undo: () => {
      restoreDraft(id).then(
        () => {
          putBack(tabStorage(), account, remembered);
          loadDrafts(true);
        },
        () => say("Builtiz couldn't bring this draft back. Nothing was changed.", { tone: 'failed' }),
      );
    },
  });
}

/** Deletes a draft from a list at once, with Undo. A delete can be undone, so it asks no question first. */
export async function deleteWithUndo(id: string): Promise<boolean> {
  // The open draft is deleted through its composer, which saves what was typed first and
  // decides what kept text may be forgotten.
  const throughComposer = deleteOpenDraft(id);
  if (throughComposer) {
    if (!(await throughComposer)) {
      say("Builtiz couldn't delete this draft. Nothing was deleted.", { tone: 'failed' });
      return false;
    }
    draftDeleted(id);
    offerUndo(id);
    return true;
  } else {
    try {
      await deleteDraft(id);
    } catch (problem) {
      if (!isNotFound(problem)) {
        say("Builtiz couldn't delete this draft. Nothing was deleted.", { tone: 'failed' });
        return false;
      }
    }
  }
  forgetKept(id);
  draftDeleted(id);
  offerUndo(id);
  return true;
}
