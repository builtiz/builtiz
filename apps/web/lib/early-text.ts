/**
 * Text typed before the editor's code has arrived. Until then the text is a plain text box (in the server's
 * page, and while the editor's code loads), so a person who clicks and types at once keeps every key.
 *
 * A box the server drew is read once the page's code runs: only text that differs from what the server drew
 * was typed by the person, so a draft's own text is never replaced by an empty box.
 */
export function typedBeforeCode(box: { value: string; defaultValue: string } | null): string | null {
  if (!box || box.value === box.defaultValue) return null;
  return box.value;
}

/** Where the cursor goes when the editor takes over from the box: after the last character, so typing carries on. */
export function caretAtEnd(text: string): { start: number; end: number } {
  return { start: text.length, end: text.length };
}
