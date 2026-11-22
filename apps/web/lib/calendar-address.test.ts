import { describe, expect, it } from 'vitest';
import { addressOf, backAddress, draftFrom, listOf, readAddress, rememberedView, rememberView, viewKey } from './calendar-address';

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
    expect(backAddress('/calendar?view=list&date=2026-11-01&list=failed')).toBe('/calendar?view=list&date=2026-11-01&list=failed');
    expect(backAddress('https://elsewhere.test/calendar?view=week')).toBeNull();
    expect(backAddress('//elsewhere.test')).toBeNull();
    expect(backAddress('/calendar?view=week&date=nonsense')).toBeNull();
    expect(backAddress(null)).toBeNull();
  });

  it('carries the way back in the draft address', () => {
    expect(draftFrom('d1', '/calendar?view=list&date=2026-11-01')).toBe('/drafts/d1?back=%2Fcalendar%3Fview%3Dlist%26date%3D2026-11-01');
  });
});

describe('which list List opens on', () => {
  it('Failed first when there are failed posts, else what the address names, else Scheduled', () => {
    expect(listOf('', true)).toBe('failed');
    expect(listOf('', false)).toBe('scheduled');
    expect(listOf('?list=posted', true)).toBe('posted');
    expect(listOf('?list=failed', false)).toBe('scheduled');
  });
});
