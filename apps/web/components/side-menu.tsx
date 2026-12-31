'use client';

import { AtSign, CalendarDays, ChartNoAxesColumn, LayoutDashboard, CheckCheck, PenLine } from 'lucide-react';
import Link from 'next/link';
import { Wordmark } from '@/components/wordmark';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { readApprovalsCount, useDrafts } from '../lib/drafts-store';
import { readOnReturn } from '../lib/read-on-return';
import { menuAddress, placeOf, recall } from '../lib/last-place';
import { useSession } from '../lib/session-store';
import { tabStorage, useLastPlace } from '../lib/use-last-place';
import { AccountMenu } from './account-menu';

const ITEMS = [
  { href: '/', label: 'Write', Icon: PenLine },
  { href: '/approvals', label: 'Approvals', Icon: CheckCheck },
  { href: '/calendar', label: 'Calendar', Icon: CalendarDays },
  { href: '/analytics', label: 'Analytics', Icon: ChartNoAxesColumn },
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

/**
 * A place in the menu. On a narrow window the places have their own row under the logo and the account, each with its
 * icon over its label, so all five labels show whole at 375 px and every place stays where it is on every screen.
 */
const link =
  'group/link relative flex items-center rounded-lg whitespace-nowrap text-ink-secondary hover:bg-accent hover:text-foreground max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:px-0.5 max-md:py-1.5 max-sm:pt-2.5 max-sm:pb-0.5 max-md:text-xs max-[390px]:text-[11px] md:h-10 md:gap-2.5 md:px-2.5';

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
  const { total: draftCount, approvals } = useDrafts();
  /** How many drafts wait in Approvals, shown next to it. Read with the drafts, and again when the person comes back: an assistant may have written some meanwhile. */
  useEffect(() => readOnReturn({ document, window }, readApprovalsCount), []);
  const counts: Record<string, number | null> = { '/': draftCount, '/approvals': approvals };

  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-3 pt-2.5 md:sticky md:flex-nowrap md:top-0 md:h-dvh md:w-menu md:flex-col md:items-stretch md:gap-1.5 md:overflow-visible md:px-3 md:py-4.5"
    >
      <Link href="/" className="mr-auto flex w-fit items-center rounded-md px-2 py-1 md:mr-0 md:mb-3 md:px-2.5 md:py-2">
        <Wordmark className="h-5 md:h-6" />
      </Link>
      <Link
        href="/dashboard"
        aria-current={path === '/dashboard' ? 'page' : undefined}
        className="flex min-h-10 items-center gap-2 rounded-lg px-2.5 text-ink-secondary hover:bg-accent hover:text-foreground aria-[current=page]:bg-foreground aria-[current=page]:font-semibold aria-[current=page]:text-card max-md:text-xs md:gap-2.5"
      >
        <LayoutDashboard aria-hidden="true" className="size-4" /> Dashboard
      </Link>
      <ul className="order-last flex w-full gap-0.5 md:gap-1.5 md:order-none md:w-auto md:flex-col">
        {ITEMS.map((item) => (
          <li key={item.href} className="max-md:min-w-0 max-md:flex-auto">
            <Link
              href={hrefOf(item.href)}
              data-slot="menu-link"
              aria-current={isCurrent(path, item.href) ? 'page' : undefined}
              className={`${link} transition-colors duration-150 aria-[current=page]:bg-foreground aria-[current=page]:font-semibold aria-[current=page]:text-card aria-[current=page]:shadow-card`}
            >
              <item.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover/link:text-foreground group-aria-[current=page]/link:text-card" />
              {/* One line under the icon on a narrow window; on a wide one the count sits at the row's end. */}
              <span className="md:contents">
                <span className={item.href === '/social-accounts' ? 'max-sm:sr-only' : undefined}>{item.label}</span>
                {item.href === '/social-accounts' ? <span aria-hidden="true" className="sm:hidden">Accounts</span> : null}
                {counts[item.href] ? (
                  <span data-slot="menu-count" className="rounded-md bg-muted px-1.5 text-xs font-medium text-ink-secondary tabular-nums group-aria-[current=page]/link:bg-card group-aria-[current=page]/link:text-foreground max-sm:absolute max-sm:right-0 max-sm:-top-1 max-sm:leading-3 max-sm:px-0.5 max-sm:text-[10px] sm:max-md:ml-1 md:ml-auto">
                    {counts[item.href]}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <AccountMenu />
    </nav>
  );
}
