'use client';

import { RULES } from '@builtiz/connectors/rules';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { droppedPlan, droppedWords, type DroppedDraft } from '../../lib/calendar-moves';
import { targetsLine } from '../../lib/schedule-actions';
import { whenWords, zoneSentence } from '../../lib/schedule-times';
import { placeLine } from '../../lib/social-accounts';
import { useCalendarActions } from './calendar-actions';

/**
 * After a draft is dropped on the Calendar: its words (each network's own words too), and one orange button that
 * schedules it at the time it says. This press is the approval, as Schedule is in the composer. When no chosen
 * account can take it, the dialog says why, the button is not offered as ready, and the draft can be opened.
 */
export function DropDialog({
  draft,
  problem,
  opens,
  at,
  known,
  zone,
  now,
  onConfirm,
  onClose,
  onCloseAutoFocus,
}: {
  /** How many social accounts the person has, connected or not: the line says "right now" when none of them is connected. */
  known: number;
  /** Null while the draft is read. */
  draft: DroppedDraft | null;
  problem: string | null;
  /** The draft to open when its refusal is fixed in the draft itself (no account chosen, words that do not fit). */
  opens?: string | null;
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
  // Where it goes, worked out with the draft: the accounts whose words fit, and those left out with why.
  const plan = draft ? droppedPlan(draft) : null;
  const words = draft && plan ? droppedWords(draft, plan.targets) : null;
  const blocked = plan?.blocked ?? false;
  const actions = useCalendarActions();
  const confirm = async () => {
    if (busy.current || !draft || blocked) return;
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
            {words?.shared != null ? <p className="line-clamp-6 whitespace-pre-wrap text-ink-secondary [overflow-wrap:anywhere]">{words.shared}</p> : null}
            {/* A network with words of its own posts those: the press approves them too. */}
            {words?.own.map((own) => (
              <div key={own.network} className="mt-1 flex flex-col gap-0.5">
                <span className="text-xs font-semibold">{`${RULES[own.network].name} posts its own words:`}</span>
                <p className="line-clamp-6 whitespace-pre-wrap text-ink-secondary [overflow-wrap:anywhere]">{own.text}</p>
              </div>
            ))}
            {/* Where it will appear, before the press that approves it, and what is left out. When nothing can go, the reasons below are the line. */}
            {blocked ? null : <p className="mt-1 text-xs text-ink-secondary">{plan && plan.targets.length > 0 ? targetsLine(plan.targets) : placeLine(null, known)}</p>}
            {plan?.left.map((left) => (
              <p key={left.account.id} className="text-xs text-not-posted-foreground">
                {left.reason}
              </p>
            ))}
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
            <Button size="lg" variant={problem || blocked ? 'secondary' : 'default'} className="w-full aria-disabled:opacity-60" aria-disabled={waiting || blocked || undefined} onClick={() => void confirm()}>
              {waiting ? 'Scheduling…' : `Schedule for ${when}`}
            </Button>
          ) : null}
          {/* Nothing fits as it is: the draft is opened to cut its words or choose other accounts. */}
          {(draft && blocked) || (!draft && problem && opens) ? (
            <Button asChild size="lg" variant="secondary" className="w-full">
              <Link href={actions.postHref(draft?.id ?? opens!)} scroll={false} onClick={onClose}>
                Open draft
              </Link>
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
