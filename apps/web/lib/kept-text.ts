/**
 * Unsaved text, kept in this browser's local storage so a failed save or a
 * closed tab loses nothing. One name for it everywhere: kept text.
 */

import type { KeptText } from './draft-saver';

/** How long unsaved text is kept in the browser: 30 days. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Whose text is kept. There is one account until sign-in exists; sign-in puts
 * the signed-in account here, so one person's unsaved text is never offered to
 * the next person on the same browser.
 */
const KEPT_FOR_ACCOUNT = 'local';

const keptKey = (id: string | null) => `builtiz:draft:${KEPT_FOR_ACCOUNT}:${id ?? 'new'}`;

export function readKept(id: string | null): KeptText | null {
  try {
    const raw = window.localStorage.getItem(keptKey(id));
    const value = raw ? (JSON.parse(raw) as Partial<KeptText> & { at?: number }) : null;
    if (!value || typeof value.title !== 'string' || typeof value.text !== 'string') return null;
    // Old kept text is dropped, so nothing stays for good on a computer other people use.
    if (typeof value.at === 'number' && Date.now() - value.at > KEPT_FOR_MS) {
      window.localStorage.removeItem(keptKey(id));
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
    window.localStorage.setItem(keptKey(key), JSON.stringify({ ...kept, at: Date.now() }));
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
    window.localStorage.removeItem(keptKey(key));
  } catch {
    // Nothing to clear.
  }
}
