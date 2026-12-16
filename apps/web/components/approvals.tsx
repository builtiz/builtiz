'use client';

import { RULES } from '@builtiz/connectors/rules';
import type { ApprovalDraft, AttachedMedia, SocialAccount, SocialNetwork } from '@builtiz/contracts';
import { Play } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import { NetworkIcon } from '@/components/network-mark';
import { ScheduleSheet } from '@/components/schedule-sheet-lazy';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { CardMessage } from '@/components/sign-in/pieces';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  approveItems,
  approveLabel,
  cancelMany,
  fileName,
  filesLabel,
  leftOutWords,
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
  postsBack,
  rowProblem,
  scheduleMany,
  startingAt,
  undoneWords,
} from '@/lib/approvals';
import { deleteWithUndo } from '@/lib/delete-draft';
import { approvalsCounted, useDrafts } from '@/lib/drafts-store';
import { rowWords, zoneSentence } from '@/lib/schedule-times';
import { theSession } from '@/lib/session-store';
import { shownName } from '@/lib/shown-name';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { ensureZone, useTimeZone } from '@/lib/time-zone';
import { say, undoShowing } from '@/lib/toasts';
import { WHO_CAN_WATCH } from '@/components/youtube-fields';

const UNREACHABLE = 'Builtiz did not answer. Some posts may be scheduled. Check Scheduled before you try again.';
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
  const [times, setTimes] = useState<Map<string, number | null>>(new Map());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<Map<string, string>>(new Map());
  const [choosing, setChoosing] = useState<ApprovalDraft | null>(null);
  const [waiting, setWaiting] = useState(false);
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
  const load = useCallback(async () => {
    const mine = ++loads.current;
    const [list, social] = await Promise.all([
      listApprovals(),
      listSocialAccounts()
        .then((answer) => answer.accounts)
        .catch(() => null),
    ]);
    if (mine !== loads.current) return;
    if (list.kind !== 'ok') {
      if (list.kind !== 'signed_out') setDrafts(null);
      return;
    }
    const at = Date.now();
    setNow(at);
    setDrafts(list.value.drafts);
    count(list.value.total);
    setAccounts(social);
    // A time the person already chose here (in this tab, before Edit) is kept; a new draft starts at the time its
    // assistant proposed.
    const kept = keptRead.current ? null : readKept(tabStorage(), account);
    keptRead.current = true;
    setTimes((before) => {
      const chosen = kept ? new Map(kept.times) : before;
      return new Map(list.value.drafts.map((draft) => [draft.id, chosen.has(draft.id) ? (chosen.get(draft.id) ?? null) : startingAt(draft, at)]));
    });
    if (kept) setSkipped(new Set(kept.skipped));
  }, [account, count]);
  useEffect(() => void load(), [load]);
  // The menu's count moved without this screen (drafts an assistant wrote meanwhile, read when the person came back,
  // or one scheduled in another tab): the screen says so and offers the newest list. It never swaps the rows by
  // itself: Approve all sends only rows, and revisions, the person has had in front of them.
  const behind = drafts != null && listBehind(menuCount, total);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // The clock moves on: a time that passes while the screen is open is caught before the press.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Kept for the tab, so leaving to Edit and coming back loses nothing. Only rows still waiting are kept.
  useEffect(() => {
    if (!drafts || !keptRead.current) return;
    const ids = new Set(drafts.map((draft) => draft.id));
    writeKept(tabStorage(), account, { times: [...times].filter(([id]) => ids.has(id)), skipped: [...skipped].filter((id) => ids.has(id)) });
  }, [drafts, times, skipped, account]);

  /** What each row's networks still need before it can post (the composer's own check): such a row is left out. */
  const needs = useMemo(() => new Map((drafts ?? []).map((draft) => [draft.id, rowNeeds(draft, accounts)])), [drafts, accounts]);
  const out = useMemo(() => rowsOut(problems, needs), [problems, needs]);
  const items = useMemo(() => (drafts ? approveItems(drafts, times, skipped, now, out) : []), [drafts, times, skipped, now, out]);

  /** Approve all, or `only` one row (its own Approve, which also goes for a skipped row: the press names it). */
  const approve = async (only?: ApprovalDraft) => {
    if (waiting || !drafts) return;
    const at = Date.now();
    setNow(at);
    // What this press sends, and the rows it leaves out for what a network still needs, named in its message.
    const { ready, left } = pressPlan(drafts, times, skipped, at, problems, needs, only);
    if (ready.length === 0) {
      // The message of the last press, with its Undo, stays: a press with nothing ready must not take that Undo away.
      // A row's own press still answers: the keyboard and a screen reader go to the reason under that row.
      if (undoShowing()) {
        if (only) document.getElementById(whyId(only.id))?.focus();
        return;
      }
      if (only) say(oneNotReady(out.has(only.id) ? null : rowProblem(only, times.get(only.id) ?? null, at)), { tone: 'first' });
      else say(nothingReady(drafts.length, drafts.filter((draft) => skipped.has(draft.id)).length, drafts.filter((draft) => out.has(draft.id) && !skipped.has(draft.id)).length), { tone: 'first' });
      return;
    }
    setWaiting(true);
    // The first post scheduled gives the account its time zone, as Schedule does.
    try {
      await ensureZone(account, saved);
    } catch {
      // Not saved now: the next Schedule saves it. The times sent carry their own offset.
    }
    const answer = await scheduleMany(ready);
    setWaiting(false);
    if (answer.kind === 'signed_out') return;
    if (answer.kind !== 'ok') {
      say(answer.kind === 'refused' ? answer.message : UNREACHABLE, {
        tone: 'failed',
      });
      return;
    }
    const results = answer.value.results;
    // A draft scheduled before this press (another tab, an assistant after the person's yes) leaves the list too.
    const done = new Set(results.filter((one) => one.outcome !== 'refused').map((one) => one.id));
    const stay = drafts.filter((draft) => !done.has(draft.id));
    setDrafts(stay);
    // The rows the button was in may be gone: the keyboard goes to the list's heading, never to the page's foot.
    if (stay.length === 0) setAllApproved(true);
    if (stay.length === 0 || (only && done.has(only.id))) window.setTimeout(() => heading.current?.focus(), 0);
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
    say([resultWords(results, zone, Date.now()), leftOutWords(left)].filter(Boolean).join(' '), made.length > 0 ? { undo: () => void undo(made), duration: UNDO_MS } : anyRefused ? { tone: 'failed' } : { tone: 'worked' });
    // The rows still waiting come back with their newest revision, and any beyond the first 100 appear.
    void load();
  };

  const undo = async (made: ReturnType<typeof postsMade>) => {
    const answer = await cancelMany(made.map((post) => post.id));
    if (answer.kind === 'ok') {
      const { canceled, kept, stillScheduled } = postsBack(made, answer.value);
      say(undoneWords(canceled, kept, stillScheduled), { tone: 'worked' });
      // The link the keyboard may be on goes with the empty screen: the keyboard goes to the list's heading.
      if (allApprovedNow.current) window.setTimeout(() => heading.current?.focus(), 0);
      setAllApproved(false);
      await load();
    } else if (answer.kind !== 'signed_out') {
      say(answer.kind === 'refused' ? answer.message : "Builtiz couldn't undo this. Your posts are still scheduled. Open Scheduled to unschedule them.", { tone: 'failed' });
    }
  };

  /** Delete on a row: at once, with the Undo every deleted draft gets (lib/delete-draft.ts). Its Undo reads the list again, so the row comes back. */
  const remove = async (draft: ApprovalDraft) => {
    if (waiting) return;
    const back = () => {
      count((counted.current ?? 0) + 1);
      void load();
    };
    if (!(await deleteWithUndo(draft.id, back))) return;
    setDrafts((before) => before?.filter((one) => one.id !== draft.id) ?? before);
    count(Math.max(0, (counted.current ?? 1) - 1));
    setProblems((before) => {
      const next = new Map(before);
      next.delete(draft.id);
      return next;
    });
    // The button pressed went with its row: the keyboard goes to the list's heading.
    window.setTimeout(() => heading.current?.focus(), 0);
  };

  const toggleSkip = (id: string) =>
    setSkipped((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <Section className="w-full max-w-column" aria-label="Drafts from your AI assistants">
        <div ref={heading} tabIndex={-1} className="outline-none">
          <SectionHeader title="Drafts from your AI assistants">
            {drafts && drafts.length > 0 ? <span className="text-body text-ink-secondary">{total === 1 ? '1 waits' : `${total} wait`}</span> : null}
          </SectionHeader>
        </div>
        {drafts === undefined ? (
          <SectionBody aria-hidden="true">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-72" />
            <Skeleton className="h-4 w-56" />
          </SectionBody>
        ) : drafts === null ? (
          <SectionBody>
            <CardMessage tone="problem">
              Builtiz couldn't load the drafts that wait for you. Nothing was changed.{' '}
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </CardMessage>
          </SectionBody>
        ) : drafts.length === 0 && allApproved ? (
          <EmptyState
            action={
              <Button variant="secondary" asChild>
                <Link href="/?view=scheduled">Open Scheduled</Link>
              </Button>
            }
          >
            <p>You approved every draft. They are in Scheduled.</p>
          </EmptyState>
        ) : drafts.length === 0 ? (
          <EmptyState
            title="Nothing waits for your approval"
            action={
              <Button variant="secondary" asChild>
                <Link href="/settings">Connect an AI assistant</Link>
              </Button>
            }
          >
            <p>When an AI assistant writes drafts for you, they appear here. You approve them all with one press.</p>
          </EmptyState>
        ) : (
          <>
            {behind ? (
              <p role="status" className="flex flex-wrap items-center gap-2 px-4 pt-3 text-body sm:px-[26px]" data-list-behind>
                The drafts that wait have changed since this list was read.
                <Button variant="outline" size="sm" onClick={() => void load()}>
                  Show the newest list
                </Button>
              </p>
            ) : null}
            <p className="px-4 pt-3 text-body text-ink-secondary sm:px-[26px]">{zoneSentence(zone)}</p>
            <ul className="flex flex-col divide-y px-4 sm:px-[26px]" aria-label="Drafts that wait for your approval">
              {drafts.map((draft) => (
                <ApprovalRow
                  key={draft.id}
                  draft={draft}
                  accounts={accounts}
                  at={times.get(draft.id) ?? null}
                  zone={zone}
                  now={now}
                  skipped={skipped.has(draft.id)}
                  problem={problems.get(draft.id) ?? rowProblem(draft, times.get(draft.id) ?? null, now)}
                  needs={needs.get(draft.id) ?? []}
                  waiting={waiting}
                  onApprove={() => void approve(draft)}
                  onDelete={() => void remove(draft)}
                  onSkip={() => toggleSkip(draft.id)}
                  onChooseTime={() => {
                    setProblems((before) => {
                      const next = new Map(before);
                      next.delete(draft.id);
                      return next;
                    });
                    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    setChoosing(draft);
                  }}
                />
              ))}
            </ul>
            {total > drafts.length ? <p className="px-4 pb-2 text-body text-ink-secondary sm:px-[26px]">{moreWords(total - drafts.length)}</p> : null}
            {/* At the foot of the screen on a phone, in reach of a thumb; under the list on a wide window. */}
            {/* `data-compose-bar`: messages rise above it, and the keyboard's focus is scrolled into view above it. */}
            <div
              data-compose-bar
              data-approve-bar
              className="sticky bottom-0 z-10 flex flex-col gap-1.5 rounded-b-2xl border-t bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-[26px]"
            >
              {/* With nothing ready it stays pressable, quieter, and the press says why. */}
              <Button
                size="lg"
                variant={items.length === 0 ? 'secondary' : 'default'}
                className="h-11 w-full sm:w-auto sm:self-end"
                aria-disabled={waiting || undefined}
                onClick={() => void approve()}
              >
                {waiting ? 'Scheduling…' : approveLabel(items.length, drafts.length)}
              </Button>
            </div>
          </>
        )}
      </Section>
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
            if (opener.current?.isConnected) opener.current.focus();
          }}
          onConfirm={async (at) => {
            if (choosing) {
              setTimes((before) => new Map(before).set(choosing.id, at));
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

function ApprovalRow({
  draft,
  accounts,
  at,
  zone,
  now,
  skipped,
  problem,
  needs,
  waiting,
  onApprove,
  onDelete,
  onSkip,
  onChooseTime,
}: {
  draft: ApprovalDraft;
  accounts: SocialAccount[] | null;
  at: number | null;
  zone: string;
  now: number;
  skipped: boolean;
  problem: string | null;
  /** What each chosen network still needs before this can post: with any, no press sends the row. */
  needs: readonly string[];
  waiting: boolean;
  onApprove: () => void;
  onDelete: () => void;
  onSkip: () => void;
  onChooseTime: () => void;
}) {
  // In the order the draft chose them.
  const chosen = draft.socialAccountIds.flatMap((id) => (accounts ?? []).filter((account) => account.id === id));
  const heading = draft.title || draft.excerpt || 'Untitled draft';
  const youtube = shownChoices(draft, accounts).youtube;
  // From an API older than this web app: its files without their kind, drawn as images, as before.
  const files: Array<AttachedMedia | { id: string; url: string; description: string; kind?: undefined }> = draft.media ?? draft.images ?? [];
  return (
    <li className="flex flex-col gap-1.5 py-3.5">
      {/* A skipped row dims only its words: the line that says so and its buttons stay full strength. */}
      <div className={`flex flex-col gap-1.5 ${skipped ? 'opacity-60' : ''}`}>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">From {draft.writtenBy}</p>
        {draft.title ? <p className="line-clamp-2 text-body font-semibold [overflow-wrap:anywhere]">{draft.title}</p> : null}
        {/* Every word that will post, never a cut: Approve all posts exactly what is shown here. */}
        {draft.text.trim() ? <p className="text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.text}</p> : null}
        {Object.entries(draft.versions).map(([network, words]) => (
          <div key={network} className="flex flex-col gap-0.5 rounded-md bg-secondary px-2.5 py-2">
            <p className="text-xs font-semibold text-ink-secondary">{RULES[network as SocialNetwork].name} posts these words instead</p>
            <p className="text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{words}</p>
          </div>
        ))}
        {/* YouTube's own choices, only when the draft posts to a YouTube account: Approve all posts them too, so no title, viewer choice or answer the person never read is approved. */}
        {youtube ? (
          <div className="flex flex-col gap-0.5 rounded-md bg-secondary px-2.5 py-2">
            <p className="text-xs font-semibold text-ink-secondary">On YouTube</p>
            <p className="text-body [overflow-wrap:anywhere]">Title: {youtube.videoTitle?.trim() || 'not chosen yet'}</p>
            <p className="text-body">Who can watch: {WHO_CAN_WATCH.find((one) => one.value === youtube.visibility)?.label ?? 'not chosen yet'}</p>
            <p className="text-body">Made for kids: {youtube.madeForKids === undefined ? 'not answered yet' : youtube.madeForKids ? 'yes' : 'no'}</p>
            {youtube.madeWithAi ? <p className="text-body">Made with AI: yes</p> : null}
          </div>
        ) : null}
        {/* Its files, in the order they post: Approve all posts them too, so they are shown, each named by its description. A video is its first frame with its length and a play mark, never a picture. */}
        {files.length > 0 ? (
          <ul aria-label={filesLabel(files)} className="flex flex-wrap gap-1.5">
            {files.map((file, at) => (
              <li key={file.id} className="group/tile relative size-16 overflow-hidden rounded-md border border-border bg-secondary" data-kind={file.kind ?? 'image'}>
                {file.kind === 'video' && !file.smallUrl ? (
                  // A video with no kept first frame: the frame is read from the file itself, once its row is near.
                  <VideoFrame url={file.url} />
                ) : (
                  // The small copy where there is one (a video's is its first frame), else the stored image.
                  // eslint-disable-next-line @next/next/no-img-element -- the person's own file, read through the app's address
                  <img src={(file.kind !== undefined && file.smallUrl) || file.url} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                )}
                {file.kind === 'video' && typeof file.durationMs === 'number' ? (
                  <span aria-hidden="true" className="pointer-events-none absolute top-1 left-1 rounded-md bg-foreground/80 px-1 text-xs leading-5 text-card tabular-nums">
                    {videoLength(file.durationMs)}
                  </span>
                ) : null}
                {file.kind === 'video' ? (
                  <span aria-hidden="true" className="pointer-events-none absolute right-1 bottom-1 flex size-5 items-center justify-center rounded-full bg-foreground/80 text-card">
                    <Play className="size-3 fill-current" />
                  </span>
                ) : null}
                <span className="sr-only">{fileName(file, at + 1)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {draft.socialAccountIds.length > 0 ? (
          accounts === null ? (
            <p className="text-body text-ink-secondary">Builtiz couldn't load its social accounts.</p>
          ) : (
            <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-secondary">
              {chosen.map((account) => (
                <span key={account.id} className="inline-flex min-w-0 items-center gap-1.5">
                  <NetworkIcon network={account.network} className="size-3.5 shrink-0" />
                  <span className="truncate">{shownName(account)}</span>
                  {account.state !== 'connected' ? <span>(needs reconnecting)</span> : null}
                </span>
              ))}
            </p>
          )
        ) : null}
        <p className="text-body">{at !== null ? rowWords(at, zone, now) : 'No time yet'}</p>
      </div>
      {/* What its networks still need comes first: until that changes, no press sends it, whatever its time. */}
      {needs.length > 0 ? (
        <div id={whyId(draft.id)} tabIndex={-1} className="flex flex-col gap-0.5 text-body text-not-posted-foreground outline-none focus-visible:underline" data-row-needs>
          <ul className="flex flex-col gap-0.5">
            {needs.map((need) => (
              <li key={need}>{need}</li>
            ))}
          </ul>
          <p>{needsNext(needs)}</p>
        </div>
      ) : problem ? (
        <p id={whyId(draft.id)} tabIndex={-1} className="text-body text-not-posted-foreground outline-none focus-visible:underline">
          {problem}
        </p>
      ) : null}
      {skipped ? <p className="text-body text-ink-secondary">Skipped. It stays here for later.</p> : null}
      {/* On a phone the five do not fit one line: the two quiet ones take a line of their own, never one left alone. From 640 px all five share a line. */}
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
        <div className="flex flex-wrap gap-2">
          {/* Quiet beside the list's one main button. With something still needed it stays pressable, and the press says why. */}
          <Button variant="outline" className="pointer-coarse:h-11" aria-disabled={waiting || undefined} onClick={onApprove} aria-label={`Approve: ${heading}`}>
            Approve
          </Button>
          <Button variant="secondary" className="pointer-coarse:h-11" onClick={onChooseTime} aria-label={`${at !== null ? 'Change time' : 'Choose time'}: ${heading}`}>
            {at !== null ? 'Change time' : 'Choose time'}
          </Button>
          <Button variant="secondary" className="pointer-coarse:h-11" asChild>
            <Link href={`/drafts/${draft.id}`} aria-label={`Edit: ${heading}`}>
              Edit
            </Link>
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" className="pointer-coarse:h-11" onClick={onSkip} aria-label={`${skipped ? 'Include' : 'Skip'}: ${heading}`}>
            {skipped ? 'Include' : 'Skip'}
          </Button>
          <Button variant="ghost" className="pointer-coarse:h-11" aria-disabled={waiting || undefined} onClick={onDelete} aria-label={`Delete: ${heading}`}>
            Delete
          </Button>
        </div>
      </div>
    </li>
  );
}
