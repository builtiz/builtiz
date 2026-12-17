import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { barLinks } from '@/lib/site-map';
import { BarLink } from './bar-link';
import { LaunchButton } from './launch-button';

const linkClass = 'inline-flex h-11 items-center rounded-lg px-3 font-medium text-ink-secondary hover:bg-accent hover:text-foreground';

/**
 * The bar at the top of every public page (not the app's `TopBar`, whose title is the page's h1). It stays on top
 * while the page scrolls. The mark and name lead home; at the right, from 768 px, the bar's places (`barLinks` in lib/site-map.ts:
 * Networks, AI assistants once one is shown, then the site's own pages), a quiet "Sign in" to the app, and before
 * launch "Email me at launch", which leads to the form on the home page. Once open, "Start free" goes to the app.
 * Narrower, the bar keeps the mark and the button, or "Sign in" while there is no button ("Sign in" beside the button
 * from 640 px before launch and 320 px when open), and the places go in a row under it that scrolls away with the page (Register 10 Dec, 2). The place
 * the visitor is in is marked `aria-current` at every width (lib/site-bar.ts), and underlined in the row.
 */
export function SiteBar({ signInHref, launch, startHref }: { signInHref: string; launch: boolean; startHref: string | null }) {
  const places = barLinks();
  return (
    <>
      <header data-site-bar="" className="sticky top-0 z-20 bg-background">
        {/* `max-[20rem]`: a phone under 320 px, or a larger browser font (20 px: under 400 px), where the mark and the
            button would push the page sideways. A rem breakpoint follows the browser's font size; pixels would not. */}
        <nav aria-label="Builtiz" className="mx-auto flex h-16 w-full max-w-site items-center justify-between gap-4 px-4 max-[20rem]:gap-2 max-[20rem]:px-3 sm:h-[4.5rem] sm:px-6">
          <Link href="/" aria-label="Builtiz, home" className="inline-flex h-11 shrink-0 items-center rounded-md">
            <BrandMark className="h-6 max-[20rem]:h-5 sm:h-7" />
          </Link>
          <ul className="flex items-center gap-1 text-lead">
            {places.map((place) => (
              <li key={place.href} className="hidden md:block">
                <BarLink href={place.href} label={place.label} className={linkClass} />
              </li>
            ))}
            <li className={launch ? 'hidden sm:block' : startHref ? 'max-[20rem]:hidden' : undefined}>
              {/* Another host: a plain link, so the browser loads the app, not the site's next page. */}
              <a href={signInHref} className={startHref ? `${linkClass} max-sm:px-1.5` : linkClass}>
                Sign in
              </a>
            </li>
            {launch || startHref ? (
              <li className="ml-1 max-[20rem]:ml-0 sm:ml-2">
                <LaunchButton startHref={startHref} />
              </li>
            ) : null}
          </ul>
        </nav>
      </header>
      {places.length > 0 ? (
        // Under the bar, not in it, so it scrolls away while the bar stays. The links never wrap or shrink: when they
        // do not fit, the row scrolls sideways, with no scroll bar, opening on the place the visitor is in. Its padding
        // keeps the focus outline inside the row, which clips what overflows it.
        <nav aria-label="Pages" className="md:hidden">
          <ul className="mx-auto flex w-full max-w-site gap-1 overflow-x-auto p-1 text-lead [scrollbar-width:none] sm:px-3 [&::-webkit-scrollbar]:hidden">
            {places.map((place) => (
              <li key={place.href} className="shrink-0">
                <BarLink
                  href={place.href}
                  label={place.label}
                  reveal
                  className={`${linkClass} whitespace-nowrap underline-offset-8 active:bg-accent [&[aria-current]]:text-foreground [&[aria-current]]:underline [&[aria-current]]:decoration-2`}
                />
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </>
  );
}
