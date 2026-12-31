/** How long after the person comes back the list is read once more: for an app that finishes its sign-in a moment later. */
export const READ_AGAIN_MS = 5_000;
/** A tab switch fires both signals; reads closer together than this are one. */
const ONE_RETURN_MS = 2_000;

/** The page as this needs it: the tab, which can be hidden, and the window, which can take focus. */
export interface ReturnPage {
  document: EventTarget & { visibilityState: DocumentVisibilityState };
  window: EventTarget;
}

/**
 * Calls `read` when the person comes back to the screen: its tab shown again, or its window focused again (another
 * app's window, a terminal say, leaves the tab visible, so only focus says it), or after a back-forward cache
 * restore. Once at the return and once
 * `READ_AGAIN_MS` later if they are still here (code review, 9 Dec). Answers the function that stops it.
 */
export function readOnReturn(page: ReturnPage, read: () => void): () => void {
  let last = Number.NEGATIVE_INFINITY;
  let later: ReturnType<typeof setTimeout> | undefined;
  const here = () => page.document.visibilityState === 'visible';
  const back = () => {
    if (!here() || Date.now() - last < ONE_RETURN_MS) return;
    last = Date.now();
    read();
    clearTimeout(later);
    later = setTimeout(() => {
      if (here()) read();
    }, READ_AGAIN_MS);
  };
  // The browser can restore a page directly from its back-forward cache without a navigation or a reload.
  const restored = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) back();
  };
  page.document.addEventListener('visibilitychange', back);
  page.window.addEventListener('focus', back);
  page.window.addEventListener('pageshow', restored);
  return () => {
    page.document.removeEventListener('visibilitychange', back);
    page.window.removeEventListener('focus', back);
    page.window.removeEventListener('pageshow', restored);
    clearTimeout(later);
  };
}
