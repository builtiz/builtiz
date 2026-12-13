import { describe, expect, it } from 'vitest';
import { EMOJI_DATA_URL, keptSkinTone, skinToneKey, withEmoji } from './emoji';

describe('the emoji button', () => {
  it('reads its list from this app, never another site', () => {
    expect(EMOJI_DATA_URL.startsWith('/')).toBe(true);
    expect(EMOJI_DATA_URL.startsWith('//')).toBe(false);
  });

  it('keeps a skin tone per account, and reads anything else as none', () => {
    expect(skinToneKey('acc_1')).toBe('builtiz:emoji-skin-tone:acc_1');
    expect(keptSkinTone('medium-dark')).toBe('medium-dark');
    expect(keptSkinTone('purple')).toBe('none');
    expect(keptSkinTone(null)).toBe('none');
  });

  it('puts an emoji in at the cursor, over a selection, and never outside the words', () => {
    expect(withEmoji('Hello world', '🎉', 5)).toEqual({ text: 'Hello🎉 world', cursor: 7 });
    expect(withEmoji('Hello world', '🎉', 6, 11)).toEqual({ text: 'Hello 🎉', cursor: 8 });
    expect(withEmoji('Hi', '🎉', 99)).toEqual({ text: 'Hi🎉', cursor: 4 });
    expect(withEmoji('', '🎉', -3)).toEqual({ text: '🎉', cursor: 2 });
  });
});
