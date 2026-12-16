/** The sentences the sign-in screens show for each outcome. One place, so every screen says the same thing the same way. */

import type { Outcome } from './sign-in-api';

export const UNREACHABLE = 'Builtiz did not answer, so nothing was changed. Try again in 1 minute.';

/** The password was right, but this browser did not keep the sign-in (cookies blocked for this site). */
export const NOT_KEPT = 'Your password is right, but this browser did not keep the sign-in. Allow cookies for this site, then try again.';
/** The same, right after creating an account. */
export const MADE_NOT_KEPT = 'Your account is made, but this browser did not keep the sign-in. Allow cookies for this site, then sign in.';

/** A call refused because the page was not opened at Builtiz's own address. Not a wrong password. */
export const NOT_HERE = 'Builtiz did not accept this from this address, so nothing was changed. Open Builtiz at its usual address and try again.';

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
    case 'not_here':
      return NOT_HERE;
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
    case 'not_here':
      return NOT_HERE;
    default:
      return refused;
  }
}

/** Create account's emailed link, run out or used. */
export const SIGN_UP_LINK_DEAD = 'A link works once, for 24 hours. If you already chose your password, sign in. If not, create your account again to get a new link.';
/** A password sign-in to an account never confirmed, where Create account sends no link: a reset confirms the email. */
export const NEVER_CONFIRMED = 'This account\'s email was never confirmed. Choose "Forgot password?": the link it sends sets your password and confirms your email.';

/** The same on a new copy with nobody yet: a reset confirms nobody there without the set-up code. */
export const NEVER_CONFIRMED_NEW_COPY = 'This account\'s email was never confirmed. Enter the set-up code, then create your account with this email.';

/**
 * What a password sign-in to an account never confirmed says, by the copy's sign-ups. Null on an open copy: the
 * screen asks Create account for a new link instead, and says NEVER_CONFIRMED only if that is refused.
 */
export function neverConfirmed(signUps: 'open' | 'closed' | 'set_up' | undefined): string | null {
  if (signUps === 'open') return null;
  return signUps === 'set_up' ? NEVER_CONFIRMED_NEW_COPY : NEVER_CONFIRMED;
}

/** Create the first account on a new copy, refused: the set-up code this browser holds ran out or was used. */
export const SETUP_CODE_GONE = 'The set-up code has run out or was already used. Enter the newest code from the log.';

/**
 * On a copy without email, Create account answers the same for every email, so the sign-in right after it says
 * whether the account was made. Refused: on a new copy the set-up code was not good. A wait or an outage is said as
 * it is: the account may well have been made.
 */
export function afterAccountMade(outcome: Outcome, signUps: 'open' | 'closed' | 'set_up' | undefined): string {
  if ((outcome.kind === 'wrong' || outcome.kind === 'refused') && signUps === 'set_up') return SETUP_CODE_GONE;
  return signInProblem(outcome) ?? CANNOT_CREATE;
}

/** The API's sentence for an address with a character Create account does not take (sign-up-by-link.ts). */
export const EMAIL_LETTERS = 'Builtiz takes an email address made of the letters a to z, digits, dots, hyphens, underscores and plus signs. Nothing was created.';

/** Create account refused this email: the characters it takes when only a letter or an apostrophe or & is wrong, else ask for an address. */
export function emailRefused(email: string): string {
  const address = email.trim().toLowerCase();
  const others = address.replace(/[a-z0-9._+@-]/g, '');
  const lettersOnly = others !== '' && /^[\p{L}\p{M}'&]+$/u.test(others) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address);
  return lettersOnly ? EMAIL_LETTERS : 'Enter an email address, like name@company.com.';
}

/** Create account, refused for something about the email or the password. */
export const CANNOT_CREATE = "Builtiz couldn't create the account. Use an email address and a password of 10 to 128 characters.";

/** A sign-in at a network that came back unfinished. The address carries a code; the person sees a sentence. */
export function returnProblem(code: string | null, offered: { mail: boolean } = { mail: true }): string | null {
  if (!code) return null;
  if (code === 'sign_ups_closed' || code === 'signup_disabled') return 'This copy of Builtiz is not taking new accounts.';
  if (code === 'needs_setup_code') return 'Enter the set-up code first, then create the first account.';
  // A network that did not confirm the email makes no account (the API's `validateUserInfo`): anyone can give a
  // network someone else's address.
  if (code === 'network_email_unconfirmed') return "That service didn't confirm your email, so no account was made. Create your account with your email instead.";
  // An account whose email is not confirmed, or a network that did not confirm it. The account may be someone else's
  // try with this email, whose password its owner never chose: "Forgot password?" sets one, where this copy sends email.
  if (code === 'account_not_linked') {
    return offered.mail
      ? 'This email already has an account. Sign in with its password, or set one with "Forgot password?". Then add this way to sign in, in Settings.'
      : 'This email already has an account. Sign in with its password, then add this way to sign in, in Settings.';
  }
  return 'Sign-in was not finished. Try again.';
}
