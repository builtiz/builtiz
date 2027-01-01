'use client';

import type { Post, PostCounts, PostState, PostSummary, PostView } from '@builtiz/contracts';
import { useSyncExternalStore } from 'react';
import { currentAccount } from './current-account';
import { isTurnedOff } from './drafts-api';
import { excerptOf } from './drafts-store';
import { calendarPostChanged, calendarPostRemoved, calendarPostSaved } from './calendar-store';
import { listPosts, readPostCounts } from './posts-api';
import { DUE_SOON_MS, needsWatching, POLL_MS } from './post-watch';
import { postGone, postsSeen } from './posts-seen';

/** Said over a list or a Calendar range whose last read failed: what is shown may be old. One sentence for both. */
export const OUT_OF_DATE = "Builtiz couldn't check these posts. They may be out of date.";

/**
 * The one list of Scheduled posts, of Posted posts and of Failed posts in the browser, like the drafts list
 * (drafts-store.ts): a change made here (Schedule, Change time, Move to drafts, Update post) changes the one
 * row, with no request. The Scheduled list is read again only while something in it is about to change by
 * itself: a post due within 5 minutes, or one Posting now or Checking. Then its first page is read every 15
 * seconds, never faster, and the reading stops when nothing is due.
 */
export interface PostList {
  status: 'idle' | 'loading' | 'ready' | 'failed' | 'turned_off';
  posts: PostSummary[];
  total: number | null;
  next: string | null;
  loadingMore: boolean;
  moreFailed: boolean;
  /** True when the last quiet read failed: the rows shown are the last ones known. */
  stale: boolean;
}

export interface PostsState {
  scheduled: PostList;
  posted: PostList;
  /** Every failed post, newest first, whatever its date: the Calendar's failed line and List's Failed section. */
  failed: PostList;
  /** The time used for "Today" and for the groups. Moves while the list is open. */
  now: number;
  /** The words in Write's search field while a list of posts is shown: every list of posts is read with them. */
  search: string;
  /** How many posts each list holds, whatever the search: read once, then kept right as posts change here. Null until read. */
  counts: PostCounts | null;
}

export { DUE_SOON_MS, needsWatching, POLL_MS };
const TICK_MS = 30_000;

const empty = (): PostList => ({ status: 'idle', posts: [], total: null, next: null, loadingMore: false, moreFailed: false, stale: false });
const VIEWS: readonly PostView[] = ['scheduled', 'posted', 'failed'];
const SEARCH_AFTER_MS = 200;
const start = (): PostsState => ({ scheduled: empty(), posted: empty(), failed: empty(), now: Date.now(), search: '', counts: null });
let state: PostsState = start();
const SERVER_STATE = state;
const listeners: Record<PostView, Set<() => void>> = { scheduled: new Set(), posted: new Set(), failed: new Set() };
const asked: Record<PostView, number> = { scheduled: 0, posted: 0, failed: 0 };
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
const countListeners = new Set<() => void>();
let countsAsked = 0;
let ticker: ReturnType<typeof setInterval> | undefined;
const checking = new Map<string | null, number>();
const invalidated = new Set<PostView>();
const timeIsUnconfirmed = () => (checking.get(currentAccount()) ?? 0) > 0;

function tell(): void {
  for (const group of Object.values(listeners)) for (const listener of group) listener();
  for (const listener of countListeners) listener();
}

function set(view: PostView | null, change: Partial<PostList> = {}, now = Date.now()): void {
  state = view ? { ...state, [view]: { ...state[view], ...change }, now } : { ...state, now };
  tell();
  planPoll();
}

/** The order of a list: Scheduled soonest first, Posted and Failed newest first; the id breaks a tie, as the API's does. */
export function comesBefore(view: PostView, a: Pick<PostSummary, 'publishAt' | 'id'>, b: Pick<PostSummary, 'publishAt' | 'id'>): boolean {
  const [x, y] = [Date.parse(a.publishAt), Date.parse(b.publishAt)];
  if (x !== y) return view === 'scheduled' ? x < y : x > y;
  return view === 'scheduled' ? a.id < b.id : a.id > b.id;
}

/**
 * Puts one row in its place, or takes it out (`row` null). A row that sorts after the last one shown, while more
 * pages follow, is not added: it belongs to a page not read yet, and appears when that page is.
 */
