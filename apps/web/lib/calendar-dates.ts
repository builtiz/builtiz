/**
 * The Calendar's date rules, as plain code with tests (calendar-dates.test.ts): which days a view shows, the
 * range of moments it reads from the API, the day a post belongs to, the title of the toolbar, the suggested
 * times of a day, and what a drop does.
 *
 * Every day is a calendar date on the account's clock (`2026-11-23`), moved with `addDays`, never by adding
 * 24 hours: a day with a clock change is 23 or 25 hours long. A day starts at the first moment whose date in the
 * zone is that day (lib/schedule-times.ts `fromLocal`).
 */

import type { PostSummary } from '@builtiz/contracts';
import { AHEAD_MS, DEFAULT_TIMES, LOOK_DAYS, nextFreeTime, TAKEN_WITHIN_MS } from './next-free-time';
import { addDays, canChangeTime, fromLocal, readScheduleTime, refuseTime, toLocal } from './schedule-times';

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** A weekday, as `Date#getUTCDay` counts: 0 is Sunday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** How many chips a day of the month shows before "+N more". */
export const MONTH_CHIPS = 3;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (value: number) => String(value).padStart(2, '0');

/** True when the text is a real calendar date (`2026-02-30` is not). */
export function isDate(value: string | null | undefined): value is string {
  const match = value ? DATE.exec(value) : null;
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

/** The weekday of a date. */
export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() as Weekday;
}

interface WeekInfo {
  firstDay?: number;
}
type LocaleWithWeek = Intl.Locale & { weekInfo?: WeekInfo; getWeekInfo?: () => WeekInfo };

/**
 * The day a week starts on where the person is: what the browser's language says (`Intl.Locale` week info, where
 * the browser has it), else Sunday. Week info counts 1 for Monday to 7 for Sunday.
 */
export function firstWeekday(language?: string): Weekday {
  try {
    const locale = new Intl.Locale(language ?? Intl.DateTimeFormat().resolvedOptions().locale) as LocaleWithWeek;
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    const first = info?.firstDay;
    if (typeof first === 'number' && first >= 1 && first <= 7) return (first % 7) as Weekday;
  } catch {
    // An unknown language: Sunday.
  }
  return 0;
}

