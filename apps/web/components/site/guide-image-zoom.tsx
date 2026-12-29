'use client';

import { X } from 'lucide-react';
import { useId, useRef, type MouseEvent, type ReactNode } from 'react';

/** An enlarged picture is at least this many times as wide as on the page. Without it, Enlarge does nothing on a phone. */
const ENLARGED = 1.4;

/**
 * A picture that opens larger in a dialog. `preview` fills the dialog's width, is never narrower than `--enlarged`, and
 * moves inside its own box, so Close stays on the screen. `width` is the picture's size in the app.
 */
export function GuideImageZoom({ href, width, thumbnail, preview }: {
  href: string;
  width: number;
  thumbnail: ReactNode;
  preview: ReactNode;
}) {
  const opener = useRef<HTMLAnchorElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const box = dialog.current;
    if (typeof box?.showModal !== 'function') return;
    box.style.setProperty('--enlarged', `${Math.round(event.currentTarget.offsetWidth * ENLARGED)}px`);
    box.showModal();
    viewer.current?.scrollTo(0, 0);
    event.preventDefault();
  };

  return (
    <>
      <a
        ref={opener}
        href={href}
        onClick={open}
        className="group/zoom relative mx-auto block w-full cursor-zoom-in rounded-panel bg-card shadow-lift"
        style={{ maxWidth: width }}
      >
        {thumbnail}
      </a>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-w-[calc(100vw-2rem)] overflow-hidden rounded-panel bg-card p-0 text-foreground shadow-lift backdrop:bg-foreground/60"
        style={{ width: `calc(${width * 2}px + 2rem)` }}
        onClose={() => opener.current?.focus({ preventScroll: true })}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-3 px-3 py-2 sm:px-4">
            <h2 id={titleId} className="text-title font-semibold">Screenshot</h2>
            <button
              type="button"
              aria-label="Close screenshot"
              className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-accent"
              onClick={() => dialog.current?.close()}
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </div>
          {/* Tab reaches it, so the arrow keys can move the picture. */}
          <div
            ref={viewer}
            role="region"
            aria-labelledby={titleId}
            tabIndex={0}
            className="min-h-0 overflow-auto overscroll-contain rounded-b-panel p-3 pt-0 -outline-offset-2 sm:p-4 sm:pt-0"
          >
            {preview}
          </div>
        </div>
      </dialog>
    </>
  );
}