export function placeRow(list: PostList, view: PostView, id: string, row: PostSummary | null): PostSummary[] {
  const rest = list.posts.filter((post) => post.id !== id);
  if (!row) return rest;
  const last = rest.at(-1);
  if (list.next !== null && last && comesBefore(view, last, row)) return rest;
  const index = rest.findIndex((post) => comesBefore(view, row, post));
  return index === -1 ? [...rest, row] : [...rest.slice(0, index), row, ...rest.slice(index)];
}

/**
 * The first page, read again, joined with the rows already shown: the page replaces what it covers, and the
 * rows of later pages already read stay below it.
 */
export function mergeFirstPage(list: PostList, view: PostView, page: { posts: PostSummary[]; total: number; next: string | null }): Pick<PostList, 'posts' | 'total' | 'next'> {
  const last = page.posts.at(-1);
  if (page.next === null || !last) return { posts: page.posts, total: page.total, next: page.next };
  const ids = new Set(page.posts.map((post) => post.id));
  const below = list.posts.filter((post) => !ids.has(post.id) && comesBefore(view, last, post));
  // With later pages already shown, the mark for the next one is still the old one.
  return { posts: [...page.posts, ...below], total: page.total, next: below.length > 0 ? list.next : page.next };
}

/** A post as a row of a list. */
export function rowOf(post: Post | PostSummary): PostSummary {
  const { id, draftId, title, state: postState, publishAt, postedAt, network, socialAccount, url, problem, changed, scheduledBy, planUntil, earlierMayPost, waitingForDelivery, rescheduledFor } = post;
  const excerpt = 'excerpt' in post ? post.excerpt : excerptOf(post.text);
  return {
    id, draftId, title, excerpt, state: postState, publishAt, postedAt, network, socialAccount, url, problem, changed, scheduledBy,
    ...(planUntil ? { planUntil } : {}), ...(earlierMayPost ? { earlierMayPost } : {}),
    ...(waitingForDelivery ? { waitingForDelivery } : {}), ...(rescheduledFor ? { rescheduledFor } : {}),
  };
}

/** Whether a post in this state is in a list: Scheduled holds every post still to post (not posted, not failed), Posted the posted, Failed the failed. */
export function belongsIn(view: PostView, postState: PostState): boolean {
  if (view === 'scheduled') return postState !== 'posted' && postState !== 'failed';
  return postState === view;
}

/**
 * The failed posts the Calendar shows that the Failed list does not hold yet, and that were not asked about
 * before. Each is asked about once: a post the Failed list never answers (moved to drafts elsewhere, or beyond
 * its first page) must not make the list read again and again.
 */
export function failedToRead(shown: readonly Pick<PostSummary, 'id' | 'state'>[], known: ReadonlySet<string>, asked: Set<string>): string[] {
  const fresh = [...new Set(shown.filter((post) => post.state === 'failed' && !known.has(post.id) && !asked.has(post.id)).map((post) => post.id))];
  for (const id of fresh) asked.add(id);
  return fresh;
}

/** The list a post in this state is counted in. */
const countedIn = (postState: PostState): keyof PostCounts => (postState === 'posted' ? 'posted' : postState === 'failed' ? 'failed' : 'scheduled');

/**
 * The counts after one post changed: one fewer where it was, one more where it is now. `before` or `after` is null
 * for a post that is new, or gone (moved to drafts).
 */
export function countsAfter(counts: PostCounts, before: PostState | null, after: PostState | null): PostCounts {
  const next = { ...counts };
  if (before) next[countedIn(before)] = Math.max(0, next[countedIn(before)] - 1);
  if (after) next[countedIn(after)] += 1;
  return next;
}

/** Reads the counts: once when a screen first shows them, and again only when a change here cannot say where a post was. */
export function loadCounts(): void {
  const mine = ++countsAsked;
  readPostCounts().then(
    (counts) => {
      if (mine !== countsAsked) return;
      state = { ...state, counts };
      tell();
    },
    () => undefined,
  );
}

/** True while one change takes a post out and puts another in the same list: the counts stay as they are. */
let countsHeld = false;

/** The state a post has in the lists read so far, or undefined when none of them holds it. */
function knownState(id: string): PostState | undefined {
  for (const view of VIEWS) {
    const row = state[view].posts.find((post) => post.id === id);
    if (row) return row.state;
  }
  return undefined;
}

