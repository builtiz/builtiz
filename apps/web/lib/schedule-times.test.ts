import { describe, expect, it } from 'vitest';
import {
  aheadGroup,
  shortWhenWords,
  zoneName,
  readFields,
  readScheduleTime,
  scheduleTimeProblem,
  scheduleTimeWords,
  timesInWords,
  offsetWords,
  cityOf,
  earliestTime,
  fromLocal,
  pastGroup,
  presets,
  refuseTime,
  rowWords,
  startingTime,
  TIME_PASSED,
  TIME_TOO_SOON,
  TOO_FAR,
  toLocal,
  upToStep,
  whenWithCity,
  whenWords,
  zoneLabel,
  zoneSentence,
} from './schedule-times';

const LA = 'America/Los_Angeles';
const KOLKATA = 'Asia/Kolkata';
const AUCKLAND = 'Pacific/Auckland';
const at = (iso: string) => Date.parse(iso);
/** Saturday, Nov 21, 2026, 3:02 PM in Los Angeles. */
const NOW = at('2026-11-21T23:02:00Z');

describe('a date and a time typed in the account zone', () => {
  it('means one moment, in zones behind and ahead of UTC', () => {
    expect(fromLocal({ date: '2026-11-22', time: '09:00' }, LA)).toBe(at('2026-11-22T17:00:00Z'));
    expect(fromLocal({ date: '2026-11-22', time: '09:00' }, KOLKATA)).toBe(at('2026-11-22T03:30:00Z'));
    expect(fromLocal({ date: '2026-11-22', time: '09:00' }, AUCKLAND)).toBe(at('2026-11-21T20:00:00Z'));
    expect(fromLocal({ date: '2026-11-22', time: '09:00' }, 'UTC')).toBe(at('2026-11-22T09:00:00Z'));
  });

  it('goes back to the same date and time', () => {
    for (const zone of [LA, KOLKATA, AUCKLAND, 'Asia/Kathmandu', 'Europe/London']) {
      for (const local of [
        { date: '2026-11-22', time: '00:00' },
        { date: '2026-12-31', time: '23:55' },
        { date: '2027-01-01', time: '00:05' },
        { date: '2027-07-15', time: '12:00' },
      ]) {
        expect([zone, toLocal(fromLocal(local, zone)!, zone)]).toEqual([zone, local]);
      }
    }
  });

  it('is the first of the two when the clocks go back and the hour happens twice', () => {
    // Los Angeles goes back from 2:00 AM PDT to 1:00 AM PST on Nov 1, 2026: 1:30 AM happens twice.
    expect(fromLocal({ date: '2026-11-01', time: '01:30' }, LA)).toBe(at('2026-11-01T08:30:00Z'));
    // Auckland goes back on Apr 4, 2027, from 3:00 AM to 2:00 AM.
    expect(fromLocal({ date: '2027-04-04', time: '02:30' }, AUCKLAND)).toBe(at('2027-04-03T13:30:00Z'));
  });

  it('moves on by the jump when the clocks go forward and the time never happens', () => {
    // Los Angeles jumps from 2:00 AM to 3:00 AM on Mar 14, 2027: 2:30 AM becomes 3:30 AM.
    const moved = fromLocal({ date: '2027-03-14', time: '02:30' }, LA)!;
    expect(toLocal(moved, LA)).toEqual({ date: '2027-03-14', time: '03:30' });
    // Auckland jumps from 2:00 AM to 3:00 AM on Sep 27, 2026.
    expect(toLocal(fromLocal({ date: '2026-09-27', time: '02:15' }, AUCKLAND)!, AUCKLAND)).toEqual({ date: '2026-09-27', time: '03:15' });
  });

  it('is nothing when the date or time cannot be read, or the day does not exist', () => {
    expect(fromLocal({ date: '', time: '09:00' }, LA)).toBeNull();
    expect(fromLocal({ date: '2026-11-22', time: '' }, LA)).toBeNull();
    expect(fromLocal({ date: '2026-02-30', time: '09:00' }, LA)).toBeNull();
    expect(fromLocal({ date: '2026-11-22', time: '25:00' }, LA)).toBeNull();
  });
});

