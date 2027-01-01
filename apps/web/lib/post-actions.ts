'use client';

import { withoutTikTok } from './tiktok-tab';
import { RULES } from '@builtiz/connectors/rules';
import { POST_NOW_SECONDS, UNDO_SECONDS, type AttachedMedia, type DraftVersions, type MediaChoices, type NetworkDetails, type Post, type PostSummary, type ReviewedDestination, type SocialNetwork, type UpdatedPosts } from '@builtiz/contracts';
import { toast } from 'sonner';
import { createDraft, newId, readDraft, saveDraft } from './drafts-api';
import { invalidateCalendar } from './calendar-store';
import { draftCreated, draftReturned, draftScheduled, loadDrafts } from './drafts-store';
import { NotThisAccount, ownedBy } from './owned-work';
import { cancelDraft, onAlsoChanged, updateAndMoveDraftPosts, updateDraftPosts } from './posts-api';
import { changeWholeTime, keptWords, movedWholeWords, unscheduledWholeWords, moveWholeToDrafts, refusedWords, UNCONFIRMED_UPDATE, UNDO_NOT_EVERY_ACCOUNT, undoWholeMove, undoWholeTime, updateAndMoveReviewed, updateWholePost, type MovedPost, type ReviewedScheduledTime, type ScheduledReview, type WholeLeavingOffer, type WholePostDeps } from './post-rows';
import { sameMedia, type DraftSaver, type MediaSave } from './draft-saver';
import { ApiRefusal, cancelPost, changePostTime, postAsPlanned, readPost, restorePost, schedulePost, sentenceOf, settlePost } from './posts-api';
import { createMoveGuard, guardedMove, NO_ANSWER, STILL_MOVING, undoMove, type MoveScreen } from './calendar-moves';
import { goTo } from './go-to';
import { offerUndo } from './undo-offers';
import { createAlsoHeld } from './also-held';
import { whenPostGone, whenPostsSeen } from './posts-seen';
import { isNotFound } from './drafts-api';
import { focusPost } from './focus';
import { takenOffWords } from './post-targets';
import { invalidatePostLists, postChanged, postRemoved, refreshPostLists, rowOf } from './posts-store';
import { expireMessageUndo, failureToast, say } from './toasts';
import { nextSettleCheck, POLL_MS, visibleWatchDelay } from './post-watch';
import { loadSocialAccounts } from './social-accounts-store';
import { planHoldWhy, ALREADY_ON_EVERY_ACCOUNT, alsoHeldSentence, postingSoonAllWords, scheduledAllSentence, nextTimerWait, UNAPPLIED_ON_LEAVING, UNAPPLIED_TIME_ON_LEAVING, movedSentence, moveToDrafts, noneCanMoveWords, NOT_POSTED_IN_DRAFTS, planHoldSentence, scheduledSentence, undoMoveToDrafts, type ActionApi, type ActionDeps, type MutationFailure, type ScheduleInput, type TimeReview } from './schedule-actions';
import { browserZone, canChangeTime, refuseTime } from './schedule-times';
import { accountZone } from './time-zone';
import { theSession } from './session-store';
import { flushOpenDraft, openDraftId, openDraftPosts, removeOpenDraftPosts, setOpenDraftPost, setOpenDraftPosts } from './use-draft-saver';

const UNDO_MS = UNDO_SECONDS * 1000;
const ALSO_HELD = 'also-held';
const NOT_YOURS = 'You are signed in to another account now. Switch back to check the post.';

/**
 * A press the API refused may still have changed the post it was pressed on: a Mastodon post that failed as not found
 * is handed to the person when Mastodon cannot be read (it leaves Failed and asks under Scheduled). So after a
 * refusal the lists on screen and the open draft's posts are read again, behind what is shown; the refusal is
 * passed on as it was.
 */
function rereadWhenRefused<T>(call: Promise<T>, owner: string | null, move = false): Promise<T> {
  return call.catch((problem: unknown) => {
    if (problem instanceof ApiRefusal && (!move || problem.sentence) && stillTheirs(owner)) {
      refreshPostLists();
      const open = openDraftId();
      if (open) void readDraft(open, owner).then((draft) => stillTheirs(owner) && setOpenDraftPosts(open, draft.posts)).catch(() => undefined);
    }
    throw problem;
  });
}

/**
 * The schedule actions (lib/schedule-actions.ts) joined to the API, the lists on screen and the toasts. Every
 * call is bound to the account it was made for (lib/owned-work.ts): an Undo pressed after another person signed
 * in on this browser sends nothing.
 */
export function actionsFor(owner: string | null): ActionDeps {
  const api: ActionApi = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    schedule: (draftId: string, input: ScheduleInput) => rereadWhenRefused(schedulePost(draftId, input, owner), owner),
    changeTime: (postId: string, publishAt: string, review: TimeReview) => changePostTime(postId, publishAt, review, owner),
    cancel: (postId: string) => rereadWhenRefused(cancelPost(postId, owner), owner, true),
    restore: (postId: string) => restorePost(postId, owner),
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
    cancelDraft: (draftId: string) => rereadWhenRefused(cancelDraft(draftId, owner), owner, true),
    // Keep the original review and the user's chosen time visible on a conflict. Refreshing the draft here
    // would remount the time fields, erase the warning and turn the next press into a content-only update.
    updateAndMoveDraft: (draftId: string, revision: number, publishAt: string, reviewed: readonly ReviewedScheduledTime[]) =>
      updateAndMoveDraftPosts(draftId, revision, publishAt, reviewed, owner),
    updateDraft: (draftId: string, revision: number, reviewed: readonly ReviewedDestination[]) => updateDraftPosts(draftId, revision, reviewed, owner),
  });
  return { ...deps, api: { ...whole, restore: deps.api.restore, changeTime: deps.api.changeTime } };
}

