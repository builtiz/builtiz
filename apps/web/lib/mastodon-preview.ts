/**
 * How Mastodon draws a post, read from its web client (stable-4.5): the rules the preview
 * (components/previews/mastodon.tsx) only shows. Plain code with tests (mastodon-preview.test.ts).
 */

import { countText } from '@builtiz/connectors/rules';

/** A link as Mastodon shows it: no scheme, and "…" after 30 characters. */
export function shownLink(link: string): string {
  const rest = link.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  return rest.length > 30 ? `${rest.slice(0, 30)}…` : rest;
}

/** Mastodon makes one paragraph gap of any run of blank lines, and shows none before or after the words. */
export function shownSpacing(words: string): string {
  return words.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

/**
 * The two lines above the words: the person's name, else their bare username, as Mastodon falls back; then their
 * full address, as other servers and the post's own page show it (their own server's feed shows `@name` only).
 */
export function mastodonHeader(account: { handle: string; name?: string } | null | undefined): { name: string; address: string | null } {
  if (!account) return { name: 'Mastodon', address: null };
  const username = account.handle.split('@')[0] ?? '';
  return { name: account.name?.trim() || username || 'Mastodon', address: account.handle ? `@${account.handle}` : null };
}

/** The words that fit the limit and the words past it, by Mastodon's own count. */
export function splitAtLimit(words: string, max: number): { shown: string; cut: string | null } {
  if (countText('mastodon', words) <= max) return { shown: words, cut: null };
  const graphemes = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(words), (part) => part.segment);
  // The longest start that fits: the count only grows as characters are added.
  let low = 0;
  let high = graphemes.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (countText('mastodon', graphemes.slice(0, middle).join('')) <= max) low = middle;
    else high = middle - 1;
  }
  return { shown: graphemes.slice(0, low).join(''), cut: graphemes.slice(low).join('') };
}
