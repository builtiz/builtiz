import type { PostSummary } from '@builtiz/contracts';
/**
 * Every rule about the time of a post, as plain code with tests (schedule-times.test.ts): the presets, the
 * 5-minute marks, the earliest and latest time, the words for a time in the account's zone, turning a date and
 * a time typed in that zone into one moment, and the groups of the Scheduled list.
 *
 * Only `Intl` is used, no date library. A moment is a number of milliseconds (`Date.now()`); a time typed by a
 * person is a calendar date and a clock time in the account's zone. Words follow docs/ui-copy.md rule 9: the
 * weekday, the month as a word, no all-number date, no "noon" or "midnight", no bare zone abbreviation, and the
 * year only when it is not this year.
 */

import { SCHEDULE_LATEST_DAYS } from '@builtiz/contracts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Times are offered and typed in steps of 5 minutes. */
export const STEP_MS = 5 * MINUTE_MS;
/** The earliest time is at least this far ahead, so Undo (30 seconds) always comes before the post. */
export const EARLIEST_AHEAD_MS = 2 * MINUTE_MS;
/** The hour a "morning" preset means. */
const MORNING_HOUR = 9;
const AFTERNOON_HOUR = 13;

export const TIME_CHANGE_UNCONFIRMED = "Builtiz couldn't confirm the change. Check Calendar before trying again.";
export const TIME_PASSED = 'That time has passed. Choose a later time.';
/** A time still ahead, but nearer than Builtiz can post it on time: the person is told the rule, not that it "passed". */
export const TIME_TOO_SOON = 'Choose a time at least 2 minutes from now.';
export const TOO_FAR = 'Choose a time within a year from now.';

/** A date and a clock time on the account's calendar: `2026-11-22` and `09:00`, as the browser's date and time fields hold them. */
export interface LocalTime {
  date: string;
  time: string;
  /** The chosen instant when two moments share this clock reading. */
  occurrence?: number;
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

const partFormats = new Map<string, Intl.DateTimeFormat>();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function partsIn(instant: number, zone: string): Parts {
  let format = partFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    partFormats.set(zone, format);
  }
  const found: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) found[part.type] = part.value;
  return {
    year: Number(found.year),
    month: Number(found.month),
    day: Number(found.day),
    hour: Number(found.hour) % 24,
    minute: Number(found.minute),
    second: Number(found.second),
    weekday: WEEKDAYS.indexOf(found.weekday ?? ''),
  };
}

