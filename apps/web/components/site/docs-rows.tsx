import { ArrowRight, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';

/** Places to go next, one under another, each with a line on what is there. A link that leaves the site says where to. */
export function DocsRows({ rows }: { rows: { href: string; label: string; about: string }[] }) {
  return (
    <ul className="border-b border-input-edge/30">
      {rows.map(({ href, label, about }) => {
        const away = href.startsWith('https://');
        const Arrow = away ? ArrowUpRight : ArrowRight;
        return (
          <li key={label} className="border-t border-input-edge/30">
            <Link href={href} prefetch={false} className="group flex items-center gap-4 rounded-sm py-4 active:bg-accent">
              <span className="min-w-0 flex-1">
                <span className="block text-title font-semibold underline underline-offset-4 group-hover:decoration-2">{label}{away ? <span className="sr-only"> on GitHub</span> : null}</span>
                <span className="mt-1 block text-lead leading-6 text-ink-secondary">{about}</span>
              </span>
              <Arrow aria-hidden="true" className="size-5 shrink-0 text-ink-secondary group-hover:text-foreground motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
