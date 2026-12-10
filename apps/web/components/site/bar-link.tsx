'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { currentPlace } from '@/lib/site-bar';

/**
 * One of the bar's places, marked `aria-current` while the visitor is in it (lib/site-bar.ts `currentPlace`). Drawn
 * by the server too, with its mark, so it works without JavaScript; in the browser it follows the page, since the
 * bar stays as a visitor moves between pages. How the mark looks is the caller's `className`.
 */
export function BarLink({ href, label, className }: { href: string; label: string; className: string }) {
  const current = currentPlace(usePathname() ?? '', href);
  return (
    <Link href={href} aria-current={current} className={className}>
      {label}
    </Link>
  );
}
