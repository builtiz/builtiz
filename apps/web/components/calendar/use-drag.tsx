'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { readDropKey, type Drop } from '../../lib/calendar-dates';
import { createPointerDrag, type PointerDragState } from '../../lib/pointer-drag';
import { timeWords } from '../../lib/schedule-times';
import type { DragControl, Dragged } from './drag';

/** The drop place under a point of the screen, by its key. */
function placeAt(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest('[data-drop]')?.getAttribute('data-drop') ?? null;
}

/**
 * The Calendar's drag with a mouse or a trackpad, by pointer events (lib/pointer-drag.ts holds the rules). A small
 * copy of the card follows the pointer; the place under it is highlighted; releasing there drops, Escape cancels.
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
      let captured = false;

      const onMove = (move: globalThis.PointerEvent) => {
        if (move.pointerId !== pointer) return;
        at.current = { x: move.clientX, y: move.clientY };
        if (!machine.move(move.clientX, move.clientY, placeAt(move.clientX, move.clientY))) return;
        if (!captured) {
          captured = true;
          // Every later move and the release come here, whatever is under the pointer. No text is selected meanwhile.
          try {
            source.setPointerCapture(pointer);
          } catch {
            // The pointer is already gone: the window listeners still follow it.
          }
          document.body.style.userSelect = 'none';
          document.body.style.cursor = 'grabbing';
        }
        move.preventDefault();
        place();
      };
      const end = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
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
        const target = result ? readDropKey(result.place) : null;
        if (result && target) dropped.current(result.item, target);
      };
      const onCancel = (cancel: globalThis.PointerEvent) => {
        if (cancel.pointerId !== pointer) return;
        machine.cancel();
        end();
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || !machine.dragging()) return;
        key.preventDefault();
        key.stopPropagation();
        machine.cancel();
        end();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      stop.current = () => {
        machine.cancel();
        end();
      };
    },
    [enabled, machine],
  );
  // Leaving the Calendar in the middle of a drag ends it.
  useEffect(() => () => stop.current?.(), []);

  const drag: DragControl = useMemo(
    () => ({
      enabled,
      dragged: state.item,
      over: state.over,
      press,
      swallowClick: (event: MouseEvent) => {
        if (!machine.swallowClick()) return;
        event.preventDefault();
        event.stopPropagation();
      },
    }),
    [enabled, machine, press, state.item, state.over],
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
        className="pointer-events-none fixed top-0 left-0 z-50 max-w-56 truncate rounded-lg border bg-card px-2.5 py-1.5 text-xs font-semibold shadow-card ring-2 ring-ring"
      >
        {words}
      </div>
    ) : null,
  };
}
