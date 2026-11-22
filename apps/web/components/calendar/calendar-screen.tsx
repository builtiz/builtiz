'use client';

import type { PostSummary } from '@builtiz/contracts';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { addressOf, readAddress, rememberedView, rememberView } from '../../lib/calendar-address';
import {
  daysOf,
  dayOf,
  draftDropTime,
  firstWeekday,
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
import { actionsFor, alreadyScheduled, moveOnCalendar, scheduled } from '../../lib/post-actions';
import { zoneName } from '../../lib/schedule-times';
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
import { DropDialog } from './drop-dialog';
import { DraftsTray } from './drafts-tray';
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
  const failed = useMemo(() => {
    const seen = new Map<string, PostSummary>();
    for (const post of [...shown.posts, ...upcoming.posts]) if (post.state === 'failed') seen.set(post.id, post);
    return [...seen.values()];
  }, [shown.posts, upcoming.posts]);

  // Drag and drop, with a mouse or a trackpad.
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const draggedRef = useRef<Dragged | null>(null);
  const [dropping, setDropping] = useState<{ at: number; draft: DroppedDraft | null; problem: string | null } | null>(null);
  const onDrop = useCallback(
    (target: Drop) => {
      const item = draggedRef.current;
      draggedRef.current = null;
      setDragged(null);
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
    [taken, tz, zone.account],
  );
  const drag: DragControl = useMemo(
    () => ({
      enabled: fine,
      dragged,
      start: (item: Dragged, _event: DragEvent) => {
        draggedRef.current = item;
        // After the browser has taken its picture of what is dragged, so the picture is not drawn faded.
        requestAnimationFrame(() => setDragged(item));
      },
      end: () => {
        draggedRef.current = null;
        setDragged(null);
      },
      drop: onDrop,
    }),
    [dragged, fine, onDrop],
  );

  const confirmDrop = useCallback(async () => {
    if (!dropping?.draft) return;
    const owner = zone.account;
    let accountZone: string;
    try {
      accountZone = await ensureZone(owner, zone.saved);
    } catch {
      return setDropping({ ...dropping, problem: "Builtiz couldn't save your time zone, so nothing was scheduled. Try again." });
    }
    const result = await scheduleDropped(actionsFor(owner), dropping.draft, dropping.at);
    if (!result.ok) return setDropping({ ...dropping, problem: result.message });
    if (result.value.existed) alreadyScheduled(result.value.post, accountZone);
    else scheduled(result.value.post, accountZone, owner);
    setDropping(null);
  }, [dropping, zone.account, zone.saved]);

  const dated = view !== 'list';
  const title = dated ? rangeTitle(view, date, first, today) : 'Scheduled and posted';
  const tray = view === 'week' || view === 'day';
  const empty = shown.status === 'ready' && shown.posts.length === 0;

  return (
    <Tabs value={view} onValueChange={(next) => go(next as CalendarView, date)} className="flex min-h-0 flex-1 flex-col gap-3">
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
        {/* Read when it changes, so a person who moves by keyboard hears which days are shown. */}
        <h2 aria-live="polite" className="min-w-0 text-title font-bold tracking-[-0.01em]">
          {title}
        </h2>
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto sm:w-auto">
          <TabsList aria-label="View" className="w-full sm:w-auto">
            {(Object.keys(VIEW_WORDS) as CalendarView[]).map((name) => (
              <TabsTrigger key={name} value={name} className="sm:px-3">
                {VIEW_WORDS[name]}
              </TabsTrigger>
            ))}
          </TabsList>
          <Link href="/settings" data-slot="quiet-link" className="text-ink-secondary underline-offset-4 hover:text-foreground hover:underline" aria-label={`Times are in ${zoneName(tz)}. Change it in Settings`}>
            {zoneName(tz)}
          </Link>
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
          {failed.length > 0 && dated ? (
            <div className="p-2 pb-0">
              <Notice
                tone="not-posted"
                role="status"
                actions={
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/drafts/${failed[0]!.draftId}`}>{failed.length === 1 ? 'Open it' : 'Open the first'}</Link>
                  </Button>
                }
              >
                {failed.length === 1 ? '1 post failed. Nothing was posted.' : `${failed.length} posts failed. Nothing was posted.`}
              </Notice>
            </div>
          ) : null}
          {dated && shown.status === 'ready' ? (
            <p className="px-4 pt-2.5 text-xs text-ink-secondary">
              {empty
                ? view === 'month'
                  ? 'Nothing is scheduled this month. Open a day to see its suggested times.'
                  : 'Nothing is scheduled here yet. Press a suggested time to write a post for it.'
                : null}
              {!shown.complete ? ' These days hold more posts than Builtiz shows at once. Open a day to see all of its posts.' : null}
              {shown.stale ? " Builtiz couldn't check these just now. They may be out of date." : null}
            </p>
          ) : null}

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
            <ListView />
          </TabsContent>
        </Section>
        {tray ? <DraftsTray drag={drag} /> : null}
      </div>

      {dropping ? <DropDialog draft={dropping.draft} problem={dropping.problem} at={dropping.at} zone={tz} now={now} onConfirm={confirmDrop} onClose={() => setDropping(null)} /> : null}
    </Tabs>
  );
}

/** List: the Scheduled and Posted lists, as Write had them. */
function ListView() {
  const [list, setList] = useState<'scheduled' | 'posted'>('scheduled');
  return (
    <Tabs value={list} onValueChange={(next) => setList(next as 'scheduled' | 'posted')} className="mx-auto flex w-full max-w-column min-h-0 flex-col gap-0">
      <div className="p-2.5">
        <TabsList aria-label="Lists" className="w-full">
          <TabsTrigger value="scheduled">Scheduled</TabsTrigger>
          <TabsTrigger value="posted">Posted</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="scheduled" className="flex min-h-0 flex-col text-body">
        <PostList view="scheduled" openDraftId={null} />
      </TabsContent>
      <TabsContent value="posted" className="flex min-h-0 flex-col text-body">
        <PostList view="posted" openDraftId={null} />
      </TabsContent>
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
