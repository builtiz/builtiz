'use client';

import { approvalEditHref, approvalTarget } from '@/lib/approval-arrival';
import { activityDate } from '../lib/activity-date';
import { RULES } from '@builtiz/connectors/rules';
import type { ApprovalDraft, AttachedMedia, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { ChevronDown, Clock3, Ellipsis, ImageOff, Play, RefreshCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AssistantDraftRequest } from '@/components/assistant-draft-request';
import { EmptyState } from '@/components/empty-state';
import { NetworkIcon } from '@/components/network-mark';
import { ScheduleSheet } from '@/components/schedule-sheet-lazy';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { CardMessage } from '@/components/sign-in/pieces';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  approvalAccounts,
  approvalBatch,
  approvalChanges,
  changedListWords,
  newestDrafts,
  NO_ACCOUNT,
  approvalUndoNotice,
  approveItems,
  draftName,
  emptyWords,
  NEEDS_HEADING,
  ownWordsHint,
  READY_HEADING,
  DELETE_WAITS,
  rowState,
  rowFix,
  type RowChip,
  approveLabel,
  cancelMany,
  fileName,
  filesLabel,
  leftOutWords,
  laterBatchWords,
  listApprovals,
  listBehind,
  videoLength,
  needsNext,
  oneNotReady,
  pressPlan,
  rowsOut,
  rowNeeds,
  shownChoices,
  moreWords,
  readKept,
  writeKept,
  nothingReady,
  postsMade,
  resultWords,
  rowProblem,
  scheduleMany,
  reviewTimes,
} from '@/lib/approvals';
import { listAssistants } from '@/lib/assistants';
import { deleteWithUndo } from '@/lib/delete-draft';
import { approvalsCounted, loadDrafts, useDrafts } from '@/lib/drafts-store';
import { refreshPostLists, searchPosts } from '@/lib/posts-store';
import { readOnReturn } from '@/lib/read-on-return';
import { rowWords, zoneSentence } from '@/lib/schedule-times';
import { theSession } from '@/lib/session-store';
import { refreshCalendar } from '@/lib/calendar-store';
import { shownName } from '@/lib/shown-name';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { ensureZone, useTimeZone } from '@/lib/time-zone';
import { say, undoShowing } from '@/lib/toasts';
import { WHO_CAN_WATCH } from '@/components/youtube-fields';

function refreshWorkspace() {
  loadDrafts(true);
  refreshPostLists();
  refreshCalendar();
}
/** How long the Undo of Approve all stays: as long as a post's own Undo. */
const UNDO_MS = 30_000;

