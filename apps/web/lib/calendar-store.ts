'use client';

import type { PostSummary } from '@builtiz/contracts';
import { useCallback, useSyncExternalStore } from 'react';
import { currentAccount } from './current-account';
import { useSession } from './session-store';
import { isTurnedOff } from './drafts-api';
import { listPostRange } from './posts-api';
import { needsWatching, POLL_MS } from './post-watch';
import { postsSeen } from './posts-seen';

/**
 * The Calendar's posts in the browser, as plain code with tests (calendar-store.test.ts).
 *
 * - A view reads the range of moments it shows (lib/calendar-dates.ts `rangeOf`), once. Ranges read before stay
 *   in memory, under the account they were read for, so going back to a week shows it at once.
 * - A change made here (Schedule, Change time, a drag, Move to drafts) changes the one row in every range that
 *   holds it, with no request. The whole range is never read again after one change.
 * - A range on screen is read again only while something in it may change by itself (due within 5 minutes,
 *   Posting now, Checking), every 15 seconds, never faster, and only while the tab is visible.
 * - An answer asked for before a change made here never brings the old row back.
 */
export interface CalendarRange {
  status: 'loading' | 'ready' | 'failed' | 'turned_off';
  /** Soonest first. */
  posts: PostSummary[];
  /** False when the range held more posts than one read answers: the last ones are missing. */
  complete: boolean;
  /** True when the last quiet read failed: the posts shown are the last ones known. */
  stale: boolean;
  refreshing: boolean;
}

/** A range read once, and not shown for this long, is read again quietly when it is shown again. */
export const FRESH_MS = 60_000;
/** Ranges no longer on screen that stay in memory; older ones are forgotten and read again when shown. */
export const KEPT_RANGES = 12;
const TICK_MS = 30_000;

interface Entry extends CalendarRange {
  account: string | null;
  from: number;
  to: number;
  listeners: Set<() => void>;
  /** The newest read wins: an older answer that arrives late is ignored. */
  asked: number;
  readAt: number;
}

const LOADING: CalendarRange = Object.freeze({ status: 'loading', posts: [], complete: true, stale: false, refreshing: false }) as CalendarRange;
const entries = new Map<string, Entry>();
/** Counts every read and every change made here, so an answer knows which changes came after it was asked. */
let clock = 0;
/** The `clock` of the last change made here to each post. */
const changedAt = new Map<string, number>();
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;
let visibleForTest: boolean | null = null;
/** A sheet dismissed while saving can still change the times after any intervening read. */
const checking = new Map<string | null, number>();
const timeIsUnconfirmed = (account: string | null) => (checking.get(account) ?? 0) > 0;

const keyOf = (account: string | null, from: number, to: number) => `${account ?? ''}|${from}|${to}`;
const isVisible = () => visibleForTest ?? (typeof document === 'undefined' || document.visibilityState === 'visible');
const snapshot = (entry: Entry): CalendarRange => ({ status: entry.status, posts: entry.posts, complete: entry.complete, stale: entry.stale, refreshing: entry.refreshing });
const shown = new Map<string, CalendarRange>();

function changed(key: string, entry: Entry): void {
  shown.set(key, snapshot(entry));
  for (const listener of entry.listeners) listener();
}

const byTime = (a: PostSummary, b: PostSummary) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const holds = (entry: Entry, post: PostSummary) => {
  const at = Date.parse(post.publishAt);
  return at >= entry.from && at < entry.to;
};

