import { describe, expect, it } from 'vitest';
import { nextFreeTime, nextPreferredTime } from './next-free-time';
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

describe('weekly preferred posting slots', () => {
  it('uses the next non-conflicting local slot, regardless of list order', () => {
    const slots = [{ weekday: 1, time: '15:00' }, { weekday: 1, time: '10:00' }, { weekday: 3, time: '09:00' }];
    const now = at('2026-11-23', '07:00');
    expect(local(nextPreferredTime(now, LA, [], slots)!)).toEqual({ date: '2026-11-23', time: '10:00' });
    expect(local(nextPreferredTime(now, LA, [at('2026-11-23', '09:45')], slots)!)).toEqual({ date: '2026-11-23', time: '15:00' });
    expect(local(nextPreferredTime(at('2026-11-23', '14:55'), LA, [], slots)!)).toEqual({ date: '2026-11-25', time: '09:00' });
  });
  it('skips nonexistent spring-forward times instead of shifting the slot', () => {
    const slots = [{ weekday: 0, time: '02:30' }];
    expect(local(nextPreferredTime(at('2026-03-08', '01:00'), LA, [], slots)!)).toEqual({ date: '2026-03-15', time: '02:30' });
  });
  it('leaves the ordinary next-time option when a saved slot is absent or filled', () => {
    const now = at('2026-11-23', '07:00');
    expect(nextPreferredTime(now, LA, [], [])).toBeNull();
    expect(nextPreferredTime(now, LA, ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'].map(day => at(day, '09:00')), [{weekday: 1, time: '09:00'}])).toBeNull();
  });
});
