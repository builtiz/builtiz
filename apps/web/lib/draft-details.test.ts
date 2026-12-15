import { describe, expect, it } from 'vitest';
import { detailsChange, sameDetails } from './draft-saver';

describe("a network's details, compared for saving", () => {
  it('compares a list by its items, so a saved list is not sent again forever (TikTok\'s seenFor)', () => {
    expect(sameDetails({ tiktok: { seenFor: ['a', 'b'] } }, { tiktok: { seenFor: ['a', 'b'] } })).toBe(true);
    expect(sameDetails({ tiktok: { seenFor: ['a'] } }, { tiktok: { seenFor: ['a', 'b'] } })).toBe(false);
    expect(detailsChange({ tiktok: { visibility: 'SELF_ONLY', seenFor: ['a'] } }, { tiktok: { visibility: 'SELF_ONLY', seenFor: ['a'] } })).toBeNull();
  });
});
