import { describe, expect, it } from 'vitest';
import { markedParts } from './posted-text';

describe('markedParts', () => {
  it('marks hashtags and links, keeps every other character, and does not mark punctuation after a link', () => {
    const text = 'Hello #buildinpublic and https://vercel.com, café #tést.\nSecond line';
    const parts = markedParts(text);
    expect(parts.map((part) => part.text).join('')).toBe(text);
    expect(parts.filter((part) => part.mark).map((part) => [part.text, part.mark])).toEqual([
      ['#buildinpublic', 'hashtag'],
      ['https://vercel.com', 'link'],
      ['#tést', 'hashtag'],
    ]);
  });

  it('gives one plain piece for plain text, and none for empty text', () => {
    expect(markedParts('Just words')).toEqual([{ text: 'Just words', mark: null }]);
    expect(markedParts('')).toEqual([]);
  });
});
