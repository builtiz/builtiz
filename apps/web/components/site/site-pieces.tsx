import type { ReactNode } from 'react';

/**
 * The public pages' shared type and small pieces (docs/design-system.md, "Public pages"), in one place since the 15 Dec
 * audits found `H2`, `LEAD`, the bullet list and the questions written again in five page files, and a network page's
 * steps drawn grey by one of the copies. A page imports these; it does not write its own.
 *
 * The weight and face of a heading come from the site's own rule in app/globals.css (`[data-site] h2`: Fredoka 600),
 * so no weight is set here: a `font-extrabold` beside it did nothing.
 */

/** A section's heading on a page that sells: Home and Pricing. 24 px, 36 px from 640 px. */
export const H2 = 'text-display tracking-[-0.02em] sm:text-statement';

/**
 * A section's heading on a page a person reads to do something: a network, an assistant, a free tool, a legal page.
 * 24 px, 28 px from 640 px. Smaller than `H2` on purpose: on these pages the heading sits in an 18rem column beside
 * its text, or over a list of steps that must start in the first screen (docs/site-guide.md, "AI assistant").
 */
export const H2_REFERENCE = 'text-display tracking-[-0.02em] sm:text-heading';

/** Reading text under a heading, in the secondary ink. `break-words`: a long address never pushes a phone sideways. */
export const LEAD = 'text-title leading-7 text-ink-secondary break-words';

/**
 * A step a person takes, in ink. Never `LEAD` with `text-foreground` added: the stylesheet puts the grey later, so the
 * step drew grey (a network page's steps, until 15 Dec).
 */
export const STEP = 'text-title leading-7 text-foreground break-words';

/**
 * A link that stands on its own ("All networks", a page's way back): ink, semibold, underlined, 44 px tall, and a
 * thicker underline under the pointer and while pressed. A link inside a sentence is `TextLink`.
 */
export const STANDALONE_LINK = 'inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:decoration-2 active:decoration-2';

/**
 * An `outline` button that sits on the grey canvas, not on a white card: an edge that shows there, the hover grey
 * (`outline`'s own `muted` is the canvas's grey, so the button lost its fill under the pointer), and a focus ring whose
 * gap is the canvas's grey, not a white halo. Only colours change, never `all`.
 */
export const ON_CANVAS = 'border-input-edge/60 transition-colors hover:bg-accent focus-visible:ring-offset-background';

const BULLET = `relative pl-5 ${LEAD} before:absolute before:top-[0.7rem] before:left-0 before:size-1.5 before:rounded-full before:bg-ink-secondary/60`;

/** Plain sentences as a list, each after a small grey dot. `draw` turns a line into what is shown (a command in it). */
export function Bullets({ lines, draw, className }: { lines: readonly string[]; draw?: (line: string) => ReactNode; className?: string }) {
  return (
    <ul className={`flex flex-col gap-3 ${className ?? ''}`.trim()}>
      {lines.map((line) => (
        <li key={line} className={BULLET}>
          {draw ? draw(line) : line}
        </li>
      ))}
    </ul>
  );
}
