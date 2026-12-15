/**
 * Bold and italic in a person's words, written as Discord writes them: `**bold**` and `*italic*` (Register 13 Dec,
 * 51). The marks are plain characters in the saved words. Discord reads them itself; Telegram is sent the words
 * without them, with the places of bold and italic as its `entities`, so nothing needs escaping. Only words a person
 * has formatted (the Bold or Italic button, `formatted` on the row) are read this way: elsewhere every star posts as
 * typed.
 *
 * The reading follows Discord's: a mark opens before a character that is not a space and closes after one, never
 * across a new line; a star with no partner stays a star; `\*` is a star. Browser-safe: the editor uses it to show
 * the marks, the Preview to hide them, and the Telegram connector to send them.
 */

export type MarkKind = 'bold' | 'italic';

/** A place in the words without marks, in UTF-16 units, as Telegram counts `offset` and `length`. */
export interface MarkEntity {
  type: MarkKind;
  offset: number;
  length: number;
}

/** A stretch of the words as typed: `end` not included. */
export interface MarkRange {
  start: number;
  end: number;
}

export interface ReadMarks {
  /** The words as a reader sees them: no marks, `\*` as `*`. */
  text: string;
  /** Bold and italic in `text`, outer before inner. */
  entities: MarkEntity[];
  /** Where each mark's stars are in the words as typed (the editor shows them grey). */
  marks: MarkRange[];
  /** Stretches of the words as typed between marks that are bold, italic or both. */
  runs: Array<MarkRange & { bold: boolean; italic: boolean }>;
}

interface Pair {
  kind: MarkKind;
  /** The stars that open and close it, in the words as typed. */
  open: MarkRange;
  close: MarkRange;
  /** Order of opening, so marks opened together nest the same way every time. */
  order: number;
}

const SIZE: Record<MarkKind, number> = { bold: 2, italic: 1 };
const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

/** Finds the pairs of marks and the escaped stars, by Discord's rules. */
function pairsOf(source: string): { pairs: Pair[]; escapes: Set<number> } {
  const pairs: Pair[] = [];
  const escapes = new Set<number>();
  let open: Array<{ kind: MarkKind; at: MarkRange; order: number }> = [];
  let order = 0;
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === '\\' && source[index + 1] === '*') {
      escapes.add(index);
      index += 2;
      continue;
    }
    if (char === '\n') {
      // A mark never runs across a new line: what is open stays as typed.
      open = [];
      index += 1;
      continue;
    }
    if (char !== '*') {
      index += 1;
      continue;
    }
    const runStart = index;
    while (source[index] === '*') index += 1;
    const runEnd = index;
    let left = runEnd - runStart;
    let at = runStart;
    const closable = runStart > 0 && !isSpace(source[runStart - 1]);
    const openable = !isSpace(source[runEnd]);
    const close = (kind: MarkKind): boolean => {
      const size = SIZE[kind];
      if (left < size) return false;
      let found = -1;
      for (let i = open.length - 1; i >= 0; i -= 1) if (open[i]!.kind === kind) {
        found = i;
        break;
      }
      if (found < 0) return false;
      const opener = open[found]!;
      // An empty pair (`****`) is not a mark.
      if (opener.at.end >= at) return false;
      pairs.push({ kind, open: opener.at, close: { start: at, end: at + size }, order: opener.order });
      // Marks opened inside it and not closed stay as typed.
      open = open.slice(0, found);
      at += size;
      left -= size;
      return true;
    };
    if (closable) {
      for (;;) {
        const bold = open.findLastIndex((item) => item.kind === 'bold');
        const italic = open.findLastIndex((item) => item.kind === 'italic');
        if (left >= 3 && bold >= 0 && italic >= 0) {
          // Both close here: the inner one first.
          if (italic > bold) {
            if (!close('italic') || !close('bold')) break;
          } else if (!close('bold') || !close('italic')) break;
          continue;
        }
        if (left >= 2 && bold >= 0 && close('bold')) continue;
        if (left >= 1 && italic >= 0 && close('italic')) continue;
        break;
      }
    }
    if (left > 0 && openable) {
      // Extra stars before the marks stay as typed.
      if (left > 3) {
        at += left - 3;
        left = 3;
      }
      if (left >= 2) {
        open.push({ kind: 'bold', at: { start: at, end: at + 2 }, order: order++ });
        at += 2;
        left -= 2;
      }
      if (left === 1) open.push({ kind: 'italic', at: { start: at, end: at + 1 }, order: order++ });
    }
  }
  return { pairs, escapes };
}