/** How far the zone's clock is ahead of UTC at this moment, in milliseconds. */
function offsetAt(instant: number, zone: string): number {
  const p = partsIn(instant, zone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(instant / 1000) * 1000;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The date and clock time of a moment in the zone. */
export function toLocal(instant: number, zone: string): LocalTime {
  const p = partsIn(instant, zone);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})$/;

type ClockResolution = { matches: number[]; advanced: number };

function resolveClock(local: LocalTime, zone: string): ClockResolution | null {
  const date = DATE.exec(local.date);
  const time = TIME.exec(local.time);
  if (!date || !time) return null;
  const [year, month, day, hour, minute] = [Number(date[1]), Number(date[2]), Number(date[3]), Number(time[1]), Number(time[2])];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The day must exist: 2026-02-30 is not a date.
  if (new Date(wall).getUTCDate() !== day) return null;
  const before = wall - offsetAt(wall - DAY_MS, zone);
  const after = wall - offsetAt(wall + DAY_MS, zone);
  const matches = [...new Set([before, after])].filter((candidate) => {
    const seen = toLocal(candidate, zone);
    return seen.date === local.date && seen.time === local.time;
  }).sort((a, b) => a - b);
  return { matches, advanced: before };
}

/** Resolve generated calendar anchors and presets. Interactive fields use readScheduleTime. */
export function fromLocal(local: LocalTime, zone: string): number | null {
  const resolved = resolveClock(local, zone);
  return resolved ? resolved.matches[0] ?? resolved.advanced : null;
}

export interface ScheduleTimeChoice {
  at: number | null;
  refusal: string | null;
  occurrences: number[];
  correction: { fields: LocalTime; label: string } | null;
}

export function readScheduleTime(local: LocalTime, zone: string, preferred?: number | null): ScheduleTimeChoice {
  const resolved = resolveClock(local, zone);
  const empty = { at: null, occurrences: [], correction: null };
  if (!resolved) return { ...empty, refusal: CHOOSE_TIME };
  if (!resolved.matches.length) {
    const corrected = toLocal(resolved.advanced, zone);
    const time = timeWords(resolved.advanced, zone);
    const next = corrected.date === local.date ? time : `${dayWords(resolved.advanced, zone, resolved.advanced)} at ${time}`;
    return {
      ...empty,
      refusal: 'That time is skipped when the clock changes. Choose another time.',
      correction: { fields: corrected, label: `Use ${next}` },
    };
  }
  const occurrences = resolved.matches.map((at) => {
    // A saved time may include seconds that the fields do not display.
    return preferred != null && preferred >= at && preferred < at + MINUTE_MS ? preferred : at;
  });
  const at = local.occurrence !== undefined && occurrences.includes(local.occurrence) ? local.occurrence
    : preferred != null && occurrences.includes(preferred) ? preferred
    : occurrences.length === 1 ? occurrences[0]! : null;
  return { at, occurrences: occurrences.length > 1 ? occurrences : [], refusal: at === null ? 'That time occurs twice. Choose which one to use.' : null, correction: null };
}

export function scheduleTimeProblem(choice: ScheduleTimeChoice, now: number): string | null {
  return choice.at === null ? choice.refusal : refuseTime(choice.at, now);
}

export function repeatedTimeOffset(at: number, zone: string): string | null {
  return (resolveClock(toLocal(at, zone), zone)?.matches.length ?? 0) > 1 ? offsetWords(zone, at) : null;
}

export function scheduleTimeWords(at: number, zone: string, now: number): string {
  const words = whenWords(at, zone, now);
  const offset = repeatedTimeOffset(at, zone);
  return offset ? `${words} (${offset})` : words;
}

/** The next 5-minute mark at or after a moment. Zones are whole quarter hours from UTC, so a mark there is a mark in every zone. */
export function upToStep(instant: number): number {
  return Math.ceil(instant / STEP_MS) * STEP_MS;
}

/** The earliest time Builtiz offers: the next 5-minute mark at least 2 minutes away. */
export function earliestTime(now: number): number {
  return upToStep(now + EARLIEST_AHEAD_MS);
}

/** The latest time the API takes. */
export function latestTime(now: number): number {
  return now + SCHEDULE_LATEST_DAYS * DAY_MS;
}

/** Why a time cannot be used, as a sentence, or null when it can. Asked as the time changes and again at the press. */
export function refuseTime(instant: number, now: number): string | null {
  if (instant <= now) return TIME_PASSED;
  if (instant < now + EARLIEST_AHEAD_MS) return TIME_TOO_SOON;
  if (instant > latestTime(now)) return TOO_FAR;
  return null;
}

export const CHOOSE_TIME = 'Choose a date and a time.';

/**
 * A date and a time typed in the composer's two fields: the moment they mean, and why it cannot be used (as a
 * sentence), or null when it can.
 */
export function readFields(local: LocalTime, zone: string, now: number): { at: number | null; refusal: string | null } {
  const at = fromLocal(local, zone);
  if (at === null) return { at: null, refusal: CHOOSE_TIME };
  return { at, refusal: refuseTime(at, now) };
}

/** Days from one calendar date to another (`2026-11-21` to `2026-11-22` is 1). */
export function daysBetween(from: string, to: string): number {
  const day = (value: string) => {
    const [y, m, d] = value.split('-').map(Number);
    return Date.UTC(y!, m! - 1, d!) / DAY_MS;
  };
  return Math.round(day(to) - day(from));
}

/** The calendar date `days` after another. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y!, m! - 1, d! + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

const wordFormats = new Map<string, Intl.DateTimeFormat>();
function wordFormat(zone: string, kind: 'when' | 'when-year' | 'time'): Intl.DateTimeFormat {
  const key = `${zone}|${kind}`;
  let format = wordFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h12',
      ...(kind === 'time' ? {} : { weekday: 'short', month: 'short', day: 'numeric' }),
      ...(kind === 'when-year' ? { year: 'numeric' } : {}),
    });
    wordFormats.set(key, format);
  }
  return format;
}
// Some versions of Intl put a narrow space before AM and PM. One plain space reads the same everywhere.
const plain = (words: string) => words.replace(/[  ]/g, ' ');

/** "4:05 PM" in the zone. */
export function timeWords(instant: number, zone: string): string {
  return plain(wordFormat(zone, 'time').format(instant));
}

/** "Sun, Nov 22, 9:00 AM" in the zone; with the year ("Fri, Jan 22, 2027, 9:00 AM") only when it is not this year there. */
export function whenWords(instant: number, zone: string, now: number): string {
  const sameYear = partsIn(instant, zone).year === partsIn(now, zone).year;
  return plain(wordFormat(zone, sameYear ? 'when' : 'when-year').format(instant));
}

/** "Fri, Jan 22" in the zone; with the year ("Fri, Jan 22, 2027") only when it is not this year there. A day with no time needs no city. */
export function dayWords(instant: number, zone: string, now: number): string {
  const sameYear = partsIn(instant, zone).year === partsIn(now, zone).year;
  return plain(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }).format(instant));
}

