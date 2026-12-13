import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * A link inside a sentence on builtiz.com: the link colour (docs/design-system.md, rule 4) and underlined, so it is seen
 * without colour. One look on every public page (the 13 Dec site audit found three); a link that stands on its own,
 * such as "All networks" or a page's way back, keeps the ink and is not this.
 */
export const TEXT_LINK = 'font-medium text-link underline underline-offset-2 hover:text-foreground';

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className={TEXT_LINK}>
      {children}
    </Link>
  );
}
