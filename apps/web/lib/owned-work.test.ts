import { describe, expect, it } from 'vitest';
import type { KeptText } from './draft-saver';
import { keptStore, keptTitles } from './kept-text';
import { NotThisAccount, ownedBy } from './owned-work';

function storage() {
  const items = new Map<string, string>();
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
}
const words = (text: string): KeptText => ({ id: 'd1', title: '', text, revision: 1 });

describe("a draft's saver is bound to the account that opened it", () => {
  it('sends its calls while that account is signed in', async () => {
    const sent: string[] = [];
    const api = ownedBy('acct-sam', () => 'acct-sam', { save: async (text: string) => void sent.push(text) });
    await api.save('hello');
    expect(sent).toEqual(['hello']);
  });

  it("sends nothing once another person is signed in: one person's text never reaches another's account", async () => {
    const sent: string[] = [];
    let signedIn: string | null = 'acct-sam';
    const api = ownedBy('acct-sam', () => signedIn, { save: async (text: string) => void sent.push(text), delete: async (id: string) => void sent.push(`delete ${id}`) });
    signedIn = 'acct-kim';
    await expect(api.save("sam's words")).rejects.toBeInstanceOf(NotThisAccount);
    await expect(api.delete('d1')).rejects.toBeInstanceOf(NotThisAccount);
    signedIn = null;
    await expect(api.save("sam's words")).rejects.toBeInstanceOf(NotThisAccount);
    expect(sent).toEqual([]);
    // When Sam is signed in again, the same saver works again.
    signedIn = 'acct-sam';
    await api.save("sam's words");
    expect(sent).toEqual(["sam's words"]);
  });

  it('gives no answer to someone who signed in while the call was on its way', async () => {
    let signedIn: string | null = 'acct-sam';
    const api = ownedBy('acct-sam', () => signedIn, {
      read: async () => {
        signedIn = 'acct-kim';
        return "sam's draft";
      },
    });
    await expect(api.read()).rejects.toBeInstanceOf(NotThisAccount);
  });

  it('sends nothing for a draft opened with nobody signed in', async () => {
    const api = ownedBy(null, () => null, { save: async () => 'sent' });
    await expect(api.save()).rejects.toBeInstanceOf(NotThisAccount);
  });
});

describe('kept text is kept for the account that typed it', () => {
  it("stays under its owner's key whoever is signed in later, and is not offered to anyone else", () => {
    const store = storage();
    const sams = keptStore('acct-sam', store);
    const kims = keptStore('acct-kim', store);
    sams.write('d1', words("sam's words"));
    expect([...store.items.keys()]).toEqual(['builtiz:draft:acct-sam:d1']);
    expect(kims.read('d1')).toBeNull();
    kims.write('d1', words("kim's words"));
    expect(sams.read('d1')?.text).toBe("sam's words");
    kims.clear('d1');
    kims.forget('d1');
    expect(sams.read('d1')?.text).toBe("sam's words");
  });

  it('writes nothing more once the browser is no longer theirs, so text they chose to delete stays deleted', () => {
    const store = storage();
    let theirs = true;
    const sams = keptStore('acct-sam', store, () => theirs);
    sams.write('d1', words('typed while signed in'));
    // They sign out and choose to delete the text. A save still on its way then tries to keep it again.
    store.items.clear();
    theirs = false;
    sams.write('d1', words('typed while signed in'));
    sams.write(null, words('a new draft'));
    expect(store.items.size).toBe(0);
  });

  it('lists only text a person could get back, and removes what is too old or cannot be read', () => {
    const store = storage();
    const full = { ...store, key: (i: number) => [...store.items.keys()][i] ?? null, get length() { return store.items.size; } };
    keptStore('acct-sam', store).write('d1', { ...words('still good'), title: 'Launch post' });
    keptStore('acct-sam', store).write(null, { ...words('no title yet'), title: '' });
    store.items.set('builtiz:draft:acct-sam:old', JSON.stringify({ id: 'old', title: 'Old', text: 'x', revision: 1, at: Date.now() - 31 * 24 * 60 * 60 * 1000 }));
    store.items.set('builtiz:draft:acct-sam:broken', 'not what the saver writes');
    store.items.set('builtiz:draft:acct-kim:d9', JSON.stringify({ id: 'd9', title: "Kim's", text: 'x', revision: 1, at: Date.now() }));
    expect(keptTitles(full, 'acct-sam').sort()).toEqual(['Launch post', 'Untitled draft']);
    expect([...store.items.keys()].sort()).toEqual(['builtiz:draft:acct-kim:d9', 'builtiz:draft:acct-sam:d1', 'builtiz:draft:acct-sam:new']);
    expect(keptTitles(full, null)).toEqual([]);
  });

  it('with nobody signed in, keeps nothing and offers nothing', () => {
    const store = storage();
    const nobody = keptStore(null, store);
    nobody.write('d1', words('typed by nobody'));
    expect(store.items.size).toBe(0);
    expect(nobody.read('d1')).toBeNull();
  });

  it('forgets a deleted draft, also when its first save never got an answer', () => {
    const store = storage();
    const sams = keptStore('acct-sam', store);
    sams.write(null, words('first save on its way'));
    sams.write('d2', { ...words('another draft'), id: 'd2' });
    sams.forget('d1');
    expect(sams.read(null)).toBeNull();
    expect(sams.read('d2')?.text).toBe('another draft');
  });
});
