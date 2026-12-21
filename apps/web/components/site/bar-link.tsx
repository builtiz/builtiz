'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { currentPlace, revealBy } from '@/lib/site-bar';

/**
 * One of the bar's places, marked `aria-current` while the visitor is in it (lib/site-bar.ts `currentPlace`). Drawn
 * by the server too, with its mark, so it works without JavaScript; in the browser it follows the page, since the
 * bar stays as a visitor moves between pages. How the mark looks is the caller's `className`. In the phone's row
 * (`reveal`), the current place is scrolled into the row when it opens cut or out of sight; only the row moves,
 * never the page.
 */
export function BarLink({ href, label, className, reveal = false, directory = false, children }: {
  href: string; label: string; className: string; reveal?: boolean; directory?: boolean; children?: ReactNode;
}) {
  const current = currentPlace(usePathname() ?? '', href);
  const link = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const row = link.current?.closest('ul');
    if (!reveal || !current || !link.current || !row) return;
    // 4 px: the row's padding, which holds the focus outline.
    row.scrollLeft += revealBy(link.current.getBoundingClientRect(), row.getBoundingClientRect(), 4);
  }, [reveal, current]);

  return (
    <Link
      ref={link}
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
