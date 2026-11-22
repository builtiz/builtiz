'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

/** The time, moved on every `every` milliseconds, so "today", the Now line and suggested times stay true. */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(tick);
  }, [every]);
  return now;
}

const FINE = '(pointer: fine)';
function subscribeFine(listener: () => void): () => void {
  const query = window.matchMedia(FINE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** True with a mouse or a trackpad: dragging is offered only then. A touch screen moves posts with Change time. */
export function useFinePointer(): boolean {
  return useSyncExternalStore(
    subscribeFine,
    () => window.matchMedia(FINE).matches,
    () => false,
  );
}
