import type { ReactNode } from 'react';

/**
 * A link inside a sentence in the app: dark orange (`link`), underlined so it is seen without colour, a little bolder
 * than the words around it. The same look as `QuietLink`, the link-styled button beside it in the rail.
 */
export const LINK = 'font-medium text-link underline decoration-link/45 underline-offset-2 hover:decoration-current';

/**
 * A link in the app's words to another site (a network's terms, a privacy policy): it opens in a new tab, so the
 * person's post stays as it is, and says so to screen readers. On a touch screen it has a taller place to tap without
 * moving the line (`data-slot="quiet-link"` in `globals.css`).
 */
export function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className={`rounded-sm ${LINK}`}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
