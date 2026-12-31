'use client';

import { ArrowLeft, CalendarDays, Clock, Ellipsis, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { StateBadge, STATE_DOT } from '@/components/post-state';
import { WeekOverview } from '@/components/calendar/week-overview';
import { rangeTitle } from '@/lib/calendar-dates';
import { NetworkIcon } from './network-icon';
import styles from './calendar-practice.module.css';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

const days = [
  { date: '2027-01-11', short: 'Mon', name: 'Monday', number: 11 },
  { date: '2027-01-12', short: 'Tue', name: 'Tuesday', number: 12 },
  { date: '2027-01-13', short: 'Wed', name: 'Wednesday', number: 13 },
  { date: '2027-01-14', short: 'Thu', name: 'Thursday', number: 14 },
  { date: '2027-01-15', short: 'Fri', name: 'Friday', number: 15 },
  { date: '2027-01-16', short: 'Sat', name: 'Saturday', number: 16 },
  { date: '2027-01-17', short: 'Sun', name: 'Sunday', number: 17 },
] as const;

type Day = (typeof days)[number];
type Schedule = { date: Day['date']; time: string };
const initial: Schedule = { date: '2027-01-12', time: '09:00' };

function timeWords(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour! % 12 || 12}:${String(minute).padStart(2, '0')} ${hour! < 12 ? 'AM' : 'PM'}`;
}

function dateWords(date: Day['date']) {
  const day = days.find(one => one.date === date)!;
  return `${day.name}, Jan ${day.number}`;
}

function describe(schedule: Schedule) {
  return `${dateWords(schedule.date)} at ${timeWords(schedule.time)}`;
}

/** A local exercise of the calendar's Week/Day and Change time flow. No live calendar data or network actions. */
export function CalendarPractice() {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const [schedule, setSchedule] = useState(initial);
  const [day, setDay] = useState<Day['date'] | null>(null);
  const [picked, setPicked] = useState<Day['date']>(initial.date);
  const [prior, setPrior] = useState<Schedule | null>(null);
  const [choice, setChoice] = useState(initial);
  const [dialog, setDialog] = useState(false);
  const [message, setMessage] = useState('');
  const menu = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const openingDialog = useRef(false);
  const focusHeading = useRef(false);
  useEffect(() => {
    if (focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus({ preventScroll: true });
    }
  }, [day]);

  function openDay(next: Day['date'] | null) {
    focusHeading.current = true;
    setDay(next);
  }

  function jumpToDay(date: string) {
    const next = days.find(item => item.date === date);
    if (!next) return;
    setPicked(next.date);
    const target = list.current?.querySelector<HTMLElement>(`[data-sample-day="${date}"]`);
    target?.querySelector('button')?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function openChange() {
    openingDialog.current = true;
    setChoice(schedule);
    setDialog(true);
  }

  function changeTime() {
    if (!validChoice) return;
    if (unchanged) {
      setDialog(false);
      return;
    }
    setPrior(schedule);
    setSchedule(choice);
    setPicked(choice.date);
    if (day) setDay(choice.date);
    setMessage(`Sample post moved to ${describe(choice)}.`);
    setDialog(false);
  }

  function undo() {
    if (!prior) return;
    setSchedule(prior);
    setPicked(prior.date);
    if (day) setDay(prior.date);
    setMessage(`Sample post moved back to ${describe(prior)}.`);
    setPrior(null);
    heading.current?.focus({ preventScroll: true });
  }

  const validChoice = /^([01]\d|2[0-3]):[0-5]\d$/.test(choice.time);
  const unchanged = choice.date === schedule.date && choice.time === schedule.time;
  const visibleDays = day ? days.filter(one => one.date === day) : days;

  return (
    <section id="calendar-practice" aria-labelledby="practice-title" className={`${styles.practice} ph-no-capture`}>
      <header className={styles.intro}>
        <CalendarDays className={styles.icon} aria-hidden="true" />
        <div>
          <h3 id="practice-title">Try moving a post</h3>
          <p>Open the post’s menu and choose Change time. This is a sample calendar. Nothing is sent.</p>
        </div>
      </header>
      {interactive ? (
        <div className={styles.calendar}>
          <div className={styles.toolbar}>
            <h4 ref={heading} tabIndex={-1}>
              {day ? dateWords(day) : rangeTitle('week', initial.date, 1, initial.date)}
              <span className={styles.zone}>Pacific time</span>
            </h4>
            {day ? (
              <Button variant="outline" size="lg" className="min-h-11 gap-2" onClick={() => openDay(null)}>
                <ArrowLeft aria-hidden="true" className="size-4" /> Week
              </Button>
            ) : <span className={styles.viewLabel}>Sample week</span>}
          </div>
          {!day ? <WeekOverview days={days.map(item => item.date)} today={initial.date} selected={picked}
            countOf={date => date === schedule.date ? 1 : 0} onJump={jumpToDay} sticky={false} /> : null}
          <ol ref={list} aria-label={day ? 'Day' : 'Week'} className={styles.days} data-day={day ? '' : undefined}>
            {visibleDays.map(item => (
              <li key={item.date} data-sample-day={item.date} className={styles.day}>
                <h5>
                  {day ? (
                    <span className={styles.dayLabel}>
                      <strong>{item.number}</strong> {item.short}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={styles.dayLabel}
                      aria-label={`Open ${dateWords(item.date)}`}
                      onClick={() => openDay(item.date)}
                    >
                      <strong>{item.number}</strong> {item.short}
                      <span className={styles.count}>{item.date === schedule.date ? '1 post' : 'No posts'}</span>
                    </button>
                  )}
                </h5>
                {item.date === schedule.date ? (
                  <article aria-label="Sample post" className={styles.post}>
                    <div className={styles.timeRow}>
                      <span className={`size-1.5 shrink-0 rounded-full ${STATE_DOT.scheduled}`} aria-hidden="true" />
                      <strong>{timeWords(schedule.time)}</strong>
                      <NetworkIcon network="bluesky" className="size-4" />
                    </div>
                    <StateBadge state="scheduled" />
                    <h6>{'Ink & Elm workshop'}</h6>
                    <p>Join our lettering workshop this weekend.</p>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button ref={menu} type="button" variant="ghost" className={styles.menu} aria-label="More actions for Ink & Elm workshop">
                          <Ellipsis aria-hidden="true" className="size-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" onCloseAutoFocus={event => {
                        if (openingDialog.current) {
                          openingDialog.current = false;
                          event.preventDefault();
                        }
                      }}>
                        <DropdownMenuItem className="min-h-11" onSelect={openChange}>
                          <Clock aria-hidden="true" /> Change time
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </article>
                ) : <p className={styles.empty}>No posts scheduled.</p>}
              </li>
            ))}
          </ol>
          <div className={styles.footer}>
            <p role="status">{message || 'Choose a day to see it on its own.'}</p>
            {prior ? (
              <Button variant="outline" size="lg" className="min-h-11 gap-2" onClick={undo}>
                <Undo2 aria-hidden="true" className="size-4" /> Undo
              </Button>
            ) : null}
          </div>
        </div>
      ) : <noscript><p>In Calendar, open a scheduled post’s menu and choose Change time.</p></noscript>}
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto"
          onCloseAutoFocus={event => {
            event.preventDefault();
            (menu.current ?? heading.current)?.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="pr-6 text-title font-bold">Change time</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{'Ink & Elm workshop · Sample dates, Pacific time'}</DialogDescription>
          <form className="grid gap-4" onSubmit={event => { event.preventDefault(); changeTime(); }}>
            <label className="grid gap-1.5 font-semibold">
              Date
              <select
                className={styles.select}
                value={choice.date}
                onChange={event => setChoice({ ...choice, date: event.currentTarget.value as Day['date'] })}
              >
                {days.map(item => <option key={item.date} value={item.date}>{dateWords(item.date)}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 font-semibold">
              Time
              <Input className="h-11 min-w-0" type="time" value={choice.time} required onChange={event => setChoice({ ...choice, time: event.currentTarget.value })} />
            </label>
            <Button type="submit" size="lg" disabled={!validChoice} className="h-auto min-h-11 w-full whitespace-normal py-2">
              {unchanged ? 'Keep this time' : validChoice ? `Change to ${describe(choice)}` : 'Change time'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
