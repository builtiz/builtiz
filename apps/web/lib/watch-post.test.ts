import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedMedia, Post } from '@builtiz/contracts';
import type { Snapshot } from './draft-saver';

const read = vi.fn();
const readDraft = vi.fn();
const setOpen = vi.fn();
const removed = vi.fn();
const changed = vi.fn();
const image = (id: string, description = ''): AttachedMedia => ({
  id, kind: 'image', url: `/api/media/${id}/file`, description, contentType: 'image/jpeg', width: 40, height: 30, bytes: 1000,
});
const draftMedia = [image('draft-only', 'Unsaved description')];
const opened = { id: 'd1' as string | null, posts: [] as Post[], text: 'Unsaved editor text', media: draftMedia };
const subscribers = new Set<() => void>();
const notify = () => { for (const listener of subscribers) listener(); };
const saver = {
  snapshot: () => opened as unknown as Snapshot,
  subscribe: (listener: () => void) => {
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
  },
};
let signedIn = true;
let visibility: DocumentVisibilityState = 'visible';
const page = new EventTarget();
Object.defineProperty(page, 'visibilityState', { get: () => visibility });
vi.mock('./posts-api', async (importOriginal) => ({ ...(await importOriginal<object>()), readPost: (...args: unknown[]) => read(...args) }));
vi.mock('./use-draft-saver', () => ({
  setOpenDraftPost: (draftId: string, post: Post) => {
    setOpen(draftId, post);
    if (opened.id === draftId) opened.posts = opened.posts.map((one) => one.id === post.id ? post : one);
    notify();
  },
  removeOpenDraftPosts: (draftId: string, ids: string[]) => {
    removed(draftId, ids);
    if (opened.id === draftId) opened.posts = opened.posts.filter((one) => !ids.includes(one.id));
    notify();
  },
  openDraftId: () => opened.id,
  openDraftPosts: () => opened.posts,
}));
vi.mock('./session-store', () => ({ theSession: () => ({ stillSignedInAs: () => signedIn }) }));
vi.mock('./drafts-api', async (original) => ({ ...await original<object>(), readDraft: (...args: unknown[]) => readDraft(...args) }));
vi.mock('./posts-store', async (importOriginal) => ({ ...(await importOriginal<object>()), postChanged: (...args: unknown[]) => changed(...args) }));

const dismissed = vi.fn();
vi.mock('sonner', () => ({ toast: { dismiss: (...args: unknown[]) => dismissed(...args) } }));

const NOW = Date.parse('2026-11-24T19:27:00Z');
const scheduled = {
  id: 'p1',
  draftId: 'd1',
  state: 'scheduled',
  publishAt: '2026-11-24T19:27:30Z',
  postedAt: null,
  network: 'linkedin',
  socialAccount: null,
  url: null,
  problem: null,
  text: 'Hello',
} as unknown as Post;

