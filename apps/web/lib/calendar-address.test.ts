import { describe, expect, it } from 'vitest';
import { addressOf, panelAddress, panelComposer, readPanel, backAddress, draftFrom, oldListAddress, readAddress, rememberedView, rememberView, viewKey, writeListAddress, writeListOf } from './calendar-address';

const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), kept };
};

describe('the Calendar address', () => {
  it('opens on Week and today when nothing is said', () => {
    expect(readAddress('', '2026-11-21', null)).toEqual({ view: 'week', date: '2026-11-21' });
  });

  it('the address wins, then the remembered view', () => {
    expect(readAddress('?view=month&date=2026-12-01', '2026-11-21', 'day')).toEqual({ view: 'month', date: '2026-12-01' });
    expect(readAddress('?date=2026-12-01', '2026-11-21', 'day')).toEqual({ view: 'day', date: '2026-12-01' });
  });

  it('ignores what it cannot read', () => {
    expect(readAddress('?view=year&date=2026-02-30', '2026-11-21', 'nonsense')).toEqual({ view: 'week', date: '2026-11-21' });
  });

  it('writes the view and date back', () => {
    expect(addressOf('day', '2026-11-24')).toBe('/calendar?view=day&date=2026-11-24');
  });
});

describe('the remembered view', () => {
  it('is kept per account', () => {
    const storage = memory();
    rememberView(storage, 'acc-1', 'month');
    expect(storage.kept.get(viewKey('acc-1'))).toBe('month');
    expect(rememberedView(storage, 'acc-1')).toBe('month');
    expect(rememberedView(storage, 'acc-2')).toBeNull();
    expect(rememberedView(storage, null)).toBeNull();
  });

  it('a browser that keeps nothing still works', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(() => rememberView(broken, 'acc-1', 'day')).not.toThrow();
    expect(rememberedView(broken, 'acc-1')).toBeNull();
    expect(rememberedView(null, 'acc-1')).toBeNull();
  });
});

describe('the way back from a post', () => {
  it('follows only a Calendar address', () => {
    expect(backAddress('/calendar?view=month&date=2026-11-01')).toBe('/calendar?view=month&date=2026-11-01');
    expect(backAddress('/calendar?view=list&date=2026-11-01')).toBeNull();
    expect(backAddress('https://elsewhere.test/calendar?view=week')).toBeNull();
    expect(backAddress('//elsewhere.test')).toBeNull();
    expect(backAddress('/calendar?view=week&date=nonsense')).toBeNull();
    expect(backAddress(null)).toBeNull();
  });

  it('carries the way back in the draft address', () => {
    expect(draftFrom('d1', '/calendar?view=week&date=2026-11-01')).toBe('/drafts/d1?back=%2Fcalendar%3Fview%3Dweek%26date%3D2026-11-01');
  });
});

describe('the lists of Write', () => {
  it('opens on Drafts, and on the list the address names', () => {
    expect(writeListOf('', true)).toBe('drafts');
    expect(writeListOf('?view=scheduled', false)).toBe('scheduled');
    expect(writeListOf('?view=posted', false)).toBe('posted');
    expect(writeListOf('?view=nonsense', false)).toBe('drafts');
  });

  it('shows Failed only when there are failed posts', () => {
    expect(writeListOf('?view=failed', true)).toBe('failed');
    expect(writeListOf('?view=failed', false)).toBe('drafts');
  });

  it('writes the list into the address, and keeps Drafts plain', () => {
    expect(writeListAddress('drafts')).toBe('/');
    expect(writeListAddress('scheduled')).toBe('/?view=scheduled');
    expect(writeListAddress('failed', '/drafts/d1')).toBe('/drafts/d1?view=failed');
  });

  it('an old Calendar List address opens Write on the list it meant', () => {
    expect(oldListAddress('?view=list&date=2026-11-23')).toBe('/?view=scheduled');
    expect(oldListAddress('?view=list&list=failed')).toBe('/?view=failed');
    expect(oldListAddress('?view=week')).toBeNull();
  });
});

describe('the panel over the Calendar', () => {
  const ID = '0ce95f69-226d-4262-baff-d9c0e44a985b';
  it('is named in the address, beside the view and date', () => {
    expect(panelAddress('month', '2026-11-22', { kind: 'post', draftId: ID })).toBe(`/calendar?view=month&date=2026-11-22&post=${ID}`);
    expect(readPanel(`?view=month&date=2026-11-22&post=${ID}`)).toEqual({ kind: 'post', draftId: ID });
    expect(readAddress(`?view=month&date=2026-11-22&post=${ID}`, '2026-11-21', null)).toEqual({ view: 'month', date: '2026-11-22' });
  });
  it('a new post carries its time, or asks for the next open time', () => {
    const at = Date.parse('2026-11-24T17:00:00.000Z');
    expect(readPanel(panelAddress('week', '2026-11-23', { kind: 'new', at }).split('?')[1]!)).toEqual({ kind: 'new', at });
    expect(readPanel(panelAddress('week', '2026-11-23', { kind: 'new', at: null }).split('?')[1]!)).toEqual({ kind: 'new', at: null });
  });
  it('reads nothing from an address without one, or with an id that is not one', () => {
    expect(readPanel('?view=week')).toBeNull();
    expect(readPanel('?post=../../etc')).toBeNull();
  });
});

describe('the composer a panel holds', () => {
  const ID = '0ce95f69-226d-4262-baff-d9c0e44a985b';
  it('a new post stays the same composer when its first save gives it an address', () => {
    const fresh = panelComposer({ kind: 'new', at: 42 }, null);
    expect(fresh).toEqual({ key: 'new 42', draftId: undefined, isNew: true });
    expect(panelComposer({ kind: 'post', draftId: ID }, { key: fresh.key, draftId: ID })).toEqual({ key: 'new 42', draftId: undefined, isNew: true });
  });
  it('another post is another composer, opened by its draft', () => {
    expect(panelComposer({ kind: 'post', draftId: ID }, null)).toEqual({ key: ID, draftId: ID, isNew: false });
    expect(panelComposer({ kind: 'post', draftId: ID }, { key: 'new 42', draftId: 'other' })).toEqual({ key: ID, draftId: ID, isNew: false });
  });
});
