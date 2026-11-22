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
  const query = new URLSearchParams(value.slice('/calendar?'.length));
  const [view, date] = [query.get('view'), query.get('date')];
  return isView(view) && isDate(date) ? addressOf(view, date) : null;
}

/** A post's draft, opened from the Calendar, with the way back. */
export function draftFrom(draftId: string, back: string): string {
  return `/drafts/${draftId}?${new URLSearchParams({ back }).toString()}`;
}

/** The lists of Write: drafts, and the posts made from them. Failed shows only when there are failed posts. */
export const WRITE_LISTS = ['drafts', 'scheduled', 'posted', 'failed'] as const;
export type WriteList = (typeof WRITE_LISTS)[number];

/** The list Write shows: the one its address names (`/?view=scheduled`), else Drafts. Failed only when there are failed posts. */
export function writeListOf(search: string, anyFailed: boolean): WriteList {
  const named = new URLSearchParams(search).get('view');
  if (named === 'failed') return anyFailed ? 'failed' : 'drafts';
  return named === 'scheduled' || named === 'posted' ? named : 'drafts';
}

/** The address of a list of Write. */
export const writeListAddress = (list: WriteList, path = '/') => (list === 'drafts' ? path : `${path}?view=${list}`);

/** The Calendar had a List view once: its address now opens Write on Scheduled (or on the list it named). */
export function oldListAddress(search: string): string | null {
  const query = new URLSearchParams(search);
  if (query.get('view') !== 'list') return null;
  const list = query.get('list');
  return writeListAddress(list === 'failed' || list === 'posted' ? list : 'scheduled');
}

/** What is open over the Calendar in its side panel: a post or draft (by its draft), or a new post at a time. */
export type Panel = { kind: 'post'; draftId: string } | { kind: 'new'; at: number | null };

const DRAFT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The panel an address names: `&post=<draft id>`, or `&new=<ISO time>` (`&new=next` for the next open time). The
 * Calendar stays behind it, on the same view and date, so Back closes it and a reload opens it again.
 */
export function readPanel(search: string): Panel | null {
  const query = new URLSearchParams(search);
  const post = query.get('post');
  if (post && DRAFT_ID.test(post)) return { kind: 'post', draftId: post };
  const fresh = query.get('new');
  if (fresh === null) return null;
  const at = Date.parse(fresh);
  return { kind: 'new', at: Number.isNaN(at) ? null : at };
}

/** The Calendar's address with a panel open over it. */
export function panelAddress(view: CalendarView, date: string, panel: Panel): string {
  const query = new URLSearchParams({ view, date });
  if (panel.kind === 'post') query.set('post', panel.draftId);
  else query.set('new', panel.at === null ? 'next' : new Date(panel.at).toISOString());
  return `/calendar?${query.toString()}`;
}

/**
 * The composer a panel holds, by its key, and the draft it is told to open. A new post that is saved for the first
 * time gets an id and the address changes from `&new=` to `&post=`: it is still the same composer (`born`), so
 * the typing goes on and nothing is read again.
 */
export function panelComposer(panel: Panel, born: { key: string; draftId: string } | null): { key: string; draftId: string | undefined; isNew: boolean } {
  if (panel.kind === 'new') return { key: `new ${panel.at ?? 'next'}`, draftId: undefined, isNew: true };
  if (born && born.draftId === panel.draftId) return { key: born.key, draftId: undefined, isNew: true };
  return { key: panel.draftId, draftId: panel.draftId, isNew: false };
}
