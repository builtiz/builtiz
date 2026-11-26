import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { SITE_PAGES } from '@/lib/site-claims';

/**
 * The bar at the top of every public page (not the app's `TopBar`, whose title is the page's h1). The mark and
 * name lead home; at the right, the site's own pages that exist, then a quiet "Sign in" to the app. The trial or
 * "Email me at launch" button joins it with the page that holds its form (docs/design-system.md, "Public pages").
 */
export function SiteBar({ signInHref }: { signInHref: string }) {
  const pages = SITE_PAGES.filter((page) => page.group === 'builtiz');
  return (
    <header className="mx-auto flex h-16 w-full max-w-site items-center justify-between gap-4 px-4 sm:px-6">
      <nav aria-label="Builtiz" className="flex w-full items-center justify-between gap-4">
        <Link href="/" aria-label="Builtiz, home" className="inline-flex h-11 items-center rounded-md">
          <BrandMark />
        </Link>
        <ul className="flex items-center gap-1 text-lead">
          {pages.map((page) => (
            <li key={page.href}>
              <Link href={page.href} className="inline-flex h-11 items-center rounded-lg px-3 font-medium hover:bg-accent">
                {page.label}
              </Link>
            </li>
          ))}
          <li>
            {/* Another host: a plain link, so the browser loads the app, not the site's next page. */}
            <a href={signInHref} className="inline-flex h-11 items-center rounded-lg px-3 text-ink-secondary hover:bg-accent hover:text-foreground">
              Sign in
            </a>
          </li>
        </ul>
      </nav>
    </header>
  );
}
