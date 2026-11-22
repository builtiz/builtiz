'use client';

import { UNDO_SECONDS, type Post, type PostSummary } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft } from './drafts-api';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelPost, changePostTime, restorePost, schedulePost, sentenceOf, updatePost } from './posts-api';
import { movePost } from './calendar-moves';
import { postChanged, postRemoved, rowOf } from './posts-store';
import { failureToast } from './toasts';
import { alreadyScheduledSentence, movedSentence, moveToDrafts, moveToTime, scheduledSentence, undoMoveToDrafts, type ActionApi, type ActionDeps } from './schedule-actions';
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

/**
 * After Schedule: the fact and the time, and Undo for 30 seconds. `show` adds "Show in Calendar", which opens the
 * Calendar on the post's day.
 */
export function scheduled(post: Post, zone: string, owner: string | null, show?: () => void): void {
  nowScheduled(post);
  const deps = actionsFor(owner);
  toast(scheduledSentence(post, zone, Date.now()), {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void moveToDrafts(deps, post.id).then((result) => {
          if (!result.ok) return failureToast(result.message);
          postRemoved(post.id);
          void backInDrafts(result.value.draftId, owner);
        });
      },
    },
    ...(show ? { cancel: { label: 'Show in Calendar', onClick: show } } : {}),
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

/** After Change time: the new time, and Undo for 30 seconds, which puts the post back at its old time. */
export function timeChanged(before: Pick<Post, 'publishAt'>, after: Post, zone: string, owner: string | null): void {
  changed(after);
  const deps = actionsFor(owner);
  toast(scheduledSentence(after, zone, Date.now()), {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void moveToTime(deps, after.id, Date.parse(before.publishAt)).then((result) => {
          if (!result.ok) return failureToast(result.message);
          changed(result.value);
          toast(scheduledSentence(result.value, zone, Date.now()));
        });
      },
    },
  });
}

/**
 * A post dragged on the Calendar: it shows at its new time at once, and goes back if the API refuses, with the
 * API's sentence. Undo for 30 seconds moves it back the same way.
 */
export async function moveOnCalendar(post: PostSummary, at: number, zone: string, owner: string | null): Promise<void> {
  const deps = actionsFor(owner);
  const show = (row: PostSummary) => postChanged(row);
  const result = await movePost(deps, show, post, at);
  if (!result.ok) return failureToast(result.message);
  changed(result.value);
  toast(movedSentence(result.value, zone, Date.now()), {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void movePost(deps, show, rowOf(result.value), Date.parse(post.publishAt)).then((undone) => {
          if (!undone.ok) return failureToast(undone.message);
          changed(undone.value);
          toast(movedSentence(undone.value, zone, Date.now()));
        });
      },
    },
  });
}

/** Move to drafts at once, with Undo. Answers false when the API refused, after saying why. */
export async function moveToDraftsWithUndo(postId: string, owner: string | null): Promise<boolean> {
  const deps = actionsFor(owner);
  const result = await moveToDrafts(deps, postId);
  if (!result.ok) {
    failureToast(result.message);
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
          if (!undone.ok) return failureToast(undone.message);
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
