'use client';

import { useSyncExternalStore } from 'react';
import { isTurnedOff, listDrafts, type DraftSummary } from './drafts';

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
  /** The time used for "2 hours ago". Moves once a minute so the words stay true. */
  now: number;
}

const EXCERPT_CHARACTERS = 140;
const SEARCH_AFTER_MS = 200;
const TICK_MS = 60_000;

let state: DraftsState = { status: 'loading', drafts: [], search: '', total: null, now: Date.now() };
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

/** Reads the list again. `quiet` keeps what is on screen until the answer is here. */
export function loadDrafts(quiet = false): void {
  const mine = ++asked;
  const words = state.search;
  if (!quiet) set({ status: 'loading' });
  listDrafts(words).then(
    (drafts) => {
      if (mine !== asked) return;
      set({ status: 'ready', drafts, ...(words.trim() === '' ? { total: drafts.length } : {}) });
    },
    (problem: unknown) => {
      if (mine === asked) set({ status: isTurnedOff(problem) ? 'turned_off' : 'failed' });
    },
  );
}

/** Changes the search words. The list is read a moment after typing stops, not on every key. */
export function searchDrafts(words: string): void {
  set({ search: words });
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadDrafts(true), words === '' ? 0 : SEARCH_AFTER_MS);
}

/** A draft was saved: its row is changed (or added) at the top, with no request. */
export function draftSaved(draft: { id: string; title: string; text: string; updatedAt: string }): void {
  const row: DraftSummary = { id: draft.id, title: draft.title, excerpt: excerptOf(draft.text), updatedAt: draft.updatedAt };
  const known = state.drafts.some((existing) => existing.id === draft.id);
  // While searching, a draft that is not in the results may not match them, so it is not added.
  if (!known && state.search.trim() !== '') {
    if (state.total !== null) set({ total: state.total + 1 });
    return;
  }
  set({
    drafts: [row, ...state.drafts.filter((existing) => existing.id !== draft.id)],
    ...(known || state.total === null ? {} : { total: state.total + 1 }),
  });
}

/** A draft was deleted: its row goes, with no request. */
export function draftRemoved(id: string): void {
  if (!state.drafts.some((draft) => draft.id === id)) return;
  set({ drafts: state.drafts.filter((draft) => draft.id !== id), ...(state.total === null ? {} : { total: Math.max(0, state.total - 1) }) });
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

export function useDrafts(): DraftsState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE,
  );
}
