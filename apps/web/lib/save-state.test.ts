import { describe, expect, it } from 'vitest';
import { headerState, onlineSource, savedAgain } from './save-state';

const base = { online: true, settled: null, changed: false } as const;

describe('what the header says about the open draft', () => {
  it('says Saved, Saving… and Not saved yet', () => {
    expect(headerState({ ...base, save: 'saved' }).kind).toBe('saved');
    expect(headerState({ ...base, save: 'saving' }).kind).toBe('saving');
    expect(headerState({ ...base, save: 'unsaved' }).kind).toBe('saving');
    expect(headerState({ ...base, save: 'failed' })).toEqual({ kind: 'not-saved', words: 'Not saved yet' });
  });

  it('says Offline when nothing is unsaved, and Offline · not saved yet when something is', () => {
    expect(headerState({ ...base, online: false, save: 'saved' })).toEqual({ kind: 'offline', words: 'Offline' });
    expect(headerState({ ...base, online: false, save: 'idle' }).kind).toBe('offline');
    expect(headerState({ ...base, online: false, save: 'unsaved' })).toEqual({ kind: 'offline-not-saved', words: 'Offline · not saved yet' });
    expect(headerState({ ...base, online: false, save: 'failed' }).kind).toBe('offline-not-saved');
  });

  it("shows a post's state once saved, and edits the post lacks before it", () => {
    const settled = { kind: 'scheduled' as const, pill: 'Scheduled · Wed, Nov 25, 9:05 AM' };
    expect(headerState({ ...base, save: 'saved', settled })).toEqual({ kind: 'scheduled', words: settled.pill });
    expect(headerState({ ...base, save: 'saved', settled, changed: true })).toEqual({ kind: 'edited', words: 'Edited · post not updated' });
    expect(headerState({ ...base, save: 'saving', settled }).kind).toBe('saving');
  });

  it('keeps the header quiet for a new empty draft but identifies unresolved saves', () => {
    expect(headerState({ ...base, save: 'idle' }).kind).toBe('none');
    expect(headerState({ ...base, save: 'changed_elsewhere' }).kind).toBe('not-saved');
    expect(headerState({ ...base, save: 'gone' }).kind).toBe('not-saved');
    expect(headerState({ ...base, save: 'too_long' }).kind).toBe('not-saved');
  });

  it('shows the green notice only when a failed save goes through', () => {
    expect(savedAgain(true, 'saved')).toBe(true);
    expect(savedAgain(false, 'saved')).toBe(false);
    expect(savedAgain(true, 'saving')).toBe(false);
  });
});

describe('whether the browser is online', () => {
  it('reads navigator.onLine and hears online and offline', () => {
    const heard = new Map<string, () => void>();
    const fake = {
      navigator: { onLine: true },
      addEventListener: (name: string, fn: () => void) => void heard.set(name, fn),
      removeEventListener: (name: string) => void heard.delete(name),
    };
    const source = onlineSource(fake as never);
    let told = 0;
    const stop = source.watch(() => (told += 1));
    fake.navigator.onLine = false;
    heard.get('offline')?.();
    expect(source.read()).toBe(false);
    expect(told).toBe(1);
    stop();
    expect(heard.size).toBe(0);
  });
});
