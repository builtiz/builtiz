import type { PostPage, PostSummary, PostView } from '@builtiz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ view: PostView; after: string | null; search: string; answer: (page: PostPage) => void; fail: (status: number) => void }> = [];
const countCalls: Array<(counts: { scheduled: number; posted: number; failed: number }) => void> = [];

vi.mock('./posts-api', () => ({
  listPosts: (view: PostView, after: string | null = null, _account?: string | null, search = '') =>
    new Promise<PostPage>((resolve, reject) => {
      calls.push({ view, after, search, answer: resolve, fail: (status) => reject({ status }) });
    }),
  readPostCounts: () => new Promise((resolve) => countCalls.push(resolve)),
}));
vi.mock('./drafts-api', () => ({ isTurnedOff: (problem: unknown) => (problem as { status?: number }).status === 503 }));
vi.mock('./drafts-store', () => ({ excerptOf: (text: string) => text }));
let signedIn: string | null = 'acc-1';
vi.mock('./current-account', () => ({ currentAccount: () => signedIn }));

const store = await import('./posts-store');

const NOW = Date.parse('2026-11-21T23:00:00Z');
const row = (id: string, minutesAhead: number, more: Partial<PostSummary> = {}): PostSummary => ({
  id,
  draftId: `d-${id}`,
  title: id,
  excerpt: '',
  state: 'scheduled',
  publishAt: new Date(NOW + minutesAhead * 60_000).toISOString(),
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

function watch(view: PostView) {
  const unsubscribe = store.subscribeForTest(view, () => undefined);
  return { get list() { return store.readForTest()[view]; }, unsubscribe };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  calls.length = 0;
  countCalls.length = 0;
  signedIn = 'acc-1';
  store.resetPostsStore();
});
afterEach(() => vi.useRealTimers());

describe('the shared lists of posts', () => {
  it('reads a list when it is first shown, and says so when it cannot', async () => {
    const w = watch('scheduled');
    expect(calls.map((c) => c.view)).toEqual(['scheduled']);
    expect(w.list.status).toBe('loading');
    calls[0]!.fail(500);
    await flush();
    expect(w.list.status).toBe('failed');
    w.unsubscribe();
  });

  it('a new post takes its place by time with no request, and counts once', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60), row('c', 180)], total: 2, next: null });
    await flush();
    store.postChanged({ ...row('b', 120), text: 'Hi' } as never, true);
    expect(w.list.posts.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(w.list.total).toBe(3);
    expect(calls).toHaveLength(1);
    // Read again (Schedule pressed twice answers the same post): not counted again.
    store.postChanged(row('b', 120), true);
    expect(w.list.total).toBe(3);
    w.unsubscribe();
  });

  it('a new post beyond the rows read, while more pages follow, waits for its page', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 5, next: 'mark' });
    await flush();
    store.postChanged(row('z', 9_000), true);
    expect(w.list.posts.map((p) => p.id)).toEqual(['a']);
    expect(w.list.total).toBe(6);
    w.unsubscribe();
  });

  it('Change time moves the row; Move to drafts takes it out', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60), row('b', 120)], total: 2, next: null });
    await flush();
    // Whoever keeps words about a post on screen hears both (lib/posts-seen.ts): the "now on hold" message.
    const { whenPostGone, whenPostsSeen } = await import('./posts-seen');
    const heard: string[] = [];
    whenPostsSeen((rows) => heard.push(...rows.map((one) => `seen ${one.id} ${one.publishAt}`)));
    whenPostGone((id) => heard.push(`gone ${id}`));
    store.postChanged(row('a', 240));
    expect(w.list.posts.map((p) => p.id)).toEqual(['b', 'a']);
    expect(w.list.total).toBe(2);
    store.postRemoved('a');
    expect(heard).toEqual([`seen a ${row('a', 240).publishAt}`, 'gone a']);
    expect(w.list.posts.map((p) => p.id)).toEqual(['b']);
    expect(w.list.total).toBe(1);
    w.unsubscribe();
  });

  it('a post that posted leaves Scheduled and joins Posted, newest first', async () => {
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 1, next: null });
    const p = watch('posted');
    calls[1]!.answer({ posts: [row('old', -600, { state: 'posted' })], total: 1, next: null });
    await flush();
    store.postChanged(row('a', -1, { state: 'posted' }));
    expect(s.list.posts).toEqual([]);
    expect(s.list.total).toBe(0);
    expect(p.list.posts.map((r) => r.id)).toEqual(['a', 'old']);
    expect(p.list.total).toBe(2);
    s.unsubscribe();
    p.unsubscribe();
  });
});

