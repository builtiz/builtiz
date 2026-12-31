import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function GuideCard({ href, mark, name, children }: { href: string; mark: ReactNode; name: string; children: ReactNode }) {
  return (
    <Link href={href} prefetch={false} className="group flex h-full items-center gap-3 rounded-2xl border border-input-edge/30 bg-card p-4 shadow-card sm:p-5 transition-[box-shadow,border-color] hover:border-foreground/60 hover:shadow-lift min-[23rem]:max-sm:flex-wrap min-[23rem]:max-sm:gap-y-3">
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted sm:size-14">{mark}</span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] min-[23rem]:max-sm:order-last min-[23rem]:max-sm:basis-full">
        <span className="block text-title font-bold group-hover:underline group-hover:underline-offset-4">{name}</span>
        <span className="mt-0.5 block text-body text-ink-secondary">{children}</span>
      </span>
      <ArrowRight className="ml-auto size-5 shrink-0 text-ink-secondary motion-safe:transition-transform motion-safe:group-hover:translate-x-1" aria-hidden="true" />
    </Link>
  );
}
