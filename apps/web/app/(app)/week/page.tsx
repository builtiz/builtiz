import { redirect } from 'next/navigation';

/** "This week" became the Calendar (21 Nov 2026). An old link opens it. */
export default function Week() {
  redirect('/calendar');
}
