'use client';

import type { PostSummary } from '@builtiz/contracts';
import { memo, useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { calendarCountWords, chipsOf, dateWords, dropKey, gridKeyMove, isPastDay, weekdayWords } from '../../lib/calendar-dates';
import { NEEDS_YOU, STATE_DOT, STATE_WORDS, toneOf } from '../post-state';
import { couldStillAppear, needsYou } from '../../lib/social-accounts';
import { DayColumns } from './day-columns';
import { dropPlace, type DragControl } from './drag';
import { PostChip } from './post-card';
import type { PostGroup } from '../../lib/post-groups';

/** Dots a day shows on a phone before "6+". */
const DOTS = 6;

/**
 * Month: the full weeks of the month, each day with up to 3 chips (time and first words, in the state's colour),
 * then "+N more", which opens that day. On a phone a day shows one dot per post, and tapping it shows its posts
 * under the month. The month is one stop for the keyboard: arrow keys move between days, Enter opens one.
 */
export function MonthView({
  weeks,
  month,
  zone,
  today,
  now,
  taken,
  groupsOf,
  exact,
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
  groupsOf: (date: string) => PostGroup<PostSummary>[];
  exact: boolean;
  drag: DragControl;
  onOpenDay: (date: string) => void;
}) {
  const dates = weeks.flat();
  const [picked, setPicked] = useState<string | null>(null);
  const [keyDay, setKeyDay] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const below = useRef<HTMLElement>(null);
  const firstOfMonth = dates.find(date => date.startsWith(month)) ?? dates[0]!;
  const defaultDay = dates.includes(today) && today.startsWith(month) ? today : firstOfMonth;
  const chosen = picked && dates.includes(picked) ? picked : defaultDay;
  const tabDay = keyDay && dates.includes(keyDay) ? keyDay : defaultDay;

  const pick = (date: string) => {
    setPicked(date);
    const count = groupsOf(date).length;
    setSaid(`${dateWords(date, today)}: ${calendarCountWords(count, exact)}, shown below.`);
    // The chosen day's posts are under the month: bring them into view.
    requestAnimationFrame(() => below.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  };

  // The same function for every day and every draw, so a day is drawn again only when it changes.
  const latestPick = useRef(pick);
  latestPick.current = pick;
  const pickDay = useCallback((date: string) => latestPick.current(date), []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).closest<HTMLElement>('[data-day]')?.dataset.day;
    if (!from) return;
    const to = gridKeyMove(dates, from, event.key);
    if (to === null) return;
    event.preventDefault();
    setKeyDay(to);
    // Each day has a phone button and a wide one; the one drawn takes the keyboard.
    const shownButton = [...event.currentTarget.querySelectorAll<HTMLElement>(`[data-day="${to}"]`)].find((button) => button.offsetParent !== null);
    shownButton?.focus();
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      {/* Each day says its own weekday and date to a screen reader, so the row of weekdays is only seen. */}
      <div className="flex flex-col gap-1" onKeyDown={onKeyDown}>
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
                groups={groupsOf(date)}
                exact={exact}
                drag={drag}
                chosen={date === chosen}
                tabStop={date === tabDay}
                onFocusDay={setKeyDay}
                onPick={pickDay}
                onOpenDay={onOpenDay}
              />
            ))}
          </div>
        ))}
      </div>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      {/* On a phone the chosen day's posts show under the month. */}
      {chosen ? (
        <section ref={below} aria-label={`Posts on ${dateWords(chosen, today)}`} className="scroll-mt-3 sm:hidden">
          <DayColumns days={[chosen]} wide zone={zone} today={today} now={now} taken={taken} groupsOf={groupsOf} exact={exact} drag={drag} />
        </section>
      ) : null}
    </div>
  );
}

