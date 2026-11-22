import { describe, expect, it } from 'vitest';
import { createDragState } from './drag-state';

function setUp() {
  const frames = new Map<number, () => void>();
  let next = 1;
  const published: Array<string | null> = [];
  const state = createDragState<string>(
    (item) => published.push(item),
    (run) => (frames.set(next, run), next++),
    (id) => frames.delete(id),
  );
  const runFrames = () => {
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) run();
  };
  return { state, published, runFrames };
}

describe('the drag state', () => {
  it('marks the dragged item one frame after the drag starts', () => {
    const { state, published, runFrames } = setUp();
    state.start('a');
    expect(published).toEqual([]);
    expect(state.current()).toBe('a');
    runFrames();
    expect(published).toEqual(['a']);
  });

  it('a drag that ends before its frame never marks the item afterwards', () => {
    const { state, published, runFrames } = setUp();
    state.start('a');
    expect(state.end()).toBe('a');
    runFrames();
    expect(published).toEqual([null]);
    expect(state.current()).toBeNull();
  });

  it('a second drag before the first frame marks only the second', () => {
    const { state, published, runFrames } = setUp();
    state.start('a');
    state.start('b');
    runFrames();
    expect(published).toEqual(['b']);
  });
});
