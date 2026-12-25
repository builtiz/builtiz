'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { currentPlace } from '@/lib/site-bar';

/** Mark the visitor's current place in the server-rendered disclosure and after navigation. */
export function BarLink({ href, label, className, directory = false, children }: {
  href: string; label: string; className: string; directory?: boolean; children?: ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const current = currentPlace(pathname, href);
  // A same-page Next link changes history without firing hashchange. The editor listens for a native anchor.
  if (href === '/#write' && pathname === '/') {
    return <a href="#write" className={className}>{children}{label}</a>;
  }

  return (
    <Link
      href={href}
      prefetch={directory ? false : null}
      aria-current={directory && current !== 'page' ? undefined : current}
      className={className}
    >
      {children}
      {label}
    </Link>
  );
}
