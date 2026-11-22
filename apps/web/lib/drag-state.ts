/**
 * What is being dragged, as plain code with tests (drag-state.test.ts). The screen fades the dragged card one
 * frame after the drag starts, so the browser's picture of it is not drawn faded. If the drag ends before that
 * frame (a quick click-drag), or another drag starts, the late frame must not mark a card that is no longer
 * dragged.
 */
export function createDragState<T>(publish: (item: T | null) => void, frame: (run: () => void) => number, cancel: (id: number) => void) {
  let current: T | null = null;
  let pending: number | null = null;
  return {
    /** The item dragged now, for the drop. */
    current: () => current,
    start(item: T): void {
      if (pending !== null) cancel(pending);
      current = item;
      pending = frame(() => {
        pending = null;
        if (current === item) publish(item);
      });
    },
    /** The drag ended or dropped. Answers what was dragged. */
    end(): T | null {
      const was = current;
      if (pending !== null) cancel(pending);
      pending = null;
      current = null;
      publish(null);
      return was;
    },
  };
}