describe('the Failed list', () => {
  it('a post that failed joins Failed, newest first, and counts once; moved to drafts it leaves', async () => {
    const f = watch('failed');
    calls[0]!.answer({ posts: [row('old', -600, { state: 'failed' })], total: 1, next: null });
    const s = watch('scheduled');
    calls[1]!.answer({ posts: [row('a', 1)], total: 1, next: null });
    await flush();
    store.postChanged(row('a', -1, { state: 'failed' }));
    expect(f.list.posts.map((r) => r.id)).toEqual(['a', 'old']);
    expect(f.list.total).toBe(2);
    // A failed post leaves Scheduled: it is only in Failed, as the API lists it.
    expect(s.list.posts).toEqual([]);
    expect(s.list.total).toBe(0);
    store.postChanged(row('a', -1, { state: 'failed' }));
    expect(f.list.total).toBe(2);
    store.postRemoved('a');
    expect(f.list.posts.map((r) => r.id)).toEqual(['old']);
    expect(f.list.total).toBe(1);
    f.unsubscribe();
    s.unsubscribe();
  });

  it('a failed post that posted after all leaves Failed', async () => {
    const f = watch('failed');
    calls[0]!.answer({ posts: [row('a', -5, { state: 'failed' })], total: 1, next: null });
    await flush();
    store.postChanged(row('a', -5, { state: 'posted' }));
    expect(f.list.posts).toEqual([]);
    expect(f.list.total).toBe(0);
    f.unsubscribe();
  });
});

describe('failed posts the Calendar sees', () => {
  it('asks about each unknown failed post once, never again and again', () => {
    const asked = new Set<string>();
    const shown = [row('a', -1, { state: 'failed' }), row('b', -2, { state: 'failed' }), row('c', 5)];
    expect(store.failedToRead(shown, new Set(['b']), asked)).toEqual(['a']);
    // The Failed list answered without it (moved to drafts elsewhere, or beyond its first page): no new read.
    expect(store.failedToRead(shown, new Set(['b']), asked)).toEqual([]);
    expect(store.failedToRead([...shown, row('d', -3, { state: 'failed' })], new Set(['b']), asked)).toEqual(['d']);
  });
});

describe('reading the Scheduled list again while a post is due', () => {
  it('watches only a post due within 5 minutes, or one posting or checking', () => {
    expect(store.needsWatching([row('a', 6)], NOW)).toBe(false);
    expect(store.needsWatching([row('a', 5)], NOW)).toBe(true);
    expect(store.needsWatching([row('a', 600, { state: 'posting' })], NOW)).toBe(true);
    expect(store.needsWatching([row('a', 600, { state: 'checking' })], NOW)).toBe(true);
    expect(store.needsWatching([row('a', -60, { state: 'failed' })], NOW)).toBe(false);
  });

  it('reads the first page every 15 seconds, never sooner, and stops when nothing is due', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 3)], total: 1, next: null });
    await flush();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    // The rows stay on screen while it reads.
    expect(w.list.status).toBe('ready');
    calls[1]!.answer({ posts: [row('a', 3, { state: 'posting' })], total: 1, next: null });
    await flush();
    expect(w.list.posts[0]!.state).toBe('posting');
    await vi.advanceTimersByTimeAsync(15_000);
    calls[2]!.answer({ posts: [], total: 0, next: null });
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(3);
    w.unsubscribe();
  });

  it('stops when nobody looks at the list', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 3)], total: 1, next: null });
    await flush();
    w.unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });

  it('keeps the rows shown when a quiet read fails', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 3)], total: 1, next: null });
    await flush();
    await vi.advanceTimersByTimeAsync(15_000);
    calls[1]!.fail(500);
    await flush();
    expect(w.list).toMatchObject({ status: 'ready', stale: true });
    expect(w.list.posts).toHaveLength(1);
    w.unsubscribe();
  });
});

