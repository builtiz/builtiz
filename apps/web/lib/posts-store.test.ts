import type { PostPage, PostSummary, PostView } from '@builtiz/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ view: PostView; after: string | null; answer: (page: PostPage) => void; fail: (status: number) => void }> = [];

vi.mock('./posts-api', () => ({
  listPosts: (view: PostView, after: string | null = null) =>
    new Promise<PostPage>((resolve, reject) => {
      calls.push({ view, after, answer: resolve, fail: (status) => reject({ status }) });
    }),
}));
vi.mock('./drafts-api', () => ({ isTurnedOff: (problem: unknown) => (problem as { status?: number }).status === 503 }));
vi.mock('./drafts-store', () => ({ excerptOf: (text: string) => text }));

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
  changed: false,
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
    store.postChanged(row('a', 240));
    expect(w.list.posts.map((p) => p.id)).toEqual(['b', 'a']);
    expect(w.list.total).toBe(2);
    store.postRemoved('a');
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
    const list = { status: 'ready' as const, posts: [row('a', 1), row('b', 2), row('c', 3), row('d', 4)], total: 4, next: 'old-mark', loadingMore: false, stale: false };
    const merged = store.mergeFirstPage(list, 'scheduled', { posts: [row('b', 2, { state: 'posting' }), row('c', 3)], total: 3, next: 'new-mark' });
    expect(merged.posts.map((p) => p.id)).toEqual(['b', 'c', 'd']);
    expect(merged.posts[0]!.state).toBe('posting');
    expect(merged.next).toBe('old-mark');
  });

  it('is the whole list when it is the last page', () => {
    const list = { status: 'ready' as const, posts: [row('a', 1)], total: 1, next: null, loadingMore: false, stale: false };
    expect(store.mergeFirstPage(list, 'scheduled', { posts: [], total: 0, next: null })).toEqual({ posts: [], total: 0, next: null });
  });
});
