import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { billingTimeWords, fetchPlanUsage, readPlanUsage } from './plan-usage';

const sample = {
  plan: 'builder', startsAt: '2026-12-14T09:30:00.000Z', resetsAt: '2027-01-14T09:30:00.000Z',
  other: { used: 7, limit: null }, x: { used: 150, limit: 150 }, xLinks: { used: 25, limit: 25 },
};

afterEach(() => {
  readAccountWith(() => null);
  vi.unstubAllGlobals();
});

describe('monthly usage response', () => {
  it('reads usage, including unlimited allowance and a full X allowance', () => {
    expect(readPlanUsage({ usage: sample })).toEqual(sample);
    expect(readPlanUsage({ usage: null })).toBeNull();
  });

  it('keeps reservations counted after a payment stops X or an allowance is reduced', () => {
    const paused = { ...sample, x: { used: 150, limit: 0 }, xLinks: { used: 25, limit: 0 } };
    expect(readPlanUsage({ usage: paused })).toEqual(paused);
  });

  it.each([
    {},
    { usage: { ...sample, resetsAt: sample.startsAt } },
    { usage: { ...sample, x: { used: -1, limit: 150 } } },
    { usage: { ...sample, xLinks: { used: 151, limit: 25 } } },
    { usage: { ...sample, other: { used: 1.5, limit: null } } },
  ])('rejects a malformed or inconsistent snapshot', (value) => {
    expect(() => readPlanUsage(value)).toThrow();
  });

  it('uses a private read and never returns an earlier account’s snapshot', async () => {
    readAccountWith(() => 'first');
    const fetcher = vi.fn(async () => {
      readAccountWith(() => 'second');
      return Response.json({ usage: sample });
    });
    vi.stubGlobal('fetch', fetcher);
    await expect(fetchPlanUsage('first', new AbortController().signal)).rejects.toMatchObject({ status: 401 });
    expect(fetcher).toHaveBeenCalledWith('/api/plan/usage', expect.objectContaining({
      headers: { 'x-builtiz-account': 'first' }, cache: 'no-store',
    }));
  });
});

describe('billing dates', () => {
  it('shows the full account-local date, time and timezone across UTC midnight', () => {
    expect(billingTimeWords('2027-01-01T00:30:00.000Z', 'America/Los_Angeles')).toBe('Dec 31, 2026, 4:30 PM PST');
    expect(billingTimeWords('2027-01-01T00:30:00.000Z', 'UTC')).toBe('Jan 1, 2027, 12:30 AM UTC');
  });
});