describe('the earliest time and the 5-minute marks', () => {
  it('rounds up to the next 5-minute mark, and leaves a mark as it is', () => {
    expect(upToStep(at('2026-11-21T23:02:00Z'))).toBe(at('2026-11-21T23:05:00Z'));
    expect(upToStep(at('2026-11-21T23:05:00Z'))).toBe(at('2026-11-21T23:05:00Z'));
    expect(upToStep(at('2026-11-21T23:05:00.001Z'))).toBe(at('2026-11-21T23:10:00Z'));
  });

  it('is the next mark at least 2 minutes away', () => {
    expect(earliestTime(at('2026-11-21T23:02:00Z'))).toBe(at('2026-11-21T23:05:00Z'));
    expect(earliestTime(at('2026-11-21T23:03:30Z'))).toBe(at('2026-11-21T23:10:00Z'));
    expect(earliestTime(at('2026-11-21T23:58:00Z'))).toBe(at('2026-11-22T00:00:00Z'));
  });

  it('is a mark on the clock in a zone a quarter hour off, too', () => {
    expect(toLocal(earliestTime(NOW), 'Asia/Kathmandu').time.endsWith('0') || toLocal(earliestTime(NOW), 'Asia/Kathmandu').time.endsWith('5')).toBe(true);
  });
});

describe('a time that cannot be used', () => {
  it('has passed, or is still ahead but under 2 minutes away (its own sentence)', () => {
    expect(refuseTime(NOW - 1, NOW)).toBe(TIME_PASSED);
    expect(refuseTime(NOW + 119_000, NOW)).toBe(TIME_TOO_SOON);
    expect(refuseTime(NOW + 120_000, NOW)).toBeNull();
  });

  it('is more than a year ahead', () => {
    expect(refuseTime(NOW + 367 * 86_400_000, NOW)).toBe(TOO_FAR);
    expect(refuseTime(NOW + 365 * 86_400_000, NOW)).toBeNull();
  });
});

describe('a time in words', () => {
  it('gives the weekday and the month as a word, and the year only when it is not this year', () => {
    expect(whenWords(at('2026-11-22T17:00:00Z'), LA, NOW)).toBe('Sun, Nov 22, 9:00 AM');
    expect(whenWords(at('2027-01-22T17:00:00Z'), LA, NOW)).toBe('Fri, Jan 22, 2027, 9:00 AM');
    expect(whenWords(at('2026-11-22T08:00:00Z'), LA, NOW)).toBe('Sun, Nov 22, 12:00 AM');
    expect(whenWords(at('2026-11-22T20:00:00Z'), LA, NOW)).toBe('Sun, Nov 22, 12:00 PM');
  });

  it('is in the account zone, not the computer’s', () => {
    expect(whenWords(at('2026-11-22T17:00:00Z'), KOLKATA, NOW)).toBe('Sun, Nov 22, 10:30 PM');
    expect(whenWords(at('2026-11-22T17:00:00Z'), AUCKLAND, NOW)).toBe('Mon, Nov 23, 6:00 AM');
  });

  it('says the year by the zone’s own calendar', () => {
    // New Year in Auckland comes while it is still Dec 31 in Los Angeles.
    const newYear = at('2026-12-31T11:30:00Z');
    expect(whenWords(newYear, AUCKLAND, at('2026-12-31T10:00:00Z'))).toBe('Fri, Jan 1, 2027, 12:30 AM');
  });

  it('puts Today, Tomorrow or Yesterday first on a row', () => {
    expect(rowWords(at('2026-11-22T00:05:00Z'), LA, NOW)).toBe('Today, 4:05 PM');
    expect(rowWords(at('2026-11-22T17:00:00Z'), LA, NOW)).toBe('Tomorrow, 9:00 AM');
    expect(rowWords(at('2026-11-20T17:00:00Z'), LA, NOW)).toBe('Yesterday, 9:00 AM');
    expect(rowWords(at('2026-11-24T17:00:00Z'), LA, NOW)).toBe('Tue, Nov 24, 9:00 AM');
  });

  it('decides Today by the zone’s midnight', () => {
    // Saturday 11:30 PM in Los Angeles is Sunday 1:00 PM in Kolkata, where it is already Sunday now.
    const lateEvening = at('2026-11-22T07:30:00Z');
    expect(rowWords(lateEvening, LA, NOW)).toBe('Today, 11:30 PM');
    expect(rowWords(lateEvening, KOLKATA, NOW)).toBe('Today, 1:00 PM');
    // Sunday 11:00 AM in Los Angeles is Monday 12:30 AM in Kolkata: tomorrow in both.
    expect(rowWords(at('2026-11-22T19:00:00Z'), KOLKATA, NOW)).toBe('Tomorrow, 12:30 AM');
    expect(rowWords(at('2026-11-21T18:00:00Z'), KOLKATA, NOW)).toBe('Yesterday, 11:30 PM');
  });
});

