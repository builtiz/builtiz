import { describe, expect, it } from 'vitest';
import {
  addMonths,
  calendarCountWords,
  calendarFailureNotice,
  addPostTime,
  chipsOf,
  dayOf,
  daysOf,
  dateWords,
  draftDropTime,
  firstWeekday,
  emptyWords,
  canMove,
  cannotMove,
  DAY_PASSED,
  pastKey,
  placeTakes,
  releaseAnswer,
  dropKey,
  readDropKey,
  showsStateWord,
  gridKeyMove,
  showsSuggestions,
  isDate,
  monthGrid,
  nowLineAt,
  planMove,
  postsByDay,
  rangeOf,
  rangeTitle,
  startOfDay,
  stepDate,
  suggestedTimes,
  takenTimes,
  upcomingRange,
  weekOf,
  weekdayOf,
} from './calendar-dates';
import { fromLocal } from './schedule-times';

const LA = 'America/Los_Angeles';
const at = (date: string, time: string, zone = LA) => fromLocal({ date, time }, zone)!;

describe('the days a view shows', () => {
  it('reads only real dates', () => {
    expect(isDate('2026-11-23')).toBe(true);
    expect(isDate('2026-02-30')).toBe(false);
    expect(isDate('2026-1-3')).toBe(false);
    expect(isDate(null)).toBe(false);
  });

  it('a week starts on the day the language says, else Sunday', () => {
    expect(weekdayOf('2026-11-23')).toBe(1);
    expect(weekOf('2026-11-25', 0)).toEqual(['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']);
    expect(weekOf('2026-11-22', 1)[0]).toBe('2026-11-16');
    expect(weekOf('2026-11-23', 1)[0]).toBe('2026-11-23');
    expect(firstWeekday('en-US')).toBe(0);
    // Where the runtime knows week info, Germany starts on Monday; where it does not, Sunday.
    expect([0, 1]).toContain(firstWeekday('de-DE'));
    expect(firstWeekday('not a language')).toBe(0);
  });

  it('a month is full weeks around it, 4 to 6 rows', () => {
    const november = monthGrid('2026-11-15', 0);
    expect(november[0]![0]).toBe('2026-11-01');
    expect(november.at(-1)!.at(-1)).toBe('2026-12-05');
    expect(november.every((week) => week.length === 7)).toBe(true);
    // February 2026 starts on a Sunday and has 28 days: exactly 4 weeks.
    expect(monthGrid('2026-02-10', 0)).toHaveLength(4);
    // August 2026 starts on a Saturday: 6 weeks.
    expect(monthGrid('2026-08-10', 0)).toHaveLength(6);
  });

  it('moves by a day, a week or a month, keeping a day that exists', () => {
    expect(stepDate('day', '2026-12-31', 1)).toBe('2027-01-01');
    expect(stepDate('week', '2026-11-23', -1)).toBe('2026-11-16');
    expect(stepDate('month', '2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });

  it('the range read from the API covers whole days on the account clock, also across a clock change', () => {
    // The clocks go back in Los Angeles on Nov 1, 2026: that day has 25 hours.
    const range = rangeOf(['2026-11-01'], LA);
    expect(range.to - range.from).toBe(25 * 3_600_000);
    expect(new Date(range.from).toISOString()).toBe('2026-11-01T07:00:00.000Z');
    const week = rangeOf(daysOf('week', '2026-11-23', 0), LA);
    expect(new Date(week.from).toISOString()).toBe('2026-11-22T08:00:00.000Z');
    expect(new Date(week.to).toISOString()).toBe('2026-11-29T08:00:00.000Z');
    // A zone whose clocks go forward at midnight: the day starts at 1:00 AM.
    expect(new Date(startOfDay('2026-09-06', 'America/Santiago')).toISOString()).toBe('2026-09-06T04:00:00.000Z');
  });

  it('the Schedule button looks through today and the 30 days after it', () => {
    const range = upcomingRange('2026-11-23', LA);
    expect(range.from).toBe(startOfDay('2026-11-23', LA));
    expect(range.to).toBe(startOfDay('2026-12-24', LA));
  });

  it('a post is drawn on its date in the account zone, not the browser zone', () => {
    const late = Date.parse('2026-11-24T07:30:00Z');
    expect(dayOf(late, LA)).toBe('2026-11-23');
    expect(dayOf(late, 'Europe/Berlin')).toBe('2026-11-24');
  });
});

describe('the toolbar title', () => {
  it('says the range in words', () => {
    expect(rangeTitle('week', '2026-11-25', 1, '2026-11-21')).toBe('Nov 23 – 29, 2026');
    expect(rangeTitle('week', '2026-12-01', 1, '2026-11-21')).toBe('Nov 30 – Dec 6, 2026');
    expect(rangeTitle('week', '2026-12-30', 1, '2026-11-21')).toBe('Dec 28, 2026 – Jan 3, 2027');
    expect(rangeTitle('day', '2026-11-23', 1, '2026-11-21')).toBe('Monday, Nov 23');
    expect(rangeTitle('day', '2027-01-04', 1, '2026-11-21')).toBe('Monday, Jan 4, 2027');
    expect(rangeTitle('month', '2026-11-23', 1, '2026-11-21')).toBe('November 2026');
    expect(dateWords('2026-11-24', '2026-11-21')).toBe('Tue, Nov 24');
    expect(dateWords('2027-01-05', '2026-11-21')).toBe('Tue, Jan 5, 2027');
  });
});

const post = (id: string, publishAt: number, state: 'scheduled' | 'failed' | 'posting' = 'scheduled') => ({ id, publishAt: new Date(publishAt).toISOString(), state });

describe('posts on days', () => {
  it('groups posts by day in time order', () => {
    const days = postsByDay([post('b', at('2026-11-23', '17:00')), post('a', at('2026-11-23', '09:00')), post('c', at('2026-11-24', '09:00'))], LA);
    expect([...days.keys()]).toEqual(['2026-11-23', '2026-11-24']);
    expect(days.get('2026-11-23')!.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('a busy day shows 3, then how many more', () => {
    expect(chipsOf([1, 2, 3])).toEqual({ shown: [1, 2, 3], more: 0 });
    expect(chipsOf(Array.from({ length: 12 }, (_, i) => i))).toEqual({ shown: [0, 1, 2], more: 9 });
  });

  it('the Now line sits after the posts whose time has come', () => {
    const now = at('2026-11-23', '12:00');
    expect(nowLineAt([post('a', at('2026-11-23', '09:00')), post('b', at('2026-11-23', '17:00'))], now)).toBe(1);
    expect(nowLineAt([], now)).toBe(0);
  });
});

describe('suggested times', () => {
  const now = at('2026-11-23', '08:55');

  it('offers each default time 10 minutes ahead or more with no post within 30 minutes', () => {
    // 9:00 is 5 minutes away: too soon. 12:30 is taken by a post at 12:45.
    const taken = takenTimes([post('a', at('2026-11-23', '12:45'))]);
    expect(suggestedTimes('2026-11-23', LA, now, taken)).toEqual([at('2026-11-23', '17:00')]);
    expect(suggestedTimes('2026-11-24', LA, now, taken)).toEqual([at('2026-11-24', '09:00'), at('2026-11-24', '12:30'), at('2026-11-24', '17:00')]);
    expect(suggestedTimes('2026-11-22', LA, now, [])).toEqual([]);
  });

  it('a failed post does not take a time: it will not post', () => {
    expect(takenTimes([post('a', 1, 'failed'), post('b', 2, 'posting')])).toEqual([2]);
  });

  it('Add post on a full day takes the next open time after it', () => {
    const full = takenTimes(['09:00', '12:30', '17:00'].map((time, i) => post(String(i), at('2026-11-24', time))));
    expect(addPostTime('2026-11-24', LA, now, full)).toBe(at('2026-11-25', '09:00'));
    expect(addPostTime('2026-11-24', LA, now, [])).toBe(at('2026-11-24', '09:00'));
    expect(draftDropTime({ kind: 'time', at: 42 }, LA, now, [])).toBe(42);
    expect(draftDropTime({ kind: 'day', date: '2026-11-24' }, LA, now, full)).toBe(at('2026-11-25', '09:00'));
  });
});

describe('dropping a post', () => {
  const now = at('2026-11-23', '10:00');
  const scheduled = post('a', at('2026-11-24', '09:15'));

  it('onto a day keeps its clock time, onto a suggested time takes that time', () => {
    expect(planMove(scheduled, { kind: 'day', date: '2026-11-26' }, LA, now)).toEqual({ kind: 'move', at: at('2026-11-26', '09:15') });
    expect(planMove(scheduled, { kind: 'time', at: at('2026-11-25', '12:30') }, LA, now)).toEqual({ kind: 'move', at: at('2026-11-25', '12:30') });
  });

  it('keeps the clock time across a clock change', () => {
    const before = post('b', at('2026-10-30', '09:15'));
    expect(planMove(before, { kind: 'day', date: '2026-11-02' }, LA, at('2026-10-29', '10:00'))).toEqual({ kind: 'move', at: at('2026-11-02', '09:15') });
  });

  it('does not reinterpret a repeated saved time or guess on a clock-change day', () => {
    const now = Date.parse('2026-10-30T18:00:00Z');
    const late = post('late', Date.parse('2026-11-01T09:30:00Z'));
    expect(planMove(late, { kind: 'day', date: '2026-11-01' }, LA, now)).toMatchObject({ kind: 'refuse', message: expect.stringContaining('already on that day') });
    const beforeFold = post('before', at('2026-10-31', '01:30'));
    expect(planMove(beforeFold, { kind: 'day', date: '2026-11-01' }, LA, now)).toMatchObject({ kind: 'refuse', message: expect.stringContaining('Open Change time') });
    const beforeGap = post('before', at('2027-03-13', '02:30'));
    expect(planMove(beforeGap, { kind: 'day', date: '2027-03-14' }, LA, now)).toMatchObject({ kind: 'refuse', message: expect.stringContaining('Open Change time') });
  });

  it('sends nothing for the same moment or for a post that cannot move', () => {
    expect(planMove(scheduled, { kind: 'time', at: at('2026-11-24', '09:15') }, LA, now)).toEqual({ kind: 'none' });
    // On its own day it says so, and what to do instead.
    expect(planMove(scheduled, { kind: 'day', date: '2026-11-24' }, LA, now)).toEqual({ kind: 'refuse', message: "This post is already on that day. To change its time, open it." });
    expect(planMove(post('c', at('2026-11-24', '09:00'), 'posting'), { kind: 'day', date: '2026-11-25' }, LA, now)).toEqual({ kind: 'none' });
    expect(planMove(post('d', at('2026-11-24', '09:00'), 'failed'), { kind: 'day', date: '2026-11-25' }, LA, now)).toEqual({ kind: 'none' });
    // On hold: only a post waiting for the plan ahead of its time moves (a time with room posts it).
    const held = { ...post('e', at('2026-11-24', '09:00')), state: 'on_hold' as const, problem: 'needs_plan' as const, planUntil: '2027-01-14T17:30:00.000Z' };
    expect(planMove(held, { kind: 'day', date: '2026-11-25' }, LA, now)).toEqual({ kind: 'move', at: at('2026-11-25', '09:00') });
    expect(planMove({ ...held, problem: 'needs_reconnecting' as const }, { kind: 'day', date: '2026-11-25' }, LA, now)).toEqual({ kind: 'none' });
    expect(planMove({ ...held, problem: 'posting_paused' as const }, { kind: 'day', date: '2026-11-25' }, LA, now)).toEqual({ kind: 'none' });
    expect(planMove(held, { kind: 'day', date: '2026-11-25' }, LA, at('2026-11-24', '09:00'))).toEqual({ kind: 'none' });
  });

  it('refuses a time that has passed, in the plain sentence', () => {
    expect(planMove(scheduled, { kind: 'day', date: '2026-11-22' }, LA, now)).toEqual({ kind: 'refuse', message: 'That time has passed. Choose a later time.' });
  });
});

describe('the keyboard in the month', () => {
  const grid = daysOf('month', '2026-11-15', 0);
  it('moves by a day, a week, and to the ends of the week row', () => {
    expect(gridKeyMove(grid, '2026-11-11', 'ArrowRight')).toBe('2026-11-12');
    expect(gridKeyMove(grid, '2026-11-11', 'ArrowLeft')).toBe('2026-11-10');
    expect(gridKeyMove(grid, '2026-11-11', 'ArrowDown')).toBe('2026-11-18');
    expect(gridKeyMove(grid, '2026-11-11', 'ArrowUp')).toBe('2026-11-04');
    expect(gridKeyMove(grid, '2026-11-11', 'Home')).toBe('2026-11-08');
    expect(gridKeyMove(grid, '2026-11-11', 'End')).toBe('2026-11-14');
  });
  it('stops at the edge of the grid and ignores other keys', () => {
    expect(gridKeyMove(grid, '2026-11-01', 'ArrowUp')).toBeNull();
    expect(gridKeyMove(grid, '2026-12-05', 'ArrowRight')).toBeNull();
    expect(gridKeyMove(grid, '2026-11-11', 'a')).toBeNull();
    expect(gridKeyMove(grid, '2027-01-01', 'ArrowRight')).toBe('2026-11-01');
  });
});

describe('suggested times in Week and Day', () => {
  it('Week shows them only on a day with fewer than 2 posts; Day always', () => {
    expect(showsSuggestions('week', 0)).toBe(true);
    expect(showsSuggestions('week', 1)).toBe(true);
    expect(showsSuggestions('week', 2)).toBe(false);
    expect(showsSuggestions('day', 12)).toBe(true);
  });
});

describe('drop places', () => {
  it('a day or a time is marked by a key, and read back', () => {
    expect(dropKey({ kind: 'day', date: '2026-11-24' })).toBe('day:2026-11-24');
    expect(readDropKey('day:2026-11-24')).toEqual({ kind: 'day', date: '2026-11-24' });
    expect(readDropKey(dropKey({ kind: 'time', at: 1795000000000 }))).toEqual({ kind: 'time', at: 1795000000000 });
  });
  it('anything else is not a place', () => {
    expect(readDropKey('day:2026-02-30')).toBeNull();
    expect(readDropKey('time:soon')).toBeNull();
    expect(readDropKey('')).toBeNull();
    expect(readDropKey(null)).toBeNull();
  });
});

describe('the state word on a card', () => {
  it('shows only when it is news', () => {
    expect(showsStateWord('scheduled', false)).toBe(false);
    expect(showsStateWord('scheduled', true)).toBe(false);
    expect(showsStateWord('posted', false)).toBe(false);
    expect(showsStateWord('posted', true)).toBe(true);
    expect(showsStateWord('failed', false)).toBe(true);
    expect(showsStateWord('on_hold', false)).toBe(true);
    expect(showsStateWord('posting', true)).toBe(true);
    expect(showsStateWord('checking', false)).toBe(true);
  });
});

describe('a drag always answers', () => {
  it('every post can be picked up; one that cannot move says why', () => {
    expect(cannotMove({ state: 'scheduled' })).toBeNull();
    expect(cannotMove({ state: 'posted' })).toBe("This post was already posted, so it can't be moved.");
    expect(cannotMove({ state: 'posting' })).toBe('Builtiz is posting this now. Nothing was changed.');
    expect(cannotMove({ state: 'checking' })).toBe('Builtiz is posting this now. Nothing was changed.');
    // On hold: it waits for its social account, so it has no time to move to.
    expect(cannotMove({ state: 'on_hold' })).toBe('This post is on hold. Nothing was posted. Open it to see why.');
    // Held for the plan ahead of its time can move (a time with room posts it), as its menu offers; with a block of
    // several accounts, one that can move is enough. Its time passed, or any other hold: it stays.
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    const heldAhead = { state: 'on_hold' as const, problem: 'needs_plan' as const, publishAt: ahead, planUntil: '2027-01-14T17:30:00.000Z' };
    // With no month's end from the API (an X post on a plan with no X), no new time would post it.
    expect(cannotMove({ ...heldAhead, planUntil: undefined })).toBe('This post is on hold. Nothing was posted. Open it to see why.');
    expect(cannotMove(heldAhead)).toBeNull();
    expect(cannotMove({ state: 'on_hold', problem: 'posting_paused', publishAt: ahead }, [heldAhead])).toBeNull();
    expect(cannotMove({ ...heldAhead, publishAt: new Date(Date.now() - 60_000).toISOString() })).toBe('This post is on hold. Nothing was posted. Open it to see why.');
    expect(cannotMove({ state: 'on_hold', problem: 'needs_reconnecting', publishAt: ahead })).toBe('This post is on hold. Nothing was posted. Open it to see why.');
    expect(canMove({ state: 'on_hold' })).toBe(false);
    expect(cannotMove({ state: 'failed' })).toBe('This post failed, so nothing was posted. Open it to schedule it again.');
  });

  it('a post that cannot move says why wherever it is released, and no place lights up for it', () => {
    const why = cannotMove({ state: 'posted' });
    expect(releaseAnswer(why, 'day:2026-11-24')).toEqual({ kind: 'say', message: why });
    expect(releaseAnswer(why, null)).toEqual({ kind: 'say', message: why });
    expect(placeTakes(why, 'day:2026-11-24')).toBe(false);
  });

  it('a scheduled post or a draft drops on a day or a time', () => {
    expect(releaseAnswer(null, 'day:2026-11-24')).toEqual({ kind: 'drop', target: { kind: 'day', date: '2026-11-24' } });
    expect(releaseAnswer(null, 'time:1795000000000')).toEqual({ kind: 'drop', target: { kind: 'time', at: 1795000000000 } });
    expect(placeTakes(null, 'day:2026-11-24')).toBe(true);
  });

  it('released on a day that has passed, it says so; released outside any day, it says nothing', () => {
    expect(releaseAnswer(null, pastKey('2026-11-20'))).toEqual({ kind: 'say', message: DAY_PASSED });
    expect(placeTakes(null, pastKey('2026-11-20'))).toBe(false);
    expect(releaseAnswer(null, null)).toEqual({ kind: 'nothing' });
    expect(releaseAnswer(null, 'nonsense')).toEqual({ kind: 'nothing' });
  });
});

describe('what an empty view says', () => {
  it('points to the suggested times while days are ahead, and states the fact when all have passed', () => {
    expect(emptyWords('week', ['2026-11-20', '2026-11-21'], '2026-11-21')).toBe('Nothing is scheduled here yet. Press a suggested time to write a post for it.');
    expect(emptyWords('week', ['2026-11-13', '2026-11-14'], '2026-11-21')).toBe('Nothing was posted this week.');
    expect(emptyWords('day', ['2026-11-13'], '2026-11-21')).toBe('Nothing was posted on this day.');
    expect(emptyWords('month', ['2026-10-01', '2026-10-31'], '2026-11-21')).toBe('Nothing was posted this month.');
    expect(emptyWords('month', ['2026-11-01', '2026-11-30'], '2026-11-21')).toBe('Nothing is scheduled this month. Open a day to see its suggested times.');
  });
});

describe('Calendar status and delivery notices', () => {
  it('labels only shown rows in an incomplete read', () => {
    expect(calendarCountWords(0, false)).toBe('0 posts shown');
    expect(calendarCountWords(1, false)).toBe('1 post shown');
    expect(calendarCountWords(3, true)).toBe('3 posts');
  });

  it('does not hide a global delivery warning behind a narrowed or missing list', () => {
    const list = { status: 'ready', total: 0, next: null, posts: [] };
    expect(calendarFailureNotice(1, list, 'other title')).toEqual({ message: '1 post needs a delivery review.', draftId: null });
    expect(calendarFailureNotice(4, { ...list, status: 'loading' }, '')).toEqual({ message: '4 posts need a delivery review.', draftId: null });
    expect(calendarFailureNotice(null, { ...list, total: 1 }, 'search')).toBeNull();
  });

  it('links a single confirmed list of failed destinations to its draft', () => {
    const failed = { draftId: 'draft', state: 'failed' as const };
    const list = { status: 'ready', total: 1, next: null, posts: [failed, failed] };
    expect(calendarFailureNotice(null, list, '')).toEqual({ message: '1 post needs a delivery review.', draftId: 'draft' });
    expect(calendarFailureNotice(1, { ...list, stale: true }, '')?.draftId).toBeNull();
    expect(calendarFailureNotice(1, { ...list, next: 'page' }, '')?.draftId).toBeNull();
    expect(calendarFailureNotice(1, { ...list, posts: [failed, { ...failed, draftId: 'other' }] }, '')?.draftId).toBeNull();
    expect(calendarFailureNotice(1, list, 'search')?.draftId).toBeNull();
  });
});
