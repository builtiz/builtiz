import { CLOSED_WORDS, phaseFrom } from '@/lib/site-claims';

/** The sticky header already provides the launch action on every guide. */
export function ClosedLine() {
  return phaseFrom(process.env.SIGNUPS) === 'prelaunch'
    ? <p className="mt-3 text-body text-ink-secondary">{CLOSED_WORDS}</p>
    : null;
}
