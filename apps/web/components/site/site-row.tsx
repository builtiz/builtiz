import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Each homepage group shows every public guide, even as the list grows. */
export function SiteRows({ children }: { children: ReactNode }) {
  return <ul className="grid content-start gap-3 min-[23rem]:grid-cols-2">{children}</ul>;
}

export function SiteRow({ href, mark, name }: { href: string; mark: ReactNode; name: string }) {
  return (
    <li>
      <Link href={href} prefetch={false} className="group flex h-full min-h-14 items-center gap-2 rounded-2xl border border-input-edge/30 bg-card p-3 shadow-card transition-[border-color,box-shadow] hover:border-foreground/60 hover:shadow-lift sm:gap-3 sm:p-4">
        {mark}
        <span className="min-w-0 flex-1 text-lead font-bold underline-offset-4 group-hover:underline [overflow-wrap:anywhere]">{name}</span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-ink-secondary motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
      </Link>
    </li>
  );
}
