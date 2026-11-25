'use client';

import { useSyncExternalStore } from 'react';
import { onlineSource } from './save-state';

const source = typeof window === 'undefined' ? null : onlineSource(window);

/** Whether the browser is online now. Drawn online on the server, so a page never starts by saying "Offline". */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (changed) => source?.watch(changed) ?? (() => {}),
    () => source?.read() ?? true,
    () => true,
  );
}