describe('the presets', () => {
  it('are tomorrow morning, Monday morning and in 1 hour, each with its real time', () => {
    expect(presets(NOW, LA).map(({ name, words }) => `${name} · ${words}`)).toEqual([
      'Tomorrow morning · Sun, Nov 22, 9:00 AM',
      'Monday morning · Mon, Nov 23, 9:00 AM',
      'In 1 hour · 4:05 PM',
    ]);
  });

  it('say tomorrow afternoon when tomorrow is Monday, so no two are the same', () => {
    const sunday = at('2026-11-22T20:00:00Z');
    expect(presets(sunday, LA).map((preset) => preset.name)).toEqual(['Tomorrow morning', 'Tomorrow afternoon', 'In 1 hour']);
    expect(presets(sunday, LA)[1]!.words).toBe('Mon, Nov 23, 1:00 PM');
  });

  it('on a Monday, offer the next Monday', () => {
    const monday = at('2026-11-23T18:00:00Z');
    expect(presets(monday, LA)[1]!.words).toBe('Mon, Nov 30, 9:00 AM');
  });

  it('say the day of "In 1 hour" when it is tomorrow', () => {
    const late = at('2026-11-22T07:30:00Z'); // 11:30 PM in Los Angeles
    expect(presets(late, LA)[2]!.words).toBe('Sun, Nov 22, 12:30 AM');
  });

  it('follow the zone ahead of UTC', () => {
    // Already Sunday 4:32 AM in Kolkata.
    expect(presets(NOW, KOLKATA)[0]!.words).toBe('Mon, Nov 23, 9:00 AM');
    expect(presets(NOW, KOLKATA)[1]!.name).toBe('Tomorrow afternoon');
    expect(presets(NOW, AUCKLAND)[0]!.words).toBe('Mon, Nov 23, 9:00 AM');
  });

  it('keep 9:00 AM across a change of the clocks', () => {
    // Oct 31, 2026 in Los Angeles: tomorrow the clocks go back.
    const before = at('2026-10-31T20:00:00Z');
    expect(toLocal(presets(before, LA)[0]!.at, LA)).toEqual({ date: '2026-11-01', time: '09:00' });
  });

  it('are always usable times', () => {
    for (const preset of presets(NOW, LA)) expect(refuseTime(preset.at, NOW)).toBeNull();
  });
});

describe('where the sheet starts', () => {
  it('is the post’s own time when it is still ahead, otherwise tomorrow morning', () => {
    const later = at('2026-11-25T17:00:00Z');
    expect(startingTime(NOW, LA, later)).toBe(later);
    expect(startingTime(NOW, LA, NOW - 1)).toBe(at('2026-11-22T17:00:00Z'));
    expect(startingTime(NOW, LA)).toBe(at('2026-11-22T17:00:00Z'));
  });
});

describe('the groups of the lists', () => {
  it('group the Scheduled list by time ahead', () => {
    expect(aheadGroup(at('2026-11-22T07:59:00Z'), LA, NOW)).toBe('Today');
    expect(aheadGroup(at('2026-11-22T08:00:00Z'), LA, NOW)).toBe('Tomorrow');
    expect(aheadGroup(at('2026-11-27T17:00:00Z'), LA, NOW)).toBe('This week');
    expect(aheadGroup(at('2026-11-28T17:00:00Z'), LA, NOW)).toBe('Later');
    expect(aheadGroup(at('2026-11-19T17:00:00Z'), LA, NOW)).toBe('Earlier');
  });

  it('group the Posted list by age', () => {
    expect(pastGroup(at('2026-11-21T09:00:00Z'), LA, NOW)).toBe('Today');
    expect(pastGroup(at('2026-11-18T09:00:00Z'), LA, NOW)).toBe('This week');
    expect(pastGroup(at('2026-11-01T09:00:00Z'), LA, NOW)).toBe('Older');
  });
});

