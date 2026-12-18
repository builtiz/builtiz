import { keepScheduledReview, type ScheduledReview } from './post-rows';
import type { LocalTime } from './schedule-times';

export interface ScheduledTimeEdit {
  review: ScheduledReview;
  fields: LocalTime;
}

/** Keep the schedule first shown while a person is changing its time. */
export function editScheduledTime(previous: ScheduledTimeEdit | null, current: ScheduledReview, fields: LocalTime): ScheduledTimeEdit {
  return { review: keepScheduledReview(previous?.review ?? null, current, true), fields };
}

/** Keep the fields open when someone restores the original words after choosing a time. */
export function scheduledTimeFieldsOpen(opened: boolean, edit: ScheduledTimeEdit | null): boolean {
  return opened || edit !== null;
}
