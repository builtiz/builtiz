import { BIO_DESTINATIONS, type BioDestination } from './site-bio-destinations';
import { bioFor, type Brief } from './profile-copy';

export type Id = BioDestination['id'];
export type Kit = {
  brief: Brief;
  selected: Id[];
  edits: Partial<Record<Id, string>>;
  tone: string;
  language: string;
};
export const BLANK: Brief = { name: '', description: '', audience: '', action: '', link: '' };
export const MAX_FILE = 256 * 1024;
export const currentBio = (kit: Kit, d: BioDestination) => kit.edits[d.id] ?? bioFor(kit.brief, d);
export const textFile = (kit: Kit) => BIO_DESTINATIONS.filter(d => kit.selected.includes(d.id))
  .map(d => `${d.name} · ${d.field}\n${currentBio(kit, d)}`).join('\n\n');

export function saveKit(kit: Kit) {
  return JSON.stringify({ format: 'builtiz-profile-1', ...kit }, null, 2);
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function valid(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}
function known(value: unknown): value is Id {
  return BIO_DESTINATIONS.some(d => d.id === value);
}

// File data can only populate text fields. Never use an imported value as a URL or as markup.
export function readKit(raw: string): Kit | null {
  if (raw.length > MAX_FILE) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!object(value) || value.format !== 'builtiz-profile-1') return null;
  const { selected, brief, edits, tone, language } = value;
  if (!Array.isArray(selected) || !selected.length || selected.length > BIO_DESTINATIONS.length ||
      !selected.every(known) || new Set(selected).size !== selected.length ||
      !object(brief) || !object(edits) || !valid(tone, 80) || !valid(language, 80)) return null;
  const fields = { ...BLANK };
  for (const key of Object.keys(fields) as (keyof Brief)[]) {
    const text = brief[key];
    if (!valid(text, key === 'description' ? 600 : 200)) return null;
    fields[key] = text;
  }
  const checked: Kit['edits'] = {};
  for (const [key, text] of Object.entries(edits)) {
    if (!known(key) || !valid(text, 2500)) return null;
    checked[key] = text;
  }
  return { selected, brief: fields, edits: checked, tone, language };
}



const ENTRY_STATE_KEY = 'builtizProfileKitEntry';
const ENTRY_PREFIX = 'profile:';
const ENTRY_LIMIT = 16;
const snapshots = new Map<string, { kit: string; active: Id }>();
const fallbackUrls = new Map<string, string>();

export type ProfileKitHistory = { kit: Kit; active: Id };
export type ProfileKitEntryTarget = {
  state: unknown;
  navigationKey?: unknown;
  currentKey?: string | null;
  url: string;
  createKey: () => string;
  replaceState: (state: Record<string, unknown>) => void;
};

function touchFallbackUrl(key: string, url: string) {
  fallbackUrls.delete(key);
  fallbackUrls.set(key, url);
  while (fallbackUrls.size > ENTRY_LIMIT) fallbackUrls.delete(fallbackUrls.keys().next().value!);
}

function fallbackKey(value: unknown): string | null {
  if (!object(value)) return null;
  const key = value[ENTRY_STATE_KEY];
  return typeof key === 'string' && key.startsWith(ENTRY_PREFIX) && key.length <= 200 ? key : null;
}

/** Resolve one opaque key for this entry without putting Profile Kit text in browser history. */
export function profileKitEntryKey(target: ProfileKitEntryTarget): string {
  if (typeof target.navigationKey === 'string' && target.navigationKey) {
    if (object(target.state) && 'builtizProfileKit' in target.state) {
      const state = { ...target.state };
      delete state.builtizProfileKit;
      try {
        target.replaceState(state);
      } catch {
        // A denied legacy scrub must not prevent the Navigation API entry from continuing in memory.
      }
    }
    return `navigation:${target.navigationKey}`;
  }
  const carried = fallbackKey(target.state);
  const current = target.currentKey?.startsWith(ENTRY_PREFIX) ? target.currentKey : null;
  const existing = carried ?? current;
  if (existing && (!fallbackUrls.has(existing) || fallbackUrls.get(existing) === target.url)) {
    if (object(target.state) && 'builtizProfileKit' in target.state) {
      const state = { ...target.state };
      delete state.builtizProfileKit;
      try {
        target.replaceState({ ...state, [ENTRY_STATE_KEY]: existing });
      } catch {
        // A denied scrub must not prevent the current entry from continuing in memory.
      }
    }
    touchFallbackUrl(existing, target.url);
    return existing;
  }
  const key = `${ENTRY_PREFIX}${target.createKey()}`;
  try {
    const state = object(target.state) ? { ...target.state } : {};
    delete state.builtizProfileKit;
    target.replaceState({ ...state, [ENTRY_STATE_KEY]: key });
  } catch {
    // A browser or embedded client may deny history writes. This mount can still use its in-memory key.
  }
  touchFallbackUrl(key, target.url);
  return key;
}

function touch(key: string, value: { kit: string; active: Id }) {
  snapshots.delete(key);
  snapshots.set(key, value);
  while (snapshots.size > ENTRY_LIMIT) snapshots.delete(snapshots.keys().next().value!);
}

/** Keep this entry's validated work in this tab only. */
export function rememberProfileKit(key: string, kit: Kit, active: Id) {
  touch(key, { kit: saveKit(kit), active });
}

/** Restore only this entry. A different entry or a fresh visit starts blank. */
export function profileKitFromEntry(key: string): ProfileKitHistory | null {
  const value = snapshots.get(key);
  if (!value || !known(value.active)) return null;
  const kit = readKit(value.kit);
  if (!kit || !kit.selected.includes(value.active)) return null;
  touch(key, value);
  return { kit, active: value.active };
}
