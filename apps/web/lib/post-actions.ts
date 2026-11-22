'use client';

import { UNDO_SECONDS, type Post, type PostSummary } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft } from './drafts-api';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelPost, changePostTime, readPost, restorePost, schedulePost, sentenceOf, updatePost } from './posts-api';
import { createMoveGuard, movePost, undoStillFits, type MoveScreen } from './calendar-moves';
import { isNotFound } from './drafts-api';
import { focusPost } from './focus';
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

/** How a move shows in the lists and the Calendar, and how it reads a post again, bound to the account it is for. */
function screenFor(owner: string | null): MoveScreen {
  const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readPost(id, owner) });
  return {
    show: (row) => postChanged(row),
    gone: (id) => postRemoved(id),
    reread: async (id) => {
      try {
        return rowOf(await api.read(id));
      } catch (problem) {
        return isNotFound(problem) ? null : undefined;
      }
    },
  };
}

/** One move per post at a time (drag, Change time, their Undo). */
const moves = createMoveGuard();
const CHANGED_SINCE = 'This post changed since. Nothing was changed.';

/**
 * Undo of a move: the post goes back to `back` only while it is still where the move put it (`movedTo`). After a
 * newer change it changes nothing and says so. The keyboard lands on the post again.
 */
async function undoMove(owner: string | null, zone: string, id: string, movedTo: string, back: string, words: (post: Post) => string): Promise<void> {
  if (!moves.begin(id)) return;
  try {
    const screen = screenFor(owner);
    const now = await screen.reread(id);
    if (!undoStillFits(now, movedTo)) {
      toast.dismiss(`move-${id}`);
      if (now === null) screen.gone(id);
      else if (now) screen.show(now);
      return void toast(CHANGED_SINCE);
    }
    const undone = await movePost(actionsFor(owner), screen, now!, Date.parse(back));
    if (!undone.ok) return failureToast(undone.message);
    changed(undone.value);
    // A new toast without Undo: the old one's Undo would put the post back again.
    toast.dismiss(`move-${id}`);
    toast(words(undone.value));
    focusPost(id);
  } finally {
    moves.end(id);
  }
}

/** The toast of a move, with Undo for 30 seconds. One per post: a newer move of the same post replaces it. */
function offerMoveUndo(owner: string | null, zone: string, before: string, after: Post, words: (post: Post) => string): void {
  toast(words(after), {
    id: `move-${after.id}`,
    duration: UNDO_MS,
    action: { label: 'Undo', onClick: () => void undoMove(owner, zone, after.id, after.publishAt, before, words) },
  });
}

/** After Change time: the new time, and Undo for 30 seconds, which puts the post back at its old time. */
export function timeChanged(before: Pick<Post, 'publishAt'>, after: Post, zone: string, owner: string | null): void {
  changed(after);
  offerMoveUndo(owner, zone, before.publishAt, after, (post) => scheduledSentence(post, zone, Date.now()));
}

/**
 * A post dragged on the Calendar: it shows at its new time at once. If the API refuses, it shows as it is now,
 * with the API's sentence. One move per post at a time; Undo for 30 seconds moves it back.
 */
export async function moveOnCalendar(post: PostSummary, at: number, zone: string, owner: string | null): Promise<void> {
  if (!moves.begin(post.id)) return;
  try {
    const result = await movePost(actionsFor(owner), screenFor(owner), post, at);
    if (!result.ok) return failureToast(result.message);
    changed(result.value);
    offerMoveUndo(owner, zone, post.publishAt, result.value, (moved) => movedSentence(moved, zone, Date.now()));
  } finally {
    moves.end(post.id);
  }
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
          focusPost(postId);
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
