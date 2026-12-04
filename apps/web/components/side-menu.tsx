'use client';

import { AtSign, CalendarDays, CheckCheck, PenLine } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useDrafts } from '../lib/drafts-store';
import { menuAddress, placeOf, recall } from '../lib/last-place';
import { useSession } from '../lib/session-store';
import { tabStorage, useLastPlace } from '../lib/use-last-place';
import { AccountMenu } from './account-menu';

const ITEMS = [
  { href: '/', label: 'Write', Icon: PenLine },
  { href: '/approvals', label: 'Approvals', Icon: CheckCheck },
  { href: '/calendar', label: 'Calendar', Icon: CalendarDays },
  { href: '/social-accounts', label: 'Social accounts', Icon: AtSign },
] as const;

/**
 * The menu holds places, never the person's content: it is the same on every
 * screen and for every account, so it can be used without looking. A place may
 * show a small count.
 */

/** True when `path` is this menu item's screen or a screen under it. */
function isCurrent(path: string, href: string): boolean {
  if (href === '/') return path === '/' || path.startsWith('/drafts');
  return path === href || path.startsWith(`${href}/`);
}

const link =
  'group/link flex h-9 items-center gap-2.5 rounded-lg px-2.5 whitespace-nowrap max-sm:gap-1.5 max-sm:px-2 text-ink-secondary hover:bg-accent hover:text-foreground';

export function SideMenu() {
  const path = usePathname();
  const account = useSession().me?.accountId ?? null;
  // The menu remembers where the person was in each place, and brings them back there (lib/last-place.ts).
  const here = useLastPlace(account, path, useSearchParams().toString());
  /** A place the person is not in opens where they left it; the place they are in opens at its start. */
  const hrefOf = (href: string) => {
    const place = placeOf(href);
    return place ? menuAddress(place, here, recall(tabStorage(), account, place)) : href;
  };
  /** How many drafts there are, shown next to Write. From the same list the Write screen shows. */
  const draftCount = useDrafts().total;
  const list = useRef<HTMLUListElement>(null);
  // On a narrow window the menu is a row that scrolls sideways: the current place is scrolled into view.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [path]);

  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 items-center gap-2 px-3 pt-2.5 md:sticky md:top-0 md:h-dvh md:w-menu md:flex-col md:items-stretch md:gap-4.5 md:overflow-visible md:px-3 md:py-4.5"
    >
      <Link href="/" className="flex items-center gap-2.25 rounded-md px-2 py-1 text-lead font-bold">
        <span aria-hidden="true" className="flex size-6.5 items-center justify-center rounded-md bg-foreground text-lead leading-none font-extrabold text-card">
          b
        </span>
        {/* On a phone the mark alone, so every place fits in the row; the name stays for screen readers. */}
        <span className="max-sm:sr-only">Builtiz</span>
      </Link>
      <ul ref={list} className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none] md:flex-none md:flex-col md:overflow-visible">
        {ITEMS.map((item) => (
          <li key={item.href}>
            <Link
              href={hrefOf(item.href)}
              data-slot="menu-link"
              title={item.label}
              aria-current={isCurrent(path, item.href) ? 'page' : undefined}
              className={`${link} transition-colors duration-150 aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-card`}
            >
              <item.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover/link:text-foreground group-aria-[current=page]/link:text-foreground" />
              {/* On a phone the row holds every place: the others show their icon, and keep their name for screen readers. */}
              <span className="max-sm:sr-only max-sm:group-aria-[current=page]/link:not-sr-only">{item.label}</span>
              {item.href === '/' && draftCount ? (
                <span className="text-xs font-normal text-muted-foreground md:ml-auto">
                  {draftCount}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      <AccountMenu />
    </nav>
  );
}
