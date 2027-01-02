'use client';

import { TikTokConsent } from './tiktok-consent';
import { CalendarDays, Check, Sparkles } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Post, SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { dateWords, dayOf, takenTimes, upcomingRange } from '../lib/calendar-dates';
import { useCalendarRange } from '../lib/calendar-store';
import { timeFields, unappliedWords } from '../lib/composer-time';
import { ScheduleClockChoice } from './schedule-clock-choice';
import { nextFreeTime, nextPreferredTime } from '../lib/next-free-time';
import { usePublishingPreferences } from '../lib/use-publishing-preferences';
import { addDays, toLocal, scheduleTimeWords, type LocalTime } from '../lib/schedule-times';
import { checkKeys, checkWords, dayLine, goesToWords, learnFullMonths, NEXT_IS_OPEN, nextOpenWords, NOTHING_LEFT_OUT, openTimeWithRoom, roomFromWords, secondsLeft, settledWords, type CheckPlan, type FullMonth, type KnownFull, type Settled } from '../lib/schedule-bar';
import { leftOutHeading } from '../lib/network-rail';
import { pressesMainButton } from '../lib/schedule-actions';
import { shownName } from '../lib/shown-name';
import { useNow } from '../lib/use-now';
import { loadMonthPicker, MonthPicker } from './month-picker-lazy';
import { NetworkIcon } from './network-mark';
import { QuietLink } from './network-rail-panels';

/** The bar's height, for the page's scroll padding and the rail's height (app/globals.css `--compose-bar`). */
function useBarHeight() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--compose-bar', `${Math.ceil(element.getBoundingClientRect().height)}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--compose-bar');
    };
  }, []);
  return bar;
}

/** The foot of the open post, always in view: one row from a pane of 832 px (the words and the rail side by side), three short rows in the phone layout (a phone, the Calendar's panel, a narrow window). */
const BAR = 'z-10 sticky bottom-0 rounded-b-2xl border-t bg-card shadow-bar @min-compose-split/compose:shadow-none';
const ROW = 'flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 @min-compose-split/compose:min-h-[68px] @min-compose-split/compose:flex-nowrap @min-compose-split/compose:py-2.5 @min-compose-split/compose:pr-4 @min-compose-split/compose:pl-8';
/** The two short lines: under the buttons in a narrow pane, beside the fields wide. */
const LINES = 'order-last flex w-full min-w-0 flex-col items-center text-center text-xs leading-4 @min-compose-split/compose:order-none @min-compose-split/compose:ml-2 @min-compose-split/compose:w-auto @min-compose-split/compose:flex-1 @min-compose-split/compose:items-start @min-compose-split/compose:text-left';
const BUTTONS = 'flex w-full gap-2 @min-compose-split/compose:ml-auto @min-compose-split/compose:w-auto @min-compose-split/compose:flex-none';
const BIG = 'h-11 @min-compose-split/compose:h-10';
// A narrow phone may need a second line for the destination count.
const MAIN_SIZE = 'h-auto min-h-11 min-w-0 flex-1 px-4 py-1 @min-compose-split/compose:min-h-10';


/**
 * The date field: the day in words on a button, and a month to pick from in a popover. Days that already have a
 * post carry a small lilac dot, read from the Calendar's own store for the month shown. Keys: the arrows move by
 * day, Page Up and Page Down by month, Enter picks, Esc closes; the keyboard goes back to the button.
 */