/** The draft of a post a list here holds, or undefined. */
function draftOfKnown(id: string): string | undefined {
  for (const view of VIEWS) {
    const row = state[view].posts.find((post) => post.id === id);
    if (row) return row.draftId;
  }
  return undefined;
}

/** True when this list holds another post of the same draft (a post on several accounts): its total counts the draft once. Only rows loaded here are seen. */
function siblingIn(list: PostList, id: string, draftId: string | undefined): boolean {
  return !!draftId && list.posts.some((post) => post.id !== id && post.draftId === draftId);
}

/** True when a list here holds another post of the same draft: a post on several accounts. */
function hasSibling(id: string, draftId: string | undefined): boolean {
  if (!draftId) return false;
  return VIEWS.some((view) => state[view].posts.some((post) => post.draftId === draftId && post.id !== id));
}

/**
 * Keeps the counts right after a change made here, with no request when the lists know where the post was. The
 * counts count posts as people see them (a draft), so a change to one account of a post on several accounts is
 * not counted here: the counts are read once more, in one light request.
 */
function count(id: string, after: PostState | null, isNew: boolean, draftId?: string): void {
  if (!state.counts || countsHeld) return;
  if (hasSibling(id, draftId ?? draftOfKnown(id))) return loadCounts();
  const before = isNew ? null : knownState(id);
  // Not in any list read so far (a post beyond the first page, or changed from the Calendar): the counts are read once more.
  if (before === undefined) return loadCounts();
  if (before === after || (before && after && countedIn(before) === countedIn(after))) return;
  state = { ...state, counts: countsAfter(state.counts, before, after) };
  tell();
}

/**
 * Changes the search words for the lists of posts. They are read a moment after typing stops, not on every key:
 * the lists on screen at once behind their rows, the others when they are next opened.
 */
export function searchPosts(words: string): void {
  if (words === state.search) return;
  clearTimeout(searchTimer);
  // A page for the previous query must not win while typing, even before the next request starts.
  state = { ...state, search: words };
  for (const view of VIEWS) {
    asked[view] += 1;
    state[view] = listeners[view].size ? { ...empty(), status: 'loading', posts: state[view].posts } : empty();
  }
  searchTimer = setTimeout(() => {
    searchTimer = undefined;
    for (const view of VIEWS) {
      if (listeners[view].size) loadPosts(view);
      else set(view, empty());
    }
  }, words === '' ? 0 : SEARCH_AFTER_MS);
  tell();
  planPoll();
}

/**
 * Reads the first page of a list. A quiet refresh preserves pages already shown for the same query.
 */
export function loadPosts(view: PostView, quiet = false): void {
  const mine = ++asked[view];
  const list = state[view];
  if (!quiet || list.status !== 'ready') set(view, { status: 'loading' });
  listPosts(view, null, undefined, state.search).then(
    (page) => {
      if (mine !== asked[view]) return;
      const merged = quiet && state[view].status === 'ready' && !invalidated.has(view) ? mergeFirstPage(state[view], view, page) : page;
      // A list's own total disagrees with the counts: a post changed by itself (it was posted), so they are read once more.
      if (state.counts && state.counts[view] !== page.total) loadCounts();
      postsSeen(page.posts);
      invalidated.delete(view);
      set(view, { status: 'ready', ...merged, loadingMore: false, moreFailed: false, stale: timeIsUnconfirmed() });
    },
    (problem: unknown) => {
      if (mine !== asked[view]) return;
      if (quiet && state[view].status === 'ready' && !isTurnedOff(problem)) return set(view, { stale: true, loadingMore: false });
      set(view, { status: isTurnedOff(problem) ? 'turned_off' : 'failed' });
    },
  );
}

/** Reads the next page of a list and adds it under the rows shown. */
export function loadMorePosts(view: PostView): void {
  const list = state[view];
  if (list.status !== 'ready' || list.stale || list.next === null || list.loadingMore) return;
  const mine = ++asked[view];
  set(view, { loadingMore: true, moreFailed: false });
  listPosts(view, list.next, undefined, state.search).then(
    ({ posts, total, next }) => {
      if (mine !== asked[view]) return;
      postsSeen(posts);
      const shown = new Set(state[view].posts.map((post) => post.id));
      set(view, { posts: [...state[view].posts, ...posts.filter((post) => !shown.has(post.id))], total, next, loadingMore: false });
    },
    () => {
      if (mine === asked[view]) set(view, { loadingMore: false, moreFailed: true });
    },
  );
}

