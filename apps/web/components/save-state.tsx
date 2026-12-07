import { CalendarClock, Check, Pencil, TriangleAlert, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { HeaderState } from '../lib/save-state';

/**
 * Whether the open draft is saved, and the state of its post, at the right of its header (lib/save-state.ts says
 * which). Saved and Saving… are plain words; a state that needs the person, or a post's state, is a pill in its own
 * pair. Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice.
 */
export function SaveStateMark({ state }: { state: HeaderState }) {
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
      return (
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
    case 'posted':
      return (
        // Cut at the end on a narrow pane, so the header stays one row ("Scheduled · Wed, Nov 25, 7:3…"); the full words are its title.
        <Badge variant={state.kind} className="h-6 min-w-0 shrink font-medium" title={state.words}>
          {state.kind === 'posted' ? <Check aria-hidden="true" /> : <CalendarClock aria-hidden="true" />}
          <span className="truncate">{state.words}</span>
        </Badge>
      );
  }
}