/** A missing reply may hide a committed move. Refresh the lists and the affected pane once, after all writes. */
async function recheckMove(draftId: string, owner: string | null): Promise<void> {
  if (!stillTheirs(owner)) return;
  refreshPostLists();
  loadDrafts(true);
  if (openDraftId() !== draftId) return;
  const before = openDraftPosts();
  try {
    const draft = await readDraft(draftId, owner);
    if (stillTheirs(owner) && draft.id === draftId && openDraftId() === draftId && openDraftPosts() === before) {
      setOpenDraftPosts(draftId, draft.posts);
    }
  } catch {
    // Retain the last known state. The message directs the person to check the post.
  }
}

async function moveProblem(result: MutationFailure, draftId: string, owner: string | null): Promise<false> {
  if (result.uncertain) await recheckMove(draftId, owner);
  failureToast(stillTheirs(owner) ? result.message : NOT_YOURS);
  return false;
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

// The account's other posts a change put on hold for the plan, or took off that hold: their rows change in every list,
// the Calendar and the open draft, and a post newly on hold is said, since nothing else on screen would.
onAlsoChanged((posts, owner) => {
  if (!stillTheirs(owner)) return;
  for (const post of posts) {
    postChanged(post, false, owner);
    setOpenDraftPost(post.draftId, post);
  }
  // A social account's count of posts on hold changed with them.
  loadSocialAccounts(true);
  // Another account than the last message's: that one's posts are forgotten, and its message closed.
  if (owner !== alsoHeldFor) alsoHeld.reset();
  alsoHeldFor = owner;
  alsoHeld.named(posts);
});

// One message, whichever of a whole post's requests answers: the next takes its place. It stays until it is closed,
// so the action's own message ("Moved to …", with its Undo), which comes after this one, shows over it and never
// erases it (lib/toast-time.ts `replacedIds`). It names only posts it is still true of (lib/also-held.ts): one the
// person then moves, or a later change sends back to waiting, leaves it, and it closes with the last.
let alsoHeldFor: string | null = null;
const alsoHeld = createAlsoHeld({
  show: (posts) => {
    const zone = accountZone(alsoHeldFor, theSession().state().me?.timeZone ?? null) ?? browserZone();
    const words = alsoHeldSentence(posts, zone, Date.now());
    if (!words) return;
    // One button to where the steps are: the post when one is named, the Scheduled list when several are counted.
    const held = posts.filter((post) => post.state === 'on_hold' && post.problem === 'needs_plan');
    const drafts = new Set(held.map((post) => post.draftId));
    const [draftId] = drafts;
    const action = drafts.size === 1 && draftId ? { label: 'Open post', onClick: () => goTo(`/drafts/${draftId}`) } : { label: 'Open Scheduled', onClick: () => goTo('/?view=scheduled') };
    say(words, { tone: 'news', id: ALSO_HELD, duration: Number.POSITIVE_INFINITY, action });
  },
  close: () => toast.dismiss(ALSO_HELD),
  showing: () => toast.getToasts().some((shown) => shown.id === ALSO_HELD),
});
whenPostsSeen((rows) => alsoHeld.seen(rows));
whenPostGone((id) => alsoHeld.gone(id));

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
    if (!result.ok) return void moveProblem(result, post.draftId, owner);
    if (!stillTheirs(owner)) return;
    postRemoved(post.id, owner);
    void backInDrafts(result.value.draftId, owner, [post.id]);
    if (said) say(said, { tone: 'worked' });
  });
}

