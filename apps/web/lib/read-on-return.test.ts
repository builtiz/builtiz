import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readOnReturn, READ_AGAIN_MS } from './read-on-return';

/** A page with a tab that can be hidden and a window that can take focus. */
function page() {
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const window = new EventTarget();
  return {
    document,
    window,
    hide: () => {
      document.visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    },
    show: () => {
      document.visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    },
    focus: () => window.dispatchEvent(new Event('focus')),
    pageShown: (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })),
  };
}

describe('readOnReturn: Settings reads its list again when the person comes back (code review, 9 Dec)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads when the tab is shown again, and once more a moment later for an app that finishes after the person looked', () => {
    const tab = page();
    const read = vi.fn();
    readOnReturn(tab, read);
    tab.hide();
    expect(read).not.toHaveBeenCalled();
    tab.show();
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(READ_AGAIN_MS);
    expect(read).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads when the window takes focus back from another app (a terminal leaves the tab visible)', () => {
    const tab = page();
    const read = vi.fn();
    readOnReturn(tab, read);
    tab.focus();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('checks a page restored from the browser back-forward cache and ignores a first page show', () => {
    const tab = page();
    const read = vi.fn();
    const stop = readOnReturn(tab, read);
    tab.pageShown(false);
    expect(read).not.toHaveBeenCalled();
    tab.pageShown(true);
    tab.focus();
    expect(read).toHaveBeenCalledTimes(1);
    stop();
    tab.pageShown(true);
    vi.advanceTimersByTime(READ_AGAIN_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads once for a tab switch, which fires both signals', () => {
    const tab = page();
    const read = vi.fn();
    readOnReturn(tab, read);
    tab.hide();
    tab.show();
    tab.focus();
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(READ_AGAIN_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('skips the later read if the person left again, and stops when the screen closes', () => {
    const tab = page();
    const read = vi.fn();
    const stop = readOnReturn(tab, read);
    tab.focus();
    tab.hide();
    vi.advanceTimersByTime(READ_AGAIN_MS);
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    tab.show();
    expect(read).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(READ_AGAIN_MS);
    tab.hide();
    tab.show();
    tab.focus();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
