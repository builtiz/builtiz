import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@builtiz/contracts';
import { ApiRefusal } from './posts-api';
import { clearUndoOffers, undoFor } from './undo-offers';
import { NO_ANSWER, STILL_MOVING } from './calendar-moves';
import { UNCONFIRMED_MOVE_TO_DRAFTS, UNCONFIRMED_UNDO_MOVE, NOT_POSTED_IN_DRAFTS, reviewTime, scheduledSentence } from './schedule-actions';
import { UNDO_NOT_EVERY_ACCOUNT } from './post-rows';
import { TIME_PASSED, TIME_TOO_SOON, TOO_FAR } from './schedule-times';

/**
 * The actions that guard a person's posts (lib/post-actions.ts), joined to a fake API, a fake sign-in and spies in
 * place of the lists, the open draft and the messages. What each test proves is said in its name.
 */
const m = vi.hoisted(() => ({
  signedIn: 'owner' as string | null,
  openPosts: [] as unknown[],
  order: [] as string[],
}));

const cancelPost = vi.fn();
const restorePost = vi.fn();
const changePostTime = vi.fn();
const readPost = vi.fn();
const settlePost = vi.fn();
const postAsPlanned = vi.fn();
const cancelDraft = vi.fn();
const updateDraftPosts = vi.fn();
const updateAndMoveDraftPosts = vi.fn();
const readDraft = vi.fn();
const postChanged = vi.fn();
const postRemoved = vi.fn();
const draftReturned = vi.fn();
const draftScheduled = vi.fn();
const loadDrafts = vi.fn();
const setOpenDraftPost = vi.fn();
const setOpenDraftPosts = vi.fn();
const removeOpenDraftPosts = vi.fn();
const openDraftId = vi.fn<() => string | null>(() => null);
const flushOpenDraft = vi.fn();
const say = vi.fn();
const failureToast = vi.fn();
const dismissed = vi.fn();
const focusPost = vi.fn();
const loadSocialAccounts = vi.fn();

vi.mock('./posts-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  cancelPost: (...args: unknown[]) => cancelPost(...args),
  restorePost: (...args: unknown[]) => restorePost(...args),
  changePostTime: (...args: unknown[]) => changePostTime(...args),
  readPost: (...args: unknown[]) => readPost(...args),
  settlePost: (...args: unknown[]) => settlePost(...args),
  postAsPlanned: (...args: unknown[]) => postAsPlanned(...args),
  cancelDraft: (...args: unknown[]) => cancelDraft(...args),
  updateAndMoveDraftPosts: (...args: unknown[]) => updateAndMoveDraftPosts(...args),
  updateDraftPosts: (...args: unknown[]) => updateDraftPosts(...args),
}));
vi.mock('./drafts-api', async (importOriginal) => ({ ...(await importOriginal<object>()), readDraft: (...args: unknown[]) => readDraft(...args) }));
vi.mock('./drafts-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  draftCreated: () => undefined,
  draftReturned: (...args: unknown[]) => draftReturned(...args),
  draftScheduled: (...args: unknown[]) => draftScheduled(...args),
  loadDrafts: (...args: unknown[]) => loadDrafts(...args),
}));
vi.mock('./session-store', () => ({ theSession: () => ({ stillSignedInAs: (owner: string | null) => owner !== null && owner === m.signedIn, state: () => ({ me: null }) }) }));
vi.mock('./posts-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postChanged: (...args: unknown[]) => postChanged(...args),
  postRemoved: (...args: unknown[]) => postRemoved(...args),
}));
vi.mock('./use-draft-saver', () => ({
  setOpenDraftPost: (...args: unknown[]) => setOpenDraftPost(...args),
  setOpenDraftPosts: (...args: unknown[]) => setOpenDraftPosts(...args),
  removeOpenDraftPosts: (...args: unknown[]) => removeOpenDraftPosts(...args),
  openDraftPosts: () => m.openPosts,
  openDraftId: () => openDraftId(),
  flushOpenDraft: (...args: unknown[]) => flushOpenDraft(...args),
}));
vi.mock('./toasts', () => ({
  say: (words: string, options?: { id?: string; duration?: number }) => {
    if (options?.id && options.duration === Number.POSITIVE_INFINITY) staying.add(options.id);
    return say(words, options);
  },
  failureToast: (...args: unknown[]) => failureToast(...args),
  expireMessageUndo: vi.fn(),
}));
/** The ids of the messages on screen that stay until closed (the "now on hold" message): said with an id and no end, gone once dismissed. */
const staying = new Set<string>();
vi.mock('sonner', () => ({
  toast: {
    dismiss: (...args: unknown[]) => {
      staying.delete(args[0] as string);
      return dismissed(...args);
    },
    getToasts: () => [...staying].map((id) => ({ id })),
  },
}));
vi.mock('./focus', () => ({ focusPost: (...args: unknown[]) => focusPost(...args) }));
vi.mock('./social-accounts-store', () => ({ loadSocialAccounts: (...args: unknown[]) => loadSocialAccounts(...args) }));

const NOW = Date.parse('2026-11-24T19:00:00Z');
const HOUR = 3_600_000;
const ZONE = 'UTC';
const NOT_YOURS = 'You are signed in to another account now. Switch back to check the post.';

// Module state (one Undo per post, one move per post) outlives a test: each test uses posts of its own.
let made = 0;
function postOf(more: Partial<Post> = {}): Post {
  made += 1;
  const network = more.network ?? 'bluesky';
  return {
    id: `p${made}`,
    draftId: `d${made}`,
    title: '',
    text: 'Hello',
    state: 'scheduled',
    publishAt: new Date(NOW + HOUR).toISOString(),
    postedAt: null,
    network,
    socialAccount: { id: `a${made}`, network, handle: 'me.bsky.social', name: 'Me', picture: null },
    url: null,
    problem: null,
    changed: false,
    ...more,
  } as unknown as Post;
}

/** Lets every answer on its way arrive. */
const answered = async () => {
  for (let index = 0; index < 50; index += 1) await Promise.resolve();
};

/** The options of the last message said, so its Undo and its buttons can be pressed. */
const lastSaid = () => say.mock.calls.at(-1) as [string, { undo?: () => void; action?: { label: string; onClick: () => void }; id?: string; tone?: string; onDismiss?: () => void; undoExpiry?: { at: number; words: string; onExpire?: () => void } }];

