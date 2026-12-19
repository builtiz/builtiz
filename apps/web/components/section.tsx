import { cn } from '@/lib/utils';
import type { ComponentProps, ReactNode } from 'react';

/** A white card that holds one part of a screen. Every screen is made of these. */
export function Section({ className, ...props }: ComponentProps<'section'>) {
  return <section className={cn('flex min-w-0 flex-col rounded-2xl bg-card shadow-card', className)} {...props} />;
}

/** A card's header: its title, and what acts on the whole card at the right. `titleId` names the card (`aria-labelledby`). */
export function SectionHeader({ title, titleId, children, className, ...props }: Omit<ComponentProps<'div'>, 'title'> & { title: ReactNode; titleId?: string }) {
  return (
    <div className={cn('flex min-h-pane-header items-center justify-between gap-3 border-b px-4 py-2 sm:px-[22px]', className)} {...props}>
      <h2 data-section-heading id={titleId} className="text-lead font-bold">
        {title}
      </h2>
      {children}
    </div>
  );
}

export function SectionBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-3.5 px-4 py-[18px] sm:px-[26px]', className)} {...props} />;
}

export function SectionFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t px-4 py-3 sm:px-[22px]', className)}
      {...props}
    />
  );
}
