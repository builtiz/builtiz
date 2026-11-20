import type { ReactNode } from 'react';

/**
 * What a section shows when it has nothing yet, is loading, or could not load:
 * a short heading, a sentence or two, and one way forward.
 */
export function EmptyState({
  title,
  children,
  action,
  role,
}: {
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  role?: 'status' | 'alert';
}) {
  return (
    <div role={role} className="flex flex-col items-center gap-2 px-[22px] py-12 text-center text-ink-secondary">
      {title ? <h2 className="text-[15px] font-bold text-foreground">{title}</h2> : null}
      {children}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
