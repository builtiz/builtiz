'use client';

import { POST_NOW_SECONDS, UNDO_SECONDS, type Post, type PostSummary, type SocialAccount } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft } from './drafts-api';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelDraft, updateDraftPosts } from './posts-api';
import { changeWholeTime, keptWords, movedWholeWords, moveWholeToDrafts, undoWholeMove, undoWholeTime, updateWholePost, type WholeLeavingOffer, type WholePostDeps } from './post-rows';
import type { DraftSaver } from './draft-saver';
import { cancelPost, changePostSocialAccount, changePostTime, readPost, restorePost, schedulePost, sentenceOf, settlePost, updatePost } from './posts-api';
import { createMoveGuard, guardedMove, undoMove, type MoveScreen } from './calendar-moves';
import { offerUndo } from './undo-offers';
import { isNotFound } from './drafts-api';
import { focusPost } from './focus';
import { postChanged, postRemoved, rowOf } from './posts-store';
import { failureToast, say } from './toasts';
import { nextSettleCheck } from './post-watch';
import { loadSocialAccounts } from './social-accounts-store';
import { ALREADY_ON_EVERY_ACCOUNT, postingSoonAllWords, scheduledAllSentence, UNAPPLIED_ON_LEAVING, UNAPPLIED_TIME_ON_LEAVING, alreadyScheduledSentence, changeAccountOnScreen, heldInsteadOfPosting, movedSentence, moveToDrafts, NOT_POSTED_IN_DRAFTS, postingSoonWords, scheduledSentence, leavingSentence, updateAfterLeaving, type LeavingOffer, undoMoveToDrafts, type ActionApi, type ActionDeps, type ScheduleInput } from './schedule-actions';
import { theSession } from './session-store';
import { flushOpenDraft, openDraftPosts, removeOpenDraftPosts, setOpenDraftPost, setOpenDraftPosts } from './use-draft-saver';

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
    // The social accounts may have changed in another tab: read again behind what is shown, so the chip corrects itself.
    scheduleRefused: () => {
      if (stillTheirs(owner)) loadSocialAccounts(true);
    },
  };
}

/** The calls that act on a whole post (every account at once), bound to the account they are made for like `actionsFor`. */
export function wholePostActionsFor(owner: string | null): WholePostDeps {
  const deps = actionsFor(owner);
  const whole = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    cancelDraft: (draftId: string) => cancelDraft(draftId, owner),
    updateDraft: (draftId: string, revision: number) => updateDraftPosts(draftId, revision, owner),
  });
  return { ...deps, api: { ...whole, restore: deps.api.restore, changeTime: deps.api.changeTime } };
}

/** The draft is back in Drafts: its row is read once and put in its place. */
async function backInDrafts(draftId: string, owner: string | null, postIds: readonly string[]): Promise<void> {
  removeOpenDraftPosts(draftId, postIds);
  try {
    const draft = await ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) }).read(draftId);
    draftReturned(draft);
  } catch {
    loadDrafts(true);
  }
}

/** True while the account an action started for is still the one signed in here: only then is anything put on screen. */
const stillTheirs = (owner: string | null) => theSession().stillSignedInAs(owner);

/** A post is scheduled (again): it is in Scheduled, its draft leaves Drafts, and the open draft knows. */
function nowScheduled(post: Post, owner: string | null): void {
  if (!stillTheirs(owner)) return;
  postChanged(post, true, owner);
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
function nowPlaced(post: Post, owner: string | null, failedBefore?: string | null): void {
  if (!failedBefore) return nowScheduled(post, owner);
  if (!stillTheirs(owner)) return;
  postRemoved(failedBefore, owner);
  postChanged(post, true, owner);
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
    if (!stillTheirs(owner)) return;
    postRemoved(post.id, owner);
    void backInDrafts(result.value.draftId, owner, [post.id]);
    if (said) say(said);
  });
}

