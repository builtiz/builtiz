import type { PostSummary } from '@builtiz/contracts';
import type { DragEvent } from 'react';
import type { Drop } from '../../lib/calendar-dates';

/** What is being dragged on the Calendar: a scheduled post, or a draft from the tray. */
export type Dragged = { kind: 'post'; post: PostSummary } | { kind: 'draft'; id: string };

/** The Calendar's drag, handed to each view. `enabled` is false on a touch screen: posts move with Change time there. */
export interface DragControl {
  enabled: boolean;
  /** What is dragged, as drawn (one frame late, for the faded card). */
  dragged: Dragged | null;
  /** What is dragged at this moment: drops read this, never the drawn state. */
  current(): Dragged | null;
  start(dragged: Dragged, event: DragEvent): void;
  end(): void;
  drop(target: Drop): void;
}

/** Starts a drag: the browser needs some data to drag at all, and shows a move, not a copy. */
export function beginDrag(event: DragEvent, id: string): void {
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', id);
}

/** The handlers that make an element a place to drop on, when the thing dragged may land there. */
export function dropTarget(drag: DragControl, target: Drop, allowed: boolean, setOver: (over: boolean) => void) {
  if (!drag.enabled || !allowed) return {};
  return {
    onDragOver: (event: DragEvent) => {
      // Only Builtiz's own cards and drafts land here; a file or text dragged in from elsewhere does not.
      if (!drag.current()) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      if (!drag.current()) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      drag.drop(target);
    },
  };
}
