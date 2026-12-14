import { isNameSuggestions, isTagSuggestions, type NameSuggestionGroup, type TagSuggestion } from '@builtiz/contracts';
import { currentAccount } from './current-account';
import { ACCOUNT_HEADER, ApiProblem } from './drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';

/**
 * The editor's two read-only asks (lib/suggestions.ts): people to mention, and the person's own tags. The letters
 * typed go in the body, never in an address. A failure is thrown; the editor then shows no list.
 */

/** The people the chosen accounts' networks find for the letters after `@`. */
export async function searchNames(query: string, socialAccountIds: readonly string[], signal?: AbortSignal): Promise<NameSuggestionGroup[]> {
  const account = currentAccount();
  const response = await fetch('/api/name-suggestions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE, ...(account ? { [ACCOUNT_HEADER]: account } : {}) },
    body: JSON.stringify({ query, socialAccountIds }),
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new ApiProblem(response.status);
  const value: unknown = await response.json();
  if (!isNameSuggestions(value)) throw new ApiProblem(502);
  return value.groups;
}

/** The person's own earlier tags, most used first. */
export async function readTags(): Promise<TagSuggestion[]> {
  const account = currentAccount();
  const response = await fetch('/api/tags', { headers: account ? { [ACCOUNT_HEADER]: account } : {}, cache: 'no-store' });
  if (!response.ok) throw new ApiProblem(response.status);
  const value: unknown = await response.json();
  if (!isTagSuggestions(value)) throw new ApiProblem(502);
  return value.tags;
}
