import { describe, expect, it } from 'vitest';
import { readChoice, writeChoice } from './social-account-choice';

const SA = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';

function storage() {
  const kept = new Map<string, string>();
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
}

describe('the social account remembered for new posts', () => {
  it('is kept under the Builtiz account it was chosen for, and holds only an id', () => {
    const store = storage();
    writeChoice(store, 'acc-1', SA);
    expect([...store.kept]).toEqual([['builtiz:social-account:acc-1', SA]]);
    expect(readChoice(store, 'acc-1')).toBe(SA);
  });

  it('is read only for its own account', () => {
    const store = storage();
    writeChoice(store, 'acc-1', SA);
    writeChoice(store, 'acc-2', OTHER);
    expect(readChoice(store, 'acc-1')).toBe(SA);
    expect(readChoice(store, 'acc-2')).toBe(OTHER);
    expect(readChoice(store, 'acc-3')).toBeNull();
    expect(readChoice(store, null)).toBeNull();
  });

  it('never keeps or answers anything that is not an id', () => {
    const store = storage();
    writeChoice(store, 'acc-1', 'abcd-efgh-ijkl-mnop');
    expect(store.kept.size).toBe(0);
    store.kept.set('builtiz:social-account:acc-1', '<script>');
    expect(readChoice(store, 'acc-1')).toBeNull();
  });

  it('does nothing when the browser blocks its storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readChoice(blocked, 'acc-1')).toBeNull();
    expect(() => writeChoice(blocked, 'acc-1', SA)).not.toThrow();
    expect(readChoice(null, 'acc-1')).toBeNull();
  });
});
