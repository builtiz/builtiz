import { describe, expect, it } from 'vitest';
import { leftOutSentence, placesToCheck, usesWords } from './schedule-checks';

describe('the check before Schedule', () => {
  it('asks only about connected accounts on a network that counts, with the words each would post', () => {
    const chosen = [
      { id: 'x1', network: 'x' as const, state: 'connected' },
      { id: 'b1', network: 'bluesky' as const, state: 'connected' },
      { id: 'm1', network: 'mastodon' as const, state: 'needs_reconnecting' },
    ];
    expect(placesToCheck(chosen, ['x', 'mastodon'], (network) => `words for ${network}`)).toEqual([{ socialAccountId: 'x1', text: 'words for x' }]);
    expect(placesToCheck(chosen, [], () => '')).toEqual([]);
  });

  it('says why an account is left out, with the fix, and what a post uses of the allowance', () => {
    expect(leftOutSentence('x', { problem: 'allowance_used', until: null })).toBe("This month's X link posts are used, so this will not post there. Take the link out, or schedule it for next month.");
    expect(leftOutSentence('x', { problem: 'daily_cap', until: '2026-11-27T00:00:00.000Z' })).toBe('This X account has no posts left for that day, so this will not post there. Choose another day.');
    expect(usesWords({ kind: 'link_posts', used: 1, of: 25 })).toBe('Uses 1 of your 25 link posts this month.');
  });
});
