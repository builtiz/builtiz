'use client';

import { X } from 'lucide-react';
import { useId, useRef, type MouseEvent, type ReactNode } from 'react';
import { TEXT_LINK } from './text-link';

export function GuideImageZoom({ href, width, thumbnail, preview, zoomLink }: {
  href: string;
  width: number;
  thumbnail: ReactNode;
  preview: ReactNode;
  zoomLink?: ReactNode;
}) {
  const opener = useRef<HTMLAnchorElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const viewer = dialog.current;
    if (typeof viewer?.showModal !== 'function') return;
    viewer.showModal();
    event.preventDefault();
  };

  return (
    <>
      {zoomLink ? (
        <div className="mx-auto w-full text-center" style={{ maxWidth: width }}>
          <div className="rounded-panel bg-card shadow-lift">{thumbnail}</div>
          <a ref={opener} href={href} onClick={open} className={`mt-2 inline-flex min-h-11 items-center justify-center gap-2 text-body ${TEXT_LINK}`}>
            {zoomLink}
          </a>
        </div>
      ) : (
        <a
          ref={opener}
          href={href}
          onClick={open}
          className="group/zoom relative mx-auto block w-full cursor-zoom-in rounded-panel bg-card shadow-lift"
          style={{ maxWidth: width }}
        >
          {thumbnail}
        </a>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-auto rounded-panel bg-card p-0 text-foreground shadow-lift backdrop:bg-foreground/60"
        onClose={() => opener.current?.focus({ preventScroll: true })}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="p-3 sm:p-4">
          <div className="mb-2 flex min-w-0 items-center justify-between gap-3">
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
          {preview}
        </div>
      </dialog>
    </>
  );
}
