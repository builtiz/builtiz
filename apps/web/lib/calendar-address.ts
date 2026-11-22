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

/**
 * Where a post opened from the Calendar goes back to: the Calendar address it was opened from (`?back=`), when
 * it is one. Anything else is not followed.
 */
export function backAddress(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/calendar?')) return null;
  const { view, date } = readAddress(value.slice('/calendar'.length), '', null);
  if (!isDate(date)) return null;
  const list = new URLSearchParams(value.slice('/calendar'.length)).get('list');
  return list && LISTS.includes(list as CalendarList) ? `${addressOf(view, date)}&list=${list}` : addressOf(view, date);
}

/** A post's draft, opened from the Calendar, with the way back. */
export function draftFrom(draftId: string, back: string): string {
  return `/drafts/${draftId}?${new URLSearchParams({ back }).toString()}`;
}

export const LISTS = ['failed', 'scheduled', 'posted'] as const;
export type CalendarList = (typeof LISTS)[number];

/** The list the List view opens on: the one the address names, else Failed when there are failed posts, else Scheduled. */
export function listOf(search: string, anyFailed: boolean): CalendarList {
  const named = new URLSearchParams(search).get('list');
  if (named === 'failed' && anyFailed) return 'failed';
  if (named === 'scheduled' || named === 'posted') return named;
  return anyFailed ? 'failed' : 'scheduled';
}
