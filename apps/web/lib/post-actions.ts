'use client';

import { POST_NOW_SECONDS, UNDO_SECONDS, type Post, type PostSummary, type SocialAccount } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft } from './drafts-api';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelPost, changePostSocialAccount, changePostTime, readPost, restorePost, schedulePost, sentenceOf, updatePost } from './posts-api';
import { createMoveGuard, guardedMove, undoMove, type MoveScreen } from './calendar-moves';
import { offerUndo } from './undo-offers';
import { isNotFound } from './drafts-api';
import { focusPost } from './focus';
import { postChanged, postRemoved, rowOf } from './posts-store';
import { failureToast } from './toasts';
import { nextSettleCheck } from './post-watch';
import { loadSocialAccounts } from './social-accounts-store';
import { alreadyScheduledSentence, changeAccount, heldInsteadOfPosting, movedSentence, moveToDrafts, NOT_POSTED_IN_DRAFTS, POSTING_SOON, scheduledSentence, leavingSentence, updateAfterLeaving, type LeavingOffer, undoMoveToDrafts, type ActionApi, type ActionDeps, type ScheduleInput } from './schedule-actions';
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
    schedule: (draftId: string, input: ScheduleInput) => schedulePost(draftId, input, owner),
    update: (postId: string, revision: number) => updatePost(postId, revision, owner),
    changeTime: (postId: string, publishAt: string, ifPublishAt?: string) => changePostTime(postId, publishAt, owner, ifPublishAt),
    cancel: (postId: string) => cancelPost(postId, owner),
    restore: (postId: string) => restorePost(postId, owner),
    changeSocialAccount: (postId: string, socialAccountId: string) => changePostSocialAccount(postId, socialAccountId, owner),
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

/** What the message after Schedule or Post now can also offer, and what it must know. */
export interface AfterSchedule {
  /** "Write another": opens a new post, in Write or in the Calendar's panel. */
  writeAnother?: () => void;
  /**
   * The draft's earlier post, which failed and is now set aside: it leaves the Failed list and the Calendar, and
   * the draft was not in Drafts, so Drafts counts no fewer.
   */
  failedBefore?: string | null;
}

/** The new post is in the lists, the Calendar and the open pane. */
function nowPlaced(post: Post, failedBefore?: string | null): void {
  if (!failedBefore) return nowScheduled(post);
  postRemoved(failedBefore);
  postChanged(post, true);
  setOpenDraftPost(post.draftId, post);
}

/** Undo of Schedule and of Post now: Move to drafts. When it comes too late, the API's sentence is shown. */
const undoing = new Set<string>();

function undoToDrafts(post: Post, owner: string | null, said?: string): void {
  // One Undo per post at a time: a second press (or the message's Undo after the pane's) does nothing.
  if (undoing.has(post.id)) return;
  undoing.add(post.id);
  void moveToDrafts(actionsFor(owner), post.id).then((result) => {
    undoing.delete(post.id);
    if (!result.ok) return failureToast(result.message);
    postRemoved(post.id);
    void backInDrafts(result.value.draftId, owner);
    if (said) toast(said);
  });
}