/** The tab's own storage, or nothing where the browser keeps nothing. */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Approvals: the drafts AI assistants wrote, each with where it posts and its proposed time, and one button that
 * schedules them all. Made for a phone first: the button stays at the foot of the screen, in reach of a thumb. Each
 * draft can be approved alone, skipped for this press, opened to edit, given another time, or deleted. A row says
 * what each chosen network still needs before it can post (the composer's own check), and Approve all leaves such a
 * row out and names it. One Undo moves the whole batch back. All its rules are in lib/approvals.ts.
 */
export function Approvals() {
  const { account, saved, shown: zone } = useTimeZone();
  const [drafts, setDrafts] = useState<ApprovalDraft[] | null | undefined>(undefined);
  const [total, setTotal] = useState(0);
  /** The count this screen last knew, also said to the menu (lib/drafts-store.ts), so the two always agree. */
  const counted = useRef<number | null>(null);
  const count = useCallback((waits: number) => {
    counted.current = waits;
    setTotal(waits);
    approvalsCounted(waits);
  }, []);
  const menuCount = useDrafts().approvals;
  const [accounts, setAccounts] = useState<SocialAccount[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [chosenTimes, setChosenTimes] = useState<Map<string, number>>(new Map());
  const times = useMemo(() => reviewTimes(drafts ?? [], chosenTimes, loadedAt), [drafts, chosenTimes, loadedAt]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<Map<string, string>>(new Map());
  const [choosing, setChoosing] = useState<ApprovalDraft | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [reviewChanged, setReviewChanged] = useState(false);
  const [checkSchedule, setCheckSchedule] = useState(false);
  const busy = waiting || refreshing || deleting;
  const warning = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (checkSchedule) warning.current?.focus();
  }, [checkSchedule]);
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current || !drafts) return;
    returned.current = true;
    const id = approvalTarget(window.location);
    if (!id) return;
    const row = document.getElementById(id);
    if (row?.hasAttribute('data-approval-row')) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center' });
    } else {
      say('That draft is no longer in this list. Check Write for its current status.', { tone: 'first' });
    }
  }, [drafts]);
  const [now, setNow] = useState(() => Date.now());
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  /** True once this visit approved the last row: the empty screen then says so instead of how drafts arrive. */
  const [allApproved, setAllApproved] = useState(false);
  const allApprovedNow = useRef(false);
  useEffect(() => {
    allApprovedNow.current = allApproved;
  }, [allApproved]);
  /** What was kept for this tab is read once, when the account is known: Edit and Back keep Skip and chosen times. */
  const keptRead = useRef(false);

  /** Counts the reads of the list: an answer older than a later read is dropped. */
  const loads = useRef(0);
  const reviewed = useRef<ApprovalDraft[] | null | undefined>(undefined);
  useEffect(() => { reviewed.current = drafts; }, [drafts]);
  const load = useCallback(async (background?: { restore?: string[] }) => {
    const mine = ++loads.current;
    const [list, social] = await Promise.all([
      listApprovals(),
      listSocialAccounts()
        .then((answer) => answer.accounts)
        .catch(() => null),
    ]);
    if (mine !== loads.current) return;
    if (background && reviewed.current?.length) {
      if (list.kind !== 'ok') {
        setReviewChanged(true);
        return;
      }
      const restore = new Set(background.restore);
      const changed = approvalChanges(reviewed.current, list.value.drafts, restore);
      if (changed) {
        // Keep exactly what the person saw. Do not let a later proposal make an old row ready.
        approvalsCounted(list.value.total);
        setReviewChanged(true);
        return;
      }
      if (!restore.size) return;
    }
    if (list.kind !== 'ok') {
      if (list.kind !== 'signed_out') setDrafts(null);
      return;
    }
    const at = Date.now();
    setNow(at);
    // An earlier batch confirmation no longer describes a new set of drafts.
    if (list.value.drafts.length) setAllApproved(false);
    setDrafts(newestDrafts(list.value.drafts));
    if (!background) {
      setCheckSchedule(false);
      setReviewChanged(false);
      setProblems(new Map());
    }
    count(list.value.total);
    setAccounts(social);
    // A time the person already chose here (in this tab, before Edit) is kept; a new draft starts at the time its
    // assistant proposed.
    const kept = keptRead.current ? null : readKept(tabStorage(), account);
    keptRead.current = true;
    setLoadedAt(at);
    if (kept) {
      setChosenTimes(new Map(kept.chosenTimes));
      setSkipped(new Set(kept.skipped));
    }
  }, [account, count]);
  useEffect(() => void load(), [load]);
  const refresh = async () => {
    if (busy) return;
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };
  // The menu's count moved without this screen (drafts an assistant wrote meanwhile, read when the person came back,
  // or one scheduled in another tab): the screen says so and offers the newest list. It never swaps rows under
  // review by itself: Approve all sends only rows, and revisions, the person has had in front of them.
  const behind = drafts != null && listBehind(menuCount, total);
  // The clock moves on: a time that passes while the screen is open is caught before the press.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Kept for the tab, so leaving to Edit and coming back loses nothing. Only rows still waiting are kept.
  useEffect(() => {
    if (!drafts || !keptRead.current) return;
    const ids = new Set(drafts.map((draft) => draft.id));
    writeKept(tabStorage(), account, { chosenTimes: [...chosenTimes].filter(([id]) => ids.has(id)), skipped: [...skipped].filter((id) => ids.has(id)) });
  }, [drafts, chosenTimes, skipped, account]);

  /** What each row's networks still need before it can post (the composer's own check): such a row is left out. */
  const needs = useMemo(() => new Map((drafts ?? []).map((draft) => [draft.id, rowNeeds(draft, accounts)])), [drafts, accounts]);
  const out = useMemo(() => rowsOut(problems, needs), [problems, needs]);
  const items = useMemo(() => (drafts ? approveItems(drafts, times, skipped, now, out) : []), [drafts, times, skipped, now, out]);
  const batch = useMemo(() => approvalBatch(items), [items]);
  const batchIds = useMemo(() => new Set(batch.map((item) => item.id)), [batch]);
  const laterIds = useMemo(() => new Set(items.slice(batch.length).map((item) => item.id)), [items, batch]);

  /**
   * After a change that may move a row to the other card, where it is drawn again: the keyboard goes to that row's
   * main button (`main`) or to what it needs (`why`), else to the list's heading. Never lost on the page.
   */
  const focusRow = (id: string, what: 'main' | 'why') =>
    window.setTimeout(() => {
      const row = document.querySelector(`[data-approval-row="${CSS.escape(id)}"]`);
      const target = what === 'why' ? document.getElementById(whyId(id)) : row?.querySelector<HTMLElement>('[data-row-main]');
      (target ?? heading.current)?.focus();
    }, 0);
  /**
   * After a row leaves (its own Approve, or Delete): the keyboard goes to the next row's main button, else the one
   * before, else the list's heading. `order` is the rows as drawn before it left.
   */
  const focusAfter = (id: string, order: readonly string[]) =>
    window.setTimeout(() => {
      const place = order.indexOf(id);
      for (const other of [...order.slice(place + 1), ...order.slice(0, Math.max(place, 0)).reverse()]) {
        const main = document.querySelector<HTMLElement>(`[data-approval-row="${CSS.escape(other)}"] [data-row-main]`);
        if (main) return main.focus();
      }
      heading.current?.focus();
    }, 0);
  /** The rows whose "Show all" is open, kept here so a row that moves to the other card stays open. */
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const toggleOpen = (id: string) =>
    setOpenRows((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Approve all, or `only` one row (its own Approve, which also goes for a skipped row: the press names it). */
  const approve = async (only?: ApprovalDraft) => {
    if (busy || checkSchedule || reviewChanged || !drafts) return;
    const at = Date.now();
    setNow(at);
    // What this press sends, and the rows it leaves out for what a network still needs, named in its message.
    const plan = pressPlan(drafts, times, skipped, at, problems, needs, only);
    const ready = approvalBatch(plan.ready, only ? undefined : batchIds);
    const left = plan.left;
    const later = plan.ready.length - ready.length;
    if (ready.length === 0) {
      // The message of the last press, with its Undo, stays: a press with nothing ready must not take that Undo away.
      // A row's own press still answers: the keyboard and a screen reader go to the reason under that row.
      if (undoShowing()) {
        // Its time may have passed since the last tick: drawn again under Needs a change, with what it needs.
        if (only) focusRow(only.id, 'why');
        return;
      }
      if (only) say(oneNotReady(out.has(only.id) ? null : rowProblem(only, times.get(only.id) ?? null, at)), { tone: 'first' });
      else say(nothingReady({ ready: readyRows.length, skipped: skippedReady, needing: needRows.length, out: needRows.filter((one) => out.has(one.draft.id)).length }), { tone: 'first' });
      return;
    }
    // The rows as drawn now: where the keyboard goes once a row's own press takes it away.
    const order = [...readyRows, ...needRows].map((one) => one.draft.id);
    // A read started before this decision cannot confirm its outcome.
    ++loads.current;
    setWaiting(true);
    // The first post scheduled gives the account its time zone, as Schedule does.
    try {
      await ensureZone(account, saved);
    } catch {
      // Not saved now: the next Schedule saves it. The times sent carry their own offset.
    }
    const answer = await scheduleMany(ready);
    setWaiting(false);
    if (answer.kind === 'signed_out' || !theSession().stillSignedInAs(account)) return;
    if (answer.kind === 'unreachable') {
      // Keep the visible review intact. Only another successful read may re-enable scheduling.
      ++loads.current;
      setCheckSchedule(true);
      refreshWorkspace();
      return;
    }
    if (answer.kind === 'refused') {
      say(answer.message, { tone: 'failed' });
      return;
    }
    refreshWorkspace();
    const results = answer.value.results;
    // A draft scheduled before this press (another tab, an assistant after the person's yes) leaves the list too.
    const done = new Set(results.filter((one) => one.outcome !== 'refused').map((one) => one.id));
    const stay = drafts.filter((draft) => !done.has(draft.id));
    setDrafts(stay);
    // The rows the button was in may be gone: the keyboard goes to the list's heading, never to the page's foot.
    if (!stay.length && done.size === total && results.every(one => one.outcome === 'scheduled')) setAllApproved(true);
    // Approve all may leave no row ready, and its button goes with them: the heading. A row's own press: the next row.
    if (!only) window.setTimeout(() => heading.current?.focus(), 0);
    else if (done.has(only.id)) focusAfter(only.id, order);
    else focusRow(only.id, 'why');
    count(Math.max(0, (counted.current ?? total) - done.size));
    if (only && done.has(only.id)) setSkipped((before) => new Set([...before].filter((id) => id !== only.id)));
    setProblems((before) => {
      const next = new Map(before);
      for (const one of results) {
        if (one.outcome === 'refused') next.set(one.id, one.reason);
        else next.delete(one.id);
      }
      return next;
    });
    const made = postsMade(results);
    // Undo only: a second button leaves no room for the words on a phone.
    const anyRefused = results.some((one) => one.outcome === 'refused');
    // A draft already scheduled before the press is no failure: with nothing new made, only a refusal reads as one.
    say([resultWords(results, zone, Date.now()), leftOutWords(left), laterBatchWords(later)].filter(Boolean).join(' '), made.length > 0 ? { undo: () => void undo(made), duration: UNDO_MS } : anyRefused ? { tone: 'failed' } : { tone: 'worked' });
    // Reconcile without adding unreviewed rows to another press of Approve all.
    void load({});
  };

  const undo = async (made: ReturnType<typeof postsMade>) => {
    if (!theSession().stillSignedInAs(account)) return;
    const answer = await cancelMany(made.map((post) => post.id));
    const notice = approvalUndoNotice(made, answer);
    if (!notice || !theSession().stillSignedInAs(account)) return;
    say(notice.message, { tone: notice.tone });
    // A missing reply may follow a completed Undo. Read the lists again before showing where these posts are.
    if (allApprovedNow.current) window.setTimeout(() => heading.current?.focus(), 0);
    setAllApproved(false);
    refreshWorkspace();
    await load({ restore: made.map(post => post.draftId) });
  };

  /** Delete on a row: at once, with the Undo every deleted draft gets (lib/delete-draft.ts). Its Undo reads the list again, so the row comes back. */
  const remove = async (draft: ApprovalDraft) => {
    if (refreshing || deleting) return;
    if (waiting) {
      say(DELETE_WAITS, { tone: 'first' });
      return;
    }
    const order = [...readyRows, ...needRows].map((one) => one.draft.id);
    const back = () => {
      count((counted.current ?? 0) + 1);
      void load({ restore: [draft.id] });
    };
    ++loads.current;
    setDeleting(true);
    try {
      if (!(await deleteWithUndo(draft.id, back))) return;
    } finally {
      setDeleting(false);
    }
    setDrafts((before) => before?.filter((one) => one.id !== draft.id) ?? before);
    count(Math.max(0, (counted.current ?? 1) - 1));
    setProblems((before) => {
      const next = new Map(before);
      next.delete(draft.id);
      return next;
    });
    // The button pressed went with its row: the keyboard goes to the next row.
    focusAfter(draft.id, order);
  };

  const toggleSkip = (id: string) =>
    setSkipped((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Each row's marks, its fix and its group: a row that can go as it is waits under Ready, any other under Needs a change. */
  const shown = useMemo(
    () => (drafts ?? []).map((draft) => ({ draft, ...rowState(draft, { at: times.get(draft.id) ?? null, now, problems, out, accounts }) })),
    [drafts, problems, times, now, accounts, out],
  );
  const readyRows = shown.filter((one) => one.ready);
  const needRows = shown.filter((one) => !one.ready);
  const skippedReady = readyRows.filter((one) => skipped.has(one.draft.id)).length;

  // Only with nothing waiting: the empty screen offers to connect an AI assistant only when none is connected.
  const [connectionRead, setConnectionRead] = useState<{ account: string | null; names: string[] | null; stale: boolean }>();
  const [connectionCheck, setConnectionCheck] = useState(0);
  const assistants = connectionRead?.account === account ? connectionRead.names : undefined;
  const assistantsStale = connectionRead?.account === account && connectionRead.stale;
  const empty = drafts !== undefined && drafts !== null && drafts.length === 0;
  // An arrival must not replace an in-progress idea or writing sample.
  const [editingRequest, setEditingRequest] = useState(false);
  useEffect(() => setEditingRequest(false), [account, empty]);
  const holdRequest = editingRequest && Boolean(assistants?.length);
  // SessionGate remounts this page for a different account. On same-account return,
  // refresh the connection below, but let the writer choose when to show new rows.
  useEffect(() => theSession().onSignedInAgain(() => {
    if (!holdRequest) void load({});
  }), [holdRequest, load]);
  // With no rows under review it is safe to refresh automatically. A nonempty list still waits for an explicit press.
  useEffect(() => {
    if (empty && behind && !holdRequest) void load();
  }, [empty, behind, holdRequest, load]);
  useEffect(() => {
    if (!empty) {
      setConnectionRead(undefined);
      return;
    }
    let live = true;
    let asked = 0;
    const read = async () => {
      const mine = ++asked;
      const answer = await listAssistants();
      if (!live || mine !== asked) return;
      setConnectionRead(before => {
        if (answer.kind === 'ok') return { account, names: answer.value.map(one => one.name), stale: false };
        const names = before?.account === account && before.names?.length ? before.names : null;
        return { account, names, stale: names !== null };
      });
    };
    void read();
    // The assistant can finish connecting while the empty screen is open. Keep the menu's own count refresh
    // for newly saved drafts, but read grants here too. Once drafts arrive, these reads are no longer needed.
    const stop = readOnReturn({ document, window }, () => void read());
    const resumed = theSession().onSignedInAgain(() => void read());
    return () => {
      live = false;
      stop();
      resumed();
    };
  }, [empty, account, connectionCheck]);

  /** `from`: where the keyboard goes back to when the sheet closes; a menu item is gone by then, so its menu's button. */
  const chooseTime = (draft: ApprovalDraft, from?: HTMLElement | null) => {
    // Its reason stays until a time is chosen: opening the sheet changes nothing, so the row does not move.
    opener.current = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setChoosing(draft);
  };

  const approveAll = (where: 'head' | 'foot') => (
    <div className={laterIds.size ? 'flex flex-col gap-1.5' : undefined}>
      {laterIds.size > 0 && (
        <p id={`approval-batch-${where}`} className="text-xs text-ink-secondary">
          Includes the first {batch.length} ready {batch.length === 1 ? 'draft' : 'drafts'} you haven’t skipped. {laterBatchWords(laterIds.size)}
        </p>
      )}
      {/* With nothing ready but skipped rows it stays pressable, quieter, and the press says why. */}
      <Button
        size={where === 'foot' ? 'lg' : 'default'}
        variant={batch.length === 0 ? 'secondary' : 'default'}
        className={where === 'foot' ? 'h-11 w-full' : 'shrink-0 self-end'}
        aria-disabled={busy || checkSchedule || reviewChanged || undefined}
        aria-describedby={laterIds.size ? `approval-batch-${where}` : undefined}
        data-approve-all
        onClick={() => void approve()}
      >
        {waiting ? 'Scheduling…' : approveLabel(batch.length, readyRows.length)}
      </Button>
    </div>
  );

  const rowOf = ({ draft, problem, chips, fix }: (typeof shown)[number]) => (
    <ApprovalRow
      key={draft.id}
      draft={draft}
      accounts={accounts}
      at={times.get(draft.id) ?? null}
      zone={zone}
      now={now}
      skipped={skipped.has(draft.id)}
      problem={problem}
      chips={chips}
      fix={fix}
      needs={needs.get(draft.id) ?? []}
      waiting={busy || checkSchedule || reviewChanged}
      newest={total > 1 && draft.id === drafts?.[0]?.id}
      alone={batch.length === 1 && batch[0]!.id === draft.id}
      laterBatch={laterIds.has(draft.id)}
      onApprove={() => void approve(draft)}
      onRetry={() => void load().then(() => focusRow(draft.id, 'main'))}
      onDelete={() => void remove(draft)}
      onSkip={() => toggleSkip(draft.id)}
      onChooseTime={(from) => chooseTime(draft, from)}
      open={openRows.has(draft.id)}
      onToggle={() => toggleOpen(draft.id)}
    />
  );

  const openScheduled = <Link href="/?view=scheduled" onNavigate={() => searchPosts('')}>Open Scheduled</Link>;
  const words = emptyWords(assistants);
  const hasAssistant = Boolean(assistants?.length);
  return (
    <>
      {checkSchedule && (
        <div role="alert" ref={warning} tabIndex={-1} className="flex w-full max-w-column flex-wrap items-center gap-2 rounded-xl bg-needs-you p-4 text-body">
          <p className="w-full">Builtiz couldn't confirm scheduling. Check Scheduled, then refresh these drafts before trying again.</p>
          <Button asChild variant="outline">{openScheduled}</Button>
        </div>
      )}
      {drafts === undefined ? (
        <Section className="w-full max-w-column" aria-hidden="true">
          <SectionBody>
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-72" />
            <Skeleton className="h-4 w-56" />
          </SectionBody>
        </Section>
      ) : drafts === null ? (
        <Section className="w-full max-w-column">
          <SectionBody>
            <CardMessage tone="problem">
              Builtiz couldn’t load your drafts.{' '}
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </CardMessage>
          </SectionBody>
        </Section>
      ) : drafts.length === 0 ? (
        <Section className="w-full max-w-column" aria-label="Drafts from your AI assistants">
          <div ref={heading} tabIndex={-1} className="focus:outline-hidden" />
          {allApproved ? (
            <EmptyState
              action={
                <Button asChild>
                  {openScheduled}
                </Button>
              }
            >
              <p>You approved every draft. They are in Scheduled.</p>
            </EmptyState>
          ) : (
            <EmptyState
              title={words.title}
              action={
                words.action && !hasAssistant ? (
                  <Button variant={assistants === null ? 'secondary' : 'default'} asChild>
                    <Link href={words.action.href}>{words.action.label}</Link>
                  </Button>
                ) : hasAssistant ? (
                  <Button variant="outline" disabled={busy} onClick={() => void refresh()}>
                    <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : undefined} />
                    {refreshing ? 'Refreshing drafts…' : 'Refresh drafts'}
                  </Button>
                ) : undefined
              }
            >
              <p role="status" className="max-w-card text-balance empty:sr-only">{words.line}</p>
              {assistantsStale ? (
                <div role="status" className="flex flex-wrap items-center justify-center gap-2 text-body">
                  <p>Builtiz couldn't check your AI assistants. The connections shown may have changed.</p>
                  <Button variant="outline" size="sm" onClick={() => setConnectionCheck(n => n + 1)}>Check connections</Button>
                </div>
              ) : null}
              {hasAssistant ? (
                <div key={account} className="w-full min-w-0" onChangeCapture={() => setEditingRequest(true)}>
                  {behind && holdRequest && (
                    <div role="status" className="mb-3 flex flex-wrap items-center justify-center gap-2 text-body">
                      <p>A draft is ready. Copy your request before leaving this screen.</p>
                      <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void refresh()}>Review drafts</Button>
                    </div>
                  )}
                  <AssistantDraftRequest place="approvals" noSocialAccounts={accounts !== null && !accounts.some(account => account.state !== 'disconnected')} />
                </div>
              ) : null}
            </EmptyState>
          )}
        </Section>
      ) : (
        <section aria-label="Drafts from your AI assistants" className="flex w-full max-w-column flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-body text-ink-secondary">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              <p>{zoneSentence(zone)}</p>
              {readyRows.length > 0 && needRows[0]?.draft.id === drafts[0]?.id && (
                <button type="button" className="inline-flex items-center font-medium text-foreground underline underline-offset-2 pointer-coarse:min-h-11"
                  onClick={() => {
                    const target = document.getElementById(`approval-${drafts[0]!.id}`);
                    target?.focus({ preventScroll: true });
                    target?.scrollIntoView({ block: 'center' });
                  }}>Jump to newest draft</button>
              )}
            </div>
            <Button variant="outline" size="sm" className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={() => void refresh()}>
              <RefreshCw aria-hidden="true" className={refreshing ? 'motion-safe:animate-spin' : undefined} />
              Refresh drafts
            </Button>
          </div>
          <p role="status" className={behind || reviewChanged ? 'rounded-lg bg-secondary px-3 py-2 text-body font-medium' : 'sr-only'} data-list-behind={behind || reviewChanged || undefined}>
            {refreshing ? 'Refreshing drafts…' : reviewChanged ? 'Refresh drafts to check for changes before approving more.' : behind && menuCount !== null ? changedListWords(menuCount, total) : ''}
          </p>
          {/* Ready first: what one press of Approve all sends is this card, less the rows skipped. */}
          {readyRows.length > 0 ? (
            <Section aria-labelledby="approvals-ready" data-group="ready">
              {/* On a wide window its header stays in view while the rows scroll, so Approve all is always in reach. */}
              <SectionHeader
                ref={heading}
                tabIndex={-1}
                titleId="approvals-ready"
                className="rounded-t-2xl bg-card focus:outline-hidden sm:sticky sm:top-0 sm:z-10 sm:px-[26px]"
                title={
                  <>
                    {READY_HEADING} <span className="font-normal text-ink-secondary">· {readyRows.length}{skippedReady > 0 ? `, ${skippedReady} skipped` : ''}</span>
                  </>
                }
              >
                {/* On a wide window the one main button sits on this card; on a phone, at the foot of the screen. */}
                <div className="max-sm:hidden">{approveAll('head')}</div>
              </SectionHeader>
              {/* Keep keyboard focus clear of the sticky header. */}
              <ul className="flex flex-col divide-y px-4 sm:px-[26px] sm:[&_:is(a,button,[tabindex])]:scroll-mt-[calc(var(--spacing-pane-header)+0.5rem)]" aria-label="Ready to approve" data-approval-list>
                {readyRows.map(rowOf)}
              </ul>
            </Section>
          ) : null}
          {needRows.length > 0 ? (
            <Section aria-labelledby="approvals-needs" data-group="needs">
              <SectionHeader
                ref={readyRows.length === 0 ? heading : undefined}
                tabIndex={-1}
                titleId="approvals-needs"
                className="rounded-t-2xl bg-rail sm:px-[26px]"
                title={
                  <>
                    {NEEDS_HEADING} <span className="font-normal text-ink-secondary">· {needRows.length}</span>
                  </>
                }
              />
              {accounts === null && needRows.some(({ fix }) => fix === 'retry') ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-body sm:px-[26px]">
                  <p role="status">Builtiz couldn't load your social accounts. Try again before approving drafts.</p>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void load().then(() => window.setTimeout(() => heading.current?.focus(), 0))}>
                    Try again
                  </Button>
                </div>
              ) : null}
              <ul className="flex flex-col divide-y px-4 sm:px-[26px]" aria-label="Drafts that need a change" data-approval-list>
                {needRows.map(rowOf)}
              </ul>
            </Section>
          ) : null}
          {total > drafts.length ? <p className="px-1 text-body text-ink-secondary">{moreWords(total - drafts.length)}</p> : null}
          {/* At the foot of the screen on a phone, in reach of a thumb. `data-compose-bar`: messages rise above it, and the keyboard's focus is scrolled into view above it. */}
          {readyRows.length > 0 ? (
            <div data-compose-bar data-approve-bar className="sticky bottom-0 z-10 -mx-3 -mb-3 border-t bg-card shadow-bar px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden">
              {approveAll('foot')}
            </div>
          ) : null}
        </section>
      )}
      {/* Its code loads when a time is first chosen, not with the page. */}
      {choosing ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setChoosing(null))}
          mode={choosing && times.get(choosing.id) ? 'change_time' : 'choose_time'}
          zone={zone}
          {...(choosing && times.get(choosing.id) ? { current: times.get(choosing.id)! } : {})}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A row given its time may have moved to Ready, drawn again there: the keyboard goes to its new button.
            if (opener.current?.isConnected) opener.current.focus();
            else if (choosing) focusRow(choosing.id, 'main');
          }}
          onConfirm={async (at) => {
            if (choosing) {
              setChosenTimes((before) => new Map(before).set(choosing.id, at));
              setProblems((before) => {
                const next = new Map(before);
                next.delete(choosing.id);
                return next;
              });
            }
            return null;
          }}
        />
      ) : null}
    </>
  );
}

