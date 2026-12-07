/**
 * The messages' rules, as plain code with a test (toast-time.test.ts): the five tones, how long each stays, and
 * which are read at once. The card that shows them is components/message-card.tsx; `say` in lib/toasts.ts sends them.
 *
 *   done    a change the person made, with Undo         white card, tick           10 s with Undo, 5 s without   read when free
 *   worked  something succeeded                         white card, green tick     5 s, 10 s for 2 sentences     read when free
 *   news    a fact, or something that will not happen   white card, "i"            5 s, 10 s for 2 sentences     read when free
 *   first   the press did nothing until the person acts amber card, triangle      10 s                          read at once
 *   failed  Builtiz could not do it                     rose card, triangle        until closed                  read at once
 */

export type Tone = 'done' | 'worked' | 'news' | 'first' | 'failed';

/** How long a short message stays when nothing else is asked. */
export const SHORT_MS = 5_000;
/** The least a message of 2 or more sentences, or one with a button, stays. */
export const LONG_MS = 10_000;

/** How many sentences a message holds: each ends with a full stop, a question mark or "…", then a space or the end. A dot inside a handle or a time is not an end. */
export function sentencesIn(message: string): number {
  return message.match(/[.?…](?=\s|$)/g)?.length ?? 0;
}

/**
 * How long a message stays. A failure stays until it is closed. "Do this first" and a message with a button (Undo,
 * Try again) stay 10 seconds; so does one of 2 or more sentences, so it can be read by someone who reads English
 * slowly. A time the caller asks for is never shortened: a post's Undo keeps its promised 30 seconds (UNDO_SECONDS).
 */
export function messageMs(message: string, tone: Tone, { button = false, asked }: { button?: boolean; asked?: number } = {}): number {
  if (tone === 'failed') return Number.POSITIVE_INFINITY;
  const least = tone === 'first' || button || sentencesIn(message) >= 2 ? LONG_MS : SHORT_MS;
  return Math.max(least, asked ?? 0);
}

/**
 * Which messages a new one takes the place of: one shows at a time, except a message that stays until it is closed
 * (a failure, or a choice still to make such as "Update post"). A later message shows over it and never erases it:
 * it comes back when that one goes, so a failure is not lost under a "done" that came after. The same id always takes its own place.
 */
export function replacedIds(shown: { id: string | number; ms: number }[], id: string | number): (string | number)[] {
  return shown.filter((message) => message.id !== id && message.ms !== Number.POSITIVE_INFINITY).map((message) => message.id);
}

/** "Do this first" and a failure answer a press or stop the person, so a screen reader says them at once (`role="alert"`). */
export function readsAtOnce(tone: Tone): boolean {
  return tone === 'first' || tone === 'failed';
}

/** What a screen reader says: the words, and that Undo is there. */
export function spokenWords(message: string, undo: boolean): string {
  return undo ? `${message} You can undo this.` : message;
}

/** The tone when none is named: a change with Undo is done, anything else is news. */
export function toneOf(tone: Tone | undefined, undo: boolean): Tone {
  return tone ?? (undo ? 'done' : 'news');
}

/** The first sentence of a notice, shown in bold, and the rest. A notice of one sentence is all lead. */
export function leadOf(words: string): { lead: string; rest: string } {
  const end = words.search(/[.?…](\s|$)/);
  if (end < 0) return { lead: words, rest: '' };
  return { lead: words.slice(0, end + 1), rest: words.slice(end + 1) };
}
