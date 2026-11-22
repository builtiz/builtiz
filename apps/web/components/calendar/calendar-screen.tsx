'use client';

import type { PostSummary } from '@builtiz/contracts';
import { ChevronLeft, ChevronRight, FileText, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { addressOf, draftFrom, listOf, readAddress, rememberedView, rememberView, type CalendarList } from '../../lib/calendar-address';
import {
  daysOf,
  dayOf,
  draftDropTime,
  firstWeekday,
  isDate,
  monthGrid,
  planMove,
  postsByDay,
  rangeOf,
  rangeTitle,
  stepDate,
  takenTimes,
  upcomingRange,
  type CalendarView,
  type Drop,
} from '../../lib/calendar-dates';
import { readDroppedDraft, scheduleDropped, type DroppedDraft } from '../../lib/calendar-moves';
import { reloadRange, useCalendarRange } from '../../lib/calendar-store';
import { readDraft } from '../../lib/drafts-api';
import { ownedBy } from '../../lib/owned-work';
import { createDragState } from '../../lib/drag-state';
import { focusPost } from '../../lib/focus';
import { actionsFor, alreadyScheduled, moveOnCalendar, moveToDraftsWithUndo, scheduled, changeTimeWithUndo } from '../../lib/post-actions';
import { failedToRead, loadPosts, usePosts } from '../../lib/posts-store';
import { timesInWords } from '../../lib/schedule-times';
import { theSession } from '../../lib/session-store';
import { ensureZone, useTimeZone } from '../../lib/time-zone';
import { failureToast } from '../../lib/toasts';
import { flushOpenDraft } from '../../lib/use-draft-saver';
import { useFinePointer, useNow } from '../../lib/use-now';
import { EmptyState } from '../empty-state';
import { Notice } from '../notice';
import { Section } from '../section';
import { DayColumns } from './day-columns';
import type { DragControl, Dragged } from './drag';
import { ScheduleSheet } from '../schedule-sheet-lazy';
import { CalendarActionsContext, type CalendarActions } from './calendar-actions';
import { DropDialog } from './drop-dialog';
import { DraftsSheet, DraftsTray } from './drafts-tray';
import { MonthView } from './month-view';

// The Scheduled and Posted lists load when List is first opened, not with the Calendar.
const PostList = dynamic(() => import('../post-list').then((piece) => piece.PostList), { ssr: false, loading: () => <ColumnsLoading rows={1} /> });

const VIEW_WORDS: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month', list: 'List' };
const STEP_WORDS: Record<Exclude<CalendarView, 'list'>, [string, string]> = {
  day: ['Previous day', 'Next day'],
  week: ['Previous week', 'Next week'],
  month: ['Previous month', 'Next month'],
};

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The Calendar: Day, Week, Month and List, in the account's time zone. The view and the date are in the address,
 * so Back works; the last view chosen is remembered for the account. The rules are plain code: the days and
 * suggested times in lib/calendar-dates.ts, the posts in lib/calendar-store.ts, drag and drop in
 * lib/calendar-moves.ts.
 */
export function CalendarScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const zone = useTimeZone();
  const tz = zone.shown;
  const now = useNow();
  const today = dayOf(now, tz);
  const first = useMemo(() => firstWeekday(), []);
  const [remembered] = useState(() => rememberedView(storage(), zone.account));
  const address = readAddress(params.toString(), today, remembered);
  // The view and date pressed show at once, before the address has changed.
  const [pressed, setPressed] = useState<{ view: CalendarView; date: string } | null>(null);
  const settled = !pressed || (pressed.view === address.view && pressed.date === address.date);
  const { view, date } = settled ? address : pressed;
  // Once the address says it, the address leads again, so Back and Forward move the screen.
  useEffect(() => {
    if (settled && pressed) setPressed(null);
  }, [pressed, settled]);
  const fine = useFinePointer();

  const go = useCallback(
    (nextView: CalendarView, nextDate: string) => {
      if (nextView !== view) rememberView(storage(), zone.account, nextView);
      setPressed({ view: nextView, date: nextDate });
      router.push(addressOf(nextView, nextDate), { scroll: false });
    },
    [router, view, zone.account],
  );

  const days = useMemo(() => daysOf(view === 'list' ? 'week' : view, date, first), [view, date, first]);
  const range = useMemo(() => rangeOf(days, tz), [days, tz]);
  const shown = useCalendarRange(range.from, range.to);
  const soon = useMemo(() => upcomingRange(today, tz), [today, tz]);
  const upcoming = useCalendarRange(soon.from, soon.to);
  const byDay = useMemo(() => postsByDay(shown.posts, tz), [shown.posts, tz]);
  const postsOf = useCallback((day: string) => byDay.get(day) ?? [], [byDay]);
  const taken = useMemo(() => takenTimes([...shown.posts, ...upcoming.posts]), [shown.posts, upcoming.posts]);
  // Every failed post of the account, whatever its date (`view=failed`). A post the Calendar sees fail is read into it.
  const failedList = usePosts('failed').list;
  const failedTotal = failedList.status === 'ready' ? (failedList.total ?? 0) : 0;
  const firstFailed = failedList.posts[0];
  // Each unknown failed post is asked about once (lib/posts-store.ts `failedToRead`), so the list is never read in a loop.
  const askedFailed = useRef(new Set<string>());
  useEffect(() => {
    if (failedList.status !== 'ready') return;
    const known = new Set(failedList.posts.map((post) => post.id));
    if (failedToRead([...shown.posts, ...upcoming.posts], known, askedFailed.current).length > 0) loadPosts('failed', true);
  }, [failedList, shown.posts, upcoming.posts]);

  // Drag and drop, with a mouse or a trackpad. The dragged card fades one frame after the drag starts (lib/drag-state.ts).
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [dragState] = useState(() => createDragState<Dragged>(setDragged, (run) => requestAnimationFrame(run), (id) => cancelAnimationFrame(id)));
  const [dropping, setDropping] = useState<{ at: number; draft: DroppedDraft | null; problem: string | null } | null>(null);
  /** The post the drop dialog scheduled: the keyboard goes to its card when the dialog closes. */
  const scheduledFromDrop = useRef<string | null>(null);
  const onDrop = useCallback(
    (target: Drop) => {
      const item = dragState.end();
      if (!item) return;
      const pressNow = Date.now();
      if (item.kind === 'post') {
        const plan = planMove(item.post, target, tz, pressNow);
        if (plan.kind === 'refuse') return failureToast(plan.message);
        if (plan.kind === 'move') void moveOnCalendar(item.post, plan.at, tz, zone.account);
        return;
      }
      const at = draftDropTime(target, tz, pressNow, taken);
      setDropping({ at, draft: null, problem: null });
      // Bound to the account the drag began under: an answer that arrives after someone else signed in is never shown.
      const owner = zone.account;
      const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) });
      void readDroppedDraft((id) => api.read(id), flushOpenDraft, item.id).then((result) => {
        if (!theSession().stillSignedInAs(owner)) return;
        setDropping((open) => (open && open.at === at ? (result.ok ? { ...open, draft: result.value } : { ...open, problem: result.message }) : open));
      });
    },
    [dragState, taken, tz, zone.account],
  );
  const drag: DragControl = useMemo(
    () => ({
      enabled: fine,
      dragged,
      current: () => dragState.current(),
      start: (item: Dragged) => dragState.start(item),
      end: () => void dragState.end(),
      drop: onDrop,
    }),
    [dragState, dragged, fine, onDrop],
  );

  const confirmDrop = useCallback(async () => {
    const asked = dropping;
    if (!asked?.draft) return;
    const owner = zone.account;
    // Each answer changes the dialog only while it is still the one it was asked from.
    const say = (problem: string) => setDropping((open) => (open && open.at === asked.at && open.draft === asked.draft ? { ...open, problem } : open));
    let accountZone: string;
    try {
      accountZone = await ensureZone(owner, zone.saved);
    } catch {
      return say("Builtiz couldn't save your time zone, so nothing was scheduled. Try again.");
    }
    const result = await scheduleDropped(actionsFor(owner), asked.draft, asked.at);
    if (!result.ok) return say(result.message);
    if (result.value.existed) alreadyScheduled(result.value.post, accountZone);
    else scheduled(result.value.post, accountZone, owner);
    scheduledFromDrop.current = result.value.post.id;
    setDropping((open) => (open && open.at === asked.at ? null : open));
  }, [dropping, zone.account, zone.saved]);

  // A card's "…" menu: Change time in the schedule sheet, and Move to drafts with Undo.
  const [moving, setMoving] = useState<PostSummary | null>(null);
  const back = view === 'list' ? addressOf('list', date) : addressOf(view, date);
  const actions: CalendarActions = useMemo(
    () => ({
      back,
      changeTime: (post) => setMoving(post),
      moveToDrafts: (post, next) =>
        void moveToDraftsWithUndo(post.id, zone.account).then((moved) => {
          // The card is gone: the keyboard stays in its day, on the next item.
          if (moved) requestAnimationFrame(() => next?.focus());
        }),
    }),
    [back, zone.account],
  );
  const confirmMove = useCallback(
    async (at: number): Promise<string | null> => {
      if (!moving) return null;
      const problem = await changeTimeWithUndo(moving, at, tz, zone.account);
      if (problem) return problem;
      return null;
    },
    [moving, tz, zone.account],
  );
  const [draftsOpen, setDraftsOpen] = useState(false);

  const dated = view !== 'list';
  const title = dated ? rangeTitle(view, date, first, today) : 'All posts';
  const tray = view === 'week' || view === 'day';
  const empty = shown.status === 'ready' && shown.posts.length === 0;
  const status = [
    empty ? (view === 'month' ? 'Nothing is scheduled this month. Open a day to see its suggested times.' : 'Nothing is scheduled here yet. Press a suggested time to write a post for it.') : null,
    !shown.complete ? 'These days hold more posts than Builtiz shows at once. Open a day to see all of its posts.' : null,
    shown.stale ? "Builtiz couldn't check these just now. They may be out of date." : null,
  ].filter(Boolean);

  return (
    <CalendarActionsContext.Provider value={actions}>
    {/* Arrow keys move between the views; Enter or Space opens one, so passing a view does not load it. */}
    <Tabs value={view} onValueChange={(next) => go(next as CalendarView, date)} activationMode="manual" className="flex min-h-0 flex-1 flex-col gap-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card px-3 py-2.5 shadow-card sm:px-[18px]">
        <h1 className="sr-only">Calendar</h1>
        {dated ? (
          <div className="flex items-center gap-1">
            <Button variant="secondary" onClick={() => go(view, today)}>
              Today
            </Button>
            <Button variant="ghost" size="icon" aria-label={STEP_WORDS[view][0]} className="pointer-coarse:size-11" onClick={() => go(view, stepDate(view, date, -1))}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={STEP_WORDS[view][1]} className="pointer-coarse:size-11" onClick={() => go(view, stepDate(view, date, 1))}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        ) : null}
        {/* Read when it changes, so a person who moves by keyboard hears which days are shown. Pressed, it jumps to any date. */}
        <h2 aria-live="polite" className="min-w-0 text-title font-bold tracking-[-0.01em]">
          {dated ? <JumpToDate title={title} date={date} onGo={(day) => go(view, day)} /> : title}
        </h2>
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto sm:w-auto">
          <TabsList aria-label="View" className="w-full sm:w-auto">
            {(Object.keys(VIEW_WORDS) as CalendarView[]).map((name) => (
              <TabsTrigger key={name} value={name} className="sm:px-3">
                {VIEW_WORDS[name]}
              </TabsTrigger>
            ))}
          </TabsList>
          <Link href="/settings" data-slot="quiet-link" className="text-ink-secondary underline-offset-4 hover:text-foreground hover:underline" aria-label={`${timesInWords(tz)}. Change it in Settings`}>
            {timesInWords(tz)}
          </Link>
          {tray ? (
            <Button variant="secondary" className="xl:hidden" onClick={() => setDraftsOpen(true)}>
              <FileText aria-hidden="true" />
              Drafts
            </Button>
          ) : null}
          {/* The one blue button of the screen. */}
          <Button asChild className="ml-auto sm:ml-0">
            <Link href="/drafts/new">
              <Plus aria-hidden="true" />
              New post
            </Link>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-3">
        <Section aria-label={title} className="min-w-0 flex-1">
          {failedTotal > 0 && firstFailed ? (
            <div className="p-2 pb-0">
              <Notice
                tone="not-posted"
                role="status"
                actions={
                  view === 'list' ? null : failedTotal === 1 ? (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={draftFrom(firstFailed.draftId, back)}>Open it</Link>
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`${addressOf('list', date)}&list=failed`}>See all</Link>
                    </Button>
                  )
                }
              >
                {failedTotal === 1 ? '1 post failed. Nothing was posted.' : `${failedTotal} posts failed. Nothing was posted.`}
              </Notice>
            </div>
          ) : null}
          {dated && status.length > 0 ? <p className="px-4 pt-2.5 text-xs text-ink-secondary">{status.join(' ')}</p> : null}

          {(['day', 'week', 'month'] as const).map((name) => (
            <TabsContent key={name} value={name} className="flex min-h-0 flex-col text-body">
              {shown.status === 'loading' ? <ColumnsLoading rows={name === 'month' ? 5 : 1} /> : null}
              {shown.status === 'failed' || shown.status === 'turned_off' ? (
                <EmptyState
                  role="alert"
                  title="Builtiz couldn't load your calendar"
                  action={
                    <Button variant="secondary" onClick={() => reloadRange(range.from, range.to, zone.account)}>
                      Try again
                    </Button>
                  }
                >
                  <p>Nothing was changed. Check your connection, then try again.</p>
                </EmptyState>
              ) : null}
              {shown.status === 'ready' && name === 'month' ? (
                <MonthView weeks={monthGrid(date, first)} month={date.slice(0, 7)} zone={tz} today={today} now={now} taken={taken} postsOf={postsOf} drag={drag} onOpenDay={(day) => go('day', day)} />
              ) : null}
              {shown.status === 'ready' && name !== 'month' ? (
                <DayColumns days={days} wide={name === 'day'} zone={tz} today={today} now={now} taken={taken} postsOf={postsOf} drag={drag} onOpenDay={(day) => go('day', day)} />
              ) : null}
            </TabsContent>
          ))}
          <TabsContent value="list" className="flex min-h-0 flex-col text-body">
            {failedList.status === 'ready' || failedList.status === 'failed' ? <ListView date={date} anyFailed={failedTotal > 0} /> : <ColumnsLoading rows={1} />}
          </TabsContent>
        </Section>
        {tray ? <DraftsTray drag={drag} /> : null}
      </div>

      {dropping ? (
        <DropDialog
          draft={dropping.draft}
          problem={dropping.problem}
          at={dropping.at}
          zone={tz}
          now={now}
          onConfirm={confirmDrop}
          onClose={() => setDropping(null)}
          onCloseAutoFocus={(event) => {
            const id = scheduledFromDrop.current;
            scheduledFromDrop.current = null;
            if (!id) return;
            event.preventDefault();
            focusPost(id);
          }}
        />
      ) : null}
      {moving ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setMoving(null))}
          mode="change_time"
          zone={tz}
          current={Date.parse(moving.publishAt)}
          onConfirm={confirmMove}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusPost(moving.id);
          }}
        />
      ) : null}
      <DraftsSheet open={draftsOpen} onOpenChange={setDraftsOpen} />
    </Tabs>
    </CalendarActionsContext.Provider>
  );
}

