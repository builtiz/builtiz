'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { loadDrafts, loadMoreDrafts, useDrafts } from '../../lib/drafts-store';
import { Section, SectionHeader } from '../section';
import { beginDrag, type DragControl } from './drag';

const HINT = 'Drag a draft onto a day or a suggested time to schedule it, or open a draft and press Schedule.';
const OPEN_HINT = 'Open a draft and press Schedule.';

/**
 * Beside Week and Day from 1280 px: the drafts, from the same list Write shows. A draft dragged onto a day or a
 * suggested time is scheduled there after one press. Each one also opens, to schedule it from the composer.
 */
export function DraftsTray({ drag }: { drag: DragControl }) {
  const { total } = useDrafts();
  return (
    <Section aria-label="Drafts" className="hidden w-tray shrink-0 self-start xl:sticky xl:top-3.5 xl:flex xl:max-h-[calc(100dvh-28px)]">
      <SectionHeader title={total ? `Drafts (${total})` : 'Drafts'} />
      <p className="px-4 pt-2.5 text-xs text-ink-secondary">{drag.enabled ? HINT : OPEN_HINT}</p>
      <DraftsList drag={drag} />
    </Section>
  );
}

/** Below 1280 px: the same drafts in a sheet, opened from the toolbar's "Drafts" button. A draft opens to be scheduled. */
export function DraftsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { total } = useDrafts();
  const still: DragControl = { enabled: false, dragged: null, current: () => null, start: () => undefined, end: () => undefined, drop: () => undefined };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-hidden max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">{total ? `Drafts (${total})` : 'Drafts'}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{OPEN_HINT}</DialogDescription>
        </div>
        <DraftsList drag={still} />
      </DialogContent>
    </Dialog>
  );
}

function DraftsList({ drag }: { drag: DragControl }) {
  const { status, drafts, next, loadingMore } = useDrafts();
  return (
    <>
      {status === 'loading' ? (
        <div className="flex flex-col gap-3 p-4">
          <span role="status" className="sr-only">
            Loading your drafts…
          </span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : null}
      {status === 'failed' ? (
        <div role="alert" className="flex flex-col gap-2 p-4 text-ink-secondary">
          <p>Builtiz couldn't load your drafts. Nothing was changed.</p>
          <Button variant="secondary" className="w-fit" onClick={() => loadDrafts()}>
            Try again
          </Button>
        </div>
      ) : null}
      {status === 'ready' && drafts.length === 0 ? <p className="p-4 text-ink-secondary">No drafts yet. Write one with New post.</p> : null}
      {status === 'ready' && drafts.length > 0 ? (
        <ul className="flex min-h-0 flex-col gap-1 overflow-y-auto p-2">
          {drafts.map((draft) => (
            <li key={draft.id}>
              <Link
                href={`/drafts/${draft.id}`}
                draggable={drag.enabled}
                onDragStart={drag.enabled ? (event) => (beginDrag(event, draft.id), drag.start({ kind: 'draft', id: draft.id }, event)) : undefined}
                onDragEnd={drag.enabled ? drag.end : undefined}
                data-dragging={drag.dragged?.kind === 'draft' && drag.dragged.id === draft.id ? '' : undefined}
                className={`flex flex-col gap-0.5 rounded-lg border bg-card px-2.5 py-2 outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-dragging:opacity-50 pointer-coarse:min-h-11 ${drag.enabled ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                <span className="truncate font-semibold">{draft.title || draft.excerpt || 'Untitled draft'}</span>
                {draft.title ? <span className="line-clamp-2 text-xs text-ink-secondary [overflow-wrap:anywhere]">{draft.excerpt || 'No text yet'}</span> : null}
              </Link>
            </li>
          ))}
          {next !== null ? (
            <li>
              <Button variant="secondary" className="w-full" aria-disabled={loadingMore} onClick={loadMoreDrafts}>
                {loadingMore ? 'Loading more drafts…' : 'Show more drafts'}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </>
  );
}
