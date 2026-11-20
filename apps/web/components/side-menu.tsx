'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: 'Write' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/week', label: 'This week' },
  { href: '/social-accounts', label: 'Social accounts' },
] as const;

/** True when `path` is this menu item's screen or a screen under it. */
function isCurrent(path: string, href: string): boolean {
  if (href === '/') return path === '/' || path.startsWith('/drafts');
  return path === href || path.startsWith(`${href}/`);
}

export function SideMenu() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="flex shrink-0 items-center gap-2 overflow-x-auto px-3 pt-2.5 [scrollbar-width:none] md:w-[212px] md:flex-col md:items-stretch md:gap-[18px] md:overflow-visible md:px-3 md:py-[18px]"
    >
      <Link href="/" className="flex items-center gap-[9px] rounded-md px-2 py-1 text-[15px] font-bold">
        <span aria-hidden="true" className="flex size-[26px] items-center justify-center rounded-md bg-foreground text-[13px] text-card">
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
              className="flex h-9 items-center rounded-lg px-2.5 whitespace-nowrap text-ink-secondary hover:bg-accent hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:shadow-card"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
