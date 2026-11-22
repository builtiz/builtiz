'use client';

import type { Post, PostState, PostSummary, PostView } from '@builtiz/contracts';
import { useSyncExternalStore } from 'react';
import { isTurnedOff } from './drafts-api';
import { excerptOf } from './drafts-store';
import { calendarPostChanged, calendarPostRemoved, calendarPostSaved } from './calendar-store';
import { listPosts } from './posts-api';
import { DUE_SOON_MS, needsWatching, POLL_MS } from './post-watch';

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
}

export { DUE_SOON_MS, needsWatching, POLL_MS };
const TICK_MS = 30_000;

const empty = (): PostList => ({ status: 'idle', posts: [], total: null, next: null, loadingMore: false, stale: false });
const VIEWS: readonly PostView[] = ['scheduled', 'posted', 'failed'];
let state: PostsState = { scheduled: empty(), posted: empty(), failed: empty(), now: Date.now() };
const SERVER_STATE = state;
const listeners: Record<PostView, Set<() => void>> = { scheduled: new Set(), posted: new Set(), failed: new Set() };
const asked: Record<PostView, number> = { scheduled: 0, posted: 0, failed: 0 };
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;

function set(view: PostView | null, change: Partial<PostList> = {}, now = Date.now()): void {
  state = view ? { ...state, [view]: { ...state[view], ...change }, now } : { ...state, now };
  for (const group of Object.values(listeners)) for (const listener of group) listener();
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
  const { id, draftId, title, state: postState, publishAt, postedAt, network, changed } = post;
  const excerpt = 'excerpt' in post ? post.excerpt : excerptOf(post.text);
  return { id, draftId, title, excerpt, state: postState, publishAt, postedAt, network, changed };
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

/** Reads the first page of a list. `quiet` keeps the rows on screen until the answer is here. */
export function loadPosts(view: PostView, quiet = false): void {
  const mine = ++asked[view];
  const list = state[view];
  if (!quiet || list.status !== 'ready') set(view, { status: 'loading' });
  listPosts(view).then(
    (page) => {
      if (mine !== asked[view]) return;
      const merged = quiet && state[view].status === 'ready' ? mergeFirstPage(state[view], view, page) : page;
      set(view, { status: 'ready', ...merged, loadingMore: false, stale: false });
    },
    (problem: unknown) => {
      if (mine !== asked[view]) return;
      if (quiet && state[view].status === 'ready') return set(view, { stale: true });
      set(view, { status: isTurnedOff(problem) ? 'turned_off' : 'failed' });
    },
  );
}

/** Reads the next page of a list and adds it under the rows shown. */
export function loadMorePosts(view: PostView): void {
  const list = state[view];
  if (list.next === null || list.loadingMore) return;
  const mine = ++asked[view];
  set(view, { loadingMore: true });
  listPosts(view, list.next).then(
    ({ posts, total, next }) => {
      if (mine !== asked[view]) return;
      const shown = new Set(state[view].posts.map((post) => post.id));
      set(view, { posts: [...state[view].posts, ...posts.filter((post) => !shown.has(post.id))], total, next, loadingMore: false });
    },
    () => {
      if (mine === asked[view]) set(view, { loadingMore: false });
    },
  );
}

/**
 * A post was made, changed or read: its row moves to its place in its list, and leaves the other list.
 * `isNew` counts it as one more (Schedule, an Undo of Move to drafts).
 */
export function postChanged(post: Post | PostSummary, isNew = false): void {
  // The Calendar holds the same post: its row changes there too, with no request.
  calendarPostChanged(rowOf(post));
  const row = rowOf(post);
  const wasInSome = VIEWS.some((view) => state[view].posts.some((existing) => existing.id === post.id));
  // First out of the lists it no longer belongs in, then into the ones it does.
  for (const view of VIEWS) {
    const list = state[view];
    if (belongsIn(view, post.state) || !list.posts.some((existing) => existing.id === post.id)) continue;
    set(view, { posts: placeRow(list, view, post.id, null), total: list.total === null ? null : Math.max(0, list.total - 1) });
  }
  for (const view of VIEWS) {
    const list = state[view];
    // A list not read yet learns of the post when it is read.
    if (!belongsIn(view, post.state) || list.status !== 'ready') continue;
    const known = list.posts.some((existing) => existing.id === post.id);
    const counted = !known && (isNew || wasInSome) ? (list.total ?? 0) + 1 : list.total;
    set(view, { posts: placeRow(list, view, post.id, row), total: counted });
  }
}

/** A post was moved to drafts: its row goes, and its list has one fewer. */
export function postRemoved(id: string): void {
  calendarPostRemoved(id);
  for (const view of VIEWS) {
    const list = state[view];
    if (!list.posts.some((post) => post.id === id)) continue;
    set(view, { posts: placeRow(list, view, id, null), total: list.total === null ? null : Math.max(0, list.total - 1) });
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

/** For tests and a sign-out: start again from nothing. */
export function resetPostsStore(): void {
  for (const view of VIEWS) asked[view] += 1;
  clearTimeout(pollTimer);
  pollTimer = undefined;
  state = { scheduled: empty(), posted: empty(), failed: empty(), now: Date.now() };
}

function subscribeTo(view: PostView) {
  return (listener: () => void): (() => void) => {
    listeners[view].add(listener);
    // Opening a list reads it: the first time with grey shapes, after that quietly behind the rows.
    if (listeners[view].size === 1) loadPosts(view, state[view].status === 'ready');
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
