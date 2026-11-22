import { describe, expect, it } from 'vitest';
import { nextFreeTime } from './next-free-time';
import { fromLocal, toLocal } from './schedule-times';

const LA = 'America/Los_Angeles';
const at = (date: string, time: string, zone = LA) => fromLocal({ date, time }, zone)!;
const local = (instant: number, zone = LA) => toLocal(instant, zone);

describe('the time the Schedule button offers', () => {
  it('is the next default time of day at least 10 minutes away', () => {
    expect(local(nextFreeTime(at('2026-11-23', '07:00'), LA, []))).toEqual({ date: '2026-11-23', time: '09:00' });
    expect(local(nextFreeTime(at('2026-11-23', '08:55'), LA, []))).toEqual({ date: '2026-11-23', time: '12:30' });
    expect(local(nextFreeTime(at('2026-11-23', '18:00'), LA, []))).toEqual({ date: '2026-11-24', time: '09:00' });
  });

  it('skips a time another post already has, within half an hour', () => {
    const now = at('2026-11-23', '07:00');
    const taken = [at('2026-11-23', '09:15'), at('2026-11-23', '12:30')];
    expect(local(nextFreeTime(now, LA, taken))).toEqual({ date: '2026-11-23', time: '17:00' });
    // 40 minutes away does not take it.
    expect(local(nextFreeTime(now, LA, [at('2026-11-23', '09:40')]))).toEqual({ date: '2026-11-23', time: '09:00' });
  });

  it('is on the account clock, not the browser one', () => {
    const now = Date.UTC(2026, 10, 23, 2, 0); // 7:30 AM in Kolkata, still the day before in Los Angeles
    expect(local(nextFreeTime(now, 'Asia/Kolkata', []), 'Asia/Kolkata')).toEqual({ date: '2026-11-23', time: '09:00' });
  });

  it('keeps 9:00 on the day the clocks change', () => {
    expect(local(nextFreeTime(at('2026-11-01', '03:00'), LA, []))).toEqual({ date: '2026-11-01', time: '09:00' });
    expect(local(nextFreeTime(at('2026-03-08', '01:00'), LA, []))).toEqual({ date: '2026-03-08', time: '09:00' });
  });

  it('offers the first default time when every day for a month is full', () => {
    const now = at('2026-11-23', '07:00');
    const taken: number[] = [];
    for (let i = 0; i < 31 * 24 * 4; i += 1) taken.push(now + i * 15 * 60_000);
    expect(local(nextFreeTime(now, LA, taken))).toEqual({ date: '2026-11-23', time: '09:00' });
  });
});
