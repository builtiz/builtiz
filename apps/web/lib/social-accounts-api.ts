/** Calls to the social accounts API through the web app's proxy, with every answer checked against the shared shapes. */

import { CONNECT_PROBLEMS, isAccountChoices, isAccountName, type AccountChoices, isConnected, isConnectStart, isSocialAccounts, isTelegramChats, type AccountName, type Connected, type ConnectStart, type SocialAccount, type SocialAccounts, type SocialNetwork, type TelegramChat, isPictureRead, type PictureRead, isProfileCheck, type ProfileCheck } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';
import type { FormProblem } from './social-accounts';

/**
 * A call that did not work. `status` is 0 when nothing answered. Never carries what was typed. `sentence`: the
 * API's own plain sentence for a refusal (docs/ui-copy.md), shown as it is. Null when there was none, and for a
 * 5xx, which may carry a library's words.
 */
export class SocialAccountsProblem extends Error {
  constructor(
    readonly status: number,
    readonly sentence: string | null = null,
  ) {
    super(`The social accounts API answered ${status}.`);
  }
}

/** A connect that did not work, as one of the cases the form has a sentence for. */
export class ConnectRefused extends Error {
  constructor(
    readonly problem: FormProblem,
    /** `limited`: how many seconds the network asked Builtiz to wait, when it said (`retryAfter` in the answer). */
    readonly retryAfter?: number,
  ) {
    super(`Connect was refused: ${problem}.`);
  }
}

