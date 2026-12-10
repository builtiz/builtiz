import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { barLinks } from '@/lib/site-networks';
import { LaunchButton } from './launch-button';

/**
 * The bar at the top of every public page (not the app's `TopBar`, whose title is the page's h1). It stays on top
 * while the page scrolls. The mark and name lead home; at the right, the pages that exist (`barLinks`: Networks, AI
 * assistants once one is shown, then the site's own pages, from 768 px), a quiet "Sign in" to the app, and before launch "Email me at launch", which leads to the form
 * on the home page (docs/design-system.md, "Public pages"). On a phone: the mark and the button, or
 * "Sign in" while there is no button; the rest is in the footer.
 */
export function SiteBar({ signInHref, launch }: { signInHref: string; launch: boolean }) {
  const pages = barLinks();
  const linkClass = 'inline-flex h-11 items-center rounded-lg px-3 font-medium text-ink-secondary hover:bg-accent hover:text-foreground';
  return (
    <header data-site-bar="" className="sticky top-0 z-20 bg-background">
      <nav aria-label="Builtiz" className="mx-auto flex h-16 w-full max-w-site items-center justify-between gap-4 px-4 sm:h-[4.5rem] sm:px-6">
        <Link href="/" aria-label="Builtiz, home" className="inline-flex h-11 items-center rounded-md">
          <BrandMark className="h-6 sm:h-7" />
        </Link>
        <ul className="flex items-center gap-1 text-lead">
          {pages.map((page) => (
            <li key={page.href} className="hidden md:block">
              <Link href={page.href} className={linkClass}>
                {page.label}
              </Link>
            </li>
          ))}
          <li className={launch ? 'hidden sm:block' : undefined}>
            {/* Another host: a plain link, so the browser loads the app, not the site's next page. */}
            <a href={signInHref} className={linkClass}>
              Sign in
            </a>
          </li>
          {launch ? (
            <li className="ml-1 sm:ml-2">
              <LaunchButton />
            </li>
          ) : null}
        </ul>
      </nav>
    </header>
  );
}
