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


const HISTORY_KEY = 'builtizProfileKit';

export type ProfileKitHistory = { kit: Kit; active: Id };

/** Read only this browser-history entry. A separate visit starts without another entry's work. */
export function profileKitFromHistory(state: unknown): ProfileKitHistory | null {
  if (!object(state)) return null;
  const value = state[HISTORY_KEY];
  if (!object(value) || typeof value.kit !== 'string' || !known(value.active)) return null;
  const kit = readKit(value.kit);
  if (!kit || !kit.selected.includes(value.active)) return null;
  return { kit, active: value.active };
}

/** Keep Next.js's private history fields while attaching local, validated Profile Kit text. */
export function profileKitHistoryState(state: unknown, kit: Kit, active: Id): Record<string, unknown> {
  return {
    ...(object(state) ? state : {}),
    [HISTORY_KEY]: { kit: saveKit(kit), active },
  };
}