/** After Schedule: the fact and the time, Undo for 30 seconds, and "Write another". */
export function scheduled(post: Post, zone: string, owner: string | null, after: AfterSchedule = {}): void {
  nowPlaced(post, owner, after.failedBefore);
  // A post that went straight on hold changes what the banner and the Social accounts screen count.
  if (post.state === 'on_hold') loadSocialAccounts(true);
  say(scheduledSentence(post, zone, Date.now()), {
    tone: 'done',
    id: scheduledToast(post.id),
    duration: UNDO_MS,
    undo: () => undoToDrafts(post, owner),
    ...(after.writeAnother ? { action: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
}

type WatchEntry = { seen: number; latest?: PostSummary | null };

/** A quick watch and a visible-draft read share one claim per post. Later list reads invalidate an older answer. */
const watched = new Map<string, WatchEntry>();
whenPostsSeen((rows) => {
  for (const row of rows) {
    const entry = watched.get(row.id);
    if (entry) { entry.seen += 1; entry.latest = row; }
  }
});
whenPostGone((id) => {
  const entry = watched.get(id);
  if (entry) { entry.seen += 1; entry.latest = null; }
});

function releaseWatch(id: string, entry: WatchEntry): void {
  if (watched.get(id) === entry) watched.delete(id);
}

function openPost(id: string, draftId: string): Post | undefined {
  return openDraftId() === draftId ? openDraftPosts().find((post) => post.id === id) : undefined;
}

function outcomeChanged(known: Post | PostSummary, row: PostSummary): boolean {
  const previous = rowOf(known);
  return row.state !== previous.state || row.problem !== previous.problem || row.publishAt !== previous.publishAt ||
    row.postedAt !== previous.postedAt || row.url !== previous.url || row.socialAccount?.id !== previous.socialAccount?.id ||
    row.socialAccount?.state !== previous.socialAccount?.state || row.socialAccount?.handle !== previous.socialAccount?.handle || row.socialAccount?.name !== previous.socialAccount?.name ||
    row.planUntil !== previous.planUntil || row.earlierMayPost !== previous.earlierMayPost ||
    row.waitingForDelivery !== previous.waitingForDelivery || row.rescheduledFor !== previous.rescheduledFor ||
    row.title !== previous.title || row.excerpt !== previous.excerpt || row.changed !== previous.changed || row.scheduledBy !== previous.scheduledBy;
}

/** Another tab may approve different words or images without changing this post's id or delivery state. */
function approvedChanged(known: Post, result: Post): boolean {
  return known.text !== result.text || !!known.formatted !== !!result.formatted ||
    !sameMedia(known.media ?? [], result.media ?? []) || known.restoreReview !== result.restoreReview;
}

/** Replace the approved post snapshot from the full API read, only if the open post has not changed since the read started.
 * The saver holds draft words and images separately; updating a post never replaces those unsaved edits. */
function applyWatchRow(
  known: Post | PostSummary,
  result: Post | null,
  owner: string | null,
  entry: WatchEntry,
  seen: number,
  before: Post | undefined,
): boolean {
  if (!stillTheirs(owner) || watched.get(known.id) !== entry) return false;
  const newerObservation = seen !== entry.seen;
  const row = result ? rowOf(result) : null;
  // A simultaneous list poll must not starve the visible pane. A matching delivery outcome is safe to apply there,
  // but a different outcome or a later disappearance wins, and the list itself keeps its newer observation.
  if (newerObservation && (!row || !entry.latest || row.id !== entry.latest.id || row.draftId !== entry.latest.draftId ||
      row.network !== entry.latest.network || outcomeChanged(entry.latest, row))) return false;
  const current = openPost(known.id, known.draftId);
  if (current !== before || (openDraftId() === known.draftId && !current)) return false;
  if (!row || !result) {
    // A confirmed absent post means the open draft's copy must stop being watched. Keep its draft text.
    if (current) {
      postRemoved(known.id, owner);
      removeOpenDraftPosts(known.draftId, [known.id]);
    }
    return true;
  }
  if (row.id !== known.id || row.draftId !== known.draftId || row.network !== known.network) return false;
  if (outcomeChanged(known, row) || (current && (outcomeChanged(current, row) || approvedChanged(current, result)))) {
    if (!newerObservation) postChanged(row, false, owner);
    if (row.state !== 'scheduled') {
      toast.dismiss(scheduledToast(known.id));
      const message = allNowToasts.get(known.id);
      if (message) expireMessageUndo(message.id);
    }
    if (current && openPost(known.id, known.draftId) === current) {
      // The status, approved words and approved images belong to the same API snapshot. In particular, Posted
      // must not be attached to older approved content from before another tab's Update post.
      setOpenDraftPost(known.draftId, result);
    }
  }
  return true;
}

/** A short, quick watch after Post now or while a scheduled post comes due. Visible drafts keep checking more slowly. */
export function watchPost(post: Post, owner: string | null): void {
  if (watched.has(post.id)) return;
  const entry = { seen: 0 };
  watched.set(post.id, entry);
  const api = ownedBy(owner, () => stillTheirs(owner) ? owner : null, { read: (id: string) => readPost(id, owner) });
  const reread = async (): Promise<Post | null | undefined> => {
    try { return await api.read(post.id); } catch (problem) { return isNotFound(problem) ? null : undefined; }
  };
  let tries = 0;
  const check = (known: Post | PostSummary) => {
    const wait = nextSettleCheck(known, Date.now(), tries);
    if (wait === null || !stillTheirs(owner)) {
      releaseWatch(post.id, entry);
      return;
    }
    window.setTimeout(() => {
      if (!stillTheirs(owner)) {
        releaseWatch(post.id, entry);
        return;
      }
      const before = openPost(post.id, post.draftId);
      if (openDraftId() === post.draftId && !before) {
        releaseWatch(post.id, entry);
        return;
      }
      const seen = entry.seen;
      tries += 1;
      void reread().then((row) => {
        if (!stillTheirs(owner)) {
          releaseWatch(post.id, entry);
          return;
        }
        if (row !== undefined && applyWatchRow(known, row, owner, entry, seen, before)) {
          if (row === null) releaseWatch(post.id, entry);
          else check(row);
        } else {
          // A newer list or editor observation, or a lost answer, wins. Look again without reusing the stale row.
          check(openPost(post.id, post.draftId) ?? known);
        }
      });
    }, wait);
  };
  check(post);
}

/**
 * One slower, read-only draft poll for while its composer is visible. The original scheduled time controls when to
 * start looking, never when to stop. A later assigned posting time can be ten minutes past that original time.
 * Only known posts' approved snapshots are applied; the server's draft words and images never replace unsaved edits.
 */
export function watchVisibleDraftPosts(saver: Pick<DraftSaver, 'snapshot' | 'subscribe'>, owner: string | null): () => void {
  let timer: number | undefined;
  let lastPoll = -Infinity;
  let reading = false;
  let inFlight: { post: Post; entry: WatchEntry }[] = [];
  let stopped = false;
  let visibility = 0;
  const visible = () => !stopped && document.visibilityState !== 'hidden' && stillTheirs(owner);
  const clear = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  const plan = () => {
    clear();
    if (!visible() || reading) return;
    const { id, posts } = saver.snapshot();
    if (!id || openDraftId() !== id) return;
    const now = Date.now();
    const due = posts.flatMap((post) => {
      const delay = visibleWatchDelay(post, now);
      return delay === null ? [] : [delay];
    });
    if (due.length === 0) return;
    const wait = Math.max(Math.min(...due), lastPoll + POLL_MS - now, 0);
    timer = window.setTimeout(run, nextTimerWait(wait));
  };
  const run = () => {
    timer = undefined;
    if (!visible()) return;
    const { id, posts } = saver.snapshot();
    if (!id || openDraftId() !== id) return;
    const now = Date.now();
    const targets = posts.flatMap((post) => {
      if (visibleWatchDelay(post, now) !== 0 || watched.has(post.id)) return [];
      const entry = { seen: 0 };
      watched.set(post.id, entry);
      return [{ post, entry, seen: entry.seen }];
    });
    lastPoll = now;
    if (targets.length === 0) {
      plan();
      return;
    }
    reading = true;
    inFlight = targets;
    const atVisibility = visibility;
    const api = ownedBy(owner, () => stillTheirs(owner) ? owner : null, { read: (draftId: string) => readDraft(draftId, owner) });
    void api.read(id).then((draft) => {
      if (!visible() || atVisibility !== visibility || draft.id !== id || saver.snapshot().id !== id || openDraftId() !== id) return;
      for (const { post, entry, seen } of targets) {
        const latest = draft.posts.find((candidate) => candidate.id === post.id);
        applyWatchRow(post, latest ?? null, owner, entry, seen, post);
      }
    }).catch(() => undefined).finally(() => {
      for (const { post, entry } of targets) releaseWatch(post.id, entry);
      inFlight = [];
      reading = false;
      plan();
    });
  };
  const visibilityChanged = () => {
    visibility += 1;
    if (!visible()) for (const { post, entry } of inFlight) releaseWatch(post.id, entry);
    plan();
  };
  const unsubscribe = saver.subscribe(plan);
  document.addEventListener('visibilitychange', visibilityChanged);
  plan();
  return () => {
    stopped = true;
    clear();
    for (const { post, entry } of inFlight) releaseWatch(post.id, entry);
    unsubscribe();
    document.removeEventListener('visibilitychange', visibilityChanged);
  };
}

const postNowToast = (postId: string) => `post-now-${postId}`;
const scheduledToast = (postId: string) => `scheduled-${postId}`;

/** Posts whose Post now message still offers Undo. While it does, the post's own pane offers no second button. */
export const postNowMessageShown = (postId: string): boolean => {
  const message = allNowToasts.get(postId);
  return message !== undefined && Date.now() < message.deadline;
};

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
    invalidate: () => {
      if (stillTheirs(owner)) {
        invalidateCalendar();
        invalidatePostLists();
      }
    },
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
 * the post back only while it is still where this move put it (the API checks); when nothing answered, check Calendar before making a new change.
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
      // A move already in progress can be checked again. An unconfirmed write removes the offered Undo.
      if (result.keepUndo) return say(result.message, { tone: 'failed', id, onDismiss: () => takeBack(), action: { label: 'Try again', onClick: () => void run() } });
      takeBack();
      toast.dismiss(id);
      return failureToast(result.message);
    }
    takeBack();
    changed(result.value, owner);
    // A new toast without Undo: the old one's Undo would put the post back again.
    toast.dismiss(id);
    say(words(result.value), { tone: 'worked' });
    focusPost(after.id);
  };
  const takeBack = offerUndo(after.id, () => void run());
  say(words(after), {
    tone: 'done',
    id,
    duration: UNDO_MS,
    onDismiss: () => takeBack(),
    onAutoClose: () => takeBack(),
    // The message stays until the Undo is settled, so a try that got no answer can be tried again.
    undoWaits: true,
    undo: () => void run(),
  });
}

/**
 * The words after Change time. One post the plan does not cover at its new time: the time changed, and it is on
 * hold, said in that order as the Calendar does ("Moved to …, and on hold. …"). Otherwise as after Schedule.
 */
function newTimeWords(posts: readonly Post[], zone: string): string {
  const [one] = posts;
  if (posts.length === 1 && one && planHoldWhy(one, zone, Date.now())) return movedSentence(one, zone, Date.now());
  return scheduledAllSentence(posts, zone, Date.now());
}

/**
 * Change time from a sheet: one move per post at a time, from the time the person saw. Answers a sentence for the
 * sheet when nothing was changed, or null when done, with Undo for 30 seconds.
 */
export async function changeTimeWithUndo(post: Post | PostSummary, at: number, zone: string, owner: string | null): Promise<string | null> {
  const result = await guardedMove(actionsFor(owner), moves, screenFor(owner), rowOf(post), at);
  if (!result.ok) return result.message;
  changed(result.value, owner);
  // A new time the plan does not cover: the time changed, and it is on hold, said in that order as the Calendar does.
  offerMoveUndo(owner, post.publishAt, result.value, (moved) => newTimeWords([moved], zone));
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

/** Reconcile a failed request without repeating it. Never attribute a later change to this press. */
async function recheckAnswer(post: Post, owner: string | null, message: string): Promise<void> {
  if (!stillTheirs(owner)) return;
  const before = openDraftPosts().find((row) => row.id === post.id);
  try {
    const current = await readPost(post.id, owner);
    if (!stillTheirs(owner)) return;
    if (current.id === post.id && current.draftId === post.draftId && current.network === post.network &&
        current.socialAccount?.id === post.socialAccount?.id && openDraftPosts().find((row) => row.id === post.id) === before) {
      changed(current, owner);
    } else {
      refreshPostLists();
    }
  } catch {
    if (stillTheirs(owner)) refreshPostLists();
  }
  if (stillTheirs(owner)) failureToast(message);
}

/**
 * The person's answer when Builtiz could not tell whether a post reached its network (LinkedIn cannot be asked):
 * "It's on LinkedIn" marks it posted, "It's not there" marks it failed, so it can be scheduled again. The pane
 * and the lists show the answer at once. For the account the press was made for only.
 */
export async function settleShown(post: Post, posted: boolean, network: string, owner: string | null): Promise<void> {
  const api = ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { settle: (id: string, answer: boolean) => settlePost(id, answer, owner) });
  try {
    const current = await api.settle(post.id, posted);
    if (!stillTheirs(owner)) return;
    changed(current, owner);
    const words = current.state === 'posted'
      ? posted ? `Marked as posted on ${network}.` : `Confirmed posted on ${network}.`
      : 'Recorded your answer. This post may still appear.';
    say(words, { tone: 'worked' });
  } catch (problem) {
    await recheckAnswer(post, owner, sentenceOf(problem, "Builtiz couldn't confirm your answer. Check the post before answering again."));
  }
}

/**
 * "Post as planned" on a post Builtiz paused: it is scheduled again at its own time, and the pane and the lists show
 * it at once. On an account that is not connected the post stays on hold for the account, and the words promise
 * nothing past its time. A refusal (its time passed while the pane was open) shows the post as it is now, so the
 * button never stays on a post it cannot send. For the account the press was made for only. True when it worked.
 */
export async function postAsPlannedShown(post: Post, owner: string | null): Promise<boolean> {
  if (!stillTheirs(owner)) return false;
  if (!post.restoreReview || !post.restoreReview.trim()) {
    failureToast('Reload the page and check the post on its network before approving again.');
    return false;
  }
  const api = ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { asPlanned: (id: string, review: string) => postAsPlanned(id, review, owner) });
  try {
    const now = await api.asPlanned(post.id, post.restoreReview);
    if (!stillTheirs(owner)) return false;
    changed(now, owner);
    const name = RULES[now.network].name;
    if (now.state === 'scheduled') say('Scheduled as planned.', { tone: 'worked' });
    else if (now.socialAccount?.state === 'disconnected' || now.problem === 'disconnected') say(`This post is on hold until you connect ${name} again. It posts at its time only if you connect before then.`, { tone: 'worked' });
    else say(`This post is on hold until you reconnect ${name}. It posts at its time only if you reconnect before then.`, { tone: 'worked' });
    return true;
  } catch (problem) {
    await recheckAnswer(post, owner, sentenceOf(problem, "Builtiz couldn't confirm the schedule. Check the post before trying again."));
    return false;
  }
}

