'use client';

import { useState, type KeyboardEvent } from 'react';
import { calendarCountWords, dateWords, weekdayWords } from '@/lib/calendar-dates';

type Props = {
  days: readonly string[];
  today: string;
  selected: string;
  exact?: boolean;
  countOf: (date: string) => number;
  onJump: (date: string) => void;
  sticky?: boolean;
};

/** A compact week index for the stacked calendar. Arrow keys move within it; Enter or Space jumps to a day. */
export function WeekOverview({ days, today, selected, exact = true, countOf, onJump, sticky = true }: Props) {
  const [keyDay, setKeyDay] = useState<string | null>(null);
  const tabDay = keyDay && days.includes(keyDay) ? keyDay : selected;

  function moveKey(event: KeyboardEvent<HTMLDivElement>) {
    const from = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-week-date]')?.dataset.weekDate;
    if (!from) return;
    const index = days.indexOf(from);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? days.length - 1
      : event.key === 'ArrowLeft' ? Math.max(0, index - 1)
      : event.key === 'ArrowRight' ? Math.min(days.length - 1, index + 1)
      : null;
    if (next === null) return;
    event.preventDefault();
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-week-date="${days[next]}"]`)?.focus();
  }

  return (
    <div aria-label="Week overview" role="group" className={`${sticky ? 'sticky top-0 z-10' : ''} rounded-t-2xl border-b bg-card p-2 lg:hidden`} onKeyDown={moveKey}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 px-1 text-xs">
        <span className="font-semibold">Jump to a day</span>
        <span className="text-ink-secondary">{exact ? 'Posts per day' : 'Posts shown'}</span>
      </div>
      <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
        {days.map(date => {
          const count = countOf(date);
          const isToday = date === today;
          const picked = date === selected;
          return (
            <button key={date} type="button" data-week-date={date}
              aria-label={`${dateWords(date, today)}, ${calendarCountWords(count, exact)}`}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={picked}
              tabIndex={date === tabDay ? 0 : -1}
              className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border px-0.5 py-1 text-center hover:bg-accent sm:min-h-[4.25rem] ${picked ? 'border-foreground bg-background font-semibold' : 'border-transparent'}`}
              onFocus={() => setKeyDay(date)}
              onClick={() => onJump(date)}>
              <span aria-hidden="true" className="text-xs text-ink-secondary">{weekdayWords(date, true)}</span>
              <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums ${isToday ? 'bg-foreground text-card' : ''}`}>{Number(date.slice(8, 10))}</span>
              <span aria-hidden="true" className="text-xs tabular-nums text-ink-secondary">{count > 99 ? '99+' : count}</span>
              <span aria-hidden="true" className={`text-[10px] font-semibold leading-tight ${isToday ? '' : 'invisible'}`}>Today</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