function DateField({ value, today, zone, disabled, describedBy, onPick, fieldRef }: { value: string; today: string; zone: string; disabled: boolean; describedBy: string; onPick: (date: string) => void; fieldRef: Ref<HTMLButtonElement> }) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  return (
    <div className="flex min-w-0 flex-1 flex-col @min-compose-split/compose:flex-none">
      <span id={labelId} className="sr-only">
        Date
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={fieldRef}
            variant="outline"
            disabled={disabled}
            aria-labelledby={`${labelId} ${labelId}-value`}
            aria-describedby={describedBy}
            onPointerEnter={loadMonthPicker}
            onFocus={loadMonthPicker}
            className={`${BIG} w-full justify-start gap-2 px-3 font-normal @min-compose-split/compose:w-auto`}
          >
            <CalendarDays aria-hidden="true" className="text-muted-foreground" />
            <span id={`${labelId}-value`}>{value ? dateWords(value, today) : ''}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-2" align="start" side="top">
          <MonthPicker
            value={value}
            today={today}
            zone={zone}
            onPick={(date) => {
              onPick(date);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * When the post posts, at the foot of the open post: the date (a month to pick from) and the time in the account's
 * zone, two short lines (the day and the zone; the next open time), "Post now" and the orange button that names where
 * it posts ("Schedule on 2 networks"). For a new draft the fields start on the time a suggested time in the
 * Calendar asked for, or the next open time (lib/next-free-time.ts) over the posts of the next 30 days, fixed once
 * those are read. For a post that waits ("Change the time", or words edited since), the fields show its time and
 * one button, "Update post", puts whatever changed into every waiting post. What the fields show and refuse is
 * plain code (lib/composer-time.ts); the lines are lib/schedule-bar.ts.
 */
const NO_ACCOUNTS: readonly string[] = [];

export function ScheduleBar({
  owner = null,
  zone,
  askedAt,
  post,
  placeWords,
  wordsChanged,
  busy,
  refused,
  scheduleLabel,
  unusable,
  quietWhy,
  postNow,
  connect,
  retiming,
  onBlocked,
  buttonRef,
  dateRef,
  onCheck,
  onConnect,
  onUpdate,
  onKeepTime,
  onUnschedule,
  chosen,
  onTimeShown,
  scheduledTime,
  onTimeEdit,
  reviewConflict,
  full = null,
  checkedAt = null,
  chosenAccounts = NO_ACCOUNTS,
  fullOnX = false,
  consent = null,
}: {
  owner?: string | null;
  /** TikTok goes with this press: its declaration sits right above the bar, before the buttons that agree to it. */
  consent?: { branded: boolean } | null;
  /** Every chosen account is on X: a full month is then said as the plan's X posts. */
  fullOnX?: boolean;
  /** The chosen accounts' ids: a month full for them says nothing once they change. */
  chosenAccounts?: readonly string[];
  /** The plan month the check before Schedule found full for every chosen account; null when a time there posts something. */
  full?: FullMonth | null;
  /** The time that answer is about; null while the answers on hand are about another time or other words. */
  checkedAt?: number | null;
  zone: string;
  askedAt: number | null;
  /** The first waiting post, or null for a draft not scheduled yet. */
  post: Pick<Post, 'publishAt'> | null;
  /** Where the post will appear when the button cannot say it (the test network of a local build). */
  placeWords: string;
  /** True when the draft's words differ from a waiting post's. */
  wordsChanged: boolean;
  busy: boolean;
  refused: boolean;
  /** The orange button's words, from lib/schedule-actions.ts `mainButton`. */
  scheduleLabel: string;
  /** Why nothing can be sent (no account chosen, every chosen network over): the button is neutral and says why. */
  unusable: string | null;
  /** True when the reason is plain on screen already (no words yet): said to screen readers only, so nothing moves. */
  quietWhy: boolean;
  /** False with nothing connected: the orange button connects an account, and there is nothing to post now. */
  postNow: boolean;
  /** True when the orange button opens the connect form. */
  connect: boolean;
  /** "Change the time" was pressed on the settled bar: "Keep this time" goes back to it. */
  retiming: boolean;
  /** A press while nothing can be sent. */
  onBlocked: () => void;
  buttonRef: Ref<HTMLButtonElement>;
  dateRef: Ref<HTMLButtonElement>;
  /** Schedule (at a time) or Post now: opens the check. */
  onCheck: (at: number | 'now') => void;
  onConnect: () => void;
  /** Update post: the words, and the time when `at` is one. Answers a sentence when the time was not changed. */
  onUpdate: (at: number | null) => Promise<string | null>;
  onKeepTime: () => void;
  onUnschedule: () => void;
  /** The pending time, a reason it cannot be used, or null when no change was requested. */
  chosen: { current: number | string | null };
  scheduledTime: LocalTime | null;
  onTimeEdit: (fields: LocalTime) => void;
  reviewConflict: string | null;
  /** Told the time the fields show whenever it changes, so a check before Schedule asks about that day. */
  onTimeShown?: (at: number | null) => void;
}) {
  const now = useNow();
  const today = dayOf(now, zone);
  const { from, to } = useMemo(() => upcomingRange(today, zone), [today, zone]);
  const upcoming = useCalendarRange(from, to);
  /** What the person typed in the fields. Until they do, the fields follow the offered time (or the post's). */
  const [draftTime, setDraftTime] = useState<LocalTime | null>(null);
  const typed = post ? scheduledTime : draftTime;
  const [problem, setProblem] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);
  const occurrenceRef = useRef<HTMLSelectElement>(null);
  const correctionRef = useRef<HTMLButtonElement>(null);
  const timeId = useId();
  const noteId = useId();
  const whyId = useId();
  const linesId = useId();
  // The next open time is worked out once, when the upcoming posts are known, and never moves under the person.
  const offered = useRef<number | null>(null);
  const preferences = usePublishingPreferences(owner, !post);
  const preferred = useRef(false);
  const preferredAt = useMemo(() => !post && upcoming.status === 'ready' && upcoming.complete && !upcoming.stale
    ? nextPreferredTime(now, zone, takenTimes(upcoming.posts), preferences.value?.slots ?? [])
    : null, [now, post, upcoming, preferences.value, zone]);
  if (offered.current === null && !post && preferences.ready && upcoming.status !== 'loading') {
    preferred.current = preferredAt !== null;
    offered.current = preferredAt ?? nextFreeTime(Date.now(), zone, takenTimes(upcoming.posts));
  }
  // The one way it does move: into a plan month the check found full, nothing would post, so the open time is the
  // first one from the day that month's count starts again (lib/schedule-bar.ts `openTimeWithRoom`).
  const knownFull = useRef<KnownFull>({ accounts: '', months: [] });
  knownFull.current = learnFullMonths(knownFull.current, chosenAccounts, checkedAt, full);
  const known = knownFull.current.months;
  const base = offered.current;
  const open = base === null || post ? base : openTimeWithRoom(base, known, zone, upcoming.status === 'loading' ? [] : takenTimes(upcoming.posts));
  /** The day the count starts again, when the open time was moved past a full month. */
  const roomFrom = base !== null && open !== null && open !== base ? Math.max(...known.filter((month) => month.until <= open).map((month) => month.until)) : null;

  const fields = timeFields({ post, askedAt, offeredAt: open, typed, pressed, problem, zone, now });
  // Preserve a time the user chose even if it can no longer be used. Leaving the editor must not
  // turn a change of both text and time into an offer to apply just the text.
  if (post) chosen.current = fields.timeChanged ? (fields.refusal ?? fields.at) : null;
  const refusal = reviewConflict ?? fields.refusal;
  const shownAt = fields.refusal ? null : fields.at;
  useEffect(() => onTimeShown?.(shownAt), [onTimeShown, shownAt]);
  // Gone from the pane (Update post done, the post opened as posted): the check asks about the post's own time again.
  useEffect(() => () => onTimeShown?.(null), [onTimeShown]);
  const waiting = fields.shown === null;
  const shown = fields.shown ?? { date: '', time: '' };
  // A refused time is not "not changed yet": the red line says why, and the line under it the time the post keeps.
  const pending = unappliedWords({ words: !!post && wordsChanged, time: fields.timeChanged && !fields.refusal });
  const type = (next: LocalTime) => {
    if (post) onTimeEdit(next);
    else setDraftTime(next);
    setProblem(null);
    setPressed(false);
  };

  const press = async (now_: boolean) => {
    if (busy || reviewConflict) return;
    if (connect) return onConnect();
    if (!post && unusable) return onBlocked();
    if (now_) return onCheck('now');
    if (waiting) return;
    const asked = timeFields({ post, askedAt, offeredAt: open, typed, pressed: true, problem: null, zone, now: Date.now() });
    if (asked.refusal || asked.at === null) {
      setPressed(true);
      // The keyboard goes to the field to change.
      (correctionRef.current ?? (asked.at === null ? occurrenceRef.current : null) ?? timeRef.current)?.focus();
      return;
    }
    if (!post) return onCheck(asked.at);
    setProblem(await onUpdate(asked.timeChanged ? asked.at : null));
  };

  const label = post ? (busy ? 'Updating…' : 'Update post') : scheduleLabel;
  const blocked = !post && !connect && unusable !== null;
  const bar = useBarHeight();
  // While there are no words, the buttons look ready: a press takes the keyboard to the words (the reason is told
  // to screen readers). Only a reason a person must act on (nothing fits, nothing chosen) turns them quiet.
  const quietBlock = blocked && quietWhy;
  const looksBlocked = blocked && !quietWhy;
  const isNext = !post && open !== null && fields.at === open;
  const nextOpen = !post && open !== null && !isNext && open > Date.now() ? open : null;
  // A waiting post whose time and words are as they were: nothing to update yet ("Keep this time" goes back).
  // Judged on the time as typed, refused or not: a refused time can still be pressed again ("Try again in a moment").
  const updateIdle = !!reviewConflict || !!post && !unappliedWords({ words: wordsChanged, time: fields.timeChanged });

  // Two short lines, one fact each: when (or what is wrong with it), and how that time sits with the person's.
  const first: ReactNode = fields.clock?.correction ? null : looksBlocked && unusable !== scheduleLabel ? <span className="text-ink-secondary">{unusable}</span> : refusal ? <span className="font-semibold text-not-posted-foreground">{refusal}</span> : dayLine(fields.at, zone, now);
  const second: ReactNode = pending && !refusal ? (
    <span className="text-needs-you-foreground">
      {pending} <QuietLink onClick={onUnschedule}>Unschedule</QuietLink>
    </span>
  ) : post ? (
    `Scheduled now for ${scheduleTimeWords(Date.parse(post.publishAt), zone, now)}`
  ) : fields.refusal ? (
    fields.earliest
  ) : placeWords ? (
    placeWords
  ) : fields.askedPassed && typed === null ? (
    'That time has passed. This is the next open time.'
  ) : preferredAt !== null && preferredAt !== fields.at && !known.some(month => month.from <= preferredAt && preferredAt < month.until) ? (
    <QuietLink onClick={() => type({ ...toLocal(preferredAt, zone), occurrence: preferredAt })}>{`Preferred time: ${scheduleTimeWords(preferredAt, zone, now)}`}</QuietLink>
  ) : isNext ? (
    roomFrom !== null ? roomFromWords(roomFrom, zone, now, fullOnX) : preferred.current ? 'Your next preferred posting time' : NEXT_IS_OPEN
  ) : nextOpen !== null ? (
    <QuietLink onClick={() => type({ ...toLocal(nextOpen, zone), occurrence: nextOpen })}>{nextOpenWords(nextOpen, zone, now)}</QuietLink>
  ) : null;

  return (
    <div ref={bar} data-compose-bar className={BAR}>
      {blocked ? (
        <span id={whyId} className="sr-only">
          {unusable}
        </span>
      ) : null}
      {/* Always there, so a refusal that appears while typing is read when the reader is free, and one after a press at once. */}
      <p aria-live={pressed ? 'assertive' : 'polite'} className="sr-only">
        {refusal}
      </p>
      <span id={noteId} className="sr-only">
        {fields.note}
      </span>
      {consent && !post ? (
        <p className="px-4 pt-2.5 text-center text-xs text-ink-secondary @min-compose-split/compose:pl-8 @min-compose-split/compose:text-left" data-bar-consent>
          <TikTokConsent branded={consent.branded} />
        </p>
      ) : null}
      {fields.clock && (fields.clock.correction || fields.clock.occurrences.length > 0) ? (
        <div className="px-4 pt-2.5 @min-compose-split/compose:pl-8">
          {fields.clock.correction ? <p id={`${timeId}-skipped`} className="mb-1.5 text-not-posted-foreground">{fields.clock.refusal}</p> : null}
          <ScheduleClockChoice clock={fields.clock} local={shown} zone={zone} disabled={waiting || busy} onPick={(next) => {
            type(next);
            if (fields.clock?.correction) timeRef.current?.focus();
          }} occurrenceRef={occurrenceRef} correctionRef={correctionRef} />
        </div>
      ) : null}
      <div className={ROW}>
        <div className="flex w-full gap-2 @min-compose-split/compose:w-auto">
          <DateField value={shown.date} today={today} zone={zone} disabled={waiting} describedBy={noteId} onPick={(date) => type({ time: shown.time, date })} fieldRef={dateRef} />
          <label htmlFor={timeId} className="sr-only">
            Time
          </label>
          <Input
            ref={timeRef}
            id={timeId}
            type="time"
            step={300}
            value={shown.time}
            required
            disabled={waiting}
            className={`${BIG} w-[9.5rem] flex-none @min-compose-split/compose:w-[8.5rem]`}
            aria-invalid={fields.refusal ? true : undefined}
            aria-describedby={`${linesId} ${noteId}${fields.clock?.correction ? ` ${timeId}-skipped` : ""}`}
            onChange={(event) => type({ date: shown.date, time: event.target.value })}
          />
        </div>
        <p id={linesId} className={LINES}>
          {/* A reason nothing can be sent wraps, never cut: it holds the fix. The day line stays one line. */}
          <span className={`max-w-full font-medium text-ink-secondary ${(looksBlocked && unusable !== scheduleLabel) || refusal ? '' : 'truncate'}`}>{first}</span>
          {second ? <span className="max-w-full text-ink-secondary @min-compose-split/compose:truncate">{second}</span> : null}
        </p>
        <div className={BUTTONS}>
          {retiming && updateIdle ? (
            <Button variant="ghost" className={`${BIG} flex-none text-ink-secondary`} onClick={() => {
              setProblem(null);
              setPressed(false);
              onKeepTime();
            }}>
              Keep this time
            </Button>
          ) : null}
          {/* Quiet beside the orange button: posts in a few seconds to the same accounts, after the same check. */}
          {!post && postNow ? (
            <Button
              variant="ghost"
              className={`${BIG} flex-none bg-muted text-ink-secondary @min-compose-split/compose:bg-transparent aria-disabled:opacity-50`}
              aria-disabled={busy || looksBlocked}
              aria-describedby={blocked ? whyId : undefined}
              onClick={() => void press(true)}
            >
              Post now
            </Button>
          ) : null}
          <Button
            ref={buttonRef}
            data-main-action
            data-refused={fields.refusal || refused || looksBlocked || updateIdle ? '' : undefined}
            variant={!fields.refusal && !refused && !looksBlocked && !updateIdle ? 'default' : 'secondary'}
            className={`${MAIN_SIZE} ${!fields.refusal && !refused && !looksBlocked && !updateIdle ? 'shadow-main' : ''} @min-compose-split/compose:flex-none aria-disabled:opacity-40 aria-disabled:shadow-none`}
            aria-disabled={busy || waiting || looksBlocked || updateIdle}
            aria-busy={busy || undefined}
            aria-describedby={blocked ? whyId : undefined}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            title="Ctrl+Enter, or Command+Enter on a Mac"
            data-quiet-block={quietBlock ? '' : undefined}
            onClick={() => (updateIdle ? undefined : void press(false))}
          >
            <span className="min-w-0 text-balance whitespace-normal leading-tight [overflow-wrap:anywhere]">{label}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The bar after Schedule or Post now, in place of a message: what happened and when, a way back that stays
 * ("Unschedule", or "Cancel post" while Post now counts down), and the ways on ("See it on the Calendar",
 * "Write another"). The words are lib/schedule-bar.ts `settledWords`.
 */
export function SettledBar({
  settled,
  zone,
  backBusy,
  onBack,
  onCalendar,
  onWriteAnother,
  onRetime,
  anotherRef,
  keyOffered,
  fresh,
  firstSchedule = false,
  scheduledBy = null,
}: {
  settled: Settled;
  zone: string;
  /** True while Unschedule or Cancel post is on its way: a second press waits. */
  backBusy: boolean;
  onBack: () => void;
  onCalendar: () => void;
  onWriteAnother: () => void;
  onRetime: () => void;
  anotherRef: Ref<HTMLButtonElement>;
  /** True when Command or Control with Z presses the way back: only right after this pane's own press. */
  keyOffered: boolean;
  /** True right after this pane's own press: "Write another" is the orange button then. */
  fresh: boolean;
  /** A confirmed first schedule in this pane. */
  firstSchedule?: boolean;
  /** "Scheduled by Claude" when an AI assistant scheduled it (lib/assistants.ts `scheduledByLine`). */
  scheduledBy?: string | null;
}) {
  // Each second while it counts down; else as the rest of the screen.
  const now = useNow(settled.kind === 'posting' ? 1000 : 30_000);
  const words = settledWords(settled, zone, now);
  const bar = useBarHeight();
  const canceling = words.back === 'Cancel post';
  const celebrating = fresh && firstSchedule && settled.kind === 'scheduled';
  // "Cancel post" goes when the countdown ends: the keyboard on it moves to the bar's line ("Posting…", then
  // "Posted…"), not to the page, nor to "Write another", which a late Enter meant for Cancel post would press.
  const backHeld = useRef(false);
  const another = useRef<HTMLButtonElement | null>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (words.back || !backHeld.current) return;
    backHeld.current = false;
    requestAnimationFrame(() => lineRef.current?.focus());
  }, [words.back]);
  const mark =
    settled.kind === 'posting' ? (
      <span aria-hidden="true" className="flex size-8 flex-none items-center justify-center rounded-full bg-scheduled text-body font-semibold text-scheduled-foreground tabular-nums">
        {secondsLeft(settled.at, now) || <CalendarDays className="size-4" />}
      </span>
    ) : (
      <span aria-hidden="true" className={`flex size-8 flex-none items-center justify-center rounded-full ${settled.kind === 'posted' ? 'bg-posted text-posted-foreground' : 'bg-scheduled text-scheduled-foreground'}`}>
        {settled.kind === 'posted' ? <Check className="size-4" /> : <CalendarDays className="size-4" />}
      </span>
    );
  const retime = settled.kind === 'scheduled' ? <QuietLink onClick={onRetime}>Change the time</QuietLink> : null;
  const back = words.back ? (
    <Button
      variant={canceling ? 'outline' : 'ghost'}
      className={`${BIG} flex-none ${canceling ? '' : 'text-ink-secondary'} aria-disabled:opacity-50`}
      aria-disabled={backBusy || undefined}
      aria-keyshortcuts={keyOffered ? 'Control+Z Meta+Z' : undefined}
      title={keyOffered ? `${words.back} · Ctrl+Z, or Command+Z on a Mac` : undefined}
      onFocus={() => (backHeld.current = true)}
      onBlur={() => (backHeld.current = false)}
      onClick={() => (backBusy ? undefined : onBack())}
    >
      {words.back}
    </Button>
  ) : null;
  return (
    // Reachable by code, not by Tab: when the rows above fold away because they would only repeat this bar, the
    // keyboard comes here (post-rows-pane.tsx), never to nothing.
    <div ref={bar} tabIndex={-1} data-compose-bar data-settled={settled.kind} className={BAR}>
      {celebrating ? (
        <div className="workspace-paper flex items-center gap-2 border-b border-border px-4 py-3 @min-compose-split/compose:px-8">
          <Sparkles aria-hidden="true" className="size-5 shrink-0 text-link" />
          <p className="workspace-title text-base text-foreground">Your first post is scheduled.</p>
        </div>
      ) : null}
      <div className={ROW}>
        <div className="flex w-full min-w-0 items-center gap-2.5 @min-compose-split/compose:w-auto @min-compose-split/compose:flex-1 @min-compose-split/compose:-ml-4">
          {mark}
          <span className="flex min-w-0 flex-col leading-4">
            <span ref={lineRef} tabIndex={-1} className="rounded-sm text-body font-semibold @min-compose-split/compose:truncate">
              {words.line}
            </span>
            <span className="hidden min-w-0 items-center gap-2 text-xs text-muted-foreground @min-compose-split/compose:flex">
              {words.sub ? <span className="truncate">{words.sub}</span> : null}
              {scheduledBy ? (
                <>
                  {words.sub ? <span aria-hidden="true">·</span> : null}
                  <span className="truncate">{scheduledBy}</span>
                </>
              ) : null}
              {retime ? (
                <>
                  <span aria-hidden="true">·</span>
                  {retime}
                </>
              ) : null}
            </span>
          </span>
        </div>
        <div className={`${BUTTONS} flex-wrap @min-compose-split/compose:flex-nowrap`}>
          {/* Wide, the way back sits first; narrow, only Cancel post keeps a button (Unschedule is a link below). */}
          {back ? <span className={canceling ? 'contents' : 'hidden @min-compose-split/compose:contents'}>{back}</span> : null}
          {settled.kind !== 'posting' ? (
            <Button variant="outline" className={`${BIG} flex-none`} onClick={onCalendar}>
              {fresh && settled.kind === 'scheduled' ? 'View calendar' : 'See it on the Calendar'}
            </Button>
          ) : null}
          <Button
            ref={(element) => {
              another.current = element;
              if (typeof anotherRef === 'function') anotherRef(element);
              else if (anotherRef) (anotherRef as { current: HTMLButtonElement | null }).current = element;
            }}
            // Orange only right after this pane's press; a post opened later was opened to look or change, not to leave.
            variant={fresh ? 'default' : 'outline'}
            // Keep its full label width so the actions wrap before a button's text runs out of room.
            className={`${MAIN_SIZE} min-w-max ${fresh ? 'shadow-main' : ''} @min-compose-split/compose:flex-none`}
            onClick={onWriteAnother}
          >
            {fresh && settled.kind === 'scheduled' ? 'Create another' : 'Write another'}
          </Button>
        </div>
        {/* Narrow: the zone and the lasting links under the buttons. */}
        <p className="order-last flex w-full flex-wrap items-center justify-center gap-x-4 text-xs text-ink-secondary @min-compose-split/compose:hidden">
          {words.sub ? <span>{words.sub}</span> : null}
          {retime}
          {words.back && !canceling ? <QuietLink onClick={() => (backBusy ? undefined : onBack())}>{words.back}</QuietLink> : null}
        </p>
      </div>
    </div>
  );
}

/**
 * The check before Schedule and Post now: where the post goes, by network with its accounts, and what is left out
 * with a way to its fixes. The orange button is the approval; Command or Control with Enter presses it again.
 */
export function CheckDialog({
  open,
  plan,
  at,
  zone,
  busy,
  onConfirm,
  onClose,
  onSeeFixes,
  images,
  tiktok = null,
}: {
  /** TikTok going: who can see it, said in its row, and TikTok's declaration, said right above the button that agrees. */
  tiktok?: { who: string; consent: string; branded: boolean } | null;
  open: boolean;
  plan: CheckPlan;
  at: number | 'now';
  zone: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  onSeeFixes: () => void;
  /** Said once before a post leaves: images going out with no description, and the way to add them. Never a refusal. */
  images?: { line: string; onAdd: () => void } | null;
}) {
  const now = useNow();
  // From its press until it opens again the dialog keeps what it showed: the press empties the post's plan while the
  // dialog is still open and closing, and those frames said "Schedule on 0 networks?".
  const last = useRef({ plan, at });
  const wasOpen = useRef(false);
  const pressed = useRef(false);
  if (open && !wasOpen.current) pressed.current = false;
  wasOpen.current = open;
  if (busy) pressed.current = true;
  if (open && !pressed.current) last.current = { plan, at };
  ({ plan, at } = last.current);
  const words = checkWords(plan, at, zone, now);
  const heading = leftOutHeading(plan.left.reduce((sum, one) => sum + one.count, 0));
  const keys = checkKeys(plan);
  const descriptions = [
    plan.repeatWarning && 'check-repeat',
    tiktok && plan.goes.some((one) => one.network === 'tiktok') && 'check-consent',
  ].filter(Boolean).join(' ');
  return (
    <Dialog open={open} onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-hidden p-0 sm:max-w-[520px]! max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none"
        // Command or Control with Enter, from anywhere in the check, presses its orange button; with a possible duplicate or a network left out
        // it only moves the keyboard there (lib/schedule-bar.ts `checkKeys`).
        onKeyDown={(event) => {
          if (!pressesMainButton(event)) return;
          event.preventDefault();
          if (event.repeat || busy) return;
          if (keys.shortcutConfirms) onConfirm();
          else document.querySelector<HTMLElement>('[data-check-go]')?.focus();
        }}
        // A possible duplicate takes priority over the other initial focus targets.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const place = () => document.querySelector<HTMLElement>(keys.startOn === 'warning' ? '#check-repeat' : keys.startOn === 'fixes' ? '[data-check-fixes] button' : '[data-check-go]')?.focus();
          place();
          // Opened with Command or Control with Enter from the words, the editor takes the keyboard back as its key
          // ends: place it again once that has passed.
          requestAnimationFrame(() => {
            if (!document.activeElement?.closest('[role="dialog"]')) place();
          });
        }}
        // Where the keyboard goes after is the open post's to say: "Write another" once settled, else the button that opened it.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <div className="flex-none px-5 pt-5 pb-3">
          <DialogTitle className="text-title font-semibold tracking-[-0.01em]">{words.title}</DialogTitle>
          <DialogDescription className="mt-1 text-body text-ink-secondary">{words.line}</DialogDescription>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 text-body">
          {plan.repeatWarning ? (
            <p id="check-repeat" tabIndex={-1} className="my-2 rounded-lg border border-needs-you-mark/40 p-3 text-body [overflow-wrap:anywhere]">
              {plan.repeatWarning}
            </p>
          ) : null}
          {plan.goes.length > 0 ? (
            <>
              <p className="pt-2 pb-1 text-xs font-semibold text-ink-secondary">{goesToWords(plan.goes.length)}</p>
              <ul>
                {plan.goes.map((one) => (
                  <li key={one.network} className="flex flex-wrap items-center gap-x-2.5 border-t py-2 sm:flex-nowrap">
                    <NetworkIcon network={one.network} className="size-5 flex-none" />
                    <span className="min-w-0 flex-1 truncate font-medium sm:w-[120px] sm:flex-none">{RULES[one.network].name}</span>
                    {/* Wraps, never cut: this is the one place that says where the post goes. */}
                    <span className="order-last basis-full pl-[30px] text-xs break-words text-muted-foreground sm:order-none sm:min-w-0 sm:flex-1 sm:basis-auto sm:pl-0">{one.accounts.map(shownName).join(', ')}</span>
                    {one.own ? <span className="flex-none text-xs text-muted-foreground">own words</span> : null}
                    {one.network === 'tiktok' && tiktok?.who ? <span className="flex-none text-xs text-muted-foreground">{tiktok.who}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {plan.left.length > 0 ? (
            <>
              <div className="mt-1 flex items-center gap-2 border-t pt-3 pb-1">
                <p className="text-xs font-semibold text-not-posted-foreground">{heading.title}</p>
                <span className="ml-auto text-xs" data-check-fixes>
                  <QuietLink onClick={onSeeFixes}>See the fixes</QuietLink>
                </span>
              </div>
              <ul className={`grid grid-cols-1 gap-x-4 pb-3 ${plan.left.some((one) => one.who) ? '' : 'sm:grid-cols-2'}`}>
                {plan.left.map((one) => (
                  <li key={one.network} className="flex h-7 min-w-0 items-center gap-2 text-xs">
                    <NetworkIcon network={one.network as SocialNetwork} className="size-4 flex-none opacity-50" />
                    <span className="truncate text-ink-secondary">{one.who ? `${RULES[one.network].name} · ${one.who}` : RULES[one.network].name}</span>
                    <span className="ml-auto flex-none font-medium text-not-posted-foreground">{one.tag}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="border-t py-3 text-xs text-muted-foreground">{NOTHING_LEFT_OUT}</p>
          )}
        </div>
        {images ? (
          <p className="flex-none border-t px-5 pt-3 text-xs text-ink-secondary" data-check-images>
            {images.line}
            {' · '}
            <QuietLink onClick={images.onAdd}>Add</QuietLink>
          </p>
        ) : null}
        {tiktok && plan.goes.some((one) => one.network === 'tiktok') ? (
          <p id="check-consent" className="flex-none border-t px-5 pt-3 text-xs text-ink-secondary" data-check-consent>
            <TikTokConsent branded={tiktok.branded} />
          </p>
        ) : null}
        <div className="flex flex-none flex-col-reverse gap-2 px-5 pt-4 pb-5 sm:flex-row sm:justify-end">
          <Button variant="ghost" className="h-11 text-ink-secondary sm:h-10" onClick={() => (busy ? undefined : onClose())} aria-disabled={busy || undefined}>
            Keep editing
          </Button>
          <Button
            data-check-go
            className="h-11 px-4 sm:h-10 aria-disabled:opacity-70"
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            aria-keyshortcuts={keys.shortcutConfirms ? 'Control+Enter Meta+Enter' : undefined}
            aria-describedby={descriptions || undefined}
            onClick={() => (busy ? undefined : onConfirm())}
          >
            {busy ? (at === 'now' ? 'Posting…' : 'Scheduling…') : words.button}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