/** Reads a range. `quiet` keeps the posts on screen until the answer is here. */
function load(key: string, quiet: boolean): void {
  const entry = entries.get(key);
  if (!entry) return;
  const mine = ++entry.asked;
  const askedAt = ++clock;
  entry.refreshing = quiet && entry.status === 'ready';
  if (!entry.refreshing) entry.status = 'loading';
  changed(key, entry);
  listPostRange(entry.from, entry.to, entry.account).then(
    (answer) => {
      if (entries.get(key) !== entry || mine !== entry.asked) return;
      // A post changed here after this read was asked keeps the row the change gave it.
      const newer = new Set([...changedAt].filter(([, at]) => at > askedAt).map(([id]) => id));
      const kept = entry.posts.filter((post) => newer.has(post.id));
      const posts = [...answer.posts.filter((post) => !newer.has(post.id)), ...kept].sort(byTime);
      Object.assign(entry, { status: 'ready', posts, complete: answer.complete, stale: timeIsUnconfirmed(entry.account), refreshing: false, readAt: Date.now() });
      postsSeen(answer.posts);
      changed(key, entry);
      planPoll();
    },
    (problem: unknown) => {
      if (entries.get(key) !== entry || mine !== entry.asked) return;
      entry.refreshing = false;
      if (quiet && entry.status === 'ready') entry.stale = true;
      else entry.status = isTurnedOff(problem) ? 'turned_off' : 'failed';
      changed(key, entry);
      planPoll();
    },
  );
}

/** Reads a range again, from a "Try again" button. */
export function reloadRange(from: number, to: number, account: string | null = currentAccount()): void {
  load(keyOf(account, from, to), false);
}

/**
 * Posts changed in a way no one row here can say (a social account was connected or disconnected): the ranges on
 * screen are read again behind their posts, and every other range the next time it is shown.
 */
export function refreshCalendar(): void {
  for (const [key, entry] of entries) {
    if (entry.listeners.size > 0 && entry.status === 'ready') load(key, true);
    else entry.readAt = 0;
  }
}

/** A move may have been saved despite a missing answer. Mark cached times until they have been read again. */
export function invalidateCalendar(): void {
  const account = currentAccount();
  for (const [key, entry] of entries) {
    if (entry.account !== account) continue;
    // An earlier read cannot confirm what happened to the move.
    entry.asked += 1;
    entry.readAt = -Infinity;
    if (entry.status === 'ready') {
      entry.stale = true;
      entry.refreshing = false;
      changed(key, entry);
    }
    if (entry.listeners.size > 0) load(key, entry.status === 'ready');
    else if (entry.status === 'loading') {
      entry.status = 'failed';
      changed(key, entry);
    }
  }
}

/** Keep the warning even after a read while a dismissed time change is still on its way. */
export function calendarTimeCheck(account: string | null): () => void {
  checking.set(account, (checking.get(account) ?? 0) + 1);
  return () => {
    const left = (checking.get(account) ?? 1) - 1;
    if (left > 0) checking.set(account, left);
    else checking.delete(account);
  };
}

/**
 * A post was made, changed or read here: its row moves to its place in every range that holds its time, and
 * leaves the others. `forAccount`: the account the action that brings this row started for. A row for another
 * account than the one signed in now is refused: one account's posts never enter another's ranges.
 */
export function calendarPostChanged(post: PostSummary, forAccount?: string | null): void {
  const account = currentAccount();
  if (forAccount !== undefined && forAccount !== account) return;
  changedAt.set(post.id, ++clock);
  for (const [key, entry] of entries) {
    // A post is one account's: another account's ranges never take it.
    if (entry.account !== account) continue;
    const was = entry.posts.some((row) => row.id === post.id);
    const belongs = holds(entry, post);
    if (!was && !belongs) continue;
    const rest = entry.posts.filter((row) => row.id !== post.id);
    entry.posts = belongs ? [...rest, post].sort(byTime) : rest;
    changed(key, entry);
  }
  planPoll();
}

/** A post was moved to drafts: it leaves every range. */
export function calendarPostRemoved(id: string): void {
  changedAt.set(id, ++clock);
  for (const [key, entry] of entries) {
    if (!entry.posts.some((row) => row.id === id)) continue;
    entry.posts = entry.posts.filter((row) => row.id !== id);
    changed(key, entry);
  }
  planPoll();
}

