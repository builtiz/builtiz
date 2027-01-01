import type { PostRange, PostSummary } from '@builtiz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ from: number; to: number; account: string | null | undefined; answer: (range: PostRange) => void; fail: (status: number) => void }> = [];

vi.mock('./posts-api', () => ({
  listPostRange: (from: number, to: number, account?: string | null) =>
    new Promise<PostRange>((resolve, reject) => {
      calls.push({ from, to, account, answer: resolve, fail: (status) => reject({ status }) });
    }),
}));
vi.mock('./drafts-api', () => ({ isTurnedOff: (problem: unknown) => (problem as { status?: number }).status === 503 }));
vi.mock('./current-account', () => ({ currentAccount: () => 'acc-1' }));
vi.mock('./session-store', () => ({ useSession: () => ({ me: { accountId: 'acc-1' } }) }));

const store = await import('./calendar-store');

const NOW = Date.parse('2026-11-23T17:00:00Z');
const HOUR = 3_600_000;
const WEEK = { from: NOW - 24 * HOUR, to: NOW + 6 * 24 * HOUR };
const NEXT_WEEK = { from: WEEK.to, to: WEEK.to + 7 * 24 * HOUR };
const row = (id: string, hoursAhead: number, more: Partial<PostSummary> = {}): PostSummary => ({
  id,
  draftId: `d-${id}`,
  title: id,
  excerpt: '',
  state: 'scheduled',
  publishAt: new Date(NOW + hoursAhead * HOUR).toISOString(),
  postedAt: null,
  network: 'test',
  socialAccount: null,
  url: null,
  problem: null,
  changed: false,
  scheduledBy: null,
  ...more,
});
const flush = () => vi.advanceTimersByTimeAsync(0);

function watch(range: { from: number; to: number }, account: string | null = 'acc-1') {
  const unsubscribe = store.subscribeForTest(account, range.from, range.to, () => undefined);
  return {
    get range() {
      return store.readForTest(account, range.from, range.to);
    },
    unsubscribe,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  calls.length = 0;
  store.resetCalendarStore();
  store.setVisibleForTest(true);
});
afterEach(() => {
  store.setVisibleForTest(null);
  vi.useRealTimers();
});

