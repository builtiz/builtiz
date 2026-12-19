import { expect, it } from 'vitest';
import { analyticsLink } from './analytics-link';
import { nextPlace } from './next-place';

const zone = 'America/Los_Angeles';
const today = '2026-12-18';
const account = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const read = (query: string) => analyticsLink(query, today, zone, account);
const spring = 'workspace=aaaaaaaaaaaa&from=2026-03-08T08:00:00.000Z&to=2026-03-09T07:00:00.000Z';

it('keeps both calendar boundaries across a clock change and sign-in', () => {
  const query = new URLSearchParams(spring);
  query.set('network', 'bluesky');
  query.set('account', account);
  const path = '/analytics?' + query.toString();
  expect(nextPlace(path)).toBe(path);
  expect(read(query.toString())).toEqual({
    filters: { period: 'custom', start: '2026-03-08', end: '2026-03-08', account, network: 'bluesky', search: '' },
    partial: null, reapplySearch: false,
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
    spring + '&to=x', spring + '&reapplySearch=0', spring.replace('03-08', '02-30'), spring.replace('03-08', '03-10'),
    spring.replace('2026-03-09', '2027-03-09'), spring.replace('03-09', '06-07')]) {
    expect(read(query)).toBe('invalid');
  }
});
