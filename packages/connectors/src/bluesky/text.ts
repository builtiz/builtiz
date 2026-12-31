/**
 * Bluesky marks nothing in a post by itself: the sender says where each link,
 * mention and hashtag is, by its position in bytes. This file finds them. The
 * rules follow what Bluesky's own app marks, written fresh from its behavior.
 */

export interface Span {
  /** Where it starts and ends in the text's UTF-8 bytes; the end is not included. */
  byteStart: number;
  byteEnd: number;
}
export type Mark = (Span & { kind: 'link'; uri: string }) | (Span & { kind: 'mention'; handle: string }) | (Span & { kind: 'tag'; tag: string });

/** Endings a bare address (no `https://`) may have. A short list on purpose: `node.js` and `main.ts` are not links. */
const ENDINGS = new Set(
  'com org net io dev app co ai me sh xyz social blog tech so to fm tv gg in uk us de fr ca au jp nl es it br eu ch se no info page site online store cloud tools run build design news email club live world edu gov'.split(' '),
);

const bytesBefore = (text: string, index: number) => Buffer.byteLength(text.slice(0, index), 'utf8');

function span(text: string, start: number, end: number): Span {
  return { byteStart: bytesBefore(text, start), byteEnd: bytesBefore(text, end) };
}

// Punctuation at the end of an address, a handle and a hashtag, all of it at once.
const ADDRESS_TAIL = /(?<![.,;:!?])[.,;:!?]+$/;
const HANDLE_TAIL = /(?<![.-])[.-]+$/;
const TAG_TAIL = /(?<!\p{P})\p{P}+$/u;

/** Cuts punctuation that ends a sentence, not an address: one trailing mark, and a `)` with no `(` before it. */
function trimAddress(value: string): string {
  let out = value.replace(ADDRESS_TAIL, '');
  if (out.endsWith(')') && !out.includes('(')) out = out.slice(0, -1).replace(ADDRESS_TAIL, '');
  return out;
}

export function findMarks(text: string): Mark[] {
  const marks: Mark[] = [];
  const taken: Array<[number, number]> = [];
  const free = (start: number, end: number) => taken.every(([s, e]) => end <= s || start >= e);
  const take = (start: number, end: number) => taken.push([start, end]);

  // Links: an address with http or https, or a bare name with a known ending.
  const link = /(^|[\s(])((https?:\/\/\S+)|((?:[a-z0-9][a-z0-9-]*\.)+([a-z]{2,})(?:[/?#]\S*)?))/giu;
  for (const match of text.matchAll(link)) {
    const raw = match[2]!;
    const bare = !match[3];
    if (bare && !ENDINGS.has(match[5]!.toLowerCase())) continue;
    const shown = trimAddress(raw);
    if (!shown) continue;
    const start = match.index + match[1]!.length;
    // An address after an @ is a mention's handle, not a link.
    if (bare && text[start - 1] === '@') continue;
    let uri: string;
    try {
      uri = new URL(bare ? `https://${shown}` : shown).toString();
    } catch {
      continue;
    }
    take(start, start + shown.length);
    marks.push({ kind: 'link', uri, ...span(text, start, start + shown.length) });
  }

  // Mentions: @ and a handle, which always has a dot.
  const mention = /(^|[\s(])@([a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*)/giu;
  for (const match of text.matchAll(mention)) {
    const handle = match[2]!.replace(HANDLE_TAIL, '');
    if (!handle.includes('.')) continue;
    const start = match.index + match[1]!.length;
    const end = start + 1 + handle.length;
    if (!free(start, end)) continue;
    take(start, end);
    marks.push({ kind: 'mention', handle: handle.toLowerCase(), ...span(text, start, end) });
  }

  // Hashtags: # and a word that is not only digits, at most 64 characters.
  const tag = /(^|\s)[#＃]([^\s#＃]+)/gu;
  for (const match of text.matchAll(tag)) {
    const word = match[2]!.replace(TAG_TAIL, '');
    if (!word || /^\d+$/.test(word) || Array.from(word).length > 64) continue;
    const start = match.index + match[1]!.length;
    const end = start + 1 + word.length;
    if (!free(start, end)) continue;
    take(start, end);
    marks.push({ kind: 'tag', tag: word, ...span(text, start, end) });
  }

  return marks.sort((a, b) => a.byteStart - b.byteStart);
}
