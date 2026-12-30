import { legalFooter } from '@/lib/legal-links';

/**
 * Under the sign-in card, on a copy with public pages: what Builtiz costs and its rules, whether or not sign-ups are
 * open (lib/legal-links.ts). Each opens in a new tab, so what was typed in the card stays.
 */
export function SitePages({ supportHref }: { supportHref?: string } = {}) {
  const pages = legalFooter();
  if (supportHref) pages.push({ label: 'Support', href: supportHref });
  if (pages.length === 0) return null;
  return (
    <nav aria-label="About Builtiz" className="mt-3">
      <ul className="flex flex-wrap justify-center gap-x-1">
        {pages.map((page) => (
          <li key={page.href}>
            <a
              href={page.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center rounded-sm px-2 text-body text-ink-secondary underline-offset-2 hover:text-foreground hover:underline"
            >
              {page.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
