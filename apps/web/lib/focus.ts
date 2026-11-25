'use client';

/** The first of these that is drawn: a phone's Month hides the wide chips, and a hidden element cannot take the keyboard. */
export function firstShown(elements: Iterable<HTMLElement>): HTMLElement | null {
  for (const element of elements) if (element.offsetParent !== null || element.getClientRects().length > 0) return element;
  return null;
}

/**
 * Where the keyboard goes after an Undo: the post's card or row (`data-post-id`) that is drawn, else the open
 * draft's main button (`data-main-action`), else the Calendar's range title. After the screen has drawn the change.
 */
export function focusPost(id: string): void {
  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    // An answer can come back after the person clicked somewhere else: never take the keyboard from a field they chose.
    const now = document.activeElement;
    if (now && now !== document.body && !now.closest('[data-sonner-toaster], [data-post-id], [data-post-ids], [role="menu"]') && now.isConnected) return;
    const target =
      firstShown(document.querySelectorAll<HTMLElement>(`[data-post-id="${CSS.escape(id)}"], [data-post-ids~="${CSS.escape(id)}"]`)) ??
      firstShown(document.querySelectorAll<HTMLElement>('[data-main-action]')) ??
      firstShown(document.querySelectorAll<HTMLElement>('[data-calendar-title]'));
    target?.focus();
  });
}