/** Reads the marks in `source`: the words without them, bold and italic as Telegram's entities, and where they sit. */
export function readMarks(source: string): ReadMarks {
  const { pairs, escapes } = pairsOf(source);
  const hidden = new Set<number>();
  for (const pair of pairs) {
    for (let i = pair.open.start; i < pair.open.end; i += 1) hidden.add(i);
    for (let i = pair.close.start; i < pair.close.end; i += 1) hidden.add(i);
  }
  // Where each place in the words as typed lands in the words without marks.
  const outAt: number[] = new Array<number>(source.length + 1);
  let text = '';
  for (let i = 0; i < source.length; i += 1) {
    outAt[i] = text.length;
    if (hidden.has(i)) continue;
    if (escapes.has(i)) continue; // The backslash; its star follows.
    text += source[i];
  }
  outAt[source.length] = text.length;

  const entities = [...pairs]
    .map((pair) => ({ pair, offset: outAt[pair.open.end]!, length: outAt[pair.close.start]! - outAt[pair.open.end]! }))
    .sort((a, b) => a.offset - b.offset || b.length - a.length || a.pair.order - b.pair.order)
    .map(({ pair, offset, length }) => ({ type: pair.kind, offset, length }));

  const marks = pairs.flatMap((pair) => [pair.open, pair.close]).sort((a, b) => a.start - b.start);
  const runs: ReadMarks['runs'] = [];
  const edges = [0, ...marks.flatMap((mark) => [mark.start, mark.end]), source.length];
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const start = edges[i]!;
    const end = edges[i + 1]!;
    if (end <= start) continue;
    const inside = (kind: MarkKind) => pairs.some((pair) => pair.kind === kind && pair.open.end <= start && end <= pair.close.start);
    const bold = inside('bold');
    const italic = inside('italic');
    if (bold || italic) runs.push({ start, end, bold, italic });
  }
  return { text, entities, marks, runs };
}

/** The words as a reader sees them: without marks where the person formatted them, else exactly as typed. */
export function wordsWithoutMarks(source: string, formatted: boolean): string {
  return formatted ? readMarks(source).text : source;
}

/** What Telegram is sent: formatted words without marks plus their entities; any other words as typed, with none. */
export function telegramEntities(source: string, formatted: boolean): { text: string; entities: MarkEntity[] } {
  if (!formatted) return { text: source, entities: [] };
  const { text, entities } = readMarks(source);
  return { text, entities };
}

/**
 * What the Bold or Italic button does to the words and the selection (`start` to `end`, UTF-16 places). Inside a mark
 * of that kind, it takes the mark away; otherwise it wraps the selection, with spaces at its edges left outside, or
 * the word at the cursor when nothing is chosen, or puts an empty pair at the cursor to type into. Each line of a
 * choice is wrapped on its own; just outside marked words, the cursor goes back inside them.
 */
export function toggleMark(source: string, start: number, end: number, kind: MarkKind): { text: string; start: number; end: number } {
  const size = SIZE[kind];
  const marker = '*'.repeat(size);
  // Empty marks of this kind at the cursor, just made: pressed again, they go.
  if (start === end && source.slice(start - size, start) === marker && source.slice(start, start + size) === marker && source[start - size - 1] !== '*' && source[start + size] !== '*') {
    return { text: source.slice(0, start - size) + source.slice(start + size), start: start - size, end: start - size };
  }
  const { pairs } = pairsOf(source);
  const ofKind = pairs.filter((pair) => pair.kind === kind);
  // Just outside marked words with nothing chosen: back inside them, never a second pair against the first.
  if (start === end) {
    const after = ofKind.find((pair) => pair.close.end === start);
    if (after) return { text: source, start: after.close.start, end: after.close.start };
    const before = ofKind.find((pair) => pair.open.start === start);
    if (before) return { text: source, start: before.open.end, end: before.open.end };
  }
  // The marked words chosen with their marks: the marks go.
  const whole = ofKind.find((pair) => pair.open.start === start && pair.close.end === end);
  if (whole) {
    const text = source.slice(0, whole.open.start) + source.slice(whole.open.end, whole.close.start) + source.slice(whole.close.end);
    return { text, start, end: end - 2 * size };
  }
  const around = pairs
    .filter((pair) => pair.kind === kind && pair.open.end <= start && end <= pair.close.start)
    .sort((a, b) => b.open.end - a.open.end)[0];
  if (around) {
    // At the end of marked words with nothing chosen: step out, so the words typed next are plain.
    if (start === end && start === around.close.start && around.close.start > around.open.end) return { text: source, start: around.close.end, end: around.close.end };
    const text = source.slice(0, around.open.start) + source.slice(around.open.end, around.close.start) + source.slice(around.close.end);
    return { text, start: start - size, end: end - size };
  }
  let from = start;
  let to = end;
  if (from === to) {
    const inWord = (char: string | undefined) => char !== undefined && !/\s/.test(char) && char !== '*';
    while (inWord(source[from - 1])) from -= 1;
    while (inWord(source[to])) to += 1;
  } else {
    while (from < to && /\s/.test(source[from]!)) from += 1;
    while (to > from && /\s/.test(source[to - 1]!)) to -= 1;
  }
  if (source.slice(from, to).includes('\n')) {
    // A mark ends at a new line: each line with words gets marks of its own.
    const lines = source
      .slice(from, to)
      .split('\n')
      .map((line) => {
        const words = line.trim();
        if (!words) return line;
        const lead = line.length - line.trimStart().length;
        return line.slice(0, lead) + marker + words + marker + line.slice(lead + words.length);
      })
      .join('\n');
    return { text: source.slice(0, from) + lines + source.slice(to), start: from + size, end: from + lines.length - size };
  }
  const text = source.slice(0, from) + marker + source.slice(from, to) + marker + source.slice(to);
  if (start === end) return { text, start: start + size, end: end + size };
  return { text, start: from + size, end: to + size };
}
