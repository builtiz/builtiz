/**
 * The site's phase, before launch or open, from the API's own sign-ups setting. No imports, so `next.config.ts` can
 * read it at build (lib/site-claims.ts re-exports it for the pages).
 */

/** Before launch nobody can make an account; at launch anyone can. */
export type Phase = 'prelaunch' | 'open';

/** The values the API takes for `SIGNUPS` (apps/api/src/sign-in/config.ts). */
const SIGN_UP_MODES = ['open', 'closed', 'first-person'] as const;

/**
 * The phase, from the same setting that opens sign-ups on the API (`SIGNUPS`). Only `open` is launch; the API's
 * default (`first-person`) and `closed` take no new people, so the pages say Builtiz is not open yet.
 */
export function phaseFrom(signups: string | undefined): Phase {
  const value = (signups ?? '').trim();
  if (value === '') return 'prelaunch';
  if (!(SIGN_UP_MODES as readonly string[]).includes(value)) {
    throw new Error(`SIGNUPS must be one of: ${SIGN_UP_MODES.join(', ')}.`);
  }
  return value === 'open' ? 'open' : 'prelaunch';
}

/**
 * Whether the site's phase and the API's answer agree. The API answers `open`, `set_up` or `closed` at
 * `GET /api/sign-in-options`. An error for the build to stop on when they differ (for whoever deploys, not for people); `null` when they agree.
 */
export function phaseMismatch(phase: Phase, apiSignUps: 'open' | 'set_up' | 'closed'): Error | null {
  const apiOpen = apiSignUps === 'open';
  if ((phase === 'open') === apiOpen) return null;
  return new Error(
    phase === 'open'
      ? `The site says Builtiz is open (SIGNUPS=open), but the API takes no new accounts (${apiSignUps}). Set the same SIGNUPS on both.`
      : 'The site says Builtiz is not open yet, but the API takes new accounts (open). Set SIGNUPS=open on the web app too.',
  );
}
