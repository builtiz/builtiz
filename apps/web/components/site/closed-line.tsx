import { TextLink } from '@/components/site/text-link';
import { EARLY_ACCESS_ID } from '@/lib/early-access';
import { closedLine, emailListOpen, phaseFrom } from '@/lib/site-claims';

/**
 * Before launch, the line under a page's lead that says nobody can make an account yet, then "Leave your email" to the
 * home page's form while its list is open (`closedLine` in lib/site-claims.ts; Register 13 Dec, 5). One piece for every
 * page whose steps need an account: the AI assistant pages, the network pages, /networks and /assistants. Nothing once
 * sign-ups open. Read at build and at each redraw (`revalidate`), as the site's bar reads the phase.
 */
export function ClosedLine() {
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const closed = closedLine({ prelaunch, emailList: prelaunch && emailListOpen() });
  if (!closed) return null;
  return (
    <p className="mt-3 max-w-[36rem] text-title leading-7 text-ink-secondary">
      <strong className="font-semibold text-foreground">{closed.words}</strong>
      {closed.email ? (
        <>
          {' '}
          <span className="whitespace-nowrap">
            <TextLink href={`/#${EARLY_ACCESS_ID}`}>Leave your email</TextLink>.
          </span>
        </>
      ) : null}
    </p>
  );
}
