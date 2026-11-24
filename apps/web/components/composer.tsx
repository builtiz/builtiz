'use client';

import { caretAtEnd, typedBeforeCode } from '../lib/early-text';
import { ArrowLeft, ChevronDown, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { RULES } from '@builtiz/connectors/rules';
import { leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { offerUndo } from '../lib/delete-draft';
import { TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { pictureOf } from '../lib/account-picture';
import { addressOf, backAddress, writeListAddress } from '../lib/calendar-address';
import { dayOf, takenTimes, upcomingRange } from '../lib/calendar-dates';
import { useCalendarRange } from '../lib/calendar-store';
import { nextFreeTime } from '../lib/next-free-time';
import { markedParts } from '../lib/posted-text';
import { actionsFor, alreadyScheduled, changeAccountShown, changed as postChangedHere, copyToNewDraft, moveToDraftsWithUndo, postingSoon, postNowMessageShown, undoAboutToPost, scheduled, changeTimeWithUndo, dismissUnapplied, offerUpdateAfterLeaving, settleShown, watchPost } from '../lib/post-actions';
import { useNow } from '../lib/use-now';
import { connectAddress, openConnectForm, SOCIAL_ACCOUNTS } from '../lib/connect-form';
import { aboutToPostLine, msUntilSoon, nextTimerWait, paneActions, placeAtPress, postNow, postPane, pressesMainButton, refuseText, scheduleDraft, scheduledSentence, unappliedOnLeaving, updateFromDraft, withFirstPost, type ShownPlace } from '../lib/schedule-actions';
import {
  ACCOUNTS_NOT_READ,
  ACCOUNTS_NOT_READ_NOW,
  chipFor,
  chipLabel,
  chipName,
  choiceWords,
  countOwner,
  countWords,
  needsYou,
  networkOf,
  placeFor,
  postLine,
  sentElsewhere,
  textCount,
  waitsForNetwork,
} from '../lib/social-accounts';
import { loadSocialAccounts, socialAccountsRead } from '../lib/social-accounts-store';
import { say } from '../lib/toasts';
import { useSocialChoice } from '../lib/use-social-choice';
import { whenWithCity, type LocalTime } from '../lib/schedule-times';
import { timeFields, unappliedWords } from '../lib/composer-time';
import { theSession } from '../lib/session-store';
import { ensureZone, useTimeZone } from '../lib/time-zone';
import { Input } from '@/components/ui/input';
import type { Post, SocialAccount } from '@builtiz/contracts';
import { AccountPicture } from './account-picture';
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
  /** Another draft takes this one's place in the panel (a copy of words the post did not take). */
  onOpen(draftId: string): void;
  /** "Write another": a new post opens in the panel. */
  onNew(): void;
}

/**
 * `panel`: the composer is open in a panel over another place (the Calendar), not at the draft's own address.
 * Everything works the same; what would leave for another address closes the panel instead.
 */
export function Composer({ draftId, startAt, panel }: { draftId?: string; startAt?: number | null; panel?: ComposerPanel }) {
  const router = useRouter();
  // A post opened from the Calendar goes back to the view it was opened from (`?back=`).
  const backTo = backAddress(useSearchParams().get('back'));
  const { saver, draft: saved } = useDraftSaver(draftId, panel?.onCreated);
  // One post per draft, as before a post could go to several accounts: the screens show one row per account in W2.
  const draft = withFirstPost(saved);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  // The editor is shown only once the page runs in the browser. Before that the text is a stand-in that
  // cannot be typed in. Once the page runs, and until the editor's code has arrived, the text is a plain text
  // box bound to the draft: what is typed there is saved like any text, and the editor starts from it, with
  // the cursor at the end if the box had it. Without it, keys typed in that gap were lost without a sign.
  const [inBrowser, setInBrowser] = useState(false);
  /** True while the plain text box holds the cursor, so the editor takes it over when it arrives. */
  const earlyFocus = useRef(false);
  const earlyBox = useRef<HTMLTextAreaElement>(null);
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
  // Where the post goes: the social accounts in memory, and what was chosen for this draft (lib/social-accounts.ts).
  const { social, choices, choose } = useSocialChoice(owner);
  /** The account picked in this pane's chip, until the draft is scheduled. */
  const [picked, setPicked] = useState<string | null>(null);
  /** The draft's id once it is saved: a new draft has none yet, and starts on the account chosen last. */
  const savedId = exists ? draft.id : null;
  // A post on hold that the person set to another connected account: it is scheduled again for that one.
  const elsewhere = sentElsewhere(post, social.accounts, picked);
  const offered = paneActions(draft, elsewhere);
  const pane = postPane(draft, elsewhere);
  const again = offered.main === 'schedule_again';
  const place = placeFor(post, social.accounts, choices, savedId, picked);
  const network = networkOf(post, place, elsewhere);
  const ready = social.status === 'ready';
  // The chip, the line beside it and the line under the date and time: one answer, so they always agree.
  const chip = chipFor({ post, again, place, accounts: social.accounts, ready });
  /** What the chip shows at this moment, for the press: a post is sent only where the chip said. Null until the chip is there. */
  const shownPlace = useRef<ShownPlace>(null);
  shownPlace.current = ready ? { id: place?.id ?? null, state: place?.state } : null;
  // A choice made in a new draft is kept as that draft's own once its first save gave it an id.
  useEffect(() => {
    if (savedId && picked && !post) choose(picked, savedId);
  }, [choose, picked, post, savedId]);
  // A post about to be posted (Post now, or its time is here): the pane says so and offers Undo, not a time to change.
  const [soon, setSoon] = useState(false);
  const soonState = draft.post?.state ?? null;
  const soonAt = draft.post?.publishAt ?? null;
  useEffect(() => {
    let timer: number | undefined;
    // A timer keeps at most about 24 days (lib/schedule-actions.ts `nextTimerWait`): for a post further ahead it
    // is set again each time it fires, until the post's time is near.
    const arm = () => {
      const wait = msUntilSoon(soonState && soonAt ? { state: soonState, publishAt: soonAt } : null, Date.now());
      setSoon(wait === 0);
      if (wait === null || wait === 0) return;
      timer = window.setTimeout(arm, nextTimerWait(wait));
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [soonState, soonAt]);
  // Its time came while this pane was open: read the post again until it is posted, so the pane says so by itself.
  const watchedPost = draft.post;
  useEffect(() => {
    if (soon && watchedPost && watchedPost.state === 'scheduled') watchPost(watchedPost, owner);
  }, [soon, watchedPost, owner]);
  // Edits the post does not have yet keep the row with Update post in view, even in the last seconds. A post its
  // network asked Builtiz to wait with is not posted "in a few seconds": its own line says what it waits for.
  const aboutToPost = soon && !offered.changed && !waitsForNetwork(post);
  const soonLine = aboutToPostLine(post ?? { network: 'test' }, post ? postNowMessageShown(post.id) : false);
  const [copying, setCopying] = useState(false);
  const [changingAccount, setChangingAccount] = useState(false);
  // Where the keyboard goes after Schedule and after Move to drafts: the pane's main button, else its date field.
  const mainButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const focusMain = useCallback(() => (mainButton.current ?? dateField.current ?? titleField.current)?.focus(), []);
  // A refusal about the words is about the words as they were: new typing clears it.
  useEffect(() => setActionProblem(null), [text]);

  /** What the message after Schedule or Post now offers: "Write another", in Write or in the Calendar's panel. */
  const writeAnother = useCallback(() => (panel ? panel.onNew() : router.push('/drafts/new')), [panel, router]);
  /** The post is made: over the Calendar the panel closes; in Write the list shows Scheduled, with this post selected. */
  const afterScheduling = useCallback(
    (post: Post) => {
      if (panel) return panel.onScheduled(post);
      router.replace(`/drafts/${post.draftId}?view=scheduled`, { scroll: false });
    },
    [panel, router],
  );

  /** `at` is the time the fields show; null is Post now (the API sets the time, a few seconds ahead). */
  const confirmSchedule = useCallback(
    async (at: number | null): Promise<string | null> => {
      let accountZone: string;
      try {
        // The first post of an account saves its zone, so every time after this has one zone to be in.
        accountZone = await ensureZone(owner, zone.saved);
      } catch {
        return "Builtiz couldn't save your time zone, so nothing was scheduled. Try again.";
      }
      // A post never goes somewhere this pane did not name. What the chip showed at the press is kept, the social
      // accounts are read, and plain code decides (lib/schedule-actions.ts `placeAtPress`): when the place is not
      // the one shown, nothing is sent and the chip now shows what is true.
      const shown = shownPlace.current;
      const read = await socialAccountsRead();
      if (!read) return at === null ? ACCOUNTS_NOT_READ_NOW : ACCOUNTS_NOT_READ;
      // Schedule again: the draft's earlier post failed or is on hold, and the API sets it aside for the new one.
      const snapshot = withFirstPost(saver.snapshot());
      const before = snapshot.post;
      const failedBefore = before?.state === 'failed' || before?.state === 'on_hold' ? before.id : null;
      const press = placeAtPress({ shown, post: before, accounts: read.accounts, choices, draftId: snapshot.exists ? snapshot.id : null, picked, now: at === null });
      if (!press.ok) return press.message;
      const to = press.place;
      const result = at === null ? await postNow(actionsFor(owner), saver, to) : await scheduleDraft(actionsFor(owner), saver, at, to);
      if (!result.ok) return result.message;
      const post = result.value.post;
      if (result.value.existed) alreadyScheduled(post, accountZone, owner);
      else if (at === null) postingSoon(post, owner, { writeAnother, failedBefore });
      else scheduled(post, accountZone, owner, { writeAnother, failedBefore });
      afterScheduling(post);
      return null;
    },
    [afterScheduling, choices, owner, picked, saver, writeAnother, zone.saved],
  );

  /** One press of the blue button: Schedule at the date and time the two fields show. */
  const scheduleAt = useCallback(
    async (at: number | null) => {
      if (scheduling) return;
      setActionProblem(null);
      const words = refuseText(saver.snapshot().text, network);
      if (words) return setActionProblem(at === null ? `${words} Nothing was posted.` : `${words} Nothing was scheduled.`);
      setScheduling(true);
      const problem = await confirmSchedule(at);
      setScheduling(false);
      if (problem) return setActionProblem(problem);
      // The keyboard goes to the button that shows now (Change time), not to the page.
      if (!panel) requestAnimationFrame(focusMain);
    },
    [confirmSchedule, focusMain, network, panel, saver, scheduling],
  );

  /**
   * Update post: one press puts whatever changed into the post, the words first and then the time (`at`, when the
   * fields ask for another one), with Undo for the time. Answers a sentence when the time was not changed.
   */
  const onUpdate = useCallback(
    async (at: number | null): Promise<string | null> => {
      if (!post || updating) return null;
      setActionProblem(null);
      setUpdating(true);
      let current: Post = post;
      if (paneActions(withFirstPost(saver.snapshot())).changed) {
        const result = await updateFromDraft(actionsFor(owner), saver, post.id, post.network);
        if (!result.ok) {
          setUpdating(false);
          setActionProblem(result.message);
          return null;
        }
        postChangedHere(result.value, owner);
        current = result.value;
        // With a new time too, the time's own message (with Undo) says it all.
        if (at === null) say(`Post updated. ${scheduledSentence(result.value, zone.shown, Date.now())}`);
      }
      const problem = at === null ? null : await changeTimeWithUndo(current, at, zone.shown, owner);
      setUpdating(false);
      return problem;
    },
    [owner, post, saver, updating, zone.shown],
  );

  // Leaving a scheduled post with words it does not have: a message that stays offers "Update post", so edits
  // never silently stay out of the post. Opening the post again takes the message away.
  const leaving = useRef({ zone: zone.shown, owner });
  leaving.current = { zone: zone.shown, owner };
  useEffect(() => {
    if (post) dismissUnapplied(post.id);
  }, [post?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The time the fields ask for while it is not the post's: said on leaving, so it is never dropped in silence. */
  const chosenTime = useRef<number | null>(null);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      void saver.flush().then(() => {
        // Only when the pane is really gone (in development React draws a screen twice, and it is still here).
        if (!left.current) return;
        const offer = unappliedOnLeaving(withFirstPost(saver.snapshot()), chosenTime.current);
        if (offer) offerUpdateAfterLeaving(offer, leaving.current.zone, leaving.current.owner);
      });
    };
  }, [saver]);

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
    // Over the Calendar the copy opens in the same panel.
    if (panel) panel.onOpen(id);
    else router.push(`/drafts/${id}`);
  }, [copying, owner, panel, router, saver]);

  const changeText = useCallback((next: string) => saver.change({ text: next }), [saver]);

  useEffect(() => {
    // Text typed into the box the server drew, before this page's code ran, is the person's: keep it. Only text
    // that differs from what the server drew counts as typed, so a draft's own text is never replaced by it.
    const box = earlyBox.current;
    const typed = typedBeforeCode(box);
    if (typed !== null) changeText(typed);
    if (box && document.activeElement === box) earlyFocus.current = true;
    setInBrowser(true);
    // Once, on the first run in the browser.
  }, []);

  /**
   * The chip's choice. For a post not scheduled yet (a draft, a post scheduled again, a post on hold sent to
   * another account) it is where Schedule will send it: it is kept as this draft's own choice, and as the last
   * one, where a new post starts. For a scheduled post it changes the post itself, shown at once and put back
   * if the API refuses.
   */
  const onChooseAccount = useCallback(
    (account: SocialAccount) => {
      setActionProblem(null);
      if (post?.state !== 'scheduled') {
        setPicked(account.id);
        choose(account.id, savedId);
        return;
      }
      if (changingAccount || post.socialAccount?.id === account.id) return;
      setChangingAccount(true);
      void changeAccountShown(post, account, owner).then((problem) => {
        setChangingAccount(false);
        if (problem) return setActionProblem(problem);
        choose(account.id, savedId);
        // The posts on the test network are one fewer: the Social accounts screen reads its count again.
        if (post.network === 'test') loadSocialAccounts(true);
      });
    },
    [changingAccount, choose, owner, post, savedId],
  );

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
              panel ? (
                <Button variant="secondary" onClick={panel.onClose}>
                  Close
                </Button>
              ) : (
                <Button variant="secondary" asChild>
                  <Link href="/">See your drafts</Link>
                </Button>
              )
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
            <p>Nothing was changed. Check your internet, then try again.</p>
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

  /** Until the editor's code has arrived: a plain text box in the editor's place and size, bound to the draft. */
  const earlyEditor = (
    <textarea
      ref={earlyBox}
      value={text}
      onChange={(event) => changeText(event.target.value)}
      onFocus={(event) => {
        // Handed over from the box the server drew: the cursor goes after the last character, where typing was.
        if (earlyFocus.current) {
          const { start, end } = caretAtEnd(event.currentTarget.value);
          event.currentTarget.setSelectionRange(start, end);
        }
        earlyFocus.current = true;
      }}
      onBlur={() => {
        earlyFocus.current = false;
      }}
      autoFocus={(!draftId && draft.textReplacements === 0) || earlyFocus.current}
      aria-labelledby={textId}
      aria-describedby={countId}
      placeholder="Write what you want to say."
      rows={6}
      className="block min-h-48 w-full resize-none bg-transparent p-0 text-lg leading-[1.55] outline-none placeholder:text-muted-foreground [overflow-wrap:anywhere]"
    />
  );

  // Counted by the rules of the network the post goes to, which the API enforces too (lib/social-accounts.ts).
  const count = textCount(network, pane.text);
  return (
    <Section aria-label="Open draft" className="flex-1">
      {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
      <div className={`flex min-h-pane-header items-center gap-3 border-b px-4 py-2 ${panel ? 'justify-end' : 'justify-between'}`}>
        <Button variant="ghost" size="sm" asChild className={panel ? 'hidden' : '-ml-2 lg:invisible'}>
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
            {saveState === 'saved' ? (offered.changed ? 'Edits saved · post not updated' : 'Saved') : null}
            {saveState === 'unsaved' ? 'Not saved yet' : null}
          </span>
          {exists && !post ? (
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => void onDelete()}>
              Delete draft
            </Button>
          ) : null}
          {post && offered.menu.includes('move_to_drafts') ? (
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
        </div>
      </div>
      {post && !aboutToPost ? <PostLine post={post} zone={zone.shown} /> : null}
      {aboutToPost ? (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-ink-secondary">
          <span>{soonLine.words}</span>
          {soonLine.stop ? (
            <Button variant="secondary" size="sm" onClick={() => draft.post && undoAboutToPost(draft.post, owner)}>
              Don't post
            </Button>
          ) : null}
        </div>
      ) : offered.main === 'schedule' || offered.main === 'schedule_again' || post?.state === 'scheduled' ? (
        <ScheduleRow
          key={post ? `${post.id} ${post.publishAt}` : 'new'}
          again={again}
          placeWords={chip.placeWords}
          zone={zone.shown}
          // A post on hold sent to another account keeps its own time while that is still ahead.
          askedAt={elsewhere && post && Date.parse(post.publishAt) > Date.now() ? Date.parse(post.publishAt) : askedAt}
          post={post?.state === 'scheduled' ? post : null}
          wordsChanged={offered.changed}
          busy={scheduling || updating}
          refused={actionProblem !== null}
          buttonRef={mainButton}
          dateRef={dateField}
          onSchedule={(at) => void scheduleAt(at)}
          onPostNow={() => void scheduleAt(null)}
          onUpdate={onUpdate}
          chosen={chosenTime}
        />
      ) : null}

      {/* One calm column, as wide as a comfortable line of text. */}
      <div
        className="mx-auto flex w-full max-w-column flex-1 flex-col gap-4 px-5 py-8 sm:px-8 sm:py-10"
        // Command or Control with Enter, from the title or the text, presses the pane's main button (Schedule,
        // Schedule again, Update post), unless it is waiting or refused. Caught before the editor makes a new line.
        onKeyDownCapture={(event) => {
          if (!pressesMainButton(event)) return;
          // A held key repeats: one press, one action.
          if (event.repeat) return void event.preventDefault();
          event.preventDefault();
          event.stopPropagation();
          const main = mainButton.current;
          if (main && main.getAttribute('aria-disabled') !== 'true' && !main.hasAttribute('data-refused')) main.click();
        }}
      >
        {/* Where this post goes, above its words: one chip, also with one account, so more accounts need no new control. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {ready || chip.ownPlace ? (
            <AccountChip network={chip.network} account={chip.account} picture={pictureOf(social.accounts, chip.account?.id)} choices={chip.choices} busy={changingAccount} onChoose={onChooseAccount} />
          ) : social.status === 'failed' ? (
            <>
              <span role="alert" className="text-xs text-not-posted-foreground">
                Builtiz couldn't read your social accounts.
              </span>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={() => loadSocialAccounts()}>
                Try again
              </Button>
            </>
          ) : (
            <Skeleton className="h-7 w-32" />
          )}
          {/* The account shown needs reconnecting: the post will wait for that, and the form opens over this post. */}
          {chip.waits ? (
            <>
              <span className="min-w-0 text-xs text-ink-secondary">{chip.waits.words}</span>
              <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={() => openConnectForm(chip.waits ? chip.waits.accountId : null)}>
                Reconnect
              </Button>
            </>
          ) : null}
          {/* With no social account at all. */}
          {ready && social.turnedOn && social.accounts.length === 0 && (!post || post.state === 'scheduled') ? (
            // The saver sends what was typed as this pane is left, so no words are lost on the way.
            // Social accounts lists every network this copy can connect, each with its own button.
            <Link
              href={social.offered.length === 1 && social.offered[0] === 'bluesky' ? connectAddress() : SOCIAL_ACCOUNTS}
              data-slot="quiet-link"
              className="rounded-sm text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            >
              {social.offered.length === 1 && social.offered[0] === 'bluesky' ? 'Connect Bluesky' : 'Connect a social account'}
            </Link>
          ) : null}
        </div>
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
            placeholder={pane.editable ? 'Untitled draft' : 'Untitled post'}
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
              {markedParts(pane.text).map((part, index) =>
                part.mark ? (
                  <span key={index} className={part.mark === 'link' ? 'text-primary underline underline-offset-2' : 'text-primary'}>
                    {part.text}
                  </span>
                ) : (
                  part.text
                ),
              )}
            </p>
          ) : inBrowser ? (
            <Suspense fallback={earlyEditor}>
              <PostEditor
                key={draft.textReplacements}
                initialText={text}
                onChange={changeText}
                limit={count.markFrom}
                placeholder="Write what you want to say."
                labelledBy={textId}
                describedBy={countId}
                autoFocus={(!draftId && draft.textReplacements === 0) || earlyFocus.current}
              />
            </Suspense>
          ) : (
            earlyEditor
          )}
        </div>
        {/* The count stays right under the text, where the eyes already are, and says whose limit it is. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>{countOwner(network)}</span>
          {count.over > 0 ? (
            <Badge id={countId} variant="needs-you" className="animate-in fade-in duration-200">
              {countWords(count)}
            </Badge>
          ) : (
            // No fixed-width figures: the font widens the comma in "3,000" with them.
            <span id={countId}>
              {countWords(count)}
            </span>
          )}
          {/* Read aloud once, at the moment the text passes the limit or comes back under it. */}
          <span role="status" className="sr-only">
            {count.over > 0 ? `The text is now longer than ${count.max} characters.` : null}
          </span>
        </div>
      </div>
    </Section>
  );
}

/**
 * Where a post goes, as a chip: its network's mark and the social account's @name, or "Test network" when no
 * account can be chosen. With `choices` it opens a small menu to choose another account; without, it only says.
 * What it shows and offers is plain code (lib/social-accounts.ts `chipFor`).
 */
function AccountChip({
  network,
  account,
  picture,
  choices,
  busy,
  onChoose,
}: {
  network: Post['network'];
  account: Pick<SocialAccount, 'id' | 'handle' | 'name'> | null;
  /** The address of the account's picture, when the list in memory has a usable one (lib/account-picture.ts). */
  picture: string | null;
  choices: SocialAccount[];
  busy: boolean;
  onChoose: (account: SocialAccount) => void;
}) {
  const face = (
    <>
      <AccountPicture network={network} avatarUrl={picture} size="chip" />
      <span className="truncate">{chipName(account)}</span>
    </>
  );
  if (choices.length === 0) {
    return (
      <span className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-secondary px-2.5 text-xs font-semibold text-ink-secondary">
        <span className="sr-only">{chipLabel(account)}</span>
        <span aria-hidden="true" className="inline-flex min-w-0 items-center gap-1.5">
          {face}
        </span>
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" aria-label={`${chipLabel(account)}. Choose a social account`} aria-busy={busy || undefined} className="max-w-full min-w-0 font-semibold text-ink-secondary pointer-coarse:h-11">
          {face}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto max-w-[calc(100vw-2rem)] min-w-52">
        <DropdownMenuLabel>Post on</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={account?.id ?? ''}
          onValueChange={(id) => {
            const next = choices.find((choice) => choice.id === id);
            if (next) onChoose(next);
          }}
        >
          {choices.map((choice) => {
            const words = choiceWords(choice);
            return (
              <DropdownMenuRadioItem key={choice.id} value={choice.id} className="pointer-coarse:min-h-11">
                <AccountPicture network={choice.network} avatarUrl={choice.avatarUrl} size="chip" />
                {/* The words sit under the handle, so a long handle is never cut to make room for them. */}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{words.name}</span>
                  {words.note ? <span className="text-xs text-needs-you-foreground">{words.note}</span> : null}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Where the draft's post is: its state and time, then the sentence, the button and the link its state calls for.
 * Which state says what is plain code (lib/social-accounts.ts `postLine`); this only shows it. "Reconnect" and
 * "Connect again" open the form over this post, so the person stays on it.
 */
function PostLine({ post, zone }: { post: Post; zone: string }) {
  const now = Date.now();
  const line = postLine(post, { zone, now });
  const [owner] = useState(() => theSession().account());
  const [settling, setSettling] = useState(false);
  const going = useLeaving() && signsInOnItsPage(post.network);
  const lineRef = useRef<HTMLDivElement>(null);
  const settle = (posted: boolean) => {
    if (settling) return;
    setSettling(true);
    // The two buttons go once answered: the keyboard stays on this line, which then says what is true.
    void settleShown(post, posted, RULES[post.network].name, owner).finally(() => {
      setSettling(false);
      requestAnimationFrame(() => lineRef.current?.focus());
    });
  };
  return (
    <div ref={lineRef} tabIndex={-1} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {/* The first time this screen shows the post's time, so it names the city (docs/ui-copy.md rule 9). */}
      {post.state === 'scheduled' ? <Badge variant="scheduled">{`Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)}`}</Badge> : <StateBadge state={post.state} needsYou={needsYou(post)} />}
      {post.state === 'posted' ? <span>{whenWithCity(Date.parse(post.postedAt ?? post.publishAt), zone, now)}</span> : null}
      {/* On hold or "Needs you": the time it was set for, said as a scheduled post's is. */}
      {post.state === 'on_hold' ? <span className="whitespace-nowrap">{whenWithCity(Date.parse(post.publishAt), zone, now)}</span> : null}
      {line.words ? <span>{line.words}</span> : null}
      {line.link ? (
        <a href={line.link.href} target="_blank" rel="noopener noreferrer" data-slot="quiet-link" className="rounded-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {line.link.label}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
      {line.action ? (
        <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={going || undefined} onClick={() => openConnectForm(line.action ? line.action.accountId : null)}>
          {going ? leavingWords(post.network) : line.action.label}
        </Button>
      ) : null}
      {line.settle ? (
        <span className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(true)}>
            {line.settle.yes}
          </Button>
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={settling || undefined} onClick={() => settle(false)}>
            {line.settle.no}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/**
 * When the post posts, always in view: a date field and a time field in the account's zone, and one button. For a
 * new draft they start on the time a suggested time in the Calendar asked for, or the next open time
 * (lib/next-free-time.ts) over the posts of the next 30 days, fixed once those are read, and the blue button says
 * "Schedule". For a scheduled post they show its time, and one button, "Update post", puts whatever changed into
 * the post (the words, the time, or both), with a line beside it that says what is not in the post yet. A time
 * that cannot be used is said under the fields, and the button is neutral until it is fixed. What the fields show
 * and refuse is plain code (lib/composer-time.ts).
 */
function ScheduleRow({
  zone,
  askedAt,
  post,
  again,
  placeWords,
  wordsChanged,
  busy,
  refused,
  buttonRef,
  dateRef,
  onSchedule,
  onPostNow,
  onUpdate,
  chosen,
}: {
  zone: string;
  askedAt: number | null;
  /** The scheduled post, or null for a draft not scheduled yet. */
  post: Post | null;
  /** True for a draft whose post failed: it is scheduled like a new draft, and the button says "Schedule again". */
  again?: boolean;
  /** One line: where the post will appear (lib/social-accounts.ts `placeLine`). */
  placeWords: string;
  /** True when the draft's words differ from the scheduled post's. */
  wordsChanged: boolean;
  busy: boolean;
  refused: boolean;
  buttonRef: Ref<HTMLButtonElement>;
  dateRef: Ref<HTMLInputElement>;
  onSchedule: (at: number) => void;
  /** Post now: posted a few seconds after the press, with Undo until then. Not offered for a scheduled post. */
  onPostNow: () => void;
  /** Update post: the words, and the time when `at` is one. Answers a sentence when the time was not changed. */
  onUpdate: (at: number | null) => Promise<string | null>;
  /** Told the time the fields ask for while it differs from the post's and can be used; null otherwise. */
  chosen: { current: number | null };
}) {
  const now = useNow();
  const today = dayOf(now, zone);
  const { from, to } = useMemo(() => upcomingRange(today, zone), [today, zone]);
  const upcoming = useCalendarRange(from, to);
  /** What the person typed in the fields. Until they do, the fields follow the offered time (or the post's). */
  const [typed, setTyped] = useState<LocalTime | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);
  const dateId = useId();
  const timeId = useId();
  const noteId = useId();
  // The next open time is worked out once, when the upcoming posts are known, and never moves under the person.
  const offered = useRef<number | null>(null);
  if (offered.current === null && !post && upcoming.status !== 'loading') offered.current = nextFreeTime(Date.now(), zone, takenTimes(upcoming.posts));

  const fields = timeFields({ post, askedAt, offeredAt: offered.current, typed, pressed, problem, zone, now });
  chosen.current = fields.timeChanged && !fields.refusal ? fields.at : null;
  const waiting = fields.shown === null;
  const shown = fields.shown ?? { date: '', time: '' };
  const unapplied = { words: !!post && wordsChanged, time: fields.timeChanged };
  const pending = unappliedWords(unapplied);
  const type = (next: LocalTime) => {
    setTyped(next);
    setProblem(null);
    setPressed(false);
  };

  const press = async () => {
    if (busy || waiting) return;
    const asked = timeFields({ post, askedAt, offeredAt: offered.current, typed, pressed: true, problem: null, zone, now: Date.now() });
    if (asked.refusal || asked.at === null) {
      setPressed(true);
      // The keyboard goes to the field to change.
      timeRef.current?.focus();
      return;
    }
    if (!post) return onSchedule(asked.at);
    setProblem(await onUpdate(asked.timeChanged ? asked.at : null));
  };

  const label = post ? (busy ? 'Updating…' : 'Update post') : busy ? 'Scheduling…' : again ? 'Schedule again' : 'Schedule';
  return (
    <div className="flex flex-col gap-1.5 border-b px-4 py-2.5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={dateId} className="text-xs font-semibold text-ink-secondary">
            Date
          </label>
          <Input ref={dateRef} id={dateId} type="date" value={shown.date} required disabled={waiting} className="w-auto" aria-describedby={noteId} onChange={(event) => type({ ...shown, date: event.target.value })} />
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
            disabled={waiting}
            className="w-auto"
            aria-invalid={fields.refusal ? true : undefined}
            aria-describedby={noteId}
            onChange={(event) => type({ ...shown, time: event.target.value })}
          />
        </div>
        {/* One button. It refuses a second press while it waits, so the keyboard keeps its place. Neutral while a refusal shows. */}
        {!post || pending ? (
          <Button
            ref={buttonRef}
            data-main-action
            data-refused={fields.refusal || refused ? '' : undefined}
            variant={!fields.refusal && !refused ? 'default' : 'secondary'}
            className="h-10 pointer-coarse:h-11"
            aria-disabled={busy || waiting}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            title="Ctrl+Enter, or Command+Enter on a Mac"
            onClick={() => void press()}
          >
            {label}
          </Button>
        ) : null}
        {/* Quiet beside the blue button: posts in a few seconds, with Undo until then. */}
        {!post ? (
          <Button variant="secondary" className="h-10 pointer-coarse:h-11" aria-disabled={busy} onClick={() => (busy ? undefined : onPostNow())}>
            Post now
          </Button>
        ) : null}
        {pending ? <span className="self-center text-xs text-needs-you-foreground">{pending}</span> : null}
      </div>
      <p id={noteId} className="text-xs text-ink-secondary">
        {fields.note} {placeWords}
      </p>
      {/* Always there, so a refusal that appears while typing is read when the reader is free, and one after a press at once. */}
      <p aria-live={pressed ? 'assertive' : 'polite'} className={fields.refusal ? 'text-not-posted-foreground' : 'sr-only'}>
        {fields.refusal}
      </p>
    </div>
  );
}
