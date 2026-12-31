import { addDays, fromLocal, toLocal } from './schedule-times';

/**
 * The times of day Builtiz offers first, on the account's clock. Until a person sets posting times of their own
 * (a later slice), these three are the defaults: morning, lunch and the end of the working day.
 */
export const DEFAULT_TIMES = ['09:00', '12:30', '17:00'] as const;

/** A time is taken when another post goes out this close to it. */
export const TAKEN_WITHIN_MS = 30 * 60_000;
/** The first free time is at least this far ahead, so there is time to look at the post before it goes. */
export const AHEAD_MS = 10 * 60_000;
/** How far ahead to look for a free time. Beyond it, the first default time after `AHEAD_MS` is offered. */
export const LOOK_DAYS = 30;

/**
 * The time the Schedule button offers: the first default time of day, from 10 minutes from now, with no other post
 * within 30 minutes of it. `taken` are the times of the account's posts that are still to go out. One press
 * schedules at this time; the person can change it first.
 */
export function nextFreeTime(now: number, zone: string, taken: readonly number[]): number {
  const today = toLocal(now, zone).date;
  let first: number | null = null;
  for (let day = 0; day <= LOOK_DAYS; day += 1) {
    const date = addDays(today, day);
    for (const time of DEFAULT_TIMES) {
      const at = fromLocal({ date, time }, zone);
      if (at === null || at < now + AHEAD_MS) continue;
      first ??= at;
      if (!taken.some((other) => Math.abs(other - at) < TAKEN_WITHIN_MS)) return at;
    }
  }
  return first!;
}

/** A personal weekly slot, in the account's local time. Missing or full slots leave the usual defaults available. */
export function nextPreferredTime(now: number, zone: string, taken: readonly number[], slots: readonly { weekday: number; time: string }[]): number | null {
  if (!slots.length) return null;
  const today = toLocal(now, zone).date;
  for (let day = 0; day <= LOOK_DAYS; day += 1) {
    const date = addDays(today, day);
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    const times = slots.filter(slot => slot.weekday === weekday).map(slot => slot.time).sort();
    for (const time of times) {
      const at = fromLocal({ date, time }, zone);
      if (at === null || at < now + AHEAD_MS || toLocal(at, zone).time !== time) continue;
      if (!taken.some(other => Math.abs(other - at) < TAKEN_WITHIN_MS)) return at;
    }
  }
  return null;
}
