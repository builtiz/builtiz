'use client';

import { Check, CircleAlert, Info, TriangleAlert, Undo2, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Button } from './ui/button';
import type { Tone } from '../lib/toast-time';

/** The card and the round mark of each tone: the app's own pairs, no new colour (docs/design-system.md, Messages). */
const LOOK: Record<Tone, { card: string; mark: string }> = {
  done: { card: 'border-input-edge bg-card', mark: 'bg-secondary text-foreground' },
  worked: { card: 'border-input-edge bg-card', mark: 'bg-posted text-posted-foreground' },
  news: { card: 'border-input-edge bg-card', mark: 'bg-secondary text-ink-secondary' },
  first: { card: 'border-needs-you-mark/50 bg-needs-you', mark: 'bg-card text-needs-you-foreground' },
  failed: { card: 'border-not-posted-foreground/25 bg-not-posted', mark: 'bg-card text-not-posted-foreground' },
};

/** One mark per tone, the same as a `Notice` of that colour: "i" news, a circled "!" amber, a triangle rose, a tick done. */
function Mark({ tone, offline }: { tone: Tone; offline: boolean }) {
  const icon = 'size-3.5';
  if (tone === 'news') return <Info aria-hidden="true" className={icon} />;
  if (tone === 'first') return <CircleAlert aria-hidden="true" className={icon} />;
  if (tone === 'failed' && offline) return <WifiOff aria-hidden="true" className={icon} />;
  if (tone === 'failed') return <TriangleAlert aria-hidden="true" className={icon} />;
  return <Check aria-hidden="true" className={icon} />;
}

/**
 * One message (`say` in lib/toasts.ts draws it through sonner): a coloured mark, one sentence or two, then Undo (a
 * bordered button with an arrow) or one other button, and Hide. It keeps its own clock, which stops while the pointer
 * or the keyboard is on it, and while the tab is hidden; sonner's stops only for the pointer.
 */
const noSubscription = () => () => undefined;
const notExpired = () => false;

export function MessageCard({
  words,
  tone,
  ms,
  stamp,
  undo,
  undoExpiry,
  action,
  onHide,
  onTimeUp,
}: {
  words: string;
  tone: Tone;
  /** How long it stays (lib/toast-time.ts `messageMs`); Infinity stays until closed. */
  ms: number;
  /** Changes when the same message is said again, so its clock starts over. */
  stamp: number;
  undo?: () => void;
  undoExpiry?: { words: string; subscribe: (listener: () => void) => () => void; getSnapshot: () => boolean };
  action?: { label: string; onClick: () => void };
  onHide: () => void;
  onTimeUp: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const subscribe = useCallback((notify: () => void) => (undoExpiry?.subscribe(() => {
    // A keypress intended for Undo must not activate a different action as the deadline passes.
    if (document.activeElement === undoButton.current) hideButton.current?.focus();
    notify();
  }) ?? noSubscription()), [undoExpiry]);
  const expired = useSyncExternalStore(subscribe, undoExpiry?.getSnapshot ?? notExpired, notExpired);
  const activeUndo = expired ? undefined : undo;
  const timeUp = useRef(onTimeUp);
  timeUp.current = onTimeUp;
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;

  useEffect(() => {
    if (!Number.isFinite(ms)) return;
    let left = ms;
    let startedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointer = false;
    let focus = false;
    const held = () => pointer || focus || document.hidden;
    const run = () => {
      if (timer !== undefined || held()) return;
      startedAt = Date.now();
      timer = setTimeout(() => timeUp.current(), left);
    };
    const hold = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      left = Math.max(1_000, left - (Date.now() - startedAt));
    };
    const changed = () => (held() ? hold() : run());
    const el = card.current;
    const onEnter = () => ((pointer = true), changed());
    const onLeave = () => ((pointer = false), changed());
    const onFocusIn = () => ((focus = true), changed());
    const onFocusOut = (event: FocusEvent) => {
      if (el && event.relatedTarget instanceof Node && el.contains(event.relatedTarget)) return;
      focus = false;
      changed();
    };
    el?.addEventListener('pointerenter', onEnter);
    el?.addEventListener('pointerleave', onLeave);
    el?.addEventListener('focusin', onFocusIn);
    el?.addEventListener('focusout', onFocusOut);
    document.addEventListener('visibilitychange', changed);
    focus = !!el && el.contains(document.activeElement);
    pointer = !!el?.matches(':hover');
    run();
    return () => {
      clearTimeout(timer);
      el?.removeEventListener('pointerenter', onEnter);
      el?.removeEventListener('pointerleave', onLeave);
      el?.removeEventListener('focusin', onFocusIn);
      el?.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [ms, stamp]);

  const look = LOOK[tone];
  // On a phone, give a recovery action its own row so the explanation stays readable.
  const layout = action && !activeUndo ? 'grid grid-cols-[auto_minmax(0,1fr)_auto] gap-y-1 sm:flex' : 'flex';
  return (
    <div
      ref={card}
      data-message={tone}
      className={`mx-auto ${layout} w-full max-w-[40rem] items-center gap-x-2.5 rounded-xl border py-1 pr-1 pl-3 text-body text-foreground shadow-message sm:w-fit sm:py-1.5 sm:pr-1.5 sm:pl-2.5 ${look.card}`}
    >
      <span className={`flex size-6 flex-none items-center justify-center rounded-full ${look.mark}`}>
        <Mark tone={tone} offline={offline} />
      </span>
      <span className="min-w-0 flex-1 py-1 font-medium [overflow-wrap:anywhere]">{expired && undoExpiry ? undoExpiry.words : words}</span>
      {activeUndo ? (
        <Button ref={undoButton} variant="outline" className="h-11 flex-none bg-card px-3.5 font-semibold sm:h-8 sm:px-2.5" onClick={activeUndo}>
          <Undo2 aria-hidden="true" className="text-ink-secondary" />
          Undo
        </Button>
      ) : null}
      {action ? (
        <Button variant="outline" className="col-start-2 row-start-2 h-auto min-h-11 max-w-full flex-none justify-self-start whitespace-normal bg-card px-3.5 py-1 font-semibold [overflow-wrap:anywhere] sm:h-8 sm:min-h-0 sm:px-2.5" onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
      <Button ref={hideButton} variant="ghost" size="icon" aria-label="Hide" className="col-start-3 row-start-1 size-11 flex-none text-ink-secondary hover:bg-foreground/7 sm:size-8" onClick={onHide}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
