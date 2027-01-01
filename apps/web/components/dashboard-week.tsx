import Link from 'next/link';
import { useMemo } from 'react';
import { addressOf } from '@/lib/calendar-address';
import { RULES } from '@builtiz/connectors/rules';
import { dayOf, firstWeekday, rangeOf, rangeTitle, weekdayWords, weekOf } from '@/lib/calendar-dates';
import { reloadRange, useCalendarRange } from '@/lib/calendar-store';
import { useNow } from '@/lib/use-now';
import { weekSummary } from '@/lib/week-summary';
import { NetworkIcon } from './network-mark';
import { Button } from './ui/button';
import { FlightArt } from './flight-art';

export function DashboardWeek({ zone, compact = false }: { zone: string; compact?: boolean }) {
  const today = dayOf(useNow(), zone);
  const first = useMemo(() => firstWeekday(), []);
  const days = useMemo(() => weekOf(today, first), [today, first]);
  const { from, to } = useMemo(() => rangeOf(days, zone), [days, zone]);
  const range = useCalendarRange(from, to);
  const week = useMemo(() => weekSummary(days, range.posts, zone, range.complete && !range.stale), [days, range.posts, range.complete, range.stale, zone]);
  const ready = range.status === 'ready';
  return (
    <section className={`${compact ? 'bg-card' : 'workspace-paper'} grid min-w-0 items-center gap-3 rounded-2xl p-3 shadow-card sm:gap-4 sm:p-5 lg:grid-cols-[minmax(18rem,0.85fr)_1.15fr]`} aria-labelledby="week-title">
      <div className="flex min-w-0 items-center gap-3">
        {!compact && <FlightArt scene="calendar" className="w-20 shrink-0 max-sm:order-last max-sm:ml-auto sm:w-24 xl:w-32" />}
        <div className="min-w-0">
          <h2 id="week-title" className="workspace-title text-xl sm:text-2xl">This week</h2>
          <p className="mt-0.5 text-xs text-ink-secondary">{rangeTitle('week', today, first, today)}</p>
          {ready && !range.stale && <p className="mt-1 text-body font-semibold">{week.summary}</p>}
          {range.status === 'loading' && <p role="status" className="text-body">Checking Calendar…</p>}
          {range.status === 'turned_off' && <p className="text-body">Calendar is unavailable.</p>}
          {(range.status === 'failed' || range.stale) && (
            <p className="text-body">{range.stale ? 'This week may be out of date.' : 'This week could not load.'}
              <Button variant="link" size="sm" onClick={() => reloadRange(from, to)}>Try again</Button>
            </p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {week.entries.map(({ date, networks, label }) => {
          const weekday = weekdayWords(date, true);
          const day = Number(date.slice(-2));
          const more = ready && networks.length > 2 ? ` +${networks.length - 1}` : '';
          const places = ready && networks.length ? `, ${networks.map(network => RULES[network].name).join(', ')}` : '';
          // Start with the day and number shown on the button, then name the full date and deliveries.
          const details = `${rangeTitle('month', date, first, today)}${ready ? `, ${label}` : ''}${range.stale ? ', last known' : ''}${places}`;
          const description = `${weekday} ${day}${more}, ${details}`;
          return (
            <Link key={date} href={addressOf('day', date)} title={description}
              aria-current={date === today ? 'date' : undefined}
              className="flex min-w-0 flex-col items-center gap-1 rounded-xl border border-border bg-card py-2 text-xs shadow-sm hover:border-foreground hover:bg-muted aria-[current=date]:border-foreground aria-[current=date]:ring-1 aria-[current=date]:ring-foreground sm:py-3">
              <span className="text-ink-secondary">{weekday}</span>{' '}
              <span className="text-lg leading-5 font-bold tabular-nums sm:text-xl">{day}</span>{' '}
              <span aria-hidden="true" className="flex h-4 items-center gap-0.5">
                {ready && networks.length > 2 ? <><NetworkIcon network={networks[0]!} className="size-3" /><span className="text-[10px] font-semibold">+{networks.length - 1}</span></> :
                  ready && networks.map(network => <NetworkIcon key={network} network={network} className="size-3 sm:size-3.5" />)}
              </span>
              <span className="sr-only">{`, ${details}`}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
