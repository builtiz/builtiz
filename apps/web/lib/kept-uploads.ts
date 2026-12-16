'use client';

import { say } from './toasts';
import { createUploadKeeper, type UploadKeeper } from './upload-keeper';

let keeper: UploadKeeper<File> | null = null;

/**
 * This tab's uploads, kept while their composer is closed (lib/upload-keeper.ts). Closing or reloading the tab is
 * the one way left to lose a file that is still uploading, so the browser asks first while any is under way.
 */
export function keptUploads(): UploadKeeper<File> {
  if (keeper) return keeper;
  const made = createUploadKeeper<File>({ say: (words, tone) => say(words, { tone }) });
  window.addEventListener('online', () => made.resume());
  window.addEventListener('beforeunload', (event) => {
    if (made.notReady() === 0) return;
    event.preventDefault();
    // Chrome asks only when this is set.
    event.returnValue = '';
  });
  keeper = made;
  return made;
}

/** The person signed out: every upload ends, and what was sent is deleted. */
export function stopKeptUploads(): void {
  keeper?.stopAll();
}

