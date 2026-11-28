import { describe, expect, it } from 'vitest';
import { mastodonHeader, shownLink, shownSpacing, splitAtLimit } from './mastodon-preview';

describe('the Mastodon preview', () => {
  it('shows a link without its scheme, cut after 30 characters', () => {
    expect(shownLink('https://example.com/a')).toBe('example.com/a');
    expect(shownLink('https://www.example.com/a')).toBe('example.com/a');
    expect(shownLink('https://example.com/blog/2026/11/the-very-long-path')).toBe('example.com/blog/2026/11/the-v…');
  });

  it('keeps one blank line where a person typed several, as Mastodon makes one paragraph gap of them', () => {
    expect(shownSpacing('one\n\n\n\ntwo')).toBe('one\n\ntwo');
    expect(shownSpacing('one\ntwo\n\nthree')).toBe('one\ntwo\n\nthree');
    expect(shownSpacing('\n\none\n\n')).toBe('one');
  });

  it('names the person as Mastodon does: their name, else their bare username, then their address', () => {
    expect(mastodonHeader({ handle: 'maya@mastodon.social', name: 'Maya' })).toEqual({ name: 'Maya', address: '@maya@mastodon.social' });
    expect(mastodonHeader({ handle: 'maya@mastodon.social', name: '  ' })).toEqual({ name: 'maya', address: '@maya@mastodon.social' });
    // Before an account is chosen: the network's name once, nothing made up under it.
    expect(mastodonHeader(undefined)).toEqual({ name: 'Mastodon', address: null });
  });

  it('finds the words past the limit by Mastodon\'s count, a link counted 23', () => {
    const link = `https://example.com/${'a'.repeat(80)}`;
    expect(splitAtLimit(`${link} hi`, 30)).toEqual({ shown: `${link} hi`, cut: null });
    expect(splitAtLimit(`${link} hello there`, 30)).toEqual({ shown: `${link} hello `, cut: 'there' });
  });
});