/** The wait a refusal names, in seconds, when the API gave one. */
export function retryAfterOf(answer: unknown): number | undefined {
  const value = typeof answer === 'object' && answer !== null ? (answer as { retryAfter?: unknown }).retryAfter : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

async function send(path: string, init: { method?: 'POST' | 'PUT' | 'DELETE'; body?: object; signal?: AbortSignal | undefined } = {}, account: string | null = currentAccount()): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/social-accounts${path}`, {
      method: init.method ?? 'GET',
      ...(init.signal ? { signal: init.signal } : {}),
      headers: {
        ...(init.method ? { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : {}),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(account ? { [ACCOUNT_HEADER]: account } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      cache: 'no-store',
    });
  } catch {
    throw new SocialAccountsProblem(0);
  }
  if (response.status === 401) refusedForNotSignedIn();
  return response;
}

async function readAs<T>(response: Response, hasShape: (value: unknown) => value is T): Promise<T> {
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof value === 'object' && value !== null ? (value as { message?: unknown }).message : undefined;
    throw new SocialAccountsProblem(response.status, response.status < 500 && typeof message === 'string' ? message : null);
  }
  if (!hasShape(value)) throw new SocialAccountsProblem(502);
  return value;
}

/** The account's social accounts, oldest first. */
export const listSocialAccounts = async (account?: string | null): Promise<SocialAccounts> => readAs(await send('', {}, account), isSocialAccounts);

/**
 * A social account's picture at this address did not load here: the API reads the picture the account shows now from
 * its network, at most once an hour per account. Safe twice: an address no longer saved reads nothing.
 */
export const readPictureAgain = async (avatarUrl: string, account?: string | null): Promise<PictureRead> =>
  readAs(await send('/picture', { method: 'POST', body: { avatarUrl } }, account), isPictureRead);

/** Read the picture after the person chooses Refresh photo. The account is the one that opened the screen. */
export const refreshAccountPicture = async (id: string, owner: string): Promise<PictureRead> =>
  readAs(await send(`/${encodeURIComponent(id)}/picture/refresh`, { method: 'POST' }, owner), isPictureRead);

export const checkAccountProfile = async (id: string, owner: string, signal?: AbortSignal): Promise<ProfileCheck> =>
  readAs(await send(`/${encodeURIComponent(id)}/profile/check`, { method: 'POST', signal }, owner), isProfileCheck);

/** What one social account may choose for a post now, read from its network (TikTok's tab). */
export const readAccountChoices = async (socialAccountId: string, account?: string | null): Promise<AccountChoices> =>
  readAs(await send(`/${encodeURIComponent(socialAccountId)}/choices`, {}, account), isAccountChoices);

/** What a refusal means for the form. Only the API's own codes are read; its sentences are for other readers. */
export function refusalOf(status: number, answer: unknown): FormProblem {
  if (status === 503) return 'turned_off';
  const problem = typeof answer === 'object' && answer !== null ? (answer as { problem?: unknown }).problem : undefined;
  if ((status === 400 || status === 429) && typeof problem === 'string' && (CONNECT_PROBLEMS as readonly string[]).includes(problem)) return problem as FormProblem;
  // A 429 with no code is Builtiz's own limit, never the network's.
  if (status === 429) return 'too_many_tries';
  return 'other';
}

/** The answers that say nothing about whether Bluesky was reached: no answer at all, or a gateway that gave up. */
export function answerNotKnown(status: number): boolean {
  return status === 0 || status === 502 || status === 504;
}

/**
 * Connect, and Reconnect: the same call. The app password goes in this one request's body and nowhere else:
 * it is not kept, not logged, and not part of any problem this throws. When nothing answered, or a gateway gave
 * up, the problem is `not_known`: the connect may have worked, and the form must not say "Nothing was connected."
 */
export async function connectBluesky(input: { handle: string; appPassword: string }, account?: string | null): Promise<Connected> {
  let response: Response;
  try {
    response = await send('/bluesky', { method: 'POST', body: { handle: input.handle, appPassword: input.appPassword } }, account);
  } catch {
    throw new ConnectRefused('not_known');
  }
  if (answerNotKnown(response.status)) throw new ConnectRefused('not_known');
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ConnectRefused(refusalOf(response.status, answer));
  if (!isConnected(answer)) throw new ConnectRefused('other');
  return answer;
}

/**
 * Connect Telegram, and its Reconnect: the bot's token, with the channel or group (`handle`) for a new one, or the
 * Telegram account in Builtiz (`socialAccountId`) for a reconnect, whose chat the API knows. The token goes in this one
 * request's body and nowhere else, and is never part of a problem this throws. As `connectBluesky`, no answer is
 * `not_known`.
 */
export async function connectTelegram(input: { botToken: string; handle: string } | { botToken: string; socialAccountId: string }, account?: string | null): Promise<Connected> {
  let response: Response;
  try {
    response = await send('/telegram', { method: 'POST', body: input }, account);
  } catch {
    throw new ConnectRefused('not_known');
  }
  if (answerNotKnown(response.status)) throw new ConnectRefused('not_known');
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ConnectRefused(refusalOf(response.status, answer), retryAfterOf(answer));
  if (!isConnected(answer)) throw new ConnectRefused('other');
  return answer;
}

/**
 * The channels and groups a Telegram bot was added to in the last 24 hours, newest first. Changes nothing, so no
 * answer is `not_known` only in name: the form says to try again. The token is sent in this request only.
 */
export async function findTelegramChats(botToken: string, account?: string | null): Promise<TelegramChat[]> {
  let response: Response;
  try {
    response = await send('/telegram/chats', { method: 'POST', body: { botToken } }, account);
  } catch {
    throw new ConnectRefused('not_known');
  }
  if (answerNotKnown(response.status)) throw new ConnectRefused('not_known');
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ConnectRefused(refusalOf(response.status, answer), retryAfterOf(answer));
  if (!isTelegramChats(answer)) throw new ConnectRefused('other');
  return answer.chats;
}

/**
 * After a connect that got no answer: the list read now says whether it worked. It did when the account the
 * form was for is connected now and was not before (it was not listed, needed reconnecting or was
 * disconnected). An account that was connected before proves nothing: the same row would be there either way.
 * Answers the account, or null when the list cannot tell.
 */
export function connectedMeanwhile(before: readonly SocialAccount[], now: readonly SocialAccount[], isIt: (account: SocialAccount) => boolean): SocialAccount | null {
  const found = now.find((account) => isIt(account) && account.state === 'connected');
  if (!found) return null;
  const was = before.find((account) => account.id === found.id);
  return was?.state === 'connected' ? null : found;
}

export interface ConnectCalls {
  connect(input: { handle: string; appPassword: string }): Promise<Connected>;
  list(): Promise<SocialAccounts>;
}

/**
 * Connect, with an honest answer when nothing answered: the list is read once, quietly. If the account is
 * connected now, that is the answer (the counts of posts scheduled again are not known, so none are claimed;
 * the posts still on hold are the ones the list counts). Otherwise the problem stays `not_known`, and the form
 * says "Builtiz could not tell if it connected. Check the list, then try again."
 */
export async function connectAndSettle(calls: ConnectCalls, input: { handle: string; appPassword: string }, before: readonly SocialAccount[], isIt: (account: SocialAccount) => boolean): Promise<Connected> {
  try {
    return await calls.connect(input);
  } catch (problem) {
    if (!(problem instanceof ConnectRefused) || problem.problem !== 'not_known') throw problem;
    const now = await calls.list().catch(() => null);
    const account = now ? connectedMeanwhile(before, now.accounts, isIt) : null;
    if (!account) throw problem;
    return { account, scheduledAgain: 0, nextAt: null, stillOnHold: account.onHold };
  }
}

const isOnHold = (value: unknown): value is { onHold: number; accessEnded?: boolean } =>
  typeof value === 'object' && value !== null && typeof (value as { onHold?: unknown }).onHold === 'number' && [undefined, true, false].includes((value as { accessEnded?: unknown }).accessEnded as boolean | undefined);
const isMoved = (value: unknown): value is { moved: number } => typeof value === 'object' && value !== null && typeof (value as { moved?: unknown }).moved === 'number';

/** Disconnect. Answers how many of its posts went on hold. */
/**
 * Starts a connect (or a reconnect, with `socialAccountId`) on a network that signs people in on its own page.
 * Answers the address of that page; the caller sends the browser there. `returnPath`: the page to come back to.
 */
export const startNetworkSignIn = async (network: SocialNetwork, socialAccountId: string | null, returnPath: string, account?: string | null): Promise<ConnectStart> =>
  readAs(await send(`/${network}/start`, { method: 'POST', body: { socialAccountId, returnPath } }, account), isConnectStart);

/**
 * Starts a connect on a network a person connects by their address (Mastodon): the address names their server.
 * Answers the address of their server's sign-in page, or why the address could not be used, as the form's own case.
 */
export async function startAddressSignIn(network: SocialNetwork, address: string, returnPath: string, account?: string | null): Promise<ConnectStart | { refused: FormProblem }> {
  const response = await send(`/${network}/start`, { method: 'POST', body: { address, returnPath } }, account);
  if (response.ok) return readAs(response, isConnectStart);
  const answer: unknown = await response.json().catch(() => null);
  return { refused: refusalOf(response.status, answer) };
}

export const disconnectSocialAccount = async (id: string, account?: string | null) => readAs(await send(`/${id}`, { method: 'DELETE' }, account), isOnHold);

/** What the move answers: how many posts moved, and the value its Undo sends back (null: nothing to undo, or too many posts for an Undo). */
export interface MovedPosts {
  moved: number;
  undo: string | null;
}

const isMovedPosts = (value: unknown): value is MovedPosts => {
  if (!isMoved(value)) return false;
  const undo = (value as { undo?: unknown }).undo;
  return undo === null || typeof undo === 'string';
};

/** Sets the scheduled posts on the test network to post on this social account. Answers how many, and the value its Undo sends. */
export const moveTestNetworkPosts = async (id: string, account?: string | null) => readAs(await send(`/${id}/test-network-posts`, { method: 'POST', body: {} }, account), isMovedPosts);

/**
 * The Undo of that move: sends back the value the move answered, which names exactly the posts it moved. The API
 * puts each back to having no social account only while it is still scheduled on this social account, and only
 * for 2 minutes after the move (then it refuses with 409 and a sentence). Answers how many were put back.
 */
export const undoTestNetworkPostsMove = async (id: string, undo: string, account?: string | null) =>
  readAs(await send(`/${id}/test-network-posts/undo`, { method: 'POST', body: { undo } }, account), isMoved);

/** Names a channel the network does not name (Discord). The same name twice is the same change. */
export const nameSocialAccount = async (id: string, name: string, account?: string | null): Promise<AccountName> =>
  readAs(await send(`/${id}/name`, { method: 'PUT', body: { name } }, account), isAccountName);

export const isGone = (problem: unknown) => problem instanceof SocialAccountsProblem && problem.status === 404;
