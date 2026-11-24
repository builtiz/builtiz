import type { PostSummary } from '@builtiz/contracts';
import type { MouseEvent, PointerEvent } from 'react';
import { dropKey, pastKey, placeTakes, type Drop } from '../../lib/calendar-dates';

/** What is being dragged on the Calendar: a scheduled post, or a draft from the tray. */
/** A post's block may hold several accounts (`group`, its rows): a drag moves every account still waiting in it. */
export type Dragged = { kind: 'post'; post: PostSummary; group?: PostSummary[] } | { kind: 'draft'; id: string; words: string };

/**
 * The Calendar's drag, handed to each view (use-drag.tsx; the rules are in lib/pointer-drag.ts). `enabled` is false
 * on a touch screen: posts move with the card's "…" menu there.
 */
export interface DragControl {
  enabled: boolean;
  /** What is dragged, once the pointer has moved far enough. */
  dragged: Dragged | null;
  /** The key of the drop place under the pointer. */
  over: string | null;
  /** Why what is dragged cannot move (a posted post), as a sentence; null when it can. */
  blocked: string | null;
  press(item: Dragged, event: PointerEvent): void;
  /** For the click that follows a drag: it must not open the card. */
  swallowClick(event: MouseEvent): void;
}

/** A drag that does nothing, where things only open (the drafts sheet). */
export const NO_DRAG: DragControl = { enabled: false, dragged: null, over: null, blocked: null, press: () => undefined, swallowClick: () => undefined };

/** What makes a card or a tray draft something to drag. The browser's own link drag is turned off. */
export function dragSource(drag: DragControl, item: Dragged, movable: boolean) {
  const base = { draggable: false, onDragStart: (event: { preventDefault(): void }) => event.preventDefault() };
  if (!movable) return base;
  return { ...base, onPointerDown: (event: PointerEvent) => drag.press(item, event), onClickCapture: drag.swallowClick };
}

/**
 * What marks an element as a place under a drag, with no handlers. A day or a time that can take the drop is
 * `data-drop` and, under the pointer, `data-over`. A day that has passed is marked too (`past:`), so releasing on
 * it can say why nothing moved; while something that could move is dragged it is `data-drag-no` (dimmed).
 */
export function dropPlace(drag: DragControl, target: Drop, allowed: boolean) {
  if (!drag.enabled) return {};
  if (!allowed) return target.kind === 'day' ? { 'data-drop': pastKey(target.date), 'data-drag-no': drag.dragged && !drag.blocked ? '' : undefined } : {};
  const key = dropKey(target);
  return { 'data-drop': key, 'data-over': drag.dragged && drag.over === key && placeTakes(drag.blocked, key) ? '' : undefined };
}
