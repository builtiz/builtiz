import { type ReactNode, useMemo } from 'react';
import type { PostSummary } from '@builtiz/contracts';
import { activityBuckets, type ActivityInterval, type ActivityMeasure, type ActivityRange } from '../lib/publishing-activity';
import { Button } from './ui/button';
import { NativeSelect } from './ui/native-select';

export const activityDate = (day: string) => new Date(day).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', timeZone: 'UTC',
});
export const activityRange = ({ start, end }: ActivityRange) =>
  start === end ? activityDate(start) : `${activityDate(start)} – ${activityDate(end)}`;

export type PreviousActivity =
  | { state: 'partial' }
  | { state: 'refused'; message: string }
  | { state: 'idle'; load: () => void }
  | { state: 'loading' }
  | { state: 'failed'; load: () => void }
  | { state: 'ready'; range: ActivityRange; posts: number; deliveries: number };

export function PublishingActivity({
  range, rows, zone, selection, select, previous, totals, includesToday, measure, interval, setMeasure, setInterval, empty,
}: {
  empty?: { title: string; detail: string; action: ReactNode };
  range: ActivityRange;
  rows: PostSummary[];
  zone: string;
  selection: ActivityRange | null;
  select: (range: ActivityRange | null) => void;
  previous: PreviousActivity;
  totals: Record<ActivityMeasure, number>;
  includesToday: boolean;
  measure: ActivityMeasure;
  interval: ActivityInterval;
  setMeasure: (measure: ActivityMeasure) => void;
  setInterval: (interval: ActivityInterval) => void;
}) {
  const buckets = useMemo(() => activityBuckets(rows, zone, range, interval, measure), [rows, zone, range, interval, measure]);
  const hasActivity = rows.length > 0;
  const spansBuckets = measure === 'posts' && buckets.reduce((sum, bucket) => sum + bucket.count, 0) > totals.posts;
  const peak = Math.max(...buckets.map(({ count }) => count), 1);
  const step = Math.ceil(peak / 4);
  const top = step * Math.ceil(peak / step);
  const ticks = Array.from({ length: 1 + top / step }, (_, i) => top - i * step);
  const countWords = (count: number) => measure === 'posts' ? `${count} ${count === 1 ? 'post' : 'posts'}` : `${count} delivered`;
  const selected = buckets.find(({ start, end }) => start === selection?.start && end === selection?.end);
  const canCompare = previous.state === 'idle' || previous.state === 'failed';
  const showComparison = !empty || previous.state === 'ready';
  const compare = canCompare && <Button variant="ghost" size="sm" onClick={previous.load}>Compare previous period</Button>;
  const delta = previous.state === 'ready' ? totals[measure] - previous[measure] : 0;
  const midpoint = buckets.length > 2 ? buckets[Math.floor(buckets.length / 2)]?.start : undefined;

  return (
    <section className="min-w-0 rounded-2xl bg-card p-4 shadow-card md:p-5" aria-label="Posting activity">
      {empty && <div className="flex flex-col items-center gap-3 px-2 py-2 text-center">
        <h2 className="workspace-title text-lg">{empty.title}</h2>
        <p className="text-sm text-ink-secondary">{empty.detail}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {empty.action}
          {compare}
        </div>
      </div>}
      {showComparison && <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="workspace-title text-lg">Posting activity</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <NativeSelect className="w-auto" aria-label="Count" value={measure} onChange={(event) => setMeasure(event.target.value as ActivityMeasure)}>
            <option value="deliveries">Deliveries</option><option value="posts">Posts</option>
          </NativeSelect>
          {hasActivity && <NativeSelect className="w-auto" aria-label="Group by" value={interval} onChange={(event) => {
            setInterval(event.target.value as ActivityInterval);
            select(null);
          }}>
            <option value="day">Daily</option><option value="week">Weekly</option>
          </NativeSelect>}
        </div>
      </div>}
      {hasActivity && <>
        <div className="mt-4 flex min-w-0 gap-2">
          <div aria-hidden className="relative h-32 w-9 shrink-0 text-right text-xs text-ink-secondary tabular-nums">
            {ticks.map((tick) => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 * (top - tick) / top}%` }}>{tick}</span>)}
          </div>
          <div className="relative flex h-32 min-w-0 flex-1 items-end">
            {ticks.map((tick) => <span key={tick} aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-border" style={{ top: `${100 * (top - tick) / top}%` }} />)}
            {buckets.map((bucket) => {
              const active = bucket === selected;
              const label = `${activityRange(bucket)}, ${countWords(bucket.count)}`;
              return (
                <button key={bucket.start} type="button" aria-label={label} aria-pressed={active} title={label}
                  disabled={!bucket.count} onClick={() => select(active ? null : bucket)}
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center enabled:cursor-pointer focus-visible:z-10">
                  <span style={{ height: bucket.count ? `${100 * bucket.count / top}%` : 2 }}
                    className={`block w-4/5 max-w-9 rounded-t-sm ${active ? 'bg-link' : bucket.count ? 'bg-foreground group-hover:bg-link' : 'bg-border'}`} />
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-2 ml-11 flex justify-between gap-1 text-xs text-ink-secondary">
          <span>{activityDate(range.start)}</span>
          {midpoint && <span>{activityDate(midpoint)}</span>}
          {range.end !== range.start && <span>{activityDate(range.end)}</span>}
        </div>
        {spansBuckets && <p className="mt-2 text-sm text-ink-secondary">
          Each bar counts a post once per {interval === 'day' ? 'day' : 'week'} it was delivered. The total counts it once for the whole period.
        </p>}
      </>}
      {!empty && (hasActivity || canCompare) && <div className="mt-3 flex flex-wrap items-center gap-2">
        {hasActivity && <NativeSelect className="w-full sm:w-52" aria-label={interval === 'day' ? 'Activity day' : 'Activity week'}
          value={selected?.start ?? ''} onChange={(event) => select(buckets.find(({ start }) => start === event.target.value) ?? null)}>
          <option value="">{interval === 'day' ? 'All days' : 'All weeks'}</option>
          {buckets.filter(({ count }) => count > 0).reverse().map((bucket) =>
            <option key={bucket.start} value={bucket.start}>{activityRange(bucket)} · {countWords(bucket.count)}</option>)}
        </NativeSelect>}
        {compare}
      </div>}
      <div role="status" className="mt-2 text-sm text-ink-secondary empty:hidden">
        {previous.state === 'refused' && <p>{previous.message}</p>}
        {previous.state === 'loading' && <p>Loading the previous period…</p>}
        {previous.state === 'failed' && <p>Couldn’t load the previous period.</p>}
        {previous.state === 'ready' && <>
          <p><strong className="text-foreground">{countWords(totals[measure])}</strong> in this period · {countWords(previous[measure])} in {activityRange(previous.range)} ({delta > 0 ? '+' : ''}{delta})</p>
          {includesToday && <p>Today is still in progress.</p>}
        </>}
      </div>
    </section>
  );
}
