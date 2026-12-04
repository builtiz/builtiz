/**
 * AI assistants in the browser: the calls behind the permission screen and Settings > AI assistants, and their
 * words (docs/architecture.md, "AI assistants"). Plain code with tests; the screens only show what this says.
 */

import { isAssistant, isAssistantRedirect, isAssistantRequest, isAssistants, type Assistant, type AssistantRequest } from '@builtiz/contracts';
import { dateWords, dayOf } from './calendar-dates';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

export type Answer<T> =
  | { kind: 'ok'; value: T }
  /** Nobody is signed in: the screen sends the person to sign in and back. */
  | { kind: 'signed_out' }
  /** The API refused, with its own sentence (a request that expired, an account that is not connected) and its status. */
  | { kind: 'refused'; status: number; message: string }
  /** Builtiz did not answer. */
  | { kind: 'unreachable' };

const UNREADABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";

export async function send<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, check: (value: unknown) => value is T, body?: object, quietSignedOut = false): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      cache: 'no-store',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    return { kind: 'unreachable' };
  }
  if (response.status === 401) {
    // On Settings, the session shows its own "sign in again"; the permission screen sends the person to sign in itself.
    if (!quietSignedOut) refusedForNotSignedIn();
    return { kind: 'signed_out' };
  }
  if (response.status >= 500) return { kind: 'unreachable' };
  const answer: unknown = response.status === 204 ? null : await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = typeof (answer as { message?: unknown } | undefined)?.message === 'string' ? (answer as { message: string }).message : UNREADABLE;
    return { kind: 'refused', status: response.status, message };
  }
  return check(answer) ? { kind: 'ok', value: answer } : { kind: 'unreachable' };
}

const nothing = (value: unknown): value is null => value === null;

export const listAssistants = () => send('GET', 'assistants', isAssistants);
export const changeAssistant = (id: string, change: { canPost?: boolean; socialAccountIds?: string[] }) => send('PATCH', `assistants/${id}`, isAssistant, change);
export const disconnectAssistant = (id: string) => send('DELETE', `assistants/${id}`, nothing);

/** What the permission screen asks about: the signed request the sign-in put in its address. */
export const describeRequest = (request: string) => send<AssistantRequest>('GET', `assistants/allow?request=${encodeURIComponent(request)}`, isAssistantRequest, undefined, true);
export const allowRequest = (request: string, choice: { canPost: boolean; socialAccountIds: string[] }) =>
  send('POST', 'assistants/allow', isAssistantRedirect, { request, ...choice }, true);
export const denyRequest = (request: string) => send('POST', 'assistants/deny', isAssistantRedirect, { request }, true);

/** The two things an assistant may be allowed, in the order the screen offers them. The first is chosen at first. */
export const CHOICES = [
  { canPost: true, label: 'Schedule after you confirm in the chat', hint: 'It may write drafts. It may schedule or post one only after you confirm in the chat.' },
  { canPost: false, label: 'Drafts only', hint: 'It may write drafts. You schedule them in Builtiz.' },
] as const;

/**
 * The limits shown with "Schedule after you confirm in the chat", one whole sentence each (docs/ui-copy.md rule 15).
 * "Drafts only" shows one line instead (`DRAFTS_ONLY_LIMIT`). The cap and the accounts are enforced by the posting
 * tools, which come with them (pull request 3); until then nothing can post at all.
 */
export const POSTING_LIMITS = [
  'It asks you in the chat before each post, and you can unschedule a post until it posts.',
  "It can't post to a social account you didn't choose.",
  'It can post at most 10 times a day.',
] as const;
export const DRAFTS_ONLY_LIMIT = "It can't schedule or post.";

/** What a connected assistant may do, in one line for its row in Settings. */
export function choiceLine(canPost: boolean): string {
  return canPost ? 'May schedule after you confirm in the chat' : 'Drafts only';
}

/**
 * Where to start the permission screen's choices: what the assistant may do today when it is already connected
 * (asking again shows the same choices), else "Schedule after you confirm" with every connected social account ticked.
 */
export function startingChoice(connected: Assistant | null, socialAccountIds: readonly string[] | null): { canPost: boolean; socialAccountIds: string[] } {
  // The social accounts could not be read: a connected assistant keeps the ones it has, never loses them unseen.
  if (socialAccountIds === null) return { canPost: connected?.canPost ?? true, socialAccountIds: connected ? [...connected.socialAccountIds] : [] };
  if (connected) return { canPost: connected.canPost, socialAccountIds: connected.socialAccountIds.filter((id) => socialAccountIds.includes(id)) };
  return { canPost: true, socialAccountIds: [...socialAccountIds] };
}

/** The social accounts a Settings row names: up to 3, then how many more. */
export function accountsShown<T>(accounts: readonly T[], max = 3): { shown: T[]; more: number } {
  return { shown: accounts.slice(0, max), more: Math.max(0, accounts.length - max) };
}

/** "Connected Fri, Dec 4", in the account's time zone, with the year only when it is not this year. */
export function connectedLine(connectedAt: string, now: number, zone: string): string {
  return `Connected ${dateWords(dayOf(Date.parse(connectedAt), zone), dayOf(now, zone))}`;
}

/** When an assistant was last used, by the account's days. */
export function lastUsedLine(lastUsedAt: string | null, now: number, zone: string): string {
  if (!lastUsedAt) return 'Not used yet';
  const days = Math.round((Date.parse(`${dayOf(now, zone)}T00:00:00Z`) - Date.parse(`${dayOf(Date.parse(lastUsedAt), zone)}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'Last used today';
  if (days === 1) return 'Last used yesterday';
  return `Last used ${days} days ago`;
}

/** The address people paste into an assistant: this app's own `/mcp`, or the address this copy is given. */
export function serverAddress(origin: string, configured: string | undefined = process.env.NEXT_PUBLIC_MCP_URL): string {
  return configured?.trim() || `${origin}/mcp`;
}
