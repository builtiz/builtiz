import { describe, expect, it } from 'vitest';
import { ALLOW_CHOICES_KEY, choicesReader as makeReader, keepChoices as storeChoices, takeChoices as readChoices } from './allow-choices';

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

const REQUEST = 'fingerprint-for-request';
const CHOSEN = { canPost: true, socialAccountIds: ['s2'], emails: false };

const REVIEW = 'access-version-one';
const keepChoices = (storage: Parameters<typeof storeChoices>[0], account: string, request: string, choices: Parameters<typeof storeChoices>[3]) =>
  storeChoices(storage, account, request, choices, REVIEW);
const takeChoices = (storage: Parameters<typeof readChoices>[0], account: string, request: string, usable: readonly string[] | null) =>
  readChoices(storage, account, request, usable, REVIEW);
const choicesReader = () => {
  const read = makeReader();
  return (...args: Parameters<typeof takeChoices>) => read(...args, REVIEW);
};

describe('the permission screen\'s choices across a sign-in midway (failure audit, 9 Dec)', () => {
  it('come back for the same request, in the same account, once', () => {
    const storage = memory();
    keepChoices(storage, 'acc-1', REQUEST, CHOSEN);
    expect(storage.kept.has(`${ALLOW_CHOICES_KEY}acc-1`)).toBe(true);
    expect(takeChoices(storage, 'acc-1', REQUEST, ['s1', 's2', 's3'])).toEqual(CHOSEN);
    // Read once: a later visit starts as usual.
    expect(takeChoices(storage, 'acc-1', REQUEST, ['s1', 's2', 's3'])).toBeNull();
  });

  it('never come back for another request, or for another account signed in on the same tab', () => {
    const storage = memory();
    keepChoices(storage, 'acc-1', REQUEST, CHOSEN);
    expect(takeChoices(storage, 'acc-1', 'client_id=other&sig=x', ['s2'])).toBeNull();
    keepChoices(storage, 'acc-1', REQUEST, CHOSEN);
    expect(takeChoices(storage, 'acc-2', REQUEST, ['s2'])).toBeNull();
    // Whoever signs in, nothing of the first account stays kept.
    expect(storage.kept.size).toBe(0);
  });

  it('keep only the social accounts that can still be chosen, and all of them when those could not be read', () => {
    const storage = memory();
    keepChoices(storage, 'acc-1', REQUEST, { canPost: true, socialAccountIds: ['s1', 'gone'], emails: null });
    expect(takeChoices(storage, 'acc-1', REQUEST, ['s1', 's3'])).toEqual({ canPost: true, socialAccountIds: ['s1'], emails: null });
    keepChoices(storage, 'acc-1', REQUEST, { canPost: true, socialAccountIds: ['s1', 'gone'], emails: true });
    expect(takeChoices(storage, 'acc-1', REQUEST, null)).toEqual({ canPost: true, socialAccountIds: ['s1', 'gone'], emails: true });
  });

  it('does not restore choices from a stale or unversioned review', () => {
    const storage = memory();
    storeChoices(storage, 'acc-1', REQUEST, CHOSEN, 'previous version');
    const read = makeReader();
    expect(read(storage, 'acc-1', REQUEST, ['s2'], REVIEW)).toBe('stale');
    expect(read(storage, 'acc-1', REQUEST, ['s2'], REVIEW)).toBe('stale');
    storage.setItem(`${ALLOW_CHOICES_KEY}acc-1`, JSON.stringify({ request: REQUEST, ...CHOSEN }));
    expect(readChoices(storage, 'acc-1', REQUEST, ['s2'], REVIEW)).toBe('stale');
    expect(storage.kept.size).toBe(0);
  });

  it('are left out when what is kept cannot be read, or the browser keeps nothing', () => {
    const storage = memory();
    storage.setItem(`${ALLOW_CHOICES_KEY}acc-1`, '{"request":');
    expect(takeChoices(storage, 'acc-1', REQUEST, ['s1'])).toBeNull();
    storage.setItem(`${ALLOW_CHOICES_KEY}acc-1`, JSON.stringify({ request: REQUEST, canPost: 'yes', socialAccountIds: [1] }));
    expect(takeChoices(storage, 'acc-1', REQUEST, ['s1'])).toBeNull();
    expect(storage.kept.size).toBe(0);
    expect(() => keepChoices(null, 'acc-1', REQUEST, CHOSEN)).not.toThrow();
    expect(takeChoices(null, 'acc-1', REQUEST, ['s1'])).toBeNull();
    const full = { ...memory(), setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(() => keepChoices(full, 'acc-1', REQUEST, CHOSEN)).not.toThrow();
  });

  it('come back on every load of the same screen, which may load twice, and for nobody else', () => {
    // Found in the browser: React runs a screen's first load twice in development, and the second read found nothing.
    const storage = memory();
    keepChoices(storage, 'acc-1', REQUEST, { canPost: true, socialAccountIds: ['s1', 's2'], emails: false });
    const read = choicesReader();
    expect(read(storage, 'acc-1', REQUEST, ['s1', 's2'])).toEqual({ canPost: true, socialAccountIds: ['s1', 's2'], emails: false });
    expect(read(storage, 'acc-1', REQUEST, ['s1'])).toEqual({ canPost: true, socialAccountIds: ['s1'], emails: false });
    expect(read(storage, 'acc-2', REQUEST, ['s1'])).toBeNull();
    expect(read(storage, 'acc-1', 'client_id=other', ['s1'])).toBeNull();
    // Another screen reads nothing.
    expect(choicesReader()(storage, 'acc-1', REQUEST, ['s1'])).toBeNull();
  });
});
