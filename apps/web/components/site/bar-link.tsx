'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { currentPlace } from '@/lib/site-bar';

/** Mark the visitor's current place in the server-rendered disclosure and after navigation. */
export function BarLink({ href, label, className, directory = false, children }: {
  href: string; label: string; className: string; directory?: boolean; children?: ReactNode;
}) {
  const current = currentPlace(usePathname() ?? '', href);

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
