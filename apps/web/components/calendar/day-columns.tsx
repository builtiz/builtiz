'use client';

import type { PostSummary } from '@builtiz/contracts';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { addPostTime, dateWords, isPastDay, nowLineAt, suggestedTimes, weekdayWords, type Drop } from '../../lib/calendar-dates';
import { timeWords, whenWords } from '../../lib/schedule-times';
import { dropTarget, type DragControl } from './drag';
import { PostCard } from './post-card';

/** The address of a new post at a time: the composer's Schedule button offers that time. */
export const newPostAt = (at: number) => `/drafts/new?at=${encodeURIComponent(new Date(at).toISOString())}`;

interface Common {
  zone: string;
  today: string;
  now: number;
  taken: readonly number[];
  postsOf: (date: string) => PostSummary[];
  drag: DragControl;
}

/**
 * Week and Day: a column for each day with its posts as stacked cards in time order, no hour grid. From today
 * on, a day also shows its suggested times as dashed marks, and "Add post" at its end. On a narrow window the
 * days of a week stack, one under the other.
 */
export function DayColumns({ days, wide, onOpenDay, ...common }: Common & { days: string[]; wide?: boolean; onOpenDay?: (date: string) => void }) {
  return (
    <ol aria-label={wide ? 'Day' : 'Week'} className={`grid min-h-0 flex-1 gap-2 p-2 ${wide ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-7'}`}>
      {days.map((date) => (
        <DayColumn key={date} date={date} wide={wide} onOpenDay={onOpenDay} {...common} />
      ))}
    </ol>
  );
}

function DayColumn({ date, wide, onOpenDay, zone, today, now, taken, postsOf, drag }: Common & { date: string; wide?: boolean; onOpenDay?: (date: string) => void }) {
  const [over, setOver] = useState(false);
  const past = isPastDay(date, today);
  const isToday = date === today;
  const posts = postsOf(date);
  const slots = past ? [] : suggestedTimes(date, zone, now, taken);
  // Posts and suggested times, in time order; the Now line goes between them on today.
  const items = [...posts.map((post) => ({ at: Date.parse(post.publishAt), post })), ...slots.map((at) => ({ at, post: null }))].sort((a, b) => a.at - b.at);
  const nowAt = isToday ? nowLineAt(items.map((item) => ({ publishAt: new Date(item.at).toISOString() })), now) : -1;
  const target = dropTarget(drag, { kind: 'day', date }, !past, setOver);
  const heading = `${weekdayWords(date)}, ${dateWords(date, today).split(', ').slice(1).join(', ')}`;
  const count = posts.length === 1 ? '1 post' : `${posts.length} posts`;

  return (
    <li
      aria-label={`${isToday ? 'Today, ' : ''}${heading}, ${count}`}
      {...target}
      data-over={over ? '' : undefined}
      className={`flex min-w-0 flex-col gap-1.5 rounded-xl p-1.5 transition-colors duration-150 data-over:bg-accent data-over:ring-2 data-over:ring-ring ${past ? 'bg-background/60' : 'bg-background'}`}
    >
      <DayHeading date={date} today={today} isToday={isToday} past={past} wide={wide} onOpenDay={onOpenDay} />
      {items.map((item, index) => (
        <div key={item.post ? item.post.id : `slot-${item.at}`} className="contents">
          {index === nowAt ? <NowLine /> : null}
          {item.post ? <PostCard post={item.post} zone={zone} long={wide} drag={drag} /> : <SuggestedTime at={item.at} zone={zone} now={now} drag={drag} />}
        </div>
      ))}
      {isToday && nowAt === items.length ? <NowLine /> : null}
      {!past ? (
        <Link
          href={newPostAt(addPostTime(date, zone, now, taken))}
          aria-label={`Add a post on ${dateWords(date, today)}`}
          data-slot="quiet-link"
          className="mt-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-ink-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Add post
        </Link>
      ) : posts.length === 0 ? (
        <span className="px-1.5 py-1 text-xs text-muted-foreground">No posts</span>
      ) : null}
    </li>
  );
}

function DayHeading({ date, today, isToday, past, wide, onOpenDay }: { date: string; today: string; isToday: boolean; past: boolean; wide?: boolean; onOpenDay?: (date: string) => void }) {
  const inner = (
    <>
      <span className={`text-xs font-semibold uppercase ${past ? 'text-muted-foreground' : 'text-ink-secondary'}`}>{weekdayWords(date, true)}</span>
      <span
        className={`flex size-7 items-center justify-center rounded-full text-body font-bold tabular-nums ${isToday ? 'bg-primary text-primary-foreground' : past ? 'text-muted-foreground' : 'text-foreground'}`}
      >
        {Number(date.slice(8, 10))}
      </span>
      {isToday ? <span className="text-xs font-semibold text-primary">Today</span> : null}
    </>
  );
  if (wide || !onOpenDay) return <h3 className="flex items-center gap-1.5 px-1 py-0.5">{inner}</h3>;
  return (
    <h3>
      <button
        type="button"
        onClick={() => onOpenDay(date)}
        aria-label={`Show ${dateWords(date, today)} as a day`}
        className="flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        {inner}
      </button>
    </h3>
  );
}

/** The line that says where now is among today's posts. */
function NowLine() {
  return (
    <div className="flex items-center gap-1.5 px-0.5 text-xs font-semibold text-not-posted-foreground">
      <span>Now</span>
      <span aria-hidden="true" className="h-0.5 flex-1 rounded-full bg-not-posted-foreground" />
    </div>
  );
}

/** A suggested time: a dashed mark that starts a post at that time. A post or a draft can be dropped on it to take the time. */
function SuggestedTime({ at, zone, now, drag }: { at: number; zone: string; now: number; drag: DragControl }) {
  const [over, setOver] = useState(false);
  const target = dropTarget(drag, { kind: 'time', at } satisfies Drop, true, setOver);
  return (
    <Link
      href={newPostAt(at)}
      aria-label={`Write a post for ${whenWords(at, zone, now)}`}
      {...target}
      data-over={over ? '' : undefined}
      className="flex items-center gap-1 rounded-lg border border-dashed border-input-edge/60 px-2 py-1.5 text-xs text-ink-secondary transition-colors duration-150 outline-none hover:border-input-edge hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-over:border-primary data-over:bg-card data-over:text-foreground pointer-coarse:min-h-11"
    >
      <Plus aria-hidden="true" className="size-3.5" />
      <span className="tabular-nums">{timeWords(at, zone)}</span>
    </Link>
  );
}
