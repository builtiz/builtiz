import { useEffect, useState, type RefObject } from 'react';
import { CalendarClock, Check, Pencil, TriangleAlert, WifiOff } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { HeaderState } from '../lib/save-state';

/**
 * Whether the open draft is saved, and the state of its post, at the right of its header (lib/save-state.ts says
 * which). Saved and Saving… are plain words; a state that needs the person, or a post's state, is a pill in its own
 * pair. Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice.
 */
export function SaveStateMark({ state, onSaveProblem }: { state: HeaderState; onSaveProblem?: () => void }) {
  switch (state.kind) {
    case 'none':
      return null;
    case 'saved':
      return (
        <span className="flex h-6 items-center gap-1 text-xs font-medium whitespace-nowrap text-ink-secondary">
          <Check aria-hidden="true" className="size-3.5 text-posted-foreground" />
          {state.words}
        </span>
      );
    case 'saving':
      return (
        <span className="flex h-6 items-center gap-1.5 text-xs font-medium whitespace-nowrap text-ink-secondary">
          <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-ink-secondary" />
          {state.words}
        </span>
      );
    case 'not-saved':
    case 'offline-not-saved':
      return onSaveProblem ? (
        <button type="button" onClick={onSaveProblem} className="rounded-lg pointer-coarse:min-h-11" aria-label={state.words + '. View save problem'} title="View save problem">
          <Badge variant="not-posted" className="h-auto min-h-6 whitespace-normal font-medium">
            {state.kind === 'offline-not-saved' ? <WifiOff aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
            {state.words}
          </Badge>
        </button>
      ) : (
        <Badge variant="not-posted" className="h-6 font-medium">
          {state.kind === 'offline-not-saved' ? <WifiOff aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}
          {state.words}
        </Badge>
      );
    case 'offline':
      return (
        <Badge variant="needs-you" className="h-6 font-medium">
          <WifiOff aria-hidden="true" />
          {state.words}
        </Badge>
      );
    case 'edited':
      return (
        <Badge variant="needs-you" className="h-6 font-medium">
          <Pencil aria-hidden="true" />
          {state.words}
        </Badge>
      );
    case 'scheduled':
    case 'posted': {
      // The full scheduled time also appears in the footer. On a narrow pane keep the state legible.
      const timed = state.kind === 'scheduled' && state.words.startsWith('Scheduled · ') && state.words !== 'Scheduled · waiting';
      return (
        <Badge variant={state.kind} className="h-auto min-h-6 min-w-0 shrink whitespace-normal font-medium" title={state.words}>
          {state.kind === 'posted' ? <Check aria-hidden="true" /> : <CalendarClock aria-hidden="true" />}
          {timed ? (
            <>
              <span className="@max-[520px]/compose:sr-only">{state.words}</span>
              <span aria-hidden="true" className="hidden @max-[520px]/compose:inline">Scheduled</span>
            </>
          ) : <span>{state.words}</span>}
        </Badge>
      );
    }
  }
}

/** One notice for a recoverable save, including when the writer is many screens below the title. */
export function SaveFeedback({ state, retry }: { state: 'offline' | 'failed' | 'retrying' | 'saved'; retry: () => void }) {
  const done = state === 'saved';
  const waiting = state === 'retrying';
  const Mark = done ? Check : state === 'offline' ? WifiOff : TriangleAlert;
  return (
    <Alert
      variant={done ? 'posted' : waiting ? 'note' : 'not-posted'}
      role={done ? 'status' : waiting ? 'none' : 'alert'}
      className="flex min-h-13 items-center gap-2 px-3 py-1 text-xs font-medium"
    >
      {waiting ? <span className="size-2 shrink-0 rounded-full bg-ink-secondary" aria-hidden="true" /> : <Mark className="size-4 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1">
        {done ? 'Saved. Builtiz has your newest text.' : waiting ? 'Saving… Keep this tab open.' : state === 'offline'
          ? 'Offline. Keep this tab open. Builtiz will try again when you’re back online.'
          : "Builtiz couldn't save this draft. Keep this tab open."}
      </span>
      {state === 'failed' ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11 text-foreground"
          onMouseDown={event => event.preventDefault()} onClick={retry}>
          Try again
        </Button>
      ) : null}
    </Alert>
  );
}

const reviewActions = {
  changed_elsewhere: ['Draft changed elsewhere', 'Compare edits'],
  gone: ['Draft not found', 'View options'],
  too_long: ['Draft too long', 'See limit'],
} as const;

/** A comparison can fill the screen. Keep it in the page, with a way back once it scrolls out of view. */
export function SaveProblemLink({ state, notice }: { state: keyof typeof reviewActions; notice: RefObject<HTMLDivElement | null> }) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const element = notice.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => setAway(!entries[entries.length - 1]!.isIntersecting));
    observer.observe(element);
    return () => observer.disconnect();
  }, [notice]);
  if (!away) return null;
  const [problem, action] = reviewActions[state];
  return (
    <div data-save-help={state} className="sticky top-0 z-10 h-0">
      <div className="bg-card py-1">
        <Alert variant="needs-you" role="none" className="flex items-center gap-2 px-3 py-1 text-xs font-medium">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{problem}</span>
          <Button type="button" variant="outline" size="sm" className="min-h-11 text-foreground" onClick={() => {
            notice.current?.focus({ preventScroll: true });
            notice.current?.scrollIntoView({ block: 'start' });
          }}>
            {action}
          </Button>
        </Alert>
      </div>
    </div>
  );
}
