/**
 * AI assistants in the browser: the calls behind the permission screen and Settings > AI assistants, and their
 * words (docs/architecture.md, "AI assistants"). Plain code with tests; the screens only show what this says.
 */

import { ASSISTANT_POSTS_PER_DAY, isAccountSettings, isAssistant, isAssistantRedirect, isAssistantRequest, isAssistants, ON_THIS_COMPUTER, type Assistant, type AssistantRequest, type SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { canChooseAssistantPostingAccount, X_ASSISTANT_ACCESS } from './assistant-account-access';
import { ACCOUNT_HEADER } from './drafts-api';
import { whenWithCity } from './schedule-times';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';
import { shownName } from './shown-name';

export type Answer<T> =
  | { kind: 'ok'; value: T }
  /** Nobody is signed in: the screen sends the person to sign in and back. */
  | { kind: 'signed_out' }
  /** The API refused, with its own sentence (a request that expired, an account that is not connected) and its status. */
  | { kind: 'refused'; status: number; message: string }
  /** Builtiz did not answer. */
  | { kind: 'unreachable' };

const UNREADABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";

export async function send<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, check: (value: unknown) => value is T, body?: object, quietSignedOut = false, account?: string): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      cache: 'no-store',
      headers: { ...(account ? { [ACCOUNT_HEADER]: account } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}) },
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
export const changeAssistant = (id: string, change: { canPost?: boolean; socialAccountIds?: string[]; expectedAccess: Pick<Assistant, 'canPost' | 'socialAccountIds' | 'address' | 'name'> }) => send('PATCH', `assistants/${id}/access`, isAssistant, change);
export const disconnectAssistant = (id: string) => send('DELETE', `assistants/${id}`, nothing);

/** What the permission screen asks about: the signed request the sign-in put in its address. */
export const describeRequest = (request: string, account?: string) => send<AssistantRequest>('GET', `assistants/allow?request=${encodeURIComponent(request)}`, isAssistantRequest, undefined, true, account);
/**
 * Allow, with what the assistant may do. The email box is sent only with posting chosen and only when the screen
 * read the account's setting (`emailsBeforePosts` not null): it is the account's setting, and "Drafts only", or a
 * setting that couldn't be read, leaves it as it is.
 */
export const allowRequest = (request: string, choice: { canPost: boolean; socialAccountIds: string[] }, emails: EmailBox, review: ConsentReview) =>
  send('POST', 'assistants/allow/reviewed', isAssistantRedirect, { request, ...choice, ...review, ...emailSettingToSend(choice.canPost, emails) }, true);

/** Other sign-ins keep their access. An older API must refuse this route without making a change. */
export const allowDraftsRequest = (request: string, choice: { canPost: boolean; socialAccountIds: string[] }, review: ConsentReview) =>
  send('POST', 'assistants/allow/drafts-reviewed', isAssistantRedirect, { request, ...choice, ...review }, true);

export interface ConsentReview {
  expectedAccountId: string;
  expectedVersion: string;
  expectedClient: Pick<AssistantRequest, 'name' | 'address'>;
  expectedAccess: Pick<Assistant, 'id' | 'name' | 'address' | 'canPost' | 'canReadSavedContent' | 'socialAccountIds'> | null;
}

export function consentReview(request: AssistantRequest, accountId: string): ConsentReview | null {
  const { connected, name, address, accessVersion } = request;
  if (request.accountId !== accountId || !accessVersion) return null;
  return {
    expectedAccountId: accountId,
    expectedVersion: accessVersion,
    expectedClient: { name, address },
    expectedAccess: connected ? {
      id: connected.id, name: connected.name, address: connected.address, canPost: connected.canPost,
      ...(connected.canReadSavedContent === undefined ? {} : { canReadSavedContent: connected.canReadSavedContent }),
      socialAccountIds: [...connected.socialAccountIds].sort(),
    } : null,
  };
}

export const CONSENT_CHANGED = 'Assistant access changed. Review the current permissions before allowing access.';
export const CONSENT_UNAVAILABLE = "Builtiz couldn't confirm this permission review. Reload this page to review access and try again.";

export function reviewAgainChoice(connected: Assistant | null, usable: readonly string[] | null) {
  return connected?.canPost && usable ? startingChoice(connected, usable) : { canPost: false, socialAccountIds: [] };
}

