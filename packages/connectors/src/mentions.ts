import type { PostNetwork } from './rules.ts';

/**
 * Which @names a network makes a real mention (Register 13 Dec, 51), so the editor marks only what the network will
 * show as one: Bluesky's handles (the connector looks each one up), Mastodon's `@name` and `@name@server`, and
 * Telegram's `@username` (Telegram links it itself). X waits for its live check; LinkedIn and Discord post `@` as a
 * plain character (Discord with `allowed_mentions` empty); Threads waits for its rules. Browser-safe.
 */
const PATTERNS: Partial<Record<PostNetwork, RegExp>> = {
  // A handle always has a dot. A trailing dot or dash ends the sentence, not the handle.
  bluesky: /(^|[\s(])@([a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*[a-z0-9])/giu,
  mastodon: /(^|[\s(])@([a-z0-9_]+(?:[.-]+[a-z0-9_]+)*(?:@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})?)/giu,
  telegram: /(^|[\s(])@([A-Za-z0-9_]{5,32})(?![A-Za-z0-9_])/gu,
};

/** The networks whose people Builtiz can suggest as you type, through its own read-only search. */
const SEARCHED: ReadonlySet<PostNetwork> = new Set(['bluesky', 'mastodon']);

/** The first @name in `text` that at least one of `networks` makes a mention, by its place; the longest from one start. */
export function findMention(networks: readonly PostNetwork[], text: string): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  for (const network of networks) {
    const pattern = PATTERNS[network];
    if (!pattern) continue;
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    if (!match) continue;
    const start = match.index + match[1]!.length;
    const end = start + 1 + match[2]!.length;
    if (!best || start < best.start || (start === best.start && end > best.end)) best = { start, end };
  }
  return best;
}

/** True when an @name in words going to `networks` can be a mention on at least one of them. */
export function markedMentions(networks: readonly PostNetwork[]): boolean {
  return networks.some((network) => PATTERNS[network] !== undefined);
}

/** True when Builtiz suggests people of this network after `@`. */
export function searchesNames(network: PostNetwork): boolean {
  return SEARCHED.has(network);
}