const unappliedId = (postId: string) => `unapplied-${postId}`;

/**
 * A chip pressed whose account already has this post waiting: that one account comes off at once (its post is
 * canceled, the others stay), with Undo, which schedules it again at its time while that time is still ahead.
 * `screen` keeps the open draft's posts and its chosen accounts in step.
 */
export async function takeAccountOff(
  post: Post,
  networkName: string,
  owner: string | null,
  screen: { posts(): readonly Post[]; setPosts(posts: readonly Post[]): void; unchoose(): void; choose(): void },
): Promise<boolean> {
  const deps = actionsFor(owner);
  const result = await moveToDrafts(deps, post.id);
  if (!result.ok) return moveProblem(result, post.draftId, owner);
  if (!stillTheirs(owner)) return false;
  postRemoved(post.id, owner);
  screen.setPosts(screen.posts().filter((one) => one.id !== post.id));
  screen.unchoose();
  // The last account taken off: the post is a draft again, in the Drafts list and its count.
  if (screen.posts().length === 0) void backInDrafts(result.value.draftId, owner, [post.id]);
  say(takenOffWords(networkName), {
    tone: 'done',
    duration: UNDO_MS,
    undo: () => {
      void undoMoveToDrafts(deps, post.id).then(async (undone) => {
        if (!undone.ok) {
          // A second tab may already have restored or replaced this account's post.
          await recheckMove(post.draftId, owner);
          if (stillTheirs(owner)) failureToast(undone.message);
          return;
        }
        if (!stillTheirs(owner)) return;
        nowScheduled(undone.value, owner);
        // Back, but past what the plan covers: said, since nothing else would tell the person it will not post.
        const forPlan = planHoldSentence(undone.value, null, Date.now());
        if (forPlan) say(forPlan, { tone: 'done' });
        screen.setPosts([...screen.posts().filter((one) => one.id !== undone.value.id), undone.value]);
        screen.choose();
        focusPost(post.id);
      });
    },
  });
  return true;
}

