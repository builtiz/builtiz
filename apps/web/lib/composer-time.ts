/**
 * The composer's date and time fields, as plain code with tests (composer-time.test.ts): which time they show,
 * whether it differs from the post's, what is refused, and the words under them.
 */

import type { Post } from '@builtiz/contracts';
import { dateWords, isDate } from './calendar-dates';
import { earliestTime, fromLocal, readFields, refuseTime, timesInWords, timeWords, toLocal, type LocalTime } from './schedule-times';

export interface TimeFieldsInput {
  /** The scheduled post, or null for a draft not scheduled yet. */
  post: Pick<Post, 'publishAt'> | null;
  /** The time a suggested time in the Calendar asked for. */
  askedAt: number | null;
  /** The next open time, fixed once the upcoming posts were read; null until then. */
  offeredAt: number | null;
  /** What the person typed in the fields; null until they do. */
  typed: LocalTime | null;
  /** True after a press that was refused: an untouched time is then complained about too. */
  pressed: boolean;
  /** A sentence the API answered for the last press. */
  problem: string | null;
  zone: string;
  now: number;
}

export interface TimeFields {
  /** What the two fields show. Null while the next open time is not known yet. */
  shown: LocalTime | null;
  /** The moment the fields mean, or null when they cannot be read. */
  at: number | null;
  /** For a scheduled post: true when the fields ask for another time than the post has. */
  timeChanged: boolean;
  /** Why the time cannot be used, as a sentence, or null. */
  refusal: string | null;
  /** True when the time asked for in the Calendar passed while the draft was open. */
  askedPassed: boolean;
  /** The line under the fields: the date in words, the real moment when the clock time does not exist, and the zone. */
  note: string;
  /** The hint under the time field: the earliest time Builtiz takes now ("Earliest 2:05 PM"), only while the date shown is that time's date; else ''. */
  earliest: string;
}

/** "Earliest 2:05 PM": the earliest time offered, at least 2 minutes ahead (lib/schedule-times.ts `earliestTime`). */
export function earliestWords(now: number, zone: string): string {
  return `Earliest ${timeWords(earliestTime(now), zone)}`;
}

/**
 * - A scheduled post shows its own time; a new draft the time asked for (while it can still be used), else the
 *   next open time. Once the person types, the fields are theirs and never move under them.
 * - A time the person has not touched is not complained about; a typed one is, as it is typed.
 * - On the day the clocks go forward a clock time may not exist: the note names the real moment that will be used.
 */
export function timeFields(input: TimeFieldsInput): TimeFields {
  const { post, askedAt, offeredAt, typed, pressed, problem, zone, now } = input;
  const today = toLocal(now, zone).date;
  const askedPassed = !post && askedAt !== null && refuseTime(askedAt, now) !== null;
  const start = post ? Date.parse(post.publishAt) : askedAt !== null && !askedPassed ? askedAt : offeredAt;
  const shown = typed ?? (start === null ? null : toLocal(start, zone));
  const earliestDate = toLocal(earliestTime(now), zone).date;
  const earliest = !shown || shown.date === earliestDate ? earliestWords(now, zone) : '';
  if (!shown) return { shown: null, at: null, timeChanged: false, refusal: problem, askedPassed, note: `${timesInWords(zone)}.`, earliest };
  const read = readFields(shown, zone, now);
  const timeChanged = !!post && typed !== null && read.at !== Date.parse(post.publishAt);
  const judged = typed !== null || pressed;
  const refusal = problem ?? (judged && (!post || timeChanged) ? read.refusal : null);
  const moved = read.at !== null && toLocal(read.at, zone).time !== shown.time;
  const note = [
    isDate(shown.date) ? `${dateWords(shown.date, today)}.` : null,
    moved ? `${timeWords(read.at!, zone)}, clocks go forward.` : null,
    `${timesInWords(zone)}.`,
    askedPassed && typed === null ? 'The time you picked has passed. This is the next open time.' : null,
  ]
    .filter(Boolean)
    .join(' ');
  return { shown, at: read.at, timeChanged, refusal, askedPassed, note, earliest };
}

/** What of a scheduled post's draft is not in the post yet. */
export interface Unapplied {
  words: boolean;
  time: boolean;
}

/** The line beside "Update post": what one press will put into the post. Null when nothing waits. */
export function unappliedWords(unapplied: Unapplied): string | null {
  if (unapplied.words && unapplied.time) return 'This post still has its old text and time. Press Update post to use your changes.';
  if (unapplied.words) return 'This post will still be posted with the old text. Press Update post to use your edits.';
  if (unapplied.time) return 'The time is not changed yet. Press Update post to use the new time.';
  return null;
}

/** Whether the moment a typed clock time means is the one typed (false in the hour the clocks skip). */
export function clockTimeExists(local: LocalTime, zone: string): boolean {
  const at = fromLocal(local, zone);
  return at !== null && toLocal(at, zone).time === local.time;
}
