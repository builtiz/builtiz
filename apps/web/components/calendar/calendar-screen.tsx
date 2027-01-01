'use client';

import type { PostNetwork, PostSummary } from '@builtiz/contracts';
import { ChevronLeft, ChevronRight, FileText, Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NativeSelect } from '@/components/ui/native-select';
import { RULES } from '@builtiz/connectors/rules';
import { ALL_DESTINATIONS, calendarDestinations, visibleCalendarGroups, type CalendarFilter } from '../../lib/calendar-filters';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { addressOf, oldListAddress, panelAddress, readAddress, readPanel, rememberedView, rememberView, writeListAddress } from '../../lib/calendar-address';
import {
  calendarFailureNotice,
  daysOf,
  dayOf,
  draftDropTime,
  emptyWords,
  SAME_DAY,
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
import { readDroppedDraft, scheduleDropped, targetsChanged, type DroppedDraft } from '../../lib/calendar-moves';
import { refreshCalendar, reloadRange, useCalendarRange } from '../../lib/calendar-store';
import { readDraft } from '../../lib/drafts-api';
import { ownedBy } from '../../lib/owned-work';
import { firstShown, focusPost } from '../../lib/focus';
import { actionsFor, alreadyScheduledAll, changeWholeTimeWithUndo, moveOnCalendar, moveWholeToDraftsWithUndo, scheduledAll, changeTimeWithUndo } from '../../lib/post-actions';
import { groupMove, groupRows, type PostGroup } from '../../lib/post-groups';
import { dropChoice } from '../../lib/post-targets';
import { failedToRead, loadCounts, loadPosts, searchPosts, usePostCounts, usePosts, OUT_OF_DATE } from '../../lib/posts-store';
import { planRoomNote } from '../../lib/schedule-actions';
import { canChangeTime, timesInWords } from '../../lib/schedule-times';
import { browserStorage } from '../../lib/kept-text';
import { readLastSet } from '../../lib/social-account-choice';
import { ACCOUNTS_NOT_READ, connectedOf, PLACE_CHANGED, testNetworkNote } from '../../lib/social-accounts';
import { socialAccountsRead, useSocialAccounts } from '../../lib/social-accounts-store';
import { theSession } from '../../lib/session-store';
import { ensureZone, useTimeZone } from '../../lib/time-zone';
import { failureToast, say } from '../../lib/toasts';
import { flushOpenDraft } from '../../lib/use-draft-saver';
import { useFinePointer, useNow } from '../../lib/use-now';
import { EmptyState } from '../empty-state';
import { Notice } from '../notice';
import { Section } from '../section';
import { PostingTimesButton } from '../publishing-preferences-panel';
import { WorkspaceArt } from '../workspace-art';
import { DayColumns } from './day-columns';
import type { Dragged } from './drag';
import { useCalendarDrag } from './use-drag';
import { ScheduleSheet } from '../schedule-sheet-lazy';
import { CalendarActionsContext, type CalendarActions } from './calendar-actions';
import { DropDialog } from './drop-dialog';
import { DraftsSheet, DraftsTray } from './drafts-tray';
import { MonthView } from './month-view';
import { PostPanel, preloadComposer } from './post-panel';

/** One empty list for every day without posts, so a day is not drawn again for nothing. */
const NO_GROUPS: PostGroup<PostSummary>[] = [];

const VIEW_WORDS: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' };
const STEP_WORDS: Record<CalendarView, [string, string]> = {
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
  // The panel's composer is fetched once the Calendar has drawn, so a post opens at once without weighing on its first paint.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1));
    idle(() => preloadComposer());
  }, []);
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

  // The Calendar had a List view once: its address opens Write on that list.
  const oldList = oldListAddress(params.toString());
  useEffect(() => {
    if (oldList) router.replace(oldList);
  }, [oldList, router]);

  const openDay = useCallback((day: string) => go('day', day), [go]);
  const days = useMemo(() => daysOf(view, date, first), [view, date, first]);
  const range = useMemo(() => rangeOf(days, tz), [days, tz]);
  const shown = useCalendarRange(range.from, range.to);
  const soon = useMemo(() => upcomingRange(today, tz), [today, tz]);
  const upcoming = useCalendarRange(soon.from, soon.to);
  const byDay = useMemo(() => postsByDay(shown.posts, tz), [shown.posts, tz]);

  const taken = useMemo(() => takenTimes([...shown.posts, ...upcoming.posts]), [shown.posts, upcoming.posts]);
  // Every failed post of the account, whatever its date (`view=failed`). A post the Calendar sees fail is read into it.
  const failedList = usePosts('failed').list;
  const { counts, search } = usePostCounts();
  const failure = calendarFailureNotice(counts?.failed, failedList, search);
  // Each unknown failed post is asked about once (lib/posts-store.ts `failedToRead`), so the list is never read in a loop.
  const askedFailed = useRef(new Set<string>());
  useEffect(() => {
    if (failedList.status !== 'ready') return;
    const known = new Set(failedList.posts.map((post) => post.id));
    if (failedToRead([...shown.posts, ...upcoming.posts], known, askedFailed.current).length > 0) loadPosts('failed', true);
  }, [failedList, shown.posts, upcoming.posts]);

  /** `ids`: the dropped draft's own set of social accounts, as read with it, so the press can check where it goes now. */
  const [dropping, setDropping] = useState<{ at: number; draft: DroppedDraft | null; problem: string | null; ids: string[]; opens?: string } | null>(null);
  const social = useSocialAccounts();
  const socialAccounts = social.accounts;
  const connectedCount = connectedOf(socialAccounts).length;
  const [selection, setSelection] = useState<{ owner: string | null; filter: CalendarFilter }>({ owner: zone.account, filter: ALL_DESTINATIONS });
  const filter = selection.owner === zone.account ? selection.filter : ALL_DESTINATIONS;
  const filtered = !!(filter.network || filter.account);
  const selectFilter = (next: CalendarFilter) => setSelection({ owner: zone.account, filter: next });
  const destinations = useMemo(() => calendarDestinations(socialAccounts, shown.posts), [socialAccounts, shown.posts]);
  const groupsByDay = useMemo(() => new Map([...byDay].map(([day, posts]) =>
    [day, visibleCalendarGroups(groupRows(posts), filter)] as const,
  )), [byDay, filter]);
  const groupsOf = useCallback((day: string) => groupsByDay.get(day) ?? NO_GROUPS, [groupsByDay]);
  const visibleCount = [...groupsByDay.values()].reduce((count, groups) => count + groups.length, 0);
  const accountOptions = destinations.accounts.filter(account => !filter.network || account.network === filter.network);
  /** The post the drop dialog scheduled: the keyboard goes to its card when the dialog closes. */
  const scheduledFromDrop = useRef<string | null>(null);
  const onDrop = useCallback(
    (item: Dragged, target: Drop) => {
      const pressNow = Date.now();
      if (item.kind === 'post') {
        // Decided by a row that can still change its time, when the block has one.
        const plan = planMove((item.group ?? [item.post]).find((row) => canChangeTime(row, pressNow)) ?? item.post, target, tz, pressNow);
        // A drop on its own day is not a failure: one plain sentence says what to do instead.
        if (plan.kind === 'refuse') return plan.message === SAME_DAY ? void say(plan.message, { tone: 'first' }) : failureToast(plan.message);
        if (plan.kind !== 'move') return;
        // A block of several accounts moves every account still waiting in it, and names any that stayed.
        const rows = item.group ?? [item.post];
        if (rows.length > 1) {
          // Every account still waiting moves; the rest stay and are named (lib/post-groups.ts `groupMove`).
          const { move, stay } = groupMove({ rows });
          void changeWholeTimeWithUndo([...move, ...stay], plan.at, tz, zone.account, 'moved').then((problem) => {
            if (problem) failureToast(problem);
          });
        } else void moveOnCalendar(item.post, plan.at, tz, zone.account);
        return;
      }
      const at = draftDropTime(target, tz, pressNow, taken);
      setDropping({ at, draft: null, problem: null, ids: [] });
      // Bound to the account the drag began under: an answer that arrives after someone else signed in is never shown.
      const owner = zone.account;
      const api = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { read: (id: string) => readDraft(id, owner) });
      void (async () => {
        // Where it will post is known before the dialog offers its button: the dialog names it, and the press sends it.
        const read = await socialAccountsRead();
        if (!theSession().stillSignedInAs(owner)) return;
        if (!read) return setDropping((open) => (open && open.at === at ? { ...open, problem: ACCOUNTS_NOT_READ } : open));
        let ids: string[] = [];
        const result = await readDroppedDraft((id) => api.read(id), flushOpenDraft, item.id, (draft) => {
          ids = draft.socialAccountIds;
          return { chosen: dropChoice(draft.socialAccountIds, readLastSet(browserStorage(), owner), read.accounts), connected: connectedOf(read.accounts).length };
        });
        if (!theSession().stillSignedInAs(owner)) return;
        setDropping((open) => (open && open.at === at ? (result.ok ? { ...open, draft: result.value, ids } : { ...open, problem: result.message, ...('opens' in result ? { opens: item.id } : {}) }) : open));
      })();
    },
    [taken, tz, zone.account],
  );
  // Drag and drop with a mouse or a trackpad, by pointer events (use-drag.tsx, lib/pointer-drag.ts).
  const { drag, ghost } = useCalendarDrag(fine, tz, onDrop);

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
    // A post never goes somewhere the dialog did not name: the accounts are read again, and when they are not the
    // ones it named, nothing is sent and the dialog names where it would go now (lib/calendar-moves.ts `targetsChanged`).
    const read = await socialAccountsRead();
    if (!theSession().stillSignedInAs(owner)) return;
    if (!read) return say(ACCOUNTS_NOT_READ);
    const chosen = dropChoice(asked.ids, readLastSet(browserStorage(), owner), read.accounts);
    const connected = connectedOf(read.accounts).length;
    if (targetsChanged(asked.draft.chosen, chosen) || (asked.draft.connected === 0) !== (connected === 0)) {
      return setDropping((open) => (open && open.at === asked.at && open.draft === asked.draft ? { ...open, draft: { ...asked.draft!, chosen, connected }, problem: PLACE_CHANGED } : open));
    }
    const result = await scheduleDropped(actionsFor(owner), asked.draft, asked.at);
    if (!result.ok) return say(result.message);
    if (result.value.existed) alreadyScheduledAll(result.value.posts, owner);
    else scheduledAll(result.value.made, result.value.posts, accountZone, owner, { left: result.value.left });
    scheduledFromDrop.current = result.value.made[0]?.id ?? null;
    setDropping((open) => (open && open.at === asked.at ? null : open));
  }, [dropping, zone.account, zone.saved]);

  // A card's "…" menu: Change time in the schedule sheet, and Move to drafts with Undo.
  const [moving, setMoving] = useState<PostSummary[] | null>(null);
  // A post opens over the Calendar, in a panel the address names. The Calendar behind it stays as it was.
  const panel = readPanel(params.toString());
  const plain = addressOf(view, date);
  /** True once this Calendar was shown without a panel: closing a panel then goes back to that, as Back does. */
  const wasPlain = useRef(false);
  const openedDraft = useRef<string | null>(null);
  const panelDraft = panel?.kind === 'post' ? panel.draftId : null;
  const panelOpen = panel !== null;
  useEffect(() => {
    if (panelOpen) {
      openedDraft.current = panelDraft;
      return;
    }
    wasPlain.current = true;
    closing.current = false;
    const draftId = openedDraft.current;
    openedDraft.current = null;
    if (!draftId) return;
    // The panel closed: the keyboard goes back to the card it was opened from, when the browser did not put it there.
    const timer = window.setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      (firstShown(document.querySelectorAll<HTMLElement>(`[data-draft-id="${CSS.escape(draftId)}"]`)) ?? firstShown(document.querySelectorAll<HTMLElement>('[data-calendar-title]')))?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [panelDraft, panelOpen]);
  /** True from the moment the panel is asked to close until it is gone: a late first save must not reopen it. */
  const closing = useRef(false);
  const closePanel = useCallback(() => {
    closing.current = true;
    if (wasPlain.current) router.back();
    else router.replace(plain, { scroll: false });
  }, [plain, router]);
  const onCreated = useCallback(
    (draftId: string) => {
      if (!closing.current) router.replace(panelAddress(view, date, { kind: 'post', draftId }), { scroll: false });
    },
    [date, router, view],
  );
  // "Write another", pressed in a message after the panel closed: a new post opens over the same view.
  const onNewInPanel = useCallback(() => router.push(panelAddress(view, date, { kind: 'new', at: null }), { scroll: false }), [date, router, view]);
  const onOpenInPanel = useCallback((draftId: string) => router.replace(panelAddress(view, date, { kind: 'post', draftId }), { scroll: false }), [date, router, view]);
  const onScheduled = useCallback(
    (post: { id: string }) => {
      closePanel();
      // Once the panel is gone, the keyboard is on the new card.
      window.setTimeout(() => focusPost(post.id), 200);
    },
    [closePanel],
  );
  const actions: CalendarActions = useMemo(
    () => ({
      postHref: (draftId) => panelAddress(view, date, { kind: 'post', draftId }),
      newHref: (at) => panelAddress(view, date, { kind: 'new', at }),
      changeTime: (rows) => setMoving(rows),
      moveToDrafts: (post, next) =>
        void moveWholeToDraftsWithUndo(post.draftId, zone.account).then((moved) => {
          // The card is gone: the keyboard stays in its day, on the next item.
          if (moved) requestAnimationFrame(() => next?.focus());
        }),
    }),
    [date, view, zone.account],
  );
  const confirmMove = useCallback(
    async (at: number): Promise<string | null> => {
      if (!moving?.[0]) return null;
      // One account alone keeps the single move (with its own guard); a block moves every account still waiting.
      return moving.length === 1 ? changeTimeWithUndo(moving[0], at, tz, zone.account) : changeWholeTimeWithUndo(moving, at, tz, zone.account);
    },
    [moving, tz, zone.account],
  );
  const [draftsOpen, setDraftsOpen] = useState(false);

  const title = rangeTitle(view, date, first, today);
  const tray = view === 'week' || view === 'day';
  const exact = shown.complete && !shown.stale;
  const empty = shown.status === 'ready' && exact && shown.posts.length === 0;
  const selectedAccount = accountOptions.find(account => account.id === filter.account);
  const status = [
    selectedAccount ? `${RULES[selectedAccount.network].name} · ${selectedAccount.name}.` : null,
    filtered && shown.status === 'ready' ? (visibleCount ? `${visibleCount} ${visibleCount === 1 ? 'post' : 'posts'} shown. Posts stay together across networks. Failed posts and those on hold or being checked stay visible.` : exact ? 'No posts match these filters.' : 'No matching posts are shown.') : empty ? emptyWords(view, days, today) : null,
    !shown.complete ? 'These days hold more posts than Builtiz shows at once. Open a day to see all of its posts.' : null,
    shown.stale ? OUT_OF_DATE : null,
  ].filter(Boolean);

  return (
    <CalendarActionsContext.Provider value={actions}>
    {/* Arrow keys move between the views; Enter or Space opens one, so passing a view does not load it. */}
    <Tabs value={view} onValueChange={(next) => go(next as CalendarView, date)} activationMode="manual" className="flex min-h-0 flex-1 flex-col gap-3">
      <header className="relative flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl workspace-paper px-3 py-2.5 shadow-card sm:px-4.5">
        <div className="flex w-full items-center justify-between">
          <h1 className="workspace-title text-xl sm:text-2xl">Calendar</h1>
          <WorkspaceArt name="calendar" className={cn("pointer-events-none h-8 shrink-0 sm:h-9", filtered && "max-sm:invisible")} />
        </div>
        {(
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
        )}
        {/* Read when it changes, so a person who moves by keyboard hears which days are shown. Pressed, it jumps to any date. */}
        {/* The range, and beside it the time zone its times are in. */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <h2 aria-live="polite" className="min-w-0 text-title font-bold tracking-[-0.01em]">
            <JumpToDate title={title} date={date} onGo={(day) => go(view, day)} />
          </h2>
          <Link href="/settings" data-slot="quiet-link" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" aria-label={`${timesInWords(tz)}. Change it in Settings`}>
            {timesInWords(tz)}
          </Link>
        </div>
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 sm:ml-auto sm:w-auto">
          <TabsList aria-label="View" className="w-full sm:w-auto">
            {(Object.keys(VIEW_WORDS) as CalendarView[]).map((name) => (
              <TabsTrigger key={name} value={name} className="sm:px-3">
                {VIEW_WORDS[name]}
              </TabsTrigger>
            ))}
          </TabsList>
          <Button variant="ghost" size="icon" aria-label="Refresh calendar" title="Refresh calendar" aria-busy={shown.refreshing} disabled={shown.status === 'loading' || shown.refreshing}
            onClick={() => {
              if (shown.status === 'ready') refreshCalendar();
              else reloadRange(range.from, range.to, zone.account);
              loadCounts();
              loadPosts('failed', true);
            }} className="pointer-coarse:size-11">
            <RefreshCw aria-hidden="true" className={shown.status === 'loading' || shown.refreshing ? 'motion-safe:animate-spin' : ''} />
          </Button>
          {tray ? (
            <Button variant="secondary" className="xl:hidden" onClick={() => setDraftsOpen(true)}>
              <FileText aria-hidden="true" />
              Drafts
            </Button>
          ) : null}
          {/* The one orange button of the screen. */}
          <Button asChild className="ml-auto sm:ml-0">
            <Link href={actions.newHref(null)} scroll={false}>
              <Plus aria-hidden="true" />
              New post
            </Link>
          </Button>
        </div>
        <div className="flex w-full flex-wrap items-end gap-2 border-t pt-2.5">
          <label className={cn('flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold sm:max-w-52', filter.network && 'max-sm:flex-[0.65]')}>
            Network
            <NativeSelect className="max-sm:[&_select]:truncate" value={filter.network} onChange={event => selectFilter({ network: event.target.value as PostNetwork | '', account: '' })}>
              <option value="">All networks</option>
              {filter.network && !destinations.networks.includes(filter.network) && <option value={filter.network}>{RULES[filter.network].name}</option>}
              {destinations.networks.map(network => <option key={network} value={network}>{RULES[network].name}</option>)}
            </NativeSelect>
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold sm:max-w-72">
            Account
            <NativeSelect className="max-sm:[&_select]:truncate" value={filter.account} onChange={event => selectFilter({ ...filter, account: event.target.value })}>
              <option value="">All accounts</option>
              {filter.account && !accountOptions.some(account => account.id === filter.account) && <option value={filter.account}>Selected account</option>}
              {accountOptions.map(account => <option key={account.id} value={account.id}>{filter.network ? account.name : `${account.name} · ${RULES[account.network].name}`}</option>)}
            </NativeSelect>
          </label>
          {zone.account ? <PostingTimesButton key={zone.account} owner={zone.account} zone={tz} /> : null}
          {filtered && <Button variant="ghost" onClick={() => selectFilter(ALL_DESTINATIONS)} className="max-sm:absolute max-sm:top-1.5 max-sm:right-3 pointer-coarse:min-h-11">Clear filters</Button>}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-3">
        <Section aria-label={title} className="min-w-0 flex-1">
          {failure ? (
            <div className="p-2 pb-0">
              <Notice
                tone="not-posted"
                role="status"
                actions={
                  failure.draftId ? (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={actions.postHref(failure.draftId)} scroll={false}>
                        Review post
                      </Link>
                    </Button>
                  ) : (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={writeListAddress('failed')} onNavigate={() => searchPosts('')}>Review failed posts</Link>
                    </Button>
                  )
                }
              >
                {failure.message}
              </Notice>
            </div>
          ) : null}
          {status.length > 0 ? <p role="status" className="px-4 pt-2.5 text-xs text-ink-secondary [overflow-wrap:anywhere]">{status.join(' ')}</p> : null}

          {(['day', 'week', 'month'] as const).map((name) => (
            <TabsContent key={name} value={name} tabIndex={-1} className="flex min-h-0 flex-col text-body">
              {shown.status === 'loading' ? <ViewLoading view={name} weeks={name === 'month' ? monthGrid(date, first).length : 1} /> : null}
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
                  <p>Nothing was changed. Check your internet, then try again.</p>
                </EmptyState>
              ) : null}
              {shown.status === 'ready' && name === 'month' ? (
                <MonthView weeks={monthGrid(date, first)} month={date.slice(0, 7)} zone={tz} today={today} now={now} taken={taken} groupsOf={groupsOf} exact={exact} drag={drag} onOpenDay={openDay} />
              ) : null}
              {shown.status === 'ready' && name !== 'month' ? (
                <DayColumns days={days} wide={name === 'day'} zone={tz} today={today} now={now} taken={taken} groupsOf={groupsOf} exact={exact} drag={drag} onOpenDay={(day) => go('day', day)} />
              ) : null}
            </TabsContent>
          ))}
        </Section>
        {tray ? <DraftsTray drag={drag} zone={tz} /> : null}
      </div>

      {dropping ? (
        <DropDialog
          draft={dropping.draft}
          problem={dropping.problem}
          opens={dropping.opens ?? null}
          at={dropping.at}
          known={socialAccounts.length}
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
          note={planRoomNote(moving, tz, Date.now()) ?? (moving[0] ? testNetworkNote(moving[0].network, connectedCount, socialAccounts.length) : null)}
          current={Date.parse(moving[0]?.publishAt ?? new Date().toISOString())}
          onConfirm={confirmMove}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (moving[0]) focusPost(moving[0].id);
          }}
        />
      ) : null}
      <DraftsSheet zone={tz} open={draftsOpen} onOpenChange={setDraftsOpen} />
      {panel ? <PostPanel panel={panel} onClose={closePanel} onCreated={onCreated} onScheduled={onScheduled} onOpen={onOpenInPanel} onNew={onNewInPanel} /> : null}
      {ghost}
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
        <button type="button" data-calendar-title aria-label={`${title}. Go to a date`} className="rounded-md px-1 hover:bg-accent pointer-coarse:min-h-11">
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