/**
 * Copy to a new draft: words the post did not take become a draft of their own, so they can still be posted.
 * Bound to the account the open draft belongs to. Answers the new draft's id, or null when it was not made.
 */
export async function copyToNewDraft(words: { title: string; text: string; versions?: DraftVersions; media?: readonly AttachedMedia[]; mediaChoices?: MediaChoices; networkDetails?: NetworkDetails }, owner: string | null): Promise<string | null> {
  const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
    create: (draft: { id: string; title: string; text: string }) => createDraft(draft, owner),
    save: (id: string, change: { title: string; text: string; versions?: DraftVersions; media?: MediaSave; mediaChoices?: MediaChoices; networkDetails?: NetworkDetails; formatted?: true; formattedVersions?: SocialNetwork[]; revision: number }) => saveDraft(id, change, owner),
  });
  try {
    const { draft, existed } = await api.create({ id: newId(), title: words.title, text: words.text });
    // A network's own words are the person's words too: the copy carries them (a new draft is made, then they are saved on it).
    const versions = words.versions && Object.keys(words.versions).length > 0 ? words.versions : null;
    // So are its images, with their descriptions and what each network takes.
    const media = words.media && words.media.length > 0 ? words.media.map(({ id, description }) => ({ id, description })) : null;
    const choices = media && words.mediaChoices && Object.keys(words.mediaChoices).length > 0 ? words.mediaChoices : null;
    // And a network's details (YouTube's title and the rest). TikTok's are chosen again on the copy: never a default.
    const kept = words.networkDetails ? withoutTikTok(words.networkDetails) : {};
    const details = Object.keys(kept).length > 0 ? kept : null;
    if (!existed && (versions || media || details)) {
      await api.save(draft.id, { title: draft.title, text: draft.text, ...(versions ? { versions } : {}), ...(media ? { media } : {}), ...(choices ? { mediaChoices: choices } : {}), ...(details ? { networkDetails: details } : {}), revision: draft.revision });
    }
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
/** Answers true when every post went back to drafts (none was posted), false when any could not. */
function undoMade(made: readonly Post[], owner: string | null, said?: string): Promise<boolean> {
  const fresh = made.filter((post) => !undoing.has(post.id));
  if (fresh.length === 0) return Promise.resolve(false);
  for (const post of fresh) undoing.add(post.id);
  const deps = actionsFor(owner);
  return Promise.all(fresh.map((post) => moveToDrafts(deps, post.id))).then(async (results) => {
    for (const post of fresh) undoing.delete(post.id);
    const uncertain = results.find((result) => !result.ok && result.uncertain);
    const failed = uncertain ?? results.find((result) => !result.ok);
    const moved = fresh.filter((_, index) => results[index]?.ok);
    if (!stillTheirs(owner)) return false;
    for (const post of moved) postRemoved(post.id, owner);
    const draftId = fresh[0]!.draftId;
    removeOpenDraftPosts(draftId, moved.map((post) => post.id));
    if (uncertain && !uncertain.ok) return moveProblem(uncertain, draftId, owner);
    try {
      const draft = await ownedBy(owner, () => (stillTheirs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) }).read(draftId);
      setOpenDraftPosts(draftId, draft.posts);
      if (draft.posts.length === 0) draftReturned(draft);
    } catch {
      loadDrafts(true);
    }
    if (failed && !failed.ok) {
      failureToast(moved.length === 0 ? failed.message : UNDO_NOT_EVERY_ACCOUNT);
      return false;
    }
    if (said) say(said, { tone: 'worked' });
    return true;
  });
}