describe('the first page read again', () => {
  it('replaces what it covers and keeps the later pages already shown', () => {
    const list = { status: 'ready' as const, posts: [row('a', 1), row('b', 2), row('c', 3), row('d', 4)], total: 4, next: 'old-mark', loadingMore: false, moreFailed: false, stale: false };
    const merged = store.mergeFirstPage(list, 'scheduled', { posts: [row('b', 2, { state: 'posting' }), row('c', 3)], total: 3, next: 'new-mark' });
    expect(merged.posts.map((p) => p.id)).toEqual(['b', 'c', 'd']);
    expect(merged.posts[0]!.state).toBe('posting');
    expect(merged.next).toBe('old-mark');
  });

  it('is the whole list when it is the last page', () => {
    const list = { status: 'ready' as const, posts: [row('a', 1)], total: 1, next: null, loadingMore: false, moreFailed: false, stale: false };
    expect(store.mergeFirstPage(list, 'scheduled', { posts: [], total: 0, next: null })).toEqual({ posts: [], total: 0, next: null });
  });
});

describe('the counts beside the lists', () => {
  const counts = () => store.readForTest().counts;

  it('are read once, in one request, and no list is read for them', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    const again = store.subscribeCountsForTest(() => undefined);
    expect(countCalls).toHaveLength(1);
    expect(calls).toHaveLength(0);
    countCalls[0]!({ scheduled: 4, posted: 9, failed: 1 });
    await flush();
    expect(counts()).toEqual({ scheduled: 4, posted: 9, failed: 1 });
    stop();
    again();
  });

  it('stay right after a change made here, with no request', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    countCalls[0]!({ scheduled: 1, posted: 0, failed: 0 });
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 1, next: null });
    await flush();
    // Schedule: one more.
    store.postChanged(row('b', 120), true);
    expect(counts()).toEqual({ scheduled: 2, posted: 0, failed: 0 });
    // Change time: the same count.
    store.postChanged(row('b', 180));
    expect(counts()).toEqual({ scheduled: 2, posted: 0, failed: 0 });
    // It failed, then was moved to drafts.
    store.postChanged(row('a', -1, { state: 'failed' }));
    expect(counts()).toEqual({ scheduled: 1, posted: 0, failed: 1 });
    store.postRemoved('b');
    expect(counts()).toEqual({ scheduled: 0, posted: 0, failed: 1 });
    expect(countCalls).toHaveLength(1);
    s.unsubscribe();
    stop();
  });

  it("a list's total counts posts as people see them: one account of a post on several leaving keeps the total", async () => {
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60, { draftId: 'd1' }), row('b', 60, { draftId: 'd1' }), row('c', 120)], total: 2, next: null });
    await flush();
    store.postRemoved('a');
    expect(s.list.total).toBe(2);
    store.postRemoved('b');
    expect(s.list.total).toBe(1);
    // Scheduled on two accounts: one more post as people see it.
    store.postChanged(row('d', 180, { draftId: 'd2' }), true);
    store.postChanged(row('e', 180, { draftId: 'd2' }), true);
    expect(s.list.total).toBe(2);
    // One account posts while the other still waits: still one post waiting.
    store.postChanged(row('d', 180, { draftId: 'd2', state: 'posted' }));
    expect(s.list.total).toBe(2);
    store.postChanged(row('e', 180, { draftId: 'd2', state: 'posted' }));
    expect(s.list.total).toBe(1);
    s.unsubscribe();
  });

  it('are read once more when the change is to one account of a post on several accounts', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    countCalls[0]!({ scheduled: 1, posted: 0, failed: 0 });
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60, { draftId: 'd1' })], total: 1, next: null });
    await flush();
    // The same post on a second account: still one post as people see it.
    store.postChanged(row('b', 60, { draftId: 'd1' }), true);
    expect(countCalls).toHaveLength(2);
    s.unsubscribe();
    stop();
  });

  it('are read once more when a change is to a post no list here holds', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    countCalls[0]!({ scheduled: 60, posted: 0, failed: 0 });
    await flush();
    store.postRemoved('far-down-the-list');
    expect(countCalls).toHaveLength(2);
    stop();
  });

  it('counts one fewer where a post was and one more where it is', () => {
    expect(store.countsAfter({ scheduled: 2, posted: 5, failed: 0 }, 'posting', 'posted')).toEqual({ scheduled: 1, posted: 6, failed: 0 });
    expect(store.countsAfter({ scheduled: 0, posted: 5, failed: 0 }, 'scheduled', null)).toEqual({ scheduled: 0, posted: 5, failed: 0 });
    expect(store.countsAfter({ scheduled: 0, posted: 5, failed: 0 }, null, 'scheduled')).toEqual({ scheduled: 1, posted: 5, failed: 0 });
  });
});

