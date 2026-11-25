'use client';

import { useMemo, useState } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { addMonths, dateWords, postsByDay, startOfDay } from '../lib/calendar-dates';
import { useCalendarRange } from '../lib/calendar-store';
import { addDays } from '../lib/schedule-times';

/** "2026-11-25" as a date in the browser, for the month picker (only its day matters). */
const asDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
const pad = (value: number) => String(value).padStart(2, '0');
const fromDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The month inside the date field's popover, with the days that already have posts. */
export function MonthPicker({ value, today, zone, onPick }: { value: string; today: string; zone: string; onPick: (date: string) => void }) {
  const [month, setMonth] = useState(() => `${(value || today).slice(0, 7)}-01`);
  const next = addMonths(month, 1);
  const { from, to } = useMemo(() => ({ from: startOfDay(addDays(month, -7), zone), to: startOfDay(addDays(next, 7), zone) }), [month, next, zone]);
  const range = useCalendarRange(from, to);
  const marked = useMemo(() => [...postsByDay(range.posts.filter((post) => post.state === 'scheduled' || post.state === 'posted'), zone).keys()].map(asDate), [range.posts, zone]);
  return (
    <Calendar
      mode="single"
      required
      autoFocus
      selected={value ? asDate(value) : undefined}
      month={asDate(month)}
      onMonthChange={(shown) => setMonth(`${fromDate(shown).slice(0, 7)}-01`)}
      today={asDate(today)}
      disabled={{ before: asDate(today) }}
      modifiers={{ marked }}
      labels={{ labelDayButton: (date, modifiers) => `${dateWords(fromDate(date), today)}${modifiers.today ? ', today' : ''}${modifiers.marked ? ', has a post' : ''}${modifiers.selected ? ', chosen' : ''}` }}
      onSelect={(date) => date && onPick(fromDate(date))}
    />
  );
}

