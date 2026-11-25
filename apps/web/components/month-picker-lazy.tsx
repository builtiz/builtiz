'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';

/** The month picker's code (react-day-picker, date-fns) loads when the date field is first pointed at or focused, not with the page: it is the heaviest piece of the foot bar and most visits never open it. */
export const loadMonthPicker = () => void import('./month-picker').catch(() => undefined);

/** While it loads: the month's shape, so the popover opens at once at its final size. */
function MonthLoading() {
  return (
    <div className="flex h-[272px] w-[260px] flex-col gap-3 p-2">
      <span role="status" className="sr-only">
        Loading…
      </span>
      <Skeleton className="h-8 w-full" />
      <Skeleton className="w-full flex-1" />
    </div>
  );
}

export const MonthPicker = dynamic(() => import('./month-picker').then((piece) => piece.MonthPicker), { ssr: false, loading: MonthLoading });
