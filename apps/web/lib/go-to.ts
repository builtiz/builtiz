/**
 * Going to another screen from a message's button (lib code has no router of its own). The app's frame gives its
 * router here (`AppToaster`), so the move keeps what is on the screen; with none given, the browser opens the address.
 */
let go: ((path: string) => void) | null = null;

/** The frame's way to another screen. Answers how to take it back. */
export function whenAskedToGo(way: (path: string) => void): () => void {
  go = way;
  return () => {
    if (go === way) go = null;
  };
}

export function goTo(path: string): void {
  if (go) go(path);
  else window.location.assign(path);
}