/**
 * True when a row or a change is for the account signed in on this browser now. The lists here are that
 * account's: an answer that arrives for an account that was signed in before is refused, so one account's posts
 * never enter another's lists. `forAccount` is the account the action started for; left out, it is a change
 * made this moment by whoever is signed in.
 */
function theirs(forAccount: string | null | undefined): boolean {
  return forAccount === undefined || forAccount === currentAccount();
}

/**
 * A post was made, changed or read: its row moves to its place in its list, and leaves the other list.
 * `isNew` counts it as one more (Schedule, an Undo of Move to drafts). `forAccount`: the account the action
 * that brings this row started for; a row for another account than the one signed in now is refused.
 */
export function postChanged(post: Post | PostSummary, isNew = false, forAccount?: string | null): void {
  if (!theirs(forAccount)) return;
  postsSeen([rowOf(post)]);
  // The Calendar holds the same post: its row changes there too, with no request.
  calendarPostChanged(rowOf(post));
  count(post.id, post.state, isNew, post.draftId);
  const row = rowOf(post);
  const searching = state.search.trim() !== '';
  const wasInSome = VIEWS.some((view) => state[view].posts.some((existing) => existing.id === post.id));
  // First out of the lists it no longer belongs in, then into the ones it does.
  for (const view of VIEWS) {
    const list = state[view];
    if (belongsIn(view, post.state) || !list.posts.some((existing) => existing.id === post.id)) continue;
    set(view, { posts: placeRow(list, view, post.id, null), total: list.total === null || siblingIn(list, post.id, post.draftId) ? list.total : Math.max(0, list.total - 1) });
  }
  for (const view of VIEWS) {
    const list = state[view];
    // A list not read yet learns of the post when it is read.
    if (!belongsIn(view, post.state) || list.status !== 'ready') continue;
    const known = list.posts.some((existing) => existing.id === post.id);
    const counted = !known && (isNew || wasInSome) && !siblingIn(list, post.id, post.draftId) ? (list.total ?? 0) + 1 : list.total;
    // While searching, a post that is not in the results may not match them, so it is not added.
    if (searching && !known) {
      set(view, { total: counted });
      continue;
    }
    set(view, { posts: placeRow(list, view, post.id, row), total: counted });
  }
}

/** A post was moved to drafts: its row goes, and its list has one fewer. Refused for another account than the one signed in now. */
export function postRemoved(id: string, forAccount?: string | null): void {
  if (!theirs(forAccount)) return;
  postGone(id);
  calendarPostRemoved(id);
  count(id, null, false);
  for (const view of VIEWS) {
    const list = state[view];
    const row = list.posts.find((post) => post.id === id);
    if (!row) continue;
    // The total counts drafts, as the API does: another account of the same post still in this list keeps it.
    set(view, { posts: placeRow(list, view, id, null), total: list.total === null || siblingIn(list, id, row.draftId) ? list.total : Math.max(0, list.total - 1) });
  }
}

/**
 * A post on hold was scheduled again from a list: the API set the post on hold aside and made a new one. The
 * old row goes and the new one takes its place in Scheduled and on the Calendar. Both count in Scheduled, so
 * the counts stay as they are, with no request. Refused for another account than the one signed in now.
 */
export function postScheduledAgain(heldId: string, post: Post | PostSummary, forAccount?: string | null): void {
  if (!theirs(forAccount)) return;
  countsHeld = countedIn(post.state) === 'scheduled' && heldId !== post.id;
  try {
    if (heldId !== post.id) postRemoved(heldId, forAccount);
    postChanged(post, heldId !== post.id, forAccount);
  } finally {
    countsHeld = false;
  }
}

/** The text of a scheduled post's draft was saved: its row says whether it has changes not in the post yet. */
export function postDraftSaved(post: Post): void {
  calendarPostSaved(rowOf(post));
  if (VIEWS.some((view) => state[view].posts.some((row) => row.id === post.id && row.changed !== post.changed))) postChanged(post);
}

function planPoll(): void {
  const watching = listeners.scheduled.size > 0 && state.scheduled.status === 'ready' && needsWatching(state.scheduled.posts, Date.now());
  if (!watching) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
    return;
  }
  pollTimer ??= setTimeout(() => {
    pollTimer = undefined;
    loadPosts('scheduled', true);
  }, POLL_MS);
}

