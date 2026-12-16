import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftPage } from './drafts-api';

/** The API calls the store makes, in order, each answered by hand in the test. */
const calls: Array<{ search: string; after: string | null; answer: (list: DraftPage) => void; fail: (status: number) => void }> = [];

vi.mock('./drafts-api', () => ({
  isTurnedOff: (problem: unknown) => (problem as { status?: number }).status === 503,
  listDrafts: (search = '', after: string | null = null) =>
    new Promise<DraftPage>((resolve, reject) => {
      calls.push({ search, after, answer: resolve, fail: (status) => reject({ status }) });
    }),
}));

const store = await import('./drafts-store');

const row = (id: string, title = id) => ({ id, title, excerpt: '', updatedAt: '2026-11-20T12:00:00.000Z' });
const flush = () => vi.advanceTimersByTimeAsync(0);
/** The store's state, read the way a screen reads it. */
function watch() {
  let seen!: ReturnType<typeof store.useDrafts>;
  // useSyncExternalStore is React's; here the same three functions are called directly.
  const unsubscribe = store.subscribeForTest(() => (seen = store.readForTest()));
  seen = store.readForTest();
  return { get state() { return seen; }, unsubscribe };
}

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  store.resetDraftsStore();
});
afterEach(() => vi.useRealTimers());

describe('the shared list of drafts', () => {
  it('reads the list once when the first screen asks, however many screens watch', async () => {
    const a = watch();
    const b = watch();
    expect(calls).toHaveLength(1);
    calls[0]!.answer({ drafts: [row('a')], total: 1, next: null });
    await flush();
    expect(a.state).toMatchObject({ status: 'ready', total: 1 });
    expect(b.state.drafts).toHaveLength(1);
    a.unsubscribe();
    b.unsubscribe();
  });

  it('says so when the list cannot be read, or drafts are not turned on', async () => {
    const w = watch();
    calls[0]!.fail(500);
    await flush();
    expect(w.state.status).toBe('failed');
    store.loadDrafts();
    calls[1]!.fail(503);
    await flush();
    expect(w.state.status).toBe('turned_off');
    w.unsubscribe();
  });

  it('a save moves its row to the top with no request, and never changes the count', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a'), row('b')], total: 2, next: null });
    await flush();
    store.draftSaved({ id: 'b', title: 'B again', text: '  two\n lines  ', updatedAt: '2026-11-20T13:00:00.000Z' });
    expect(w.state.drafts.map((d) => d.id)).toEqual(['b', 'a']);
    expect(w.state.drafts[0]).toMatchObject({ title: 'B again', excerpt: 'two lines' });
    expect(w.state.total).toBe(2);
    expect(calls).toHaveLength(1);
    w.unsubscribe();
  });

  it('counts a new draft once and a deleted draft once, also while a search hides them', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a')], total: 1, next: null });
    await flush();
    store.searchDrafts('zzz');
    await vi.advanceTimersByTimeAsync(200);
    calls[1]!.answer({ drafts: [], total: 1, next: null });
    await flush();

    store.draftCreated();
    store.draftSaved({ id: 'new', title: '', text: 'hello', updatedAt: '2026-11-20T13:00:00.000Z' });
    store.draftSaved({ id: 'new', title: '', text: 'hello again', updatedAt: '2026-11-20T13:00:01.000Z' });
    expect(w.state.total).toBe(2);
    expect(w.state.drafts).toEqual([]);

    store.draftDeleted('a');
    expect(w.state.total).toBe(1);
    w.unsubscribe();
  });

  it('waits for typing to stop before it searches, and ignores an answer that arrives late', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a')], total: 1, next: null });
    await flush();
    store.searchDrafts('c');
    store.searchDrafts('cs');
    store.searchDrafts('csv');
    await vi.advanceTimersByTimeAsync(200);
    expect(calls.map((call) => call.search)).toEqual(['', 'csv']);

    store.searchDrafts('csv import');
    await vi.advanceTimersByTimeAsync(200);
    calls[2]!.answer({ drafts: [row('new')], total: 1, next: null });
    calls[1]!.answer({ drafts: [row('old')], total: 1, next: null });
    await flush();
    expect(w.state.drafts.map((d) => d.id)).toEqual(['new']);
    w.unsubscribe();
  });

  it('adds the next page under the rows shown, without showing a draft twice', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a'), row('b')], total: 4, next: 'mark-1' });
    await flush();
    store.draftSaved({ id: 'c', title: 'c', text: '', updatedAt: '2026-11-20T13:00:00.000Z' });
    store.loadMoreDrafts();
    store.loadMoreDrafts();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ after: 'mark-1' });
    expect(w.state.loadingMore).toBe(true);
    calls[1]!.answer({ drafts: [row('c'), row('d')], total: 4, next: null });
    await flush();
    expect(w.state.drafts.map((d) => d.id)).toEqual(['c', 'a', 'b', 'd']);
    expect(w.state).toMatchObject({ next: null, loadingMore: false });
    store.loadMoreDrafts();
    expect(calls).toHaveLength(2);
    w.unsubscribe();
  });

  it('keeps the rows shown when a quiet reload fails, and shows the failure when nothing was shown yet', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a')], total: 1, next: null });
    await flush();
    store.loadDrafts(true);
    calls[1]!.fail(500);
    await flush();
    expect(w.state).toMatchObject({ status: 'ready' });
    expect(w.state.drafts).toHaveLength(1);

    store.loadDrafts();
    calls[2]!.fail(500);
    await flush();
    expect(w.state.status).toBe('failed');
    w.unsubscribe();
  });

  it('keeps the rows shown when the next page cannot be read', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [row('a')], total: 3, next: 'mark-1' });
    await flush();
    store.loadMoreDrafts();
    calls[1]!.fail(500);
    await flush();
    expect(w.state).toMatchObject({ status: 'ready', next: 'mark-1', loadingMore: false });
    expect(w.state.drafts).toHaveLength(1);
    w.unsubscribe();
  });
});

