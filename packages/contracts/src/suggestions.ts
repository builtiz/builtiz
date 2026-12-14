/**
 * Suggestions while a person writes: people to mention after `@` (`POST /api/name-suggestions`) and their own
 * earlier hashtags after `#` (`GET /api/tags`). Both only read; nothing typed is kept.
 */

/** The letters after `@` that start a search: at least 2, at most 64, with no `@` and no space. */
export const NAME_QUERY_MIN = 2;
export const NAME_QUERY_MAX = 64;
/** The most social accounts one search names. More are not searched. */
export const NAME_SEARCH_ACCOUNTS_MAX = 20;
/** The most people suggested for one network. */
export const NAME_SUGGESTIONS_PER_GROUP = 5;
/** The most tags suggested, most used first. */
export const TAG_SUGGESTIONS_MAX = 200;
/** The longest hashtag, without its `#`. */
export const TAG_MAX = 64;

/** True when `query` may be searched: 2 to 64 characters, with no `@` and no space. */
export function isNameQuery(query: unknown): query is string {
  if (typeof query !== 'string') return false;
  const length = [...query].length;
  return length >= NAME_QUERY_MIN && length <= NAME_QUERY_MAX && !/[@\s\u0000]/u.test(query);
}

/** What the editor sends: the letters typed after `@`, and the social accounts whose networks it searches. */
export interface NameSuggestionsRequest {
  query: string;
  socialAccountIds: string[];
}

/** One person to suggest. `handle` is what goes into the words after `@`; `name` is shown beside it. No picture. */
export interface SuggestedPerson {
  name: string;
  handle: string;
}

/**
 * The people one network found. Bluesky is searched once however many Bluesky accounts are named, and its people
 * come under the first one named. A search that failed or was slow gives no people.
 */
export interface NameSuggestionGroup {
  socialAccountId: string;
  network: 'bluesky' | 'mastodon';
  people: SuggestedPerson[];
}

export interface NameSuggestions {
  groups: NameSuggestionGroup[];
}

/** One of the person's own hashtags, without `#`, and how many drafts used it. */
export interface TagSuggestion {
  tag: string;
  count: number;
}

export interface TagSuggestions {
  tags: TagSuggestion[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';

function isSuggestedPerson(value: unknown): value is SuggestedPerson {
  return isRecord(value) && isText(value.name) && isText(value.handle) && value.handle !== '';
}

function isNameSuggestionGroup(value: unknown): value is NameSuggestionGroup {
  return (
    isRecord(value) &&
    isText(value.socialAccountId) &&
    (value.network === 'bluesky' || value.network === 'mastodon') &&
    Array.isArray(value.people) &&
    value.people.length <= NAME_SUGGESTIONS_PER_GROUP &&
    value.people.every(isSuggestedPerson)
  );
}

export function isNameSuggestions(value: unknown): value is NameSuggestions {
  return isRecord(value) && Array.isArray(value.groups) && value.groups.every(isNameSuggestionGroup);
}

export function isTagSuggestions(value: unknown): value is TagSuggestions {
  return (
    isRecord(value) &&
    Array.isArray(value.tags) &&
    value.tags.length <= TAG_SUGGESTIONS_MAX &&
    value.tags.every((tag) => isRecord(tag) && isText(tag.tag) && tag.tag !== '' && typeof tag.count === 'number' && Number.isInteger(tag.count) && tag.count > 0)
  );
}
