'use client';

import dynamic from 'next/dynamic';

/** The schedule sheet loads when it is first opened, not with the page: most visits to a draft never open it. */
export const ScheduleSheet = dynamic(() => import('./schedule-sheet').then((piece) => piece.ScheduleSheet), { ssr: false });
