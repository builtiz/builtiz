'use client';

import type { PostSummary } from '@builtiz/contracts';
import { useState } from 'react';
import { chipsOf, dateWords, isPastDay, weekdayWords } from '../../lib/calendar-dates';
import { STATE_DOT, STATE_WORDS } from '../post-state';
import { DayColumns } from './day-columns';
import { dropTarget, type DragControl } from './drag';
import { PostChip } from './post-card';

/**
 * Month: the full weeks of the month, each day with up to 3 chips (time and first words, in the state's colour),
 * then "+N more", which opens that day. On a phone a day shows one dot per post, and tapping it shows its posts
 * under the month.
 */
export function MonthView({
  weeks,
  month,
  zone,
  today,
  now,
  taken,
  postsOf,
  drag,
  onOpenDay,
}: {
  weeks: string[][];
  /** `2026-11`: days of other months are drawn quieter. */
  month: string;
  zone: string;
  today: string;
  now: number;
  taken: readonly number[];
  postsOf: (date: string) => PostSummary[];
  drag: DragControl;
  onOpenDay: (date: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = picked && weeks.some((week) => week.includes(picked)) ? picked : weeks.flat().includes(today) ? today : null;
  return (
    <div className="flex flex-col gap-2 p-2">
      {/* Each day says its own weekday and date to a screen reader, so the row of weekdays is only seen. */}
      <div className="flex flex-col gap-1">
        <div aria-hidden="true" className="grid grid-cols-7 gap-1">
          {weeks[0]!.map((date) => (
            <span key={date} className="px-1 text-center text-xs font-semibold text-ink-secondary sm:text-left">
              {weekdayWords(date, true)}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} className="grid grid-cols-7 gap-1">
            {week.map((date) => (
              <MonthDay
                key={date}
                date={date}
                inMonth={date.startsWith(month)}
                zone={zone}
                today={today}
                posts={postsOf(date)}
                drag={drag}
                chosen={date === chosen}
                onPick={() => setPicked(date)}
                onOpenDay={onOpenDay}
              />
            ))}
          </div>
        ))}
      </div>
      {/* On a phone the chosen day's posts show under the month. */}
      {chosen ? (
        <section aria-label={`Posts on ${dateWords(chosen, today)}`} className="sm:hidden">
          <DayColumns days={[chosen]} wide zone={zone} today={today} now={now} taken={taken} postsOf={postsOf} drag={drag} />
        </section>
      ) : null}
    </div>
  );
}

function MonthDay({
  date,
  inMonth,
  zone,
  today,
  posts,
  drag,
  chosen,
  onPick,
  onOpenDay,
}: {
  date: string;
  inMonth: boolean;
  zone: string;
  today: string;
  posts: PostSummary[];
  drag: DragControl;
  chosen: boolean;
  onPick: () => void;
  onOpenDay: (date: string) => void;
}) {
  const [over, setOver] = useState(false);
  const past = isPastDay(date, today);
  const isToday = date === today;
  const { shown, more } = chipsOf(posts);
  const count = posts.length === 1 ? '1 post' : `${posts.length} posts`;
  const target = dropTarget(drag, { kind: 'day', date }, !past, setOver);
  const number = (
    <span
      className={`flex size-6 items-center justify-center rounded-full text-xs font-bold tabular-nums ${isToday ? 'bg-primary text-primary-foreground' : inMonth && !past ? 'text-foreground' : 'text-muted-foreground'}`}
    >
      {Number(date.slice(8, 10))}
    </span>
  );
  return (
    <div
      {...target}
      data-over={over ? '' : undefined}
      className={`flex min-h-14 min-w-0 flex-col gap-0.5 rounded-lg p-1 transition-colors duration-150 data-over:bg-accent data-over:ring-2 data-over:ring-ring sm:min-h-28 ${inMonth ? 'bg-background' : 'bg-background/50'}`}
    >
      {/* On a phone: the day is a button that shows its posts under the month. */}
      <button
        type="button"
        aria-pressed={chosen}
        aria-label={`${isToday ? 'Today, ' : ''}${dateWords(date, today)}, ${count}`}
        onClick={onPick}
        className="flex flex-1 flex-col items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent pointer-coarse:min-h-11 sm:hidden"
      >
        {number}
        <span aria-hidden="true" className="flex flex-wrap justify-center gap-0.5">
          {posts.slice(0, 6).map((post) => (
            <span key={post.id} title={STATE_WORDS[post.state]} className={`size-1.5 rounded-full ${STATE_DOT[post.state]}`} />
          ))}
        </span>
      </button>
      {/* Wider: the day's number opens it as a day, then up to 3 chips. */}
      <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
        <button
          type="button"
          onClick={() => onOpenDay(date)}
          aria-label={`Show ${dateWords(date, today)} as a day, ${count}`}
          className="w-fit rounded-full outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          {number}
        </button>
        {shown.map((post) => (
          <PostChip key={post.id} post={post} zone={zone} drag={drag} />
        ))}
        {more > 0 ? (
          <button
            type="button"
            onClick={() => onOpenDay(date)}
            className="w-fit rounded px-1.5 py-0.5 text-xs font-semibold text-ink-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {`+${more} more`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
