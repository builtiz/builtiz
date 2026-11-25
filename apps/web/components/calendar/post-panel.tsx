'use client';

import type { Post } from '@builtiz/contracts';
import dynamic from 'next/dynamic';
import { useMemo, useRef } from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { panelComposer, type Panel } from '../../lib/calendar-address';
import type { ComposerPanel } from '../composer';

/** True once the composer's code is here. */
let composerHere = false;
/** The composer's code: fetched once the Calendar has drawn (preloadComposer), not with the Calendar's first JavaScript. */
const loadComposer = () =>
  import('../composer').then((piece) => {
    composerHere = true;
    return piece;
  });
/** Called by the Calendar when it is idle, so the panel opens on code already here. */
export const preloadComposer = () => void loadComposer().catch(() => undefined);

/** While the composer's code arrives (only when the panel is opened before the Calendar was idle): its shape. */
function ComposerLoading() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-6">
      <span role="status" className="sr-only">
        Loading…
      </span>
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="mt-auto h-11 w-full" />
    </div>
  );
}

const Composer = dynamic(() => loadComposer().then((piece) => piece.Composer), { ssr: false, loading: ComposerLoading });

/**
 * A post, a draft or a new post, open over the Calendar in a panel. The Calendar stays behind it on the same view,
 * date and scroll; the address names what is open, so Back closes it and a reload opens it again. The composer in
 * it is the one Write uses, with all its rules (lib/draft-saver.ts).
 */
export function PostPanel({
  panel,
  onClose,
  onCreated,
  onScheduled,
  onOpen,
  onNew,
}: {
  panel: Panel;
  onClose: () => void;
  /** A new post was saved for the first time: the address now names its draft. */
  onCreated: (draftId: string) => void;
  onScheduled: (post: Post) => void;
  /** Another draft opens in this panel. */
  onOpen: (draftId: string) => void;
  /** "Write another": a new post opens in this panel. */
  onNew: () => void;
}) {
  // A new post that gets its id stays the same composer: the address changes under it, the typing goes on.
  const born = useRef<{ key: string; draftId: string } | null>(null);
  const { key, draftId, isNew } = panelComposer(panel, born.current);
  const inPanel: ComposerPanel = useMemo(
    () => ({
      onClose,
      onCreated: (draftId) => {
        born.current = { key, draftId };
        onCreated(draftId);
      },
      onScheduled,
      onOpen,
      onNew,
    }),
    [key, onClose, onCreated, onNew, onOpen, onScheduled],
  );
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* A place, not a question: Command or Control with Z works inside it (lib/schedule-bar.ts coveredFor). */}
      <SheetContent
        data-place
        title={isNew ? 'New post' : 'Post'}
        // Opened before the composer's code arrived (a reload with the panel open): the keyboard goes to the panel
        // itself, not to Close, so a key pressed meanwhile closes nothing; the composer places it once it is drawn.
        onOpenAutoFocus={(event) => {
          if (composerHere) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <Composer key={key} draftId={draftId} startAt={panel.kind === 'new' ? panel.at : undefined} panel={inPanel} />
      </SheetContent>
    </Sheet>
  );
}
