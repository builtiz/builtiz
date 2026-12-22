import { describe, expect, it } from 'vitest';
import { clockTimeExists, earliestWords, timeFields, unappliedWords, type TimeFieldsInput } from './composer-time';
import { fromLocal, refuseTime, TIME_PASSED, TIME_TOO_SOON } from './schedule-times';

const LA = 'America/Los_Angeles';
const at = (date: string, time: string) => fromLocal({ date, time }, LA)!;
const now = at('2026-11-23', '10:00');
const base: TimeFieldsInput = { post: null, askedAt: null, offeredAt: at('2026-11-23', '12:30'), typed: null, pressed: false, problem: null, zone: LA, now };

describe('the composer date and time fields', () => {
  it('a new draft shows the next open time, and nothing until it is known', () => {
    expect(timeFields(base)).toMatchObject({ shown: { date: '2026-11-23', time: '12:30' }, at: at('2026-11-23', '12:30'), refusal: null });
    expect(timeFields({ ...base, offeredAt: null })).toMatchObject({ shown: null, at: null });
  });

  it('a time asked for in the Calendar wins while it can be used; once it passed, the next open time and a note', () => {
    expect(timeFields({ ...base, askedAt: at('2026-11-24', '09:00') }).shown).toEqual({ date: '2026-11-24', time: '09:00' });
    const passed = timeFields({ ...base, askedAt: at('2026-11-23', '09:00') });
    expect(passed.shown).toEqual({ date: '2026-11-23', time: '12:30' });
    expect(passed.note).toBe('Mon, Nov 23. Times in Los Angeles. That time has passed. This is the next open time.');
  });

  it('what the person typed stays, whatever the offered time becomes', () => {
    const typed = { date: '2026-11-25', time: '08:05' };
    expect(timeFields({ ...base, typed, offeredAt: at('2026-11-23', '17:00') }).shown).toEqual(typed);
    expect(timeFields({ ...base, typed }).note).toBe('Wed, Nov 25. Times in Los Angeles.');
  });

  it('a typed time that has passed is refused as it is typed; an untouched one only after a press', () => {
    expect(timeFields({ ...base, typed: { date: '2026-11-23', time: '09:00' } }).refusal).toBe(TIME_PASSED);
    const late = { ...base, now: at('2026-11-23', '12:31') };
    expect(timeFields(late).refusal).toBeNull();
    expect(timeFields({ ...late, pressed: true }).refusal).toBe(TIME_PASSED);
    expect(timeFields({ ...base, problem: 'Builtiz did not answer.' }).refusal).toBe('Builtiz did not answer.');
  });

  it('a scheduled post shows its time; only another time counts as changed', () => {
    const post = { publishAt: new Date(at('2026-11-24', '09:15')).toISOString() };
    expect(timeFields({ ...base, post })).toMatchObject({ shown: { date: '2026-11-24', time: '09:15' }, timeChanged: false, refusal: null });
    expect(timeFields({ ...base, post, typed: { date: '2026-11-24', time: '09:15' } }).timeChanged).toBe(false);
    expect(timeFields({ ...base, post, typed: { date: '2026-11-24', time: '10:00' } }).timeChanged).toBe(true);
    // Typed back to a time that passed: refused, since it would change the post.
    expect(timeFields({ ...base, post, typed: { date: '2026-11-23', time: '09:00' } })).toMatchObject({ timeChanged: true, refusal: TIME_PASSED });
  });

  it('retains the exact published time on an unchanged edit and accepts the other occurrence only when chosen', () => {
    const typed = { date: '2027-11-07', time: '01:30' };
    const earlier = Date.parse('2027-11-07T08:30:00Z');
    const later = Date.parse('2027-11-07T09:30:28.513Z');
    const post = { publishAt: new Date(later).toISOString() };
    const overlap = { ...base, now: at('2027-11-06', '12:00') };
    expect(timeFields({ ...overlap, post, typed, pressed: true })).toMatchObject({ at: later, timeChanged: false, refusal: null });
    expect(timeFields({ ...overlap, post, typed: { ...typed, occurrence: earlier } })).toMatchObject({ at: earlier, timeChanged: true, refusal: null });
    expect(timeFields({ ...overlap, typed, pressed: true })).toMatchObject({ at: null, clock: { occurrences: [earlier, later - 28513] } });
    expect(timeFields({ ...overlap, typed: { ...typed, occurrence: later - 28513 } }).at).toBe(later - 28513);
  });

  it('blocks a skipped time and offers a correction that must be chosen', () => {
    const spring = { ...base, now: at('2027-03-10', '10:00'), typed: { date: '2027-03-14', time: '02:30' } };
    expect(clockTimeExists(spring.typed, LA)).toBe(false);
    expect(timeFields(spring)).toMatchObject({
      at: null,
      refusal: 'That time is skipped when the clock changes. Choose another time.',
      clock: { correction: { fields: { date: '2027-03-14', time: '03:30' }, label: 'Use 3:30 AM' } },
    });
    expect(timeFields({ ...spring, typed: timeFields(spring).clock!.correction!.fields }).at).toBe(Date.parse('2027-03-14T10:30:00Z'));
    expect(clockTimeExists({ date: '2027-03-14', time: '03:30' }, LA)).toBe(true);
  });
});

