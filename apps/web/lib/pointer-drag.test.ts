import { describe, expect, it } from 'vitest';
import { createPointerDrag, type PointerDragState } from './pointer-drag';

function setUp() {
  const states: PointerDragState<string>[] = [];
  return { drag: createPointerDrag<string>((state) => states.push(state)), states };
}

describe('dragging with the pointer', () => {
  it('a press and a small move is not a drag: nothing is marked, and the click opens the card', () => {
    const { drag, states } = setUp();
    drag.press('a', 100, 100);
    expect(drag.move(103, 102, 'day:2026-11-24')).toBe(false);
    expect(drag.release()).toBeNull();
    expect(states).toEqual([]);
    expect(drag.swallowClick()).toBe(false);
  });

  it('begins after 6 pixels, names the place under the pointer, and drops on it', () => {
    const { drag, states } = setUp();
    drag.press('a', 100, 100);
    expect(drag.move(106, 100, null)).toBe(true);
    drag.move(200, 150, 'day:2026-11-24');
    drag.move(210, 150, 'day:2026-11-24');
    drag.move(300, 150, 'time:42');
    expect(states).toEqual([
      { item: 'a', over: null },
      { item: 'a', over: 'day:2026-11-24' },
      { item: 'a', over: 'time:42' },
    ]);
    expect(drag.release()).toEqual({ item: 'a', place: 'time:42' });
    expect(states.at(-1)).toEqual({ item: null, over: null });
    expect(drag.dragging()).toBe(false);
  });

  it('released over nothing, it drops nowhere', () => {
    const { drag } = setUp();
    drag.press('a', 0, 0);
    drag.move(50, 0, 'day:2026-11-24');
    drag.move(90, 0, null);
    expect(drag.release()).toEqual({ item: 'a', place: null });
  });

  it('Escape cancels: the release that follows drops nothing', () => {
    const { drag, states } = setUp();
    drag.press('a', 0, 0);
    drag.move(50, 0, 'day:2026-11-24');
    drag.cancel();
    expect(states.at(-1)).toEqual({ item: null, over: null });
    expect(drag.move(60, 0, 'day:2026-11-25')).toBe(false);
    expect(drag.release()).toBeNull();
  });

  it('swallows the click once after a real drag, and never the next click', () => {
    const { drag } = setUp();
    drag.press('a', 0, 0);
    drag.move(50, 0, 'day:2026-11-24');
    drag.release();
    expect(drag.swallowClick()).toBe(true);
    expect(drag.swallowClick()).toBe(false);
    // A new press starts clean.
    drag.press('a', 0, 0);
    drag.release();
    expect(drag.swallowClick()).toBe(false);
  });

  it('Escape mid-drag, then the release: the click after that release is swallowed, so the card does not open', () => {
    const { drag } = setUp();
    drag.press('a', 0, 0);
    drag.move(50, 0, null);
    drag.cancel();
    // The button is still down: nothing to swallow yet, and the screen keeps listening.
    expect(drag.awaitingRelease()).toBe(true);
    expect(drag.swallowClick()).toBe(false);
    expect(drag.release()).toBeNull();
    expect(drag.awaitingRelease()).toBe(false);
    expect(drag.swallowClick()).toBe(true);
    expect(drag.swallowClick()).toBe(false);
  });

  it('a cancel before any drag began swallows nothing', () => {
    const { drag } = setUp();
    drag.press('a', 0, 0);
    drag.cancel();
    drag.release();
    expect(drag.swallowClick()).toBe(false);
  });
});