/** After Schedule: the fact and the time, Undo for 30 seconds, and "Write another". */
export function scheduled(post: Post, zone: string, owner: string | null, after: AfterSchedule = {}): void {
  nowPlaced(post, owner, after.failedBefore);
  // A post that went straight on hold changes what the banner and the Social accounts screen count.
  if (post.state === 'on_hold') loadSocialAccounts(true);
  say(scheduledSentence(post, zone, Date.now()), {
    id: scheduledToast(post.id),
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
  nowPlaced(post, owner, after.failedBefore);
  if (post.state === 'on_hold') {
    // Its social account needs reconnecting: nothing posts in 15 seconds, so nothing says it will.
    loadSocialAccounts(true);
    say(heldInsteadOfPosting(post), {
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS) },
    });
    return;
  }
  undoInMessage.add(post.id);
  window.setTimeout(() => undoInMessage.delete(post.id), POST_NOW_SECONDS * 1000);
  say(postingSoonWords(post), {
    id: postNowToast(post.id),
    // From the press, not from this browser's clock against the API's time.
    duration: POST_NOW_SECONDS * 1000,
    action: { label: 'Undo', onClick: () => undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS) },
    ...(after.writeAnother ? { cancel: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
  watchPost(post, owner);
}

/** Posts being read again right now, so the pane, a Post now and the clock never run two loops for one post. */
const watched = new Set<string>();

/**
 * Reads one post again, just after its time and then every few seconds, until it is posted, failed or on hold
 * (lib/post-watch.ts), and shows the outcome in the pane, the lists and the Calendar. Used after Post now, and by
 * a pane whose scheduled post's time has come while it was open: the lists read themselves slower, and the pane
 * must not keep saying "Posting in a few seconds" with a button that no longer does anything.
 */
export function watchPost(post: Post, owner: string | null): void {
  if (watched.has(post.id)) return;
  watched.add(post.id);
  const screen = screenFor(owner);
  let tries = 0;
  const check = (known: Pick<Post, 'state' | 'publishAt' | 'problem'> | null) => {
    const wait = nextSettleCheck(known, Date.now(), tries);
    if (wait === null) {
      watched.delete(post.id);
      return;
    }
    window.setTimeout(() => {
      tries += 1;
      void screen.reread(post.id).then((row) => {
        // Null: moved to drafts by Undo. Undefined: no answer this time; asked again.
        if (row === null || !stillTheirs(owner)) {
          watched.delete(post.id);
          return;
        }
        // Also while it is still scheduled, when its network asked Builtiz to wait: the pane says so at once.
        if (row && (row.state !== 'scheduled' || row.problem !== known?.problem || row.publishAt !== known?.publishAt)) {
          postChanged(row, false, owner);
          // The post is on its way or out: a message that still offers Undo would mislead.
          if (row.state !== 'scheduled') {
            toast.dismiss(scheduledToast(post.id));
            toast.dismiss(postNowToast(post.id));
          }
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
const scheduledToast = (postId: string) => `scheduled-${postId}`;

/** Posts whose Post now message still offers Undo. While it does, the post's own pane offers no second button. */
const undoInMessage = new Set<string>();
export const postNowMessageShown = (postId: string): boolean => undoInMessage.has(postId);

/** Undo from the pane of a post about to be posted: the same as Undo on its message, which then goes. */
export function undoAboutToPost(post: Post, owner: string | null): void {
  undoInMessage.delete(post.id);
  toast.dismiss(postNowToast(post.id));
  undoToDrafts(post, owner, NOT_POSTED_IN_DRAFTS);
}

/**
 * Schedule found the draft already had a post (another tab scheduled it first): the pane and the lists show that
 * post, and the toast says what was already true. No Undo: this press did nothing, and an Undo would cancel the
 * other tab's schedule.
 */
export function alreadyScheduled(post: Post, zone: string, owner: string | null): void {
  nowScheduled(post, owner);
  say(alreadyScheduledSentence(post, zone, Date.now()));
}

/**
 * After Change time or Update post: the row and the open draft show the post as the API answered it. `owner` is
 * the account the action started for: once another account is signed in here, nothing is shown.
 */
export function changed(post: Post, owner: string | null): void {
  if (!stillTheirs(owner)) return;
  // The post has the draft's words again: a message that offered to put them in has nothing left to offer.
  if (!post.changed) toast.dismiss(`unapplied-${post.id}`);
  postChanged(post, false, owner);
  setOpenDraftPost(post.draftId, post);
}

/** How a move shows in the lists and the Calendar, and how it reads a post again, bound to the account it is for. */
function screenFor(owner: string | null): MoveScreen {
  const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readPost(id, owner) });
  return {
    show: (row) => postChanged(row, false, owner),
    gone: (id) => postRemoved(id, owner),
    stillTheirs: () => stillTheirs(owner),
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
    changed(result.value, owner);
    // A new toast without Undo: the old one's Undo would put the post back again.
    toast.dismiss(id);
    say(words(result.value));
    focusPost(after.id);
  };
  const takeBack = offerUndo(after.id, () => void run());
  say(words(after), {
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
  changed(result.value, owner);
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
  changed(result.value, owner);
  offerMoveUndo(owner, post.publishAt, result.value, (moved) => movedSentence(moved, zone, Date.now()));
}

/**
 * A scheduled post is set to post on another social account. The pane, the lists and the Calendar show it at
 * once; if the API refuses, they show the post as it was, and the API's sentence is answered. Null when done.
 * The rule is plain code (lib/schedule-actions.ts `changeAccountOnScreen`): an answer that arrives after
 * another account signed in here touches no list.
 */
export function changeAccountShown(post: Post, account: Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>, owner: string | null): Promise<string | null> {
  return changeAccountOnScreen(actionsFor(owner), { show: (shown) => changed(shown, owner), stillTheirs: () => stillTheirs(owner) }, post, account);
}

/**
 * A social account was connected again: the open post, when it was on hold for that account, is read once more,
 * so its pane shows what is true now (scheduled again, or still on hold because its time passed) without leaving it.
 */
export async function rereadOpenPost(socialAccountId: string, owner: string | null): Promise<void> {
  // The open draft's post on that account, when it was on hold for it.
  const open = openDraftPosts().find((post) => post.state === 'on_hold' && post.socialAccount?.id === socialAccountId);
  if (!open) return;
  const api = ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { read: (id: string) => readPost(id, owner) });
  try {
    changed(await api.read(open.id), owner);
  } catch {
    // Not read: the lists read themselves again, and the pane shows the post the next time it is opened.
  }
}

/**
 * The person's answer when Builtiz could not tell whether a post reached its network (LinkedIn cannot be asked):
 * "It's on LinkedIn" marks it posted, "It's not there" marks it failed, so it can be scheduled again. The pane
 * and the lists show the answer at once. For the account the press was made for only.
 */
export async function settleShown(post: Post, posted: boolean, network: string, owner: string | null): Promise<void> {
  const api = ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { settle: (id: string, answer: boolean) => settlePost(id, answer, owner) });
  try {
    changed(await api.settle(post.id, posted), owner);
    say(posted ? `Marked as posted on ${network}.` : 'Marked as not posted. Nothing was posted.');
  } catch (problem) {
    failureToast(sentenceOf(problem, "Builtiz couldn't save your answer. Nothing was changed. Try again in 1 minute."));
  }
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
          if (post) changed(post, owner);
          if (problem) return failureToast(problem);
          if (post) say(`Post updated. ${scheduledSentence(post, zone, Date.now())}`);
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
  if (!stillTheirs(owner)) return false;
  postRemoved(postId, owner);
  void backInDrafts(result.value.draftId, owner, [postId]);
  say('Moved to drafts.', {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void undoMoveToDrafts(deps, postId).then((undone) => {
          if (!undone.ok) return failureToast(undone.message);
          nowScheduled(undone.value, owner);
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

// ---------------------------------------------------------------------------------------------------------
// One post on several accounts: the actions on the whole post, joined to the lists, the pane and the messages
// ---------------------------------------------------------------------------------------------------------

/** Every live post of the draft is on screen: the lists, the Calendar and the open pane. `made`: the press made them. */
function allPlaced(all: readonly Post[], made: readonly Post[], owner: string | null, replaced: readonly string[]): void {
  if (!stillTheirs(owner)) return;
  for (const id of replaced) postRemoved(id, owner);
  for (const post of all) postChanged(post, made.some((one) => one.id === post.id), owner);
  const first = all[0];
  if (first) {
    draftScheduled(first.draftId);
    setOpenDraftPosts(first.draftId, all);
  }
}

/** The posts a press made go back to drafts (Undo of Schedule or Post now). The draft returns to Drafts once nothing of it waits. */
function undoMade(made: readonly Post[], owner: string | null, said?: string): void {
  const fresh = made.filter((post) => !undoing.has(post.id));
  if (fresh.length === 0) return;
  for (const post of fresh) undoing.add(post.id);
  const deps = actionsFor(owner);
  void Promise.all(fresh.map((post) => moveToDrafts(deps, post.id))).then(async (results) => {
    for (const post of fresh) undoing.delete(post.id);
    const failed = results.find((result) => !result.ok);
    const moved = fresh.filter((_, index) => results[index]?.ok);
    if (!stillTheirs(owner)) return;
    for (const post of moved) postRemoved(post.id, owner);
    const draftId = fresh[0]!.draftId;
    removeOpenDraftPosts(draftId, moved.map((post) => post.id));
    try {
      const draft = await ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) }).read(draftId);
      setOpenDraftPosts(draftId, draft.posts);
      if (draft.posts.length === 0) draftReturned(draft);
    } catch {
      loadDrafts(true);
    }
    if (failed && !failed.ok) return failureToast(moved.length === 0 ? failed.message : "Builtiz couldn't undo this on every network. Open the post and schedule it again there.");
    if (said) say(said);
  });
}

/** After Schedule on several accounts: one message for the whole press, Undo for 30 seconds, and "Write another". */
export function scheduledAll(made: readonly Post[], all: readonly Post[], zone: string, owner: string | null, after: AfterSchedule & { replaced?: readonly string[] } = {}): void {
  allPlaced(all, made, owner, after.replaced ?? []);
  if (made.some((post) => post.state === 'on_hold')) loadSocialAccounts(true);
  say(scheduledAllSentence(made, zone, Date.now()), {
    id: `scheduled-${made.map((post) => post.id).join('-')}`,
    duration: UNDO_MS,
    action: { label: 'Undo', onClick: () => undoMade(made, owner) },
    ...(after.writeAnother ? { cancel: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
}

/** After Post now on several accounts: one message for exactly as long as Undo works, then each post is watched. */
export function postingSoonAll(made: readonly Post[], all: readonly Post[], owner: string | null, after: AfterSchedule & { replaced?: readonly string[] } = {}): void {
  allPlaced(all, made, owner, after.replaced ?? []);
  const going = made.filter((post) => post.state !== 'on_hold');
  if (going.length < made.length) loadSocialAccounts(true);
  const id = postNowToast(made.map((post) => post.id).join('-'));
  for (const post of going) {
    undoInMessage.add(post.id);
    window.setTimeout(() => undoInMessage.delete(post.id), POST_NOW_SECONDS * 1000);
    allNowToasts.set(post.id, id);
  }
  say(postingSoonAllWords(made), {
    id,
    duration: going.length > 0 ? POST_NOW_SECONDS * 1000 : UNDO_MS,
    action: { label: 'Undo', onClick: () => undoMade(made, owner, NOT_POSTED_IN_DRAFTS) },
    ...(after.writeAnother ? { cancel: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
  for (const post of going) watchPost(post, owner);
}

/** The Post now message each post's countdown is in, so the pane's own "Don't post" can close it. */
const allNowToasts = new Map<string, string>();

/** "Don't post" from the pane, for posts about to be posted: every one goes back to drafts, and their message goes. */
export function undoAllAboutToPost(posts: readonly Post[], owner: string | null): void {
  for (const post of posts) {
    undoInMessage.delete(post.id);
    toast.dismiss(allNowToasts.get(post.id) ?? postNowToast(post.id));
  }
  undoMade(posts, owner, NOT_POSTED_IN_DRAFTS);
}

/** Schedule found every chosen account already had a post (another tab was first): what is true, no Undo. */
export function alreadyScheduledAll(all: readonly Post[], owner: string | null): void {
  allPlaced(all, [], owner, []);
  say(ALREADY_ON_EVERY_ACCOUNT);
}

/** Move to drafts for the whole post: every account still waiting, at once, with Undo; any that started is named. */
export async function moveWholeToDraftsWithUndo(draftId: string, owner: string | null): Promise<boolean> {
  const deps = wholePostActionsFor(owner);
  await flushOpenDraft(draftId);
  const result = await moveWholeToDrafts(deps, draftId);
  if (!result.ok) {
    failureToast(result.message);
    return false;
  }
  if (!stillTheirs(owner)) return false;
  const { canceled, kept } = result.value;
  for (const id of canceled) postRemoved(id, owner);
  removeOpenDraftPosts(draftId, canceled);
  if (kept.length === 0) void backInDrafts(draftId, owner, canceled);
  say(movedWholeWords(result.value), {
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: () => {
        void undoWholeMove(deps, canceled).then(({ restored, problem }) => {
          if (!stillTheirs(owner)) return;
          for (const post of restored) nowScheduled(post, owner);
          if (problem) failureToast(problem);
          if (restored[0]) focusPost(restored[0].id);
        });
      },
    },
  });
  return true;
}

/** Update post for the whole post: every waiting post takes its network's newest words; any that started is named. */
export async function updateWholeShown(saver: Pick<DraftSaver, 'flush' | 'snapshot'>, draftId: string, zone: string, owner: string | null, say_ = true): Promise<string | null> {
  const result = await updateWholePost(wholePostActionsFor(owner), saver, draftId);
  if (!result.ok) return result.message;
  for (const post of result.value.updated) changed(post, owner);
  const first = result.value.updated[0];
  if (say_ && first) say([`Post updated. ${scheduledAllSentence(result.value.updated, zone, Date.now())}`, keptWords(result.value.kept, 'words')].filter(Boolean).join(' '));
  return null;
}

/**
 * Change time for the whole post (the pane, a list row, a Calendar block dragged): every account still waiting moves,
 * with one Undo for all; any that stayed is named. Answers a sentence when nothing moved.
 */
export async function changeWholeTimeWithUndo(posts: readonly (Post | PostSummary)[], at: number, zone: string, owner: string | null, words: 'scheduled' | 'moved' = 'scheduled'): Promise<string | null> {
  const deps = wholePostActionsFor(owner);
  const rows = posts.map((post) => rowOf(post));
  // Shown at their new time at once, as one post moves; put back below when the API refused.
  if (stillTheirs(owner)) for (const row of rows) if (row.state === 'scheduled') postChanged({ ...row, publishAt: new Date(at).toISOString() }, false, owner);
  const { moved, stayed, problem } = await changeWholeTime(deps, rows, at);
  if (!stillTheirs(owner)) return problem;
  for (const row of stayed) postChanged(row, false, owner);
  for (const { post } of moved) changed(post, owner);
  if (moved.length === 0) return problem ?? null;
  const sentence = (shown: readonly Post[]) =>
    [words === 'moved' && shown[0] ? movedSentence(shown[0], zone, Date.now()) : scheduledAllSentence(shown, zone, Date.now()), keptWords(stayed, 'time')].filter(Boolean).join(' ');
  const id = `move-${moved.map(({ post }) => post.id).join('-')}`;
  let busy = false;
  say(sentence(moved.map(({ post }) => post)), {
    id,
    duration: UNDO_MS,
    action: {
      label: 'Undo',
      onClick: (event) => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        void undoWholeTime(deps, moved).then(({ back, problem: undoProblem }) => {
          busy = false;
          toast.dismiss(id);
          if (!stillTheirs(owner)) return;
          for (const post of back) changed(post, owner);
          if (undoProblem) return failureToast(undoProblem);
          if (back[0]) {
            say(words === 'moved' ? movedSentence(back[0], zone, Date.now()) : scheduledAllSentence(back, zone, Date.now()));
            focusPost(back[0].id);
          }
        });
      },
    },
  });
  // Some moved: the message names any that stayed, so nothing is left to say under the fields.
  return null;
}

/**
 * After leaving a post whose waiting posts lack the newest words, or with a time chosen but not applied: a message
 * that stays, with "Update post", which sends exactly the saved revision and time the person left.
 */
export function offerWholeUpdateAfterLeaving(offer: WholeLeavingOffer, zone: string, owner: string | null): void {
  const id = unappliedId(offer.draftId);
  toast(offer.revision === null ? UNAPPLIED_TIME_ON_LEAVING : UNAPPLIED_ON_LEAVING, {
    id,
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    action: {
      label: 'Update post',
      onClick: (event) => {
        event.preventDefault();
        void (async () => {
          const deps = wholePostActionsFor(owner);
          let problem: string | null = null;
          let shown: Post[] = [];
          if (offer.revision !== null) {
            try {
              const answer = await deps.api.updateDraft(offer.draftId, offer.revision);
              shown = answer.updated;
            } catch (refusal) {
              problem = deps.sentenceOf(refusal, 'Builtiz did not answer. The post was not changed. Try again.');
            }
          }
          if (!problem && offer.time) {
            const answers = await Promise.allSettled(offer.time.posts.map((post) => deps.api.changeTime(post.id, new Date(offer.time!.at).toISOString(), post.from)));
            for (const answer of answers) if (answer.status === 'fulfilled') shown = [...shown.filter((post) => post.id !== answer.value.id), answer.value];
            const refused = answers.find((answer) => answer.status === 'rejected');
            if (refused && refused.status === 'rejected') problem = deps.sentenceOf(refused.reason, 'Builtiz did not answer. Nothing was changed. Try again.');
          }
          toast.dismiss(id);
          for (const post of shown) changed(post, owner);
          if (problem) return failureToast(problem);
          if (shown.length > 0) say(`Post updated. ${scheduledAllSentence(shown, zone, Date.now())}`);
        })();
      },
    },
  });
}

/** The post is open again: its pane says what is not in it yet, so the message about the whole post goes. */
export function dismissWholeUnapplied(draftId: string): void {
  toast.dismiss(unappliedId(draftId));
}
