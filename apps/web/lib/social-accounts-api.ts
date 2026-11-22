/** Calls to the social accounts API through the web app's proxy, with every answer checked against the shared shapes. */

import { CONNECT_PROBLEMS, isConnected, isSocialAccounts, type Connected, type SocialAccounts } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';
import type { FormProblem } from './social-accounts';

/** A call that did not work. `status` is 0 when nothing answered. Never carries what was typed. */
export class SocialAccountsProblem extends Error {
  constructor(readonly status: number) {
    super(`The social accounts API answered ${status}.`);
  }
}

/** A connect that did not work, as one of the cases the form has a sentence for. */
export class ConnectRefused extends Error {
  constructor(readonly problem: FormProblem) {
    super(`Connect was refused: ${problem}.`);
  }
}

async function send(path: string, init: { method?: 'POST' | 'DELETE'; body?: object } = {}, account: string | null = currentAccount()): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/social-accounts${path}`, {
      method: init.method ?? 'GET',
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
  if (!response.ok) throw new SocialAccountsProblem(response.status);
  const value: unknown = await response.json().catch(() => null);
  if (!hasShape(value)) throw new SocialAccountsProblem(502);
  return value;
}

/** The account's social accounts, oldest first. */
export const listSocialAccounts = async (account?: string | null): Promise<SocialAccounts> => readAs(await send('', {}, account), isSocialAccounts);

/** What a refusal means for the form. Only the API's own codes are read; its sentences are for other readers. */
export function refusalOf(status: number, answer: unknown): FormProblem {
  if (status === 503) return 'turned_off';
  const problem = typeof answer === 'object' && answer !== null ? (answer as { problem?: unknown }).problem : undefined;
  if ((status === 400 || status === 429) && typeof problem === 'string' && (CONNECT_PROBLEMS as readonly string[]).includes(problem)) return problem as FormProblem;
  if (status === 429) return 'limited';
  return 'other';
}

/**
 * Connect, and Reconnect: the same call. The app password goes in this one request's body and nowhere else:
 * it is not kept, not logged, and not part of any problem this throws.
 */
export async function connectBluesky(input: { handle: string; appPassword: string }, account?: string | null): Promise<Connected> {
  let response: Response;
  try {
    response = await send('/bluesky', { method: 'POST', body: { handle: input.handle, appPassword: input.appPassword } }, account);
  } catch {
    throw new ConnectRefused('other');
  }
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ConnectRefused(refusalOf(response.status, answer));
  if (!isConnected(answer)) throw new ConnectRefused('other');
  return answer;
}

const isOnHold = (value: unknown): value is { onHold: number } => typeof value === 'object' && value !== null && typeof (value as { onHold?: unknown }).onHold === 'number';
const isMoved = (value: unknown): value is { moved: number } => typeof value === 'object' && value !== null && typeof (value as { moved?: unknown }).moved === 'number';

/** Disconnect. Answers how many of its posts went on hold. */
export const disconnectSocialAccount = async (id: string, account?: string | null) => readAs(await send(`/${id}`, { method: 'DELETE' }, account), isOnHold);

/** Sets the scheduled posts on the test network to post on this social account. Answers how many. */
export const moveTestNetworkPosts = async (id: string, account?: string | null) => readAs(await send(`/${id}/test-network-posts`, { method: 'POST', body: {} }, account), isMoved);

export const isGone = (problem: unknown) => problem instanceof SocialAccountsProblem && problem.status === 404;
