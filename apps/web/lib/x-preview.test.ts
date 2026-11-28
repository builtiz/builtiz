import { describe, expect, it } from 'vitest';
import { xHeader, xParts, xShownLink } from './x-preview';

describe('the X preview', () => {
  it('shows a link without its scheme or www, cut after 25 characters', () => {
    expect(xShownLink('https://example.com/a')).toBe('example.com/a');
    expect(xShownLink('https://www.example.com/a')).toBe('example.com/a');
    expect(xShownLink('https://builtiz.com/changelog/connect-x-and-more')).toBe('builtiz.com/changelog/con…');
  });

  it('marks what X counts as a link, not only links with https://, and @names and #tags', () => {
    expect(xParts('see builtiz.com and README.md, @maya_b #ship $AAPL')).toEqual([
      { text: 'see ', mark: null },
      { text: 'builtiz.com', mark: 'link' },
      { text: ' and ', mark: null },
      { text: 'README.md', mark: 'link' },
      { text: ', ', mark: null },
      { text: '@maya_b', mark: 'mention' },
      { text: ' ', mark: null },
      { text: '#ship', mark: 'hashtag' },
      { text: ' ', mark: null },
      { text: '$AAPL', mark: 'cashtag' },
    ]);
    // An email is not a mention, and its domain is not a link.
    expect(xParts('mail maya@example.com')).toEqual([{ text: 'mail maya@example.com', mark: null }]);
    expect(xParts('')).toEqual([]);
  });

  it('shows the name, else the @name alone, and never the @name twice', () => {
    expect(xHeader({ name: 'Maya Chen', handle: 'maya' })).toEqual({ name: 'Maya Chen', handle: '@maya' });
    expect(xHeader({ name: ' ', handle: 'maya' })).toEqual({ name: '@maya', handle: null });
    expect(xHeader({ name: 'Paperkite', handle: '' })).toEqual({ name: 'Paperkite', handle: null });
    expect(xHeader(null)).toEqual({ name: 'X', handle: null });
  });
});
