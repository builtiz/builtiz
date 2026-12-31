'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { currentPlace } from '@/lib/site-bar';

/** Mark the visitor's current place in the server-rendered disclosure and after navigation. */
export function BarLink({ href, label, className, directory = false, children, description }: {
  href: string; label: string; className: string; directory?: boolean; children?: ReactNode; description?: string;
}) {
  const path = usePathname() ?? '';
  const current = currentPlace(path, href);
  // Same-document navigation must notify the home editor without remounting it.
  if (href === '/#write' && currentPlace(path, '/') === 'page') {
    return <a href="#write" className={className}>{children}{label}</a>;
  }

  return (
    <Link
      href={href}
      prefetch={directory ? false : null}
      aria-description={description}
      aria-current={directory && current !== 'page' ? undefined : current}
      className={className}
    >
      {children}
      {label}
    </Link>
  );
}
