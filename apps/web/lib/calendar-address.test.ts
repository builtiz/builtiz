import { describe, expect, it } from 'vitest';
import { addressOf, readAddress, rememberedView, rememberView, viewKey } from './calendar-address';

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