const MonthDay = memo(function MonthDay({
  date,
  inMonth,
  zone,
  today,
  groups,
  exact,
  drag,
  chosen,
  tabStop,
  onFocusDay,
  onPick,
  onOpenDay,
}: {
  date: string;
  inMonth: boolean;
  zone: string;
  today: string;
  groups: PostGroup<PostSummary>[];
  exact: boolean;
  drag: DragControl;
  chosen: boolean;
  tabStop: boolean;
  onFocusDay: (date: string) => void;
  onPick: (date: string) => void;
  onOpenDay: (date: string) => void;
}) {
  const past = isPastDay(date, today);
  const isToday = date === today;
  // One chip per post as people see it, with a mark per account (lib/post-groups.ts).
  const { shown, more } = chipsOf(groups);
  const count = calendarCountWords(groups.length, exact);
  const target = dropPlace(drag, { kind: 'day', date }, !past);
  const name = `${isToday ? 'Today, ' : ''}${dateWords(date, today)}, ${count}`;
  const number = (
    <span
      className={`flex size-6 items-center justify-center rounded-full text-xs tabular-nums ${isToday ? 'font-extrabold text-foreground ring-2 ring-foreground' : inMonth && !past ? 'font-bold text-foreground' : 'font-bold text-muted-foreground'}`}
    >
      {Number(date.slice(8, 10))}
    </span>
  );
  return (
    <div
      {...target}
      className={`flex min-h-14 min-w-0 flex-col gap-0.5 rounded-lg p-1 transition-[background-color,opacity] duration-150 data-over:bg-accent data-over:ring-2 data-over:ring-ring data-drag-no:opacity-50 sm:min-h-28 ${inMonth ? 'bg-background' : 'bg-background/50'}`}
    >
      {/* On a phone: the day is a button that shows its posts under the month. */}
      <button
        type="button"
        data-day={date}
        tabIndex={tabStop ? 0 : -1}
        onFocus={() => onFocusDay(date)}
        aria-pressed={chosen}
        aria-label={name}
        onClick={() => onPick(date)}
        className="flex flex-1 flex-col items-center gap-1 rounded-md aria-pressed:bg-accent pointer-coarse:min-h-11 sm:hidden"
      >
        {number}
        <span aria-hidden="true" className="flex flex-wrap items-center justify-center gap-0.5">
          {groups.slice(0, DOTS).map(({ rows: [post] }) => (
            // A failed post is a small diamond and one on hold a small square, not a round dot: told by shape as well as colour.
            <span key={post!.id} title={couldStillAppear(post!) ? 'Check delivery' : needsYou(post!) ? NEEDS_YOU : STATE_WORDS[post!.state]} className={`size-1.5 ${toneOf(post!) === 'failed' ? 'rotate-45' : toneOf(post!) === 'on_hold' ? '' : 'rounded-full'} ${STATE_DOT[toneOf(post!)]}`} />
          ))}
          {groups.length > DOTS ? <span className="text-xs leading-none font-semibold text-ink-secondary">{`${DOTS}+`}</span> : null}
        </span>
      </button>
      {/* Wider: the day's number opens it as a day, then up to 3 chips. */}
      <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
        <button
          type="button"
          data-day={date}
          tabIndex={tabStop ? 0 : -1}
          onFocus={() => onFocusDay(date)}
          onClick={() => onOpenDay(date)}
          aria-label={`Show ${name} as a day`}
          className="flex w-fit items-center justify-center rounded-full hover:bg-accent pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          {number}
        </button>
        {shown.map((group) => (
          <PostChip key={group.key} group={group} zone={zone} drag={drag} />
        ))}
        {more > 0 ? (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onOpenDay(date)}
            aria-label={`+${more} more on ${dateWords(date, today)}`}
            className="w-fit rounded px-1.5 py-0.5 text-xs font-semibold text-ink-secondary hover:bg-accent hover:text-foreground pointer-coarse:min-h-11"
          >
            {`+${more} more`}
          </button>
        ) : null}
      </div>
    </div>
  );
},
// The drag control is new on every pointer move: a day is drawn again only when what it shows changes, or when the
// drag starts, ends, or moves onto or off it.
(before, after) => {
  const key = dropKey({ kind: 'day', date: after.date });
  return (
    before.date === after.date &&
    before.inMonth === after.inMonth &&
    before.zone === after.zone &&
    before.today === after.today &&
    before.groups === after.groups &&
    before.exact === after.exact &&
    before.chosen === after.chosen &&
    before.tabStop === after.tabStop &&
    before.onOpenDay === after.onOpenDay &&
    before.drag.enabled === after.drag.enabled &&
    before.drag.dragged === after.drag.dragged &&
    (before.drag.over === key) === (after.drag.over === key)
  );
});
