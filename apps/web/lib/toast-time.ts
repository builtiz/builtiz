/**
 * How long a message stays, as plain code with a test (toast-time.test.ts): a message of 2 or more sentences
 * stays at least 10 seconds, so it can be read by someone who reads English slowly.
 */

/** How long a short message stays when nothing else is asked. */
export const SHORT_MS = 4_000;
/** The least a message of 2 or more sentences stays. */
export const LONG_MS = 10_000;

/** How many sentences a message holds: each ends with a full stop, a question mark or "…", then a space or the end. A dot inside a handle or a time is not an end. */
export function sentencesIn(message: string): number {
  return message.match(/[.?…](?=\s|$)/g)?.length ?? 0;
}

/** How long a message stays: what was asked (or the short time), and never under 10 seconds for 2 or more sentences. */
export function toastMs(message: string, asked: number | undefined = undefined): number {
  const wanted = asked ?? SHORT_MS;
  return sentencesIn(message) >= 2 ? Math.max(wanted, LONG_MS) : wanted;
}
