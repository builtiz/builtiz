import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchCheckoutStatus, watchPlanDeadline } from './checkout-status-watch';

let page: EventTarget & { hidden: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('checking an existing checkout', () => {
  it.each([45_000, 52_000, 60_000])('can confirm a payment settled at %d ms without a manual check', async (settledAt) => {
    const times: number[] = [];
    const finished = vi.fn();
    const stop = watchCheckoutStatus(async () => {
      times.push(Date.now());
      // The caller stops waiting after its status read confirms a stored subscription.
      if (Date.now() >= settledAt) stop();
    }, finished);
    await vi.advanceTimersByTimeAsync(62_000);
    expect(times).toEqual([2_000, 6_000, 14_000, 30_000, 62_000]);
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(times).toHaveLength(5);
  });

  it('stops and offers the caller its existing manual recovery path after six checks', async () => {
    const times: number[] = [];
    const finished = vi.fn();
    const stop = watchCheckoutStatus(async () => { times.push(Date.now()); }, finished);
    await vi.advanceTimersByTimeAsync(94_000);
    expect(times).toEqual([2_000, 6_000, 14_000, 30_000, 62_000, 94_000]);
    expect(finished).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(times).toHaveLength(6);
    expect(finished).toHaveBeenCalledTimes(1);
    stop();
  });

  it('keeps the last check when a manual refresh returns an older pending snapshot', async () => {
    const times: number[] = [];
    const finished = vi.fn();
    let busy = false;
    let settled = false;
    const stop = watchCheckoutStatus(async () => {
      if (busy) return 'busy' as const;
      times.push(Date.now());
      if (settled) stop();
    }, finished);
    await vi.advanceTimersByTimeAsync(85_000);
    busy = true; // The manual refresh captured a pending order before settlement.
    await vi.advanceTimersByTimeAsync(6_000);
    settled = true;
    await vi.advanceTimersByTimeAsync(6_500);
    expect(times).toEqual([2_000, 6_000, 14_000, 30_000, 62_000]);
    expect(finished).not.toHaveBeenCalled();
    busy = false; // The stale response leaves the page waiting.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(times).toEqual([2_000, 6_000, 14_000, 30_000, 62_000, 98_000]);
    expect(finished).not.toHaveBeenCalled();
  });

  it('drops a deferred check if the manual refresh resolves the order or the page leaves', async () => {
    const read = vi.fn(async () => 'busy' as const);
    const finished = vi.fn();
    const stop = watchCheckoutStatus(read, finished);
    await vi.advanceTimersByTimeAsync(2_000);
    stop();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(finished).not.toHaveBeenCalled();
  });

  it('waits while hidden without spending the budget or stacking reads', async () => {
    page.hidden = true;
    const read = vi.fn(async () => {});
    const stop = watchCheckoutStatus(read, vi.fn());
    await vi.advanceTimersByTimeAsync(90_000);
    expect(read).not.toHaveBeenCalled();
    page.dispatchEvent(new Event('visibilitychange'));
    expect(read).not.toHaveBeenCalled();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not queue another read if the account leaves while a check is in flight', async () => {
    let finishRead!: () => void;
    const read = vi.fn(() => new Promise<void>((resolve) => { finishRead = resolve; }));
    const finished = vi.fn();
    const stop = watchCheckoutStatus(read, finished);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
    finishRead();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(finished).not.toHaveBeenCalled();
  });
});

describe('checking a plan at its next change', () => {
  it('checks a distant cancellation once, without overflowing a browser timer', () => {
    const read = vi.fn();
    const year = 365 * 24 * 60 * 60 * 1000;
    watchPlanDeadline(new Date(year).toISOString(), read);
    vi.advanceTimersByTime(year - 1);
    expect(read).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(read).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(year);
    expect(read).toHaveBeenCalledOnce();
  });

  it('does not repeat past dates or refresh after a different plan replaced this one', () => {
    const read = vi.fn();
    watchPlanDeadline(null, read);
    watchPlanDeadline(new Date(0).toISOString(), read);
    watchPlanDeadline(new Date(-1).toISOString(), read);
    const stop = watchPlanDeadline(new Date(1_000).toISOString(), read);
    stop();
    vi.advanceTimersByTime(5_000);
    expect(read).not.toHaveBeenCalled();
  });
});
