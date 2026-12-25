import { describe, expect, it } from 'vitest';
import { reviewRequest, matchesReview } from './review-request';

const draftId = '00000000-0000-4000-9000-000000000001';
const assistant = '00000000-0000-4000-9000-000000000002';
const ids = ['00000000-0000-4000-9000-000000000003', '00000000-0000-4000-9000-000000000004'];
const snapshot = 'a'.repeat(43);
const params = { assistant, destination: ids, mode: 'now', snapshot };

describe('a review opened from an assistant', () => {
  it('keeps each account in order and passes along the read-only restriction', () => {
    expect(reviewRequest(draftId, { ...params, scope: '0', revision: '4' })).toEqual({
      assistant, draftId, socialAccountIds: ids, mode: 'now', snapshot, scope: '0', revision: 4,
    });
    expect(reviewRequest(draftId, { ...params, destination: ids[0]! })?.socialAccountIds).toEqual([ids[0]]);
  });
  it('rejects ambiguous requests instead of guessing a time or dropping a destination', () => {
    for (const change of [{ destination: [] }, { destination: [ids[0]!, ids[0]!] }, { scope: '1' }, { assistant: [assistant] }, { mode: 'post' }, { mode: 'now', at: '2027-01-01T00:00:00Z' }, { snapshot: '' }]) {
      expect(reviewRequest(draftId, { ...params, ...change })).toBeNull();
    }
  });
  it('cannot show confirmation for a missing, changed or blocked account', () => {
    const request = reviewRequest(draftId, params)!;
    const destinations = ids.map(socialAccountId => ({ socialAccountId, network: 'bluesky', name: null, handle: 'team', media: [], text: 'Hello', formatted: false, blockers: [], youtube: null }));
    const data = { draftId, mode: 'now', ready: true, title: 'News', timeZone: 'UTC', publishAt: null, revision: 4, snapshot, confirmation: 'signed', destinations, blockers: [] };
    expect(matchesReview(data, request)).toBe(true);
    expect(destinations).toMatchObject(ids.map(() => ({ audience: "We don't know yet" })));
    for (const change of [
      { confirmation: '' },
      { snapshot: 'changed' },
      { destinations: destinations.slice(1) },
      { destinations: destinations.map(d => ({ ...d, blockers: ['Check this'] })) },
      { destinations: destinations.map(d => ({ ...d, audience: 'friends' })) },
      { blockers: ['Check this'] },
    ]) {
      expect(matchesReview({ ...data, ...change }, request)).toBe(false);
    }
  });
});
