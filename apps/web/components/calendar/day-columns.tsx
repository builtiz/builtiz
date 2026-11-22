'use client';

import type { PostSummary } from '@builtiz/contracts';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState, type KeyboardEvent } from 'react';
import { addPostTime, dateWords, isPastDay, nowLineAt, showsSuggestions, suggestedTimes, weekdayWords, type Drop } from '../../lib/calendar-dates';
import { rowAfterKey } from '../../lib/draft-list';
import { timeWords, whenWords } from '../../lib/schedule-times';
import { dropTarget, type DragControl } from './drag';
import { PostCard, type Roving } from './post-card';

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
 * on, a day also shows its suggested times as dashed marks (in Week only on a day with fewer than 2 posts), and
 * "Add post" at its end. On a narrow window the days of a week stack, one under the other. Each day is one stop
 * for the keyboard; arrow keys, Home and End move inside it.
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

const ADD = 'add';
const HEAD = 'head';

function DayColumn({ date, wide, onOpenDay, zone, today, now, taken, postsOf, drag }: Common & { date: string; wide?: boolean; onOpenDay?: (date: string) => void }) {
  const [over, setOver] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const past = isPastDay(date, today);
  const isToday = date === today;
  const posts = postsOf(date);
  const slots = past || !showsSuggestions(wide ? 'day' : 'week', posts.length) ? [] : suggestedTimes(date, zone, now, taken);
  // Posts and suggested times, in time order; the Now line goes between them on today.
  const items = [...posts.map((post) => ({ at: Date.parse(post.publishAt), post })), ...slots.map((at) => ({ at, post: null }))].sort((a, b) => a.at - b.at);
  const nowAt = isToday ? nowLineAt(items.map((item) => ({ publishAt: new Date(item.at).toISOString() })), now) : -1;
  const target = dropTarget(drag, { kind: 'day', date }, !past, setOver);
  const count = posts.length === 1 ? '1 post' : `${posts.length} posts`;

  const keyOf = (item: (typeof items)[number]) => (item.post ? item.post.id : `slot-${item.at}`);
  const keys = [...(wide || !onOpenDay ? [] : [HEAD]), ...items.map(keyOf), ...(past ? [] : [ADD])];
  const current = active && keys.includes(active) ? active : (items[0] ? keyOf(items[0]) : keys[0]);
  const roving = (key: string): Roving => ({ itemKey: key, tabIndex: key === current ? 0 : -1, onFocus: () => setActive(key) });

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    // Only from an item itself: keys in a card's open menu belong to the menu.
    if (!(event.target as HTMLElement).matches('[data-key]')) return;
    const to = rowAfterKey(keys, current, event.key);
    if (to === null) return;
    event.preventDefault();
    setActive(to);
    event.currentTarget.querySelector<HTMLElement>(`[data-key="${to}"]`)?.focus();
  };

  return (
    <li
      {...target}
      onKeyDown={onKeyDown}
      data-over={over ? '' : undefined}
      className={`flex min-w-0 flex-col gap-1.5 rounded-xl p-1.5 transition-colors duration-150 data-over:bg-accent data-over:ring-2 data-over:ring-ring ${past ? 'bg-background/60' : 'bg-background'}`}
    >
      <DayHeading date={date} today={today} isToday={isToday} past={past} wide={wide} count={count} onOpenDay={onOpenDay} roving={roving(HEAD)} />
      {items.map((item, index) => (
        <div key={keyOf(item)} className="contents">
          {index === nowAt ? <NowLine /> : null}
          {item.post ? (
            <PostCard post={item.post} zone={zone} long={wide} drag={drag} roving={roving(keyOf(item))} />
          ) : (
            <SuggestedTime at={item.at} zone={zone} now={now} drag={drag} roving={roving(keyOf(item))} />
          )}
        </div>
      ))}
      {isToday && nowAt === items.length ? <NowLine /> : null}
      {!past ? (
        <Link
          href={newPostAt(addPostTime(date, zone, now, taken))}
          aria-label={`Add a post on ${dateWords(date, today)}`}
          data-key={ADD}
          tabIndex={roving(ADD).tabIndex}
          onFocus={roving(ADD).onFocus}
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

function DayHeading({
  date,
  today,
  isToday,
  past,
  wide,
  count,
  onOpenDay,
  roving,
}: {
  date: string;
  today: string;
  isToday: boolean;
  past: boolean;
  wide?: boolean;
  count: string;
  onOpenDay?: (date: string) => void;
  roving: Roving;
}) {
  const inner = (
    <>
      {isToday ? <span className="sr-only">Today, </span> : null}
      <span className={`text-xs font-semibold uppercase ${past ? 'text-muted-foreground' : 'text-ink-secondary'}`}>
        <span aria-hidden="true">{weekdayWords(date, true)}</span>
        <span className="sr-only">{weekdayWords(date)}</span>
      </span>
      {/* Today is marked by a ring and bold type, not a second blue control. */}
      <span
        className={`flex size-7 items-center justify-center rounded-full text-body tabular-nums ${isToday ? 'font-extrabold text-foreground ring-2 ring-foreground' : past ? 'font-bold text-muted-foreground' : 'font-bold text-foreground'}`}
      >
        <span className="sr-only">{dateWords(date, today).split(', ').slice(1).join(', ')}</span>
        <span aria-hidden="true">{Number(date.slice(8, 10))}</span>
      </span>
      {isToday ? (
        <span aria-hidden="true" className="text-xs font-bold text-foreground">
          Today
        </span>
      ) : null}
      <span className="sr-only">{`, ${count}`}</span>
    </>
  );
  if (wide || !onOpenDay) return <h3 className="flex items-center gap-1.5 px-1 py-0.5">{inner}</h3>;
  return (
    <h3>
      <button
        type="button"
        data-key={roving.itemKey}
        tabIndex={roving.tabIndex}
        onFocus={roving.onFocus}
        onClick={() => onOpenDay(date)}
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
    <div className="flex items-center gap-1.5 px-0.5 text-xs font-semibold text-foreground">
      <span>Now</span>
      <span aria-hidden="true" className="h-0.5 flex-1 rounded-full bg-foreground" />
    </div>
  );
}

/** A suggested time: a dashed mark that starts a post at that time. A post or a draft can be dropped on it to take the time. */
function SuggestedTime({ at, zone, now, drag, roving }: { at: number; zone: string; now: number; drag: DragControl; roving: Roving }) {
  const [over, setOver] = useState(false);
  const target = dropTarget(drag, { kind: 'time', at } satisfies Drop, true, setOver);
  return (
    <Link
      href={newPostAt(at)}
      aria-label={`Write a post for ${whenWords(at, zone, now)}`}
      data-key={roving.itemKey}
      tabIndex={roving.tabIndex}
      onFocus={roving.onFocus}
      {...target}
      data-over={over ? '' : undefined}
      className="flex items-center gap-1 rounded-lg border border-dashed border-input-edge/60 px-2 py-1.5 text-xs text-ink-secondary transition-colors duration-150 outline-none hover:border-input-edge hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-over:border-primary data-over:bg-card data-over:text-foreground pointer-coarse:min-h-11"
    >
      <Plus aria-hidden="true" className="size-3.5" />
      <span className="tabular-nums">{timeWords(at, zone)}</span>
    </Link>
  );
}
