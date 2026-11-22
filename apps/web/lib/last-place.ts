/**
 * Where a person was in each place, so the menu brings them back there: plain code with tests (last-place.test.ts).
 *
 * For Write and for the Calendar, the last address visited in this tab and how far it was scrolled, kept in
 * session storage under the account (`builtiz:last-place:<account>`). The menu's link to a place the person is
 * not in opens that address (the Calendar on the month they left, Write on the filter and draft they left). The
 * link to the place they are in opens its start, as menus do. A sign-out forgets them.
 */
export const PLACES = ['write', 'calendar'] as const;
export type Place = (typeof PLACES)[number];

export const PLACE_START: Record<Place, string> = { write: '/', calendar: '/calendar' };
export const PLACE_KEY_PREFIX = 'builtiz:last-place:';
export const placeKey = (account: string) => `${PLACE_KEY_PREFIX}${account}`;

export interface Remembered {
  address: string;
  /** How far the page was scrolled, and each scrolling list in it by its name (`data-keep-scroll`). */
  scroll: { page: number; lists: Record<string, number> };
}

/** The place an address is in, or null for the other screens (Settings, Approvals). */
export function placeOf(path: string): Place | null {
  if (path === '/' || path === '/drafts' || path.startsWith('/drafts/')) return 'write';
  if (path === '/calendar' || path.startsWith('/calendar/')) return 'calendar';
  return null;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

function readAll(storage: Storage | null, account: string | null): Partial<Record<Place, Remembered>> {
  if (!storage || !account) return {};
  try {
    const value: unknown = JSON.parse(storage.getItem(placeKey(account)) ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Partial<Record<Place, Remembered>>) : {};
  } catch {
    return {};
  }
}

const isRemembered = (value: unknown, place: Place): value is Remembered => {
  const kept = value as Remembered | undefined;
  if (!kept || typeof kept.address !== 'string' || typeof kept.scroll !== 'object' || kept.scroll === null) return false;
  // Only an address of this app, in this place, is ever followed.
  if (!kept.address.startsWith('/') || kept.address.startsWith('//')) return false;
  return placeOf(kept.address.split('?')[0]!) === place;
};

/** What is remembered of a place for the account, or null. */
export function recall(storage: Storage | null, account: string | null, place: Place): Remembered | null {
  const kept = readAll(storage, account)[place];
  if (!isRemembered(kept, place)) return null;
  return { address: kept.address, scroll: { page: Number(kept.scroll.page) || 0, lists: typeof kept.scroll.lists === 'object' && kept.scroll.lists !== null ? kept.scroll.lists : {} } };
}

/** Remembers a place's address, or its scroll, for the account. A browser that keeps nothing keeps nothing. */
export function remember(storage: Storage | null, account: string | null, place: Place, change: Partial<Remembered>): void {
  if (!storage || !account) return;
  try {
    const all = readAll(storage, account);
    const before = recall(storage, account, place);
    // A new address starts at its top; the same address keeps its scroll.
    const address = change.address ?? before?.address ?? PLACE_START[place];
    const scroll = change.scroll ?? (before && before.address === address ? before.scroll : { page: 0, lists: {} });
    storage.setItem(placeKey(account), JSON.stringify({ ...all, [place]: { address, scroll } }));
  } catch {
    // Storage switched off or full: the menu opens each place at its start.
  }
}

/** Where the menu's link to a place goes: its start when the person is in it, else where they last were in it. */
export function menuAddress(place: Place, current: Place | null, remembered: Remembered | null): string {
  if (current === place) return PLACE_START[place];
  return remembered?.address ?? PLACE_START[place];
}

/** A sign-out forgets every remembered place in this tab, of any account. */
export function forgetPlaces(storage: Storage | null): void {
  if (!storage) return;
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => !!key && key.startsWith(PLACE_KEY_PREFIX));
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/**
 * A draft was deleted: no remembered address names it any more, so the menu never opens a deleted draft. Write
 * falls back to its list (keeping the filter), the Calendar to the same view without the panel. Answers what was
 * remembered before, to put back if the delete is undone.
 */
export function dropDraft(storage: Storage | null, account: string | null, draftId: string): Partial<Record<Place, Remembered>> {
  const before: Partial<Record<Place, Remembered>> = {};
  for (const place of PLACES) {
    const kept = recall(storage, account, place);
    if (!kept || !kept.address.includes(draftId)) continue;
    before[place] = kept;
    const [path, search = ''] = kept.address.split('?');
    const query = new URLSearchParams(search);
    query.delete('post');
    const rest = query.toString();
    const base = place === 'write' ? PLACE_START.write : path!;
    remember(storage, account, place, { address: rest ? `${base}?${rest}` : base, scroll: kept.scroll });
  }
  return before;
}

/** The delete was undone: what was remembered before it is remembered again. */
export function putBack(storage: Storage | null, account: string | null, before: Partial<Record<Place, Remembered>>): void {
  for (const place of PLACES) {
    const kept = before[place];
    if (kept) remember(storage, account, place, kept);
  }
}

/** True when a remembered scroll is worth putting back: something was scrolled. */
export function wasScrolled(scroll: Remembered['scroll']): boolean {
  return scroll.page > 0 || Object.values(scroll.lists).some((top) => top > 0);
}

/**
 * Whether the scroll is where it was. `lists` holds each list on screen now; a remembered list that is not there
 * yet (its rows are loading) is not there, unless it was at its top.
 */
export function scrollIsBack(now: Remembered['scroll'], target: Remembered['scroll']): boolean {
  if (Math.abs(now.page - target.page) >= 2) return false;
  return Object.entries(target.lists).every(([name, top]) => (name in now.lists ? Math.abs(now.lists[name]! - top) < 2 : top === 0));
}
