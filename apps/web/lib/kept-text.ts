/**
 * Unsaved text, kept in this browser's local storage so a failed save or a
 * closed tab loses nothing. One name for it everywhere: kept text.
 *
 * Kept text belongs to an account, and a store of kept text is made for one
 * account and stays that account's. It never asks "who is signed in now":
 * a draft opened by one person is kept under that person's account even if
 * someone else has signed in on the browser since.
 */

import { isAttachedMedia, isMediaChoices, SOCIAL_NETWORKS, type DraftVersions } from '@builtiz/contracts';
import type { KeptText } from './draft-saver';
import { ACCOUNT_KEY, KEPT_PREFIX, NOBODY } from './browser-keys';

/** How long unsaved text is kept in the browser: 30 days. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/** The networks' own words in kept text: only networks Builtiz knows, with words. Anything else reads as none. */
export function keptVersions(value: unknown): DraftVersions {
  const versions: DraftVersions = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return versions;
  for (const network of SOCIAL_NETWORKS) {
    const words = (value as Record<string, unknown>)[network];
    if (typeof words === 'string') versions[network] = words;
  }
  return versions;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface KeptStore {
  read(id: string | null): KeptText | null;
  write(key: string | null, kept: KeptText): void;
  clear(key: string | null): void;
  /** After a draft is deleted: nothing kept in this browser may bring its text back. */
  forget(id: string): void;
}

/**
 * The kept text of one account. With no account (nobody signed in), nothing is kept and nothing is offered.
 * `stillTheirs` says whether this browser is still signed in as that account: once it is not (they signed out,
 * or someone else signed in), nothing more is written, so text a person chose to delete does not come back.
 */
export function keptStore(account: string | null, storage: Storage | null, stillTheirs: () => boolean = () => true): KeptStore {
  const keyOf = (id: string | null) => (account ? `${KEPT_PREFIX}${account}:${id ?? 'new'}` : null);
  const store: KeptStore = {
    read(id) {
      try {
        const key = keyOf(id);
        if (!key || !storage) return null;
        const raw = storage.getItem(key);
        const value = raw ? (JSON.parse(raw) as Partial<KeptText> & { at?: number }) : null;
        if (!value || typeof value.title !== 'string' || typeof value.text !== 'string') return null;
        // Old kept text is dropped, so nothing stays for good on a computer other people use.
        if (typeof value.at === 'number' && Date.now() - value.at > KEPT_FOR_MS) {
          storage.removeItem(key);
          return null;
        }
        return {
          id: typeof value.id === 'string' ? value.id : null,
          title: value.title,
          text: value.text,
          // Kept before a network could have words of its own: it says nothing about them, so the saved ones stay.
          versions: value.versions === undefined ? undefined : keptVersions(value.versions),
          // Kept before a draft could have images, or in a shape this code does not know: it says nothing about them.
          ...(Array.isArray(value.media) && value.media.every(isAttachedMedia) ? { media: value.media } : {}),
          ...(isMediaChoices(value.mediaChoices) ? { mediaChoices: value.mediaChoices } : {}),
          // Kept before a network had details of its own: it says nothing about them.
          ...(typeof value.networkDetails === 'object' && value.networkDetails !== null && !Array.isArray(value.networkDetails) ? { networkDetails: value.networkDetails } : {}),
          revision: typeof value.revision === 'number' ? value.revision : null,
        };
      } catch {
        return null;
      }
    },
    write(id, kept) {
      try {
        const key = keyOf(id);
        if (key && stillTheirs()) storage?.setItem(key, JSON.stringify({ ...kept, at: Date.now() }));
      } catch {
        // A full or blocked store: the text is still on screen, and the save state says if it is not saved.
      }
    },
    clear(id) {
      try {
        const key = keyOf(id);
        if (key) storage?.removeItem(key);
      } catch {
        // Nothing to clear.
      }
    },
    forget(id) {
      store.clear(id);
      // A first save whose answer never arrived keeps its text under the "new" key, with the draft's id.
      if (store.read(null)?.id === id) store.clear(null);
    },
  };
  return store;
}

/** This browser's storage, or nothing when the browser blocks it. */
export function browserStorage(): globalThis.Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The account this browser is signed in as, as `session.ts` remembers it. */
export function rememberedAccount(): string | null {
  try {
    const raw = browserStorage()?.getItem(ACCOUNT_KEY) ?? null;
    return raw === NOBODY ? null : raw;
  } catch {
    return null;
  }
}

/** After a draft is deleted from a list: forget its kept text, for the account signed in now. */
export function forgetKept(id: string): void {
  keptStore(rememberedAccount(), browserStorage()).forget(id);
}

/**
 * The titles of the drafts whose text this browser still keeps for an account: what signing out would delete.
 * Only text a person could get back counts. An entry that is too old or cannot be read is removed here, so it
 * never stops anyone from signing out.
 */
export function keptTitles(storage: (Storage & Pick<globalThis.Storage, 'key' | 'length'>) | null, account: string | null): string[] {
  if (!storage || !account) return [];
  const prefix = `${KEPT_PREFIX}${account}:`;
  const store = keptStore(account, storage);
  const titles: string[] = [];
  try {
    const ids: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length));
    }
    for (const id of ids) {
      const kept = store.read(id === 'new' ? null : id);
      if (kept) titles.push(kept.title.trim() || 'Untitled draft');
      else storage.removeItem(`${prefix}${id}`);
    }
  } catch {
    // A store that cannot be read holds nothing that signing out could lose.
  }
  return titles;
}
