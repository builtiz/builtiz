/**
 * AI assistants in the browser: the calls behind the permission screen and Settings > AI assistants, and their
 * words (docs/architecture.md, "AI assistants"). Plain code with tests; the screens only show what this says.
 */

import { isAssistant, isAssistantRedirect, isAssistantRequest, isAssistants, type Assistant, type AssistantRequest } from '@builtiz/contracts';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

export type Answer<T> =
  | { kind: 'ok'; value: T }
  /** Nobody is signed in: the screen sends the person to sign in and back. */
  | { kind: 'signed_out' }
  /** The API refused, with its own sentence (a request that expired, an account that is not connected). */
  | { kind: 'refused'; message: string }
  /** Builtiz did not answer. */
  | { kind: 'unreachable' };

const UNREADABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";

async function send<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, check: (value: unknown) => value is T, body?: object, quietSignedOut = false): Promise<Answer<T>> {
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
    return { kind: 'refused', message };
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
  { canPost: true, label: 'Schedule after you confirm in the chat', hint: 'It writes drafts, and schedules or posts each one only after you say yes in the chat.' },
  { canPost: false, label: 'Drafts only', hint: 'It writes drafts. You schedule them in Builtiz.' },
] as const;

/** What an assistant can never do, whatever it is allowed: one line each on the permission screen. */
export const NEVER = ['Post without your yes', 'Post more than 10 times a day', "Post to social accounts you didn't tick"] as const;

/** What a connected assistant may do, in one line for its row in Settings. */
export function choiceLine(canPost: boolean): string {
  return canPost ? 'Schedules after you confirm in the chat' : 'Drafts only';
}

/**
 * Where to start the permission screen's choices: what the assistant may do today when it is already connected
 * (asking again shows the same choices), else "Schedule after you confirm" with every connected social account ticked.
 */
export function startingChoice(connected: Assistant | null, socialAccountIds: readonly string[]): { canPost: boolean; socialAccountIds: string[] } {
  if (connected) return { canPost: connected.canPost, socialAccountIds: connected.socialAccountIds.filter((id) => socialAccountIds.includes(id)) };
  return { canPost: true, socialAccountIds: [...socialAccountIds] };
}

/** When an assistant was last used, from its day (UTC) and today's. */
export function lastUsedLine(lastUsedOn: string | null, today: Date = new Date()): string {
  if (!lastUsedOn) return 'Not used yet';
  const day = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const days = Math.round((day - Date.parse(`${lastUsedOn}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'Last used today';
  if (days === 1) return 'Last used yesterday';
  return `Last used ${days} days ago`;
}

/** The address people paste into an assistant: this app's own `/mcp`, or the address this copy is given. */
export function serverAddress(origin: string, configured: string | undefined = process.env.NEXT_PUBLIC_MCP_URL): string {
  return configured?.trim() || `${origin}/mcp`;
}
