/**
 * LinkedIn reads a post's text in its own "little text" format, where some
 * characters mean something (a mention, a hashtag, a template). Read 23 Nov 2026
 * from LinkedIn's Posts API documentation: each of these must be written with a
 * backslash before it to appear as itself.
 */
const RESERVED = new Set(['|', '{', '}', '@', '[', ']', '(', ')', '<', '>', '#', '\\', '*', '_', '~']);

const escape = (text: string): string => Array.from(text, (ch) => (RESERVED.has(ch) ? `\\${ch}` : ch)).join('');

/** A hashtag: `#` at the start or after a space, then letters, digits or `_`. A `#` inside a link is not one. */
const HASHTAG = /(^|\s)#([\p{L}\p{N}_]+)/gu;

/**
 * The text as LinkedIn should show it: every reserved character as itself, and
 * each hashtag as a LinkedIn hashtag, so it is a link there as it is in
 * LinkedIn's own composer. Nothing else changes.
 */
export function toLittleText(text: string): string {
  let out = '';
  let from = 0;
  for (const match of text.matchAll(HASHTAG)) {
    const start = match.index + match[1]!.length;
    out += escape(text.slice(from, start));
    out += `{hashtag|\\#|${escape(match[2]!)}}`;
    from = start + 1 + match[2]!.length;
  }
  return out + escape(text.slice(from));
}
