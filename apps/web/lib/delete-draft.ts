'use client';

import { say } from './toasts';
import { deleteDraft, isNotFound, restoreDraft } from './drafts-api';
import { forgetKept } from './kept-text';
import { draftDeleted, loadDrafts } from './drafts-store';
import { deleteOpenDraft } from './use-draft-saver';
import { currentAccount } from './current-account';
import { dropDraft, putBack } from './last-place';
import { tabStorage } from './use-last-place';
import { forgetKeptUploads, keptUploadsFor } from './kept-uploads';
import { backWithoutFiles } from './upload-keeper';

/**
 * After a delete: one sentence and Undo, for 10 seconds (docs/ui-copy.md, "Toast with Undo"). `lost`: files that were
 * still uploading to the draft, which the delete ended: Undo brings the draft back without them, and says so.
 */
export function offerUndo(id: string, onBack?: () => void, lost = 0): void {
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
          onBack?.();
          const missing = backWithoutFiles(lost);
          if (missing) say(missing, { tone: 'news' });
        },
        () => say("Builtiz couldn't bring this draft back. Nothing was changed.", { tone: 'failed' }),
      );
    },
  });
}

/**
 * Deletes a draft from a list at once, with Undo. A delete can be undone, so it asks no question first.
 * `onBack` is called once the Undo brought the draft back, for a screen that keeps its own list.
 */
export async function deleteWithUndo(id: string, onBack?: () => void): Promise<boolean> {
  // The open draft is deleted through its composer, which saves what was typed first and
  // decides what kept text may be forgotten.
  // Through the composer, the files still uploading end when its screen closes after the delete: counted first.
  const lost = keptUploadsFor(id);
  const throughComposer = deleteOpenDraft(id);
  if (throughComposer) {
    if (!(await throughComposer)) {
      say("Builtiz couldn't delete this draft. Nothing was deleted.", { tone: 'failed' });
      return false;
    }
    draftDeleted(id);
    offerUndo(id, onBack, lost);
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
  // No screen shows this draft, so nothing else ends its uploads: they could never join it. Counted now, after the
  // delete, so a file that joined the draft while it was being deleted is not said to be lost.
  const ended = forgetKeptUploads(id);
  draftDeleted(id);
  offerUndo(id, onBack, ended);
  return true;
}