/** Loading, in the shape of the view that is coming: one column for Day, seven for Week, the weekday row and every week for Month. */
function ViewLoading({ view, weeks }: { view: CalendarView; weeks: number }) {
  const columns = view === 'day' ? 1 : 7;
  return (
    <div className="flex flex-col gap-2 p-2">
      <span role="status" className="sr-only">
        Loading your calendar…
      </span>
      {view === 'month' ? (
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, day) => (
            <Skeleton key={day} className="h-4 bg-accent" />
          ))}
        </div>
      ) : null}
      {Array.from({ length: weeks }, (_, week) => (
        <div key={week} className={view === 'day' ? 'grid grid-cols-1 gap-2' : view === 'week' ? 'grid grid-cols-1 gap-2 lg:grid-cols-7' : 'grid grid-cols-7 gap-1'}>
          {Array.from({ length: columns }, (_, day) => (
            <div key={day} className={`flex flex-col gap-2 rounded-xl bg-background p-2 ${view === 'week' && day > 0 ? 'max-lg:hidden' : ''} ${view === 'month' ? 'min-h-14 sm:min-h-28' : ''}`}>
              <Skeleton className="h-4 w-1/2 bg-accent" />
              <Skeleton className={`w-full bg-accent ${view === 'month' ? 'h-4 max-sm:hidden' : 'h-12'}`} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