describe('a post on hold scheduled again from the list', () => {
  const held = (id: string, minutesAgo: number) => row(id, -minutesAgo, { state: 'on_hold', problem: 'needs_reconnecting' });

  it('takes the old row out and puts the new one in, and the counts stay with no request', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    countCalls[0]!({ scheduled: 2, posted: 0, failed: 0 });
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [held('old', 90), row('b', 60)], total: 2, next: null });
    await flush();
    store.postScheduledAgain('old', row('new', 120, { draftId: 'd-old' }), 'acc-1');
    expect(s.list.posts.map((post) => post.id)).toEqual(['b', 'new']);
    expect(s.list.total).toBe(2);
    expect(store.readForTest().counts).toEqual({ scheduled: 2, posted: 0, failed: 0 });
    expect(countCalls).toHaveLength(1);
    stop();
    s.unsubscribe();
  });

  it('asks for no count when the lists never held the old post', async () => {
    const stop = store.subscribeCountsForTest(() => undefined);
    countCalls[0]!({ scheduled: 5, posted: 0, failed: 0 });
    await flush();
    store.postScheduledAgain('elsewhere', row('new', 120), 'acc-1');
    expect(countCalls).toHaveLength(1);
    expect(store.readForTest().counts).toEqual({ scheduled: 5, posted: 0, failed: 0 });
    // The next single change counts as before.
    store.postChanged(row('c', 30), true);
    expect(store.readForTest().counts).toEqual({ scheduled: 6, posted: 0, failed: 0 });
    stop();
  });

  it('writes nothing for another account than the one signed in now', async () => {
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [held('old', 90)], total: 1, next: null });
    await flush();
    signedIn = 'acc-2';
    store.postScheduledAgain('old', row('new', 120), 'acc-1');
    expect(s.list.posts.map((post) => post.id)).toEqual(['old']);
    s.unsubscribe();
  });
});

describe('the Scheduled list as memory holds it', () => {
  it('is whole, with the mark of its next page, only when it is read and no search narrows it', async () => {
    expect(store.scheduledInMemory().whole).toBeNull();
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 9, next: 'mark-1' });
    await flush();
    expect(store.scheduledInMemory()).toMatchObject({ complete: false, whole: { next: 'mark-1' } });
    expect(store.scheduledInMemory().whole!.posts.map((post) => post.id)).toEqual(['a']);
    store.searchPosts('words');
    expect(store.scheduledInMemory().whole).toBeNull();
    s.unsubscribe();
  });
});

describe('searching the lists of posts', () => {
  it('waits for typing to stop, then reads the list on screen with the words, once', async () => {
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60), row('b', 120)], total: 2, next: null });
    await flush();
    store.searchPosts('p');
    store.searchPosts('pr');
    store.searchPosts('pricing');
    await vi.advanceTimersByTimeAsync(199);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ view: 'scheduled', search: 'pricing' });
    // The rows stay until the answer is here, which then takes their place.
    expect(s.list.posts).toHaveLength(2);
    calls[1]!.answer({ posts: [row('b', 120)], total: 2, next: null });
    await flush();
    expect(s.list.posts.map((r) => r.id)).toEqual(['b']);
    s.unsubscribe();
  });

  it('a list not on screen is read with the words when it is opened', async () => {
    store.searchPosts('pricing');
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(0);
    const p = watch('posted');
    expect(calls[0]).toMatchObject({ view: 'posted', search: 'pricing' });
    p.unsubscribe();
  });

  it('while searching, a changed post that is not in the results is not added', async () => {
    const s = watch('scheduled');
    calls[0]!.answer({ posts: [], total: 0, next: null });
    await flush();
    store.searchPosts('pricing');
    await vi.advanceTimersByTimeAsync(200);
    calls[1]!.answer({ posts: [row('b', 120)], total: 3, next: null });
    await flush();
    store.postChanged(row('z', 30), true);
    expect(s.list.posts.map((r) => r.id)).toEqual(['b']);
    store.postChanged(row('b', 240));
    expect(s.list.posts.map((r) => r.id)).toEqual(['b']);
    s.unsubscribe();
  });
});

