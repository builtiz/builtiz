/** Calls to the saved choices API through the web app's proxy, with every answer checked against the shared shapes. */

import { isSavedChoice, isSavedChoices, type SavedChoice } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

/**
 * A call that did not work. `status` is 0 when nothing answered. `sentence`: the API's own plain sentence for a
 * refusal (docs/ui-copy.md: an empty name, a name another choice has, the limit), shown as it is. Null when there
 * was none, and for a 5xx, which may carry a library's words.
 */
export class SavedChoicesProblem extends Error {
  constructor(
    readonly status: number,
    readonly sentence: string | null = null,
  ) {
    super(`The saved choices API answered ${status}.`);
  }
}

async function send(path: string, init: { method?: 'PUT' | 'DELETE'; body?: object } = {}, account: string | null = currentAccount()): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api/saved-choices${path}`, {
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
    throw new SavedChoicesProblem(0);
  }
  if (response.status === 401) refusedForNotSignedIn();
  return response;
}

async function refusal(response: Response): Promise<SavedChoicesProblem> {
  const value: unknown = await response.json().catch(() => null);
  const message = typeof value === 'object' && value !== null ? (value as { message?: unknown }).message : undefined;
  return new SavedChoicesProblem(response.status, response.status < 500 && typeof message === 'string' ? message : null);
}

/** The account's saved choices, oldest first. A social account disconnected since is left out of each. */
export async function listSavedChoices(account?: string | null): Promise<SavedChoice[]> {
  const response = await send('', {}, account);
  if (!response.ok) throw await refusal(response);
  const value: unknown = await response.json().catch(() => null);
  if (!isSavedChoices(value)) throw new SavedChoicesProblem(502);
  return value.savedChoices;
}

/**
 * Saves the chosen social accounts under a name, or replaces the name and accounts of the choice with this id.
 * The caller makes the id (`crypto.randomUUID()`), so sending it again is safe, and Undo of a delete is the same
 * call with the same id.
 */
export async function saveChoice(id: string, choice: { name: string; socialAccountIds: string[] }, account?: string | null): Promise<SavedChoice> {
  const response = await send(`/${encodeURIComponent(id)}`, { method: 'PUT', body: { name: choice.name, socialAccountIds: choice.socialAccountIds } }, account);
  if (!response.ok) throw await refusal(response);
  const value: unknown = await response.json().catch(() => null);
  if (!isSavedChoice(value)) throw new SavedChoicesProblem(502);
  return value;
}

/** Deletes a saved choice. One already gone counts as deleted. */
export async function deleteSavedChoice(id: string, account?: string | null): Promise<void> {
  const response = await send(`/${encodeURIComponent(id)}`, { method: 'DELETE' }, account);
  if (response.ok || response.status === 404) return;
  throw await refusal(response);
}