/** A row's time, said first: "Today, 4:05 PM", "Tomorrow, 9:00 AM", "Yesterday, 8:00 PM", or "Tue, Nov 24, 9:00 AM". */
export function rowWords(instant: number, zone: string, now: number): string {
  const days = daysBetween(toLocal(now, zone).date, toLocal(instant, zone).date);
  if (days === 0) return `Today, ${timeWords(instant, zone)}`;
  if (days === 1) return `Tomorrow, ${timeWords(instant, zone)}`;
  if (days === -1) return `Yesterday, ${timeWords(instant, zone)}`;
  return whenWords(instant, zone, now);
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A time said short enough for a button: "Today 4:05 PM", "Tomorrow 9:00 AM", "Tue 9:00 AM" within the week ahead,
 * else "Dec 1, 9:00 AM" (with the year when it is not this year).
 */
export function shortWhenWords(instant: number, zone: string, now: number): string {
  const days = daysBetween(toLocal(now, zone).date, toLocal(instant, zone).date);
  const time = timeWords(instant, zone);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  const p = partsIn(instant, zone);
  if (days > 1 && days < 7) return `${SHORT_DAYS[p.weekday]} ${time}`;
  const date = `${SHORT_MONTHS[p.month - 1]} ${p.day}`;
  return p.year === partsIn(now, zone).year ? `${date}, ${time}` : `${date}, ${p.year}, ${time}`;
}

/** A preset's time: only the clock time when it is today, the day and time otherwise. */
function presetWords(instant: number, zone: string, now: number): string {
  return toLocal(instant, zone).date === toLocal(now, zone).date ? timeWords(instant, zone) : whenWords(instant, zone, now);
}

export interface Preset {
  name: string;
  at: number;
  /** The time in words, as the preset shows it beside its name. */
  words: string;
}

/**
 * The three quick choices, each with its real time in the zone: tomorrow at 9:00 AM, Monday at 9:00 AM, and in
 * 1 hour (up to the next 5-minute mark). When tomorrow is Monday, the second is tomorrow at 1:00 PM instead, so
 * no two say the same.
 */
export function presets(now: number, zone: string): Preset[] {
  const today = toLocal(now, zone).date;
  const tomorrow = addDays(today, 1);
  const weekday = partsIn(now, zone).weekday;
  const at = (date: string, hour: number) => fromLocal({ date, time: `${pad(hour)}:00` }, zone)!;
  const tomorrowMorning = at(tomorrow, MORNING_HOUR);
  const tomorrowIsMonday = weekday === 0;
  // Days from today to the next Monday, never today itself.
  const toMonday = ((8 - weekday) % 7) || 7;
  const second = tomorrowIsMonday
    ? { name: 'Tomorrow afternoon', at: at(tomorrow, AFTERNOON_HOUR) }
    : { name: 'Monday morning', at: at(addDays(today, toMonday), MORNING_HOUR) };
  const inAnHour = upToStep(now + HOUR_MS);
  return [
    { name: 'Tomorrow morning', at: tomorrowMorning },
    second,
    { name: 'In 1 hour', at: inAnHour },
  ].map((preset) => ({ ...preset, words: presetWords(preset.at, zone, now) }));
}

/** Where the sheet starts: the post's own time when it has one still ahead, otherwise tomorrow morning. */
export function startingTime(now: number, zone: string, current?: number): number {
  if (current !== undefined && refuseTime(current, now) === null) return current;
  return presets(now, zone)[0]!.at;
}

export type AheadGroup = 'Earlier' | 'Today' | 'Tomorrow' | 'This week' | 'Later';

/**
 * The group of a row in the Scheduled list, by how far ahead its time is on the account's calendar: Today,
 * Tomorrow, the 5 days after that (This week), then Later. A failed post from an earlier day is Earlier.
 */
export function aheadGroup(instant: number, zone: string, now: number): AheadGroup {
  const days = daysBetween(toLocal(now, zone).date, toLocal(instant, zone).date);
  if (days < 0) return 'Earlier';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 7) return 'This week';
  return 'Later';
}