describe('a row for another account than the one signed in now', () => {
  it('is refused: an answer that arrives after the account changed touches no list and no count', async () => {
    const scheduled = watch('scheduled');
    const failed = watch('failed');
    const stop = store.subscribeCountsForTest(() => undefined);
    calls[0]!.answer({ posts: [row('b', 60)], total: 1, next: null });
    calls[1]!.answer({ posts: [], total: 0, next: null });
    countCalls[0]!({ scheduled: 1, posted: 0, failed: 0 });
    await flush();
    // Another person signed in on this browser; the first account's answers arrive now.
    signedIn = 'acc-2';
    store.postChanged(row('a', 30), true, 'acc-1');
    store.postChanged(row('b', 90), false, 'acc-1');
    store.postChanged(row('c', 10, { state: 'failed' }), false, 'acc-1');
    store.postRemoved('b', 'acc-1');
    expect(scheduled.list.posts.map((p) => [p.id, p.publishAt])).toEqual([['b', row('b', 60).publishAt]]);
    expect(scheduled.list.total).toBe(1);
    expect(failed.list.posts).toEqual([]);
    expect(store.readForTest().counts).toEqual({ scheduled: 1, posted: 0, failed: 0 });
    expect(calls).toHaveLength(2);
    expect(countCalls).toHaveLength(1);
    stop();
    scheduled.unsubscribe();
    failed.unsubscribe();
  });

  it('a row for the account signed in now is taken, named or not', async () => {
    const scheduled = watch('scheduled');
    calls[0]!.answer({ posts: [], total: 0, next: null });
    await flush();
    store.postChanged(row('a', 30), true, 'acc-1');
    store.postChanged(row('b', 60), true);
    expect(scheduled.list.posts.map((p) => p.id)).toEqual(['a', 'b']);
    store.postRemoved('a', 'acc-1');
    expect(scheduled.list.posts.map((p) => p.id)).toEqual(['b']);
    scheduled.unsubscribe();
  });
});