/** The range's title, which opens a date field to go to any day. */
function JumpToDate({ title, date, onGo }: { title: string; date: string; onGo: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(date);
  const fieldId = useId();
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(date);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" data-calendar-title aria-label={`${title}. Go to a date`} className="rounded-md px-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
          {title}
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!isDate(value)) return;
            setOpen(false);
            onGo(value);
          }}
        >
          <label htmlFor={fieldId} className="font-semibold">
            Go to a date
          </label>
          <Input id={fieldId} type="date" value={value} required onChange={(event) => setValue(event.target.value)} />
          <Button type="submit" variant="secondary">
            Go to this date
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** List: Failed first when there are failed posts, then Scheduled and Posted. The list chosen is in the address. */
function ListView({ date, anyFailed }: { date: string; anyFailed: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  // Chosen once, when List opens: it never switches by itself when the failed posts change.
  const [opened] = useState(() => listOf(params.toString(), anyFailed));
  const named = new URLSearchParams(params.toString()).get('list');
  const list: CalendarList = named === 'scheduled' || named === 'posted' || (named === 'failed' && anyFailed) ? named : opened === 'failed' && !anyFailed ? 'scheduled' : opened;
  const choose = (next: string) => router.replace(`${addressOf('list', date)}&list=${next}`, { scroll: false });
  const back = `${addressOf('list', date)}&list=${list}`;
  return (
    <Tabs value={list} onValueChange={choose} className="mx-auto flex w-full max-w-column min-h-0 flex-col gap-0">
      <div className="p-2.5">
        <TabsList aria-label="Lists" className="w-full">
          {anyFailed ? <TabsTrigger value="failed">Failed</TabsTrigger> : null}
          <TabsTrigger value="scheduled">Scheduled</TabsTrigger>
          <TabsTrigger value="posted">Posted</TabsTrigger>
        </TabsList>
      </div>
      {(anyFailed ? (['failed', 'scheduled', 'posted'] as const) : (['scheduled', 'posted'] as const)).map((name: CalendarList) => (
        <TabsContent key={name} value={name} className="flex min-h-0 flex-col text-body">
          <PostList view={name} openDraftId={null} backTo={back} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** Loading, in the shape of the days: nothing jumps when the posts arrive. */
function ColumnsLoading({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-2 p-2">
      <span role="status" className="sr-only">
        Loading your calendar…
      </span>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="grid grid-cols-1 gap-2 lg:grid-cols-7">
          {Array.from({ length: 7 }, (_, day) => (
            <div key={day} className={`flex flex-col gap-2 rounded-xl bg-background p-2 ${day > 0 ? 'max-lg:hidden' : ''}`}>
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-12 w-full" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