/** A promise the test answers when it chooses. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (problem: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  // The web tests run without a browser: the code's `window.setTimeout` is the faked clock.
  vi.stubGlobal('window', globalThis);
  vi.setSystemTime(NOW);
  m.signedIn = 'owner';
  openDraftId.mockReturnValue(null);
  m.openPosts = [];
  m.order = [];
  for (const spy of [cancelPost, restorePost, changePostTime, readPost, settlePost, postAsPlanned, cancelDraft, updateDraftPosts, updateAndMoveDraftPosts, readDraft, postChanged, postRemoved, draftReturned, draftScheduled, loadDrafts, setOpenDraftPost, setOpenDraftPosts, removeOpenDraftPosts, flushOpenDraft, say, failureToast, dismissed, focusPost, loadSocialAccounts]) spy.mockReset();
  flushOpenDraft.mockImplementation(async () => {
    m.order.push('flush');
  });
  clearUndoOffers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Undo of Schedule', () => {
  it('moves the post to drafts once, even when Undo is pressed twice', async () => {
    const { scheduled } = await import('./post-actions');
    const post = postOf();
    const cancel = later<{ draftId: string }>();
    cancelPost.mockReturnValue(cancel.promise);
    readDraft.mockResolvedValue({ id: post.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [] });
    scheduled(post, ZONE, 'owner');
    const undo = lastSaid()[1].undo!;
    undo();
    undo();
    cancel.resolve({ draftId: post.draftId });
    await answered();
    expect(cancelPost).toHaveBeenCalledTimes(1);
    expect(postRemoved).toHaveBeenCalledWith(post.id, 'owner');
    // The draft is read once and put back in Drafts.
    expect(draftReturned).toHaveBeenCalledTimes(1);
    expect(failureToast).not.toHaveBeenCalled();
  });

  it('after another account signed in, sends nothing, changes nothing and says only that', async () => {
    const { scheduled } = await import('./post-actions');
    const post = postOf();
    scheduled(post, ZONE, 'owner');
    m.signedIn = 'someone-else';
    lastSaid()[1].undo!();
    await answered();
    expect(cancelPost).not.toHaveBeenCalled();
    expect(postRemoved).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenCalledWith(NOT_YOURS);
  });

  it('an answer that arrives after another account signed in is not shown', async () => {
    const { scheduled } = await import('./post-actions');
    const post = postOf();
    const cancel = later<{ draftId: string }>();
    cancelPost.mockReturnValue(cancel.promise);
    scheduled(post, ZONE, 'owner');
    lastSaid()[1].undo!();
    m.signedIn = 'someone-else';
    cancel.resolve({ draftId: post.draftId });
    await answered();
    expect(cancelPost).toHaveBeenCalledTimes(1);
    expect(postRemoved).not.toHaveBeenCalled();
    expect(readDraft).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenCalledWith(NOT_YOURS);
  });

  it('when it comes too late, shows the API sentence and leaves the post where it is', async () => {
    const { scheduled } = await import('./post-actions');
    const post = postOf();
    cancelPost.mockRejectedValue(new ApiRefusal(409, 'Builtiz is posting this now. Nothing was changed.'));
    scheduled(post, ZONE, 'owner');
    lastSaid()[1].undo!();
    await answered();
    expect(failureToast).toHaveBeenCalledWith('Builtiz is posting this now. Nothing was changed.');
    expect(postRemoved).not.toHaveBeenCalled();
    // No draft is open: nothing is read again for one.
    expect(readDraft).not.toHaveBeenCalled();
  });

  it('a refused press reads the open draft again: the refusal may have changed its post (a Mastodon post handed to the person)', async () => {
    const { scheduled } = await import('./post-actions');
    const post = postOf();
    const asked = { ...post, state: 'checking', problem: 'unclear' };
    openDraftId.mockReturnValue('open-draft');
    readDraft.mockResolvedValue({ posts: [asked] });
    cancelPost.mockRejectedValue(new ApiRefusal(409, "Builtiz couldn't check whether the post that failed is on Mastodon. Nothing was moved to drafts."));
    scheduled(post, ZONE, 'owner');
    lastSaid()[1].undo!();
    await answered();
    openDraftId.mockReturnValue(null);
    // The sentence is the API's, unchanged, and the open draft now shows what the API holds.
    expect(failureToast).toHaveBeenCalledWith("Builtiz couldn't check whether the post that failed is on Mastodon. Nothing was moved to drafts.");
    expect(readDraft).toHaveBeenCalledWith('open-draft', 'owner');
    expect(setOpenDraftPosts).toHaveBeenCalledWith('open-draft', [asked]);
  });
});

describe('a post shown as the API answered it', () => {
  it('takes away the "old text" message only once the post has the newest words', async () => {
    const { changed } = await import('./post-actions');
    const still = postOf({ changed: true });
    changed(still, 'owner');
    expect(dismissed).not.toHaveBeenCalled();
    expect(postChanged).toHaveBeenCalledWith(still, false, 'owner');
    const updated = postOf({ changed: false });
    changed(updated, 'owner');
    expect(dismissed).toHaveBeenCalledWith(`unapplied-${updated.id}`);
    expect(setOpenDraftPost).toHaveBeenCalledWith(updated.draftId, updated);
  });

  it('shows nothing once another account is signed in', async () => {
    const { changed } = await import('./post-actions');
    m.signedIn = 'someone-else';
    changed(postOf(), 'owner');
    expect(dismissed).not.toHaveBeenCalled();
    expect(postChanged).not.toHaveBeenCalled();
    expect(setOpenDraftPost).not.toHaveBeenCalled();
  });
});

describe('a move with Undo (Change time, a drag on the Calendar)', () => {
  it('refused: the sheet gets the API sentence, and the post shows where it really is', async () => {
    const { changeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const refusal = 'This post is already posting. Nothing was changed.';
    changePostTime.mockRejectedValue(new ApiRefusal(409, refusal));
    readPost.mockResolvedValue({ ...post, state: 'posting' });
    expect(await changeTimeWithUndo(post, NOW + 2 * HOUR, ZONE, 'owner')).toBe(refusal);
    expect(postChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: post.id, state: 'posting' }), false, 'owner');
    expect(say).not.toHaveBeenCalled();
    expect(undoFor(post.id)).toBeNull();
  });

  it('refused on the Calendar: a failure message, and no Undo', async () => {
    const { moveOnCalendar } = await import('./post-actions');
    const { rowOf } = await import('./posts-store');
    const post = postOf();
    changePostTime.mockRejectedValue(new ApiRefusal(409, 'This post is already posting. Nothing was changed.'));
    readPost.mockResolvedValue(post);
    await moveOnCalendar(rowOf(post), NOW + 2 * HOUR, ZONE, 'owner');
    expect(failureToast).toHaveBeenCalledWith('This post is already posting. Nothing was changed.');
    expect(say).not.toHaveBeenCalled();
    expect(undoFor(post.id)).toBeNull();
  });

  it('done: Undo, in the message and in the post\'s menu, puts it back from where this move put it', async () => {
    const { changeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const movedTo = new Date(NOW + 2 * HOUR).toISOString();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    expect(await changeTimeWithUndo(post, NOW + 2 * HOUR, ZONE, 'owner')).toBeNull();
    expect(changePostTime).toHaveBeenLastCalledWith(post.id, movedTo, { network: post.network, ifPublishAt: post.publishAt, ifSocialAccountId: post.socialAccount!.id }, 'owner');
    const [, options] = lastSaid();
    expect(options.id).toBe(`move-${post.id}`);
    expect(undoFor(post.id)).not.toBeNull();
    options.undo!();
    await answered();
    // Back to its old time, and only while it is still at the new one (the API checks).
    expect(changePostTime).toHaveBeenLastCalledWith(post.id, post.publishAt, { network: post.network, ifPublishAt: movedTo, ifSocialAccountId: post.socialAccount!.id }, 'owner');
    expect(dismissed).toHaveBeenCalledWith(`move-${post.id}`);
    expect(lastSaid()[1].tone).toBe('worked');
    expect(undoFor(post.id)).toBeNull();
    expect(focusPost).toHaveBeenCalledWith(post.id);
  });

  it('an Undo pressed twice while the first is on its way is sent once', async () => {
    const { moveOnCalendar } = await import('./post-actions');
    const { rowOf } = await import('./posts-store');
    const post = postOf();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    await moveOnCalendar(rowOf(post), NOW + 2 * HOUR, ZONE, 'owner');
    const back = later<Post>();
    changePostTime.mockReturnValue(back.promise);
    const undo = lastSaid()[1].undo!;
    undo();
    undo();
    undoFor(post.id)!();
    back.resolve(post);
    await answered();
    expect(changePostTime).toHaveBeenCalledTimes(2);
  });

  it('a new time the plan does not cover says the time changed, as the Calendar does, and then that it is on hold', async () => {
    const { changeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt, state: 'on_hold', problem: 'needs_plan', planUntil: new Date(NOW + 30 * 24 * HOUR).toISOString() }));
    await changeTimeWithUndo(post, NOW + 2 * HOUR, ZONE, 'owner');
    const [words] = lastSaid();
    expect(words).toMatch(/^Moved to .+, and on hold\. Your plan does not cover this .*post in the month ending .+\. Builtiz posts it at its time if your plan covers it by then\. You can change its time, or move it to drafts\.$/);
    // A new time the plan covers is said as before.
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    await changeTimeWithUndo({ ...post, id: 'another' }, NOW + 3 * HOUR, ZONE, 'owner');
    expect(lastSaid()[0]).toMatch(/^Scheduled for /);
  });

  it('an Undo that got no answer keeps "Try again" and the Undo in the menu; trying again puts it back', async () => {
    const { changeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    await changeTimeWithUndo(post, NOW + 2 * HOUR, ZONE, 'owner');
    changePostTime.mockRejectedValueOnce(new Error('offline'));
    readPost.mockResolvedValue({ ...post, socialAccount: { ...post.socialAccount, id: 'other' }, publishAt: new Date(NOW + 2 * HOUR).toISOString() });
    lastSaid()[1].undo!();
    await answered();
    const [words, options] = lastSaid();
    expect(words).toBe(NO_ANSWER);
    expect(options.tone).toBe('failed');
    expect(options.id).toBe(`move-${post.id}`);
    expect(options.action?.label).toBe('Try again');
    expect(undoFor(post.id)).not.toBeNull();
    options.action!.onClick();
    await answered();
    expect(changePostTime).toHaveBeenLastCalledWith(post.id, post.publishAt, { network: post.network, ifPublishAt: new Date(NOW + 2 * HOUR).toISOString(), ifSocialAccountId: post.socialAccount!.id }, 'owner');
    expect(lastSaid()[1].tone).toBe('worked');
    expect(undoFor(post.id)).toBeNull();
  });

  it('an Undo the API refuses (the post moved again elsewhere) says why and is no longer offered', async () => {
    const { changeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    await changeTimeWithUndo(post, NOW + 2 * HOUR, ZONE, 'owner');
    changePostTime.mockRejectedValueOnce(new ApiRefusal(409, 'This post was changed in another tab. Nothing was changed.'));
    readPost.mockResolvedValue(post);
    lastSaid()[1].undo!();
    await answered();
    expect(failureToast).toHaveBeenCalledWith('This post was changed in another tab. Nothing was changed.');
    expect(dismissed).toHaveBeenCalledWith(`move-${post.id}`);
    expect(undoFor(post.id)).toBeNull();
  });
});

describe('the answer to "Did it reach its network?"', () => {
  it('"It\'s there" marks it posted and names the network', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf({ state: 'checking' as Post['state'] });
    settlePost.mockResolvedValue({ ...post, state: 'posted' });
    await settleShown(post, true, 'LinkedIn', 'owner');
    expect(settlePost).toHaveBeenCalledWith(post.id, true, 'owner');
    expect(setOpenDraftPost).toHaveBeenCalledWith(post.draftId, expect.objectContaining({ state: 'posted' }));
    expect(say).toHaveBeenCalledWith('Marked as posted on LinkedIn.', { tone: 'worked' });
  });

  it('"It\'s not there" records the answer without claiming to know delivery', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf({ state: 'checking' as Post['state'] });
    settlePost.mockResolvedValue({ ...post, state: 'failed' });
    await settleShown(post, false, 'LinkedIn', 'owner');
    expect(say).toHaveBeenCalledWith('Recorded your answer. This post may still appear.', { tone: 'worked' });
  });

  it('uses the returned posted state when a late confirmation beats the absence answer', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf({ state: 'checking' });
    settlePost.mockResolvedValue({ ...post, state: 'posted' });
    await settleShown(post, false, 'LinkedIn', 'owner');
    expect(say).toHaveBeenCalledWith('Confirmed posted on LinkedIn.', { tone: 'worked' });
  });

  it.each([true, false])('reads the committed answer after the reply is lost (%s) without sending it again', async (posted) => {
    const { settleShown } = await import('./post-actions');
    const post = postOf({ state: 'checking' });
    const saved = { ...post, state: posted ? 'posted' : 'failed' };
    settlePost.mockRejectedValue(new Error('lost reply'));
    readPost.mockResolvedValue(saved);
    await settleShown(post, posted, 'Bluesky', 'owner');
    expect(settlePost).toHaveBeenCalledTimes(1);
    expect(readPost).toHaveBeenCalledWith(post.id, 'owner');
    expect(setOpenDraftPost).toHaveBeenCalledWith(post.draftId, saved);
    expect(say).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenCalledWith(expect.stringContaining("couldn't confirm"));
  });

  it('does not show a late check to a different owner', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf();
    settlePost.mockRejectedValue(new Error('lost reply'));
    const read = later<Post>();
    readPost.mockReturnValue(read.promise);
    const result = settleShown(post, true, 'Bluesky', 'owner');
    await answered();
    expect(readPost).toHaveBeenCalledTimes(1);
    m.signedIn = 'other';
    read.resolve(post);
    await result;
    expect(postChanged).not.toHaveBeenCalled();
    expect(failureToast).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  it('ignores an unrelated row on a follow-up read', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf();
    settlePost.mockRejectedValue(new Error('lost reply'));
    readPost.mockResolvedValue(postOf());
    await settleShown(post, false, 'Bluesky', 'owner');
    expect(postChanged).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenCalledTimes(1);
  });

  it('an answer not saved says so, in the API words when it gave some', async () => {
    const { settleShown } = await import('./post-actions');
    const post = postOf({ state: 'checking' as Post['state'] });
    settlePost.mockRejectedValueOnce(new Error('offline'));
    await settleShown(post, true, 'LinkedIn', 'owner');
    expect(failureToast).toHaveBeenLastCalledWith("Builtiz couldn't confirm your answer. Check the post before answering again.");
    settlePost.mockRejectedValueOnce(new ApiRefusal(409, 'This post was already marked. Nothing was changed.'));
    await settleShown(post, true, 'LinkedIn', 'owner');
    expect(failureToast).toHaveBeenLastCalledWith('This post was already marked. Nothing was changed.');
    expect(say).not.toHaveBeenCalled();
    expect(setOpenDraftPost).not.toHaveBeenCalled();
  });
});

describe('"Post as planned" on a post Builtiz paused', () => {
  const paused = () => postOf({ state: 'on_hold' as Post['state'], problem: 'posting_paused' as Post['problem'], restoreReview: 'shown-review' });

  it('requires a review before releasing a paused post', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    expect(await postAsPlannedShown({ ...paused(), restoreReview: undefined }, 'owner')).toBe(false);
    expect(postAsPlanned).not.toHaveBeenCalled();
    expect(readPost).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenLastCalledWith('Reload the page and check the post on its network before approving again.');
  });

  it('a stale review may refresh the screen but never retries the release with a new review', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    const post = paused();
    postAsPlanned.mockRejectedValueOnce(new ApiRefusal(409, 'Review the restored post again.'));
    readPost.mockResolvedValue({ ...post, restoreReview: 'new-review' });
    expect(await postAsPlannedShown(post, 'owner')).toBe(false);
    expect(postAsPlanned).toHaveBeenCalledExactlyOnceWith(post.id, 'shown-review', 'owner');
    expect(readPost).toHaveBeenCalledExactlyOnceWith(post.id, 'owner');
    expect(setOpenDraftPost).toHaveBeenCalledWith(post.draftId, expect.objectContaining({ restoreReview: 'new-review' }));
  });

  it('scheduled again, it says so and shows the post as it is now', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    const post = paused();
    postAsPlanned.mockResolvedValue({ ...post, state: 'scheduled', problem: null });
    expect(await postAsPlannedShown(post, 'owner')).toBe(true);
    expect(postAsPlanned).toHaveBeenCalledWith(post.id, 'shown-review', 'owner');
    expect(setOpenDraftPost).toHaveBeenCalledWith(post.draftId, expect.objectContaining({ state: 'scheduled' }));
    expect(say).toHaveBeenCalledWith('Scheduled as planned.', { tone: 'worked' });
  });

  it('on an account that is not connected, it says the post waits for the reconnect, and promises nothing after its time', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    const post = paused();
    postAsPlanned.mockResolvedValue({ ...post, problem: 'needs_reconnecting' });
    await postAsPlannedShown(post, 'owner');
    expect(say).toHaveBeenLastCalledWith('This post is on hold until you reconnect Bluesky. It posts at its time only if you reconnect before then.', { tone: 'worked' });
    postAsPlanned.mockResolvedValue({ ...post, problem: 'disconnected' });
    await postAsPlannedShown(post, 'owner');
    expect(say).toHaveBeenLastCalledWith('This post is on hold until you connect Bluesky again. It posts at its time only if you connect before then.', { tone: 'worked' });
  });

  it('refused (its time passed while the pane was open), it says why and shows the post as it is now, so the button goes', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    const post = paused();
    postAsPlanned.mockRejectedValueOnce(new ApiRefusal(409, "This post's time has passed. Nothing was scheduled. Pick a time and schedule it again."));
    readPost.mockResolvedValue({ ...post, lastError: 'read again' });
    expect(await postAsPlannedShown(post, 'owner')).toBe(false);
    expect(failureToast).toHaveBeenLastCalledWith("This post's time has passed. Nothing was scheduled. Pick a time and schedule it again.");
    expect(readPost).toHaveBeenCalledWith(post.id, 'owner');
    expect(setOpenDraftPost).toHaveBeenCalledWith(post.draftId, expect.objectContaining({ id: post.id }));
    expect(say).not.toHaveBeenCalled();
  });

  it('a missing reply and failed read do not rule out a schedule', async () => {
    const { postAsPlannedShown } = await import('./post-actions');
    postAsPlanned.mockRejectedValueOnce(new Error('offline'));
    readPost.mockRejectedValueOnce(new Error('offline'));
    expect(await postAsPlannedShown(paused(), 'owner')).toBe(false);
    expect(failureToast).toHaveBeenLastCalledWith("Builtiz couldn't confirm the schedule. Check the post before trying again.");
  });
});

describe('one account taken off a post', () => {
  const screenOf = (posts: Post[]) => {
    let list = posts;
    return {
      posts: () => list,
      setPosts: vi.fn((next: readonly Post[]) => {
        list = [...next];
      }),
      unchoose: vi.fn(),
      choose: vi.fn(),
    };
  };

  it('refused: a failure message, and the post and the choice stay as they were', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf();
    const screen = screenOf([post]);
    cancelPost.mockRejectedValue(new ApiRefusal(409, 'Builtiz is posting this now. Nothing was changed.'));
    expect(await takeAccountOff(post, 'Bluesky', 'owner', screen)).toBe(false);
    expect(failureToast).toHaveBeenCalledWith('Builtiz is posting this now. Nothing was changed.');
    expect(screen.setPosts).not.toHaveBeenCalled();
    expect(screen.unchoose).not.toHaveBeenCalled();
    expect(postRemoved).not.toHaveBeenCalled();
  });

  it('done: only that account comes off, with Undo that schedules it again and chooses it again', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf();
    const other = postOf({ draftId: post.draftId });
    const screen = screenOf([post, other]);
    cancelPost.mockResolvedValue({ draftId: post.draftId });
    expect(await takeAccountOff(post, 'Bluesky', 'owner', screen)).toBe(true);
    expect(postRemoved).toHaveBeenCalledWith(post.id, 'owner');
    expect(screen.posts()).toEqual([other]);
    expect(screen.unchoose).toHaveBeenCalledTimes(1);
    // Another account still has the post: the draft is not back in Drafts.
    expect(readDraft).not.toHaveBeenCalled();
    expect(lastSaid()[0]).toBe('This post will not go to Bluesky.');
    restorePost.mockResolvedValue(post);
    lastSaid()[1].undo!();
    await answered();
    expect(restorePost).toHaveBeenCalledWith(post.id, 'owner');
    expect(postChanged).toHaveBeenCalledWith(post, true, 'owner');
    expect(screen.posts().map((one) => one.id)).toEqual([other.id, post.id]);
    expect(screen.choose).toHaveBeenCalledTimes(1);
    expect(focusPost).toHaveBeenCalledWith(post.id);
  });

  it('its Undo that brings the post back past what the plan covers says it is on hold, and why', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf({ network: 'x' });
    const screen = screenOf([post, postOf({ draftId: post.draftId })]);
    cancelPost.mockResolvedValue({ draftId: post.draftId });
    expect(await takeAccountOff(post, 'X', 'owner', screen)).toBe(true);
    restorePost.mockResolvedValue({ ...post, state: 'on_hold', problem: 'needs_plan', planUntil: new Date(NOW + 20 * 24 * HOUR).toISOString() });
    lastSaid()[1].undo!();
    await answered();
    // No zone here to say a day in: the month is not named by its end.
    expect(lastSaid()[0]).toBe('On hold. Your plan does not cover this X post in its month. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.');
    expect(lastSaid()[1].tone).toBe('done');
    // Back and covered: nothing more is said.
    say.mockClear();
    const other = postOf({ network: 'x' });
    expect(await takeAccountOff(other, 'X', 'owner', screenOf([other]))).toBe(true);
    restorePost.mockResolvedValue(other);
    lastSaid()[1].undo!();
    await answered();
    expect(say).toHaveBeenCalledTimes(1);
  });

  it('the last account taken off: the post is a draft again, in Drafts', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf();
    const screen = screenOf([post]);
    cancelPost.mockResolvedValue({ draftId: post.draftId });
    readDraft.mockResolvedValue({ id: post.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [] });
    await takeAccountOff(post, 'Bluesky', 'owner', screen);
    await answered();
    expect(readDraft).toHaveBeenCalledWith(post.draftId, 'owner');
    expect(draftReturned).toHaveBeenCalledTimes(1);
  });

  it('a conflicting Undo rereads the replacement once, without repeating the write', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf();
    const screen = screenOf([post, postOf({ draftId: post.draftId })]);
    cancelPost.mockResolvedValue({ draftId: post.draftId });
    await takeAccountOff(post, 'Bluesky', 'owner', screen);
    const replacement = { ...post, id: 'replacement' };
    openDraftId.mockReturnValue(post.draftId);
    readDraft.mockResolvedValue({ id: post.draftId, posts: [replacement] });
    restorePost.mockRejectedValue(new ApiRefusal(409, 'Check the post.'));
    lastSaid()[1].undo!();
    await answered();
    expect(setOpenDraftPosts).toHaveBeenCalledWith(post.draftId, [replacement]);
    expect(restorePost).toHaveBeenCalledTimes(1);
    expect(failureToast).toHaveBeenCalledWith('Check the post.');
  });

  it('a lost Undo reply rereads the draft without another restore or guessing the selection', async () => {
    const { takeAccountOff } = await import('./post-actions');
    const post = postOf();
    const screen = screenOf([post, postOf({ draftId: post.draftId })]);
    cancelPost.mockResolvedValue({ draftId: post.draftId });
    await takeAccountOff(post, 'Bluesky', 'owner', screen);
    openDraftId.mockReturnValue(post.draftId);
    readDraft.mockResolvedValue({ id: post.draftId, posts: [post] });
    restorePost.mockRejectedValue(new Error('offline'));
    lastSaid()[1].undo!();
    await answered();
    expect(failureToast).toHaveBeenCalledWith(UNCONFIRMED_UNDO_MOVE);
    expect(restorePost).toHaveBeenCalledTimes(1);
    expect(setOpenDraftPosts).toHaveBeenCalledWith(post.draftId, [post]);
    expect(loadDrafts).toHaveBeenCalledWith(true);
    expect(screen.choose).not.toHaveBeenCalled();
  });
});

describe('Move to drafts for the whole post', () => {
  it('sends what was typed first, then moves every waiting account, with Undo that brings each back', async () => {
    const { moveWholeToDraftsWithUndo } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId });
    const posted = postOf({ draftId: first.draftId, state: 'posted', network: 'linkedin' });
    m.openPosts = [first, second, posted];
    cancelDraft.mockImplementation(async () => {
      m.order.push('cancel');
      return { draftId: first.draftId, canceled: [first.id, second.id], kept: [posted] };
    });
    expect(await moveWholeToDraftsWithUndo(first.draftId, 'owner')).toBe(true);
    expect(m.order).toEqual(['flush', 'cancel']);
    expect(postRemoved).toHaveBeenCalledWith(first.id, 'owner');
    expect(postRemoved).toHaveBeenCalledWith(second.id, 'owner');
    expect(removeOpenDraftPosts).toHaveBeenCalledWith(first.draftId, [first.id, second.id]);
    // One account kept its post: the draft is not back in Drafts.
    expect(readDraft).not.toHaveBeenCalled();
    expect(lastSaid()[0]).toMatch(/^Moved to drafts\. .+ already posted it, so its post was not moved\.$/);
    restorePost.mockImplementation(async (id: string) => (id === first.id ? first : second));
    lastSaid()[1].undo!();
    await answered();
    expect(restorePost).toHaveBeenCalledTimes(2);
    expect(postChanged).toHaveBeenCalledWith(first, true, 'owner');
    expect(postChanged).toHaveBeenCalledWith(second, true, 'owner');
    expect(focusPost).toHaveBeenCalledWith(first.id);
    expect(failureToast).not.toHaveBeenCalled();
  });

  it('its Undo that brings a post back past what the plan covers says it is on hold, once, and why', async () => {
    const { moveWholeToDraftsWithUndo } = await import('./post-actions');
    const first = postOf({ network: 'x' });
    const second = postOf({ draftId: first.draftId });
    m.openPosts = [first, second];
    cancelDraft.mockResolvedValue({ draftId: first.draftId, canceled: [first.id, second.id], kept: [] });
    readDraft.mockResolvedValue(null);
    expect(await moveWholeToDraftsWithUndo(first.draftId, 'owner')).toBe(true);
    const moved = lastSaid();
    // X on a plan with no X: no month comes from the API, so nothing is promised.
    restorePost.mockImplementation(async (id: string) => (id === first.id ? { ...first, state: 'on_hold', problem: 'needs_plan' } : second));
    say.mockClear();
    moved[1].undo!();
    await answered();
    expect(say).toHaveBeenCalledTimes(1);
    expect(lastSaid()[0]).toBe('On hold. Your plan does not cover this X post. Nothing was posted. Review Plan & billing or move it to drafts.');
  });

  it('"Unschedule" says so; with nothing kept, the draft is back in Drafts', async () => {
    const { moveWholeToDraftsWithUndo } = await import('./post-actions');
    const post = postOf();
    cancelDraft.mockResolvedValue({ draftId: post.draftId, canceled: [post.id], kept: [] });
    readDraft.mockResolvedValue({ id: post.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [] });
    await moveWholeToDraftsWithUndo(post.draftId, 'owner', 'unschedule');
    await answered();
    expect(lastSaid()[0]).toBe('Unscheduled.');
    expect(draftReturned).toHaveBeenCalledTimes(1);
  });

  it('an Undo that brings back only some accounts says which way to go', async () => {
    const { moveWholeToDraftsWithUndo } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId });
    cancelDraft.mockResolvedValue({ draftId: first.draftId, canceled: [first.id, second.id], kept: [first] });
    await moveWholeToDraftsWithUndo(first.draftId, 'owner');
    restorePost.mockImplementation(async (id: string) => {
      if (id === first.id) return first;
      throw new Error('offline');
    });
    openDraftId.mockReturnValue(first.draftId);
    readDraft.mockResolvedValue({ id: first.draftId, posts: [first, second] });
    lastSaid()[1].undo!();
    await answered();
    expect(postChanged).toHaveBeenCalledWith(first, true, 'owner');
    expect(setOpenDraftPosts).toHaveBeenCalledWith(first.draftId, [first, second]);
    expect(restorePost).toHaveBeenCalledTimes(2);
    expect(failureToast).toHaveBeenCalledWith(expect.stringContaining("couldn't confirm the undo"));
  });

  it('refused: a failure message, and nothing leaves the screen', async () => {
    const { moveWholeToDraftsWithUndo } = await import('./post-actions');
    cancelDraft.mockRejectedValue(new Error('offline'));
    expect(await moveWholeToDraftsWithUndo('d-x', 'owner')).toBe(false);
    expect(failureToast).toHaveBeenCalledWith(UNCONFIRMED_MOVE_TO_DRAFTS);
    expect(loadDrafts).toHaveBeenCalledWith(true);
    expect(postRemoved).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });
});

describe('Change time for the whole post', () => {
  it('moves every waiting account; one the API refused is put back and named', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const moves = postOf();
    const refused = postOf({ draftId: moves.draftId, network: 'linkedin' });
    const at = NOW + 2 * HOUR;
    changePostTime.mockImplementation(async (id: string, publishAt: string) => {
      if (id === refused.id) throw new ApiRefusal(409, 'This post is already posting. Nothing was changed.');
      return { ...moves, publishAt };
    });
    readPost.mockRejectedValue(new Error('offline'));
    expect(await changeWholeTimeWithUndo([moves, refused], at, ZONE, 'owner')).toBeNull();
    // The reread failed too, so it falls back to the old row.
    expect(postChanged).toHaveBeenCalledWith(expect.objectContaining({ id: refused.id, publishAt: new Date(at).toISOString() }), false, 'owner');
    expect(postChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: moves.id, publishAt: new Date(at).toISOString() }), false, 'owner');
    expect(postChanged).toHaveBeenCalledWith(expect.objectContaining({ id: refused.id, publishAt: refused.publishAt }), false, 'owner');
    // The refused post ends at its own time: the put-back comes after the show at the new time.
    const refusedCalls = postChanged.mock.calls.filter(([row]) => (row as Post).id === refused.id);
    expect((refusedCalls.at(-1)![0] as Post).publishAt).toBe(refused.publishAt);
    expect(lastSaid()[0]).toContain('LinkedIn was not moved. This post is already posting.');
    expect(undoFor(moves.id)).not.toBeNull();
    expect(undoFor(refused.id)).toBeNull();
  });

  it('rereads only the refused Calendar row and shows its current account and time', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId, network: 'linkedin' });
    const latest = { ...second, socialAccount: { ...second.socialAccount!, id: 'new-account' }, publishAt: new Date(NOW + 4 * HOUR).toISOString() };
    changePostTime.mockResolvedValueOnce({ ...first, publishAt: new Date(NOW + 2 * HOUR).toISOString() }).mockRejectedValueOnce(new ApiRefusal(409, 'Review the account.'));
    readPost.mockResolvedValue(latest);
    expect(await changeWholeTimeWithUndo([first, second], NOW + 2 * HOUR, ZONE, 'owner', 'moved')).toBeNull();
    expect(readPost).toHaveBeenCalledExactlyOnceWith(second.id, 'owner');
    const shown = postChanged.mock.calls.filter(([row]) => row.id === second.id);
    expect(shown.at(-1)).toEqual([expect.objectContaining({ socialAccount: latest.socialAccount, publishAt: latest.publishAt }), false, 'owner']);
    expect(undoFor(first.id)).not.toBeNull();
    expect(undoFor(second.id)).toBeNull();
  });

  it('removes a refused Calendar row when the post no longer exists', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    changePostTime.mockRejectedValue(new ApiRefusal(409, 'Review the account.'));
    readPost.mockRejectedValue(new ApiRefusal(404, 'Not found.'));
    expect(await changeWholeTimeWithUndo([post], NOW + 2 * HOUR, ZONE, 'owner')).toBe('Review the account.');
    expect(postRemoved).toHaveBeenCalledExactlyOnceWith(post.id, 'owner');
    expect(postChanged).toHaveBeenCalledOnce();
  });

  it('keeps the move guard through the reread and never shows its result to a new owner', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const reread = later<Post>();
    changePostTime.mockRejectedValue(new ApiRefusal(409, 'Review the account.'));
    readPost.mockReturnValue(reread.promise);
    const moving = changeWholeTimeWithUndo([post], NOW + 2 * HOUR, ZONE, 'owner');
    await answered();
    expect(readPost).toHaveBeenCalledExactlyOnceWith(post.id, 'owner');
    expect(await changeWholeTimeWithUndo([post], NOW + 3 * HOUR, ZONE, 'owner')).toBe(STILL_MOVING);
    m.signedIn = 'someone-else';
    reread.resolve(post);
    expect(await moving).toBeNull();
    expect(postChanged).toHaveBeenCalledOnce();
    expect(postRemoved).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
    expect(undoFor(post.id)).toBeNull();
  });

  it('names each restored time when Undo returns two accounts to different schedules', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId, network: 'linkedin', publishAt: new Date(NOW + 2 * HOUR).toISOString() });
    const at = NOW + 3 * HOUR;
    const publishAt = new Date(at).toISOString();
    changePostTime.mockResolvedValueOnce({ ...first, publishAt }).mockResolvedValueOnce({ ...second, publishAt })
      .mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    await changeWholeTimeWithUndo([first, second], at, ZONE, 'owner');
    lastSaid()[1].undo!();
    await answered();
    expect(lastSaid()[0]).toBe([first, second].map((post) => scheduledSentence(post, ZONE, NOW)).join(' '));
  });

  it('rereads only the refused part of a grouped Undo and leaves a newer time intact', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId, network: 'linkedin' });
    const latest = { ...second, publishAt: new Date(NOW + 4 * HOUR).toISOString() };
    const at = NOW + 2 * HOUR;
    const publishAt = new Date(at).toISOString();
    changePostTime
      .mockResolvedValueOnce({ ...first, publishAt })
      .mockResolvedValueOnce({ ...second, publishAt })
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new ApiRefusal(409, 'Review the time.'));
    readPost.mockResolvedValue(latest);
    await changeWholeTimeWithUndo([first, second], at, ZONE, 'owner');
    postChanged.mockClear();
    lastSaid()[1].undo!();
    await answered();
    expect(readPost).toHaveBeenCalledExactlyOnceWith(second.id, 'owner');
    expect(postChanged).toHaveBeenCalledWith(expect.objectContaining({ id: second.id, publishAt: latest.publishAt }), false, 'owner');
    expect(postChanged).toHaveBeenCalledWith(first, false, 'owner');
    expect(postChanged).toHaveBeenCalledTimes(2);
    expect(undoFor(first.id)).toBeNull();
    expect(undoFor(second.id)).toBeNull();
  });

  it('one move at a time: a second while the first is on its way is not sent', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const answer = later<Post>();
    changePostTime.mockReturnValue(answer.promise);
    const first = changeWholeTimeWithUndo([post], NOW + 2 * HOUR, ZONE, 'owner');
    expect(await changeWholeTimeWithUndo([post], NOW + 3 * HOUR, ZONE, 'owner')).toBe(STILL_MOVING);
    answer.resolve({ ...post, publishAt: new Date(NOW + 2 * HOUR).toISOString() });
    expect(await first).toBeNull();
    expect(changePostTime).toHaveBeenCalledTimes(1);
  });

  it('Undo moves each post back, only from the time this move put it at', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const movedTo = new Date(NOW + 2 * HOUR).toISOString();
    changePostTime.mockImplementation(async (id: string, publishAt: string) => ({ ...post, id, publishAt }));
    await changeWholeTimeWithUndo([post], NOW + 2 * HOUR, ZONE, 'owner');
    lastSaid()[1].undo!();
    await answered();
    expect(changePostTime).toHaveBeenLastCalledWith(post.id, post.publishAt, { network: post.network, ifPublishAt: movedTo, ifSocialAccountId: post.socialAccount!.id }, 'owner');
    expect(dismissed).toHaveBeenCalledWith(`move-${post.id}`);
    expect(lastSaid()[1].tone).toBe('worked');
    expect(undoFor(post.id)).toBeNull();
  });

  it('nothing moved: answers the API sentence for the fields, and offers no Undo', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    changePostTime.mockRejectedValue(new ApiRefusal(409, 'This post is already posting. Nothing was changed.'));
    expect(await changeWholeTimeWithUndo([post], NOW + 2 * HOUR, ZONE, 'owner')).toBe('This post is already posting. Nothing was changed.');
    expect(postChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: post.id, publishAt: post.publishAt }), false, 'owner');
    expect(say).not.toHaveBeenCalled();
  });

  it('none of its accounts can take a new time: says why by what the post is, with a next step where there is one, and sends nothing', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const at = NOW + 2 * HOUR;
    expect(await changeWholeTimeWithUndo([postOf({ state: 'failed' })], at, ZONE, 'owner')).toBe("This post failed, so its time can't change. Nothing was changed. Open the post to see what you can do.");
    expect(await changeWholeTimeWithUndo([postOf({ state: 'on_hold', problem: 'needs_reconnecting' })], at, ZONE, 'owner')).toBe("This post is on hold, so its time can't change now. Nothing was changed. Open the post to see what it needs.");
    // On hold for the plan with no month from the API (a plan with no X): a new time would not be covered either.
    expect(await changeWholeTimeWithUndo([postOf({ state: 'on_hold', problem: 'needs_plan', network: 'x' })], at, ZONE, 'owner')).toBe("This post is on hold, so its time can't change now. Nothing was changed. Open the post to see what it needs.");
    expect(await changeWholeTimeWithUndo([postOf({ state: 'posted' }), postOf({ state: 'posting' })], at, ZONE, 'owner')).toBe('Builtiz is posting this post or has posted it, so its time can no longer change. Nothing was changed.');
    expect(await changeWholeTimeWithUndo([postOf({ state: 'posted' }), postOf({ state: 'failed' })], at, ZONE, 'owner')).toBe("This post's time can no longer change. Nothing was changed. Open the post to see each account.");
    expect(changePostTime).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  it('a post on hold for the plan ahead of its time, with its month from the API, can take a new time', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf({ state: 'on_hold', problem: 'needs_plan', network: 'x', planUntil: new Date(NOW + 20 * 24 * HOUR).toISOString() });
    changePostTime.mockImplementation(async (_id: string, publishAt: string) => ({ ...post, state: 'scheduled', problem: null, publishAt }));
    expect(await changeWholeTimeWithUndo([post], NOW + 30 * 24 * HOUR, ZONE, 'owner')).toBeNull();
    expect(changePostTime).toHaveBeenCalledTimes(1);
  });

  it('a time that has passed is refused before anything is sent, and nothing is shown at that time', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    expect(await changeWholeTimeWithUndo([post], NOW - HOUR, ZONE, 'owner')).toBe(TIME_PASSED);
    expect(changePostTime).not.toHaveBeenCalled();
    // The lists and the Calendar keep the post at its own time: it never moves on screen to a time that was refused.
    expect(postChanged).not.toHaveBeenCalled();
  });

  it('a time too soon or too far ahead is refused the same way, with nothing shown at it', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    expect(await changeWholeTimeWithUndo([post], NOW + 60_000, ZONE, 'owner')).toBe(TIME_TOO_SOON);
    expect(await changeWholeTimeWithUndo([post], NOW + 3 * 366 * 24 * HOUR, ZONE, 'owner')).toBe(TOO_FAR);
    expect(changePostTime).not.toHaveBeenCalled();
    expect(postChanged).not.toHaveBeenCalled();
  });

  it('when nothing moved and nothing was named as refused, every waiting post is shown at its own time again', async () => {
    const { changeWholeTimeWithUndo } = await import('./post-actions');
    const post = postOf();
    const at = NOW + 2 * HOUR;
    // The clock passes the line between the first check and the second: the second refuses, after the show.
    let calls = 0;
    const realNow = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => (++calls > 1 ? at : realNow()));
    expect(await changeWholeTimeWithUndo([post], at, ZONE, 'owner')).toBe(TIME_PASSED);
    vi.mocked(Date.now).mockRestore();
    expect(postChanged).toHaveBeenLastCalledWith(expect.objectContaining({ id: post.id, publishAt: post.publishAt }), false, 'owner');
  });
});

describe('the "now on hold" message for other posts a change left waiting for the plan', () => {
  const HELD = { state: 'on_hold', problem: 'needs_plan', network: 'x', planUntil: new Date(NOW + 20 * 24 * HOUR).toISOString(), scheduledBy: null, socialAccount: null } as const;
  /** A change's answer arrives through the API module, as every screen's does: here Schedule, with the API answering. */
  async function answerNames(alsoChanged: Post[], owner = 'owner') {
    await import('./post-actions');
    const { schedulePost } = await import('./posts-api');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ posts: [], alsoChanged }), { status: 201, headers: { 'content-type': 'application/json' } })));
    await schedulePost('d0', { revision: 1, publishAt: new Date(NOW + HOUR).toISOString(), socialAccountIds: [] } as never, owner);
  }
  beforeEach(() => staying.clear());

  it('offers one button: the post when it names one, the Scheduled list when it counts several', async () => {
    const { whenAskedToGo } = await import('./go-to');
    const went: string[] = [];
    const stop = whenAskedToGo((path) => went.push(path));
    const one = postOf(HELD);
    await answerNames([one]);
    expect(lastSaid()[1].action?.label).toBe('Open post');
    lastSaid()[1].action!.onClick();
    await answerNames([one, { ...postOf(HELD), id: 'p-second', draftId: 'd-second' }]);
    expect(lastSaid()[1].action?.label).toBe('Open Scheduled');
    lastSaid()[1].action!.onClick();
    expect(went).toEqual([`/drafts/${one.draftId}`, '/?view=scheduled']);
    stop();
  });

  it('is said for the post, stays until closed, and closes when the person then moves that very post', async () => {
    const post = postOf(HELD);
    await answerNames([post]);
    expect(lastSaid()[0]).toMatch(/^Your X post for .+ is now on hold\. Your plan does not cover it in the month ending .+\. Builtiz posts it at its time if your plan covers it by then\. You can change its time, or move it to drafts\.$/);
    expect(lastSaid()[1]).toMatchObject({ id: 'also-held', tone: 'news', duration: Number.POSITIVE_INFINITY });
    expect(postChanged).toHaveBeenCalledWith(post, false, 'owner');
    expect(dismissed).not.toHaveBeenCalledWith('also-held');
    // Their own move of it: still on hold at its new time, which its own message says. This one no longer names it.
    const { postsSeen } = await import('./posts-seen');
    postsSeen([{ ...post, publishAt: new Date(NOW + 3 * HOUR).toISOString() }] as never);
    expect(dismissed).toHaveBeenCalledWith('also-held');
  });

  it("another account's change never names the last account's posts: its message closes, and the new one names only its own", async () => {
    await answerNames([postOf(HELD)]);
    m.signedIn = 'other';
    await answerNames([postOf(HELD)], 'other');
    expect(dismissed).toHaveBeenCalledWith('also-held');
    expect(lastSaid()[0]).toMatch(/^Your X post for .+ is now on hold\./);
    // Back to the first account for the tests after this one.
    m.signedIn = 'owner';
    await answerNames([{ ...postOf(HELD), state: 'scheduled', problem: null } as unknown as Post]);
  });

  it('stays, for the post still on hold, when one of two is sent back to waiting; closes with the last', async () => {
    const [one, two] = [postOf(HELD), postOf(HELD)];
    await answerNames([one, two]);
    expect(lastSaid()[0]).toMatch(/^2 other posts are now on hold\./);
    await answerNames([{ ...one, state: 'scheduled', problem: null } as unknown as Post]);
    expect(dismissed).not.toHaveBeenCalledWith('also-held');
    expect(lastSaid()[0]).toMatch(/^Your X post for .+ is now on hold\./);
    const { postGone } = await import('./posts-seen');
    postGone(two.id);
    expect(dismissed).toHaveBeenCalledWith('also-held');
  });
});

