import { expect, it } from 'vitest';
import { analyticsLink } from './analytics-link';
import { nextPlace } from './next-place';

const zone = 'America/Los_Angeles';
const now = new Date('2026-12-18T19:00:00Z');
const account = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const read = (query: string) => analyticsLink(query, now, zone, account);
const spring = 'workspace=aaaaaaaaaaaa&from=2026-03-08T08:00:00.000Z&to=2026-03-09T07:00:00.000Z';

it('keeps both calendar boundaries across a clock change and sign-in', () => {
  const query = new URLSearchParams(spring);
  query.set('network', 'bluesky');
  query.set('account', account);
  const path = '/analytics?' + query.toString();
  expect(nextPlace(path)).toBe(path);
  expect(read(query.toString())).toEqual({
    filters: { period: 'custom', start: '2026-03-08', end: '2026-03-08', account, network: 'bluesky', search: '' },
    partial: null, zone, throughToday: false, reapplySearch: false,
  });
  expect(read('workspace=aaaaaaaaaaaa&from=2026-11-01T07:00:00.000Z&to=2026-11-02T08:00:00.000Z')).toMatchObject({ partial: null });
});

it('keeps exact milliseconds, ignores supplied search text and asks for a new search', () => {
  const from = '2026-12-10T16:00:00.005Z';
  const to = '2026-12-10T17:00:00.000Z';
  expect(read(`workspace=aaaaaaaaaaaa&from=${from}&to=${to}&reapplySearch=1&search=untrusted`)).toMatchObject({
    partial: { from: Date.parse(from), to: Date.parse(to) }, reapplySearch: true, filters: { search: '' },
  });
});

it('leaves ordinary navigation alone and refuses ambiguous or unsupported report links', () => {
  expect(read('')).toBeNull();
  expect(read(spring.replace('aaaaaaaaaaaa', 'bbbbbbbbbbbb'))).toBe('other-account');
  expect(read(spring.replace('workspace=aaaaaaaaaaaa&', ''))).toBe('invalid');
  for (const query of ['from=x', 'account=', spring + '&network=test', spring + '&network=constructor', spring + '&account=x',
    spring + '&to=x', spring + '&timeZone=unknown', spring + '&timeZone=UTC&timeZone=UTC', spring + '&reapplySearch=0', spring.replace('03-08', '02-30'), spring.replace('03-08', '03-10'),
    spring.replace('2026-03-09', '2027-03-09'), spring.replace('03-09', '06-07')]) {
    expect(read(query)).toBe('invalid');
  }
});

it('opens a current-month report through today and keeps a partial start time', () => {
  const from = '2026-12-01T09:30:00.000Z';
  const to = '2027-01-01T08:00:00.000Z';
  const query = `workspace=aaaaaaaaaaaa&from=${from}&to=${to}`;
  expect(read(query)).toMatchObject({
    filters: { start: '2026-12-01', end: '2026-12-18' },
    partial: { from: Date.parse(from), to: Date.parse('2026-12-19T08:00:00.000Z') },
    throughToday: true,
  });
  expect(read(query.replace('2026-12-01', '2026-12-19'))).toBe('future');
});

it('keeps all 90 UTC dates for an account that had no saved zone', () => {
  const query = 'workspace=aaaaaaaaaaaa&from=2026-09-01T00:00:00.000Z&to=2026-11-30T00:00:00.000Z';
  const expected = { filters: { start: '2026-09-01', end: '2026-11-29' }, partial: null, zone: 'UTC', throughToday: false };
  expect(analyticsLink(query, now, null, account)).toMatchObject(expected);
  // A time zone saved after the report was requested does not change its dates.
  expect(read(query + '&timeZone=UTC')).toMatchObject(expected);
});