describe('a draft that is scheduled, and comes back', () => {
  const at = (id: string, updatedAt: string) => ({ id, title: id, excerpt: '', updatedAt });

  it('leaves the list when scheduled, and comes back in its place by edit time, with no request', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [at('c', '2026-11-20T15:00:00.000Z'), at('b', '2026-11-20T13:00:00.000Z'), at('a', '2026-11-20T11:00:00.000Z')], total: 3, next: null });
    await flush();
    store.draftScheduled('b');
    expect(w.state.drafts.map((d) => d.id)).toEqual(['c', 'a']);
    expect(w.state.total).toBe(2);
    store.draftReturned({ id: 'b', title: 'b', text: 'back', updatedAt: '2026-11-20T13:00:00.000Z' });
    expect(w.state.drafts.map((d) => d.id)).toEqual(['c', 'b', 'a']);
    expect(w.state.total).toBe(3);
    // Told twice, it is still one row.
    store.draftReturned({ id: 'b', title: 'b', text: 'back', updatedAt: '2026-11-20T13:00:00.000Z' });
    expect(w.state.total).toBe(3);
    expect(calls).toHaveLength(1);
    w.unsubscribe();
  });

  it('is counted but not shown when it belongs to a page not read yet', async () => {
    const w = watch();
    calls[0]!.answer({ drafts: [at('c', '2026-11-20T15:00:00.000Z')], total: 60, next: 'mark' });
    await flush();
    store.draftReturned({ id: 'old', title: '', text: '', updatedAt: '2026-01-01T00:00:00.000Z' });
    expect(w.state.drafts.map((d) => d.id)).toEqual(['c']);
    expect(w.state.total).toBe(61);
    w.unsubscribe();
  });
});

describe('how many drafts wait in Approvals', () => {
  it('comes with the list, is unknown from an older API, and follows what the Approvals screen says', async () => {
    const menu = watch();
    expect(menu.state.approvals).toBeNull();
    calls[0]!.answer({ drafts: [row('a')], total: 1, next: null, approvals: 3 });
    await flush();
    expect(menu.state.approvals).toBe(3);
    // The Approvals screen approved one: the menu follows with no request.
    store.approvalsCounted(2);
    expect(menu.state.approvals).toBe(2);
    expect(calls).toHaveLength(1);
    // An older API says nothing: no count is shown, never a wrong one.
    store.loadDrafts(true);
    calls[1]!.answer({ drafts: [row('a')], total: 1, next: null });
    await flush();
    expect(menu.state.approvals).toBeNull();
    menu.unsubscribe();
  });

  it('is read again alone when the person comes back, without changing the rows shown or the search', async () => {
    const menu = watch();
    calls[0]!.answer({ drafts: [row('a'), row('b')], total: 2, next: 'more', approvals: 0 });
    await flush();
    store.readApprovalsCount();
    expect(calls[1]).toMatchObject({ search: '', after: null });
    calls[1]!.answer({ drafts: [row('z')], total: 9, next: null, approvals: 4 });
    await flush();
    expect(menu.state).toMatchObject({ approvals: 4, total: 2, next: 'more' });
    expect(menu.state.drafts.map((draft) => draft.id)).toEqual(['a', 'b']);
    // A read that fails keeps the last count.
    store.readApprovalsCount();
    calls[2]!.fail(500);
    await flush();
    expect(menu.state.approvals).toBe(4);
    menu.unsubscribe();
  });
});
