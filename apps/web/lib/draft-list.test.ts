import { describe, expect, it } from 'vitest';
import { ageGroup, foldButton, LIST_BESIDE_FROM, listFolds, rowAfterKey } from './draft-list';

describe('where the arrow keys go in the list', () => {
  const ids = ['a', 'b', 'c'];

  it('moves one row at a time and stops at the ends', () => {
    expect(rowAfterKey(ids, 'a', 'ArrowDown')).toBe('b');
    expect(rowAfterKey(ids, 'c', 'ArrowDown')).toBe('c');
    expect(rowAfterKey(ids, 'b', 'ArrowUp')).toBe('a');
    expect(rowAfterKey(ids, 'a', 'ArrowUp')).toBe('a');
  });

  it('jumps to the first and the last row', () => {
    expect(rowAfterKey(ids, 'b', 'Home')).toBe('a');
    expect(rowAfterKey(ids, 'b', 'End')).toBe('c');
  });

  it('starts at the top when no row is known, and ignores other keys and an empty list', () => {
    expect(rowAfterKey(ids, undefined, 'ArrowDown')).toBe('a');
    expect(rowAfterKey(ids, 'gone', 'ArrowDown')).toBe('a');
    expect(rowAfterKey(ids, 'a', 'Enter')).toBeNull();
    expect(rowAfterKey(ids, 'a', 'x')).toBeNull();
    expect(rowAfterKey([], undefined, 'ArrowDown')).toBeNull();
  });
});

describe('how drafts are grouped by age', () => {
  const now = new Date(2026, 10, 20, 15, 0).getTime();
  const at = (year: number, month: number, day: number, hour = 12) => new Date(year, month, day, hour).toISOString();

  it('today is the calendar day, not the last 24 hours', () => {
    expect(ageGroup(at(2026, 10, 20, 0), now)).toBe('Today');
    expect(ageGroup(at(2026, 10, 19, 23), now)).toBe('This week');
  });

  it('this week is the 6 days before today, and the rest is older', () => {
    expect(ageGroup(at(2026, 10, 14, 0), now)).toBe('This week');
    expect(ageGroup(at(2026, 10, 13, 23), now)).toBe('Older');
    expect(ageGroup(at(2025, 0, 1), now)).toBe('Older');
  });
});

describe('the Write list beside an open draft', () => {
  it('stays beside it from 1600 px of window; narrower, it folds into a button', () => {
    expect(LIST_BESIDE_FROM).toBe(1600);
    expect(listFolds(1599, true)).toBe(true);
    expect(listFolds(1600, true)).toBe(false);
    // With no draft open the list is the place: it never folds.
    expect(listFolds(375, false)).toBe(false);
  });

  it('the button names the list the open item is in, with its count', () => {
    expect(foldButton('drafts', 3)).toEqual({ words: 'Drafts', count: '3' });
    expect(foldButton('scheduled', null)).toEqual({ words: 'Scheduled', count: '' });
    expect(foldButton('drafts', 1200).count).toBe('1,200');
  });
});

it('groups by the displayed zone through midnight and the longer autumn day', () => {
  const now = Date.parse('2026-11-07T05:30:00Z');
  expect(ageGroup('2026-11-06T23:00:00Z', now, 'America/New_York')).toBe('This week');
  expect(ageGroup('2026-11-01T04:05:00Z', now, 'America/New_York')).toBe('This week');
  expect(ageGroup('2026-11-01T03:59:00Z', now, 'America/New_York')).toBe('Older');
  expect(ageGroup('2026-11-06T23:00:00Z', now, 'America/Los_Angeles')).toBe('Today');
});