/** Every submitted posting destination must be visible on the consent screen. */
export function consentChoice(
  choice: { canPost: boolean; socialAccountIds: string[] },
  accounts: readonly Pick<SocialAccount, 'id' | 'network' | 'state'>[] | null,
) {
  if (!choice.canPost) return { canPost: false, socialAccountIds: [] };
  if (accounts === null) return null;
  const visible = new Set(accounts.filter(canChooseAssistantPostingAccount).map(account => account.id));
  return { canPost: true, socialAccountIds: choice.socialAccountIds.filter(id => visible.has(id)) };
}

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

/** X uses a Builtiz label in assistant output and requires signed-in posting review. */
export { X_ASSISTANT_ACCESS };

export { xAccountLabel as xAssistantAccountLabel } from '@builtiz/contracts';

export const SHARED_ASSISTANT_ACCESS = 'Your assistant can see connected accounts, read posts and edit drafts.';

/** The two levels of access a person can choose for an assistant. */
export const CHOICES = [
  { canPost: true, label: 'Allow scheduling', hint: 'It can schedule, post and unschedule only on accounts you choose. Builtiz tells it to ask you first but cannot check what you agreed to in chat.' },
  { canPost: false, label: 'Drafts only', hint: 'You schedule or post them yourself.' },
] as const;

/** The same two choices for Builtiz's command line, which has no chat: the person's own command is the yes, and it can't post now. */
export const COMMAND_LINE_CHOICES = [
  { canPost: true, label: 'Schedule when you say so', hint: 'It may write drafts. It may schedule a draft only when you run builtiz schedule and say yes.' },
  { ...CHOICES[1], hint: 'It can see connected accounts, read posts and edit drafts. You schedule or post them yourself.' },
] as const;

/**
 * The words for what an assistant may do: the command line's, or every other assistant's. Told apart by the address
 * the API gives the command line (apps/api/src/assistants.ts, `COMMAND_LINE`), which no assistant's host can be. It
 * picks words only: what an assistant may do is decided by its row, never by this.
 */
export const choicesFor = (assistant: { address: string }) => (assistant.address === COMMAND_LINE_ADDRESS ? COMMAND_LINE_CHOICES : CHOICES);

/** The address the API gives Builtiz's command line (apps/api/src/assistants.ts, `COMMAND_LINE`); no host can be it. */
const COMMAND_LINE_ADDRESS = 'builtiz login, in a terminal';

/**
 * The limits shown with "Allow scheduling", one whole sentence each (docs/ui-copy.md rule 15).
 * "Drafts only" shows one line instead (`DRAFTS_ONLY_LIMIT`). The posting tools enforce each one
 * (apps/api/src/assistant-posting.ts).
 */
export const POSTING_LIMITS = [
  'You can unschedule a post in Builtiz until posting starts.',
  "It can't post to a social account you didn't choose.",
  'Your AI assistants together can make up to 10 scheduling or posting requests a day.',
] as const;
export const DRAFTS_ONLY_LIMIT = "It can't schedule or post.";

/**
 * Where to start the permission screen's choices: what the assistant may do today when it is already connected
 * (asking again shows the same choices), else "Drafts only" with no posting accounts selected.
 */
export function startingChoice(connected: Assistant | null, socialAccountIds: readonly string[] | null): { canPost: boolean; socialAccountIds: string[] } {
  if (!connected) return { canPost: false, socialAccountIds: [] };
  // The social accounts could not be read: a connected assistant keeps the ones it has, never loses them unseen.
  if (socialAccountIds === null) return { canPost: connected.canPost, socialAccountIds: [...connected.socialAccountIds] };
  return { canPost: connected.canPost, socialAccountIds: connected.socialAccountIds.filter((id) => socialAccountIds.includes(id)) };
}

/** The network and account name shown after "May post to", including a reconnection problem. */
export function mayPostToName(account: Pick<SocialAccount, 'network' | 'handle' | 'name' | 'state'>): string {
  const name = `${RULES[account.network].name}, ${shownName(account)}`;
  return account.state === 'needs_reconnecting' ? `${name} (needs reconnecting)` : name;
}

/** The time the connection was established, in the account's time zone. */
export function connectedLine(connectedAt: string, now: number, zone: string): string {
  const instant = Date.parse(connectedAt);
  return Number.isFinite(instant) ? `Connected ${whenWithCity(instant, zone, now)}` : 'Connection time unavailable';
}

/** Under the title of Settings > AI assistants, said once for every assistant: the difference between posting access and approval. */
export const ASSISTANTS_PROMISE = `Builtiz cannot check what you agreed to in chat. Choose “Drafts only” to review and schedule posts yourself. ${X_ASSISTANT_ACCESS}`;

