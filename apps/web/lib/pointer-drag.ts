/**
 * Dragging with the pointer, as plain code with tests (pointer-drag.test.ts). The browser's own drag and drop
 * never delivered a drop here (measured 22 Nov: pointerdown, dragstart, pointercancel, dragover, dragend, no
 * drop), so the Calendar follows the pointer itself.
 *
 * - A press does nothing by itself: a card is also a link, and a click must still open it.
 * - The drag begins once the pointer has moved `threshold` pixels from the press.
 * - While dragging, the place under the pointer is named by the screen (`over`); releasing there drops on it.
 *   Releasing anywhere else, or Escape, changes nothing.
 * - The click a browser sends after the release is swallowed once, and only after a real drag. A drag called
 *   off with Escape still ends with a release: its click is swallowed too, so the card does not open.
 */
export interface PointerDragState<T> {
  /** What is dragged, once the drag has begun. Null while only pressed. */
  item: T | null;
  /** The place under the pointer, by its key. */
  over: string | null;
}

export const DRAG_THRESHOLD = 6;

export function createPointerDrag<T>(publish: (state: PointerDragState<T>) => void, threshold = DRAG_THRESHOLD) {
  let pressed: T | null = null;
  let start = { x: 0, y: 0 };
  let dragging = false;
  let over: string | null = null;
  let swallow = false;
  let calledOff = false;

  const reset = () => {
    const was = dragging;
    pressed = null;
    dragging = false;
    over = null;
    if (was) publish({ item: null, over: null });
  };

  return {
    /** The primary button went down on something that can be dragged. */
    press(item: T, x: number, y: number): void {
      pressed = item;
      start = { x, y };
      dragging = false;
      over = null;
      swallow = false;
      calledOff = false;
    },
    /** The pointer moved; `place` is the drop place under it, if any. Answers true while a drag is on. */
    move(x: number, y: number, place: string | null): boolean {
      if (pressed === null) return false;
      if (!dragging) {
        if (Math.hypot(x - start.x, y - start.y) < threshold) return false;
        dragging = true;
        over = place;
        publish({ item: pressed, over });
        return true;
      }
      if (place !== over) {
        over = place;
        publish({ item: pressed, over });
      }
      return true;
    },
    /**
     * The button came up. Answers what was dragged and the place it was over, or null when there was no drag or
     * it was called off. After a real drag, also a called-off one, the click that follows is swallowed.
     */
    release(): { item: T; place: string | null } | null {
      const dropped = dragging && pressed !== null ? { item: pressed, place: over } : null;
      swallow = dragging || calledOff;
      calledOff = false;
      reset();
      return dropped;
    },
    /**
     * Escape, or the window lost the pointer: nothing is dropped. The button is still down, so the screen keeps
     * listening until `release`: the click after that release is the one to swallow.
     */
    cancel(): void {
      calledOff = calledOff || dragging;
      reset();
    },
    /** True from a called-off drag until its button comes up. */
    awaitingRelease: () => calledOff,
    /** True while a drag is on. */
    dragging: () => dragging,
    /** Asked by the click that follows: true once after a real drag, so the card's link does not open. */
    swallowClick(): boolean {
      const was = swallow;
      swallow = false;
      return was;
    },
  };
}
