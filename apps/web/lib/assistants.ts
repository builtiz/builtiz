/**
 * AI assistants in the browser: the calls behind the permission screen and Settings > AI assistants, and their
 * words (docs/architecture.md, "AI assistants"). Plain code with tests; the screens only show what this says.
 */

import { ASSISTANT_POSTS_PER_DAY, ASSISTANT_SIGN_IN_MINUTES, isAccountSettings, isAssistant, isAssistantRedirect, isAssistantRequest, isAssistants, type Assistant, type AssistantRequest } from '@builtiz/contracts';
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
/**
 * Allow, with what the assistant may do. The email box is sent only with posting chosen and only when the screen
 * read the account's setting (`emailsBeforePosts` not null): it is the account's setting, and "Drafts only", or a
 * setting that couldn't be read, leaves it as it is.
 */
export const allowRequest = (request: string, choice: { canPost: boolean; socialAccountIds: string[] }, emails: EmailBox) =>
  send('POST', 'assistants/allow', isAssistantRedirect, { request, ...choice, ...emailSettingToSend(choice.canPost, emails) }, true);

/** The permission screen's email box: the account's setting as the screen read it, and as it is ticked now. */
export interface EmailBox {
  read: boolean | null;
  ticked: boolean | null;
}

/**
 * The email setting Allow sends: only when posting is chosen and the person changed the box. The setting is the
 * account's, for every assistant, so a box left as it was read never writes back a value another tab or Settings
 * may have changed since.
 */
export function emailSettingToSend(canPost: boolean, box: EmailBox): { assistantPostEmails?: boolean } {
  return canPost && box.ticked !== null && box.ticked !== box.read ? { assistantPostEmails: box.ticked } : {};
}
/** Settings' switch: email notices before an AI assistant posts, for the whole account. */
export const saveEmailsBeforePosts = (on: boolean) => send('PATCH', 'account', isAccountSettings, { assistantPostEmails: on });

/**
 * The permission screen's box, ticked while the account keeps email notices on. One setting for every assistant, so
 * it is named as Settings names it.
 */
export function emailBoxHint(name: string): string {
  return `Before ${name} posts now or within the hour, Builtiz emails you a link to undo it. This applies to all your AI assistants.`;
}
/** Settings' switch, beside today's count. */
export const EMAIL_SWITCH_LABEL = 'Email me before an AI assistant posts';
export const EMAIL_SWITCH_HINT = 'Before an AI assistant posts now or within the hour, Builtiz emails you a link to undo it.';
/** The message after the switch is saved: what Builtiz does now, and, when off, how to stop a post without the email. */
export function emailsSavedLine(on: boolean): string {
  return on
    ? 'Saved. Builtiz emails you before an AI assistant posts.'
    : "Saved. Builtiz won't email you before an AI assistant posts. You can still unschedule its posts in Builtiz.";
}
export const denyRequest = (request: string) => send('POST', 'assistants/deny', isAssistantRedirect, { request }, true);

/** The two things an assistant may be allowed, in the order the screen offers them. The first is chosen at first. */
export const CHOICES = [
  { canPost: true, label: 'Schedule after you confirm in the chat', hint: 'It may write drafts. It may schedule or post one only after you confirm in the chat.' },
  { canPost: false, label: 'Drafts only', hint: 'It may write drafts. You schedule them in Builtiz.' },
] as const;

/**
 * The limits shown with "Schedule after you confirm in the chat", one whole sentence each (docs/ui-copy.md rule 15).
 * "Drafts only" shows one line instead (`DRAFTS_ONLY_LIMIT`). The posting tools enforce each one
 * (apps/api/src/assistant-posting.ts). The first is the promise (decided 4 Dec 2026).
 */