/** Before the pictures of the social accounts an assistant may post to, in its Settings row. */
export const MAY_POST_TO = 'May post to';

/** Whether an assistant signs in through an app on this computer (a laptop beside its name) rather than a web address. */
export function onThisComputer(address: string): boolean {
  return address === ON_THIS_COMPUTER || address.startsWith(`${ON_THIS_COMPUTER} `);
}

/**
 * What a Settings row shows (Register 9 Dec, 17), apart from the name and address the API sends. The API lists only
 * assistants whose app has collected its sign-in (Register 9 Dec, 19), so a row never waits for its app.
 * - `mark`: a globe for a web address, a laptop for an app on this computer. Never a company's logo: an assistant names
 *   itself.
 * - `time`: when it was last used.
 * - `reach`: "Drafts only"; the social accounts it may post to, shown as their pictures after `MAY_POST_TO`; one plain
 *   line (none connected at all, or they could not be read); or nothing, when a problem line says why it can't post.
 * - `problems`: what the person must do before it can post as they chose, each beside an amber sign.
 */
export interface RowWords {
  mark: 'web' | 'computer';
  time: string;
  reach: { kind: 'drafts' } | { kind: 'accounts'; accounts: SocialAccount[] } | { kind: 'line'; words: string } | null;
  problems: string[];
}

export function rowWords(
  assistant: Pick<Assistant, 'name' | 'address' | 'canPost' | 'socialAccountIds' | 'lastUsedAt' | 'disconnectedSocialAccounts'>,
  socialAccounts: readonly SocialAccount[] | null,
  now: number,
  zone: string,
): RowWords {
  const row: RowWords = {
    mark: onThisComputer(assistant.address) ? 'computer' : 'web',
    time: lastUsedLine(assistant.lastUsedAt, now, zone),
    reach: { kind: 'drafts' },
    problems: [],
  };
  if (!assistant.canPost) return row;
  // Accounts that could not be read are said so: never a wrong list, and never silence.
  if (socialAccounts === null) return { ...row, reach: { kind: 'line', words: "Builtiz couldn't load its social accounts" } };
  // Show only accounts an assistant can use for posting.
  const connected = socialAccounts.filter(canChooseAssistantPostingAccount);
  const chosen = connected.filter((account) => assistant.socialAccountIds.includes(account.id));
  const disconnected = disconnectedLine(assistant.name, assistant.disconnectedSocialAccounts);
  // One that needs reconnecting stays chosen, with its picture: its posts wait on hold there until the person reconnects it.
  const toReconnect = reconnectLine(assistant.name, chosen.filter((account) => account.state === 'needs_reconnecting').length);
  const problems = [disconnected, toReconnect].filter((line) => line !== null);
  // With one it chose now disconnected, the amber line says so: "none connected yet" would contradict it.
  if (connected.length === 0) return { ...row, reach: disconnected ? null : { kind: 'line', words: socialAccounts.some(account => account.state !== 'disconnected') ? 'No connected accounts available for assistant posting' : 'No social accounts connected yet' }, problems };
  if (chosen.length > 0) return { ...row, reach: { kind: 'accounts', accounts: chosen }, problems };
  // None chosen is left: reconnecting is the step when it had one, else choosing one in Change.
  return { ...row, reach: null, problems: disconnected ? problems : ["It can't post until you choose a social account for it."] };
}

/**
 * Under the title of Change. A token keeps what it was given: an assistant connected with "Drafts only" may need to
 * connect again to schedule (one connected with posting, lowered and raised again, does not; some apps ask by themselves).
 */
export function changeLine(assistant: Pick<Assistant, 'name' | 'canPost'> & { address?: string }): string {
  const terminal = assistant.address === COMMAND_LINE_ADDRESS;
  const next = terminal ? 'Changes apply on the next command.' : 'Changes apply on the next request.';
  if (assistant.canPost) return next;
  const reconnect = terminal ? connectAgain(assistant) : `reconnect Builtiz from ${assistant.name}`;
  return `${next} If you allow scheduling, you may need to ${reconnect}.`;
}

/** How to connect an assistant again: from the assistant, or, for the command line, `builtiz login` in a terminal. */
const connectAgain = (assistant: { name: string; address?: string }) =>
  assistant.address === COMMAND_LINE_ADDRESS ? 'run builtiz login again in your terminal' : `connect Builtiz again from ${assistant.name}`;

