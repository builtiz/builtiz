/** Calls to the drafts API through the web app's proxy, with every answer checked against the shared shapes. */

import { DRAFT_TEXT_MAX, DRAFT_TITLE_MAX, isApprovalsCount, isDraftPage, isDraft, isScheduleCheckAnswer, type DraftPage, type DraftSummary, type Draft, type SocialNetwork } from '@builtiz/contracts';
import type { DetailsChange, MediaChoiceChange, MediaSave, VersionChange } from './draft-saver';

import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { currentAccount } from './current-account';
import { refusedForNotSignedIn } from './refused';

/** The shapes the API answers in, shared with the API so the two cannot drift apart. */
export type { Draft, DraftPage, DraftSummary };

/** The longest text and title the API saves. */
export const TEXT_MAX = DRAFT_TEXT_MAX;
export const TITLE_MAX = DRAFT_TITLE_MAX;

/**
 * The short version's limit, shown as a plain number. 280 is X's limit, the
 * smaller of the two short networks (Bluesky allows 300). X really counts a
 * link as 23; that rule arrives with the network rules. Until then the count
 * is the text's length as JavaScript measures it, where most emoji are 2,
 * which is close to how X counts them. The editor marks the same length.
 */
export const SHORT_LIMIT = 280;

/** An answer from the API that was not a success. `status` tells the cases apart. */
export class ApiProblem extends Error {
  constructor(readonly status: number) {
    super(`The drafts API answered ${status}.`);
  }
}

/** The header in which a call names the account it is meant for. The API refuses a call meant for another account. */
export const ACCOUNT_HEADER = 'x-builtiz-account';

async function send(path: string, init?: RequestInit, account: string | null = currentAccount(), area = '/api/drafts'): Promise<Response> {
  const response = await fetch(`${area}${path}`, {
    ...init,
    // Every call that changes something says it comes from this app's own pages (lib/proxy-rules.ts).
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(init?.method ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}), ...(account ? { [ACCOUNT_HEADER]: account } : {}) },
    cache: 'no-store',
    // A save started as the tab closes is still delivered.
    keepalive: Boolean(init?.body),
  });
  // Refused for not being signed in: the session decides what that means (signed out, or ended while working).
  if (response.status === 401) refusedForNotSignedIn();
  if (!response.ok) throw new ApiProblem(response.status);
  return response;
}

/** An answer that does not have the shape the API promises is a failed call, caught here and not deep in a screen. */
async function readAs<T>(response: Response, hasShape: (value: unknown) => value is T): Promise<T> {
  const value: unknown = await response.json();
  if (!hasShape(value)) throw new ApiProblem(502);
  return value;
}

/** What the API can hold: well-formed text with no NUL character. Anything else is repaired before it is sent. */
export function storable(text: string): string {
  return text.toWellFormed().replaceAll('\u0000', '');
}

/** Characters as the API counts them for its limit. */
export const storedLength = (text: string) => Array.from(text).length;

/** One page of the drafts, or of those whose title or text holds `search`. `after` is the `next` of the page before. */
export async function listDrafts(search = '', after: string | null = null, account: string | null = currentAccount()): Promise<DraftPage> {
  const query = new URLSearchParams();
  if (search.trim()) query.set('q', search.trim());
  if (after) query.set('after', after);
  const asked = query.toString();
  return readAs(await send(asked ? `?${asked}` : '', undefined, account), isDraftPage);
}
/** How many drafts wait in Approvals, alone: the menu reads it again without reading a list. */
export const countWaiting = async (): Promise<number> => (await readAs(await send('/count', undefined, currentAccount(), '/api/approvals'), isApprovalsCount)).total;
export const readDraft = async (id: string, account?: string | null) => readAs(await send(`/${id}`, undefined, account), isDraft);
/**
 * Safe to send again: the same `id` answers the first draft. `existed` is true
 * when the API already had a draft with this id, so its text may differ from the one sent.
 */
export async function createDraft(draft: { id: string; title: string; text: string; versions?: Partial<Record<SocialNetwork, string>>; socialAccountIds?: readonly string[] }, account?: string | null): Promise<{ draft: Draft; existed: boolean }> {
  // Never retry a detailed write through the plain route. An older server could
  // accept the words and silently discard the network versions or accounts.
  const detailed = draft.versions !== undefined || draft.socialAccountIds !== undefined;
  try {
    const response = await send(detailed ? '/with-targets' : '', { method: 'POST', body: JSON.stringify(draft) }, account);
    return { draft: await readAs(response, isDraft), existed: response.status === 200 };
  } catch (error) {
    // A previous request could have succeeded on another instance. Preserve its
    // ID for the next attempt instead of treating a missing route as a refusal.
    if (detailed && error instanceof ApiProblem && [404, 405, 501].includes(error.status)) throw new ApiProblem(503);
    throw error;
  }
}
/**
 * Saves the words. `versions` goes only when a network's own words changed: its words, or null to post the shared
 * words there again. `media` (the whole list, in order) and `mediaChoices` go only when the images or a choice changed.
 */
export const saveDraft = async (id: string, change: { title: string; text: string; versions?: VersionChange; media?: MediaSave; mediaChoices?: MediaChoiceChange; networkDetails?: DetailsChange; formatted?: true; formattedVersions?: SocialNetwork[]; revision: number }, account?: string | null) =>
  readAs(await send(`/${id}`, { method: 'PATCH', body: JSON.stringify(change) }, account), isDraft);
/** Where the draft posts: the social accounts ticked, oldest choice first. Replaces the set before it; safe to send twice. */
export const chooseSocialAccounts = async (id: string, socialAccountIds: readonly string[], account?: string | null) =>
  readAs(await send(`/${id}/social-accounts`, { method: 'PUT', body: JSON.stringify({ socialAccountIds }) }, account), isDraft);
/**
 * Before Schedule: whether each chosen account of a network that counts its posts (X) can take this post, for the
 * words shown now. Changes nothing.
 */
export const checkPlaces = async (id: string, places: ReadonlyArray<{ socialAccountId: string; text: string; imageCount?: number }>, publishAt: Date, account?: string | null) =>
  readAs(await send(`/${id}/schedule-check`, { method: 'POST', body: JSON.stringify({ places, publishAt: publishAt.toISOString() }) }, account), isScheduleCheckAnswer);

export const deleteDraft = async (id: string, account?: string | null): Promise<void> => void (await send(`/${id}`, { method: 'DELETE' }, account));
/** Undoes a delete. */
export const restoreDraft = async (id: string) => readAs(await send(`/${id}/restore`, { method: 'POST', body: '{}' }), isDraft);

/** A new id for a draft. `randomUUID` needs HTTPS or localhost, so a copy on a plain address builds one from random bytes. */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** True when the API said the draft does not exist (deleted, or never there). */
export const isNotFound = (problem: unknown) => problem instanceof ApiProblem && problem.status === 404;
/** True when this copy of Builtiz has no API to save drafts in (the proxy's API_URL is not set). */
export const isTurnedOff = (problem: unknown) => problem instanceof ApiProblem && problem.status === 503;
/** True when the draft was saved somewhere else after this copy was read. */
export const isConflict = (problem: unknown) => problem instanceof ApiProblem && problem.status === 409;
