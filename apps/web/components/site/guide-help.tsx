import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export function HelpRow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-3 text-title font-semibold hover:underline [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 group-open:rotate-180" />
      </summary>
      <div className="max-w-[48rem] pb-6 text-lead leading-6 text-ink-secondary">{children}</div>
    </details>
  );
}