describe('the zone in words', () => {
  it('is named by its city, never an abbreviation', () => {
    expect(cityOf(LA)).toBe('Los Angeles');
    expect(cityOf('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    expect(zoneSentence(KOLKATA)).toBe('Times are in Kolkata time.');
    expect(zoneSentence('UTC')).toBe('Times are in universal time.');
    expect(whenWithCity(at('2026-11-22T17:00:00Z'), LA, NOW)).toBe('Sun, Nov 22, 9:00 AM (Los Angeles time)');
    expect(whenWithCity(at('2026-11-22T17:00:00Z'), 'UTC', NOW)).toBe('Sun, Nov 22, 5:00 PM (universal time)');
    expect(zoneLabel(LA)).toBe('Los Angeles (America)');
    expect(zoneLabel('America/Argentina/Buenos_Aires')).toBe('Buenos Aires (America, Argentina)');
  });
});

describe('a time short enough for a button', () => {
  const LA = 'America/Los_Angeles';
  const now = fromLocal({ date: '2026-11-23', time: '10:00' }, LA)!;
  const at = (date: string, time: string) => fromLocal({ date, time }, LA)!;
  it('names the day by how near it is', () => {
    expect(shortWhenWords(at('2026-11-23', '17:00'), LA, now)).toBe('Today 5:00 PM');
    expect(shortWhenWords(at('2026-11-24', '09:00'), LA, now)).toBe('Tomorrow 9:00 AM');
    expect(shortWhenWords(at('2026-11-26', '12:30'), LA, now)).toBe('Thu 12:30 PM');
    expect(shortWhenWords(at('2026-12-01', '09:00'), LA, now)).toBe('Dec 1, 9:00 AM');
    expect(shortWhenWords(at('2027-01-04', '09:00'), LA, now)).toBe('Jan 4, 2027, 9:00 AM');
  });
});

describe('the zone named for a toolbar', () => {
  it('names the city, or universal time', () => {
    expect(zoneName('America/Los_Angeles')).toBe('Los Angeles time');
    expect(zoneName('UTC')).toBe('Universal time');
  });
});

describe('a zone offset for the Settings list', () => {
  it('says hours and minutes from Greenwich at that moment', () => {
    const winter = Date.parse('2026-01-15T12:00:00Z');
    expect(offsetWords('America/Los_Angeles', winter)).toBe('GMT−08:00');
    expect(offsetWords('Asia/Kolkata', winter)).toBe('GMT+05:30');
    expect(offsetWords('UTC', winter)).toBe('GMT');
    expect(offsetWords('America/Los_Angeles', Date.parse('2026-07-15T12:00:00Z'))).toBe('GMT−07:00');
  });
});

describe('the zone said in the Calendar toolbar', () => {
  it('names the city', () => {
    expect(timesInWords('America/Los_Angeles')).toBe('Times in Los Angeles');
    expect(timesInWords('UTC')).toBe('Times in universal time');
  });
});

describe('the date and time fields of the composer', () => {
  const LA = 'America/Los_Angeles';
  const now = fromLocal({ date: '2026-11-23', time: '10:00' }, LA)!;
  it('reads the moment the two fields mean in the account zone', () => {
    expect(readFields({ date: '2026-11-24', time: '09:15' }, LA, now)).toEqual({ at: fromLocal({ date: '2026-11-24', time: '09:15' }, LA), refusal: null });
  });
  it('refuses a time that has passed, and fields not filled in, in a sentence', () => {
    expect(readFields({ date: '2026-11-23', time: '09:00' }, LA, now).refusal).toBe(TIME_PASSED);
    expect(readFields({ date: '', time: '09:00' }, LA, now)).toEqual({ at: null, refusal: 'Choose a date and a time.' });
  });
});

describe('interactive clock changes', () => {
  it('offers both Los Angeles occurrences and refuses a choice that has expired', () => {
    const local = { date: '2027-11-07', time: '01:30' };
    const earlier = at('2027-11-07T08:30:00Z');
    const later = at('2027-11-07T09:30:00Z');
    expect(readScheduleTime(local, LA)).toMatchObject({ at: null, occurrences: [earlier, later] });
    const clock = readScheduleTime({ ...local, occurrence: earlier }, LA);
    expect(scheduleTimeProblem(clock, at('2027-11-07T09:00:00Z'))).toBe(TIME_PASSED);
    expect(scheduleTimeWords(earlier, LA, earlier)).toMatch(/GMT−07:00/);
    expect(scheduleTimeWords(later, LA, earlier)).toMatch(/GMT−08:00/);
  });

  it('offers a half-hour correction in Lord Howe and preserves the calendar date on a full-day skip', () => {
    const gap = readScheduleTime({ date: '2027-10-03', time: '02:15' }, 'Australia/Lord_Howe');
    expect(gap).toMatchObject({ at: null, correction: { fields: { date: '2027-10-03', time: '02:45' }, label: 'Use 2:45 AM' } });
    expect(readScheduleTime({ date: '2011-12-30', time: '09:00' }, 'Pacific/Apia')).toMatchObject({
      at: null,
      correction: { fields: { date: '2011-12-31', time: '09:00' }, label: 'Use Sat, Dec 31 at 9:00 AM' },
    });
  });
});
