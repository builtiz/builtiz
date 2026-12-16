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

/** How many files, on any draft, are not on their draft yet: signing out asks first while there are any. */
export function keptUploadsUnderWay(): number {
  return keeper?.notReady() ?? 0;
}

/** How many files are still on their way to one draft: deleting it ends them. */
export function keptUploadsFor(draftId: string): number {
  return keeper?.notReadyFor(draftId) ?? 0;
}

/** A draft deleted from a list ends the uploads still on their way to it; answers how many. */
export function forgetKeptUploads(draftId: string): number {
  return keeper?.forget(draftId) ?? 0;
}

/** The person signed out: every upload ends, and what was sent is deleted. */
export function stopKeptUploads(): void {
  keeper?.stopAll();
}

