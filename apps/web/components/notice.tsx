import { Check, CircleAlert, Info, TriangleAlert, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { leadOf } from '../lib/toast-time';

/**
 * A message inside a screen that needs the person: what happened, then the
 * buttons that act on it. Amber when the person must choose, rose when
 * something was not saved or posted, green when it went through after all
 * ("Saved. Builtiz has your newest text."), grey for plain news ("Your new password is saved").
 * Colour never speaks alone: each tone has its mark, the same as a message of that colour (message-card.tsx): a
 * circled "!" amber, a triangle rose (no-signal when offline), a tick green, "i" grey. In rose and green the first
 * sentence of plain words is bold, so the fact is read first.
 */
export function Notice({
  tone = 'needs-you',
  role = 'alert',
  offline = false,
  children,
  actions,
}: {
  tone?: 'needs-you' | 'not-posted' | 'posted' | 'note';
  /** `null`: a quiet note, never read out on its own (the alert role is the default). */
  role?: 'alert' | 'status' | null;
  /** A rose notice that is about being offline shows the no-signal mark. */
  offline?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const mark = 'mt-0.5 size-4 flex-none self-start';
  const icon =
    tone === 'not-posted' ? (
      offline ? <WifiOff aria-hidden="true" className={mark} /> : <TriangleAlert aria-hidden="true" className={mark} />
    ) : tone === 'posted' ? (
      <Check aria-hidden="true" className={mark} />
    ) : tone === 'needs-you' ? (
      <CircleAlert aria-hidden="true" className={mark} />
    ) : (
      <Info aria-hidden="true" className={mark} />
    );
  const words =
    typeof children === 'string' && (tone === 'not-posted' || tone === 'posted') ? (
      (() => {
        const { lead, rest } = leadOf(children);
        return (
          <>
            <span className="font-semibold">{lead}</span>
            {rest}
          </>
        );
      })()
    ) : (
      children
    );
  return (
    <Alert variant={tone} role={role ?? undefined} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {/* Wrap actions below the message before they squeeze it into a column of single words. */}
      <span className="flex min-w-0 flex-[1_1_15rem] gap-2">
        {icon}
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{words}</span>
      </span>
      {actions ? <span className="flex min-w-0 flex-wrap gap-2">{actions}</span> : null}
    </Alert>
  );
}
