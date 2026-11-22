'use client';

import { ArrowLeft, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { offerUndo } from '../lib/delete-draft';
import { SHORT_LIMIT, TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { addressOf, backAddress, writeListAddress } from '../lib/calendar-address';
import { dateWords, dayOf, isDate, takenTimes, upcomingRange } from '../lib/calendar-dates';
import { useCalendarRange } from '../lib/calendar-store';
import { nextFreeTime } from '../lib/next-free-time';
import { actionsFor, alreadyScheduled, changed as postChangedHere, copyToNewDraft, moveToDraftsWithUndo, scheduled, changeTimeWithUndo } from '../lib/post-actions';
import { useNow } from '../lib/use-now';
import { toast } from 'sonner';
import { paneActions, postPane, refuseText, scheduleDraft, scheduledSentence, updateFromDraft } from '../lib/schedule-actions';
import { readFields, refuseTime, timesInWords, toLocal, whenWithCity, type LocalTime } from '../lib/schedule-times';
import { theSession } from '../lib/session-store';
import { ensureZone, useTimeZone } from '../lib/time-zone';
import { Input } from '@/components/ui/input';
import type { Post } from '@builtiz/contracts';
import { EmptyState } from './empty-state';
import { StateBadge } from './post-state';
import { Notice } from './notice';
import { Section } from './section';

/**
 * The editor is the heaviest piece of the screen (about 84 KB), so it is not
 * part of the page's first code. It starts loading as soon as this file runs,
 * beside the request for the draft, and until it is here the draft's text is
 * shown as plain text in the same place and size: nothing jumps.
 */
const loadEditor = () => import('./post-editor').then((module) => ({ default: module.PostEditor }));
const PostEditor = lazy(loadEditor);
if (typeof window !== 'undefined') void loadEditor();

/** A quiet line at the left of the field being typed in: the focus sign of a page with no boxes. */
const FIELD = '-ml-3.5 border-l-2 border-transparent pl-3 transition-colors duration-150 focus-within:border-primary';

/**
 * The open draft: a title and a text on a page with no boxes. The saving
 * rules live in lib/draft-saver.ts; this file only shows what the saver says.
 */
export interface ComposerPanel {
  /** Closes the panel: the place behind it is as it was. */
  onClose(): void;
  /** A new draft got its id: the panel's address can name it. */
  onCreated(id: string): void;
  /** The draft was scheduled: the panel closes and its card takes the keyboard. */
  onScheduled(post: Post): void;
}

/**
 * `panel`: the composer is open in a panel over another place (the Calendar), not at the draft's own address.
 * Everything works the same; what would leave for another address closes the panel instead.
 */
export function Composer({ draftId, startAt, panel }: { draftId?: string; startAt?: number | null; panel?: ComposerPanel }) {
  const router = useRouter();
  // A post opened from the Calendar goes back to the view it was opened from (`?back=`).
  const backTo = backAddress(useSearchParams().get('back'));
  const { saver, draft } = useDraftSaver(draftId, panel?.onCreated);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  // The editor is shown only once the page runs in the browser. Before that the text is a stand-in that
  // cannot be typed in, so nothing typed early can be lost.
  const [inBrowser, setInBrowser] = useState(false);
  useEffect(() => setInBrowser(true), []);
  const titleId = useId();
  const textId = useId();
  const countId = useId();
  const { phase, saveState, title, text, exists, other, post } = draft;
  // Everything this pane schedules belongs to the account that opened it, as its saver does.
  const [owner] = useState(() => theSession().account());
  const zone = useTimeZone();
  /** The time a suggested time in the Calendar asked for, kept from when the draft opened. */
  const [askedAt] = useState<number | null>(() => startAt ?? null);
  const [scheduling, setScheduling] = useState(false);
  const [actionProblem, setActionProblem] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const offered = paneActions(draft);
  const pane = postPane(draft);
  const [copying, setCopying] = useState(false);
  // Where the keyboard goes after Schedule and after Move to drafts: the pane's main button, else its date field.
  const mainButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const focusMain = useCallback(() => (mainButton.current ?? dateField.current ?? titleField.current)?.focus(), []);
  // A refusal about the words is about the words as they were: new typing clears it.
  useEffect(() => setActionProblem(null), [text]);

  const confirmSchedule = useCallback(
    async (at: number): Promise<string | null> => {
      let accountZone: string;
      try {
        // The first post of an account saves its zone, so every time after this has one zone to be in.
        accountZone = await ensureZone(owner, zone.saved);
      } catch {
        return "Builtiz couldn't save your time zone, so nothing was scheduled. Try again.";
      }
      const result = await scheduleDraft(actionsFor(owner), saver, at);
      if (!result.ok) return result.message;
      const post = result.value.post;
      if (result.value.existed) alreadyScheduled(post, accountZone);
      // Over the Calendar the new card is already in view: no "Show in Calendar".
      else scheduled(post, accountZone, owner, panel ? undefined : () => router.push(addressOf('week', dayOf(Date.parse(post.publishAt), accountZone))));
      panel?.onScheduled(post);
      return null;
    },
    [owner, panel, router, saver, zone.saved],
  );

  /** One press of the blue button: Schedule at the date and time the two fields show. */
  const scheduleAt = useCallback(
    async (at: number) => {
      if (scheduling) return;
      setActionProblem(null);
      const words = refuseText(saver.snapshot().text);
      if (words) return setActionProblem(`${words} Nothing was scheduled.`);
      setScheduling(true);
      const problem = await confirmSchedule(at);
      setScheduling(false);
      if (problem) return setActionProblem(problem);
      // The keyboard goes to the button that shows now (Change time), not to the page.
      if (!panel) requestAnimationFrame(focusMain);
    },
    [confirmSchedule, focusMain, panel, saver, scheduling],
  );

  /** Save time: Change time to what the two fields show, with Undo. Answers a sentence when nothing was changed. */
  const saveTime = useCallback(async (at: number): Promise<string | null> => (post ? changeTimeWithUndo(post, at, zone.shown, owner) : null), [owner, post, zone.shown]);

  const onUpdate = useCallback(async () => {
    if (!post || updating) return;
    setActionProblem(null);
    setUpdating(true);
    const result = await updateFromDraft(actionsFor(owner), saver, post.id);
    setUpdating(false);
    if (!result.ok) return setActionProblem(result.message);
    postChangedHere(result.value);
    toast(`Post updated. ${scheduledSentence(result.value, zone.shown, Date.now())}`);
  }, [owner, post, saver, updating, zone.shown]);

  const onMoveToDrafts = useCallback(() => {
    if (!post) return;
    setActionProblem(null);
    void moveToDraftsWithUndo(post.id, owner).then((moved) => {
      // The keyboard goes to the Schedule button that comes back, not to the page.
      if (moved) requestAnimationFrame(focusMain);
    });
  }, [focusMain, owner, post]);

  const onCopy = useCallback(async () => {
    if (copying) return;
    setActionProblem(null);
    setCopying(true);
    const { title: words, text: newer } = saver.snapshot();
    const id = await copyToNewDraft({ title: words, text: newer }, owner);
    setCopying(false);
    if (!id) return setActionProblem("Builtiz couldn't copy your changes to a new draft. Nothing was changed. Try again.");
    router.push(`/drafts/${id}`);
  }, [copying, owner, router, saver]);

  const changeText = useCallback((next: string) => saver.change({ text: next }), [saver]);

  const onDelete = useCallback(async () => {
    const id = saver.snapshot().id;
    if (!id) return;
    setDeleting(true);
    setDeleteFailed(false);
    if (await saver.delete()) {
      draftDeleted(id);
      offerUndo(id);
      if (panel) panel.onClose();
      else router.push('/');
      return;
    }
    setDeleting(false);
    setDeleteFailed(true);
  }, [panel, router, saver]);

  if (phase === 'missing' || phase === 'load_failed') {
    return (
      <Section aria-label="Draft" className="flex-1 justify-center">
        {phase === 'missing' ? (
          <EmptyState
            title="Builtiz couldn't find this draft"
            action={
              <Button variant="secondary" asChild>
                <Link href="/">See your drafts</Link>
              </Button>
            }
          >
            <p>It may have been deleted.</p>
          </EmptyState>
        ) : (
          <EmptyState
            role="alert"
            title="Builtiz couldn't load this draft"
            action={
              <Button variant="secondary" onClick={() => void saver.open(draft.id)}>
                Try again
              </Button>
            }
          >
            <p>Nothing was changed. Check your connection, then try again.</p>
            {draft.keptText ? <p>Your text that was not saved is kept in this browser.</p> : null}
          </EmptyState>
        )}
      </Section>
    );
  }

  if (phase === 'loading') {
    // The same shape as a draft, so nothing jumps when the text arrives.
    return (
      <Section aria-label="Draft" aria-busy="true" className="flex-1">
        <div className="min-h-pane-header border-b" />
        <div className="mx-auto flex w-full max-w-column flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
          <span role="status" className="sr-only">
            Loading this draft…
          </span>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-11/12" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      </Section>
    );
  }

  /** The draft's text as plain text, in the editor's place and size, until the editor is there. */
  const standIn = (
    <p aria-hidden="true" className={`min-h-48 text-lg leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ${text ? '' : 'text-muted-foreground'}`}>
      {text || 'Write what you want to say.'}
    </p>
  );

  // Counted as the editor marks it, and close to how X counts: most emoji are 2.
  const used = pane.text.length;
  const over = used - SHORT_LIMIT;
  return (
    <Section aria-label="Open draft" className="flex-1">
      {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
      <div className="flex min-h-pane-header items-center justify-between gap-3 border-b px-3 py-2">
        <Button variant="ghost" size="sm" asChild className={panel ? 'invisible' : 'lg:invisible'} tabIndex={panel ? -1 : undefined} aria-hidden={panel ? true : undefined}>
          <Link href={post ? (backTo ?? writeListAddress(post.state === 'posted' ? 'posted' : post.state === 'failed' ? 'failed' : 'scheduled')) : '/'}>
            <ArrowLeft aria-hidden="true" />
            {post ? (backTo ? 'Calendar' : post.state === 'posted' ? 'Posted' : post.state === 'failed' ? 'Failed' : 'Scheduled') : 'All drafts'}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice. */}
          <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            {saveState === 'saved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-posted-foreground" /> : null}
            {saveState === 'saving' || saveState === 'unsaved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-needs-you-mark" /> : null}
            {saveState === 'saving' ? 'Saving…' : null}
            {saveState === 'saved' ? (offered.changed ? 'Saved as draft · not in the post yet' : 'Saved') : null}
            {saveState === 'unsaved' ? 'Not saved yet' : null}
          </span>
          {exists && !post ? (
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => void onDelete()}>
              Delete draft
            </Button>
          ) : null}
          {post && post.state === 'scheduled' ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={menuButton} variant="ghost" size="icon" aria-label="More for this post" className="pointer-coarse:size-11">
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onMoveToDrafts}>Move to drafts</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {offered.main === 'update' ? (
            <Button ref={mainButton} data-main-action variant={actionProblem ? 'secondary' : 'default'} aria-disabled={updating} onClick={() => void onUpdate()}>
              {updating ? 'Updating…' : 'Update post'}
            </Button>
          ) : null}
        </div>
      </div>
      {post ? <PostLine post={post} zone={zone.shown} onMoveToDrafts={onMoveToDrafts} /> : null}
      {offered.main === 'schedule' || post?.state === 'scheduled' ? (
        <ScheduleRow
          key={post ? `${post.id} ${post.publishAt}` : 'new'}
          zone={zone.shown}
          askedAt={askedAt}
          post={post?.state === 'scheduled' ? post : null}
          busy={scheduling}
          refused={actionProblem !== null}
          primary={offered.main !== 'update'}
          buttonRef={offered.main === 'update' ? undefined : mainButton}
          dateRef={dateField}
          onSchedule={(at) => void scheduleAt(at)}
          onSaveTime={saveTime}
        />
      ) : null}

      {/* One calm column, as wide as a comfortable line of text. */}
      <div className="mx-auto flex w-full max-w-column flex-1 flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10">
        {actionProblem ? <Notice>{actionProblem}</Notice> : null}
        {pane.unposted ? (
          <Notice
            tone="not-posted"
            role="status"
            actions={
              pane.copy ? (
                <Button variant="secondary" size="sm" aria-disabled={copying} onClick={() => void onCopy()}>
                  {copying ? 'Copying…' : 'Copy to a new draft'}
                </Button>
              ) : null
            }
          >
            {pane.unposted}
          </Notice>
        ) : null}
        {deleteFailed ? <Notice tone="not-posted">Builtiz couldn't delete this draft. Nothing was deleted. Try again.</Notice> : null}
        {saveState === 'failed' ? (
          <Notice
            tone="not-posted"
            actions={
              <Button variant="outline" size="sm" onClick={() => void saver.flush()}>
                Try again
              </Button>
            }
          >
            Builtiz couldn't save this draft. Your text is kept in this browser.
          </Notice>
        ) : null}
        {saveState === 'changed_elsewhere' ? (
          <Notice
            actions={
              <>
                <Button variant="outline" size="sm" onClick={() => void saver.settle('mine')}>
                  Save my text
                </Button>
                <Button variant="outline" size="sm" onClick={() => void saver.settle('theirs')}>
                  Use the other text
                </Button>
              </>
            }
          >
            This draft was changed somewhere else. Your text here was not saved.
            {draft.settleFailed ? <span className="mt-1 block font-semibold">Builtiz couldn't read the other text. Try again.</span> : null}
            {other ? (
              <span className="mt-2 block rounded-md bg-card/70 px-3 py-2 text-foreground">
                <span className="block text-xs font-semibold text-ink-secondary">The other text</span>
                {other.title ? <span className="block font-semibold">{other.title}</span> : null}
                <span className="block max-h-40 overflow-y-auto whitespace-pre-wrap">{other.text || 'No text'}</span>
              </span>
            ) : null}
          </Notice>
        ) : null}
        {saveState === 'gone' ? (
          <Notice
            actions={
              <Button variant="outline" size="sm" onClick={() => void saver.saveAsNew()}>
                Save as a new draft
              </Button>
            }
          >
            Builtiz couldn't find this draft. It may have been deleted. Your text is still here.
          </Notice>
        ) : null}
        {saveState === 'too_long' ? (
          <Notice>{`Builtiz saves at most ${TEXT_MAX.toLocaleString('en-US')} characters in a draft. Shorten the text, and Builtiz saves it again.`}</Notice>
        ) : null}

        <div className={FIELD}>
          <input
            ref={titleField}
            type="text"
            value={title}
            readOnly={!pane.editable}
            maxLength={TITLE_MAX}
            aria-label="Title"
            aria-describedby={titleId}
            placeholder="Untitled draft"
            autoComplete="off"
            className="w-full bg-transparent text-2xl font-bold tracking-[-0.01em] outline-none placeholder:text-muted-foreground"
            onChange={(event) => saver.change({ title: event.target.value })}
          />
          <span id={titleId} className="sr-only">
            Only you see the title.
          </span>
        </div>
        <div className={FIELD}>
          <span id={textId} className="sr-only">
            Text
          </span>
          {!pane.editable ? (
            // The post's own words: what went, or was meant to go. They cannot be changed here any more.
            <p className="min-h-48 text-lg leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]">
              {pane.text}
            </p>
          ) : inBrowser ? (
            <Suspense fallback={standIn}>
              <PostEditor
                key={draft.textReplacements}
                initialText={text}
                onChange={changeText}
                limit={SHORT_LIMIT}
                placeholder="Write what you want to say."
                labelledBy={textId}
                describedBy={countId}
                autoFocus={!draftId && draft.textReplacements === 0}
              />
            </Suspense>
          ) : (
            standIn
          )}
        </div>
        {/* The count stays right under the text, where the eyes already are, and says whose limit it is. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>Short version, for X and Bluesky</span>
          {over > 0 ? (
            <Badge id={countId} variant="needs-you" className="animate-in fade-in duration-200">
              {`${used} of ${SHORT_LIMIT} characters, ${over} too many`}
            </Badge>
          ) : (
            <span id={countId} className="tabular-nums">{`${used} of ${SHORT_LIMIT} characters`}</span>
          )}
          {/* Read aloud once, at the moment the text passes the limit or comes back under it. */}
          <span role="status" className="sr-only">
            {over > 0 ? `The text is now longer than ${SHORT_LIMIT} characters.` : null}
          </span>
        </div>
      </div>
    </Section>
  );
}

/** Where the draft's post is: its state and time, and whether it lacks the newest words. */
function PostLine({ post, zone, onMoveToDrafts }: { post: Post; zone: string; onMoveToDrafts: () => void }) {
  const now = Date.now();
  // The first time this screen shows the post's time, so it names the city (docs/ui-copy.md rule 9).
  const when = whenWithCity(Date.parse(post.publishAt), zone, now);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-ink-secondary">
      {post.state === 'scheduled' ? <Badge variant="scheduled">{`Scheduled for ${when}`}</Badge> : null}
      {post.state === 'posting' ? <Badge variant="scheduled">Posting now</Badge> : null}
      {post.state === 'checking' ? (
        <>
          <StateBadge state="checking" />
          <span>We don't know yet. We are checking with the test network.</span>
        </>
      ) : null}
      {post.state === 'failed' ? (
        <>
          <Badge variant="not-posted">Failed</Badge>
          <span>Nothing was posted.</span>
          <Button variant="secondary" size="sm" onClick={onMoveToDrafts}>
            Move to drafts
          </Button>
        </>
      ) : null}
      {post.state === 'posted' ? (
        <>
          <Badge variant="posted">Posted</Badge>
          <span>{whenWithCity(Date.parse(post.postedAt ?? post.publishAt), zone, now)}</span>
          <span>Posted on the test network.</span>
        </>
      ) : null}
    </div>
  );
}

/**
 * When the post posts, always in view: a date field and a time field in the account's zone, and one button. For a
 * new draft they start on the time a suggested time in the Calendar asked for, or the next open time
 * (lib/next-free-time.ts) over the posts of the next 30 days, and the blue button says "Schedule". For a scheduled
 * post they show its time; changing them shows "Save time" (Change time, with Undo). A time that cannot be used is
 * said under the fields, and the button is neutral until it is fixed. The rules are in lib/schedule-times.ts.
 */
function ScheduleRow({
  zone,
  askedAt,
  post,
  busy,
  refused,
  primary,
  buttonRef,
  dateRef,
  onSchedule,
  onSaveTime,
}: {
  zone: string;
  askedAt: number | null;
  /** The scheduled post, or null for a draft not scheduled yet. */
  post: Post | null;
  busy: boolean;
  refused: boolean;
  /** Whether this row's button is the pane's blue one (not while "Update post" is). */
  primary: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  dateRef: Ref<HTMLInputElement>;
  onSchedule: (at: number) => void;
  onSaveTime: (at: number) => Promise<string | null>;
}) {
  const now = useNow();
  const today = dayOf(now, zone);
  const { from, to } = useMemo(() => upcomingRange(today, zone), [today, zone]);
  const upcoming = useCalendarRange(from, to);
  /** What the person typed in the fields. Until they do, the fields follow the offered time (or the post's). */
  const [typed, setTyped] = useState<LocalTime | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const [saving, setSaving] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);
  const dateId = useId();
  const timeId = useId();
  const noteId = useId();

  const askedPassed = !post && askedAt !== null && refuseTime(askedAt, now) !== null;
  const start = post ? Date.parse(post.publishAt) : askedAt !== null && !askedPassed ? askedAt : nextFreeTime(now, zone, takenTimes(upcoming.posts));
  const shown = typed ?? toLocal(start, zone);
  const read = readFields(shown, zone, now);
  const changed = post ? typed !== null && read.at !== Date.parse(post.publishAt) : true;
  // A time the person has not touched is not complained about; a typed one is, as it is typed.
  const refusal = problem ?? (typed !== null || pressed ? (post && !changed ? null : read.refusal) : null);
  const type = (next: LocalTime) => {
    setTyped(next);
    setProblem(null);
    setPressed(false);
  };

  const press = async () => {
    if (busy || saving) return;
    const asked = readFields(shown, zone, Date.now());
    if (asked.at === null || asked.refusal) {
      setPressed(true);
      // The keyboard goes to the field to change.
      timeRef.current?.focus();
      return;
    }
    if (!post) return onSchedule(asked.at);
    setSaving(true);
    const answer = await onSaveTime(asked.at);
    setSaving(false);
    setProblem(answer);
  };

  const label = post ? (saving ? 'Saving…' : 'Save time') : busy ? 'Scheduling…' : 'Schedule';
  return (
    <div className="flex flex-col gap-1.5 border-b px-4 py-2.5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={dateId} className="text-xs font-semibold text-ink-secondary">
            Date
          </label>
          <Input ref={dateRef} id={dateId} type="date" value={shown.date} required className="w-auto" aria-describedby={noteId} onChange={(event) => type({ ...shown, date: event.target.value })} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={timeId} className="text-xs font-semibold text-ink-secondary">
            Time
          </label>
          <Input
            ref={timeRef}
            id={timeId}
            type="time"
            step={300}
            value={shown.time}
            required
            className="w-auto"
            aria-invalid={refusal ? true : undefined}
            aria-describedby={noteId}
            onChange={(event) => type({ ...shown, time: event.target.value })}
          />
        </div>
        {/* It refuses a second press while it waits, so the keyboard keeps its place. Neutral while a refusal shows. */}
        {!post || changed ? (
          <Button
            ref={buttonRef}
            data-main-action
            variant={primary && !refusal && !refused ? 'default' : 'secondary'}
            className="h-10 pointer-coarse:h-11"
            aria-disabled={busy || saving}
            onClick={() => void press()}
          >
            {label}
          </Button>
        ) : null}
      </div>
      <p id={noteId} className="text-xs text-ink-secondary">
        {isDate(shown.date) ? `${dateWords(shown.date, today)}. ` : null}
        {timesInWords(zone)}.{askedPassed && typed === null ? ' The time you picked has passed. This is the next open time.' : null}
      </p>
      {/* Always there, so a refusal that appears while typing is read when the reader is free, and one after a press at once. */}
      <p aria-live={pressed ? 'assertive' : 'polite'} className={refusal ? 'text-not-posted-foreground' : 'sr-only'}>
        {refusal}
      </p>
    </div>
  );
}