/** After Save in Change. */
export function savedLine(before: Pick<Assistant, 'canPost'>, saved: Pick<Assistant, 'name' | 'canPost'> & { address?: string }): string {
  if (!before.canPost && saved.canPost) return `Saved. If ${saved.name} says it can't schedule yet, ${connectAgain(saved)}.`;
  return `Saved. ${saved.name} follows this the next time it uses Builtiz.`;
}

/** What Disconnect ends, and what it leaves: its drafts, and the posts it scheduled, which still post at their time. */
export const disconnectWords = (name: string, address?: string) =>
  `This connection will lose access to Builtiz. You can't undo this. The drafts it wrote stay. The posts it scheduled still post at their times. You can unschedule them in Builtiz. To use it again, ${connectAgain({ name, ...(address ? { address } : {}) })}.`;

/** Under Allow or Not now when Builtiz did not answer: the first press may have worked, and pressing again is safe. */
export const notAnsweredLine = (allow: boolean) => (allow ? 'Builtiz did not answer, so this may not have worked. Press Allow again.' : 'Builtiz did not answer. Press Not now again.');

/** Activity is recorded at most hourly by the API. Name the recorded time, which is not necessarily the latest use. */
export function lastUsedLine(lastUsedAt: string | null, now: number, zone: string): string {
  if (!lastUsedAt) return 'Not used yet';
  const instant = Date.parse(lastUsedAt);
  return Number.isFinite(instant) ? `Activity recorded ${whenWithCity(instant, zone, now)}` : 'Activity time unavailable';
}

/** The address people paste into an assistant: this app's own `/mcp`, or the address this copy is given. */
export function serverAddress(origin: string, configured: string | undefined = process.env.NEXT_PUBLIC_MCP_URL): string {
  return configured?.trim() || `${origin}/mcp`;
}

/**
 * "Scheduled by Claude": the AI assistant that scheduled a post, or nothing when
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
 * Today's scheduling and posting request count, shared by every assistant of the account; nothing while none may post.
 * At the limit it says when it resets and that the person's own posts are not limited.
 */
export function postsTodayLine(assistants: ReadonlyArray<Pick<Assistant, 'canPost' | 'postsToday'>>): string | null {
  if (!assistants.some((assistant) => assistant.canPost)) return null;
  const today = Math.min(assistants[0]?.postsToday ?? 0, ASSISTANT_POSTS_PER_DAY);
  const line = `Your AI assistants used ${today} scheduling or posting ${today === 1 ? 'request' : 'requests'} today, out of ${ASSISTANT_POSTS_PER_DAY}.`;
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

/**
 * When social accounts it may post to need reconnecting: they stay chosen, and its posts there wait on hold. A reconnect
 * sends only those whose time is still ahead (apps/api/src/networks/social-accounts.ts), so the row says how many, where,
 * and that. The same words when the network said the account can't post: Social accounts names both "Needs
 * reconnecting", and says there what that one needs.
 */
export function reconnectLine(name: string, count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? `1 social account you chose for ${name} needs reconnecting in Social accounts. Posts from ${name} there wait on hold, and post at their time only if you reconnect first.`
    : `${count} social accounts you chose for ${name} need reconnecting in Social accounts. Posts from ${name} there wait on hold, and post at their time only if you reconnect first.`;
}

/**
 * A terminal's code (`builtiz login`) as the person types it: any case, a dash or spaces left out. Null for anything
 * that cannot be one: the library's codes are 8 of `A-Z` without I and O, and `2-9`.
 */
export function readCode(typed: string): string | null {
  const code = typed.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? code : null;
}

/** A code the way the terminal prints it: two groups of 4. */
export const shownCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

const isCodeAnswer = (value: unknown): value is { allowed: boolean } => typeof (value as { allowed?: unknown } | null)?.allowed === 'boolean';

/** What the screen shows for a code still waiting: Builtiz's own command line, and what it may do if already connected. */
export const describeCode = (code: string, account?: string) => send<AssistantRequest>('GET', `assistants/code?userCode=${encodeURIComponent(code)}`, isAssistantRequest, undefined, true, account);
/** Allow, for a terminal's code, with what it may do. The email box follows the permission screen's rule (`emailSettingToSend`). */
export const allowCode = (code: string, choice: { canPost: boolean; socialAccountIds: string[] }, emails: EmailBox, review: ConsentReview) =>
  send('POST', 'assistants/code/reviewed', isCodeAnswer, { userCode: code, ...choice, ...review, ...emailSettingToSend(choice.canPost, emails) }, true);
/** Not now, for a terminal's code: the command line is told no. */
export const denyCode = (code: string) => send('POST', 'assistants/code/deny', isCodeAnswer, { userCode: code }, true);
