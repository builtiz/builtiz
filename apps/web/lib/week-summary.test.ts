import { expect, it } from 'vitest';
import type { PostSummary } from '@builtiz/contracts';
import { weekOf } from './calendar-dates';
import { weekSummary } from './week-summary';

const days = weekOf('2026-12-30', 0);
const post: PostSummary = {
  id: 'one', draftId: 'walk', title: '', excerpt: '', state: 'scheduled', publishAt: '2027-01-01T01:30:00Z',
  postedAt: null, network: 'linkedin', socialAccount: null, url: null, problem: null, changed: false, scheduledBy: null,
};
const summary = (rows: PostSummary[], complete = true) => weekSummary(days, rows, 'America/Los_Angeles', complete);
it('uses local calendar days across a year boundary and groups matching destinations', () => {
  const week = summary([post, { ...post, id: 'two', network: 'discord' }]);
  expect(week.summary).toBe('1 scheduled');
  expect(week.entries[4]).toMatchObject({ date: '2026-12-31', networks: ['linkedin', 'discord'], label: '1 scheduled' });
  expect(week.entries[5]?.label).toBe('No posts');
});
it('keeps confirmed and uncertain destinations separate', () => {
  const week = summary([{ ...post, state: 'posted', postedAt: post.publishAt }, { ...post, id: 'two', state: 'failed', problem: 'not_found_after_check' }]);
  expect(week.summary).toBe('1 posted · 1 to review');
});
it('never claims a day is empty on an incomplete read', () => {
  expect(summary([], false).entries.every(day => day.label === 'Open day')).toBe(true);
  expect(summary([], false).summary).toMatch(/missing/);
  expect(summary([]).summary).toBe('No posts this week');
});
