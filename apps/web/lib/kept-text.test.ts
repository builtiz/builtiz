import { describe, expect, it } from 'vitest';
import { keptStore, keptVersions } from './kept-text';

function memory() {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key), items };
}

describe('kept text and versions', () => {
  it('keeps and reads back the networks’ own words', () => {
    const storage = memory();
    const store = keptStore('acct', storage);
    store.write('d1', { id: 'd1', title: 'T', text: 'shared', versions: { bluesky: 'short' }, revision: 2 });
    expect(store.read('d1')).toEqual({ id: 'd1', title: 'T', text: 'shared', versions: { bluesky: 'short' }, revision: 2 });
  });

  it('reads text kept before versions existed as saying nothing about versions: the saver keeps the saved ones', () => {
    const storage = memory();
    const store = keptStore('acct', storage);
    // The key is whatever the store uses: write and read through it to find it.
    store.write('d2', { id: 'd2', title: '', text: 'x', revision: 1 });
    const key = [...storage.items.keys()].find((name) => name.endsWith(':d2'))!;
    storage.setItem(key, JSON.stringify({ id: 'd2', title: '', text: 'old', revision: 1, at: Date.now() }));
    expect(store.read('d2')?.versions).toBeUndefined();
  });

  it('drops anything that is not a network’s words', () => {
    expect(keptVersions({ bluesky: 'b', myspace: 'no', linkedin: 3 })).toEqual({ bluesky: 'b' });
    expect(keptVersions(['b'])).toEqual({});
    expect(keptVersions(null)).toEqual({});
  });
});
