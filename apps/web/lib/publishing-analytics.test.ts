import { beforeEach, expect, it, vi } from 'vitest';
import { reportFor, type DeliveryFilters } from './delivery-report';
import { listDeliveries, type PostSummary } from './posts-api';
import { deliveryDay, groupDeliveries, loadDeliveries } from './publishing-analytics';

vi.mock('./posts-api', () => ({ listDeliveries: vi.fn() }));

const list = vi.mocked(listDeliveries);
const EARLIER = '2026-12-10T12:00:00.000Z';
const LATER = '2026-12-12T12:00:00.000Z';
const FROM = Date.parse('2026-12-10T08:00:00.000Z');
const TO = Date.parse('2026-12-13T08:00:00.000Z');

function row(id: string, overrides: Partial<PostSummary> = {}): PostSummary {
  return {
    id, draftId: 'draft', title: '', excerpt: 'Release notes', state: 'posted', publishAt: EARLIER,
    postedAt: EARLIER, network: 'bluesky', socialAccount: null, url: null, problem: null, changed: false,
    scheduledBy: null, ...overrides,
  };
}

beforeEach(() => {
  list.mockReset();
});

it('reads the selected window once and sorts by delivery time instead of schedule time', async () => {
  const earlier = row('earlier', { publishAt: LATER });
  const later = row('later', { postedAt: LATER });
  list.mockResolvedValueOnce({ posts: [earlier, later], next: null, total: 2 });

  await expect(loadDeliveries('owner', () => true, FROM, TO)).resolves.toEqual([later, earlier]);
  expect(list.mock.calls).toEqual([[FROM, TO, 'owner']]);
});

it('returns an empty result when the entire window was read and has no deliveries', async () => {
  list.mockResolvedValueOnce({ posts: [], next: null, total: 0 });

  await expect(loadDeliveries('owner', () => true, FROM, TO)).resolves.toEqual([]);
  expect(list).toHaveBeenCalledExactlyOnceWith(FROM, TO, 'owner');
});

it('counts only confirmed deliveries on real networks and only counts each post once', async () => {
  const known = row('known');
  const confirmed = row('conflict', { network: 'linkedin' });
  list.mockResolvedValueOnce({
    posts: [known, row('conflict', { state: 'checking' }), row('test', { network: 'test' }),
      row('missing', { postedAt: null }), row('bad', { postedAt: 'yesterday' }),
      row('date-only', { postedAt: '2026-12-11' }), row('impossible', { postedAt: '2026-02-30T12:00:00Z' }),
      confirmed, { ...known, title: 'Duplicate' }],
    next: null, total: 2,
  });

  const answer = await loadDeliveries('owner', () => true, FROM, TO);
  expect(answer).toEqual([known, confirmed]);
  expect(answer[0]).toBe(known);
});

it('counts a gallery sent to two networks as one post with two deliveries', async () => {
  const album = row('album', { network: 'telegram', url: null });
  const gallery = row('gallery', { network: 'discord', url: 'https://discord.com/channels/11/22/33' });
  const waiting = row('waiting', { state: 'checking', network: 'instagram' });
  list.mockResolvedValueOnce({ posts: [album, gallery, { ...album }, waiting], next: null, total: 1 });

  const deliveries = await loadDeliveries('owner', () => true, FROM, TO);
  const today = '2026-12-12';
  const filters: DeliveryFilters = { period: '7', start: '', end: '', network: '', account: '', search: '' };

  expect(deliveries).toEqual([album, gallery]);
  expect(reportFor(deliveries, 'UTC', today, filters)).toMatchObject({
    groups: [[album, gallery]],
    deliveries: [album, gallery],
  });
  expect(reportFor(deliveries, 'UTC', today, { ...filters, network: 'discord' })).toMatchObject({
    groups: [[gallery]],
    deliveries: [gallery],
  });
});

it('rejects an incomplete window instead of displaying its partial history', async () => {
  list.mockResolvedValueOnce({ posts: [row('first')], next: 'continuation', total: 2 });

  await expect(loadDeliveries('owner', () => true, FROM, TO)).rejects.toThrow();
  expect(list).toHaveBeenCalledExactlyOnceWith(FROM, TO, 'owner');
});

it('holds no history after a session switch during a request', async () => {
  let owner = 'first-owner';
  const current = row('current');
  list.mockImplementationOnce(async () => {
    owner = 'second-owner';
    return { posts: [row('stale')], next: 'continuation', total: 2 };
  }).mockResolvedValueOnce({ posts: [current], next: null, total: 1 });

  await expect(loadDeliveries('first-owner', () => owner === 'first-owner', FROM, TO)).resolves.toEqual([]);
  await expect(loadDeliveries('second-owner', () => owner === 'second-owner', FROM, TO)).resolves.toEqual([current]);
  expect(list.mock.calls).toEqual([[FROM, TO, 'first-owner'], [FROM, TO, 'second-owner']]);
});

it('skips the request if the owner or active session is already gone', async () => {
  await expect(loadDeliveries('', () => true, FROM, TO)).resolves.toEqual([]);
  await expect(loadDeliveries('old-owner', () => false, FROM, TO)).resolves.toEqual([]);
  expect(list).not.toHaveBeenCalled();
});

it('drops a rejection that arrives after a session switch', async () => {
  let active = true;
  list.mockImplementationOnce(async () => {
    active = false;
    throw new Error('account changed');
  });

  await expect(loadDeliveries('owner', () => active, FROM, TO)).resolves.toEqual([]);
  expect(list).toHaveBeenCalledOnce();
});

it('lets active requests report errors without treating unread history as empty', async () => {
  const problem = new Error('request failed');
  list.mockRejectedValueOnce(problem);

  await expect(loadDeliveries('owner', () => true, FROM, TO)).rejects.toBe(problem);
});

it('groups each draft by its newest delivery even when its deliveries fall on different days', () => {
  const first = row('first');
  const second = row('second', { draftId: 'other-draft', postedAt: '2026-12-11T12:00:00Z' });
  const newest = row('newest', { network: 'linkedin', postedAt: LATER });
  const rows = [first, second, newest, first];

  expect(groupDeliveries(rows)).toEqual([[newest, first], [second]]);
  expect(rows).toEqual([first, second, newest, first]);
  expect(groupDeliveries([])).toEqual([]);
});

it.each([
  ['2026-01-01T05:00:00Z', 'America/Los_Angeles', '2025-12-31'],
  ['2026-01-01T05:00:00Z', 'Asia/Kathmandu', '2026-01-01'],
  ['2026-03-08T07:59:00Z', 'America/Los_Angeles', '2026-03-07'],
  ['2026-03-08T08:00:00Z', 'America/Los_Angeles', '2026-03-08'],
  ['2026-03-09T07:00:00Z', 'America/Los_Angeles', '2026-03-09'],
])('uses the local calendar day for %s in %s', (iso, zone, day) => {
  expect(deliveryDay(iso, zone)).toBe(day);
});
