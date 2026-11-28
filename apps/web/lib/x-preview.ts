/**
 * How X draws a post in its feed: the rules the preview (components/previews/x.tsx) only shows. Plain code with tests
 * (x-preview.test.ts). Links are the ones X's own count finds (`RULES.x.text.count.links`), so what shows as a link is
 * what counts 23 and spends the link allowance, `README.md` and `builtiz.com` included.
 */

import { RULES } from '@builtiz/connectors/rules';

export interface XPart {
  text: string;
  mark: 'link' | 'mention' | 'hashtag' | 'cashtag' | null;
}

// X links an @name of up to 15 letters, digits or _, not inside an email; a #tag holding a letter; a $ and up to 6 letters.
const MARKS = /(?<![A-Za-z0-9_!#$%&*@＠])[@＠][A-Za-z0-9_]{1,15}(?![@＠A-Za-z0-9_])|(?<![\p{L}\p{N}_&])[#＃][\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*|(?<![\p{L}\p{N}_$])\$[A-Za-z]{1,6}(?:[._][A-Za-z]{1,2})?(?![\p{L}\p{N}])/gu;

function markOf(text: string): XPart['mark'] {
  if (text.startsWith('$')) return 'cashtag';
  return text.startsWith('#') || text.startsWith('＃') ? 'hashtag' : 'mention';
}

/** Plain words, an @name, a #tag or a $tag outside links. */
function marked(text: string): XPart[] {
  const parts: XPart[] = [];
  let from = 0;
  for (const match of text.matchAll(MARKS)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), mark: null });
    parts.push({ text: match[0], mark: markOf(match[0]) });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), mark: null });
  return parts;
}

/** A post's words in pieces, each link, @name, #tag and $tag marked as X marks it. */
export function xParts(text: string): XPart[] {
  const parts: XPart[] = [];
  let from = 0;
  const count = RULES.x.text.count;
  for (const { start, end } of (typeof count === 'function' ? count.links?.(text) : undefined) ?? []) {
    parts.push(...marked(text.slice(from, start)));
    parts.push({ text: text.slice(start, end), mark: 'link' });
    from = end;
  }
  parts.push(...marked(text.slice(from)));
  return parts;
}

/** A link as X shows it in a post: without `https://` or `www.`, cut after 25 characters. */
export function xShownLink(link: string): string {
  const bare = link.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  return bare.length > 25 ? `${bare.slice(0, 25)}…` : bare;
}

/** The line above the words: the name, then the @name; with no name, the @name once. */
export function xHeader(account: { name?: string | null; handle: string } | null | undefined): { name: string; handle: string | null } {
  const handle = account?.handle ? `@${account.handle}` : null;
  const name = account?.name?.trim();
  if (name) return { name, handle };
  return { name: handle ?? 'X', handle: null };
}
