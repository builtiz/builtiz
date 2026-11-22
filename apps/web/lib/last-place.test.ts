import { describe, expect, it } from 'vitest';
import { dropDraft, forgetPlaces, menuAddress, placeKey, placeOf, putBack, recall, remember, scrollIsBack, wasScrolled } from './last-place';

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    key: (index: number) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
    kept,
  };
}

describe('the place an address is in', () => {
  it('Write holds the lists and every draft; the Calendar its own address', () => {
    expect(placeOf('/')).toBe('write');
    expect(placeOf('/drafts/abc')).toBe('write');
    expect(placeOf('/calendar')).toBe('calendar');
    expect(placeOf('/settings')).toBeNull();
    expect(placeOf('/calendars')).toBeNull();
  });
});

describe('where a person was in each place', () => {
  const month = '/calendar?view=month&date=2026-11-22';

  it('is kept per account and per place', () => {
    const storage = memory();
    remember(storage, 'acc-1', 'calendar', { address: month });
    remember(storage, 'acc-1', 'write', { address: '/drafts/d1?view=scheduled' });
    expect(recall(storage, 'acc-1', 'calendar')?.address).toBe(month);
    expect(recall(storage, 'acc-1', 'write')?.address).toBe('/drafts/d1?view=scheduled');
    expect(recall(storage, 'acc-2', 'calendar')).toBeNull();
    expect(recall(storage, null, 'calendar')).toBeNull();
  });

  it('the scroll stays with its address, and a new address starts at its top', () => {
    const storage = memory();
    remember(storage, 'acc-1', 'calendar', { address: month });
    remember(storage, 'acc-1', 'calendar', { scroll: { page: 640, lists: {} } });
    expect(recall(storage, 'acc-1', 'calendar')).toEqual({ address: month, scroll: { page: 640, lists: {} } });
    // The same address again keeps it; another one does not.
    remember(storage, 'acc-1', 'calendar', { address: month });
    expect(recall(storage, 'acc-1', 'calendar')?.scroll.page).toBe(640);
    remember(storage, 'acc-1', 'calendar', { address: '/calendar?view=week&date=2026-11-23' });
    expect(recall(storage, 'acc-1', 'calendar')?.scroll.page).toBe(0);
  });

  it('the menu opens a place you are not in where you left it, and the place you are in at its start', () => {
    const kept = { address: month, scroll: { page: 0, lists: {} } };
    expect(menuAddress('calendar', 'write', kept)).toBe(month);
    expect(menuAddress('calendar', null, kept)).toBe(month);
    expect(menuAddress('calendar', 'calendar', kept)).toBe('/calendar');
    expect(menuAddress('write', 'calendar', null)).toBe('/');
  });

  it('never follows an address that is not in that place, or not of this app', () => {
    const storage = memory();
    storage.setItem(placeKey('acc-1'), JSON.stringify({ calendar: { address: '//elsewhere.test/calendar', scroll: { page: 0, lists: {} } }, write: { address: '/settings', scroll: { page: 0, lists: {} } } }));
    expect(recall(storage, 'acc-1', 'calendar')).toBeNull();
    expect(recall(storage, 'acc-1', 'write')).toBeNull();
    storage.setItem(placeKey('acc-1'), 'not json');
    expect(recall(storage, 'acc-1', 'calendar')).toBeNull();
  });

  it('a sign-out forgets them, and a browser that keeps nothing still works', () => {
    const storage = memory();
    remember(storage, 'acc-1', 'calendar', { address: month });
    storage.setItem('builtiz:account', 'acc-1');
    forgetPlaces(storage);
    expect(recall(storage, 'acc-1', 'calendar')).toBeNull();
    expect(storage.kept.get('builtiz:account')).toBe('acc-1');
    expect(() => remember(null, 'acc-1', 'calendar', { address: month })).not.toThrow();
    expect(() => forgetPlaces(null)).not.toThrow();
  });
});

describe('a deleted draft', () => {
  const ID = '0ce95f69-226d-4262-baff-d9c0e44a985b';

  it('is never where the menu leads: Write opens its list on the same filter, the Calendar the same view', () => {
    const storage = memory();
    remember(storage, 'acc-1', 'write', { address: `/drafts/${ID}?view=scheduled`, scroll: { page: 0, lists: { scheduled: 300 } } });
    remember(storage, 'acc-1', 'calendar', { address: `/calendar?view=month&date=2026-11-22&post=${ID}` });
    dropDraft(storage, 'acc-1', ID);
    expect(recall(storage, 'acc-1', 'write')).toEqual({ address: '/?view=scheduled', scroll: { page: 0, lists: { scheduled: 300 } } });
    expect(recall(storage, 'acc-1', 'calendar')?.address).toBe('/calendar?view=month&date=2026-11-22');
  });

  it('leaves other addresses alone, and Undo puts back what was remembered', () => {
    const storage = memory();
    remember(storage, 'acc-1', 'write', { address: '/drafts/another' });
    expect(dropDraft(storage, 'acc-1', ID)).toEqual({});
    expect(recall(storage, 'acc-1', 'write')?.address).toBe('/drafts/another');
    remember(storage, 'acc-1', 'write', { address: `/drafts/${ID}` });
    const before = dropDraft(storage, 'acc-1', ID);
    expect(recall(storage, 'acc-1', 'write')?.address).toBe('/');
    putBack(storage, 'acc-1', before);
    expect(recall(storage, 'acc-1', 'write')?.address).toBe(`/drafts/${ID}`);
  });
});

describe('putting the scroll back', () => {
  it('is tried only when something was scrolled', () => {
    expect(wasScrolled({ page: 0, lists: { drafts: 0 } })).toBe(false);
    expect(wasScrolled({ page: 0, lists: { drafts: 40 } })).toBe(true);
    expect(wasScrolled({ page: 300, lists: {} })).toBe(true);
  });

  it('is done when the page and every remembered list are where they were', () => {
    const target = { page: 640, lists: { scheduled: 900 } };
    expect(scrollIsBack({ page: 640, lists: { scheduled: 900 } }, target)).toBe(true);
    expect(scrollIsBack({ page: 639, lists: { scheduled: 901 } }, target)).toBe(true);
    // The page is shorter while its content loads; a list not drawn yet is not there.
    expect(scrollIsBack({ page: 200, lists: { scheduled: 900 } }, target)).toBe(false);
    expect(scrollIsBack({ page: 640, lists: {} }, target)).toBe(false);
    expect(scrollIsBack({ page: 0, lists: {} }, { page: 0, lists: { drafts: 0 } })).toBe(true);
  });
});
