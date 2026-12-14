/**
 * The emoji button's plain rules (emoji.test.ts). The picker itself is `frimousse`, loaded on the first press; its
 * list of emoji is served by Builtiz (`/emojibase`), so choosing an emoji tells no other site.
 */

/** Where the picker reads its list: this app's own files (public/emojibase), never another site's. */
export const EMOJI_DATA_URL = '/emojibase';

export const SKIN_TONES = ['none', 'light', 'medium-light', 'medium', 'medium-dark', 'dark'] as const;
export type SkinTone = (typeof SKIN_TONES)[number];

/** The skin tone an account chose last is kept in this browser under this name. */
export const skinToneKey = (account: string) => `builtiz:emoji-skin-tone:${account}`;

/** A kept skin tone as the picker takes it; anything else reads as none. */
export function keptSkinTone(value: string | null): SkinTone {
  return (SKIN_TONES as readonly string[]).includes(value ?? '') ? (value as SkinTone) : 'none';
}

/** The words with an emoji put in at a place (a plain text box; the editor has its own way). The cursor goes after it. */
export function withEmoji(text: string, emoji: string, start: number, end: number = start): { text: string; cursor: number } {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return { text: text.slice(0, from) + emoji + text.slice(to), cursor: from + emoji.length };
}
