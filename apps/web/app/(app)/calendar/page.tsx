import { Suspense } from 'react';
import { CalendarScreen } from '@/components/calendar/calendar-screen';

export const metadata = { title: 'Calendar' };

/** The Calendar reads its view and date from the address, which is known only in the browser. */
export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarScreen />
    </Suspense>
  );
}
