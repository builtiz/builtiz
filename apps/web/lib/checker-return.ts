import type { CheckState } from './post-checker';

// A guide and Back should not cost someone their work. Keep text only in this
// document's memory. A reload, a copied URL or a new visit starts fresh.
const entries = new Map<string, CheckState>();
const MAX_ENTRIES = 4;

export function checkerEntryKey(): string | null {
  try {
    const { navigation } = window as Window & { navigation?: { currentEntry?: { key?: string } } };
    if (navigation?.currentEntry?.key) return navigation.currentEntry.key;
    const state = window.history.state;
    if (typeof state?.builtizCheckEntry === 'string') return state.builtizCheckEntry;
    // Older browsers need a single opaque tag. Preserve the router's own fields.
    const key = window.crypto.randomUUID();
    window.history.replaceState({ ...state, builtizCheckEntry: key }, '');
    return key;
  } catch {
    // If history is unavailable, the two editors and copy buttons still work.
    return null;
  }
}

export function readCheck(key: string | null): CheckState | undefined {
  return key ? entries.get(key) : undefined;
}

export function rememberCheck(key: string | null, state: CheckState): void {
  if (!key) return;
  entries.delete(key);
  entries.set(key, state);
  if (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  }
}
