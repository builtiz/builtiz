'use client';

import { useSyncExternalStore } from 'react';
import { countWaiting, isTurnedOff, listDrafts, type DraftSummary } from './drafts-api';

/**
 * The one list of drafts in the browser. The Write screen and the menu's count
 * both read it, so they always agree, and a save changes one row here instead
 * of reading the whole list again.
 */
export interface DraftsState {
  status: 'loading' | 'ready' | 'failed' | 'turned_off';
  drafts: DraftSummary[];
  /** The words in the search field. */
  search: string;
  /** How many drafts there are in all, whatever the search. Null until known. */
  total: number | null;
  /** The mark for the next page of the list. Null when every draft is shown. */
  next: string | null;
  /** How many drafts wait in Approvals, for the menu's count there. Null until known, and from an API that does not say. */
  approvals: number | null;
  /** True while the next page is being read. */
  loadingMore: boolean;
  moreFailed: boolean;
  refreshing: boolean;
  stale: boolean;
  /** Moves once a minute to keep day headings current. */
  now: number;
}

const EXCERPT_CHARACTERS = 140;
const SEARCH_AFTER_MS = 200;
const TICK_MS = 60_000;

let state: DraftsState = { status: 'loading', drafts: [], search: '', total: null, next: null, approvals: null, loadingMore: false, refreshing: false, stale: false, moreFailed: false, now: Date.now() };
const SERVER_STATE = state;
const listeners = new Set<() => void>();
/** The newest request wins: an older answer that arrives late is ignored. */
let asked = 0;
let started = false;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;

function set(change: Partial<DraftsState>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

/** The start of a text on one line, as the API cuts it for the list. */
export function excerptOf(text: string): string {
  const characters = Array.from(text.replace(/\s+/g, ' ').trim());
  return characters.length > EXCERPT_CHARACTERS ? `${characters.slice(0, EXCERPT_CHARACTERS).join('').trimEnd()}…` : characters.join('');
}

/** Counts the reads of the Approvals count, and what the Approvals screen said: an answer older than either is ignored. */
let countAsked = 0;

/** Reads the list again. `quiet` keeps what is on screen until the answer is here. */
export function loadDrafts(quiet = false): void {
  const mine = ++asked;
  // A count read alone, or said by the Approvals screen, after this list was asked for is newer than the list's own count.
  const counted = countAsked;
  if (quiet && state.status === 'ready') set({ refreshing: true });
  else set({ status: 'loading', refreshing: false });
  listDrafts(state.search).then(
    ({ drafts, total, next, approvals }) => {
      if (mine === asked) set({ status: 'ready', drafts, total, next, approvals: counted === countAsked ? (approvals ?? null) : state.approvals, refreshing: false, stale: false, moreFailed: false, loadingMore: false });
    },
    (problem: unknown) => {
      if (mine !== asked) return;
      // A quiet reload that fails keeps the rows already shown: they are still the last known list.
      if (quiet && state.status === 'ready' && !isTurnedOff(problem)) return set({ stale: true, refreshing: false, loadingMore: false });
      set({ refreshing: false, status: isTurnedOff(problem) ? 'turned_off' : 'failed' });
    },
  );
}

/** Reads the next page and adds it under the rows already shown. */
export function loadMoreDrafts(): void {
  if (state.status !== 'ready' || state.next === null || state.loadingMore || state.refreshing) return;
  const mine = ++asked;
  set({ loadingMore: true, moreFailed: false });
  listDrafts(state.search, state.next).then(
    ({ drafts, total, next }) => {
      if (mine !== asked) return;
      // A draft saved meanwhile may already be at the top: it is not shown twice.
      const shown = new Set(state.drafts.map((draft) => draft.id));
      set({ drafts: [...state.drafts, ...drafts.filter((draft) => !shown.has(draft.id))], total, next, loadingMore: false });
    },
    () => {
      // The rows already shown stay. The button is there to try again.
      if (mine === asked) set({ loadingMore: false, moreFailed: true });
    },
  );
}

/** The Approvals screen knows the count now (it read its list, approved, deleted or undid): the menu follows with no request. */
export function approvalsCounted(approvals: number): void {
  countAsked += 1;
  if (state.approvals !== approvals) set({ approvals });
}

/**
 * Reads only how many drafts wait in Approvals: when the person comes back to the app (an assistant may have written
 * some meanwhile), and when a draft is scheduled, deleted or comes back while some wait (it may have been one of them).
 * The rows shown, the search and the pages read stay as they are; a read that fails keeps the last count.
 */
export function readApprovalsCount(): void {
  const mine = ++countAsked;
  countWaiting().then(
    (approvals) => {
      if (mine === countAsked && state.approvals !== approvals) set({ approvals });
    },
    () => undefined,
  );
}

/** For tests: start again from nothing. */
export function resetDraftsStore(): void {
  asked += 1;
  countAsked += 1;
  started = false;
  clearTimeout(searchTimer);
  state = { status: 'loading', drafts: [], search: '', total: null, next: null, approvals: null, loadingMore: false, refreshing: false, stale: false, moreFailed: false, now: Date.now() };
}

/** Changes the search words. The list is read a moment after typing stops, not on every key. */
export function searchDrafts(words: string): void {
  if (words === state.search) return;
  // Invalidate the previous query now, including any page arriving during the typing delay.
  asked += 1;
  set({ search: words, status: 'loading', next: null, loadingMore: false, refreshing: false, stale: false, moreFailed: false });
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadDrafts(true), words === '' ? 0 : SEARCH_AFTER_MS);
}

