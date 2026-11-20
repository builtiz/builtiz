'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useDrafts } from '../lib/drafts-store';

const ITEMS = [
  { href: '/', label: 'Write' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/week', label: 'This week' },
  { href: '/social-accounts', label: 'Social accounts' },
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
  'flex h-9 items-center rounded-lg px-2.5 whitespace-nowrap text-ink-secondary hover:bg-accent hover:text-foreground';

export function SideMenu() {
  const path = usePathname();
  const router = useRouter();
  /** How many drafts there are, shown next to Write. From the same list the Write screen shows. */
  const draftCount = useDrafts().total;

  // N starts a new draft from anywhere, unless the person is typing or a dialog is open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      event.preventDefault();
      router.push('/drafts/new');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router]);

  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 items-center gap-2 overflow-x-auto px-3 pt-2.5 [scrollbar-width:none] md:w-menu md:flex-col md:items-stretch md:gap-[18px] md:overflow-visible md:px-3 md:py-[18px]"
    >
      <Link href="/" className="flex items-center gap-[9px] rounded-md px-2 py-1 text-lead font-bold">
        <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-md bg-foreground text-body text-card">
          b
        </span>
        Builtiz
      </Link>
      <ul className="flex gap-0.5 md:flex-col">
        {ITEMS.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              data-slot="menu-link"
              aria-current={isCurrent(path, item.href) ? 'page' : undefined}
              className={`${link} transition-colors duration-150 aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-card`}
            >
              {item.label}
              {item.href === '/' && draftCount ? (
                <span className="ml-2 text-xs font-normal text-muted-foreground md:ml-auto">
                  {/* The list holds 200 at most, so 200 may mean more. */}
                  {draftCount >= 200 ? '200+' : draftCount}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
