import { describe, expect, it } from 'vitest';
import { readChoices, readLastSet, rememberLastSet } from './social-account-choice';

const SA = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const DRAFT = 'aaaaaaaa-2222-4333-8444-555555555555';

function storage() {
  const kept = new Map<string, string>();
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
}

describe('the set of social accounts chosen last (a post can go to several)', () => {
  it('keeps the list, oldest choice first, and drops the per-draft choices nothing reads any more', () => {
    const store = storage();
    // Kept by the single chip before a post could go to several accounts.
    store.setItem('builtiz:social-account:acc-1', JSON.stringify({ last: SA, drafts: { [DRAFT]: SA } }));
    expect(rememberLastSet(store, 'acc-1', [OTHER, SA])).toEqual([OTHER, SA]);
    expect(readLastSet(store, 'acc-1')).toEqual([OTHER, SA]);
    // Per-draft choices are no longer kept: a draft's set is in the API now.
    expect(JSON.parse(store.getItem('builtiz:social-account:acc-1')!)).toEqual({ last: SA, chosen: [OTHER, SA] });
    expect(readLastSet(storage(), 'acc-2')).toEqual([]);
  });

  it('reads the single id kept before as a list of one, in both old forms', () => {
    const plain = storage();
    plain.setItem('builtiz:social-account:acc-1', SA);
    expect(readLastSet(plain, 'acc-1')).toEqual([SA]);
    const older = storage();
    older.setItem('builtiz:social-account:acc-1', JSON.stringify({ last: OTHER, drafts: {} }));
    expect(readLastSet(older, 'acc-1')).toEqual([OTHER]);
  });

  it('an empty list is kept as a choice too (Clear), and anything that is not an id is dropped', () => {
    const store = storage();
    store.setItem('builtiz:social-account:acc-1', SA);
    rememberLastSet(store, 'acc-1', []);
    expect(readLastSet(store, 'acc-1')).toEqual([]);
    store.setItem('builtiz:social-account:acc-1', JSON.stringify({ last: SA, drafts: {}, chosen: [OTHER, 'nope', 3, OTHER] }));
    expect(readLastSet(store, 'acc-1')).toEqual([OTHER]);
  });

  it('with nobody signed in or a blocked store, nothing is read and the list still answers', () => {
    expect(readLastSet(null, 'acc-1')).toEqual([]);
    expect(readLastSet(storage(), null)).toEqual([]);
    const blocked = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    expect(rememberLastSet(blocked, 'acc-1', [SA])).toEqual([SA]);
  });
});
