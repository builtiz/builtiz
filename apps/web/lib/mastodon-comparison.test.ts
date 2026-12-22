import { describe, expect, it } from 'vitest';
import { blueskyComparisonCount, mastodonComparisonCount } from './mastodon-comparison';

describe('counting two versions in the Mastodon tool', () => {
  const lastRead = { server: 'mastodon.example', maxCharacters: 503 };

  it('counts Bluesky graphemes and full links', () => {
    const family = '👩‍👩‍👧‍👦';
    expect(blueskyComparisonCount(family + 'a'.repeat(299))).toEqual({ words: '300 of 300 characters.', over: false });
    expect(blueskyComparisonCount(family + 'a'.repeat(300))).toEqual({ words: '301 of 300 characters. Cut 1 character.', over: true });

    const link = 'https://example.com/one';
    expect(blueskyComparisonCount(link).words).toBe(`${link.length} of 300 characters.`);
    expect(mastodonComparisonCount(link, lastRead, null, 'found').check?.words).toBe('23 of 503 characters. It fits on mastodon.example.');
  });

  it('warns when Bluesky would reject a short-looking text for its byte size', () => {
    expect(blueskyComparisonCount('👩‍👩‍👧‍👦'.repeat(121))).toMatchObject({
      words: expect.stringContaining('121 of 300 characters. This is too long for Bluesky.'),
      over: true,
    });
  });

  it('keeps an unstated fallback tied to its server after the next lookup fails', () => {
    const fallback = { server: 'legacy.example', maxCharacters: 500, stated: false };
    expect(mastodonComparisonCount('hi', null, fallback, 'failed')).toEqual({
      check: { words: '2 of 500 characters. It fits on legacy.example.', over: false },
      previous: fallback,
    });
  });

  it('identifies the last measured server after failure and uses a fresh result after retry', () => {
    expect(mastodonComparisonCount('hi', null, lastRead, 'looking')).toMatchObject({ previous: null });
    for (const state of ['failed', 'refused', 'empty'] as const) {
      expect(mastodonComparisonCount('hi', null, lastRead, state)).toEqual({
        check: { words: '2 of 503 characters. It fits on mastodon.example.', over: false },
        previous: lastRead,
      });
    }
    expect(mastodonComparisonCount('hi', { server: 'other.example', maxCharacters: 800 }, lastRead, 'found')).toEqual({
      check: { words: '2 of 800 characters. It fits on other.example.', over: false },
      previous: null,
    });
  });
});
