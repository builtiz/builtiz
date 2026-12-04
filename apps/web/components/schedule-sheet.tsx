'use client';

import { Check } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { dateWords, isDate } from '../lib/calendar-dates';
import { rowAfterKey } from '../lib/draft-list';
import { fromLocal, latestTime, presets, refuseTime, startingTime, toLocal, earliestTime, whenWords, zoneSentence, type LocalTime } from '../lib/schedule-times';
import { Notice } from './notice';

const CHECK_EVERY_MS = 15_000;

/**
 * The sheet that chooses when a post posts: three quick choices with their real times, then a date and a time in
 * 5-minute steps, all in the account's zone, which it names. The blue button says the choice back. A time that
 * has passed is refused under the time, and again at the press. On a narrow window it rises from the bottom.
 * All the time rules are in lib/schedule-times.ts.
 */
export function ScheduleSheet({
  open,
  onOpenChange,
  mode,
  zone,
  note,
  current,
  onConfirm,
  onCloseAutoFocus,
}: {
  /** One line of plain news about where the post goes, when it goes nowhere a person can see (lib/social-accounts.ts `testNetworkNote`). */
  note?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `choose_time`: a time for a post that has none yet (Approvals), saved only when the person approves it. */
  mode: 'schedule' | 'change_time' | 'choose_time';
  zone: string;
  /** The post's time, for Change time. */
  current?: number;
  /** Answers a sentence when nothing was done, which the sheet shows; null when it is done and the sheet closes. */
  onConfirm: (at: number) => Promise<string | null>;
  /** Where the keyboard goes when the sheet closes: the screen names it, as the button that opened it may be gone. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        // At most 90% of the screen's height, and it scrolls inside, so the blue button can always be reached.
        className="max-h-[90dvh] gap-5 overflow-y-auto max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]"
        // The first quick choice takes the cursor, not the close button.
        onOpenAutoFocus={(event) => {
          const first = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-preset][tabindex="0"]');
          if (first) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        {open ? <SheetBody mode={mode} zone={zone} note={note ?? null} current={current} onConfirm={onConfirm} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function SheetBody({ mode, zone, note, current, onConfirm, onDone }: { mode: 'schedule' | 'change_time' | 'choose_time'; zone: string; note: string | null; current?: number; onConfirm: (at: number) => Promise<string | null>; onDone: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [choice, setChoice] = useState<LocalTime>(() => toLocal(startingTime(Date.now(), zone, current), zone));
  const [problem, setProblem] = useState<string | null>(null);
  const [pressedEarly, setPressedEarly] = useState(false);
  const busy = useRef(false);
  const [waiting, setWaiting] = useState(false);
  const [keyPreset, setKeyPreset] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const timeField = useRef<HTMLInputElement>(null);
  /** True once a press was refused: the sentence is then read at once, not when the reader is free. */
  const [pressRefused, setPressRefused] = useState(false);
  const dateId = useId();
  const timeId = useId();
  const refusalId = useId();

  // A time can pass while the sheet is open: it is asked again as the clock moves.
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), CHECK_EVERY_MS);
    return () => window.clearInterval(tick);
  }, []);

  const quick = presets(now, zone);
  const at = fromLocal(choice, zone);
  const refusal = at === null ? 'Choose a date and a time.' : refuseTime(at, now);
  // Shown once something is chosen or pressed, so the sheet does not open with a complaint.
  const shownRefusal = problem ?? (pressedEarly || refusal !== 'Choose a date and a time.' ? refusal : null);

  const choose = useCallback((next: LocalTime) => {
    setChoice(next);
    setProblem(null);
    setPressRefused(false);
  }, []);

  const moveInList = (event: KeyboardEvent<HTMLUListElement>) => {
    const ids = quick.map((_, index) => String(index));
    const to = rowAfterKey(ids, String(keyPreset), event.key);
    if (to === null) return;
    event.preventDefault();
    setKeyPreset(Number(to));
    list.current?.querySelector<HTMLElement>(`[data-preset="${to}"]`)?.focus();
  };

  const confirm = async () => {
    if (busy.current) return;
    // Asked again at the press: the time may have passed since it was chosen.
    const pressNow = Date.now();
    setNow(pressNow);
    const late = at === null ? 'Choose a date and a time.' : refuseTime(at, pressNow);
    if (late || at === null) {
      setPressedEarly(true);
      setProblem(late);
      setPressRefused(true);
      // The keyboard goes to the field to change.
      timeField.current?.focus();
      return;
    }
    // Change time pressed on the time the post already has: nothing to change, and nothing is sent.
    if (mode === 'change_time' && at === current) return onDone();
    busy.current = true;
    setWaiting(true);
    const answer = await onConfirm(at).catch(() => 'Builtiz did not answer. Nothing was changed. Try again.');
    busy.current = false;
    setWaiting(false);
    if (answer === null) return onDone();
    setProblem(answer);
  };

  const words = at === null ? null : whenWords(at, zone, now);
  const label = mode === 'schedule' ? (words ? `Schedule for ${words}` : 'Schedule') : mode === 'choose_time' ? (words ? `Use ${words}` : 'Use this time') : words ? `Change to ${words}` : 'Change time';
  const minDate = toLocal(earliestTime(now), zone).date;
  const maxDate = toLocal(latestTime(now), zone).date;

  return (
    <>
      <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
        <DialogTitle className="text-title font-bold">{mode === 'schedule' ? 'Schedule post' : mode === 'choose_time' ? 'Choose time' : 'Change time'}</DialogTitle>
        <DialogDescription className="text-body text-ink-secondary">{zoneSentence(zone)}</DialogDescription>
      </div>

      {note ? (
        <Notice tone="note" role="status">
          {note}
        </Notice>
      ) : null}

      {/* The quick choices: one stop for the keyboard, arrow keys inside. */}
      <ul ref={list} aria-label="Quick choices" onKeyDown={moveInList} className="-mx-2 flex flex-col gap-0.5">
        {quick.map((preset, index) => {
          const local = toLocal(preset.at, zone);
          const chosen = local.date === choice.date && local.time === choice.time;
          return (
            <li key={preset.name}>
              <button
                type="button"
                data-preset={index}
                tabIndex={index === keyPreset ? 0 : -1}
                aria-pressed={chosen}
                onFocus={() => setKeyPreset(index)}
                onClick={() => choose(local)}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent pointer-coarse:min-h-11"
              >
                <span className="font-semibold">{preset.name}</span>
                {/* The chosen one has a check mark as well as a fill, so it is not told by colour alone. */}
                <span className="flex items-center gap-2 text-ink-secondary">
                  {preset.words}
                  <Check aria-hidden="true" className={`size-4 text-foreground ${chosen ? '' : 'invisible'}`} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={dateId} className="font-semibold">
            Date
          </label>
          <Input
            id={dateId}
            type="date"
            value={choice.date}
            min={minDate}
            max={maxDate}
            required
            onChange={(event) => choose({ ...choice, date: event.target.value })}
          />
          {/* A date field shows the date as numbers on many computers: it is said in words beside it. */}
          <span className="text-ink-secondary">{isDate(choice.date) ? dateWords(choice.date, toLocal(now, zone).date) : ' '}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={timeId} className="font-semibold">
            Time
          </label>
          <Input
            ref={timeField}
            id={timeId}
            type="time"
            step={300}
            value={choice.time}
            required
            aria-invalid={shownRefusal ? true : undefined}
            aria-describedby={shownRefusal ? refusalId : undefined}
            onChange={(event) => choose({ ...choice, time: event.target.value })}
          />
        </div>
      </div>
      {/* Always there, so a refusal that appears while choosing is read when the reader is free, and one after a press at once. */}
      <p id={refusalId} aria-live={pressRefused ? 'assertive' : 'polite'} className={shownRefusal ? '-mt-3 text-not-posted-foreground' : 'sr-only'}>
        {shownRefusal}
      </p>

      {/* It refuses a second press while it waits, instead of being switched off, so the keyboard keeps its place. */}
      {/* Neutral while the time is refused, so it never looks ready to press. */}
      <Button size="lg" variant={shownRefusal ? 'secondary' : 'default'} className="w-full" aria-disabled={waiting} onClick={() => void confirm()}>
        {waiting ? (mode === 'schedule' ? 'Scheduling…' : mode === 'choose_time' ? 'Saving…' : 'Changing the time…') : label}
      </Button>
    </>
  );
}