describe('"Cancel post" while posts are about to be posted', () => {
  it('takes their message away, moves each to drafts, and answers true once all are back', async () => {
    const { undoAllAboutToPost, postingSoonAll, postNowMessageShown } = await import('./post-actions');
    const first = postOf({ publishAt: new Date(NOW + 15_000).toISOString() });
    const second = postOf({ draftId: first.draftId, publishAt: new Date(NOW + 16_000).toISOString() });
    postingSoonAll([first, second], [first, second], 'owner');
    expect(postNowMessageShown(first.id)).toBe(true);
    const messageId = lastSaid()[1].id;
    cancelPost.mockImplementation(async () => ({ draftId: first.draftId }));
    readDraft.mockResolvedValue({ id: first.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [] });
    expect(await undoAllAboutToPost([first, second], 'owner', 'Canceled. Nothing was posted.')).toBe(true);
    expect(dismissed).toHaveBeenCalledWith(messageId);
    expect(postNowMessageShown(first.id)).toBe(false);
    expect(cancelPost).toHaveBeenCalledTimes(2);
    expect(draftReturned).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenLastCalledWith('Canceled. Nothing was posted.', { tone: 'worked' });
  });

  it('uses only the time remaining before the earliest saved posting time', async () => {
    const { postingSoonAll, postNowMessageShown } = await import('./post-actions');
    const first = postOf({ publishAt: new Date(NOW + 12_000).toISOString() });
    const second = postOf({ draftId: first.draftId, publishAt: new Date(NOW + 13_000).toISOString() });
    postingSoonAll([first, second], [first, second], 'owner');
    expect(lastSaid()[0]).toContain('in 12 seconds.');
    expect(lastSaid()[1]).toMatchObject({ duration: 12_000 });
    const { id, undo, undoExpiry } = lastSaid()[1];
    expect(undoExpiry).toMatchObject({ at: NOW + 12_000, words: 'Checking whether each update was posted.' });
    await vi.advanceTimersByTimeAsync(11_999);
    expect(postNowMessageShown(first.id)).toBe(true);
    expect(dismissed).not.toHaveBeenCalledWith(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(postNowMessageShown(first.id)).toBe(false);
    expect(postNowMessageShown(second.id)).toBe(false);
    undoExpiry?.onExpire?.();
    expect(dismissed).not.toHaveBeenCalledWith(id);
    undo?.();
    expect(cancelPost).not.toHaveBeenCalled();
  });

  it('keeps Write another and both held and left-out guidance with less than a second to post', async () => {
    const { postingSoonAll, postNowMessageShown } = await import('./post-actions');
    const going = postOf({ publishAt: new Date(NOW + 100).toISOString() });
    const held = postOf({ draftId: going.draftId, network: 'linkedin', state: 'on_hold', problem: 'needs_reconnecting' });
    const writeAnother = vi.fn();
    postingSoonAll([going, held], [going, held], 'owner', { writeAnother, left: [{ reason: 'X is full today.' }] });
    const [words, options] = lastSaid();
    expect(words).toContain('1 second.');
    expect(options.undoExpiry?.words).toBe('Checking whether each update was posted. The LinkedIn post is on hold until you reconnect. X is full today.');
    expect(options.action?.onClick).toBe(writeAnother);
    await vi.advanceTimersByTimeAsync(100);
    options.undoExpiry?.onExpire?.();
    expect(postNowMessageShown(going.id)).toBe(false);
    expect(dismissed).not.toHaveBeenCalledWith(options.id);
    options.action?.onClick();
    expect(writeAnother).toHaveBeenCalledOnce();
  });

  it('does not let an older expiry remove the binding for a newer message about the same post', async () => {
    const { postingSoonAll, postNowMessageShown } = await import('./post-actions');
    const post = postOf({ publishAt: new Date(NOW + 100).toISOString() });
    postingSoonAll([post], [post], 'owner');
    const older = lastSaid()[1];
    const newer = { ...post, publishAt: new Date(NOW + 15_000).toISOString() };
    postingSoonAll([newer], [newer], 'owner');
    expect(postNowMessageShown(post.id)).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    older.undoExpiry?.onExpire?.();
    expect(postNowMessageShown(post.id)).toBe(true);
    expect(dismissed).not.toHaveBeenCalledWith(older.id);
  });

  it('checks the result without offering Undo when the saved posting time has passed', async () => {
    const { postingSoonAll, postNowMessageShown } = await import('./post-actions');
    const first = postOf({ publishAt: new Date(NOW - 1_000).toISOString() });
    postingSoonAll([first], [first], 'owner');
    expect(lastSaid()[0]).toContain('Checking');
    expect(lastSaid()[1].undo).toBeUndefined();
    expect(postNowMessageShown(first.id)).toBe(false);
  });

  it('pressed twice, sends each cancel once', async () => {
    const { undoAllAboutToPost } = await import('./post-actions');
    const post = postOf();
    const cancel = later<{ draftId: string }>();
    cancelPost.mockReturnValue(cancel.promise);
    readDraft.mockResolvedValue({ id: post.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [] });
    const first = undoAllAboutToPost([post], 'owner');
    // The second press finds the post already on its way back: nothing is sent, and it does not say done.
    expect(await undoAllAboutToPost([post], 'owner')).toBe(false);
    cancel.resolve({ draftId: post.draftId });
    expect(await first).toBe(true);
    expect(cancelPost).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenLastCalledWith(NOT_POSTED_IN_DRAFTS, { tone: 'worked' });
  });

  it('one already gone out: answers false and says not every account could be undone', async () => {
    const { undoAllAboutToPost } = await import('./post-actions');
    const first = postOf();
    const second = postOf({ draftId: first.draftId });
    cancelPost.mockImplementation(async (id: string) => {
      if (id === second.id) throw new ApiRefusal(409, 'Builtiz is posting this now. Nothing was changed.');
      return { draftId: first.draftId };
    });
    readDraft.mockResolvedValue({ id: first.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [second] });
    expect(await undoAllAboutToPost([first, second], 'owner')).toBe(false);
    expect(postRemoved).toHaveBeenCalledWith(first.id, 'owner');
    expect(postRemoved).not.toHaveBeenCalledWith(second.id, 'owner');
    // The draft still has a post: it is not back in Drafts.
    expect(draftReturned).not.toHaveBeenCalled();
    expect(failureToast).toHaveBeenCalledWith(UNDO_NOT_EVERY_ACCOUNT);
  });

  it('every one already gone out: answers false with the API sentence', async () => {
    const { undoAllAboutToPost } = await import('./post-actions');
    const post = postOf();
    cancelPost.mockRejectedValue(new ApiRefusal(409, 'Builtiz is posting this now. Nothing was changed.'));
    readDraft.mockResolvedValue({ id: post.draftId, title: '', text: 'Hello', updatedAt: new Date(NOW).toISOString(), posts: [post] });
    expect(await undoAllAboutToPost([post], 'owner')).toBe(false);
    expect(failureToast).toHaveBeenCalledWith('Builtiz is posting this now. Nothing was changed.');
  });

  it('after another account signed in, sends nothing and answers false', async () => {
    const { undoAllAboutToPost } = await import('./post-actions');
    const post = postOf();
    m.signedIn = 'someone-else';
    expect(await undoAllAboutToPost([post], 'owner')).toBe(false);
    expect(cancelPost).not.toHaveBeenCalled();
    expect(postRemoved).not.toHaveBeenCalled();
  });
});

it('sends both changes with the original review when a deferred update conflicts', async () => {
  const { offerWholeUpdateAfterLeaving } = await import('./post-actions');
  const reviewed = [{ postId: 'post', socialAccountId: 'first' }];
  const time = { at: NOW + HOUR, posts: [{ id: 'post', review: { network: 'bluesky' as const, ifPublishAt: new Date(NOW + 2 * HOUR).toISOString(), ifSocialAccountId: 'first' } }] };
  offerWholeUpdateAfterLeaving({ draftId: 'd', revision: 7, reviewed, time }, ZONE, 'owner');
  m.openPosts = [postOf({ id: 'post', draftId: 'd' })];
  updateAndMoveDraftPosts.mockRejectedValue(new ApiRefusal(409, 'Review the accounts again.'));
  lastSaid()[1].action!.onClick();
  await answered();
  expect(updateAndMoveDraftPosts).toHaveBeenCalledExactlyOnceWith('d', 7, new Date(time.at).toISOString(), [
    { ...reviewed[0], ifPublishAt: time.posts[0]!.review.ifPublishAt },
  ], 'owner');
  expect(updateDraftPosts).not.toHaveBeenCalled();
  expect(changePostTime).not.toHaveBeenCalled();
  expect(failureToast).toHaveBeenCalledWith('Review the accounts again.');
});

it.each(['linkedin', 'bluesky'] as const)('reports partial success when a deferred time change fails on a second %s account', async (network) => {
  const { offerWholeUpdateAfterLeaving } = await import('./post-actions');
  const first = postOf();
  const second = postOf({ draftId: first.draftId, network });
  const at = NOW + 2 * HOUR;
  const moved = { ...first, publishAt: new Date(at).toISOString() };
  const posts = [first, second].map((post) => ({ id: post.id, review: reviewTime(post) }));
  const reviewed = posts.map(({ id, review }) => ({ postId: id, socialAccountId: review.ifSocialAccountId }));
  offerWholeUpdateAfterLeaving({ draftId: first.draftId, revision: null, reviewed, time: { at, posts } }, ZONE, 'owner');
  changePostTime.mockResolvedValueOnce(moved).mockRejectedValueOnce(new ApiRefusal(409, 'The post was not changed.'));
  lastSaid()[1].action!.onClick();
  await answered();
  expect(postChanged).toHaveBeenCalledWith(moved, false, 'owner');
  expect(failureToast).toHaveBeenCalledWith(expect.stringContaining('1 of 2'));
  expect(failureToast).toHaveBeenCalledWith(expect.stringContaining(network === 'linkedin' ? 'LinkedIn' : 'Calendar'));
  expect(failureToast).not.toHaveBeenCalledWith(expect.stringContaining('not changed'));
});

it('keeps an unconfirmed time change out of a new session after leaving', async () => {
  const { offerWholeUpdateAfterLeaving } = await import('./post-actions');
  const post = postOf();
  const response = later<Post>();
  const review = reviewTime(post);
  const time = { at: NOW + 2 * HOUR, posts: [{ id: post.id, review }] };
  const reviewed = [{ postId: post.id, socialAccountId: review.ifSocialAccountId }];
  changePostTime.mockReturnValueOnce(response.promise);
  offerWholeUpdateAfterLeaving({ draftId: post.draftId, revision: null, reviewed, time }, ZONE, 'owner');
  lastSaid()[1].action!.onClick();
  expect(changePostTime).toHaveBeenCalledOnce();
  m.signedIn = 'someone-else';
  response.reject(new ApiRefusal(0, null));
  await answered();
  expect(failureToast).not.toHaveBeenCalled();
  expect(postChanged).not.toHaveBeenCalled();
  expect(say).toHaveBeenCalledOnce();
});

it('a time-only offer keeps the reviewed destination after leaving, including when a different account is now open', async () => {
  const { offerWholeUpdateAfterLeaving } = await import('./post-actions');
  const review = { network: 'bluesky' as const, ifPublishAt: new Date(NOW + 2 * HOUR).toISOString(), ifSocialAccountId: 'first' };
  const time = { at: NOW + HOUR, posts: [{ id: 'post', review }] };
  offerWholeUpdateAfterLeaving({ draftId: 'd', revision: null, reviewed: [{ postId: 'post', socialAccountId: 'first' }], time }, ZONE, 'owner');
  m.openPosts = [postOf({ id: 'post', draftId: 'd' })];
  changePostTime.mockRejectedValue(new ApiRefusal(409, 'Review the accounts again.'));
  lastSaid()[1].action!.onClick();
  await answered();
  expect(updateDraftPosts).not.toHaveBeenCalled();
  expect(changePostTime).toHaveBeenCalledExactlyOnceWith('post', new Date(time.at).toISOString(), review, 'owner');
  expect(failureToast).toHaveBeenCalledWith('Review the accounts again.');
});

it('updates text and time together and keeps the new text when undoing the time', async () => {
  const { reviewScheduled } = await import('./post-rows');
  const { updateWholeShown } = await import('./post-actions');
  const original = postOf();
  const at = NOW + 2 * HOUR;
  const changed = { ...original, text: 'New words', publishAt: new Date(at).toISOString() };
  const snapshot = vi.fn(() => ({ id: original.draftId, posts: [original], revision: 7, saveState: 'saved' } as const));
  const saver = { snapshot: snapshot as unknown as Parameters<typeof updateWholeShown>[0]['snapshot'], flush: vi.fn() };
  updateAndMoveDraftPosts.mockResolvedValue({ updated: [changed], kept: [] });
  expect(await updateWholeShown(saver, reviewScheduled(original.draftId, [original]), ZONE, 'owner', at)).toBeNull();
  expect(updateDraftPosts).not.toHaveBeenCalled();
  expect(changePostTime).not.toHaveBeenCalled();
  expect(lastSaid()[0]).toContain('Undo restores the previous time and keeps your edits.');
  changePostTime.mockResolvedValue({ ...changed, publishAt: original.publishAt });
  lastSaid()[1].undo!();
  await answered();
  expect(changePostTime).toHaveBeenCalledExactlyOnceWith(original.id, original.publishAt, {
    network: original.network, ifPublishAt: changed.publishAt, ifSocialAccountId: original.socialAccount!.id,
  }, 'owner');
});

it.each([
  ['loses its response', 0],
  ['receives an unconfirmed success receipt', 502],
] as const)('asks the person to check the post when a content-only update %s', async (_, status) => {
  const { reviewScheduled } = await import('./post-rows');
  const { updateWholeShown } = await import('./post-actions');
  const post = postOf();
  const snapshot = vi.fn(() => ({ id: post.draftId, posts: [post], revision: 7, saveState: 'saved' } as const));
  const saver = { snapshot: snapshot as unknown as Parameters<typeof updateWholeShown>[0]['snapshot'], flush: vi.fn() };
  const review = reviewScheduled(post.draftId, [post]);
  updateDraftPosts.mockRejectedValue(new ApiRefusal(status, null));

  expect(await updateWholeShown(saver, review, ZONE, 'owner')).toBe("Builtiz couldn't confirm the update. Open the post to check its text and time.");
  expect(updateDraftPosts).toHaveBeenCalledExactlyOnceWith(post.draftId, 7, review.reviewed, 'owner');
  expect(postChanged).not.toHaveBeenCalled();
});

it.each([
  ['loses its response', 0],
  ['receives an unconfirmed success receipt', 502],
] as const)('asks the person to check the post when a deferred content-only update %s', async (_, status) => {
  const { offerWholeUpdateAfterLeaving } = await import('./post-actions');
  const post = postOf();
  const reviewed = [{ postId: post.id, socialAccountId: post.socialAccount!.id }];
  updateDraftPosts.mockRejectedValue(new ApiRefusal(status, null));
  offerWholeUpdateAfterLeaving({ draftId: post.draftId, revision: 7, reviewed, time: null }, ZONE, 'owner');
  lastSaid()[1].action!.onClick();
  await answered();

  expect(failureToast).toHaveBeenCalledWith("Builtiz couldn't confirm the update. Open the post to check its text and time.");
  expect(updateDraftPosts).toHaveBeenCalledExactlyOnceWith(post.draftId, 7, reviewed, 'owner');
  expect(postChanged).not.toHaveBeenCalled();
});

it('does not assume failure or fall back after an unanswered combined request', async () => {
  const { reviewScheduled } = await import('./post-rows');
  const { updateWholeShown } = await import('./post-actions');
  const post = postOf();
  const snapshot = vi.fn(() => ({ id: post.draftId, posts: [post], revision: 7, saveState: 'saved' } as const));
  const saver = { snapshot: snapshot as unknown as Parameters<typeof updateWholeShown>[0]['snapshot'], flush: vi.fn() };
  updateAndMoveDraftPosts.mockRejectedValue(new ApiRefusal(0, null));
  expect(await updateWholeShown(saver, reviewScheduled(post.draftId, [post]), ZONE, 'owner', NOW + 2 * HOUR)).toContain("couldn't confirm the update");
  expect(updateDraftPosts).not.toHaveBeenCalled();
  expect(changePostTime).not.toHaveBeenCalled();
});
