import type { ReactNode } from 'react';
import { LEAD } from '@/components/site/site-pieces';

/**
 * A page's questions, all open (docs/design-system.md, "Public pages"): no accordion, so every answer is read,
 * searched and printed without a press. One piece for every page since 15 Dec (the audits found four hand-made copies).
 * One column by default, as on the home page; `columns={2}` from 1024 px for a longer list with the heading above it,
 * where an even number of questions leaves no empty cell. `flush`: under a section's own rule (a network, an assistant
 * or a tool page), so the list starts with no rule of its own and ends with none; the rules between questions stay.
 */
export function Questions({ columns = 1, flush = false, className, children }: { columns?: 1 | 2; flush?: boolean; className?: string; children: ReactNode }) {
  const rules = flush ? '[&>div:first-child]:border-t-0 [&>div:first-child]:pt-0 [&>div:last-child]:pb-0' : 'border-b border-input-edge/30';
  return <dl className={`flex flex-col ${rules} ${columns === 2 ? 'lg:grid lg:grid-cols-2 lg:gap-x-24' : ''} ${className ?? ''}`.replace(/\s+/g, ' ').trim()}>{children}</dl>;
}

/** One question and its answer. `q` is a sentence, or one drawn with a command in it (an assistant page). */
export function Question({ q, children }: { q: ReactNode; children: ReactNode }) {
  return (
    <div className="border-t border-input-edge/30 py-6">
      <dt className="text-title font-semibold">{q}</dt>
      <dd className={`mt-2 max-w-[38rem] ${LEAD}`}>{children}</dd>
    </div>
  );
}