/** After Schedule on several accounts: one message for the whole press, Undo for 30 seconds, and "Write another". */
/** The chosen accounts a press left out, said once each in the message, since the line beside the button goes with the press. */
const leftWords = (left: readonly { reason: string }[] = []) => [...new Set(left.map((row) => row.reason))];

export function scheduledAll(made: readonly Post[], all: readonly Post[], zone: string, owner: string | null, after: AfterSchedule & { replaced?: readonly string[]; left?: readonly { reason: string }[]; quiet?: boolean } = {}): void {
  allPlaced(all, made, owner, after.replaced ?? []);
  const held = made.some((post) => post.state === 'on_hold');
  if (held) loadSocialAccounts(true);
  // `quiet`: the open post's own bar says it, with its way back (Unschedule): no message over the page. A post that
  // went straight on hold is still said, since the bar speaks only of the posts that wait for their time.
  if (after.quiet && !held) return;
  say([scheduledAllSentence(made, zone, Date.now()), ...leftWords(after.left)].join(' '), {
    id: `scheduled-${made.map((post) => post.id).join('-')}`,
    tone: 'done',
    duration: UNDO_MS,
    undo: () => void undoMade(made, owner),
    ...(after.writeAnother ? { action: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
}

/** After Post now on several accounts: one message with a bounded Undo, and each post is watched. */
export function postingSoonAll(made: readonly Post[], all: readonly Post[], owner: string | null, after: AfterSchedule & { replaced?: readonly string[]; left?: readonly { reason: string }[]; quiet?: boolean } = {}): void {
  allPlaced(all, made, owner, after.replaced ?? []);
  const going = made.filter((post) => post.state !== 'on_hold');
  if (going.length < made.length) loadSocialAccounts(true);
  // `quiet`: the open post's bar counts down with "Cancel post": no message, so no second way to cancel either.
  if (after.quiet && going.length === made.length) {
    for (const post of going) watchPost(post, owner);
    return;
  }
  const id = postNowToast(made.map((post) => post.id).join('-'));
  // The API sets the posting time before answering, and the answer itself may take time.
  // End the offer at the first saved time (even if the message's reading timer pauses).
  const now = Date.now();
  const remaining = Math.max(0, Math.min(POST_NOW_SECONDS * 1000, ...going.map(post => Date.parse(post.publishAt) - now)));
  const deadline = now + remaining;
  const canUndo = going.length === 0 || remaining > 0;
  const message = { id, deadline };
  const clearBinding = () => {
    for (const post of going) {
      if (allNowToasts.get(post.id) === message) allNowToasts.delete(post.id);
    }
  };
  if (going.length > 0 && canUndo) {
    for (const post of going) allNowToasts.set(post.id, message);
  }
  const words = (seconds: number) => [postingSoonAllWords(made, seconds), ...leftWords(after.left)].join(' ');
  say(words(Math.ceil(remaining / 1000)), {
    id,
    tone: 'done',
    ...(canUndo ? { duration: going.length > 0 ? remaining : UNDO_MS } : {}),
    ...(canUndo ? { undo: () => {
      if (going.length === 0 || Date.now() < deadline) void undoMade(made, owner, NOT_POSTED_IN_DRAFTS);
    } } : {}),
    ...(going.length > 0 && canUndo ? {
      undoExpiry: { at: deadline, words: words(0), onExpire: clearBinding },
    } : {}),
    ...(after.writeAnother ? { action: { label: 'Write another', onClick: after.writeAnother } } : {}),
  });
  for (const post of going) watchPost(post, owner);
}

/** The Post now message each post's countdown is in, so the open post's own "Cancel post" can close it. */
const allNowToasts = new Map<string, { id: string; deadline: number }>();

/** "Cancel post" from the pane, for posts about to be posted: every one goes back to drafts, and their message goes. */
/** Answers true once every post is back in drafts; false when any went out or could not be moved (a message says which). */
export function undoAllAboutToPost(posts: readonly Post[], owner: string | null, said: string = NOT_POSTED_IN_DRAFTS): Promise<boolean> {
  for (const post of posts) {
    const message = allNowToasts.get(post.id);
    allNowToasts.delete(post.id);
    toast.dismiss(message?.id ?? postNowToast(post.id));
  }
  return undoMade(posts, owner, said);
}

/** Schedule found every chosen account already had a post (another tab was first): what is true, no Undo. */
export function alreadyScheduledAll(all: readonly Post[], owner: string | null): void {
  allPlaced(all, [], owner, []);
  say(ALREADY_ON_EVERY_ACCOUNT, { tone: 'news' });
}

/**
 * Move to drafts for the whole post: every account still waiting, at once, with Undo; any that started is named.
 * `unschedule`: pressed as "Unschedule" in the open post's bar, so its message says so.
 */
export async function moveWholeToDraftsWithUndo(draftId: string, owner: string | null, words: 'move' | 'unschedule' = 'move'): Promise<boolean> {
  const deps = wholePostActionsFor(owner);
  await flushOpenDraft(draftId);
  const result = await moveWholeToDrafts(deps, draftId);
  if (!result.ok) return moveProblem(result, draftId, owner);
  if (!stillTheirs(owner)) return false;
  const { canceled, kept } = result.value;
  // Read before the moved posts leave the pane: every account of the draft, so two on one network are told apart.
  const known = openDraftPosts().filter((post) => post.draftId === draftId);
  for (const id of canceled) postRemoved(id, owner);
  removeOpenDraftPosts(draftId, canceled);
  if (kept.length === 0) void backInDrafts(draftId, owner, canceled);
  say(words === 'unschedule' ? unscheduledWholeWords(result.value, known) : movedWholeWords(result.value, known), {
    tone: 'done',
    duration: UNDO_MS,
    undo: () => {
      void undoWholeMove(deps, canceled).then(async ({ restored, problem }) => {
        if (!stillTheirs(owner)) return;
        for (const post of restored) nowScheduled(post, owner);
        if (problem) await recheckMove(draftId, owner);
        if (!stillTheirs(owner)) return;
        if (problem) failureToast(problem);
        // Back, but past what the plan covers: said, since nothing else would tell the person it will not post.
        const forPlan = restored.map((post) => planHoldSentence(post, null, Date.now())).find((words) => words !== null);
        if (forPlan) say(forPlan, { tone: 'done' });
        if (restored[0]) focusPost(restored[0].id);
      });
    },
  });
  return true;
}

/** Apply the updated copies and make clear that Undo restores just their time. */
function showCombinedUpdate(answer: UpdatedPosts, times: ReadonlyMap<string, string>, zone: string, owner: string | null): void {
  if (!stillTheirs(owner)) return;
  for (const post of answer.updated) changed(post, owner);
  const moved = answer.updated.flatMap((post) => {
    const from = times.get(post.id);
    return from && Date.parse(from) !== Date.parse(post.publishAt) ? [{ post, from }] : [];
  });
  const summary = [
    `Post updated. ${newTimeWords(answer.updated, zone)}`,
    keptWords(answer.kept, 'words', [...answer.updated, ...answer.kept]),
  ].filter(Boolean).join(' ');
  if (moved.length > 0) {
    offerWholeTimeUndo(moved, zone, owner, `${summary} Undo restores the previous time and keeps your edits.`, 'scheduled');
  } else if (answer.updated.length > 0) {
    say(summary, { tone: 'worked' });
  }
}

/** Update every waiting copy in one request. A new time and the new words are applied together. */
export async function updateWholeShown(saver: Pick<DraftSaver, 'flush' | 'snapshot'>, review: ScheduledReview, zone: string, owner: string | null, at: number | null = null): Promise<string | null> {
  const result = await updateWholePost(wholePostActionsFor(owner), saver, review, at);
  if (!result.ok) return result.message;
  if (!stillTheirs(owner)) return null;
  if (at !== null) {
    showCombinedUpdate(result.value, review.times, zone, owner);
  } else {
    for (const post of result.value.updated) changed(post, owner);
    if (result.value.updated.length > 0) say([`Post updated. ${scheduledAllSentence(result.value.updated, zone, Date.now())}`, keptWords(result.value.kept, 'words', [...result.value.updated, ...result.value.kept])].filter(Boolean).join(' '), { tone: 'worked' });
  }
  return null;
}

/** The row may have moved to another account. Fall back to the old row only to roll back an optimistic move. */
async function rereadRefusedMove(screen: MoveScreen, id: string, before?: PostSummary): Promise<void> {
  const current = await screen.reread(id);
  if (screen.stillTheirs?.() === false) return;
  if (current === null) screen.gone(id);
  else if (current) screen.show(current);
  else {
    if (before) screen.show(before);
    screen.invalidate?.();
  }
}

/**
 * Change time for the whole post (the pane, a list row, a Calendar block dragged): every account still waiting moves,
 * with one Undo for all (in the message, and in each moved post's "…" menu while the message shows); any that stayed
 * is named by why, and any the API refused with its sentence. One move per post at a time, as one post moves.
 * Answers a sentence when nothing moved.
 */
export async function changeWholeTimeWithUndo(posts: readonly (Post | PostSummary)[], at: number, zone: string, owner: string | null, words: 'scheduled' | 'moved' = 'scheduled'): Promise<string | null> {
  const deps = wholePostActionsFor(owner);
  // A time Builtiz will not take is said before anything moves on screen (as one post's move does).
  const refusedTime = refuseTime(at, deps.now());
  if (refusedTime) return refusedTime;
  const rows = posts.map((post) => rowOf(post));
  const waiting = rows.filter((row) => canChangeTime(row, deps.now()));
  // None can move (each started, posted, or waits for something a new time does not end): said, never silence.
  if (waiting.length === 0) return noneCanMoveWords(rows);
  const taken = waiting.filter((row) => moves.begin(row.id));
  if (taken.length < waiting.length) {
    for (const row of taken) moves.end(row.id);
    return STILL_MOVING;
  }
  const screen = screenFor(owner);
  let result: Awaited<ReturnType<typeof changeWholeTime<(typeof rows)[number]>>>;
  try {
    // Shown at their new time at once, as one post moves; put back below when the API refused.
    if (stillTheirs(owner)) for (const row of waiting) postChanged({ ...row, publishAt: new Date(at).toISOString() }, false, owner);
    result = await changeWholeTime(deps, rows, at);
    // Keep each move guarded until an older reread can no longer overwrite a new drag.
    if (stillTheirs(owner)) {
      await Promise.all(result.refused.map(({ post }) => rereadRefusedMove(screen, post.id, post)));
      if (result.problem === NO_ANSWER) screen.invalidate?.();
    }
  } finally {
    for (const row of taken) moves.end(row.id);
  }
  const { moved, stayed, refused, problem } = result;
  if (!stillTheirs(owner)) return null;
  // Nothing moved and none named: the time was refused here after all (the clock passed a line since the check above).
  if (moved.length === 0 && refused.length === 0) for (const row of waiting) postChanged(row, false, owner);
  for (const { post } of moved) changed(post, owner);
  if (moved.length === 0) return problem ?? null;
  const sentence = (shown: readonly Post[]) =>
    [words === 'moved' && shown[0] ? movedSentence(shown[0], zone, Date.now()) : newTimeWords(shown, zone), keptWords(stayed, 'time', rows), refusedWords(refused, rows)].filter(Boolean).join(' ');
  offerWholeTimeUndo(moved, zone, owner, sentence(moved.map(({ post }) => post)), words);
  return null;
}

function offerWholeTimeUndo(moved: readonly MovedPost[], zone: string, owner: string | null, message: string, words: 'scheduled' | 'moved'): void {
  const deps = wholePostActionsFor(owner);
  const screen = screenFor(owner);
  const id = `move-${moved.map(({ post }) => post.id).join('-')}`;
  let busy = false;
  const run = () => {
    if (busy) return;
    const ids = moved.map(({ post }) => post.id);
    const begun = ids.filter((one) => moves.begin(one));
    if (begun.length < ids.length) {
      for (const one of begun) moves.end(one);
      return failureToast(STILL_MOVING);
    }
    busy = true;
    void undoWholeTime(deps, moved).then(async ({ back, problem: undoProblem }) => {
      try {
        if (undoProblem && stillTheirs(owner)) {
          const restored = new Set(back.map((post) => post.id));
          await Promise.all(ids.filter((one) => !restored.has(one)).map((one) => rereadRefusedMove(screen, one)));
        }
      } finally {
        busy = false;
        for (const one of ids) moves.end(one);
      }
      takeBack();
      toast.dismiss(id);
      if (!stillTheirs(owner)) return;
      for (const post of back) changed(post, owner);
      if (undoProblem) return failureToast(undoProblem);
      if (back[0]) {
        // Undo can restore a different time for each account. A shared time would misstate the schedule.
        const restored = new Set(back.map((post) => post.publishAt)).size > 1
          ? back.map((post) => newTimeWords([post], zone)).join(' ')
          : words === 'moved' ? movedSentence(back[0], zone, Date.now()) : newTimeWords(back, zone);
        say(restored, { tone: 'worked' });
        focusPost(back[0].id);
      }
    });
  };
  // The same Undo in each moved post's "…" menu ("Undo last move") while the message shows.
  const takeBacks = moved.map(({ post }) => offerUndo(post.id, run));
  const takeBack = () => {
    for (const one of takeBacks) one();
  };
  say(message, {
    id,
    duration: UNDO_MS,
    onDismiss: () => takeBack(),
    onAutoClose: () => takeBack(),
    undoWaits: true,
    undo: () => run(),
  });
}

/**
 * After leaving a post whose waiting posts lack the newest words, or with a time chosen but not applied: a message
 * that stays, with "Update post", which sends exactly the saved revision and time the person left.
 */
export function offerWholeUpdateAfterLeaving(offer: WholeLeavingOffer, zone: string, owner: string | null): void {
  const id = unappliedId(offer.draftId);
  // The person has a choice to make, so it is amber, and it stays until it is closed.
  say(offer.revision === null ? UNAPPLIED_TIME_ON_LEAVING : UNAPPLIED_ON_LEAVING, {
    tone: 'first',
    id,
    duration: Number.POSITIVE_INFINITY,
    action: {
      label: 'Update post',
      onClick: () => {
        void (async () => {
          const deps = wholePostActionsFor(owner);
          if (offer.revision !== null && offer.time) {
            const times = new Map(offer.time.posts.map(({ id, review }) => [id, review.ifPublishAt]));
            const result = await updateAndMoveReviewed(deps, offer.draftId, offer.revision, offer.time.at, offer.reviewed, times);
            toast.dismiss(id);
            if (!stillTheirs(owner)) return;
            if (!result.ok) return failureToast(result.message);
            return showCombinedUpdate(result.value, times, zone, owner);
          }
          let problem: string | null = null;
          let shown: Post[] = [];
          if (offer.revision !== null) {
            try {
              const answer = await deps.api.updateDraft(offer.draftId, offer.revision, offer.reviewed);
              shown = answer.updated;
            } catch (refusal) {
              problem = deps.sentenceOf(refusal, UNCONFIRMED_UPDATE);
            }
          }
          if (!problem && offer.time) {
            const answers = await Promise.allSettled(offer.time.posts.map((post) => deps.api.changeTime(post.id, new Date(offer.time!.at).toISOString(), post.review)));
            shown = answers.flatMap((answer) => answer.status === 'fulfilled' ? [answer.value] : []);
            const refused = answers.findIndex((answer) => answer.status === 'rejected');
            const first = answers[refused];
            if (first?.status === 'rejected') {
              if (shown.length === 0) {
                problem = deps.sentenceOf(first.reason, 'Builtiz could not confirm the time. Check Calendar before trying again.');
              } else {
                // Each account moves independently. A refusal or lost response cannot describe the whole group.
                const network = offer.time.posts[refused]!.review.network;
                const distinct = answers.length - shown.length === 1 && !shown.some((post) => post.network === network);
                const check = distinct ? `Check the time for ${RULES[network].name} in Calendar.` : 'Check each time in Calendar.';
                problem = `New time confirmed for ${shown.length} of ${answers.length} accounts. ${check}`;
              }
            }
          }
          if (!stillTheirs(owner)) return;
          toast.dismiss(id);
          for (const post of shown) changed(post, owner);
          if (problem) return failureToast(problem);
          if (shown.length > 0) say(`Post updated. ${scheduledAllSentence(shown, zone, Date.now())}`, { tone: 'worked' });
        })();
      },
    },
  });
}

/** The post is open again: its pane says what is not in it yet, so the message about the whole post goes. */
export function dismissWholeUnapplied(draftId: string): void {
  toast.dismiss(unappliedId(draftId));
}
