import type { PostSummary } from '@builtiz/contracts';
import { deliveryDay } from './publishing-analytics';
import { addDays } from './schedule-times';

export type ActivityRange = { start: string; end: string };
export type ActivityMeasure = 'posts' | 'deliveries';
export type ActivityInterval = 'day' | 'week';

export function previousPeriod({ start, days }: { start: string; days: number }): ActivityRange {
  return { start: addDays(start, -days), end: addDays(start, -1) };
}

export function activityBuckets(
  rows: readonly PostSummary[],
  zone: string,
  { start, end }: ActivityRange,
  interval: ActivityInterval,
  measure: ActivityMeasure,
) {
  const buckets: { range: ActivityRange; ids: Set<string> }[] = [];
  const days = new Map<string, Set<string>>();
  const step = interval === 'day' ? 1 : 7;
  for (let first = start; first <= end; first = addDays(first, step)) {
    const last = addDays(first, step - 1);
    const range = { start: first, end: last < end ? last : end };
    const ids = new Set<string>();
    buckets.push({ range, ids });
    for (let day = range.start; day <= range.end; day = addDays(day, 1)) days.set(day, ids);
  }
  for (const row of rows) {
    if (row.postedAt) days.get(deliveryDay(row.postedAt, zone))?.add(measure === 'posts' ? row.draftId : row.id);
  }
  return buckets.map(({ range, ids }) => ({ ...range, count: ids.size }));
}
