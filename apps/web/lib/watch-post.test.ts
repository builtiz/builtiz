import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Post } from '@builtiz/contracts';

const read = vi.fn();
const setOpen = vi.fn();
const changed = vi.fn();
vi.mock('./posts-api', async (importOriginal) => ({ ...(await importOriginal<object>()), readPost: (...args: unknown[]) => read(...args) }));
vi.mock('./use-draft-saver', () => ({ setOpenDraftPost: (...args: unknown[]) => setOpen(...args), openDraftPost: () => null }));
vi.mock('./session-store', () => ({ theSession: () => ({ stillSignedInAs: () => true }) }));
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
    read.mockReset();
    setOpen.mockReset();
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
    // The messages that still offered Undo go away with the outcome.
    expect(dismissed).toHaveBeenCalledWith('scheduled-p1');
    expect(dismissed).toHaveBeenCalledWith('post-now-p1');
    // Settled: it is not read again.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps one loop per post, and starts another after the first has ended', async () => {
    const { watchPost } = await import('./post-actions');
    read.mockResolvedValue({ ...scheduled, state: 'posted', postedAt: '2026-11-24T19:27:31Z' });
    const other = { ...scheduled, id: 'p2', draftId: 'd2' };
    watchPost(other, 'owner');
    watchPost(other, 'owner');
    await vi.advanceTimersByTimeAsync(32_000);
    expect(read).toHaveBeenCalledTimes(1);
    watchPost(other, 'owner');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
