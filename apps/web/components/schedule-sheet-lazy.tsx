'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';

/** While the sheet's code loads: the sheet's shape over the screen, so the press is seen at once and nothing jumps. */
function SheetLoading() {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/10 sm:items-center">
      <div className="flex w-full flex-col gap-4 rounded-t-2xl bg-card p-6 shadow-card sm:max-w-card sm:rounded-2xl">
        <span role="status" className="sr-only">
          Loading…
        </span>
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    </div>
  );
}

/** The schedule sheet loads when it is first opened, not with the page: most visits to a draft never open it. */
export const ScheduleSheet = dynamic(() => import('./schedule-sheet').then((piece) => piece.ScheduleSheet), { ssr: false, loading: SheetLoading });