export type PastGroup = 'Today' | 'This week' | 'Older';

/** The group of a row in the Posted list, as the Drafts list groups: today, the 6 days before, older. */
export function pastGroup(instant: number, zone: string, now: number): PastGroup {
  const days = daysBetween(toLocal(instant, zone).date, toLocal(now, zone).date);
  if (days <= 0) return 'Today';
  if (days < 7) return 'This week';
  return 'Older';
}

/** The city a zone is named by: `America/Los_Angeles` is Los Angeles. */
export function cityOf(zone: string): string {
  const last = zone.split('/').at(-1) ?? zone;
  return last.replaceAll('_', ' ');
}

const isUniversal = (zone: string) => zone === 'UTC' || zone.startsWith('Etc/');

/** The one line that says which zone the times are in. */
export function zoneSentence(zone: string): string {
  if (isUniversal(zone)) return 'Times are in universal time.';
  return `Times are in ${cityOf(zone)} time.`;
}

/** Which zone the times are in, said in a toolbar: "Times in Los Angeles", or "Times in universal time". */
export function timesInWords(zone: string): string {
  return isUniversal(zone) ? 'Times in universal time' : `Times in ${cityOf(zone)}`;
}

/** The zone named for a toolbar: "Los Angeles time", or "Universal time". */
export function zoneName(zone: string): string {
  return isUniversal(zone) ? 'Universal time' : `${cityOf(zone)} time`;
}

/**
 * A time with its zone named by city, for the first time a screen shows it and for the toasts after an action
 * (docs/ui-copy.md rule 9): "Sun, Nov 22, 9:00 AM (Los Angeles time)".
 */
export function whenWithCity(instant: number, zone: string, now: number): string {
  return `${whenWords(instant, zone, now)} (${isUniversal(zone) ? 'universal time' : `${cityOf(zone)} time`})`;
}

/** A zone as the Settings list shows it: "Los Angeles (America)". */
export function zoneLabel(zone: string): string {
  const parts = zone.split('/');
  if (parts.length < 2) return zone === 'UTC' ? 'Universal time' : zone;
  return `${cityOf(zone)} (${parts.slice(0, -1).join(', ').replaceAll('_', ' ')})`;
}

/** How far a zone's clock is from Greenwich at a moment, as Settings shows it: "GMT−08:00", "GMT+05:30", "GMT". */
export function offsetWords(zone: string, at: number): string {
  const minutes = Math.round(offsetAt(at, zone) / MINUTE_MS);
  if (minutes === 0) return 'GMT';
  const sign = minutes < 0 ? '−' : '+';
  const size = Math.abs(minutes);
  return `GMT${sign}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

/** The zone this browser is in, or UTC when it does not say. */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * A post on any network waiting for the plan ahead of its time (the plan covers a month's earliest posts, 13 Dec
 * 2026): the one hold a new time may end, so it is the one held post that offers Change time and can be dragged.
 * Only with the end of its plan month from the API (`planUntil`), which says the plan counts that network by the
 * month: an X post on a plan with no X has none, and no new time would post it.
 */
export function waitsForPlanAhead(post: Partial<Pick<PostSummary, 'state' | 'problem' | 'publishAt' | 'planUntil'>>, now = Date.now()): boolean {
  return post.state === 'on_hold' && post.problem === 'needs_plan' && !!post.planUntil && post.publishAt !== undefined && Date.parse(post.publishAt) > now;
}

/** Whether a post's time can change: it waits for its time, or for the plan ahead of its time. One rule for the menu, a drag and the whole post. */
export function canChangeTime(post: Partial<Pick<PostSummary, 'state' | 'problem' | 'publishAt' | 'planUntil'>>, now = Date.now()): boolean {
  return post.state === 'scheduled' || waitsForPlanAhead(post, now);
}
