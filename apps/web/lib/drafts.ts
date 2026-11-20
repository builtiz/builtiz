/** A draft as the API answers it. */
export interface Draft {
  id: string;
  title: string;
  text: string;
  /** Goes up by one on every save. A save names the revision it changes. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface DraftSummary {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: string;
}

/** The longest text and title the API saves. */
export const TEXT_MAX = 10_000;
export const TITLE_MAX = 120;

/**
 * The short version's limit, shown as a plain number. 280 is X's limit, the
 * smaller of the two short networks (Bluesky allows 300). X really counts a
 * link as 23 and some characters as 2; those rules arrive with the network
 * rules, and until then the count is of characters as a person sees them.
 */
export const SHORT_LIMIT = 280;

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Characters as a person counts them: an emoji or an accented letter is 1. */
export function countCharacters(text: string): number {
  if (!segmenter) return Array.from(text).length;
  let count = 0;
  for (const _ of segmenter.segment(text)) count++;
  return count;
}

/** An answer from the API that was not a success. `status` tells the cases apart. */
export class ApiProblem extends Error {
  constructor(readonly status: number) {
    super(`The drafts API answered ${status}.`);
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/api/drafts${path}`, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    cache: 'no-store',
    // A save started as the tab closes is still delivered.
    keepalive: Boolean(init?.body),
  });
  if (!response.ok) throw new ApiProblem(response.status);
  return response;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

/** What the API can hold: well-formed text with no NUL character. Anything else is repaired before it is sent. */
export function storable(text: string): string {
  return text.toWellFormed().replaceAll('\u0000', '');
}

/** Characters as the API counts them for its limit. */
export const storedLength = (text: string) => Array.from(text).length;

/** Every draft, or only those whose title or text holds `search`. `total` counts every draft either way. */
export const listDrafts = (search = '') =>
  call<{ drafts: DraftSummary[]; total: number }>(search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '');
export const readDraft = (id: string) => call<Draft>(`/${id}`);
/**
 * Safe to send again: the same `id` answers the first draft. `existed` is true
 * when the API already had a draft with this id, so its text may differ from the one sent.
 */
export async function createDraft(draft: { id: string; title: string; text: string }): Promise<{ draft: Draft; existed: boolean }> {
  const response = await send('', { method: 'POST', body: JSON.stringify(draft) });
  return { draft: (await response.json()) as Draft, existed: response.status === 200 };
}
export const saveDraft = (id: string, change: { title: string; text: string; revision: number }) =>
  call<Draft>(`/${id}`, { method: 'PATCH', body: JSON.stringify(change) });
export const deleteDraft = (id: string) => call<void>(`/${id}`, { method: 'DELETE' });
/** Undoes a delete. */
export const restoreDraft = (id: string) => call<Draft>(`/${id}/restore`, { method: 'POST', body: '{}' });

/** A new id for a draft. `randomUUID` needs HTTPS or localhost, so a copy on a plain address builds one from random bytes. */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/**
 * How long ago a draft was edited, in words: "2 hours ago". A length of time
 * needs no time zone, so it is right for every reader.
 */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'less than 1 minute ago';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 60 * 24) return relative.format(-Math.floor(minutes / 60), 'hour');
  return relative.format(-Math.floor(minutes / (60 * 24)), 'day');
}

/** True when the API said the draft does not exist (deleted, or never there). */
export const isNotFound = (problem: unknown) => problem instanceof ApiProblem && problem.status === 404;
/** True when this copy of Builtiz has no API to save drafts in (the proxy's API_URL is not set). */
export const isTurnedOff = (problem: unknown) => problem instanceof ApiProblem && problem.status === 503;
/** True when the draft was saved somewhere else after this copy was read. */
export const isStale = (problem: unknown) => problem instanceof ApiProblem && problem.status === 409;

/**
 * Unsaved text, kept in this browser so a failed save or a closed tab loses
 * nothing. `revision` is the save the text was typed on top of.
 */
export interface Backup {
  id: string | null;
  title: string;
  text: string;
  revision: number | null;
}

/** How long unsaved text is kept in the browser: 30 days. */
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;

const backupKey = (id: string | null) => `builtiz:draft:${id ?? 'new'}`;

export function readBackup(id: string | null): Backup | null {
  try {
    const raw = window.localStorage.getItem(backupKey(id));
    const value = raw ? (JSON.parse(raw) as Partial<Backup> & { at?: number }) : null;
    if (!value || typeof value.title !== 'string' || typeof value.text !== 'string') return null;
    // Old kept text is dropped, so nothing stays for good on a computer other people use.
    if (typeof value.at === 'number' && Date.now() - value.at > KEPT_FOR_MS) {
      window.localStorage.removeItem(backupKey(id));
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

export function writeBackup(key: string | null, backup: Backup): void {
  try {
    window.localStorage.setItem(backupKey(key), JSON.stringify({ ...backup, at: Date.now() }));
  } catch {
    // A full or blocked store: the text is still on screen, and the save state says if it is not saved.
  }
}

/** After a draft is deleted: nothing kept in this browser may bring its text back. */
export function forgetBackups(id: string): void {
  clearBackup(id);
  // A first save whose answer never arrived keeps its text under the "new" key, with the draft's id.
  if (readBackup(null)?.id === id) clearBackup(null);
}

export function clearBackup(key: string | null): void {
  try {
    window.localStorage.removeItem(backupKey(key));
  } catch {
    // Nothing to clear.
  }
}
