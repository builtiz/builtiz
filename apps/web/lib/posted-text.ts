/**
 * A post's words cut into plain pieces and marked ones (a #hashtag, a link), so the Posted view can colour them the way
 * the editor did while the post was written, and the post does not change look when it goes out.
 */
export interface TextPart {
  text: string;
  mark: 'hashtag' | 'link' | null;
}

const MARKED = /(#[\p{L}\p{N}_]+|https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"])/gu;

export function markedParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const match of text.matchAll(MARKED)) {
    const at = match.index ?? 0;
    if (at > from) parts.push({ text: text.slice(from, at), mark: null });
    parts.push({ text: match[0], mark: match[0].startsWith('#') ? 'hashtag' : 'link' });
    from = at + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), mark: null });
  return parts;
}
