'use client';

import type { PostSummary } from '@builtiz/contracts';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type KeyboardEvent } from 'react';
import { addPostTime, calendarCountWords, dateWords, isPastDay, nowLineAt, showsSuggestions, suggestedTimes, weekdayWords, type Drop } from '../../lib/calendar-dates';
import { rowAfterKey } from '../../lib/draft-list';
import { timeWords, whenWords } from '../../lib/schedule-times';
import { useCalendarActions } from './calendar-actions';
import { dropPlace, type DragControl } from './drag';
import { PostCard, type Roving } from './post-card';
import type { PostGroup } from '../../lib/post-groups';
import { WeekOverview } from './week-overview';


interface Common {
  zone: string;
  exact: boolean;
  today: string;
  now: number;
  taken: readonly number[];
  groupsOf: (date: string) => PostGroup<PostSummary>[];
  drag: DragControl;
}

/**
 * Week and Day: a column for each day with its posts as stacked cards in time order, no hour grid. From today
 * on, a day also shows its suggested times as quiet marks (in Week only on a day with fewer than 2 posts); a day
 * without them ends with "Add post". On a narrow window the days of a week stack, one under the other. Each day is one stop
 * for the keyboard; arrow keys, Home and End move inside it.
 */
export function DayColumns({ days, wide, onOpenDay, ...common }: Common & { days: string[]; wide?: boolean; onOpenDay?: (date: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const selected = picked && days.includes(picked) ? picked : days.includes(common.today) ? common.today : days[0]!;
  function jump(date: string) {
    setPicked(date);
    const day = list.current?.querySelector<HTMLElement>(`[data-calendar-day="${date}"]`);
    // Keep the chosen day's real heading in focus so the next Tab reaches the posts.
    day?.querySelector<HTMLElement>('[data-week-day-heading]')?.focus({ preventScroll: true });
    day?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  return (
    <>
      {!wide && days.length === 7 ? <WeekOverview days={days} today={common.today} selected={selected} countOf={date => common.groupsOf(date).length} exact={common.exact} onJump={jump} /> : null}
      {/* While something that can move is dragged, the suggested times show their dashed edge as places to drop on. */}
      <ol ref={list} aria-label={wide ? 'Day' : 'Week'} data-dragging={common.drag.dragged && !common.drag.blocked ? '' : undefined} className={`group/days grid min-h-0 flex-1 gap-1.5 p-1.5 ${wide ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-7'}`}>
        {days.map((date) => (
          <DayColumn key={date} date={date} wide={wide} onOpenDay={onOpenDay} {...common} />
        ))}
      </ol>
    </>
  );
}

const ADD = 'add';
const HEAD = 'head';

function DayColumn({ date, wide, onOpenDay, zone, today, now, taken, groupsOf, exact, drag }: Common & { date: string; wide?: boolean; onOpenDay?: (date: string) => void }) {
  const [active, setActive] = useState<string | null>(null);
  const { newHref } = useCalendarActions();
  const past = isPastDay(date, today);
  const isToday = date === today;
  // One card per post as people see it, with a mark per account; it splits when times or states differ (lib/post-groups.ts).
  const groups = groupsOf(date);
  const slots = past || !showsSuggestions(wide ? 'day' : 'week', groups.length) ? [] : suggestedTimes(date, zone, now, taken);
  // Posts and suggested times, in time order; the Now line goes between them on today.
  const items = [...groups.map((group) => ({ at: group.minute, post: group })), ...slots.map((at) => ({ at, post: null }))].sort((a, b) => a.at - b.at);
  const nowAt = isToday ? nowLineAt(items.map((item) => ({ publishAt: new Date(item.at).toISOString() })), now) : -1;
  const target = dropPlace(drag, { kind: 'day', date }, !past);
  const count = calendarCountWords(groups.length, exact);

  const keyOf = (item: (typeof items)[number]) => (item.post ? item.post.key : `slot-${item.at}`);
  // A day that shows suggested times needs no "Add post": each time starts a post.
  const adds = !past && slots.length === 0;
  const keys = [...(wide || !onOpenDay ? [] : [HEAD]), ...items.map(keyOf), ...(adds ? [ADD] : [])];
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
      data-calendar-day={date}
      onKeyDown={onKeyDown}
      className={`flex min-w-0 flex-col gap-1.5 rounded-xl p-1.5 sm:p-2 ${!wide ? 'max-lg:scroll-mt-32' : ''} transition-[background-color,opacity] duration-150 data-over:bg-accent data-over:ring-2 data-over:ring-ring data-drag-no:opacity-50 ${past ? 'bg-background/60' : isToday ? 'bg-background ring-1 ring-input-edge/40' : 'bg-background'} ${past && groups.length === 0 && !wide ? 'max-lg:flex-row max-lg:items-center max-lg:justify-between' : ''}`}
    >
      <DayHeading date={date} today={today} isToday={isToday} past={past} wide={wide} count={count} onOpenDay={onOpenDay} roving={roving(HEAD)} />
      {items.map((item, index) => (
        <div key={keyOf(item)} className="contents">
          {index === nowAt ? <NowLine /> : null}
          {item.post ? (
            <PostCard group={item.post} zone={zone} long={wide} isToday={isToday} drag={drag} roving={roving(keyOf(item))} />
          ) : (
            <SuggestedTime at={item.at} zone={zone} now={now} drag={drag} roving={roving(keyOf(item))} />
          )}
        </div>
      ))}
      {isToday && nowAt === items.length ? <NowLine /> : null}
      {adds ? (
        <Link
          href={newHref(addPostTime(date, zone, now, taken))}
          scroll={false}
          // The name starts with the words people see ("Add post"), so speech control finds it (WCAG 2.5.3).
          aria-label={`Add post on ${dateWords(date, today)}`}
          data-key={ADD}
          tabIndex={roving(ADD).tabIndex}
          onFocus={roving(ADD).onFocus}
          className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-ink-secondary hover:bg-accent hover:text-foreground pointer-coarse:min-h-11"
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Add post
        </Link>
      ) : past && groups.length === 0 ? (
        <span className="shrink-0 px-1.5 py-1 text-xs text-muted-foreground">{exact ? 'No posts' : 'No posts shown'}</span>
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
      {/* Today is marked by a filled dark circle, not a second orange control. */}
      <span
        className={`flex size-7 items-center justify-center rounded-full text-body tabular-nums ${isToday ? 'bg-foreground font-bold text-card' : past ? 'font-bold text-muted-foreground' : 'font-bold text-foreground'}`}
      >
        <span className="sr-only">{dateWords(date, today).split(', ').slice(1).join(', ')}</span>
        <span aria-hidden="true">{Number(date.slice(8, 10))}</span>
      </span>
      <span className="sr-only">{`, ${count}`}</span>
      {count !== '0 posts' && <span aria-hidden="true" className="ml-auto text-xs tabular-nums text-muted-foreground lg:sr-only">{count}</span>}
    </>
  );
  if (wide || !onOpenDay) return <h3 className="flex items-center gap-1.5 px-1 py-0.5">{inner}</h3>;
  return (
    <h3>
      <button
        type="button"
        data-key={roving.itemKey}
        data-week-day-heading
        tabIndex={roving.tabIndex}
        onFocus={roving.onFocus}
        onClick={() => onOpenDay(date)}
        className="flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-accent pointer-coarse:min-h-11"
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

/** A suggested time: a quiet mark that starts a post at that time; its dashed edge shows on hover, focus and while dragging. A post or a draft can be dropped on it to take the time. */
function SuggestedTime({ at, zone, now, drag, roving }: { at: number; zone: string; now: number; drag: DragControl; roving: Roving }) {
  const { newHref } = useCalendarActions();
  const target = dropPlace(drag, { kind: 'time', at } satisfies Drop, true);
  return (
    <Link
      href={newHref(at)}
      scroll={false}
      aria-label={`Write a post for ${whenWords(at, zone, now)}`}
      data-key={roving.itemKey}
      tabIndex={roving.tabIndex}
      onFocus={roving.onFocus}
      {...target}
      className="flex items-center gap-1 rounded-lg border border-dashed border-transparent px-2 py-1.5 text-xs text-muted-foreground transition-colors duration-150 group-data-dragging/days:border-input-edge/60 hover:border-input-edge hover:bg-card hover:text-foreground focus-visible:border-input-edge focus-visible:text-foreground data-over:border-foreground data-over:bg-card data-over:text-foreground pointer-coarse:min-h-11"
    >
      <Plus aria-hidden="true" className="size-3.5" />
      <span>{timeWords(at, zone)}</span>
    </Link>
  );
}
