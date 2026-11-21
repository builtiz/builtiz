/**
 * One place a call tells that the API refused it for not being signed in. The session listens here
 * (components/session-gate.tsx) and decides what it means: signed out, or a sign-in that ended while working.
 */
let listener: (() => void) | undefined;

export function tellWhenRefused(tell: () => void): void {
  listener = tell;
}

/** A call got the "not signed in" answer. */
export function refusedForNotSignedIn(): void {
  listener?.();
}
