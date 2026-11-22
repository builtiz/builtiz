'use client';

/**
 * Where the keyboard goes after an Undo: the post's card or row (`data-post-id`), else the open draft's main
 * button (`data-main-action`). After the screen has drawn the change.
 */
export function focusPost(id: string): void {
  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(`[data-post-id="${CSS.escape(id)}"]`) ?? document.querySelector<HTMLElement>('[data-main-action]');
    target?.focus();
  });
}