describe('the Calendar posts', () => {
  it('reads the range a view shows, for the account it is shown to, and says so when it cannot', async () => {
    const w = watch(WEEK);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ from: WEEK.from, to: WEEK.to, account: 'acc-1' });
    expect(w.range.status).toBe('loading');
    calls[0]!.fail(500);
    await flush();
    expect(w.range.status).toBe('failed');
    store.reloadRange(WEEK.from, WEEK.to, 'acc-1');
    calls[1]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    expect(w.range).toMatchObject({ status: 'ready', complete: true });
    expect(w.range.posts.map((p) => p.id)).toEqual(['a']);
    w.unsubscribe();
  });

  it('keeps ranges in memory: a week shown again shows at once, with no request', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 30)], complete: true });
    await flush();
    w.unsubscribe();
    const again = watch(WEEK);
    expect(calls).toHaveLength(1);
    expect(again.range.posts.map((p) => p.id)).toEqual(['a']);
    again.unsubscribe();
  });

  it('a range shown again after a while is read quietly, behind the posts it holds', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 30)], complete: true });
    await flush();
    w.unsubscribe();
    vi.advanceTimersByTime(store.FRESH_MS + 1);
    const again = watch(WEEK);
    expect(calls).toHaveLength(2);
    expect(again.range.status).toBe('ready');
    again.unsubscribe();
  });

  it('another account reads its own range: nothing of one account is shown to another', async () => {
    const one = watch(WEEK, 'acc-1');
    calls[0]!.answer({ posts: [row('a', 30)], complete: true });
    await flush();
    const two = watch(WEEK, 'acc-2');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.account).toBe('acc-2');
    expect(two.range.posts).toEqual([]);
    one.unsubscribe();
    two.unsubscribe();
  });

  it('a change made here moves the one row between ranges, with no request', async () => {
    const week = watch(WEEK);
    const next = watch(NEXT_WEEK);
    calls[0]!.answer({ posts: [row('a', 30), row('b', 40)], complete: true });
    calls[1]!.answer({ posts: [], complete: true });
    await flush();
    store.calendarPostChanged(row('a', 24 * 8));
    expect(calls).toHaveLength(2);
    expect(week.range.posts.map((p) => p.id)).toEqual(['b']);
    expect(next.range.posts.map((p) => p.id)).toEqual(['a']);
    // In time order within a range.
    store.calendarPostChanged(row('c', 35));
    expect(week.range.posts.map((p) => p.id)).toEqual(['c', 'b']);
    store.calendarPostRemoved('b');
    expect(week.range.posts.map((p) => p.id)).toEqual(['c']);
    week.unsubscribe();
    next.unsubscribe();
  });

  it('an answer asked before a change made here never brings the old row back', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 0.05)], complete: true });
    await flush();
    // Due within 5 minutes: read again in 15 seconds.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(calls).toHaveLength(2);
    // Meanwhile the person moves it to tomorrow, and moves another to drafts.
    store.calendarPostChanged(row('a', 24));
    calls[1]!.answer({ posts: [row('a', 0.05), row('b', 3)], complete: true });
    await flush();
    expect(w.range.posts.map((p) => [p.id, p.publishAt])).toEqual([
      ['b', row('b', 3).publishAt],
      ['a', row('a', 24).publishAt],
    ]);
    w.unsubscribe();
  });

  it('a range that changes by itself soon is read every 15 seconds, and no longer once nothing is due', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 30)], complete: true });
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
    store.calendarPostChanged(row('a', 0, { state: 'posting' }));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    calls[1]!.answer({ posts: [row('a', 0, { state: 'posted' })], complete: true });
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
    expect(w.range.posts[0]!.state).toBe('posted');
    w.unsubscribe();
  });

  it('reads nothing while the tab is hidden, and starts again when it is shown', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 0, { state: 'checking' })], complete: true });
    await flush();
    store.setVisibleForTest(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
    store.setVisibleForTest(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(calls).toHaveLength(2);
    w.unsubscribe();
  });

  it('reads nothing for a range no longer on screen', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 0, { state: 'checking' })], complete: true });
    await flush();
    w.unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });

  it('keeps the visible range during refresh and recovers from an outage without dropping the day', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    store.refreshCalendar();
    expect(w.range).toMatchObject({ status: 'ready', refreshing: true });
    calls[1]!.fail(500);
    await flush();
    expect(w.range).toMatchObject({ status: 'ready', stale: true, refreshing: false });
    expect(w.range.posts[0]!.id).toBe('a');
    store.refreshCalendar();
    calls[2]!.answer({ posts: [], complete: true });
    await flush();
    expect(w.range).toMatchObject({ status: 'ready', stale: false, refreshing: false, posts: [] });
    w.unsubscribe();
  });

  it('keeps schedule times uncertain while a dismissed move is pending, and ignores earlier reads', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    store.refreshCalendar();
    const finish = store.calendarTimeCheck('acc-1');
    store.invalidateCalendar();
    expect(w.range.stale).toBe(true);
    calls[1]!.answer({ posts: [], complete: true });
    await flush();
    expect(w.range.stale).toBe(true);
    expect(w.range.posts).toHaveLength(1);
    calls[2]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    expect(w.range.stale).toBe(true);
    finish();
    store.invalidateCalendar();
    calls[3]!.fail(500);
    await flush();
    expect(w.range.stale).toBe(true);
    store.refreshCalendar();
    calls[4]!.answer({ posts: [row('a', 3)], complete: true });
    await flush();
    expect(w.range.stale).toBe(false);
    expect(w.range.posts).toEqual([row('a', 3)]);
    w.unsubscribe();
  });

  it('a quiet read that fails keeps the posts and says they may be out of date', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 0, { state: 'checking' })], complete: true });
    await flush();
    await vi.advanceTimersByTimeAsync(15_000);
    calls[1]!.fail(500);
    await flush();
    expect(w.range).toMatchObject({ status: 'ready', stale: true });
    expect(w.range.posts).toHaveLength(1);
    w.unsubscribe();
  });

  it('says when a range holds more posts than one read answers', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 2)], complete: false });
    await flush();
    expect(w.range.complete).toBe(false);
    w.unsubscribe();
  });

  it('a saved draft changes only whether its post has changes not in the post yet', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    store.calendarPostSaved(row('a', 2, { changed: true }));
    expect(w.range.posts[0]!.changed).toBe(true);
    // A post not on the Calendar is not added by a save.
    store.calendarPostSaved(row('z', 3, { changed: true }));
    expect(w.range.posts).toHaveLength(1);
    w.unsubscribe();
  });

  it('a sign-out forgets every range, and a late answer is dropped', async () => {
    const w = watch(WEEK);
    store.resetCalendarStore();
    calls[0]!.answer({ posts: [row('a', 2)], complete: true });
    await flush();
    expect(store.readForTest('acc-1', WEEK.from, WEEK.to).posts).toEqual([]);
    w.unsubscribe();
  });

  it('a row for another account than the one signed in now is refused', async () => {
    const mine = watch(WEEK);
    calls[0]!.answer({ posts: [row('b', 40)], complete: true });
    await flush();
    // An answer that started for another account arrives while acc-1 is signed in here.
    store.calendarPostChanged(row('a', 30), 'acc-2');
    store.calendarPostChanged(row('b', 50), 'acc-2');
    expect(mine.range.posts.map((p) => [p.id, p.publishAt])).toEqual([['b', row('b', 40).publishAt]]);
    store.calendarPostChanged(row('a', 30), 'acc-1');
    expect(mine.range.posts.map((p) => p.id)).toEqual(['a', 'b']);
    mine.unsubscribe();
  });

  it('a change made here never reaches the ranges of another account', async () => {
    const other = watch(WEEK, 'acc-2');
    calls[0]!.answer({ posts: [], complete: true });
    await flush();
    store.calendarPostChanged(row('a', 30));
    expect(other.range.posts).toEqual([]);
    other.unsubscribe();
  });

  it('forgets the oldest ranges no longer on screen', async () => {
    for (let week = 0; week < store.KEPT_RANGES + 3; week += 1) {
      const w = watch({ from: WEEK.from + week * 7 * 24 * HOUR, to: WEEK.to + week * 7 * 24 * HOUR });
      calls.at(-1)!.answer({ posts: [], complete: true });
      await flush();
      vi.advanceTimersByTime(1_000);
      w.unsubscribe();
    }
    expect(store.sizeForTest()).toBe(store.KEPT_RANGES);
  });

  it('a tab shown again reads its ranges quietly when they are old', async () => {
    const w = watch(WEEK);
    calls[0]!.answer({ posts: [row('a', 30)], complete: true });
    await flush();
    store.setVisibleForTest(false);
    vi.advanceTimersByTime(store.FRESH_MS + 1);
    expect(calls).toHaveLength(1);
    store.setVisibleForTest(true);
    expect(calls).toHaveLength(2);
    expect(w.range.status).toBe('ready');
    w.unsubscribe();
  });
});
