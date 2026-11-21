/** The sentences the sign-in screens show for each outcome. One place, so every screen says the same thing the same way. */

import type { Outcome } from './sign-in-api';

export const UNREACHABLE = 'Builtiz did not answer, so nothing was changed. Try again in 1 minute.';

/** "Try again in 1 minute." or "in 5 minutes.", from the seconds the API gave. */
export function tooMany(seconds: number | null): string {
  const minutes = Math.max(1, Math.ceil((seconds ?? 60) / 60));
  return minutes === 1 ? 'Too many tries. Try again in 1 minute.' : `Too many tries. Try again in ${minutes} minutes.`;
}

/** What to show after a sign-in try that did not work. */
export function signInProblem(outcome: Outcome): string | null {
  switch (outcome.kind) {
    case 'ok':
    case 'unconfirmed':
      return null;
    case 'wrong':
    case 'refused':
      return "That email and password don't match.";
    case 'too_many':
      return tooMany(outcome.seconds);
    case 'unreachable':
      return 'Builtiz did not answer, so you are not signed in. Try again in 1 minute.';
  }
}

/** What to show for anything else that did not work. `refused` is the sentence for that screen's own refusal. */
export function problemOf(outcome: Outcome, refused: string): string | null {
  switch (outcome.kind) {
    case 'ok':
      return null;
    case 'too_many':
      return tooMany(outcome.seconds);
    case 'unreachable':
      return UNREACHABLE;
    default:
      return refused;
  }
}

/** A confirmation link that has run out or was used. */
export const CONFIRM_LINK_DEAD = 'This link no longer works. Sign in to get a new one.';
/** Create account, refused for something about the email or the password. */
export const CANNOT_CREATE = "Builtiz couldn't create the account. Use an email address and a password of 10 to 128 characters.";

/** A sign-in at a network that came back unfinished. The address carries a code; the person sees a sentence. */
export function returnProblem(code: string | null): string | null {
  if (!code) return null;
  if (code === 'sign_ups_closed' || code === 'signup_disabled') return 'This copy of Builtiz is not taking new accounts.';
  if (code === 'needs_setup_code') return 'Enter the set-up code first, then create the first account.';
  if (code === 'account_not_linked') return 'This email already has an account. Sign in with your password, then connect the other account in Settings.';
  return 'Sign-in was not finished. Try again.';
}
