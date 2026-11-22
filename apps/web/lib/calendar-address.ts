/**
 * Where the Calendar is, in its address (`/calendar?view=week&date=2026-11-23`), so Back and a shared link open
 * the same view, and the view a person last chose, remembered in this browser for their account. Plain code
 * with tests (calendar-address.test.ts).
 */

import { CALENDAR_VIEWS, isDate, type CalendarView } from './calendar-dates';

/** The view the Calendar opens on when neither the address nor this browser names one. */
export const FIRST_VIEW: CalendarView = 'week';

/** The local storage key of the last view, one per account (docs/architecture.md, "In the browser"). */
export const viewKey = (account: string) => `builtiz:calendar-view:${account}`;

const isView = (value: string | null | undefined): value is CalendarView => (CALENDAR_VIEWS as readonly string[]).includes(value ?? '');

/** The view and date an address names; what it lacks comes from the remembered view and today. */
export function readAddress(search: string, today: string, remembered: string | null): { view: CalendarView; date: string } {
  const query = new URLSearchParams(search);
  const view = query.get('view');
  const date = query.get('date');
  return { view: isView(view) ? view : isView(remembered) ? remembered : FIRST_VIEW, date: isDate(date) ? date : today };
}

/** The address of a view and a date. */
export function addressOf(view: CalendarView, date: string): string {
  return `/calendar?${new URLSearchParams({ view, date }).toString()}`;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

/** The view this browser remembers for the account, or null. A browser that keeps nothing answers null. */
export function rememberedView(storage: Storage | null, account: string | null): CalendarView | null {
  if (!storage || !account) return null;
  try {
    const value = storage.getItem(viewKey(account));
    return isView(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remembers the view for the account. A browser that keeps nothing keeps nothing, and the Calendar still works. */
export function rememberView(storage: Storage | null, account: string | null, view: CalendarView): void {
  if (!storage || !account) return;
  try {
    storage.setItem(viewKey(account), view);
  } catch {
    // Storage switched off or full: the view is simply not remembered.
  }
}