/** The 7 dates of the week a date is in. */
export function weekOf(date: string, first: Weekday): string[] {
  const back = (weekdayOf(date) - first + 7) % 7;
  const start = addDays(date, -back);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** The first date of the month a date is in. */
const monthStart = (date: string) => `${date.slice(0, 8)}01`;

/** The month of a date moved by `months`, on the same day when it exists, else the month's last day. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(d!, last))}`;
}

/** The full weeks that hold a month: 4 to 6 rows of 7 dates, starting on the week's first day. */
export function monthGrid(date: string, first: Weekday): string[][] {
  const start = monthStart(date);
  const month = start.slice(0, 7);
  const weeks: string[][] = [];
  let week = weekOf(start, first);
  while (week.some((day) => day.startsWith(month))) {
    weeks.push(week);
    week = weekOf(addDays(week[6]!, 1), first);
  }
  return weeks;
}

/** The dates a view shows. */
export function daysOf(view: CalendarView, date: string, first: Weekday): string[] {
  if (view === 'day') return [date];
  if (view === 'week') return weekOf(date, first);
  return monthGrid(date, first).flat();
}

/** The first moment of a date in the zone. */
export function startOfDay(date: string, zone: string): number {
  return fromLocal({ date, time: '00:00' }, zone)!;
}

/** The moments a list of days covers, for the API: from the first day's start, to the start of the day after the last. */
export function rangeOf(days: readonly string[], zone: string): { from: number; to: number } {
  return { from: startOfDay(days[0]!, zone), to: startOfDay(addDays(days.at(-1)!, 1), zone) };
}

/**
 * The days the Schedule button looks through for the next open time: today and the 30 after it. Read as one
 * range, shared by the composer and the Calendar's failed line.
 */
export function upcomingRange(today: string, zone: string): { from: number; to: number } {
  return rangeOf([today, addDays(today, LOOK_DAYS)], zone);
}

/** The date a moment falls on in the zone: the day a post is drawn on. */
export function dayOf(instant: number, zone: string): string {
  return toLocal(instant, zone).date;
}

/** The date the view moves to with ‹ or ›. */
export function stepDate(view: CalendarView, date: string, by: 1 | -1): string {
  if (view === 'day') return addDays(date, by);
  if (view === 'month') return addMonths(date, by);
  return addDays(date, 7 * by);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const short = (date: string) => MONTHS[Number(date.slice(5, 7)) - 1]!.slice(0, 3);
const dayNumber = (date: string) => Number(date.slice(8, 10));
const year = (date: string) => date.slice(0, 4);

/** The weekday of a date in words: "Monday", or "Mon" with `brief`. */
export function weekdayWords(date: string, brief = false): string {
  const name = DAYS[weekdayOf(date)]!;
  return brief ? name.slice(0, 3) : name;
}

/** A date in words: "Mon, Nov 23", with the year only when it is not this year (docs/ui-copy.md rule 9). */
export function dateWords(date: string, today: string): string {
  const words = `${weekdayWords(date, true)}, ${short(date)} ${dayNumber(date)}`;
  return year(date) === year(today) ? words : `${words}, ${year(date)}`;
}

/**
 * The toolbar's title: "Nov 23 – 29, 2026" for a week (both months when it crosses one, both years when it
 * crosses a year), "Monday, Nov 23" for a day (with the year when it is not this year), "November 2026" for a month.
 */
export function rangeTitle(view: CalendarView, date: string, first: Weekday, today: string): string {
  if (view === 'month') return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${year(date)}`;
  if (view === 'day') {
    const words = `${weekdayWords(date)}, ${short(date)} ${dayNumber(date)}`;
    return year(date) === year(today) ? words : `${words}, ${year(date)}`;
  }
  const days = weekOf(date, first);
  const [a, b] = [days[0]!, days[6]!];
  if (year(a) !== year(b)) return `${short(a)} ${dayNumber(a)}, ${year(a)} – ${short(b)} ${dayNumber(b)}, ${year(b)}`;
  if (short(a) !== short(b)) return `${short(a)} ${dayNumber(a)} – ${short(b)} ${dayNumber(b)}, ${year(b)}`;
  return `${short(a)} ${dayNumber(a)} – ${dayNumber(b)}, ${year(b)}`;
}

/** The posts of each day, in time order. Days with none are not in the map. */
export function postsByDay<T extends Pick<PostSummary, 'publishAt' | 'id'>>(posts: readonly T[], zone: string): Map<string, T[]> {
  const days = new Map<string, T[]>();
  const sorted = [...posts].sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || (a.id < b.id ? -1 : 1));
  for (const post of sorted) {
    const day = dayOf(Date.parse(post.publishAt), zone);
    const list = days.get(day);
    if (list) list.push(post);
    else days.set(day, [post]);
  }
  return days;
}

/** What a day of the month shows: the first few posts, and how many more there are. */
export function chipsOf<T>(posts: readonly T[], max = MONTH_CHIPS): { shown: T[]; more: number } {
  if (posts.length <= max) return { shown: [...posts], more: 0 };
  return { shown: posts.slice(0, max), more: posts.length - max };
}

/** Where the "Now" line goes among today's posts: the number of posts before it. */
export function nowLineAt(posts: readonly Pick<PostSummary, 'publishAt'>[], now: number): number {
  return posts.filter((post) => Date.parse(post.publishAt) <= now).length;
}

/** The times that hold a post, for the suggested times: every post that will or may still post. */
export function takenTimes(posts: readonly Pick<PostSummary, 'publishAt' | 'state'>[]): number[] {
  return posts.filter((post) => post.state !== 'failed').map((post) => Date.parse(post.publishAt));
}

const isTaken = (at: number, taken: readonly number[]) => taken.some((other) => Math.abs(other - at) < TAKEN_WITHIN_MS);

/**
 * The suggested times of a day: each default time (lib/next-free-time.ts) at least 10 minutes from now, with no
 * post within 30 minutes of it. A past day has none.
 */
export function suggestedTimes(date: string, zone: string, now: number, taken: readonly number[]): number[] {
  const times: number[] = [];
  for (const time of DEFAULT_TIMES) {
    const at = fromLocal({ date, time }, zone);
    if (at === null || at < now + AHEAD_MS || isTaken(at, taken)) continue;
    // A clock change can make two default times one moment; it is offered once.
    if (!times.includes(at)) times.push(at);
  }
  return times;
}

/**
 * The time "+ Add post" on a day starts the new post at: that day's first suggested time, else the next open
 * time after the day starts (the same rule as the Schedule button).
 */
export function addPostTime(date: string, zone: string, now: number, taken: readonly number[]): number {
  const free = suggestedTimes(date, zone, now, taken)[0];
  if (free !== undefined) return free;
  return nextFreeTime(Math.max(now, startOfDay(date, zone)), zone, taken);
}

/** True when a day is before today: it is drawn quieter and takes no new posts. */
export const isPastDay = (date: string, today: string) => date < today;

/**
 * Only a post that is waiting for its time can be moved, and one waiting for the plan ahead of its time (a time with
 * room posts it). One that is posting, posted, checking, failed or on hold for anything else cannot.
 */
export const canMove = (post: Pick<PostSummary, 'state'> & Partial<Pick<PostSummary, 'problem' | 'publishAt' | 'planUntil'>>, now = Date.now()) => canChangeTime(post, now);

export type Drop = { kind: 'day'; date: string } | { kind: 'time'; at: number };

/**
 * The moment a drop asks for: onto a day, the post keeps its clock time on that day; onto a suggested time, it
 * takes that time.
 */
export function dropTime(publishAt: number, drop: Drop, zone: string): number | null {
  if (drop.kind === 'time') return drop.at;
  const local = toLocal(publishAt, zone);
  if (drop.date === local.date) return publishAt;
  return readScheduleTime({ date: drop.date, time: local.time }, zone).at;
}

/**
 * What a drop of a post does: nothing (same moment, or a post that cannot move), a refusal sentence (a time that
 * has passed), or the new moment to send.
 */
export function planMove(post: Pick<PostSummary, 'state' | 'publishAt'> & Partial<Pick<PostSummary, 'problem' | 'planUntil'>>, drop: Drop, zone: string, now: number): { kind: 'none' } | { kind: 'refuse'; message: string } | { kind: 'move'; at: number } {
  if (!canMove(post, now)) return { kind: 'none' };
  const at = dropTime(Date.parse(post.publishAt), drop, zone);
  // Dropped on its own day it keeps its time: said, so the drag does not end in silence.
  if (at === Date.parse(post.publishAt) && drop.kind === 'day') return { kind: 'refuse', message: SAME_DAY };
  if (at === null) return { kind: 'refuse', message: 'That clock time repeats or is skipped on this day. Open Change time to choose a time.' };
  if (at === Date.parse(post.publishAt)) return { kind: 'none' };
  const refusal = refuseTime(at, now);
  return refusal ? { kind: 'refuse', message: refusal } : { kind: 'move', at };
}

/**
 * The time a draft dropped on a day is offered at: that day's first suggested time; on a day with none left, the
 * next open time from that day on. A suggested time dropped on is taken as it is.
 */
export function draftDropTime(drop: Drop, zone: string, now: number, taken: readonly number[]): number {
  return drop.kind === 'time' ? drop.at : addPostTime(drop.date, zone, now, taken);
}

/**
 * The day the keyboard moves to in the month: arrows by a day or a week, Home and End to the start and end of the
 * week row. Null for any other key, or past the grid's edge.
 */
export function gridKeyMove(dates: readonly string[], current: string, key: string): string | null {
  const at = dates.indexOf(current);
  if (at === -1) return dates[0] ?? null;
  const rowStart = at - (at % 7);
  const to =
    key === 'ArrowLeft' ? at - 1 : key === 'ArrowRight' ? at + 1 : key === 'ArrowUp' ? at - 7 : key === 'ArrowDown' ? at + 7 : key === 'Home' ? rowStart : key === 'End' ? rowStart + 6 : null;
  if (to === null || to < 0 || to >= dates.length) return null;
  return dates[to]!;
}

/** Which suggested times a day shows: all of them in Day; in Week only on a day with fewer than 2 posts, so busy days stay short. */
export function showsSuggestions(view: 'day' | 'week', postCount: number): boolean {
  return view === 'day' || postCount < 2;
}

/** A drop place as the screen marks it (`data-drop`): `day:2026-11-24`, or `time:<moment>`. */
export function dropKey(drop: Drop): string {
  return drop.kind === 'day' ? `day:${drop.date}` : `time:${drop.at}`;
}

/** The drop a mark means, or null when it is not one. */
export function readDropKey(key: string | null | undefined): Drop | null {
  if (!key) return null;
  if (key.startsWith('day:')) return isDate(key.slice(4)) ? { kind: 'day', date: key.slice(4) } : null;
  if (!key.startsWith('time:')) return null;
  const at = Number(key.slice(5));
  return Number.isFinite(at) && at > 0 ? { kind: 'time', at } : null;
}

/**
 * Whether a card says its state in words. Most cards of a day are in the state the day implies (scheduled ahead,
 * posted behind), so a small dot is enough. The word shows when it is news: Failed, On hold, Posting now, Checking, and
 * "Posted" on today, where posted and scheduled posts mix.
 */
export function showsStateWord(state: PostSummary['state'], isToday: boolean): boolean {
  if (state === 'failed' || state === 'on_hold' || state === 'posting' || state === 'checking') return true;
  return state === 'posted' && isToday;
}

/** A day that has passed, marked so a drag can say why nothing lands there (`data-drop="past:2026-11-20"`). */
export const pastKey = (date: string) => `past:${date}`;

export const CANNOT_MOVE: Record<Exclude<PostSummary['state'], 'scheduled'>, string> = {
  posted: "This post was already posted, so it can't be moved.",
  posting: 'Builtiz is posting this now. Nothing was changed.',
  checking: 'Builtiz is posting this now. Nothing was changed.',
  failed: 'This post failed, so nothing was posted. Open it to schedule it again.',
  on_hold: 'This post is on hold. Nothing was posted. Open it to see why.',
};
export const DAY_PASSED = 'That day has passed. Nothing was changed.';
export const SAME_DAY = "This post is already on that day. To change its time, open it.";

/** Incomplete or stale ranges can omit posts. Their counts describe only what is visible. */
export function calendarCountWords(count: number, exact: boolean): string {
  return `${count} ${count === 1 ? 'post' : 'posts'}${exact ? '' : ' shown'}`;
}

/** Failed rows can include unconfirmed deliveries, and the searched list can omit some drafts. */
export function calendarFailureNotice(
  total: number | null | undefined, list: { status: string; total: number | null; stale?: boolean; next?: string | null; posts: readonly Pick<PostSummary, 'draftId' | 'state'>[] }, search: string,
): { message: string; draftId: string | null } | null {
  const unfiltered = list.status === 'ready' && !list.stale && !search.trim();
  const count = total ?? (unfiltered ? list.total : null);
  if (!count) return null;
  const first = list.posts[0];
  const draftId = unfiltered && count === 1 && list.total === 1 && list.next === null && first &&
    list.posts.every(row => row.state === 'failed' && row.draftId === first.draftId) ? first.draftId : null;
  return { message: count === 1 ? '1 post needs a delivery review.' : `${count} posts need a delivery review.`, draftId };
}

/** What a view says when it holds no post: where to start when days are still ahead, the plain fact when all have passed. */
export function emptyWords(view: CalendarView, days: readonly string[], today: string): string {
  const allPast = days.every((day) => isPastDay(day, today));
  if (view === 'month') return allPast ? 'Nothing was posted this month.' : 'Nothing is scheduled this month. Open a day to see its suggested times.';
  if (allPast) return view === 'week' ? 'Nothing was posted this week.' : 'Nothing was posted on this day.';
  return 'Nothing is scheduled here yet. Press a suggested time to write a post for it.';
}

/**
 * Why a picked-up post cannot move, as a sentence, or null when it can. Every post can be picked up, so a drag
 * always answers: a post that is posted, posting, failed or on hold says why it stays. One waiting for the plan
 * ahead of its time can move, as its menu offers (`canChangeTime`); in a block of several accounts (`group`), one
 * account that can move is enough, and the move names the ones that stayed.
 */
type Movable = Pick<PostSummary, 'state'> & Partial<Pick<PostSummary, 'problem' | 'publishAt' | 'planUntil'>>;
export function cannotMove(post: Movable, group: readonly Movable[] = [], now = Date.now()): string | null {
  if (post.state === 'scheduled' || [post, ...group].some((row) => canChangeTime(row, now))) return null;
  return CANNOT_MOVE[post.state];
}

/**
 * What the release of a drag does. A post that cannot move says why, wherever it is released. Otherwise: over a
 * day or a suggested time, it drops there; over a day that has passed, it says so; anywhere else, nothing (the
 * drag was called off).
 */
export function releaseAnswer(blocked: string | null, place: string | null): { kind: 'say'; message: string } | { kind: 'drop'; target: Drop } | { kind: 'nothing' } {
  if (blocked) return { kind: 'say', message: blocked };
  if (place?.startsWith('past:')) return { kind: 'say', message: DAY_PASSED };
  const target = readDropKey(place);
  return target ? { kind: 'drop', target } : { kind: 'nothing' };
}

/** Whether a place lights up under a drag: only a day or a time that can take what is dragged. */
export function placeTakes(blocked: string | null, place: string | null): boolean {
  return !blocked && readDropKey(place) !== null;
}