/** A draft was saved: its row is changed (or added) at the top, with no request. */
export function draftSaved(draft: { id: string; title: string; text: string; updatedAt: string }): void {
  const row: DraftSummary = { id: draft.id, title: draft.title, excerpt: excerptOf(draft.text), updatedAt: draft.updatedAt };
  const known = state.drafts.some((existing) => existing.id === draft.id);
  // While searching, a draft that is not in the results may not match them, so it is not added.
  if (!known && state.search.trim() !== '') return;
  set({ drafts: [row, ...state.drafts.filter((existing) => existing.id !== draft.id)] });
}

/** A new draft got its place in the API: there is one more. */
export function draftCreated(): void {
  if (state.total !== null) set({ total: state.total + 1 });
}

/** A draft was deleted: its row goes and there is one fewer, with no request. Call it once for each delete. */
export function draftDeleted(id: string): void {
  set({ drafts: state.drafts.filter((draft) => draft.id !== id), ...(state.total === null ? {} : { total: Math.max(0, state.total - 1) }) });
  // It may have been one an assistant wrote: while some wait, the menu's count there is read again.
  if (state.approvals !== null && state.approvals > 0) readApprovalsCount();
}

/** A draft was scheduled: it leaves Drafts (it shows under Scheduled now), with no request. */
export function draftScheduled(id: string): void {
  draftDeleted(id);
}

/**
 * A draft came back from Scheduled (Move to drafts, or Undo of Schedule): its row takes its place by edit time,
 * and there is one more. While searching it is not added, since it may not match.
 */
export function draftReturned(draft: { id: string; title: string; text: string; updatedAt: string }): void {
  // One an assistant wrote waits in Approvals again.
  if (state.approvals !== null) readApprovalsCount();
  if (state.drafts.some((existing) => existing.id === draft.id)) return;
  const total = state.total === null ? {} : { total: state.total + 1 };
  if (state.search.trim() !== '') return set(total);
  const row: DraftSummary = { id: draft.id, title: draft.title, excerpt: excerptOf(draft.text), updatedAt: draft.updatedAt };
  const at = state.drafts.findIndex((existing) => existing.updatedAt < row.updatedAt);
  // A row older than every row shown, while more pages follow, belongs to a page not read yet.
  if (at === -1 && state.next !== null) return set(total);
  const drafts = at === -1 ? [...state.drafts, row] : [...state.drafts.slice(0, at), row, ...state.drafts.slice(at)];
  set({ drafts, ...total });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!started) {
    started = true;
    loadDrafts();
  }
  ticker ??= setInterval(() => set({ now: Date.now() }), TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
}

/** For tests: the same two functions a screen uses through `useDrafts`. */
export const subscribeForTest = subscribe;
export const readForTest = (): DraftsState => state;

export function useDrafts(): DraftsState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE,
  );
}
