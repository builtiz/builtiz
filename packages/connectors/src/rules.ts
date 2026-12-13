/**
 * What each network accepts, as data. The composer and the poster both read
 * this file, so the count a person sees is the count that is enforced. Nothing
 * here touches a server: it runs in a browser too.
 *
 * A network offers no way to read its rules, so they are written from its own
 * documentation, with the date they were read and a test per rule. Each network
 * keeps its row and its count in its own folder (`<network>/rules.ts`); this file
 * only collects them, so a network's pull request never edits it.
 *
 * The imports name `.ts` files: the web app reads this file as source (Next.js does not take `.js` for `.ts`), and
 * `rewriteRelativeImportExtensions` writes them as `.js` in the build. Type imports keep `.js`: they leave no import.
 */
import { BLUESKY_RULES } from './bluesky/rules.ts';
import { DISCORD_RULES } from './discord/rules.ts';
import { LINKEDIN_RULES } from './linkedin/rules.ts';
import { MASTODON_RULES } from './mastodon/rules.ts';
import { TELEGRAM_RULES } from './telegram/rules.ts';
import { THREADS_RULES } from './threads/rules.ts';
import { X_RULES } from './x/rules.ts';
import type { NetworkRules } from './rules-shape.js';

export type { CountFunction, NetworkRules, TextCount } from './rules-shape.js';
export { X_FIRST_WEEK } from './x/rules.ts';

/** The networks a social account can be on. `test` is Builtiz's own test network, used while no social account is connected. */
export const NETWORKS = ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord'] as const;
export type Network = (typeof NETWORKS)[number];
export type PostNetwork = Network | 'test';

export const RULES: Record<PostNetwork, NetworkRules> = {
  bluesky: BLUESKY_RULES,
  linkedin: LINKEDIN_RULES,
  x: X_RULES,
  mastodon: MASTODON_RULES,
  threads: THREADS_RULES,
  telegram: TELEGRAM_RULES,
  discord: DISCORD_RULES,
  // The test network keeps the limit every post had before a social account could be connected.
  test: {
    name: 'Test network',
    text: { max: 280, count: 'code-points' },
    linkPreview: 'none',
    check: 'exact',
    signIn: 'none',
    renewal: 'builtiz',
    color: null,
    readOn: '2026-11-22',
  },
};

export function isNetwork(value: unknown): value is Network {
  return typeof value === 'string' && (NETWORKS as readonly string[]).includes(value);
}

let segmenter: Intl.Segmenter | undefined;

/** Characters as a person sees them: one family emoji is one. */
export function countSeen(text: string): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let total = 0;
  for (const _ of segmenter.segment(text)) total += 1;
  return total;
}

/** Code points, as the database counts them: never fewer than a person sees. */
export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

/** How many characters a text has, counted the way the network counts them. */
export function countText(network: PostNetwork, text: string): number {
  const count = RULES[network].text.count;
  if (count === 'code-points') return countCodePoints(text);
  if (count === 'seen') return countSeen(text);
  return count(text);
}

const encoder = new TextEncoder();

/**
 * The most characters one social account takes: its own limit where the network sets one per account (a Mastodon
 * server's, X Premium's), else the network's. `textMax` is the account's, as stored at connect; null or left out
 * means the network's.
 */
export function textMaxOf(network: PostNetwork, textMax?: number | null): number {
  return textMax ?? RULES[network].text.max;
}

/** How many links past the network's most a text holds (Threads takes 5 different ones); 0 when it fits. */
export function linksOver(network: PostNetwork, text: string): number {
  const links = RULES[network].links;
  return links ? Math.max(0, links.count(text) - links.max) : 0;
}

/**
 * How far a text is over the limit, in characters; 0 when it fits. `textMax`: the account's own limit, where it
 * has one. A text within the character limit but over the byte limit (long runs of joined emoji) answers at least 1.
 */
export function overLimit(network: PostNetwork, text: string, textMax?: number | null): number {
  const { maxBytes } = RULES[network].text;
  const over = countText(network, text) - textMaxOf(network, textMax);
  if (over > 0) return over;
  if (maxBytes !== undefined && encoder.encode(text).length > maxBytes) return 1;
  return 0;
}
