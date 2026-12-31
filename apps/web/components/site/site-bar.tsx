import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import { footerGroups, type FooterLink } from '@/lib/site-map';
import { PUBLISHED_RELEASE } from '@/lib/site-pages';
import { BarLink } from './bar-link';
import { LaunchButton } from './launch-button';
import { MenuDirectory } from './menu-directory';
import { SiteMenu } from './site-menu';

const groupsByTitle = new Map([
  ['Networks', '/networks'],
  ['AI assistants', '/assistants'],
  ['Free tools', '/tools'],
]);
const linkClass = 'inline-flex min-h-11 items-center rounded-lg px-3 font-semibold text-ink-secondary hover:bg-accent hover:text-foreground aria-[current]:text-foreground aria-[current]:underline underline-offset-4';
const destination = 'flex min-h-11 items-center gap-2 rounded-lg px-2 py-1 font-medium text-ink-secondary [overflow-wrap:anywhere] hover:bg-accent hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground';

function Destinations({ links }: { links: FooterLink[] }) {
  return (
    <ul>
      {links.map(({ href, label }) => (
        <li key={href}>
          <BarLink directory href={href} label={label} className={destination} />
        </li>
      ))}
    </ul>
  );
}

export function SiteBar({ signInHref, launch, startHref }: {
  signInHref: string;
  launch: boolean;
  startHref: string | null;
}) {
  const footer = footerGroups();
  const groupsForProduct = footer.find(group => group.title === 'Builtiz')?.links.filter(link => link.href !== '/pricing') ?? [];
  const groups = footer.flatMap((group) => {
    const path = groupsByTitle.get(group.title);
    const links = path === '/tools' ? [{ href: '/#write', label: 'Compare two posts' }, ...group.links] : group.links;
    return path ? [{ ...group, links, path }] : [];
  });

  return (
    <header data-site-bar="" className="sticky top-0 z-20 bg-background/95 shadow-[0_1px_0_#1b1d2210] backdrop-blur-lg">
      <nav aria-label="Builtiz" className="mx-auto flex min-h-16 w-full max-w-site flex-wrap items-center justify-between gap-x-1 px-3 max-[22rem]:px-2 sm:min-h-[4.5rem] sm:px-6">
        <Link href="/" aria-label="Builtiz, home" className="inline-flex h-11 shrink-0 items-center rounded-md">
          <BrandMark className="h-6 max-[22rem]:h-5 max-[19rem]:h-4 sm:h-7" />
        </Link>
        <ul className="ml-auto flex flex-wrap items-center justify-end text-lead">
          <li className="relative hidden lg:block">
            <SiteMenu group={{ title: 'Product', path: '/tour' }}>
              <Destinations links={groupsForProduct} />
            </SiteMenu>
          </li>
          {groups.map(({ title, path, links }) => (
            <li key={path} className={path === '/tools' ? 'relative hidden lg:block' : 'hidden lg:block'}>
              <SiteMenu group={{ title, path }}>
                {path === '/tools' ? <Destinations links={links} /> : <MenuDirectory groups={[{ title, path, links }]} />}
              </SiteMenu>
            </li>
          ))}
          <li className="hidden lg:block">
            <BarLink href="/pricing" label="Pricing" className={linkClass} />
          </li>
          <li className="lg:hidden">
            <SiteMenu>
              <MenuDirectory mobile groups={groups}>
                {/* Docs makes five links; on a phone they share one row only with less side padding. */}
                <div className={`flex flex-wrap justify-between border-b border-border pb-1 ${PUBLISHED_RELEASE ? 'max-sm:*:px-1.5' : ''}`}>
                  <BarLink href="/" label="Home" className={linkClass} />
                  <BarLink href="/tour" label="Tour" className={linkClass} />
                  <BarLink href="/compare" label="Compare" className={linkClass} />
                  <BarLink href="/pricing" label="Pricing" className={linkClass} />
                  {PUBLISHED_RELEASE ? <BarLink href="/docs" label="Docs" className={linkClass} /> : null}
                </div>
              </MenuDirectory>
            </SiteMenu>
          </li>
          <li><a href={signInHref} className={`${linkClass} min-w-11 justify-center whitespace-nowrap max-sm:px-1`}>Sign in</a></li>
          {(launch || startHref) && <li className="sm:ml-2"><LaunchButton startHref={startHref} /></li>}
        </ul>
      </nav>
    </header>
  );
}
