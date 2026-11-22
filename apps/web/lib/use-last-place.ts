'use client';

import { useEffect, useRef } from 'react';
import { placeOf, recall, remember, type Place, type Remembered } from './last-place';

/** This tab's session storage, or null in a browser that keeps nothing. */
export function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const LIST = '[data-keep-scroll]';
const RESTORE_FOR_MS = 2_000;

function scrollNow(): Remembered['scroll'] {
  const lists: Record<string, number> = {};
  for (const list of document.querySelectorAll<HTMLElement>(LIST)) lists[list.dataset.keepScroll ?? ''] = list.scrollTop;
  return { page: window.scrollY, lists };
}

/** Puts the page and its lists where they were. Answers true once everything is there (the content may still be loading). */
function scrollTo(target: Remembered['scroll']): boolean {
  window.scrollTo(0, target.page);
  let there = Math.abs(window.scrollY - target.page) < 2;
  for (const [name, top] of Object.entries(target.lists)) {
    const list = document.querySelector<HTMLElement>(`[data-keep-scroll="${CSS.escape(name)}"]`);
    if (!list) {
      there &&= top === 0;
      continue;
    }
    list.scrollTop = top;
    there &&= Math.abs(list.scrollTop - top) < 2;
  }
  return there;
}

/**
 * Keeps where the person is in each place (lib/last-place.ts): the address as they move, and how far the page and
 * its lists are scrolled. Arriving in a place puts the scroll back, trying for 2 seconds while its content loads,
 * and stopping the moment the person scrolls themselves.
 */
export function useLastPlace(account: string | null, path: string, search: string): Place | null {
  const place = placeOf(path);
  const address = search ? `${path}?${search}` : path;
  const settling = useRef(false);
  const before = useRef<Place | null | undefined>(undefined);

  useEffect(() => {
    if (!place) {
      before.current = place;
      return;
    }
    const storage = tabStorage();
    // A move inside the place keeps the scroll as it is now (the list stays while drafts are opened). Arriving
    // from another place keeps the remembered scroll when the address is the remembered one, else starts at the top.
    if (before.current === place) return remember(storage, account, place, { address, scroll: scrollNow() });
    remember(storage, account, place, { address });
    before.current = place;
    const target = recall(storage, account, place)?.scroll;
    if (!target || (target.page === 0 && Object.values(target.lists).every((top) => top === 0))) return;
    settling.current = true;
    const started = Date.now();
    const stop = () => {
      settling.current = false;
      window.clearInterval(timer);
      for (const name of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.removeEventListener(name, stop);
    };
    const timer = window.setInterval(() => {
      if (scrollTo(target) || Date.now() - started > RESTORE_FOR_MS) stop();
    }, 80);
    for (const name of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.addEventListener(name, stop, { passive: true });
    return stop;
  }, [account, address, place]);

  useEffect(() => {
    if (!place) return;
    let waiting: number | undefined;
    const keep = () => {
      // While the scroll is being put back, and when a page change moves it, nothing is recorded.
      if (settling.current || waiting !== undefined) return;
      waiting = window.setTimeout(() => {
        waiting = undefined;
        if (!settling.current && placeOf(window.location.pathname) === place) remember(tabStorage(), account, place, { scroll: scrollNow() });
      }, 150);
    };
    window.addEventListener('scroll', keep, { passive: true });
    // A list's own scroll does not bubble: it is heard on its way down.
    document.addEventListener('scroll', keep, { passive: true, capture: true });
    return () => {
      window.clearTimeout(waiting);
      window.removeEventListener('scroll', keep);
      document.removeEventListener('scroll', keep, { capture: true });
    };
  }, [account, place]);

  return place;
}