/** After Schedule: the fact and the time, Undo for 30 seconds, and "Write another". */
export function scheduled(post: Post, zone: string, owner: string | null, after: AfterSchedule = {}): void {
  nowPlaced(post, after.failedBefore);
  // A post that went straight on hold changes what the banner and the Social accounts screen count.
  if (post.state === 'on_hold') loadSocialAccounts(true);
  toast(scheduledSentence(post, zone, Date.now()), {
    duration: UNDO_MS,
    action: { label: 'Undo', onClick: () => undoToDrafts(post, owner) },
    ...(after.writeAnother ? { cancel: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
}

/**
 * After Post now: "Posting in 15 seconds." for exactly as long as Undo works, with "Write another". Then the one
 * post is read until it is posted or failed (lib/post-watch.ts), so the pane, the lists and the Calendar show
 * Posting now and the outcome without waiting for their own slower reading.
 */
export function postingSoon(post: Post, owner: string | null, after: AfterSchedule = {}): void {
  nowPlaced(post, after.failedBefore);
  if (post.state === 'on_hold') {
    // Its social account needs reconnecting: nothing posts in 15 seconds, so nothing says it will.
    loadSocialAccounts(true);
    toast(heldInsteadOfPosting(post), {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS) },
    });
    return;
  }
  toast(POSTING_SOON, {
    id: postNowToast(post.id),
    // From the press, not from this browser's clock against the API's time.
    duration: POST_NOW_SECONDS * 1000,
    action: { label: 'Undo', onClick: () => undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS) },
    ...(after.writeAnother ? { cancel: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
  const screen = screenFor(owner);
  let tries = 0;
  const check = (known: Pick<Post, 'state' | 'publishAt'> | null) => {
    const wait = nextSettleCheck(known, Date.now(), tries);
    if (wait === null) return;
    window.setTimeout(() => {
      tries += 1;
      void screen.reread(post.id).then((row) => {
        // Null: moved to drafts by Undo. Undefined: no answer this time; asked again.
        if (row === null) return;
        if (row && row.state !== 'scheduled') {
          postChanged(row);
          // Everything the outcome brings: the post's address once it is posted, or why it failed or waits.
          setOpenDraftPost(post.draftId, { ...post, state: row.state, publishAt: row.publishAt, postedAt: row.postedAt, network: row.network, socialAccount: row.socialAccount, url: row.url, problem: row.problem });
        }
        check(row ?? known);
      });
    }, wait);
  };
  check(post);
}

const postNowToast = (postId: string) => `post-now-${postId}`;

/** Undo from the pane of a post about to be posted: the same as Undo on its message, which then goes. */
export function undoAboutToPost(post: Post, owner: string | null): void {
  toast.dismiss(postNowToast(post.id));
  undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS);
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
  // The post has the draft's words again: a message that offered to put them in has nothing left to offer.
  if (!post.changed) toast.dismiss(`unapplied-${post.id}`);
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

/**
 * The toast of a move, with Undo for 30 seconds. One per post: a newer move of the same post replaces it. The same
 * Undo is offered in the post's "…" menu while the toast is up, so it is reached without a shortcut. Undo puts
 * the post back only while it is still where this move put it (the API checks); when nothing answered, the Undo
 * stays to try again.
 */
function offerMoveUndo(owner: string | null, before: string, after: Post, words: (post: Post) => string): void {
  const id = `move-${after.id}`;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    const result = await undoMove(actionsFor(owner), moves, screenFor(owner), rowOf(after), before);
    busy = false;
    if (!result.ok) {
      if (result.keepUndo) return failureToast(result.message);
      takeBack();
      toast.dismiss(id);
      return failureToast(result.message);
    }
    takeBack();
    changed(result.value);
    // A new toast without Undo: the old one's Undo would put the post back again.
    toast.dismiss(id);
    toast(words(result.value));
    focusPost(after.id);
  };
  const takeBack = offerUndo(after.id, () => void run());
  toast(words(after), {
    id,
    duration: UNDO_MS,
    onDismiss: () => takeBack(),
    onAutoClose: () => takeBack(),
    action: {
      label: 'Undo',
      onClick: (event) => {
        // The toast stays until the Undo is settled, so a try that got no answer can be tried again.
        event.preventDefault();
        void run();
      },
    },
  });
}

/**
 * Change time from a sheet: one move per post at a time, from the time the person saw. Answers a sentence for the
 * sheet when nothing was changed, or null when done, with Undo for 30 seconds.
 */
export async function changeTimeWithUndo(post: Post | PostSummary, at: number, zone: string, owner: string | null): Promise<string | null> {
  const result = await guardedMove(actionsFor(owner), moves, screenFor(owner), rowOf(post), at);
  if (!result.ok) return result.message;
  changed(result.value);
  offerMoveUndo(owner, post.publishAt, result.value, (moved) => scheduledSentence(moved, zone, Date.now()));
  return null;
}

/**
 * A post dragged on the Calendar: it shows at its new time at once. If the API refuses, it shows as it is now,
 * with the API's sentence. One move per post at a time; Undo for 30 seconds moves it back.
 */
export async function moveOnCalendar(post: PostSummary, at: number, zone: string, owner: string | null): Promise<void> {
  const result = await guardedMove(actionsFor(owner), moves, screenFor(owner), post, at);
  if (!result.ok) return failureToast(result.message);
  changed(result.value);
  offerMoveUndo(owner, post.publishAt, result.value, (moved) => movedSentence(moved, zone, Date.now()));
}

/**
 * A scheduled post is set to post on another social account. The pane, the lists and the Calendar show it at
 * once; if the API refuses, they show the post as it was, and the API's sentence is answered. Null when done.
 */
export async function changeAccountShown(post: Post, account: Pick<SocialAccount, 'id' | 'network' | 'handle' | 'state'>, owner: string | null): Promise<string | null> {
  changed({ ...post, network: account.network, socialAccount: { id: account.id, network: account.network, handle: account.handle, state: account.state } });
  const result = await changeAccount(actionsFor(owner), post.id, account.id);
  if (!result.ok) {
    changed(post);
    return result.message;
  }
  changed(result.value);
  return null;
}

const unappliedId = (postId: string) => `unapplied-${postId}`;

/**
 * After leaving a scheduled post whose draft holds words the post does not have, or with a time chosen but not
 * applied: a message that stays, with
 * "Update post". The press sends the revision that was saved when the person left, for the account they left as,
 * so it applies only the words they saw; if the draft changed since, the API says so and nothing changes.
 */
export function offerUpdateAfterLeaving(offer: LeavingOffer, zone: string, owner: string | null): void {
  const id = unappliedId(offer.postId);
  toast(leavingSentence(offer), {
    id,
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    action: {
      label: 'Update post',
      onClick: (event) => {
        event.preventDefault();
        void updateAfterLeaving(actionsFor(owner), offer).then(({ post, problem }) => {
          toast.dismiss(id);
          if (post) changed(post);
          if (problem) return failureToast(problem);
          if (post) toast(`Post updated. ${scheduledSentence(post, zone, Date.now())}`);
        });
      },
    },
  });
}

/** The post is open again: its own pane says what is not in it yet, so the message goes. */
export function dismissUnapplied(postId: string): void {
  toast.dismiss(unappliedId(postId));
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
