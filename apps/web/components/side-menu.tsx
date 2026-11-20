'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** True when `path` is this menu item's screen or a screen under it. */
function isCurrent(path: string, href: string): boolean {
  if (href === '/') return path === '/' || path.startsWith('/drafts');
  return path === href || path.startsWith(`${href}/`);
}

export function SideMenu() {
  const path = usePathname();
  const current = (href: string) => (isCurrent(path, href) ? 'page' : undefined);
  return (
    <nav aria-label="Main" className="menu">
      <Link href="/" className="brand">
        <span className="brand-mark" aria-hidden="true">
          b
        </span>
        Builtiz
      </Link>
      <ul className="menu-items">
        <li>
          <Link href="/" className="menu-link" aria-current={current('/')}>
            Write
          </Link>
        </li>
        <li>
          <Link href="/approvals" className="menu-link" aria-current={current('/approvals')}>
            Approvals
          </Link>
        </li>
        <li>
          <Link href="/week" className="menu-link" aria-current={current('/week')}>
            This week
          </Link>
        </li>
        <li>
          <Link href="/social-accounts" className="menu-link" aria-current={current('/social-accounts')}>
            Social accounts
          </Link>
        </li>
      </ul>
    </nav>
  );
}
