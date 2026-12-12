import { describe, expect, it } from 'vitest';
import { addMonths, planMonth } from '../src/billing/plans.js';

/**
 * Each person's own month (Launch 1b, Register 11 Dec 2026, 8 and 10 to 12): the windows every plan count asks.
 * Pure: no database, no clock.
 */

const at = (iso: string) => new Date(iso);
const iso = (window: { start: Date; next: Date }) => ({ start: window.start.toISOString(), next: window.next.toISOString() });
const free = (monthFrom: string) => ({ monthFrom: at(monthFrom) });
const MS = 1;

describe('planMonth', () => {
  it('an anchor on the 31st: 31 Jan, 28 Feb, 31 Mar, 30 Apr, and 29 Feb in a leap year; no drift after 24 months', () => {
    const anchor = '2027-01-31T09:00:00.000Z';
    expect(iso(planMonth(free(anchor), at('2027-02-15T00:00:00.000Z')))).toEqual({ start: '2027-01-31T09:00:00.000Z', next: '2027-02-28T09:00:00.000Z' });
    expect(iso(planMonth(free(anchor), at('2027-03-01T00:00:00.000Z')))).toEqual({ start: '2027-02-28T09:00:00.000Z', next: '2027-03-31T09:00:00.000Z' });
    expect(iso(planMonth(free(anchor), at('2027-04-10T00:00:00.000Z')))).toEqual({ start: '2027-03-31T09:00:00.000Z', next: '2027-04-30T09:00:00.000Z' });
    expect(iso(planMonth(free(anchor), at('2028-02-29T10:00:00.000Z')))).toEqual({ start: '2028-02-29T09:00:00.000Z', next: '2028-03-31T09:00:00.000Z' });
    // 24 months on, still the 31st where the month has one.
    expect(iso(planMonth(free(anchor), at('2029-01-31T09:00:00.000Z')))).toEqual({ start: '2029-01-31T09:00:00.000Z', next: '2029-02-28T09:00:00.000Z' });
    expect(addMonths(at(anchor), 24).toISOString()).toBe('2029-01-31T09:00:00.000Z');
  });

  it('every hour over three years sits in its own window, and the windows tile with no gap or overlap', () => {
    const plan = free('2027-01-31T09:00:00.000Z');
    let last = planMonth(plan, plan.monthFrom);
    for (let t = plan.monthFrom.getTime(); t < plan.monthFrom.getTime() + 3 * 366 * 86_400_000; t += 3_600_000) {
      const window = planMonth(plan, new Date(t));
      expect(window.start.getTime()).toBeLessThanOrEqual(t);
      expect(window.next.getTime()).toBeGreaterThan(t);
      if (window.start.getTime() !== last.start.getTime()) expect(window.start.getTime()).toBe(last.next.getTime());
      last = window;
    }
  });

  it('anchors on the 29th and 30th through February', () => {
    expect(iso(planMonth(free('2027-01-29T00:00:00.000Z'), at('2027-02-28T12:00:00.000Z')))).toEqual({ start: '2027-02-28T00:00:00.000Z', next: '2027-03-29T00:00:00.000Z' });
    expect(iso(planMonth(free('2027-01-30T00:00:00.000Z'), at('2027-02-27T12:00:00.000Z')))).toEqual({ start: '2027-01-30T00:00:00.000Z', next: '2027-02-28T00:00:00.000Z' });
    expect(iso(planMonth(free('2028-01-30T00:00:00.000Z'), at('2028-02-29T12:00:00.000Z')))).toEqual({ start: '2028-02-29T00:00:00.000Z', next: '2028-03-30T00:00:00.000Z' });
  });

  it('1 ms before an edge is the month before; the edge itself is the next month', () => {
    const plan = free('2027-01-14T15:32:00.000Z');
    const edge = at('2027-02-14T15:32:00.000Z');
    expect(planMonth(plan, new Date(edge.getTime() - MS)).next).toEqual(edge);
    expect(planMonth(plan, edge).start).toEqual(edge);
  });

  it('Free never looks before monthFrom: a time before it counts in the first month', () => {
    const plan = free('2027-03-10T12:00:00.000Z');
    expect(iso(planMonth(plan, at('2027-03-10T08:00:00.000Z')))).toEqual({ start: '2027-03-10T12:00:00.000Z', next: '2027-04-10T12:00:00.000Z' });
  });

  it('a paid plan before its period start counts back from it (a claim racing a renewal)', () => {
    const plan = { monthFrom: at('2027-01-20T10:00:00.000Z'), period: { startsAt: at('2027-01-20T10:00:00.000Z'), endsAt: at('2027-02-20T10:00:00.000Z'), interval: 'month' as const } };
    expect(iso(planMonth(plan, at('2027-01-19T10:00:00.000Z')))).toEqual({ start: '2026-12-20T10:00:00.000Z', next: '2027-01-20T10:00:00.000Z' });
  });

  it('a monthly plan: the period is the month, whatever its length; past it, months from its end', () => {
    // Paddle's own dates, even if they are not exactly a month apart.
    const plan = { monthFrom: at('2026-12-20T10:00:00.000Z'), period: { startsAt: at('2026-12-20T10:00:00.000Z'), endsAt: at('2027-01-20T11:00:00.000Z'), interval: 'month' as const } };
    expect(iso(planMonth(plan, at('2027-01-19T10:00:00.000Z')))).toEqual({ start: '2026-12-20T10:00:00.000Z', next: '2027-01-20T11:00:00.000Z' });
    expect(iso(planMonth(plan, at('2027-01-21T10:00:00.000Z')))).toEqual({ start: '2027-01-20T11:00:00.000Z', next: '2027-02-20T11:00:00.000Z' });
    expect(iso(planMonth(plan, at('2027-04-01T00:00:00.000Z')))).toEqual({ start: '2027-03-20T11:00:00.000Z', next: '2027-04-20T11:00:00.000Z' });
  });

  it('a yearly plan: 12 months from the period start, the last ending with the period; then months from its end', () => {
    const plan = { monthFrom: at('2027-01-31T09:00:00.000Z'), period: { startsAt: at('2027-01-31T09:00:00.000Z'), endsAt: at('2028-01-31T09:00:00.000Z'), interval: 'year' as const } };
    expect(iso(planMonth(plan, at('2027-06-15T00:00:00.000Z')))).toEqual({ start: '2027-05-31T09:00:00.000Z', next: '2027-06-30T09:00:00.000Z' });
    expect(iso(planMonth(plan, at('2027-12-31T10:00:00.000Z')))).toEqual({ start: '2027-12-31T09:00:00.000Z', next: '2028-01-31T09:00:00.000Z' });
    // Past the year: months, not a year-long window.
    expect(iso(planMonth(plan, at('2028-02-15T00:00:00.000Z')))).toEqual({ start: '2028-01-31T09:00:00.000Z', next: '2028-02-29T09:00:00.000Z' });
    // A period that ends early (a change of plan): the last month ends with it.
    const short = { ...plan, period: { ...plan.period, endsAt: at('2027-06-10T00:00:00.000Z') } };
    expect(iso(planMonth(short, at('2027-06-05T00:00:00.000Z')))).toEqual({ start: '2027-05-31T09:00:00.000Z', next: '2027-06-10T00:00:00.000Z' });
  });

  it('a yearly period longer than 12 months has 12 months, never a 13th short one: the 12th runs to the period end', () => {
    // Paddle's year ends 2 days and an hour after 12 months from the start (a date change): those 2 days join month 12.
    const plan = { monthFrom: at('2027-01-31T09:00:00.000Z'), period: { startsAt: at('2027-01-31T09:00:00.000Z'), endsAt: at('2028-02-02T10:00:00.000Z'), interval: 'year' as const } };
    expect(iso(planMonth(plan, at('2027-12-31T09:00:00.000Z')))).toEqual({ start: '2027-12-31T09:00:00.000Z', next: '2028-02-02T10:00:00.000Z' });
    expect(iso(planMonth(plan, at('2028-01-31T09:00:00.000Z')))).toEqual({ start: '2027-12-31T09:00:00.000Z', next: '2028-02-02T10:00:00.000Z' });
    expect(iso(planMonth(plan, at('2028-02-02T09:59:59.999Z')))).toEqual({ start: '2027-12-31T09:00:00.000Z', next: '2028-02-02T10:00:00.000Z' });
    // The period end itself: months from the end, as before.
    expect(planMonth(plan, at('2028-02-02T10:00:00.000Z')).start.toISOString()).toBe('2028-02-02T10:00:00.000Z');
    // Every hour of the period: exactly 12 windows, each starting where the one before ends, the last at the period end.
    const windows = new Map<number, number>();
    for (let t = plan.period.startsAt.getTime(); t < plan.period.endsAt.getTime(); t += 3_600_000) {
      const window = planMonth(plan, new Date(t));
      windows.set(window.start.getTime(), window.next.getTime());
    }
    const tiles = [...windows].sort(([a], [b]) => a - b);
    expect(tiles).toHaveLength(12);
    expect(tiles[0]![0]).toBe(plan.period.startsAt.getTime());
    for (let i = 1; i < tiles.length; i += 1) expect(tiles[i]![0]).toBe(tiles[i - 1]![1]);
    expect(tiles[11]![1]).toBe(plan.period.endsAt.getTime());
    // A period that ends on the 12th month's start: 11 months, none empty.
    const eleven = { ...plan, period: { ...plan.period, endsAt: addMonths(plan.period.startsAt, 11) } };
    expect(iso(planMonth(eleven, at('2027-12-30T09:00:00.000Z')))).toEqual({ start: '2027-11-30T09:00:00.000Z', next: '2027-12-31T09:00:00.000Z' });
  });
});
