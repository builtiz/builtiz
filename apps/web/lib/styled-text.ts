import { readMarks, type MarkEntity } from '@builtiz/connectors/rules';
import { markedParts, type TextPart } from './posted-text';

/** A piece of words as a network shows them: a link or hashtag mark, and bold or italic. */
export interface StyledPart extends TextPart {
  bold: boolean;
  italic: boolean;
}

/** Words cut into pieces by their link and hashtag marks and by bold and italic (`entities`, places in `text`). */
export function styledParts(text: string, entities: readonly MarkEntity[]): StyledPart[] {
  const out: StyledPart[] = [];
  const edges = new Set<number>();
  for (const entity of entities) {
    edges.add(entity.offset);
    edges.add(entity.offset + entity.length);
  }
  const has = (type: MarkEntity['type'], at: number) => entities.some((entity) => entity.type === type && at >= entity.offset && at < entity.offset + entity.length);
  let at = 0;
  for (const part of markedParts(text)) {
    const end = at + part.text.length;
    const cuts = [at, ...[...edges].filter((edge) => edge > at && edge < end).sort((a, b) => a - b), end];
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const piece = text.slice(cuts[i], cuts[i + 1]);
      if (piece) out.push({ text: piece, mark: part.mark, bold: has('bold', cuts[i]!), italic: has('italic', cuts[i]!) });
    }
    at = end;
  }
  return out;
}

/** What Telegram shows: formatted words without their marks, with bold and italic; others as typed. */
export function telegramShown(words: string, formatted: boolean): { text: string; entities: MarkEntity[] } {
  return formatted ? readMarks(words) : { text: words, entities: [] };
}