describe('a row of a list', () => {
  it('keeps the API timing hints in list and Calendar summaries without moving the planned time, and drops old hints on replacement', async () => {
    const { isPostSummary } = await import('@builtiz/contracts');
    const original = row('waiting', -5, { network: 'bluesky', socialAccount: { id: 'fictional-account', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' } });
    const waiting = { ...original, waitingForDelivery: true as const };
    const later = { ...original, rescheduledFor: new Date(NOW + 60 * 60_000).toISOString() };
    expect(store.rowOf(waiting)).toMatchObject({ waitingForDelivery: true, publishAt: original.publishAt });
    expect(store.rowOf(later)).toMatchObject({ rescheduledFor: later.rescheduledFor, publishAt: original.publishAt });
    expect(isPostSummary(store.rowOf(waiting))).toBe(true);
    expect(isPostSummary(store.rowOf(later))).toBe(true);
    expect(store.rowOf(original)).not.toHaveProperty('waitingForDelivery');
    expect(store.rowOf(original)).not.toHaveProperty('rescheduledFor');
    const scheduled = watch('scheduled');
    calls[0]!.answer({ posts: [waiting], total: 1, next: null });
    await flush();
    store.postChanged(later);
    expect(scheduled.list.posts[0]).toMatchObject({ rescheduledFor: later.rescheduledFor, publishAt: original.publishAt });
    expect(scheduled.list.posts[0]).not.toHaveProperty('waitingForDelivery');
    store.postChanged(original);
    expect(scheduled.list.posts[0]).not.toHaveProperty('rescheduledFor');
    scheduled.unsubscribe();
  });

  it("keeps that an earlier YouTube upload may still become the post, so the list's row says it as the post does", async () => {
    const { isPostSummary } = await import('@builtiz/contracts');
    const asked = row('y', 30, { state: 'checking', network: 'youtube', problem: 'unclear', earlierMayPost: true });
    expect(store.rowOf(asked)).toMatchObject({ earlierMayPost: true });
    expect(isPostSummary(store.rowOf(asked))).toBe(true);
    // Absent, not false, as the API answers it.
    expect(store.rowOf(row('n', 30))).not.toHaveProperty('earlierMayPost');
    expect(isPostSummary({ ...row('w', 30), earlierMayPost: 'yes' })).toBe(false);
  });
});

describe('recovery for posts', () => {
  it('ignores a page arriving during typing and retries the new query after failure', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 2, next: 'mark' });
    await flush();
    store.loadMorePosts('scheduled');
    store.searchPosts('new words');
    calls[1]!.answer({ posts: [row('b', 70)], total: 2, next: null });
    await flush();
    expect(w.list).toMatchObject({ status: 'loading', next: null, loadingMore: false });
    expect(w.list.posts.map((item) => item.id)).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(200);
    calls[2]!.fail(500);
    await flush();
    expect(w.list.status).toBe('failed');
    store.loadPosts('scheduled');
    expect(calls[3]).toMatchObject({ search: 'new words', after: null });
    calls[3]!.answer({ posts: [row('b', 70)], total: 2, next: null });
    await flush();
    expect(w.list.posts.map((item) => item.id)).toEqual(['b']);
    w.unsubscribe();
  });

  it('keeps the next page available and clears the warning when it arrives', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 2, next: 'mark' });
    await flush();
    store.loadMorePosts('scheduled');
    calls[1]!.fail(500);
    await flush();
    expect(w.list).toMatchObject({ status: 'ready', moreFailed: true, next: 'mark' });
    store.loadMorePosts('scheduled');
    expect(calls[2]!.after).toBe('mark');
    calls[2]!.answer({ posts: [row('b', 70)], total: 2, next: null });
    await flush();
    expect(w.list.moreFailed).toBe(false);
    expect(w.list.posts.map((item) => item.id)).toEqual(['a', 'b']);
    w.unsubscribe();
  });

  it('keeps schedule times uncertain while a dismissed move is pending and discards old later pages', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [row('a', 60)], total: 2, next: 'next' });
    await flush();
    store.loadMorePosts('scheduled');
    calls[1]!.answer({ posts: [row('b', 120)], total: 2, next: null });
    await flush();
    const finish = store.postListsTimeCheck('acc-1');
    store.invalidatePostLists();
    expect(w.list.stale).toBe(true);
    calls[2]!.answer({ posts: [row('b', 120)], total: 2, next: 'after-b' });
    await flush();
    expect(w.list.stale).toBe(true);
    expect(w.list.posts.map((post) => post.id)).toEqual(['b']);
    finish();
    store.invalidatePostLists();
    calls[3]!.fail(500);
    await flush();
    expect(w.list.stale).toBe(true);
    store.loadPosts('scheduled', true);
    calls[4]!.answer({ posts: [row('a', 180)], total: 1, next: null });
    await flush();
    expect(w.list.stale).toBe(false);
    expect(w.list.posts).toEqual([row('a', 180)]);
    w.unsubscribe();
  });

  it('marks even an empty list as stale after a failed refresh', async () => {
    const w = watch('scheduled');
    calls[0]!.answer({ posts: [], total: 0, next: null });
    await flush();
    store.loadPosts('scheduled', true);
    calls[1]!.fail(500);
    await flush();
    expect(w.list).toMatchObject({ status: 'ready', stale: true });
    expect(store.scheduledInMemory().whole).toBeNull();
    store.loadPosts('scheduled', true);
    calls[2]!.answer({ posts: [row('a', 60)], total: 1, next: null });
    await flush();
    expect(w.list.stale).toBe(false);
    w.unsubscribe();
  });
});
