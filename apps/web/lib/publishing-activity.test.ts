import type { PostSummary } from '@builtiz/contracts';
import { expect, it } from 'vitest';
import { activityBuckets, previousPeriod } from './publishing-activity';

const zone = 'America/Los_Angeles';
const dates = { start: '2026-03-01', end: '2026-03-08' };
const row = (id: string, draftId: string, postedAt: string): PostSummary => ({
  id, draftId, postedAt, title: '', excerpt: '', network: 'bluesky', publishAt: postedAt, state: 'posted',
  socialAccount: null, url: null, problem: null, changed: false, scheduledBy: null,
});

it('counts drafts once per bucket and bins deliveries by the account date', () => {
  const first = row('1', 'a', '2026-03-02T07:59:00Z');
  const rows = [first, first, row('2', 'a', '2026-03-02T08:01:00Z'), row('3', 'b', '2026-03-08T08:00:00Z')];
  expect(activityBuckets(rows, zone, dates, 'day', 'posts').map(({ count }) => count)).toEqual([1, 1, 0, 0, 0, 0, 0, 1]);
  expect(activityBuckets(rows, zone, dates, 'week', 'posts')).toEqual([
    { start: '2026-03-01', end: '2026-03-07', count: 1 },
    { start: '2026-03-08', end: '2026-03-08', count: 1 },
  ]);
  expect(activityBuckets(rows, zone, dates, 'week', 'deliveries').map(({ count }) => count)).toEqual([2, 1]);
});

it('finds the immediately preceding range of the same length', () => {
  expect(previousPeriod({ start: '2026-01-03', days: 7 })).toEqual({ start: '2025-12-27', end: '2026-01-02' });
  expect(previousPeriod({ start: '2026-03-09', days: 1 })).toEqual({ start: '2026-03-08', end: '2026-03-08' });
});
