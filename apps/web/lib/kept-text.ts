/**
 * Unsaved text, kept in this browser's local storage so a failed save or a
 * closed tab loses nothing. One name for it everywhere: kept text.
 */

import type { KeptText } from './draft-saver';
import { ACCOUNT_KEY, KEPT_PREFIX } from './session';

/** How long unsaved text is kept in the browser: 30 days. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Whose text is kept: the account signed in on this browser (`session.ts` remembers it). One person's unsaved
 * text is never offered to the next person on the same browser, and with nobody signed in nothing is kept or offered.
 */
function keptFor(): string | null {
  try {
    return window.localStorage.getItem(ACCOUNT_KEY);
  } catch {
    return null;
  }
}

const keptKey = (id: string | null) => {
  const account = keptFor();
  return account ? `${KEPT_PREFIX}${account}:${id ?? 'new'}` : null;
};

export function readKept(id: string | null): KeptText | null {
  try {
    const key = keptKey(id);
    if (!key) return null;
    const raw = window.localStorage.getItem(key);
    const value = raw ? (JSON.parse(raw) as Partial<KeptText> & { at?: number }) : null;
    if (!value || typeof value.title !== 'string' || typeof value.text !== 'string') return null;
    // Old kept text is dropped, so nothing stays for good on a computer other people use.
    if (typeof value.at === 'number' && Date.now() - value.at > KEPT_FOR_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return {
      id: typeof value.id === 'string' ? value.id : null,
      title: value.title,
      text: value.text,
      revision: typeof value.revision === 'number' ? value.revision : null,
    };
  } catch {
    return null;
  }
}

export function writeKept(key: string | null, kept: KeptText): void {
  try {
    const storeKey = keptKey(key);
    if (storeKey) window.localStorage.setItem(storeKey, JSON.stringify({ ...kept, at: Date.now() }));
  } catch {
    // A full or blocked store: the text is still on screen, and the save state says if it is not saved.
  }
}

/** After a draft is deleted: nothing kept in this browser may bring its text back. */
export function forgetKept(id: string): void {
  clearKept(id);
  // A first save whose answer never arrived keeps its text under the "new" key, with the draft's id.
  if (readKept(null)?.id === id) clearKept(null);
}

export function clearKept(key: string | null): void {
  try {
    const storeKey = keptKey(key);
    if (storeKey) window.localStorage.removeItem(storeKey);
  } catch {
    // Nothing to clear.
  }
}
