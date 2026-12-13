import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * A link inside a sentence on builtiz.com: the link colour (docs/design-system.md, rule 4) and underlined, so it is seen
 * without colour. Shared by the home page, pricing, the legal pages and the AI assistant pages (the 13 Dec site audit
 * found three looks there). A link that stands on its own, such as "All networks" or a page's way back, keeps the ink and
 * is not this, nor is a file to download in a card's field; the early-access form, the demo and the Mastodon tool keep their
 * own for now.
 */
export const TEXT_LINK = 'font-medium text-link underline underline-offset-2 hover:text-foreground';

/**
 * A link to a place on the same page (`#different`) is a plain anchor, so the browser moves the keyboard's place there
 * too; Next's `Link` scrolls but leaves focus behind, and the next Tab jumped back up the page.
 */
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith('#')) {
    return (
      <a href={href} className={TEXT_LINK}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={TEXT_LINK}>
      {children}
    </Link>
  );
}