describe('what is not in the post yet', () => {
  it('is said in one line beside Update post', () => {
    expect(unappliedWords({ words: true, time: false })).toBe('This post will still be posted with the old text. Press Update post to use your edits.');
    expect(unappliedWords({ words: false, time: true })).toBe('The time is not changed yet. Press Update post to use the new time.');
    expect(unappliedWords({ words: true, time: true })).toBe('This post still has its old text and time. Press Update post to use your changes.');
    expect(unappliedWords({ words: false, time: false })).toBeNull();
  });
});

describe('a time that is still ahead but too near says the rule, not that it passed', () => {
  it('says "passed" only for a time that has passed', () => {
    const now = Date.parse('2026-11-24T21:01:30Z');
    expect(refuseTime(now - 1, now)).toBe(TIME_PASSED);
    expect(refuseTime(now + 30_000, now)).toBe(TIME_TOO_SOON);
    expect(refuseTime(now + 90_000, now)).toBe(TIME_TOO_SOON);
    expect(refuseTime(now + 120_000, now)).toBeNull();
    expect(TIME_TOO_SOON).toBe('Choose a time at least 2 minutes from now.');
  });
});

describe('the earliest time, said under the time field', () => {
  it('names the earliest time Builtiz takes, at least 2 minutes ahead on the next 5-minute mark', () => {
    // 10:00 now: the earliest is 10:05.
    expect(timeFields(base).earliest).toBe('Earliest 10:05 AM');
    expect(earliestWords(at('2026-11-23', '14:03'), LA)).toBe('Earliest 2:05 PM');
    expect(earliestWords(at('2026-11-23', '14:04'), LA)).toBe('Earliest 2:10 PM');
  });

  it('is said only for the date it is on: under another date it would read as that day\'s earliest', () => {
    expect(timeFields({ ...base, typed: { date: '2026-11-25', time: '09:00' } }).earliest).toBe('');
    expect(timeFields({ ...base, typed: { date: '2026-11-23', time: '11:00' } }).earliest).toBe('Earliest 10:05 AM');
    // Near midnight the earliest falls on the next day: it is said under that day.
    const late = at('2026-11-23', '23:58');
    expect(timeFields({ ...base, now: late, typed: { date: '2026-11-24', time: '09:00' } }).earliest).toBe('Earliest 12:00 AM');
    expect(timeFields({ ...base, now: late, typed: { date: '2026-11-23', time: '23:59' } }).earliest).toBe('');
    // Before the fields are known: said.
    expect(timeFields({ ...base, offeredAt: null }).earliest).toBe('Earliest 10:05 AM');
  });

  it('the refusal of a time too soon clears as soon as the time typed can be used', () => {
    const tooSoon = timeFields({ ...base, typed: { date: '2026-11-23', time: '10:01' } });
    expect(tooSoon.refusal).toBe(TIME_TOO_SOON);
    expect(timeFields({ ...base, typed: { date: '2026-11-23', time: '10:05' } }).refusal).toBeNull();
  });
});
