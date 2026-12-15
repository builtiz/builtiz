import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * The site's list of rows, each a link to its own page: the home page's networks and assistants, /networks and
 * /assistants (Register 13 Dec, 3 and the 13 Dec site audit, which found the row written four times). A rule above,
 * between and below the rows; `className` places the list on its page.
 */
export function SiteRows({ className, children }: { className?: string; children: ReactNode }) {
  return <ul className={`flex flex-col divide-y divide-input-edge/30 border-y border-input-edge/30 ${className ?? ''}`.trim()}>{children}</ul>;
}

const NAME = 'text-step font-bold underline-offset-4 group-hover:underline';

/**
 * One row: its mark, its name, then what the page holds, and an arrow. `home` is the home page's tighter row (a bare
 * 20 px mark); `list` is a list page's (a white tile). `sub`, a line under the name (a network's counts on /networks),
 * moves `detail` to the right in semibold from 640 px.
 */
export function SiteRow({ href, mark, name, detail, sub, size = 'list' }: { href: string; mark: ReactNode; name: string; detail: string; sub?: ReactNode; size?: 'home' | 'list' }) {
  return (
    <li>
      <Link href={href} className={size === 'home' ? 'group flex min-h-14 items-center gap-4 py-4' : 'group flex min-h-16 items-center gap-4 py-5 sm:gap-5'}>
        {mark}
        {sub === undefined ? (
          <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <span className={NAME}>{name}</span>
            <span className="text-body text-ink-secondary">{detail}</span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-6">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={NAME}>{name}</span>
              <span className="text-body text-ink-secondary">{sub}</span>
            </span>
            <span className="mt-1 text-body font-semibold text-ink-secondary sm:mt-0 sm:shrink-0">{detail}</span>
          </span>
        )}
        <ArrowRight aria-hidden="true" className="size-5 shrink-0 text-ink-secondary" />
      </Link>
    </li>
  );
}
