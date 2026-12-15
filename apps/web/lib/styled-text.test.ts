import { describe, expect, it } from 'vitest';
import { readMarks } from '@builtiz/connectors/rules';
import { styledParts, telegramShown } from './styled-text';

describe('words as Telegram and Discord show them', () => {
  it('cuts the words by links, hashtags, bold and italic', () => {
    const { text, entities } = readMarks('**Big** news #ship *now*');
    expect(styledParts(text, entities)).toEqual([
      { text: 'Big', mark: null, bold: true, italic: false },
      { text: ' news ', mark: null, bold: false, italic: false },
      { text: '#ship', mark: 'hashtag', bold: false, italic: false },
      { text: ' ', mark: null, bold: false, italic: false },
      { text: 'now', mark: null, bold: false, italic: true },
    ]);
  });

  it('a bold link stays one link, bold', () => {
    const { text, entities } = readMarks('see **https://builtiz.com** now');
    expect(styledParts(text, entities)).toContainEqual({ text: 'https://builtiz.com', mark: 'link', bold: true, italic: false });
  });

  it('Telegram shows the marks as typed in words never formatted', () => {
    expect(telegramShown('**a**', false)).toEqual({ text: '**a**', entities: [] });
    expect(telegramShown('**a**', true).text).toBe('a');
  });
});