describe('watchPost: a pane open when its post comes due learns the outcome by itself', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // The web tests run without a browser: the code's `window.setTimeout` is the faked clock.
    vi.stubGlobal('window', globalThis);
    vi.setSystemTime(NOW);
    vi.stubGlobal('document', page);
    read.mockReset();
    readDraft.mockReset();
    setOpen.mockReset();
    removed.mockReset();
    opened.id = 'd1';
    opened.posts = [scheduled];
    opened.text = 'Unsaved editor text';
    opened.media = draftMedia;
    signedIn = true;
    visibility = 'visible';
    changed.mockReset();
    dismissed.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads the post just after its time and shows that it was posted', async () => {
    const { watchPost } = await import('./post-actions');
    read.mockResolvedValue({ ...scheduled, state: 'posted', postedAt: '2026-11-24T19:27:31Z', url: 'https://www.linkedin.com/feed/update/urn:li:share:1' });
    watchPost(scheduled, 'owner');
    await vi.advanceTimersByTimeAsync(32_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(setOpen).toHaveBeenCalledWith('d1', expect.objectContaining({ state: 'posted', url: 'https://www.linkedin.com/feed/update/urn:li:share:1' }));
    // The scheduled message goes away. A Post now card keeps its other actions after Undo expires.
    expect(dismissed).toHaveBeenCalledWith('scheduled-p1');
    expect(dismissed).not.toHaveBeenCalledWith('post-now-p1');
    // Settled: it is not read again.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('applies hint-only changes and the latest approved copies from another tab, preserving unsaved draft words and images', async () => {
    const { watchPost } = await import('./post-actions');
    const { wholePane } = await import('./post-rows');
    const item = { ...scheduled, id: 'delayed', publishAt: new Date(NOW - 1_000).toISOString(), text: 'Older approved copy', media: [image('old-approved')] };
    const approved = { ...item, text: 'Second tab approved **new text**', formatted: true as const, media: [image('second-approved', 'Approved alt text')] };
    const delivered = { ...approved, text: 'Most recently approved **delivered copy**', media: [image('delivered-approved', 'Latest approved alt text')] };
    opened.posts = [item];
    read.mockResolvedValueOnce({ ...item, waitingForDelivery: true })
      .mockResolvedValueOnce({ ...approved, rescheduledFor: new Date(NOW + 60_000).toISOString() })
      .mockResolvedValueOnce({ ...delivered, state: 'posted', url: 'https://www.linkedin.com/feed/update/urn:li:share:1' });
    watchPost(item, 'owner');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened.posts[0]).toMatchObject({ waitingForDelivery: true, text: item.text, media: item.media });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened.posts[0]?.waitingForDelivery).toBeUndefined();
    expect(opened.posts[0]?.rescheduledFor).toBe(new Date(NOW + 60_000).toISOString());
    expect(opened.posts[0]).toMatchObject({ text: approved.text, media: approved.media, formatted: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened.posts[0]).toMatchObject({ state: 'posted', text: delivered.text, media: delivered.media, formatted: true, url: 'https://www.linkedin.com/feed/update/urn:li:share:1' });
    expect(opened.posts[0]?.waitingForDelivery).toBeUndefined();
    expect(opened.posts[0]?.rescheduledFor).toBeUndefined();
    expect(opened.text).toBe('Unsaved editor text');
    expect(opened.media).toEqual(draftMedia);
    expect(wholePane({ text: opened.text, versions: {}, media: opened.media, posts: opened.posts })).toMatchObject({
      text: delivered.text, unposted: 'The earlier text was posted. Your changes were not.',
    });
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('discards a stale quick read when a new list observation or a local post update happened in the meantime', async () => {
    const { watchPost } = await import('./post-actions');
    const { postsSeen } = await import('./posts-seen');
    const item = { ...scheduled, id: 'stale-quick', publishAt: new Date(NOW - 1_000).toISOString() };
    opened.posts = [item];
    let resolve!: (post: Post) => void;
    read.mockReturnValueOnce(new Promise<Post>((done) => { resolve = done; }));
    read.mockResolvedValueOnce({ ...item, state: 'posted', text: 'Changed post' });
    watchPost(item, 'owner');
    await vi.advanceTimersByTimeAsync(1_000);
    postsSeen([{ ...item, waitingForDelivery: true } as never]);
    opened.posts = [{ ...item, waitingForDelivery: true, text: 'Changed post' }];
    resolve({ ...item, state: 'posted' });
    await vi.advanceTimersByTimeAsync(0);
    expect(setOpen).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(opened.posts[0]).toMatchObject({ waitingForDelivery: true, text: 'Changed post' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(opened.posts[0]).toMatchObject({ state: 'posted', text: 'Changed post' });
  });

  it('polls an overdue visible draft through hint changes, later time expiry, posting and settlement without replacing its words', async () => {
    const { watchVisibleDraftPosts } = await import('./post-actions');
    const item = { ...scheduled, id: 'slow-delivery', publishAt: new Date(NOW - 10 * 60_000).toISOString(), waitingForDelivery: true as const };
    const later = new Date(NOW + 20_000).toISOString();
    opened.posts = [item];
    const updated = { ...item, media: [image('other-approved')] };
    const delivered = { ...updated, text: 'Other tab approved final delivered text', media: [image('delivered-other')] };
    const reply = (post: Post) => ({ id: 'd1', posts: [post], text: 'Server copy', media: [image('server-draft')] });
    readDraft.mockResolvedValueOnce(reply({ ...item, waitingForDelivery: undefined, rescheduledFor: later }))
      .mockResolvedValueOnce(reply({ ...updated, waitingForDelivery: undefined, rescheduledFor: later }))
      .mockResolvedValueOnce(reply({ ...updated, waitingForDelivery: undefined }))
      .mockResolvedValueOnce(reply({ ...updated, waitingForDelivery: undefined, state: 'posting' }))
      .mockResolvedValueOnce(reply({ ...delivered, waitingForDelivery: undefined, state: 'posted' }));
    const stop = watchVisibleDraftPosts(saver, 'owner');
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(readDraft).toHaveBeenCalledTimes(1);
      expect(opened.posts[0]?.rescheduledFor).toBe(later);
      expect(opened.posts[0]?.waitingForDelivery).toBeUndefined();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(readDraft).toHaveBeenCalledTimes(2);
      expect(opened.posts[0]).toMatchObject({ text: updated.text, media: updated.media });
      await vi.advanceTimersByTimeAsync(15_000);
      expect(opened.posts[0]?.rescheduledFor).toBeUndefined();
      expect(opened.posts[0]?.publishAt).toBe(item.publishAt);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(opened.posts[0]?.state).toBe('posting');
      await vi.advanceTimersByTimeAsync(15_000);
      expect(opened.posts[0]?.state).toBe('posted');
      expect(opened.text).toBe('Unsaved editor text');
      expect(opened.media).toEqual(draftMedia);
      expect(opened.posts[0]).toMatchObject({ text: delivered.text, media: delivered.media });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(readDraft).toHaveBeenCalledTimes(5);
    } finally { stop(); }
  });

  it('accepts an outcome matching a concurrent list refresh without overwriting the list', async () => {
    const { watchVisibleDraftPosts } = await import('./post-actions');
    const { postsSeen } = await import('./posts-seen');
    const item = { ...scheduled, id: 'matching-list', publishAt: new Date(NOW - 600_000).toISOString() };
    opened.posts = [item];
    let resolve!: (draft: { id: string; posts: Post[] }) => void;
    readDraft.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const stop = watchVisibleDraftPosts(saver, 'owner');
    try {
      await vi.advanceTimersByTimeAsync(0);
      const latest = { ...item, waitingForDelivery: true as const };
      postsSeen([latest as never]);
      resolve({ id: 'd1', posts: [latest] });
      await vi.advanceTimersByTimeAsync(0);
      expect(opened.posts[0]?.waitingForDelivery).toBe(true);
      expect(changed).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('ignores an answer from a hidden draft and resumes only when visible again', async () => {
    const { watchVisibleDraftPosts } = await import('./post-actions');
    const item = { ...scheduled, id: 'hidden-delivery', publishAt: new Date(NOW - 600_000).toISOString() };
    opened.posts = [item];
    let resolve!: (draft: { id: string; posts: Post[] }) => void;
    readDraft.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    readDraft.mockResolvedValueOnce({ id: 'd1', posts: [{ ...item, state: 'posted' }] });
    const stop = watchVisibleDraftPosts(saver, 'owner');
    try {
      await vi.advanceTimersByTimeAsync(0);
      visibility = 'hidden';
      page.dispatchEvent(new Event('visibilitychange'));
      resolve({ id: 'd1', posts: [{ ...item, state: 'posted' }] });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(readDraft).toHaveBeenCalledTimes(1);
      expect(setOpen).not.toHaveBeenCalled();
      visibility = 'visible';
      page.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(readDraft).toHaveBeenCalledTimes(2);
      expect(opened.posts[0]?.state).toBe('posted');
    } finally { stop(); }
  });

  it('discards a visible response after an account change, and stops polling for the old account', async () => {
    const { watchVisibleDraftPosts } = await import('./post-actions');
    const item = { ...scheduled, id: 'owner-change', publishAt: new Date(NOW - 600_000).toISOString() };
    opened.posts = [item];
    let resolve!: (draft: { id: string; posts: Post[] }) => void;
    readDraft.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const stop = watchVisibleDraftPosts(saver, 'owner');
    try {
      await vi.advanceTimersByTimeAsync(0);
      signedIn = false;
      resolve({ id: 'd1', posts: [{ ...item, state: 'posted' }] });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(readDraft).toHaveBeenCalledTimes(1);
      expect(setOpen).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('does not poll a settled, held or person-only checking post when the draft is visible', async () => {
    const { watchVisibleDraftPosts } = await import('./post-actions');
    opened.posts = [
      { ...scheduled, id: 'posted', state: 'posted' },
      { ...scheduled, id: 'on-hold', state: 'on_hold' },
      { ...scheduled, id: 'person', state: 'checking', problem: 'unclear' },
    ];
    const stop = watchVisibleDraftPosts(saver, 'owner');
    try {
      await vi.advanceTimersByTimeAsync(60_000);
      expect(readDraft).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it('keeps one loop per post, and starts another after the first has ended', async () => {
    const { watchPost } = await import('./post-actions');
    read.mockResolvedValue({ ...scheduled, state: 'posted', postedAt: '2026-11-24T19:27:31Z' });
    const other = { ...scheduled, id: 'p2', draftId: 'd2' };
    opened.id = other.draftId;
    opened.posts = [other];
    read.mockResolvedValue({ ...other, state: 'posted' });
    watchPost(other, 'owner');
    watchPost(other, 'owner');
    await vi.advanceTimersByTimeAsync(32_000);
    expect(read).toHaveBeenCalledTimes(1);
    watchPost(other, 'owner');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
