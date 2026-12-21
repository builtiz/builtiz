import Link from 'next/link';
import { Mail } from 'lucide-react';
import { CONTACT_EMAIL } from '@/lib/site-claims';
import { BrandMark } from '@/components/brand-mark';
import { barLinks, footerGroups, siteMap, type FooterLink } from '@/lib/site-map';
import { BarLink } from './bar-link';
import { SiteMark } from './site-mark';
import { SiteMenu } from './site-menu';
import { LaunchButton } from './launch-button';

const linkClass = 'inline-flex h-11 items-center rounded-lg px-3 font-medium text-ink-secondary hover:bg-accent hover:text-foreground';

const active = 'underline-offset-8 decoration-2 [&[aria-current]]:font-semibold [&[aria-current]]:text-foreground [&[aria-current]]:underline';

/** Keep the main destinations visible. The sticky menu also goes straight to each guide and tool. */
export function SiteBar({ signInHref, launch, startHref }: { signInHref: string; launch: boolean; startHref: string | null }) {
  const map = siteMap();
  const places = barLinks(map);
  const groups = footerGroups(map);
  return (
    <>
      <header data-site-bar="" className="sticky top-0 z-20 bg-background">
        {/* Narrow layouts, including phones with larger text, need a shorter mark so the menu and
            sign-in stay within reach. A rem breakpoint follows the browser font size. */}
        <nav aria-label="Builtiz" className="mx-auto flex min-h-16 w-full max-w-site flex-wrap items-center justify-between gap-x-1 px-3 max-[22rem]:px-2 sm:min-h-[4.5rem] sm:gap-x-4 sm:px-6">
          <Link href="/" aria-label="Builtiz, home" className="inline-flex h-11 shrink-0 items-center rounded-md">
            <BrandMark className="h-6 max-[22rem]:h-5 max-[19rem]:h-4 sm:h-7" />
          </Link>
          <ul className="ml-auto flex flex-wrap items-center justify-end text-lead lg:gap-1">
            {places.map((place) => (
              <li key={place.href} className="hidden md:block">
                <BarLink href={place.href} label={place.label} className={`${linkClass} ${active} max-lg:px-2`} />
              </li>
            ))}
            <li>
              <SiteMenu>
                <Directory groups={groups} />
              </SiteMenu>
            </li>
            <li>
              {/* Another host: a plain link, so the browser loads the app, not the site's next page. */}
              <a href={signInHref} className={`${linkClass} whitespace-nowrap max-sm:px-1 sm:max-lg:px-2`}>
                Sign in
              </a>
            </li>
            {launch || startHref ? (
              <li className="ml-1 max-[21rem]:ml-0 sm:ml-2">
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
                  className={`${linkClass} ${active} whitespace-nowrap active:bg-accent`}
                />
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </>
  );
}

const destination = 'flex min-h-11 items-center gap-2 rounded-lg px-2 py-1 font-medium text-ink-secondary hover:bg-accent hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:underline-offset-4 aria-[current=page]:text-foreground';

/** Same publication rules as the footer, including the dated assistant list and in-review networks. */
function Directory({ groups }: { groups: ReturnType<typeof footerGroups> }) {
  const [builtiz, ...sections] = groups;
  const legal = sections.find((group) => group.title === 'Legal');
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap items-center gap-x-1 border-b border-border pb-2">
        <Destinations links={[{ href: '/', label: 'Home' }, ...(builtiz?.links ?? [])]} />
        <li className="ml-auto">
          <a className={destination} href={`mailto:${CONTACT_EMAIL}`}>
            <Mail aria-hidden="true" className="size-4" />
            Contact us
          </a>
        </li>
      </ul>
      <div className="grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-3 sm:gap-x-5">
        {sections.filter((group) => group !== legal).map(({ title, links }) => (
          <div key={title} className={title === 'Free tools' ? 'col-span-2 sm:col-span-1' : ''}>
            <h2 className="mb-1 px-2 text-title">{title}</h2>
            <ul><Destinations links={links} /></ul>
          </div>
        ))}
      </div>
      {legal ? (
        <ul className="grid grid-cols-2 border-t border-border pt-2 sm:flex sm:flex-wrap sm:gap-x-4">
          <Destinations links={legal.links} />
        </ul>
      ) : null}
    </div>
  );
}

function Destinations({ links }: { links: FooterLink[] }) {
  return links.map((link) => (
    <li key={link.href}>
      <BarLink directory href={link.href} label={link.label} className={destination}>
        <SiteMark mark={link.mark} />
      </BarLink>
    </li>
  ));
}
