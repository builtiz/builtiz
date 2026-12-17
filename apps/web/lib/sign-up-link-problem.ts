import type { Outcome } from './sign-in-api';
import { emailRefused, problemOf, SETUP_CODE_GONE } from './sign-in-words';

/** Both the first request and a resend can outlive the browser's set-up code. */
export function signUpLinkProblem(outcome: Outcome, email: string): string | null {
  if (outcome.kind === 'refused' && outcome.needsSetupCode) return SETUP_CODE_GONE;
  return problemOf(outcome, emailRefused(email));
}
