import type { Post, PostSummary } from '@builtiz/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PostCard, PostChip } from '../components/calendar/post-card';
import type { DragControl } from '../components/calendar/drag';
import { PostRowsPane } from '../components/post-rows-pane';
import { PostList } from '../components/post-list';
import { SettledBar } from '../components/schedule-bar';
import type { Settled } from './schedule-bar';
import { groupRows } from './post-groups';
import { rowOf } from './posts-store';

const listFixture = vi.hoisted(() => ({ posts: [] as PostSummary[] }));
vi.mock('./posts-store', async (original) => ({
  ...await original<typeof import('./posts-store')>(),
  usePosts: () => ({
    list: { status: 'ready', posts: listFixture.posts, total: listFixture.posts.length, next: null, loadingMore: false, stale: false },
    now: Date.now(),
  }),
  usePostCounts: () => ({ search: '', counts: null }),
}));
vi.mock('./time-zone', async (original) => ({
  ...await original<typeof import('./time-zone')>(),
  useTimeZone: () => ({ shown: 'America/Los_Angeles', account: null }),
}));

const NOW = new Date('2026-11-22T18:00:00.000Z');
const ZONE = 'America/Los_Angeles';
const original = '2026-11-22T17:00:00.000Z';
const later = '2026-11-22T19:00:00.000Z';
const post = (more: Partial<Post> = {}): Post => ({
  id: 'fictional-post', draftId: 'fictional-draft', title: '', text: 'A sample announcement',
  network: 'bluesky', state: 'scheduled', publishAt: original, postedAt: null, problem: null,
  socialAccount: { id: 'fictional-account', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' },
  changed: false, scheduledBy: null, url: null,
  ...more,
});
const drag: DragControl = { enabled: false, dragged: null, over: null, blocked: null, press: () => {}, swallowClick: () => {} };
const pane = (item: Post) => renderToStaticMarkup(createElement(PostRowsPane, {
  posts: [item], zone: ZONE, owner: null, addable: [], busy: null, onTryAgain: () => {}, onAdd: () => {},
}));
const calendar = (item: Post) => {
  const group = groupRows([rowOf(item)])[0]!;
  return {
    card: renderToStaticMarkup(createElement(PostCard, { group, zone: ZONE, isToday: true, drag, roving: { itemKey: 'item', tabIndex: 0, onFocus: () => {} } })),
    chip: renderToStaticMarkup(createElement(PostChip, { group, zone: ZONE, drag })),
  };
};
const list = (item: Post) => {
  listFixture.posts = [rowOf(item)];
  return renderToStaticMarkup(createElement(PostList, { view: item.state === 'failed' ? 'failed' : 'scheduled', openDraftId: null }));
};
const plain = (html: string) => html.replaceAll('&#x27;', "'");

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const bar = (settled: Settled, firstSchedule = false, fresh = true) => renderToStaticMarkup(createElement(SettledBar, {
  settled, zone: ZONE, backBusy: false, onBack: () => {}, onCalendar: () => {}, onWriteAnother: () => {},
  onRetime: () => {}, anotherRef: null, keyOffered: true, fresh, firstSchedule,
}));

describe('the settled delivery bar', () => {
  it('celebrates only a confirmed fresh scheduled post and offers the two next actions with Undo intact', () => {
    const scheduled = { kind: 'scheduled' as const, at: NOW.getTime() + 30 * 60_000, networks: ['bluesky' as const] };
    const html = bar(scheduled, true);
    expect(html).toContain('Your first post is scheduled.');
    expect(html).toContain('View calendar');
    expect(html).toContain('Create another');
    expect(html).toContain('Unschedule');
    expect(html).toContain('Control+Z Meta+Z');
    expect(bar(scheduled, false)).not.toContain('Your first post is scheduled.');
    expect(bar(scheduled, true, false)).not.toContain('Your first post is scheduled.');
    expect(bar({ kind: 'waiting', ids: ['post'], networks: ['bluesky'] }, true)).not.toContain('Your first post is scheduled.');
    expect(bar({ kind: 'posted', networks: ['bluesky'] }, true)).not.toContain('Your first post is scheduled.');
  });

  it('keeps the Cancel post button available at both layout widths after the original time', () => {
    const html = bar({ kind: 'waiting', ids: ['fictional-post'], networks: ['bluesky'] });
    expect(html).toContain('Still scheduled on Bluesky');
    expect(html).not.toContain('Posting now');
    // Below the composer split, let the three actions wrap and keep the full label width of the primary action.
    expect(html).toMatch(/<div class="[^"]*flex-wrap[^"]*@min-compose-split\/compose:flex-nowrap[^"]*"><span class="contents">/);
    expect(html).toMatch(/<button[^>]*class="[^"]*min-w-max[^"]*"[^>]*>Write another<\/button>/);
    expect(html).toMatch(/<span class="contents"><button[^>]*aria-keyshortcuts="Control\+Z Meta\+Z"[^>]*>Cancel post<\/button><\/span>/);
    const elapsed = bar({
      kind: 'posting', at: NOW.getTime() - 1_000, networks: ['bluesky'],
      pending: { ids: ['fictional-post'], networks: ['bluesky'] },
    });
    expect(elapsed).toContain('Still scheduled on Bluesky');
    expect(elapsed).toMatch(/<span class="contents"><button[^>]*>Cancel post<\/button><\/span>/);
  });
});

describe('delivery notes in the rendered post and Calendar', () => {
  it('shows the whole destination name and records the time from the posted row', () => {
    const item = post();
    const postedAt = '2026-11-22T17:30:00.000Z';
    const handle = `${'long'.repeat(24)}.example.test`;
    const recorded = post({ state: 'posted', postedAt, socialAccount: { ...item.socialAccount!, handle } });
    const html = pane(recorded);
    expect(html).toContain(`<span class="min-w-0 [overflow-wrap:anywhere]">@${handle}</span>`);
    expect(html).toContain(`Recorded <time dateTime="${postedAt}">`);
    expect(html).toContain('9:30 AM');
    expect(html).not.toContain('9:00 AM');

    // A manual settlement may have no link. A recorded time is not proof of network publication time.
    expect(pane({ ...recorded, url: null })).toContain('Recorded <time');
    const legacy = pane({ ...recorded, postedAt: null });
    expect(legacy).not.toContain('Recorded');
    expect(legacy).not.toContain('9:00 AM');
    expect(legacy).not.toContain('<time');
  });

  it.each(['not_found_after_check', 'not_on_network'] as const)('shows support for %s with only that post reference', (problem) => {
    const id = '123e4567-e89b-42d3-a456-426614174000';
    const html = pane(post({ id, state: 'failed', problem }));
    expect(html).toContain('Copy reference');
    expect(html).toContain(`/settings/support?topic=publishing&amp;ref=${id}`);
    expect(pane(post({ id, state: 'failed', problem: 'refused' }))).not.toContain('Copy reference');
  });

  it.each(['not_found_after_check', 'not_on_network'] as const)('shows that %s can still be delivered, including the chip accessible text', (problem) => {
    const item = post({ state: 'failed', problem });
    const detail = plain(pane(item));
    const { card, chip } = calendar(item);
    const rowWords = problem === 'not_found_after_check'
      ? "Builtiz couldn't find it on Bluesky. It may still appear."
      : "You said it isn't on Bluesky. It may still appear.";
    expect(detail).toContain('Check delivery');
    expect(detail).toContain('It may still appear.');
    expect(plain(card)).toContain(rowWords);
    expect(plain(card)).toContain('Check delivery');
    const renderedList = plain(list(item));
    expect(renderedList).toContain('Check delivery');
    expect(renderedList).toContain(rowWords);
    expect(renderedList).not.toContain('Nothing was posted.');
    expect(plain(chip)).toContain(`title="${rowWords}"`);
    expect(plain(chip)).toContain(`<span class="sr-only"> ${rowWords}</span>`);
    for (const html of [detail, card, chip]) expect(html).not.toContain('Nothing was posted.');
  });

  it('shows waiting reason and preserves the scheduled time without predicting another delivery', () => {
    const item = post({ waitingForDelivery: true });
    const detail = pane(item);
    const { card, chip } = calendar(item);
    expect(detail).toContain('Builtiz is waiting for another post on this account to be resolved.');
    expect(card).toContain('9:00 AM');
    expect(card).toContain('Waiting for another Bluesky post on this account');
    expect(list(item)).toContain('Waiting for another Bluesky post on this account');
    expect(chip).toContain('<span class="sr-only"> Waiting for another Bluesky post on this account</span>');
    expect(chip).toContain('9:00 AM');
    for (const html of [detail, card, chip]) expect(html).not.toContain('tries again');
  });

  it('shows only an earliest later slot in the account time zone and leaves the calendar at the promised time', () => {
    const item = post({ rescheduledFor: later });
    const detail = pane(item);
    const { card, chip } = calendar(item);
    expect(detail).toContain('The earliest it may post is Sun, Nov 22, 11:00 AM (Los Angeles time).');
    expect(card).toContain('9:00 AM');
    const note = 'Earliest new Bluesky posting time Sun, Nov 22, 11:00 AM (Los Angeles time)';
    expect(card).toContain(note);
    expect(list(item)).toContain(note);
    expect(chip).toContain(`<span class="sr-only"> ${note}</span>`);
    expect(chip).toContain('9:00 AM');
    vi.setSystemTime(new Date('2026-11-22T20:00:00.000Z'));
    expect(pane(item)).toContain('The assigned posting time has passed.');
    const past = calendar(item);
    expect(past.card).not.toContain('11:00 AM');
    expect(past.chip).toContain('Time passed');
    expect(past.chip).not.toContain('11:00 AM');
  });
});
