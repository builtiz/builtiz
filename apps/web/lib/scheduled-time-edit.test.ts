import { describe, expect, it } from 'vitest';
import { type ScheduledReview } from './post-rows';
import { settledOf } from './schedule-bar';
import { editScheduledTime, scheduledTimeFieldsOpen } from './scheduled-time-edit';

function review(draftId: string, publishAt: string): ScheduledReview {
  return { draftId, reviewed: [{ postId: 'post', socialAccountId: 'account' }], times: new Map([['post', publishAt]]) };
}

const previous = review('draft', '2026-12-19T09:00:00.000Z');
const refreshed = review('draft', '2026-12-19T10:00:00.000Z');
const first = { date: '2026-12-19', time: '' };
const second = { ...first, time: '11:00' };

describe('editing a scheduled time', () => {
  it('keeps the first review when a refresh arrives between keystrokes', () => {
    const started = editScheduledTime(null, previous, first);
    expect(editScheduledTime(started, refreshed, second)).toEqual({ review: previous, fields: second });
  });

  it('starts from the visible schedule when the previous change was discarded', () => {
    expect(editScheduledTime(null, refreshed, second)).toEqual({ review: refreshed, fields: second });
  });

  it('uses the new draft review when the editor opens another draft', () => {
    const another = review('another', '2026-12-19T10:00:00.000Z');
    expect(editScheduledTime(editScheduledTime(null, previous, first), another, second)).toEqual({ review: another, fields: second });
  });

  it('keeps the changed time visible after restoring the scheduled words', () => {
    const waiting = [{ id: 'post', network: 'bluesky' as const, state: 'scheduled' as const, publishAt: '2026-12-19T09:00:00.000Z' }];
    const base = { soon: [], waiting, posts: waiting, madeHere: [], now: Date.parse('2026-12-17T12:00:00.000Z') };
    expect(settledOf({ ...base, changed: true, retiming: scheduledTimeFieldsOpen(false, null) })).toBeNull();

    const edit = editScheduledTime(null, previous, second);
    expect(settledOf({ ...base, changed: false, retiming: scheduledTimeFieldsOpen(false, edit) })).toBeNull();
    expect(settledOf({ ...base, changed: false, retiming: scheduledTimeFieldsOpen(false, null) })?.kind).toBe('scheduled');
  });
});
