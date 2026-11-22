'use client';

import { UNDO_SECONDS, type Post } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft } from './drafts-api';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelPost, changePostTime, restorePost, schedulePost, sentenceOf, updatePost } from './posts-api';
import { postChanged, postRemoved } from './posts-store';
import { alreadyScheduledSentence, moveToDrafts, scheduledSentence, undoMoveToDrafts, type ActionApi, type ActionDeps } from './schedule-actions';
import { theSession } from './session-store';
import { setOpenDraftPost } from './use-draft-saver';

const UNDO_MS = UNDO_SECONDS * 1000;
const NOT_YOURS = 'You are signed in to another account now. Nothing was changed.';

/**
 * The schedule actions (lib/schedule-actions.ts) joined to the API, the lists on screen and the toasts. Every
 * call is bound to the account it was made for (lib/owned-work.ts): an Undo pressed after another person signed
 * in on this browser sends nothing.
 */
export function actionsFor(owner: string | null): ActionDeps {
  const api: ActionApi = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    schedule: (draftId: string, input: { revision: number; publishAt: string }) => schedulePost(draftId, input, owner),
    update: (postId: string, revision: number) => updatePost(postId, revision, owner),
    changeTime: (postId: string, publishAt: string) => changePostTime(postId, publishAt, owner),
    cancel: (postId: string) => cancelPost(postId, owner),
    restore: (postId: string) => restorePost(postId, owner),
  });
  return {
    api,
    now: Date.now,
    sentenceOf: (problem, otherwise) => (problem instanceof NotThisAccount ? NOT_YOURS : sentenceOf(problem, otherwise)),
  };
}

/** The draft is back in Drafts: its row is read once and put in its place. */
async function backInDrafts(draftId: string, owner: string | null): Promise<void> {
  setOpenDraftPost(draftId, null);
  try {
    const draft = await ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) }).read(draftId);
    draftReturned(draft);
  } catch {
    loadDrafts(true);
  }
}

/** A post is scheduled (again): it is in Scheduled, its draft leaves Drafts, and the open draft knows. */
function nowScheduled(post: Post): void {
  postChanged(post, true);
  draftScheduled(post.draftId);
  setOpenDraftPost(post.draftId, post);
}

/** After Schedule: the fact and the time, and Undo for 30 seconds. */
export function scheduled(post: Post, zone: string, owner: string | null): void {
  nowScheduled(post);
  const deps = actionsFor(owner);
  toast(scheduledSentence(post, zone, Date.now()), {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void moveToDrafts(deps, post.id).then((result) => {
          if (!result.ok) return void toast(result.message);
          postRemoved(post.id);
          void backInDrafts(result.value.draftId, owner);
        });
      },
    },
  });
}

/**
 * Schedule found the draft already had a post (another tab scheduled it first): the pane and the lists show that
 * post, and the toast says what was already true. No Undo: this press did nothing, and an Undo would cancel the
 * other tab's schedule.
 */
export function alreadyScheduled(post: Post, zone: string): void {
  nowScheduled(post);
  toast(alreadyScheduledSentence(post, zone, Date.now()));
}

/** After Change time or Update post: the row and the open draft show the post as the API answered it. */
export function changed(post: Post): void {
  postChanged(post);
  setOpenDraftPost(post.draftId, post);
}

/** Move to drafts at once, with Undo. Answers false when the API refused, after saying why. */
export async function moveToDraftsWithUndo(postId: string, owner: string | null): Promise<boolean> {
  const deps = actionsFor(owner);
  const result = await moveToDrafts(deps, postId);
  if (!result.ok) {
    toast(result.message);
    return false;
  }
  postRemoved(postId);
  void backInDrafts(result.value.draftId, owner);
  toast('Moved to drafts.', {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void undoMoveToDrafts(deps, postId).then((undone) => {
          if (!undone.ok) return void toast(undone.message);
          nowScheduled(undone.value);
        });
      },
    },
  });
  return true;
}

/**
 * Copy to a new draft: words the post did not take become a draft of their own, so they can still be posted.
 * Bound to the account the open draft belongs to. Answers the new draft's id, or null when it was not made.
 */
export async function copyToNewDraft(words: { title: string; text: string }, owner: string | null): Promise<string | null> {
  const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    create: (draft: { id: string; title: string; text: string }) => createDraft(draft, owner),
  });
  try {
    const { draft, existed } = await api.create({ id: newId(), title: words.title, text: words.text });
    if (existed) loadDrafts(true);
    else draftCreated();
    return draft.id;
  } catch {
    return null;
  }
}
