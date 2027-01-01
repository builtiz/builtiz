import { expect, it } from 'vitest';
import { activityDate, latestConfirmation } from './activity-date';

it('distinguishes saves five seconds apart and uses the account year and zone', () => {
  expect(activityDate('2027-01-01T00:04:12Z', 'America/Los_Angeles')).toBe('Dec 31, 2026, 4:04:12 PM PST');
  expect(activityDate('2027-01-01T00:04:17Z', 'America/Los_Angeles')).toBe('Dec 31, 2026, 4:04:17 PM PST');
});

it('distinguishes repeated autumn times and accommodates missing dates', () => {
  expect(activityDate('2026-11-01T08:30:00Z', 'America/Los_Angeles')).toBe('Nov 1, 2026, 1:30:00 AM PDT');
  expect(activityDate('2026-11-01T09:30:00Z', 'America/Los_Angeles')).toBe('Nov 1, 2026, 1:30:00 AM PST');
  expect(activityDate('', 'America/Los_Angeles')).toBeNull();
});

it('takes the latest actual confirmation among grouped destinations', () => {
  expect(latestConfirmation([
    { state: 'posted', postedAt: '2027-01-01T00:04:12Z' },
    { state: 'posted', postedAt: '2027-01-01T00:04:17Z' },
    { state: 'checking', postedAt: '2027-01-01T00:05:00Z' },
    { state: 'posted', postedAt: 'invalid' },
  ])).toBe('2027-01-01T00:04:17Z');
  expect(latestConfirmation([{ state: 'scheduled', postedAt: null }])).toBeNull();
});