/** A scheduled post's draft was saved: where the Calendar shows it, it says whether it has changes not in the post yet. */
export function calendarPostSaved(post: PostSummary): void {
  for (const entry of entries.values()) {
    if (entry.posts.some((row) => row.id === post.id && row.changed !== post.changed)) return calendarPostChanged(post);
  }
}

function planPoll(): void {
  const now = Date.now();
  const watched = [...entries].filter(([, entry]) => entry.listeners.size > 0 && entry.status === 'ready' && needsWatching(entry.posts, now));
  if (watched.length === 0 || !isVisible()) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
    return;
  }
  pollTimer ??= setTimeout(() => {
    pollTimer = undefined;
    for (const [key, entry] of entries) if (entry.listeners.size > 0 && entry.status === 'ready' && needsWatching(entry.posts, Date.now())) load(key, true);
  }, POLL_MS);
}

/** Back on a tab that was hidden: ranges on screen not read for a while are read quietly, then polling resumes. */
function onVisibility(): void {
  if (isVisible()) {
    for (const [key, entry] of entries) {
      if (entry.listeners.size > 0 && entry.status === 'ready' && Date.now() - entry.readAt > FRESH_MS) load(key, true);
    }
  }
  planPoll();
}

/** Forgets the oldest ranges no longer on screen, beyond `KEPT_RANGES`. */
function trim(): void {
  const idle = [...entries].filter(([, entry]) => entry.listeners.size === 0).sort(([, a], [, b]) => a.readAt - b.readAt);
  for (const [key, entry] of idle.slice(0, Math.max(0, idle.length - KEPT_RANGES))) {
    entry.asked += 1;
    entries.delete(key);
    shown.delete(key);
  }
}

function subscribe(account: string | null, from: number, to: number, listener: () => void): () => void {
  const key = keyOf(account, from, to);
  let entry = entries.get(key);
  if (!entry) {
    entry = { ...LOADING, posts: [], account, from, to, listeners: new Set(), asked: 0, readAt: 0 };
    entries.set(key, entry);
  }
  entry.listeners.add(listener);
  if (entry.listeners.size === 1) {
    if (entry.asked === 0 || entry.status === 'failed' || entry.status === 'turned_off') load(key, false);
    else if (entry.status === 'ready' && Date.now() - entry.readAt > FRESH_MS) load(key, true);
  }
  if (!ticker) {
    // "Due soon" follows the clock, and a hidden tab reads nothing.
    ticker = setInterval(planPoll, TICK_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  }
  planPoll();
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0) trim();
    if ([...entries.values()].every((other) => other.listeners.size === 0)) {
      clearInterval(ticker);
      ticker = undefined;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    }
    planPoll();
  };
}

function read(account: string | null, from: number, to: number): CalendarRange {
  const key = keyOf(account, from, to);
  const entry = entries.get(key);
  if (!entry) return LOADING;
  let last = shown.get(key);
  if (!last) {
    last = snapshot(entry);
    shown.set(key, last);
  }
  return last;
}

/** For tests and a sign-out: forget every range, of every account. */
export function resetCalendarStore(): void {
  for (const entry of entries.values()) entry.asked += 1;
  entries.clear();
  shown.clear();
  changedAt.clear();
  clearTimeout(pollTimer);
  pollTimer = undefined;
  clearInterval(ticker);
  ticker = undefined;
}

/** For tests: the same functions a screen uses through `useCalendarRange`. */
export const subscribeForTest = subscribe;
export const readForTest = read;
export function setVisibleForTest(visible: boolean | null): void {
  visibleForTest = visible;
  onVisibility();
}
export const sizeForTest = () => entries.size;

/** The posts of a range, for the account signed in on this tab. */
export function useCalendarRange(from: number, to: number): CalendarRange {
  const account = useSession().me?.accountId ?? null;
  const listen = useCallback((listener: () => void) => subscribe(account, from, to, listener), [account, from, to]);
  return useSyncExternalStore(
    listen,
    () => read(account, from, to),
    () => LOADING,
  );
}