/** The id of the line under a row that says why it cannot go: a press that changes nothing moves the keyboard there. */
const whyId = (id: string) => `why-${id}`;

/** Loaded with the first "Show all", never with the page. */
const ApprovalPreviews = dynamic(() => import('@/components/approval-previews').then((one) => one.ApprovalPreviews), { ssr: false });

/**
 * A video's first frame. Nothing of the file is asked for until its row is near the screen: a list of 100 rows must
 * not start reading every video on opening.
 */
function VideoFrame({ url }: { url: string }) {
  const frame = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = frame.current;
    if (!element || near) return;
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setNear(true), { rootMargin: '300px' });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [near]);
  return <video ref={frame} src={near ? url : undefined} muted playsInline preload="metadata" aria-hidden="true" draggable={false} className="pointer-events-none size-full object-cover" />;
}

type ApprovalFile = AttachedMedia | { id: string; url: string; description: string; kind?: undefined };

/** A failed thumbnail must not hide the saved description or make the original file unreachable. */
function ApprovalAttachment({ file, place, open }: { file: ApprovalFile; place: number; open: boolean }) {
  const [failed, setFailed] = useState(false);
  const video = file.kind === 'video';
  const label = `Open ${video ? 'video' : 'image'} ${place}`;
  return (
    <li className={open ? 'flex min-w-0 items-center gap-3 text-body' : ''} data-kind={file.kind ?? 'image'}>
      <div
        className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-secondary ${open ? 'size-16' : 'size-11'}`}
        onErrorCapture={() => setFailed(true)}
        aria-hidden="true"
      >
        {failed ? (
          <ImageOff className="size-5 text-ink-secondary" />
        ) : video && !file.smallUrl ? (
          <VideoFrame url={file.url} />
        ) : (
          <img src={(file.kind !== undefined && file.smallUrl) || file.url} alt="" loading="lazy" decoding="async"
            className={`size-full ${open ? 'object-contain' : 'object-cover'}`} />
        )}
        {open && video && typeof file.durationMs === 'number' ? (
          <span className="pointer-events-none absolute top-0.5 left-0.5 rounded-sm bg-foreground/80 px-0.5 text-xs leading-4 text-card tabular-nums">
            {videoLength(file.durationMs)}
          </span>
        ) : null}
        {video && !failed ? (
          <span className="pointer-events-none absolute right-0.5 bottom-0.5 flex size-4 items-center justify-center rounded-full bg-foreground/80 text-card">
            <Play className="size-2.5 fill-current" />
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="flex min-w-0 flex-col gap-0.5">
          <a href={file.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center self-start font-medium text-link underline pointer-coarse:min-h-11">{label}</a>
          {failed && <span className="text-xs text-ink-secondary">Preview unavailable</span>}
          {file.description.trim() || !video ? (
            <span className="text-ink-secondary [overflow-wrap:anywhere]">{file.description.trim() || 'No image description'}</span>
          ) : null}
        </div>
      ) : (
        <span className="sr-only">{fileName(file, place)}{failed ? '. Preview unavailable' : ''}</span>
      )}
    </li>
  );
}

/**
 * One draft: its networks' marks and time, its title, two lines of its words, its files, and one button. A row that
 * can go has Approve; a row that cannot has the press that fixes it (Edit, Choose time, Change time) and a chip per
 * thing it needs. "Show all" opens every word, each network's own words, YouTube's choices, what each need says and
 * each network's preview. The rest of the row's actions are in its "…" menu.
 */
function ApprovalRow({
  draft,
  newest,
  accounts,
  at,
  zone,
  now,
  skipped,
  problem,
  chips,
  fix,
  needs,
  waiting,
  onApprove,
  onRetry,
  onDelete,
  onSkip,
  onChooseTime,
  open,
  onToggle,
  alone,
  laterBatch,
}: {
  draft: ApprovalDraft;
  newest: boolean;
  accounts: SocialAccount[] | null;
  at: number | null;
  zone: string;
  now: number;
  skipped: boolean;
  problem: string | null;
  chips: readonly RowChip[];
  fix: ReturnType<typeof rowFix>;
  /** What each chosen network still needs before this can post, in whole sentences. */
  needs: readonly string[];
  waiting: boolean;
  onApprove: () => void;
  onRetry: () => void;
  onDelete: () => void;
  onSkip: () => void;
  onChooseTime: (from?: HTMLElement | null) => void;
  /** "Show all" is open: kept by the screen, so a row that moves to the other card stays open. */
  open: boolean;
  onToggle: () => void;
  /** The only row Approve all sends: the card's button is its Approve, so the row has none of its own. */
  alone: boolean;
  /** This ready row stays for a later press of the group button. */
  laterBatch: boolean;
}) {
  const more = useRef<HTMLButtonElement>(null);
  // In the order the draft chose them.
  const chosen = approvalAccounts(draft, accounts) ?? [];
  const name = draftName(draft);
  const youtube = shownChoices(draft, accounts).youtube;
  const hint = ownWordsHint(draft, accounts);
  // From an API older than this web app: its files without their kind, drawn as images, as before.
  const files: ApprovalFile[] = draft.media ?? draft.images ?? [];
  const timeLabel = at !== null ? 'Change time' : 'Choose time';
  const details = `details-${draft.id}`;
  // A refusal with no chip of its own (Builtiz's answer at the last press) is said in its sentence, always.
  // A failed list has one shared explanation and retry above the affected drafts. A single missing account stays on its row.
  const sharedRetry = fix === 'retry' && accounts === null;
  const said = !sharedRetry && problem && !chips.some((chip) => chip.sentence === problem) ? problem : null;
  const createdId = useId();
  const editLabel = problem === NO_ACCOUNT ? 'Choose account' : 'Edit';
  const main = alone || sharedRetry ? null : fix === null ? (
      <Button data-row-main variant="outline" className="pointer-coarse:h-11" aria-disabled={waiting || undefined} onClick={onApprove} aria-describedby={createdId} aria-label={`Approve & schedule: ${name}`}>
        Approve & schedule
      </Button>
    ) : fix === 'retry' ? (
      <Button data-row-main variant="secondary" className="pointer-coarse:h-11" disabled={waiting} onClick={onRetry} aria-label={`Try again: ${name}`} aria-describedby={whyId(draft.id)}>
        Try again
      </Button>
    ) : fix === 'edit' ? (
      <Button variant="secondary" className="pointer-coarse:h-11" asChild>
        <Link data-row-main aria-describedby={createdId} href={approvalEditHref(draft.id, problem === NO_ACCOUNT)} aria-label={`${editLabel}: ${name}`}>
          {editLabel}
        </Link>
      </Button>
    ) : (
      <Button data-row-main variant="secondary" className="pointer-coarse:h-11" onClick={() => onChooseTime()} aria-describedby={createdId} aria-label={`${timeLabel}: ${name}`}>
        {timeLabel}
      </Button>
    );
  const chosenNetworks = new Set(chosen.map((account) => account.network));
  const unassigned = draft.socialAccountIds.length === 0;
  const versions = Object.entries(draft.versions).filter(([network]) => unassigned || accounts === null || chosenNetworks.has(network as SocialNetwork));
  const created = activityDate(draft.createdAt, zone);
  const timeWords = at !== null ? rowWords(at, zone, now) : 'Set posting time';
  return (
    <li id={`approval-${draft.id}`} tabIndex={-1} aria-label={name} aria-describedby={createdId}
      className="flex scroll-mt-24 flex-col gap-1.5 py-3.5 focus:-mx-2 focus:rounded-lg focus:bg-scheduled/40 focus:px-2 focus:outline-offset-2" data-approval-row={draft.id}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-body">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p className="font-semibold [overflow-wrap:anywhere]">From {draft.writtenBy}</p>
            {newest && created && <span className="rounded-full bg-scheduled px-2 py-0.5 text-xs font-semibold text-scheduled-foreground">Newest</span>}
          </div>
          <p id={createdId} className="inline-flex items-center gap-1.5 text-xs text-ink-secondary tabular-nums">
            <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
            {created ? <span>Created <time dateTime={draft.createdAt}>{created}</time></span> : 'Creation time unavailable'}
          </p>
        </div>
        {skipped ? <Badge variant="secondary">Skipped</Badge> : laterBatch ? <Badge variant="secondary">Later batch</Badge> : null}
      </div>
      {draft.title ? <p className={`text-body font-semibold [overflow-wrap:anywhere] ${open ? '' : 'line-clamp-2'}`}>{draft.title}</p> : null}
      {/* Two lines, then "Show all": every word that will post is one press away. */}
      {draft.text.trim() ? <p className={`text-lead whitespace-pre-wrap [overflow-wrap:anywhere] ${open ? '' : 'line-clamp-2'}`}>{draft.text}</p> : null}
      {!open && versions.length > 0 && (
        <ul aria-label="Tailored words" className="grid gap-1.5">
          {versions.map(([network, words]) => (
            <li key={network} className="rounded-md bg-secondary px-2.5 py-2">
              <p className="text-xs font-semibold text-ink-secondary">{RULES[network as SocialNetwork].name} version</p>
              <p className="line-clamp-2 whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{words}</p>
            </li>
          ))}
        </ul>
      )}
      {/* Its files, in the order they post, always in view: a video is its first frame with a play mark, and its length once open. */}
      {files.length > 0 ? (
        <ul aria-label={filesLabel(files)} className={open ? 'flex flex-col gap-2' : 'flex flex-wrap gap-1.5'}>
          {files.map((file, place) => (
            <ApprovalAttachment key={file.id} file={file} place={place + 1} open={open} />
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 ${chosen.length ? 'basis-56' : 'basis-24'}`}>
          {chosen.length > 0 ? (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {chosen.map((account) => (
                <span key={account.id} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg bg-secondary px-2 py-1">
                  <NetworkIcon network={account.network} className="size-4 shrink-0" />
                  <span className="min-w-0 text-xs text-ink-secondary [overflow-wrap:anywhere]">
                    <span className="font-semibold text-foreground">{shownName(account)}</span> · {RULES[account.network].name}
                  </span>
                </span>
              ))}
            </span>
          ) : null}
          {/* The time is its own button, named by the time it shows: changing it is the most common change. */}
          {fix !== 'choose_time' ? (
            <button
              type="button"
              onClick={() => onChooseTime()}
              aria-describedby={createdId}
              className="rounded-sm text-left text-body text-ink-secondary underline decoration-dotted underline-offset-4 hover:text-foreground pointer-coarse:min-h-11"
            >
              {at !== null && <span aria-hidden="true">Schedule for </span>}
              {timeWords}
              <span className="sr-only">{`${at !== null ? ', change time' : ''} for ${name}`}</span>
            </button>
          ) : null}
          {chosen.some((account) => account.state !== 'connected') ? <Badge variant="needs-you">Needs reconnecting</Badge> : null}
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {main}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={more} variant="outline" size="icon" className="pointer-coarse:size-11" aria-label={`More for ${name}`} aria-describedby={createdId}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {fix !== 'edit' || problem === NO_ACCOUNT ? (
                <DropdownMenuItem asChild>
                  <Link href={approvalEditHref(draft.id)}>Edit</Link>
                </DropdownMenuItem>
              ) : null}
              {fix !== 'choose_time' && fix !== 'change_time' ? <DropdownMenuItem onSelect={() => onChooseTime(more.current)}>{timeLabel}</DropdownMenuItem> : null}
              <DropdownMenuItem onSelect={onSkip}>{skipped ? 'Include' : 'Skip'}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" disabled={waiting} onSelect={onDelete}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {chips.length > 0 ? (
          <ul id={said ? undefined : whyId(draft.id)} tabIndex={-1} className="flex flex-wrap gap-1.5" aria-label={`What it needs: ${name}`} data-row-chips>
            {chips.map((chip) => (
              <li key={chip.network ?? chip.tag}>
                <Badge variant="needs-you" className="h-auto min-h-[22px] gap-1.5 whitespace-normal">
                  {chip.network ? <NetworkIcon network={chip.network} className="size-3" /> : null}
                  <span aria-hidden="true">{chip.tag}</span>
                  <span className="sr-only">{chip.sentence}</span>
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
        {said ? (
          <p id={whyId(draft.id)} tabIndex={-1} className="text-body text-not-posted-foreground">
            {said}
          </p>
        ) : null}
        {/* Keep Show all next to the issues it explains, even on a narrow screen. */}
        {!open && hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        {!open && youtube ? <span className="text-xs text-muted-foreground">{"YouTube's choices"}</span> : null}
        <button
          type="button"
          // Its words say open or closed ("Show all", "Show less"), so no expanded state is said a second time.
          aria-controls={open ? details : undefined}
          aria-label={`${open ? 'Show less' : 'Show all'}: ${name}`}
          onClick={onToggle}
          className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-foreground underline underline-offset-2 hover:decoration-2 pointer-coarse:min-h-11"
        >
          {open ? 'Show less' : 'Show all'}
          <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {open ? (
        <div id={details} className="flex flex-col gap-2">
          {versions.map(([network, words]) => (
            <div key={network} className="flex flex-col gap-0.5 rounded-md bg-secondary px-2.5 py-2">
              <p className="text-xs font-semibold text-ink-secondary">{RULES[network as SocialNetwork].name} {unassigned ? 'version' : 'posts these words instead'}</p>
              <p className="text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{words}</p>
            </div>
          ))}
          {/* YouTube's own choices, only when the draft posts to a YouTube account: Approve all posts them too. */}
          {youtube ? (
            <div className="flex flex-col gap-0.5 rounded-md bg-secondary px-2.5 py-2">
              <p className="text-xs font-semibold text-ink-secondary">On YouTube</p>
              <p className="text-body [overflow-wrap:anywhere]">Title: {youtube.videoTitle?.trim() || 'not chosen yet'}</p>
              <p className="text-body">Who can watch: {WHO_CAN_WATCH.find((one) => one.value === youtube.visibility)?.label ?? 'not chosen yet'}</p>
              <p className="text-body">Made for kids: {youtube.madeForKids === undefined ? 'not answered yet' : youtube.madeForKids ? 'yes' : 'no'}</p>
              {youtube.madeWithAi ? <p className="text-body">Made with AI: yes</p> : null}
            </div>
          ) : null}
          {needs.length > 0 && fix !== 'retry' ? (
            <div className="flex flex-col gap-0.5 text-body text-needs-you-foreground" data-row-needs>
              <ul className="flex flex-col gap-0.5">
                {needs.map((need) => (
                  <li key={need}>{need}</li>
                ))}
              </ul>
              <p>{needsNext(needs)}</p>
            </div>
          ) : null}
          <ApprovalPreviews draft={draft} chosen={chosen} label={`Preview: ${name}`} {...(youtube?.videoTitle ? { videoTitle: youtube.videoTitle } : {})} />
        </div>
      ) : null}
    </li>
  );
}
