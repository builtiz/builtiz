import type { ReactNode } from 'react';

/**
 * A page's questions, all open (docs/design-system.md, "Public pages"): no accordion, so every answer is read,
 * searched and printed without a press. One column by default, as on the home page; `columns={2}` from 1024 px for a
 * longer list with the heading above it, where an even number of questions leaves no empty cell.
 */
export function Questions({ columns = 1, children }: { columns?: 1 | 2; children: ReactNode }) {
  return (
    <dl className={`flex flex-col border-b border-input-edge/30 ${columns === 2 ? 'lg:grid lg:grid-cols-2 lg:gap-x-24' : ''}`}>
      {children}
    </dl>
  );
}

export function Question({ q, children }: { q: string; children: ReactNode }) {
  return (
    <div className="border-t border-input-edge/30 py-6">
      <dt className="text-title font-semibold">{q}</dt>
      <dd className="mt-2 max-w-[38rem] text-title leading-7 text-ink-secondary">{children}</dd>
    </div>
  );
}
