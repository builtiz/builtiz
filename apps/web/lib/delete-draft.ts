'use client';

import { toast } from 'sonner';
import { deleteDraft, isNotFound, restoreDraft } from './drafts-api';
import { forgetKept } from './kept-text';
import { draftDeleted, loadDrafts } from './drafts-store';
import { deleteOpenDraft } from './use-draft-saver';

/** After a delete: one sentence and Undo, for 10 seconds (docs/ui-copy.md, "Toast with Undo"). */
export function offerUndo(id: string): void {
  toast('Draft deleted.', {
    action: {
      label: 'Undo',
      onClick: () => {
        restoreDraft(id).then(
          () => loadDrafts(true),
          () => toast("Builtiz couldn't bring this draft back. Nothing was changed."),
        );
      },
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
      toast("Builtiz couldn't delete this draft. Nothing was deleted.");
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
        toast("Builtiz couldn't delete this draft. Nothing was deleted.");
        return false;
      }
    }
  }
  forgetKept(id);
  draftDeleted(id);
  offerUndo(id);
  return true;
}