export const POSTING_LIMITS = [
  'Builtiz never posts without your yes, and you can undo anything an assistant schedules before it posts.',
  "It can't post to a social account you didn't choose.",
  'Your AI assistants together can post at most 10 times a day.',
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

/**
 * How many social accounts an assistant may post to, out of all those connected: a count, never a list of names, so
 * the row stays one line (the names are in Change).
 */
export function accountsLine(chosen: number, total: number): string {
  if (total <= 0) return 'No social accounts connected yet';
  if (chosen <= 0) return 'No social accounts chosen yet';
  if (chosen >= total) return total === 1 ? '1 social account' : total === 2 ? 'Both social accounts' : `All ${total} social accounts`;
  return `${chosen} of ${total} social accounts`;
}

/** "Connected Fri, Dec 4", in the account's time zone, with the year only when it is not this year. */
export function connectedLine(connectedAt: string, now: number, zone: string): string {
  return `Connected ${dateWords(dayOf(Date.parse(connectedAt), zone), dayOf(now, zone))}`;
}

/**
 * A Settings row's one line: what it may do, how many social accounts (with posting; none when they could not be
 * read), and when it was last used. From Allow until its app collects its sign-in (seconds; at most 15 minutes, after
 * which an app that never did is no longer listed), that Builtiz waits for the app.
 */
export function rowLine(
  assistant: Pick<Assistant, 'name' | 'canPost' | 'lastUsedAt' | 'signInFinished'>,
  accounts: { chosen: number; total: number } | null,
  now: number,
  zone: string,
): string {
  // Only false: an API a few minutes older than this web app does not send it.
  const time = assistant.signInFinished === false ? `Waiting for ${assistant.name} to finish connecting…` : lastUsedLine(assistant.lastUsedAt, now, zone);
  const parts = [choiceLine(assistant.canPost)];
  // Accounts that could not be read are said so: no count rather than a wrong one, and never silence.
  if (assistant.canPost) parts.push(accounts ? accountsLine(accounts.chosen, accounts.total) : "Builtiz couldn't load its social accounts");
  return [...parts, time].join(' · ');
}

/**
 * Until when Settings reads the list again for rows waiting for their app (ms since 1970): each app has
 * `ASSISTANT_SIGN_IN_MINUTES` after Allow, then its row is no longer listed; a minute more for the browser's clock.
 * Null when no row waits.
 */
export function waitingUntil(list: ReadonlyArray<Pick<Assistant, 'signInFinished' | 'connectedAt'>> | null | undefined): number | null {
  let until: number | null = null;
  for (const one of list ?? []) {
    if (one.signInFinished !== false) continue;
    const end = Date.parse(one.connectedAt) + (ASSISTANT_SIGN_IN_MINUTES + 1) * 60_000;
    if (Number.isFinite(end) && (until === null || end > until)) until = end;
  }
  return until;
}

/** Under a row that waits for its app: how long it takes, and what to do when the app stopped. */
export const waitingHint = (name: string) => `This usually takes a few seconds. If it takes longer than 1 minute, connect Builtiz again from ${name}.`;

/**
 * Under the title of Change. A token keeps what it was given: an assistant connected with "Drafts only" may need to
 * connect again to schedule (one connected with posting, lowered and raised again, does not; some apps ask by themselves).
 */
export function changeLine(assistant: Pick<Assistant, 'name' | 'canPost'>): string {
  const next = `Your changes apply the next time ${assistant.name} uses Builtiz.`;
  return assistant.canPost ? next : `${next} If you allow it to schedule and ${assistant.name} then says it can't schedule, connect Builtiz again from ${assistant.name}.`;
}

/** After Save in Change. */
export function savedLine(before: Pick<Assistant, 'canPost'>, saved: Pick<Assistant, 'name' | 'canPost'>): string {
  if (!before.canPost && saved.canPost) return `Saved. If ${saved.name} says it can't schedule yet, connect Builtiz again from ${saved.name}.`;
  return `Saved. ${saved.name} follows this the next time it uses Builtiz.`;
}

/** What Disconnect ends, and what it leaves: its drafts, and the posts it scheduled, which still post at their time. */
export const disconnectWords = (name: string) =>
  `${name} will no longer be able to use Builtiz. You can't undo this. The drafts it wrote stay. The posts it scheduled still post at their times. You can unschedule them in Builtiz. To use it again, connect Builtiz again from ${name}.`;

/** Under Allow or Not now when Builtiz did not answer: the first press may have worked, and pressing again is safe. */
export const notAnsweredLine = (allow: boolean) => (allow ? 'Builtiz did not answer, so this may not have worked. Press Allow again.' : 'Builtiz did not answer. Press Not now again.');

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

/**
 * "Scheduled by Claude": the AI assistant that scheduled a post, after the person's yes in the chat, or nothing when
 * the person scheduled it. For a post on several accounts, the first that says one.
 */
export function scheduledByLine(posts: ReadonlyArray<{ scheduledBy: string | null }>): string | null {
  const name = posts.find((post) => post.scheduledBy)?.scheduledBy;
  return name ? `Scheduled by ${name}` : null;
}

/** True when every post of a draft was scheduled by the same one (an assistant, or the person): said once, else per account. */
export function scheduledByAlike(posts: ReadonlyArray<{ scheduledBy: string | null }>): boolean {
  return posts.every((post) => post.scheduledBy === posts[0]?.scheduledBy);
}

/**
 * Today's count, shared by every assistant of the account, said once under the list; nothing while none may post.
 * At the limit it says when it resets and that the person's own posts are not limited.
 */
export function postsTodayLine(assistants: ReadonlyArray<Pick<Assistant, 'canPost' | 'postsToday'>>): string | null {
  if (!assistants.some((assistant) => assistant.canPost)) return null;
  const today = Math.min(assistants[0]?.postsToday ?? 0, ASSISTANT_POSTS_PER_DAY);
  const line = `Your AI assistants scheduled ${today} of ${ASSISTANT_POSTS_PER_DAY} posts today.`;
  return today >= ASSISTANT_POSTS_PER_DAY ? `${line} The limit resets tomorrow. You can still schedule posts yourself.` : line;
}

/**
 * When social accounts it may post to were disconnected: reconnecting one gives the assistant back its permission
 * there (decided 4 Dec 2026), so the row says so instead of letting the account vanish without a word.
 */
export function disconnectedLine(name: string, count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? `${name} can't post to 1 social account you chose, because it is disconnected. Connect it again in Social accounts, and ${name} may post there again.`
    : `${name} can't post to ${count} social accounts you chose, because they are disconnected. Connect them again in Social accounts, and ${name} may post there again.`;
}
