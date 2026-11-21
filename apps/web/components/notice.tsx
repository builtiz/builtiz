import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';

/**
 * A message inside a screen that needs the person: what happened, then the
 * buttons that act on it. Peach when the person must choose, rose when
 * something was not saved or posted, grey for plain news ("Your email is confirmed").
 */
export function Notice({
  tone = 'needs-you',
  role = 'alert',
  children,
  actions,
}: {
  tone?: 'needs-you' | 'not-posted' | 'note';
  role?: 'alert' | 'status';
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Alert variant={tone} role={role} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <span className="min-w-0 flex-1">{children}</span>
      {actions ? <span className="flex flex-wrap gap-2">{actions}</span> : null}
    </Alert>
  );
}
