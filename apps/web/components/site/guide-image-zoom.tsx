'use client';

import { X } from 'lucide-react';
import { useId, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react';

/** How many times as wide as on the page an enlarged picture is. Without it, Enlarge does nothing on a phone. */
const ENLARGED = 1.4;

/**
 * A picture that opens larger in a dialog. `preview` fills the dialog's width, keeps to `--enlarged` where that is wider,
 * and moves inside its own box, so Close stays on the screen. The opener is capped at the size of the visible crop
 * in the app, using the same font-size-dependent breakpoints as the thumbnail.
 */
export function GuideImageZoom({ href, width, tabletWidth = width, phoneWidth = width, largest, thumbnail, preview }: {
  href: string;
  width: number;
  tabletWidth?: number;
  phoneWidth?: number;
  largest: number;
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
        className="group/zoom relative mx-auto block w-full max-w-[var(--phone-width)] cursor-zoom-in rounded-panel bg-card shadow-lift sm:max-w-[var(--tablet-width)] lg:max-w-[var(--wide-width)]"
        style={{
          '--phone-width': `${phoneWidth}px`,
          '--tablet-width': `${tabletWidth}px`,
          '--wide-width': `${width}px`,
        } as CSSProperties}
      >
        {thumbnail}
      </a>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-hidden rounded-panel bg-card p-0 text-foreground shadow-lift backdrop:bg-foreground/60"
        style={{ width: `calc(${largest}px + 2rem)` }}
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
          {/* Tab reaches it, so the arrow keys can move the picture. On grey, so the buttons in a picture of a white card
              do not look like the dialog's own. */}
          <div
            ref={viewer}
            role="region"
            aria-label="Enlarged screenshot"
            tabIndex={0}
            className="min-h-0 overflow-auto overscroll-contain rounded-b-panel bg-background p-3 -outline-offset-2 sm:p-4"
          >
            {preview}
          </div>
        </div>
      </dialog>
    </>
  );
}