/**
 * Posts changed in a way no one row here can say (a social account was connected or disconnected, so posts went
 * on hold or were scheduled again): the lists on screen are read again behind their rows, and the others when
 * they are next opened, which they always are.
 */
export function refreshPostLists(): void {
  for (const view of VIEWS) if (listeners[view].size > 0 && state[view].status === 'ready') loadPosts(view, true);
  if (state.counts) loadCounts();
}

/** A missing move reply makes every cached schedule uncertain until it is read again. */
export function invalidatePostLists(): void {
  for (const view of VIEWS) {
    invalidated.add(view);
    asked[view] += 1;
    if (state[view].status === 'ready') set(view, { stale: true, loadingMore: false });
    // An uncertain row may have crossed the first page's boundary. A stale list's next first page replaces it.
    if (listeners[view].size > 0) loadPosts(view, state[view].status === 'ready');
    else if (state[view].status === 'loading') set(view, { status: 'idle' });
  }
  if (state.counts) loadCounts();
}

/** Keep the warning even after a read while a dismissed time change is still on its way. */
export function postListsTimeCheck(account: string | null): () => void {
  checking.set(account, (checking.get(account) ?? 0) + 1);
  return () => {
    const left = (checking.get(account) ?? 1) - 1;
    if (left > 0) checking.set(account, left);
    else checking.delete(account);
  };
}

/**
 * The Scheduled list as memory holds it, with no request: `complete` only when it was read to its end with no
 * search narrowing it, so a count taken from it is exact.
 */
export function scheduledInMemory(): { complete: boolean; posts: readonly PostSummary[]; whole: { posts: readonly PostSummary[]; next: string | null } | null } {
  const list = state.scheduled;
  const unnarrowed = list.status === 'ready' && !list.stale && state.search.trim() === '';
  // `whole`: the list from its start with the mark of its next page, when it is read and no search narrows it.
  return { complete: unnarrowed && list.next === null, posts: list.posts, whole: unnarrowed ? { posts: list.posts, next: list.next } : null };
}

/** For tests and a sign-out: start again from nothing. */
export function resetPostsStore(): void {
  for (const view of VIEWS) asked[view] += 1;
  clearTimeout(pollTimer);
  pollTimer = undefined;
  clearTimeout(searchTimer);
  searchTimer = undefined;
  countsAsked += 1;
  invalidated.clear();
  state = start();
}

function subscribeTo(view: PostView) {
  return (listener: () => void): (() => void) => {
    listeners[view].add(listener);
    // Opening a list reads it: the first time with grey shapes, after that quietly behind the rows.
    if (listeners[view].size === 1 && searchTimer === undefined) loadPosts(view, state[view].status === 'ready');
    // "Today", the groups and "due soon" follow the clock.
    ticker ??= setInterval(() => set(null), TICK_MS);
    return () => {
      listeners[view].delete(listener);
      if (VIEWS.every((name) => listeners[name].size === 0)) {
        clearInterval(ticker);
        ticker = undefined;
      }
      planPoll();
    };
  };
}

const subscribers: Record<PostView, (listener: () => void) => () => void> = {
  scheduled: subscribeTo('scheduled'),
  posted: subscribeTo('posted'),
  failed: subscribeTo('failed'),
};

/** For tests: the same functions a screen uses through `usePosts`. */
export const subscribeForTest = (view: PostView, listener: () => void) => subscribers[view](listener);
export const readForTest = (): PostsState => state;

export function usePosts(view: PostView): { list: PostList; now: number } {
  const read = useSyncExternalStore(subscribers[view], () => state, () => SERVER_STATE);
  return { list: read[view], now: read.now };
}

function subscribeCounts(listener: () => void): () => void {
  countListeners.add(listener);
  // Read once, when a screen first shows them. After that they are kept right here.
  if (countListeners.size === 1 && state.counts === null) loadCounts();
  return () => countListeners.delete(listener);
}
export const subscribeCountsForTest = subscribeCounts;

/** How many posts each list holds, and the search words of the lists of posts. */
export function usePostCounts(): { counts: PostCounts | null; search: string } {
  const read = useSyncExternalStore(subscribeCounts, () => state, () => SERVER_STATE);
  return { counts: read.counts, search: read.search };
}
