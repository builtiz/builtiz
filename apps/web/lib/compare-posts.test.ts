import type { PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { comparisonOptions, countValues, replySummary } from './compare-posts';

const at = '2026-01-01T00:00:00Z';
function post(id: string, account: string, postedAt = at): PostSummary {
  return {
    id, draftId: id, title: '', excerpt: '', postedAt, network: 'bluesky', state: 'posted', publishAt: at,
    socialAccount: { id: account, network: 'bluesky', handle: 'test.example', name: '', state: 'connected' },
    url: null, problem: null, changed: false, scheduledBy: null,
  };
}

describe('comparing two posts', () => {
  const first = post('one', 'a');
  const second = post('two', 'a', '2026-01-02T00:00:00Z');
  it('needs two different confirmed deliveries for the same known account and network', () => {
    const other = post('three', 'b');
    expect(comparisonOptions([first, first, other, { ...second, socialAccount: null },
      { ...second, network: 'mastodon' }, { ...second, state: 'scheduled' }], 'bluesky')).toEqual([]);
    expect(comparisonOptions([first, other, second], 'bluesky')).toEqual([second, first]);
  });
  it('does not compare accounts by handle or offer another account without a pair', () => {
    const others = [post('a', 'b'), post('b', 'b')];
    expect(comparisonOptions([first, ...others], 'bluesky')).toEqual(others);
  });
  it('describes only measured differences in replies', () => {
    expect(replySummary(0, null)).toBe('');
    expect(replySummary(null, 1)).toBe('');
    expect(replySummary(0, 0)).toBe('Neither post has replies yet.');
    expect(replySummary(5, 5)).toBe('Both posts have the same number of replies.');
    expect(replySummary(1, 0)).toBe('The first post has 1 more reply.');
    expect(replySummary(8, 21)).toBe('The second post has 13 more replies.');
  });
  it('keeps measured zero apart from missing counts and keeps the network definitions', () => {
    expect(countValues('bluesky', { status: 'available', likes: 0, replies: null, reposts: 2, quotes: 5 })).toEqual([0, null, 2, 5]);
    const response = { status: 'available', network: 'mastodon', favourites: null, replies: 0, boosts: 3, acceptedQuotes: 1 } as const;
    expect(countValues('mastodon', response)).toEqual([null, 0, 3, 1]);
    expect(countValues('bluesky', response)).toBeNull();
    expect(countValues('mastodon', { status: 'unavailable' })).toBeNull();
  });
});
