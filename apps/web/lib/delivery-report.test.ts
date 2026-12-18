import type { PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { deliveryCsv, postLink, reportFor, type DeliveryFilters } from './delivery-report';

const LA = 'America/Los_Angeles';
const TODAY = '2026-03-09';
const POSTED = '2026-03-08T19:00:00Z';
const filters: DeliveryFilters = { period: '7', start: '', end: '', network: '', account: '', search: '' };
const bluesky = { id: 'sky-a', network: 'bluesky', handle: 'someone.example', name: 'Someone', state: 'connected' } as const;
const linkedin = { id: 'linkedin-a', network: 'linkedin', handle: '', name: 'Someone', state: 'connected' } as const;

function delivery(id: string, overrides: Partial<PostSummary> = {}): PostSummary {
  return {
    id, draftId: id, title: '', excerpt: '', state: 'posted', publishAt: POSTED, postedAt: POSTED,
    network: 'bluesky', socialAccount: null, url: null, problem: null, changed: false, scheduledBy: null, ...overrides,
  };
}

describe('delivery report', () => {
  it.each([
    ['7', '2026-03-03', 7],
    ['30', '2026-02-08', 30],
    ['90', '2025-12-10', 90],
  ] as const)('uses the last %s local days including today', (period, start, days) => {
    const report = reportFor([], LA, TODAY, { ...filters, period });
    expect(report).toMatchObject({ start, end: TODAY, activeDays: 0, accounts: 0, networks: [], deliveries: [], groups: [] });
    expect(report?.activity).toHaveLength(days);
    expect(report?.activity[0]).toEqual([start, 0]);
    expect(report?.activity.at(-1)).toEqual([TODAY, 0]);
  });

  it('accepts an inclusive custom range of exactly 90 days', () => {
    const report = reportFor([], LA, TODAY, { ...filters, period: 'custom', start: '2025-12-10', end: TODAY });
    expect(report?.activity).toHaveLength(90);
  });

  it.each([
    ['', TODAY],
    ['yesterday', TODAY],
    ['2026-02-30', TODAY],
    ['2026-3-08', TODAY],
    ['2026-03-08T00:00:00Z', TODAY],
    ['2026-02-27', '2026-02-30'],
    [TODAY, '2026-03-08'],
    [TODAY, '2026-03-10'],
    ['2025-12-09', TODAY],
  ])('rejects an invalid custom range from %s to %s', (start, end) => {
    expect(reportFor([], LA, TODAY, { ...filters, period: 'custom', start, end })).toBeNull();
  });

  it('bins and bounds deliveries by local midnight across the spring clock change', () => {
    const start = delivery('start', { postedAt: '2026-03-08T08:00:00Z' });
    const end = delivery('end', { postedAt: '2026-03-09T06:59:59Z' });
    const report = reportFor([
      delivery('before', { postedAt: '2026-03-08T07:59:59Z' }), end, start,
      delivery('after', { postedAt: '2026-03-09T07:00:00Z' }),
    ], LA, TODAY, { ...filters, period: 'custom', start: '2026-03-08', end: '2026-03-08' });

    expect(report).toMatchObject({ deliveries: [end, start], activity: [['2026-03-08', 2]], activeDays: 1 });
  });

  it('counts and exports only deliveries whose title or excerpt matches', () => {
    const sky = delivery('sky', { draftId: 'release', excerpt: 'Unrelated short update', postedAt: '2026-03-07T19:00:00Z', socialAccount: bluesky });
    const linked = delivery('linked', { draftId: 'release', title: 'March release', network: 'linkedin', socialAccount: linkedin });
    const other = delivery('other', { excerpt: 'The release is public', socialAccount: bluesky });
    const secondSky = delivery('second-sky', { excerpt: 'Release with another account', socialAccount: { ...bluesky, id: 'sky-b' } });
    const old = delivery('old', { draftId: 'release', title: 'Old release', postedAt: '2026-02-20T22:00:00Z', socialAccount: bluesky });
    const rows = [sky, linked, other, secondSky, old];
    const search = '  ReLeAsE ';
    const report = reportFor(rows, LA, TODAY, { ...filters, search });

    expect(report).toMatchObject({
      groups: [[linked], [other], [secondSky]],
      deliveries: [linked, other, secondSky],
      activeDays: 1, accounts: 3,
      networks: [['bluesky', 2], ['linkedin', 1]],
    });
    expect(report?.activity.filter(([, count]) => count > 0)).toEqual([['2026-03-08', 3]]);
    expect(reportFor(rows, LA, TODAY, { ...filters, search, period: 'custom', start: '2026-03-07', end: '2026-03-07' })?.deliveries).toEqual([]);
    const csv = deliveryCsv(report!.deliveries, LA);
    expect(csv.split('\r\n')).toHaveLength(4);
    expect(csv).toContain('March release');
    expect(csv).toContain('The release is public');
    expect(csv).not.toContain('Unrelated short update');
    expect(csv).not.toContain('Old release');
    expect(reportFor(rows, LA, TODAY, { ...filters, search, network: 'bluesky', account: bluesky.id })?.deliveries).toEqual([other]);
    expect(reportFor(rows, LA, TODAY, { ...filters, search, network: 'linkedin', account: linkedin.id })?.deliveries).toEqual([linked]);
    expect(reportFor(rows, LA, TODAY, { ...filters, search, network: 'linkedin', account: bluesky.id })?.deliveries).toEqual([]);
  });

  it('keeps all versions with a matching shared title in one group', () => {
    const shared = { draftId: 'release', title: 'March release' };
    const sky = delivery('sky', { ...shared, excerpt: 'Short update', socialAccount: bluesky });
    const linked = delivery('linked', { ...shared, excerpt: 'Longer update', network: 'linkedin', socialAccount: linkedin });
    const report = reportFor([sky, linked], LA, TODAY, { ...filters, search: 'release' });
    expect(report?.groups).toEqual([[sky, linked]]);
  });

  it('orders each group by its latest in-range delivery and counts only confirmed deliveries', () => {
    const before = delivery('before', { draftId: 'release', postedAt: '2026-03-07T19:00:00Z' });
    const after = delivery('after', { draftId: 'release', postedAt: '2026-03-10T16:00:00Z' });
    const middle = delivery('middle');
    const report = reportFor([
      after, before, middle, middle, delivery('test', { network: 'test' }),
      delivery('checking', { state: 'checking' }), delivery('missing', { postedAt: null }),
      delivery('invalid', { postedAt: '2026-02-30T16:00:00Z' }),
    ], LA, TODAY, filters);

    expect(report).toMatchObject({ groups: [[middle], [before]], deliveries: [middle, before], activeDays: 2, networks: [['bluesky', 2]] });
  });
});

describe('delivery CSV', () => {
  const header = 'Confirmed at,Local day,Time zone,Network,Account,Title,Excerpt,URL';

  it('quotes fields with commas, line breaks and literal quotes and includes only safe post URLs', () => {
    const rows = [
      delivery('safe', { title: 'He said "hi", twice', excerpt: 'First line\nSecond line', url: 'https://example.test/post' }),
      delivery('unsafe', { url: 'https://name:pass@example.test/post' }),
    ];
    expect(deliveryCsv(rows, LA)).toBe([
      header,
      '"2026-03-08T19:00:00Z","2026-03-08","America/Los_Angeles","Bluesky","","He said ""hi"", twice","First line\nSecond line","https://example.test/post"',
      '"2026-03-08T19:00:00Z","2026-03-08","America/Los_Angeles","Bluesky","","","",""',
    ].join('\r\n'));
    expect(deliveryCsv([], LA)).toBe(header);
  });

  it.each(['=1+1', '+SUM(1,2)', '-1+2', '@SUM(1,2)', ' \t=1+1', '\n+SUM(1,2)', '\u0001-1+2'])(
    'exports %j as literal spreadsheet text',
    (formula) => {
      const csv = deliveryCsv([delivery('formula', { socialAccount: bluesky, title: formula, excerpt: '1+1' })], LA);
      expect(csv).toBe(`${header}\r\n"${POSTED}","2026-03-08","America/Los_Angeles","Bluesky","'@someone.example","'${formula}","1+1",""`);
    },
  );
});

describe('delivery links', () => {
  it('accepts HTTPS links without credentials and rejects other schemes and relative or invalid URLs', () => {
    expect(postLink('https://example.test/id?q=1')).toBe('https://example.test/id?q=1');
    for (const url of [null, '', '/post', 'https://', 'http://example.test', 'javascript:alert(1)', 'https://name@example.test/post']) {
      expect(postLink(url)).toBeNull();
    }
  });
});
