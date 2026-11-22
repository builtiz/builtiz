'use client';

import { useSyncExternalStore } from 'react';

/**
 * The Undo a toast offers for a post, also offered in that post's own "…" menu while the toast is up, so Undo is
 * reached by keyboard and touch without a shortcut. Plain code with tests (undo-offers.test.ts).
 */
const offers = new Map<string, () => void>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

/** Offers Undo for a post until it is used or the toast goes. Answers the function that takes the offer back. */
export function offerUndo(postId: string, undo: () => void): () => void {
  offers.set(postId, undo);
  tell();
  return () => {
    if (offers.get(postId) !== undo) return;
    offers.delete(postId);
    tell();
  };
}

/** The Undo offered for a post now, or null. */
export const undoFor = (postId: string): (() => void) | null => offers.get(postId) ?? null;

/** For a sign-out and tests. */
export function clearUndoOffers(): void {
  offers.clear();
  tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The Undo offered for a post, for its "…" menu. */
export function useUndoFor(postId: string): (() => void) | null {
  return useSyncExternalStore(subscribe, () => undoFor(postId), () => null);
}
