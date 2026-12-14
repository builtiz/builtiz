'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { cannotMove, placeTakes, releaseAnswer, type Drop } from '../../lib/calendar-dates';
import { say } from '../../lib/toasts';
import { createPointerDrag, type PointerDragState } from '../../lib/pointer-drag';
import { timeWords } from '../../lib/schedule-times';
import type { DragControl, Dragged } from './drag';

/** Why a dragged thing cannot move, or null: a post that is posted, posting or failed stays where it is. */
const blockedOf = (item: Dragged) => (item.kind === 'post' ? cannotMove(item.post, item.group) : null);

/** The drop place under a point of the screen, by its key. */
function placeAt(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest('[data-drop]')?.getAttribute('data-drop') ?? null;
}

/**
 * The Calendar's drag with a mouse or a trackpad, by pointer events (lib/pointer-drag.ts holds the rules). A small
 * copy of the card follows the pointer; the place under it is highlighted; releasing there drops, Escape cancels.
 * A drag always answers (lib/calendar-dates.ts `releaseAnswer`): a post that cannot move is picked up too, looks
 * that way, and says why on release; a release on a day that has passed says so.
 * Answers the control the views use, and the floating copy to draw.
 */
export function useCalendarDrag(enabled: boolean, zone: string, onDrop: (item: Dragged, target: Drop) => void): { drag: DragControl; ghost: ReactNode } {
  const [state, setState] = useState<PointerDragState<Dragged>>({ item: null, over: null });
  const [machine] = useState(() => createPointerDrag<Dragged>(setState));
  const ghost = useRef<HTMLDivElement | null>(null);
  const at = useRef({ x: 0, y: 0 });
  const stop = useRef<(() => void) | null>(null);
  const dropped = useRef(onDrop);
  dropped.current = onDrop;

  const place = () => {
    if (ghost.current) ghost.current.style.transform = `translate(${at.current.x + 12}px, ${at.current.y + 12}px)`;
  };

  const press = useCallback(
    (item: Dragged, event: PointerEvent) => {
      // The main button of a mouse or trackpad only. A touch screen moves posts with the "…" menu.
      if (!enabled || event.button !== 0 || event.pointerType === 'touch') return;
      stop.current?.();
      const source = event.currentTarget as HTMLElement;
      const pointer = event.pointerId;
      machine.press(item, event.clientX, event.clientY);
      const blocked = blockedOf(item);
      let captured = false;
      // The cursor says whether a release here does anything. A captured pointer shows its source's cursor.
      const point = (cursor: string) => {
        document.body.style.cursor = cursor;
        source.style.cursor = cursor;
      };

      const onMove = (move: globalThis.PointerEvent) => {
        if (move.pointerId !== pointer) return;
        at.current = { x: move.clientX, y: move.clientY };
        const under = placeAt(move.clientX, move.clientY);
        if (!machine.move(move.clientX, move.clientY, under)) return;
        if (!captured) {
          captured = true;
          // Every later move and the release come here, whatever is under the pointer. No text is selected meanwhile.
          try {
            source.setPointerCapture(pointer);
          } catch {
            // The pointer is already gone: the window listeners still follow it.
          }
          document.body.style.userSelect = 'none';
        }
        point(blocked || (under !== null && !placeTakes(null, under)) ? 'not-allowed' : 'grabbing');
        move.preventDefault();
        place();
      };
      // The page scrolled under a still pointer: the place under it is another one now.
      const onScroll = () => {
        if (machine.dragging()) machine.move(at.current.x, at.current.y, placeAt(at.current.x, at.current.y));
      };
      /** The look of a drag goes: the cursor, the text selection, the hold on the pointer. */
      const calm = () => {
        document.body.style.userSelect = '';
        point('');
        if (captured && source.hasPointerCapture(pointer)) source.releasePointerCapture(pointer);
        captured = false;
      };
      const end = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onLost);
        window.removeEventListener('blur', onLost);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('keydown', onKey, true);
        calm();
        stop.current = null;
        // A click follows a release at once. If none came (released off the card), the next click is not swallowed.
        window.setTimeout(() => machine.swallowClick(), 0);
      };
      const onUp = (up: globalThis.PointerEvent) => {
        if (up.pointerId !== pointer) return;
        // Asked again at the release: the last move may be a moment old.
        if (machine.dragging()) machine.move(up.clientX, up.clientY, placeAt(up.clientX, up.clientY));
        const result = machine.release();
        end();
        if (!result) return;
        const answer = releaseAnswer(blocked, result.place);
        if (answer.kind === 'say') say(answer.message, { tone: 'news' });
        if (answer.kind === 'drop') dropped.current(result.item, answer.target);
      };
      // The browser took the pointer away, or the window lost it: no release will come, so the drag ends here.
      const onLost = (lost: Event) => {
        if (lost instanceof PointerEvent && lost.pointerId !== pointer) return;
        machine.cancel();
        machine.release();
        end();
      };
      // Escape calls the drag off, but the button is still down: the listeners stay until it comes up, so the
      // click after that release is swallowed and the card does not open (lib/pointer-drag.ts).
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || !machine.dragging()) return;
        key.preventDefault();
        key.stopPropagation();
        machine.cancel();
        calm();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onLost);
      window.addEventListener('blur', onLost);
      window.addEventListener('scroll', onScroll, { capture: true, passive: true });
      window.addEventListener('keydown', onKey, true);
      stop.current = () => {
        machine.cancel();
        machine.release();
        end();
      };
    },
    [enabled, machine],
  );
  const swallowClick = useCallback(
    (event: MouseEvent) => {
      if (!machine.swallowClick()) return;
      event.preventDefault();
      event.stopPropagation();
    },
    [machine],
  );
  // Leaving the Calendar in the middle of a drag ends it.
  useEffect(() => () => stop.current?.(), []);

  const drag: DragControl = useMemo(
    () => ({
      enabled,
      dragged: state.item,
      over: state.over,
      blocked: state.item ? blockedOf(state.item) : null,
      press,
      swallowClick,
    }),
    [enabled, press, state.item, state.over, swallowClick],
  );

  const item = state.item;
  const words = item ? (item.kind === 'post' ? `${timeWords(Date.parse(item.post.publishAt), zone)} · ${item.post.excerpt || item.post.title || 'No text yet'}` : item.words) : '';
  return {
    drag,
    ghost: item ? (
      <div
        ref={(node) => {
          ghost.current = node;
          place();
        }}
        aria-hidden="true"
        className={`pointer-events-none fixed top-0 left-0 z-50 max-w-56 truncate rounded-lg border px-2.5 py-1.5 text-xs shadow-card ${
          blockedOf(item) ? 'border-dashed bg-muted text-muted-foreground' : 'bg-card font-semibold ring-2 ring-ring'
        }`}
      >
        {words}
      </div>
    ) : null,
  };
}
