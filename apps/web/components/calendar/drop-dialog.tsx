'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import type { DroppedDraft } from '../../lib/calendar-moves';
import type { SocialAccount } from '@builtiz/contracts';
import { whenWords, zoneSentence } from '../../lib/schedule-times';
import { placeLine } from '../../lib/social-accounts';

/**
 * After a draft is dropped on the Calendar: its words, and one blue button that schedules it at the time it says.
 * This press is the approval, as Schedule is in the composer.
 */
export function DropDialog({
  draft,
  problem,
  at,
  account,
  known,
  zone,
  now,
  onConfirm,
  onClose,
  onCloseAutoFocus,
}: {
  /** How many social accounts the person has, connected or not: the line says "right now" when none of them is connected. */
  known: number;
  /** The social account the post will go to; null is the test network. Known once the draft is read. */
  account: SocialAccount | null;
  /** Null while the draft is read. */
  draft: DroppedDraft | null;
  problem: string | null;
  at: number;
  zone: string;
  now: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /** Where the keyboard goes when the dialog closes: the new card, once the draft is scheduled. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [waiting, setWaiting] = useState(false);
  const busy = useRef(false);
  const when = whenWords(at, zone, now);
  const confirm = async () => {
    if (busy.current || !draft) return;
    busy.current = true;
    setWaiting(true);
    await onConfirm();
    busy.current = false;
    setWaiting(false);
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] gap-4 overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">Schedule this draft?</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{zoneSentence(zone)}</DialogDescription>
        </div>
        {draft ? (
          <div className="flex flex-col gap-1 rounded-lg bg-background px-3 py-2.5">
            {draft.title ? <span className="font-semibold">{draft.title}</span> : null}
            <p className="line-clamp-6 whitespace-pre-wrap text-ink-secondary [overflow-wrap:anywhere]">{draft.text}</p>
            {/* Where it will appear, before the press that approves it. */}
            <p className="mt-1 text-xs text-ink-secondary">{placeLine(account, known)}</p>
          </div>
        ) : problem ? null : (
          <div className="flex flex-col gap-2">
            <span role="status" className="sr-only">
              Opening the draft…
            </span>
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-full" />
          </div>
        )}
        <p aria-live="assertive" className={problem ? 'text-not-posted-foreground' : 'sr-only'}>
          {problem}
        </p>
        <div className="flex flex-col gap-2">
          {draft ? (
            <Button size="lg" variant={problem ? 'secondary' : 'default'} className="w-full" aria-disabled={waiting} onClick={() => void confirm()}>
              {waiting ? 'Scheduling…' : `Schedule for ${when}`}
            </Button>
          ) : null}
          <Button size="lg" variant="secondary" className="w-full" onClick={onClose}>
            Keep as draft
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
