'use client';

import { useRef, useState } from 'react';
import { dividerWords, RAIL_DEFAULT, RAIL_MAX, RAIL_MIN, RAIL_STEP, railWidth } from '../lib/network-rail';

/**
 * The line between the words and "Posting to": drag it, or with the keyboard ← → (16 px), Home (widest), End
 * (narrowest), Enter or a double-click (back to 360). A press without a drag on the strip left or right of the grip
 * moves the line 16 px that way, so one press does what a drag does (WCAG 2.5.7). The rail is 320 to 560 px and the words never under 480
 * (lib/network-rail.ts `railWidth`). Built on pointer events, so a real drag is what moves it; Escape during a
 * drag puts it back.
 */
/** A press that moves less than this is a press, not a drag. */
const PRESS_SLOP = 4;
/** A press this close to the line is on the grip itself, which steps nowhere. */
const GRIP_HALF = 3;

export function RailDivider({
  width,
  room,
  onWidth,
  onReset,
  controls,
}: {
  /** The rail's width now. */
  width: number;
  /** The room the words and the rail share, measured. */
  room: number;
  /** A new width; `keep`: the drag or key ended, so it is kept. */
  onWidth: (width: number, keep: boolean) => void;
  /** Back to the usual width: told to screen readers. */
  onReset: () => void;
  controls: string;
}) {
  const drag = useRef<{ x: number; from: number; side: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const set = (next: number, keep: boolean) => onWidth(railWidth(next, room), keep);
  const most = railWidth(RAIL_MAX, room);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      aria-label="Width of the words and of Posting to"
      aria-controls={controls}
      aria-valuenow={room - width}
      aria-valuemin={room - most}
      aria-valuemax={room - RAIL_MIN}
      aria-valuetext={dividerWords(room - width, width)}
      data-drag={dragging ? '' : undefined}
      className="group relative z-[6] w-0 flex-none cursor-col-resize touch-none focus:outline-hidden before:absolute before:inset-y-0 before:-left-3 before:w-6 after:absolute after:inset-y-0 after:-left-px after:w-[3px] after:bg-foreground after:opacity-0 after:transition-opacity after:duration-150 hover:after:opacity-100 focus-visible:after:opacity-100 data-drag:after:opacity-100"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const line = event.currentTarget.getBoundingClientRect().left;
        const side = event.clientX - line;
        drag.current = { x: event.clientX, from: width, side: Math.abs(side) <= GRIP_HALF ? 0 : Math.sign(side) };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        set(drag.current.from - (event.clientX - drag.current.x), false);
      }}
      onPointerUp={(event) => {
        if (!drag.current) return;
        const { x, from, side } = drag.current;
        drag.current = null;
        setDragging(false);
        const moved = event.clientX - x;
        // A press beside the grip: one step toward that side (left widens the rail, as ← does).
        if (Math.abs(moved) < PRESS_SLOP) set(side === 0 ? from : from - side * RAIL_STEP, true);
        else set(from - moved, true);
      }}
      onPointerCancel={() => {
        if (!drag.current) return;
        set(drag.current.from, true);
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => {
        set(RAIL_DEFAULT, true);
        onReset();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drag.current) {
          event.preventDefault();
          set(drag.current.from, true);
          drag.current = null;
          setDragging(false);
          return;
        }
        const step = { ArrowLeft: RAIL_STEP, ArrowRight: -RAIL_STEP }[event.key];
        if (step === undefined && !['Home', 'End', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        set(step !== undefined ? width + step : event.key === 'Home' ? RAIL_MAX : event.key === 'End' ? RAIL_MIN : RAIL_DEFAULT, true);
        if (event.key === 'Enter') onReset();
      }}
    >
      <i aria-hidden="true" className="absolute top-1/2 -left-0.5 z-[1] -mt-4 h-8 w-[5px] rounded-[3px] bg-input-edge shadow-[0_0_0_2px_var(--card)] transition-colors duration-150 group-hover:bg-foreground group-focus-visible:bg-foreground group-data-drag:bg-foreground" />
    </div>
  );
}
