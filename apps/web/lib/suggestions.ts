import { NAME_QUERY_MAX, NAME_QUERY_MIN, type NameSuggestionGroup, type TagSuggestion } from '@builtiz/contracts';

/**
 * What the editor suggests while a person writes (Register 13 Dec, 51; docs/research/2026-12-14-editor/design.md,
 * "The words stay plain text"): people after an `@` that starts a word and two letters, and the person's own earlier
 * tags after `#` and one letter. Plain code with tests; the editor only shows what this says.
 */

/** The letters typed after an `@` that starts a word, ending at the cursor: 2 to 64, or null (an email never matches). */
export function nameQueryAt(beforeCursor: string): { query: string; replaces: string } | null {
  const match = new RegExp(`(?:^|[\\s(])@([A-Za-z0-9_][A-Za-z0-9_.-]{${NAME_QUERY_MIN - 1},${NAME_QUERY_MAX - 1}})$`, 'u').exec(beforeCursor);
  if (!match) return null;
  return { query: match[1]!, replaces: `@${match[1]!}` };
}

/** The letters typed after a `#` that starts a word, ending at the cursor: at least 1, or null. */
export function tagQueryAt(beforeCursor: string): { query: string; replaces: string } | null {
  const match = /(?:^|\s)[#＃]([\p{L}\p{N}_]{1,64})$/u.exec(beforeCursor);
  if (!match) return null;
  return { query: match[1]!, replaces: `#${match[1]!}` };
}

/** The person's tags that start with `query`, most used first, at most `max`; the one typed exactly is left out. */
export function matchTags(tags: readonly TagSuggestion[], query: string, max = 5): TagSuggestion[] {
  const start = query.toLocaleLowerCase();
  return tags.filter((one) => one.tag.toLocaleLowerCase().startsWith(start) && one.tag.toLocaleLowerCase() !== start).slice(0, max);
}

/** How long the list waits after the last key before it asks, and how close two searches may follow. */
export const NAME_WAIT_MS = 300;
export const NAME_GAP_MS = 1000;

export interface NameSearchDeps {
  search(query: string, socialAccountIds: readonly string[]): Promise<NameSuggestionGroup[]>;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

/**
 * Searches for people as the letters after `@` change: 300 ms after the last key, never two searches within a second,
 * an answer for older letters dropped, and each answer kept for the letters it was for. A failed or slow search
 * answers nothing: typing is never held up and no list shows.
 */
export function nameSearcher(deps: NameSearchDeps, onAnswer: (query: string, groups: NameSuggestionGroup[] | null) => void) {
  let timer: unknown = null;
  /** The letters and accounts the timer will search for. */
  let timed: string | null = null;
  let lastAt = -Infinity;
  let wanted: string | null = null;
  const kept = new Map<string, NameSuggestionGroup[]>();
  /** Searches sent and not answered yet. The editor reports the same letters again on any change, so each is sent once. */
  const asking = new Set<string>();

  const run = async (query: string, accounts: readonly string[], key: string) => {
    lastAt = deps.now();
    asking.add(key);
    let groups: NameSuggestionGroup[] | null;
    try {
      groups = await deps.search(query, accounts);
      kept.set(key, groups);
    } catch {
      groups = null;
    } finally {
      asking.delete(key);
    }
    if (wanted === query) onAnswer(query, groups);
  };

  const clear = () => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    timed = null;
  };

  return {
    /** The letters after `@` changed (null: the list closed). */
    ask(query: string | null, accounts: readonly string[]): void {
      wanted = query;
      const key = `${accounts.join()} ${query}`;
      if (query !== null && timed === key) return;
      clear();
      if (query === null || accounts.length === 0) return;
      const known = kept.get(key);
      if (known) return onAnswer(query, known);
      if (asking.has(key)) return;
      const wait = Math.max(NAME_WAIT_MS, lastAt + NAME_GAP_MS - deps.now());
      timed = key;
      timer = deps.setTimer(() => {
        timer = null;
        timed = null;
        void run(query, accounts, key);
      }, wait);
    },
    stop(): void {
      wanted = null;
      clear();
    },
  };
}

/** What a screen reader hears once per search: "3 people on Bluesky", "2 people on Bluesky and 1 on Mastodon", "No one found". */
export function namesFoundWords(groups: readonly NameSuggestionGroup[], networkName: (network: NameSuggestionGroup['network']) => string): string {
  // One count per network: two Mastodon accounts are one Mastodon to the person.
  const counts = new Map<NameSuggestionGroup['network'], number>();
  for (const group of groups) if (group.people.length > 0) counts.set(group.network, (counts.get(group.network) ?? 0) + group.people.length);
  const [first, second] = [...counts];
  if (!first) return 'No one found';
  const who = first[1] === 1 ? '1 person' : `${first[1]} people`;
  // Names are searched on two networks at most, Bluesky and Mastodon.
  return second ? `${who} on ${networkName(first[0])} and ${second[1]} on ${networkName(second[0])}` : `${who} on ${networkName(first[0])}`;
}
