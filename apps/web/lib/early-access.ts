/**
 * "Email me at launch" on the public pages, as plain rules with tests (early-access.test.ts): what the form says in
 * each state, and the one call it makes. The API keeps only the address (apps/api/src/early-access.ts).
 */

import { EARLY_ACCESS_CONSENT, earlyAccessEmail, isEarlyAccessSaved } from '@builtiz/contracts';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

export { EARLY_ACCESS_CONSENT };

/** The words of the consent sentence that link to the privacy page (the form draws them as the link). */
export const CONSENT_PRIVACY_WORDS = 'privacy policy';

/**
 * The id the "Email me at launch" links lead to, and the field they put the cursor in. They live here, in plain
 * code: a value exported from a 'use client' file reaches a page drawn on the server as a function, not its words.
 */
export const EARLY_ACCESS_ID = 'early-access';
export const EARLY_ACCESS_FIELD_ID = 'early-access-email';

/**
 * Whether arriving at the form puts the cursor in its field (the 13 Dec site audit), so a visitor types at once: only
 * at the form's own address, only while the field is on screen (a reload or Back that left the page elsewhere keeps
 * its place, and Space still scrolls), and never away from another field the visitor is typing in (the home page's
 * demo before the code loads: its keys stay there).
 */
export function placeCursorOnArrival(at: { hash: string; typingElsewhere: boolean; fieldTop: number; fieldBottom: number; viewportHeight: number }): boolean {
  return at.hash === `#${EARLY_ACCESS_ID}` && !at.typingElsewhere && at.fieldBottom > 0 && at.fieldTop < at.viewportHeight;
}

/**
 * Whether a link leads to the form on the page it is on (`here`, the page's whole address). Pressed when the address
 * already ends in `#early-access` (pressed twice, or after the bar's button), it changes nothing, so no `hashchange`
 * comes: the form watches presses of such links too.
 */
export function leadsToFormHere(href: string, here: string): boolean {
  const to = new URL(href, here);
  const now = new URL(here);
  return to.hash === `#${EARLY_ACCESS_ID}` && to.origin === now.origin && to.pathname === now.pathname;
}

export const EARLY_ACCESS_WORDS = {
  label: 'Your email',
  button: 'Email me at launch',
  sending: 'Saving…',
  saved: "You're on the list.",
  empty: 'Type your email address first.',
  notAnEmail: 'Check this email address.',
  failed: "Builtiz couldn't save your email. Try again.",
} as const;

/** What the form shows. `refused` carries the API's own sentence (a limit). */
export type EarlyAccessState =
  | { kind: 'ready' }
  | { kind: 'sending' }
  | { kind: 'saved' }
  | { kind: 'not-an-email' }
  | { kind: 'empty' }
  | { kind: 'refused'; sentence: string }
  | { kind: 'failed' };

/** Checks the address on the page first, so a typo is answered at once and costs no try. */
export function checkBeforeSending(value: string): { email: string } | { kind: 'not-an-email' } | { kind: 'empty' } {
  if (value.trim() === '') return { kind: 'empty' };
  const email = earlyAccessEmail(value);
  return email ? { email } : { kind: 'not-an-email' };
}

/**
 * Sends the address. Saved (new or already on the list: the answer is the same), refused with the API's sentence
 * (too many tries), or failed (nothing answered, or an answer this page cannot read). A 5xx may carry a library's
 * words, so its sentence is never shown.
 */
export async function sendEarlyAccess(email: string, send: typeof fetch = fetch): Promise<EarlyAccessState> {
  let response: Response;
  try {
    response = await send('/api/early-access', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE },
      body: JSON.stringify({ email }),
      cache: 'no-store',
    });
  } catch {
    return { kind: 'failed' };
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return isEarlyAccessSaved(body) ? { kind: 'saved' } : { kind: 'failed' };
  if (response.status === 400) return { kind: 'not-an-email' };
  const sentence = typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : null;
  if (response.status === 429 && typeof sentence === 'string' && sentence !== '') return { kind: 'refused', sentence };
  return { kind: 'failed' };
}

/** Show the answer only for the address sent. A changed or autofilled field needs its own submission. */
export function earlyAccessAnswerFor(current: string, submitted: string, answer: EarlyAccessState): EarlyAccessState {
  return earlyAccessEmail(current) === submitted ? answer : { kind: 'ready' };
}

/** The line under the field in each state, and whether it is a problem (said in the over colour, and read at once). */
export function earlyAccessLine(state: EarlyAccessState): { words: string; problem: boolean } | null {
  switch (state.kind) {
    case 'ready':
    case 'sending':
      return null;
    case 'saved':
      return { words: EARLY_ACCESS_WORDS.saved, problem: false };
    case 'not-an-email':
      return { words: EARLY_ACCESS_WORDS.notAnEmail, problem: true };
    case 'empty':
      return { words: EARLY_ACCESS_WORDS.empty, problem: true };
    case 'refused':
      return { words: state.sentence, problem: true };
    case 'failed':
      return { words: EARLY_ACCESS_WORDS.failed, problem: true };
  }
}
