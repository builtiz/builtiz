import { describe, expect, it } from 'vitest';
import { matchesFreshReview, matchesReview, reviewRequest } from './review-request';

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
  it('accepts a newly checked revision only for the read-only recovery path', () => {
    const request = reviewRequest(draftId, { ...params, revision: '3' })!;
    const destinations = ids.map(socialAccountId => ({ socialAccountId, network: 'bluesky' as const, name: null, handle: 'team', media: [], text: 'Latest words', formatted: false, blockers: [], youtube: null }));
    const fresh = { draftId, mode: 'now' as const, ready: true, title: 'News', timeZone: 'UTC', publishAt: null, revision: 4, snapshot: 'b'.repeat(43), confirmation: 'fresh-signed', destinations, blockers: [] };
    expect(matchesReview(fresh, request)).toBe(false);
    expect(matchesFreshReview(fresh, request)).toBe(true);
    expect(matchesFreshReview({ ...fresh, revision: 2 }, request)).toBe(false);
    expect(matchesFreshReview({ ...fresh, destinations: destinations.slice(1) }, request)).toBe(false);
  });

  it('accepts a draft-owned time once, then keeps recovery bound to it', () => {
    const publishAt = '2027-01-01T17:00:00.000Z';
    const unbound = reviewRequest(draftId, { ...params, mode: 'schedule', revision: '3' })!;
    const request = { ...unbound, publishAt };
    const destinations = ids.map(socialAccountId => ({ socialAccountId, network: 'bluesky' as const, name: null, handle: 'team', media: [], text: 'Latest words', formatted: false, blockers: [], youtube: null }));
    const fresh = { draftId, mode: 'schedule' as const, ready: true, title: 'News', timeZone: 'UTC', publishAt, revision: 4, snapshot: 'b'.repeat(43), confirmation: 'fresh-signed', destinations, blockers: [] };
    expect(matchesReview({ ...fresh, revision: 3, snapshot }, unbound)).toBe(true);
    expect(matchesReview({
      ...fresh, revision: 3, snapshot, ready: false, publishAt: null, confirmation: undefined,
      blockers: ['Choose a time for this post.'],
    }, unbound)).toBe(true);
    expect(matchesFreshReview(fresh, request)).toBe(true);
    expect(matchesFreshReview({ ...fresh, publishAt: '2027-01-01T18:00:00.000Z' }, request)).toBe(false);
    expect(matchesFreshReview({ ...fresh, publishAt: null }, request)).toBe(false);
  });

  it('matches normalized times in both original and refreshed reviews', () => {
    const publishAt = '2027-01-04T18:00:00.000Z';
    const destinations = ids.map(socialAccountId => ({ socialAccountId, network: 'bluesky' as const, name: null, handle: 'team', media: [], text: 'Hello', formatted: false, blockers: [], youtube: null }));
    const original = { draftId, mode: 'schedule' as const, ready: true, title: 'News', timeZone: 'UTC', publishAt, revision: 3, snapshot, confirmation: 'signed', destinations, blockers: [] };
    const fresh = { ...original, revision: 4, snapshot: 'b'.repeat(43) };
    for (const at of ['2027-01-04T10:00:00-08:00', '2027-01-04T18:00:00Z', publishAt]) {
      const request = reviewRequest(draftId, { ...params, mode: 'schedule', revision: '3', at })!;
      expect(matchesReview(original, request)).toBe(true);
      expect(matchesFreshReview(fresh, request)).toBe(true);
      expect(matchesReview({ ...original, publishAt: '2027-01-04T18:01:00.000Z' }, request)).toBe(false);
      expect(matchesFreshReview({ ...fresh, publishAt: '2027-01-04T18:01:00.000Z' }, request)).toBe(false);
      expect(matchesFreshReview({ ...fresh, publishAt: 'invalid' }, request)).toBe(false);
      expect(matchesFreshReview({ ...fresh, ready: false, publishAt: null }, request)).toBe(false);
    }
    const invalid = reviewRequest(draftId, { ...params, mode: 'schedule', at: 'invalid' })!;
    expect(matchesReview(original, invalid)).toBe(false);
    expect(matchesFreshReview(fresh, invalid)).toBe(false);
    const blocked = { ...original, ready: false, confirmation: undefined, publishAt: null, blockers: ['Send a date and time with its time zone offset.'] };
    for (const at of ['invalid', '2027-01-04T18:00:00']) {
      const request = reviewRequest(draftId, { ...params, mode: 'schedule', at })!;
      expect(matchesReview(blocked, request)).toBe(true);
      expect(matchesFreshReview({ ...blocked, snapshot: fresh.snapshot }, request)).toBe(true);
      expect(matchesReview({ ...blocked, confirmation: 'signed' }, request)).toBe(false);
      expect(matchesReview({ ...blocked, blockers: ['Unrelated error'] }, request)).toBe(false);
      expect(matchesFreshReview({ ...blocked, ready: true }, request)).toBe(false);
    }
  });

  it('cannot show confirmation for a missing, changed or blocked account', () => {
    const request = reviewRequest(draftId, params)!;
    const destinations = ids.map(socialAccountId => ({ socialAccountId, network: 'bluesky', name: null, handle: 'team', media: [], text: 'Hello', formatted: false, blockers: [], youtube: null }));
    const data = { draftId, mode: 'now', ready: true, title: 'News', timeZone: 'UTC', publishAt: null, revision: 4, snapshot, confirmation: 'signed', destinations, blockers: [] };
    expect(matchesReview(data, request)).toBe(true);
    expect(destinations.every(destination => !('audience' in destination))).toBe(true);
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
