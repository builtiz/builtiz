'use client';

import { caretAtEnd, typedBeforeCode } from '../lib/early-text';
import { ArrowLeft, Ellipsis, Plus } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { UNDO_SECONDS, type Post, type SocialAccount, type SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { offerUndo } from '../lib/delete-draft';
import { TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { backAddress, writeListAddress } from '../lib/calendar-address';
import { dayOf, takenTimes, upcomingRange } from '../lib/calendar-dates';
import { useCalendarRange } from '../lib/calendar-store';
import { targetsChanged } from '../lib/calendar-moves';
import { nextFreeTime } from '../lib/next-free-time';
import { markedParts } from '../lib/posted-text';
import {
  actionsFor,
  alreadyScheduledAll,
  changeWholeTimeWithUndo,
  copyToNewDraft,
  dismissWholeUnapplied,
  moveWholeToDraftsWithUndo,
  offerWholeUpdateAfterLeaving,
  postingSoonAll,
  postNowMessageShown,
  scheduledAll,
  takeAccountOff,
  undoAllAboutToPost,
  updateWholeShown,
  watchPost,
} from '../lib/post-actions';
import { aboutToPostAll, wholeLeavingOffer, wholePane } from '../lib/post-rows';
import { chipStates, lockedChipWords, type ChipState } from '../lib/post-targets';
import { chosenNetworks, counters, FIT_AGAIN, limitLine, limitWords, markFrom, overNotice, sharedAgainWords, withoutVersion, withVersion, wordsFor, wordsTabs, writeVersion, writeVersionLabel, type WordsTab } from '../lib/network-words';
import {
  chooseAll,
  chooseNone,
  chooseOnly,
  countLine,
  GOES_NOWHERE,
  keptRailWidth,
  leftOutOf,
  notGoingWords,
  nowGoesTo,
  onlyWords,
  onWords,
  pressNetwork,
  pressRange,
  RAIL_RESET,
  railNetworks,
  railWidth,
  railWidthKey,
  withoutLeftOut,
  type Fix,
  type LastOn,
} from '../lib/network-rail';
import { LONG_MS } from '../lib/toast-time';
import { useNow } from '../lib/use-now';
import { connectAddress, openConnectForm, SOCIAL_ACCOUNTS } from '../lib/connect-form';
import { addToPostOffer, addToPostWhen, mainButton, msUntilSoon, nextTimerWait, postsMade, pressesMainButton, scheduleWhatFits, whatFits, type TargetAccount } from '../lib/schedule-actions';
import { ACCOUNTS_NOT_READ, ACCOUNTS_NOT_READ_NOW, connectedOf, PLACE_CHANGED, PLACE_CHANGED_NOW, placeLine, waitsForNetwork, waitsForReconnect } from '../lib/social-accounts';
import { loadSocialAccounts, socialAccountsRead, useSocialAccounts } from '../lib/social-accounts-store';
import { say } from '../lib/toasts';
import { usePostTargets } from '../lib/use-post-targets';
import { type LocalTime } from '../lib/schedule-times';
import { timeFields, unappliedWords } from '../lib/composer-time';
import { theSession } from '../lib/session-store';
import { ensureZone, useTimeZone } from '../lib/time-zone';
import { Input } from '@/components/ui/input';
import { PostPreviews, type PreviewItem } from './composer-preview';
import { NetworkIcon } from './network-mark';
import { NetworkRail, RailFirstUse, RailWaiting, type Dock, type RailActions } from './network-rail';
import { AccountChip, QuietLink } from './network-rail-panels';
import { RailDivider } from './rail-divider';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { PostRowsPane } from './post-rows-pane';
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

/** A post that waits for its time or went out: Schedule leaves its account as it is. */
const isLive = (post: Pick<Post, 'state'>) => post.state !== 'failed' && post.state !== 'on_hold';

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
 *
 * One post can go to several social accounts: one chip per account above the words, a counter per chosen network,
 * each network's own words in a tab of its own, a preview per network, and one press that names where it posts.
 * What each shows is plain code (lib/post-targets.ts, lib/network-words.ts, lib/schedule-actions.ts, lib/post-rows.ts).
 */
export function Composer({ draftId, startAt, panel }: { draftId?: string; startAt?: number | null; panel?: ComposerPanel }) {
  const router = useRouter();
  // A post opened from the Calendar goes back to the view it was opened from (`?back=`).
  const backTo = backAddress(useSearchParams().get('back'));
  const { saver, draft } = useDraftSaver(draftId, panel?.onCreated);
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
  const wordsPaneId = useId();
  const { phase, saveState, title, text, versions, exists, other, posts } = draft;
  // Everything this pane schedules belongs to the account that opened it, as its saver does.
  const [owner] = useState(() => theSession().account());
  const zone = useTimeZone();
  /** The time a suggested time in the Calendar asked for, kept from when the draft opened. */
  const [askedAt] = useState<number | null>(() => startAt ?? null);
  const [scheduling, setScheduling] = useState(false);
  /** The account an "Add to this post" or "Try again" press works on. */
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  // Where the post goes: one chip per social account, and the set chosen for this draft (lib/post-targets.ts).
  const social = useSocialAccounts();
  const ready = social.status === 'ready';
  const targets = usePostTargets(owner, draft, social);
  const chips = useMemo(() => chipStates(social.accounts, targets.chosen, posts), [social.accounts, targets.chosen, posts]);
  /** The accounts the chips show pressed: chosen, or already holding a post of this draft. */
  const pressed = useMemo(() => chips.filter((chip) => chip.pressed).map((chip) => chip.account), [chips]);
  const connected = connectedOf(social.accounts).length;
  const words = useMemo(() => ({ text, versions }), [text, versions]);
  const networks = chosenNetworks(pressed);
  /** No account can be chosen and none is: the post goes to the test network, as before accounts existed. */
  const onTest = ready && pressed.length === 0 && connected === 0;
  // No account chosen while some are connected: no counter until one is (the button says to choose).
  const counted = counters(onTest ? ['test'] : networks, words);
  const pane = wholePane({ text, versions, posts });
  const plan = mainButton({ chosen: pressed, connected, draft: words, now: false, posts });
  const left = whatFits(pressed, words, posts).left;
  const addable = addToPostOffer(posts, pressed).filter((account): account is SocialAccount => 'avatarUrl' in account);
  /** What the press compares with: the accounts the chips showed. */
  const shownTargets = useRef<TargetAccount[]>([]);
  shownTargets.current = pressed;

  // The words in the editor: the shared words, or one network's own (a version) in its tab.
  const [tab, setTab] = useState<WordsTab>('shared');
  /** Set by "Write a … version", "Use the shared words again" and its Undo: the words that show next take the keyboard. Not by a tab press. */
  const focusWords = useRef(false);
  /** What the status under the words said last: a limit passed, or the words fitting again. */
  const overSaid = useRef<string | null>(null);
  /** The Undo of "Use the shared words again" acts on this draft's saver: it goes when the draft closes. */
  const sharedAgainToast = useId();
  useEffect(() => () => void toast.dismiss(sharedAgainToast), [sharedAgainToast, saver]);
  const tabs = wordsTabs(networks, words);
  const activeTab: WordsTab = tabs.includes(tab) ? tab : 'shared';
  const shownWords = activeTab === 'shared' ? text : wordsFor(activeTab, words);
  /** The one quiet line under the words (lib/network-words.ts `limitLine`). */
  const limit = ready
    ? limitLine(counted, activeTab)
    : { over: null, fit: null, quiet: social.status === 'failed' ? 'Your words are saved as you type. Scheduling waits until your social accounts load.' : 'Your words are saved as you type.' };

  // The rail beside the words: one mark per connected network, the one count, what is left out (lib/network-rail.ts).
  const rail = useMemo(() => railNetworks(chips, words, posts), [chips, words, posts]);
  const count = countLine(rail);
  const leftOut = leftOutOf(rail);
  /** One network connected: there is nothing to choose between, so the rail is the preview, with its accounts on top. */
  const solo = ready && rail.length === 1;
  const [dock, setDock] = useState<Dock>(null);
  const [railMode, setRailMode] = useState<'choose' | 'preview'>('choose');
  const [previewShown, setPreviewShown] = useState<SocialNetwork | 'all' | null>(null);
  /** Each network's accounts last on this post, so turning it on again restores them. */
  const lastOn = useRef<LastOn>({});
  /** The network pressed last: Shift and a press reach from it. */
  const anchor = useRef<SocialNetwork | null>(null);
  /** Told to screen readers when no message is shown (a network turned on). */
  const [railSaid, setRailSaid] = useState('');
  const railToast = useId();
  useEffect(() => () => void toast.dismiss(railToast), [railToast]);
  /** The count line a set of chosen ids would show. */
  const lineFor = useCallback((ids: readonly string[]) => countLine(railNetworks(chipStates(social.accounts, ids, posts), words, posts)).line, [social.accounts, posts, words]);
  /** A change to the whole set at once, with one Undo that puts the set before back. */
  const chooseWithUndo = useCallback(
    (next: string[], message: string | null) => {
      const before = targets.choice.chosen();
      // Nothing changed (a network on only through its posts): no message, nothing to undo.
      if (next.length === before.length && next.every((id, index) => id === before[index])) return;
      targets.choice.set(next);
      if (!message) return;
      say(message, { id: railToast, duration: LONG_MS, action: { label: 'Undo', onClick: () => targets.choice.set(before) } });
    },
    [railToast, targets.choice],
  );

  // The rail's width is the person's, kept in this browser for the account (it holds only a number).
  const [railAsked, setRailAsked] = useState(() => {
    try {
      return owner ? keptRailWidth(window.localStorage.getItem(railWidthKey(owner))) : keptRailWidth(null);
    } catch {
      return keptRailWidth(null);
    }
  });
  const split = useRef<HTMLDivElement>(null);
  /** The room the words and the rail share, measured; wide until it is. */
  const [room, setRoom] = useState(1280);
  useLayoutEffect(() => {
    const element = split.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setRoom(Math.round(element.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [phase]);
  const railW = railWidth(railAsked, room);
  const onRailWidth = useCallback(
    (next: number, keep: boolean) => {
      setRailAsked(next);
      if (!keep || !owner) return;
      try {
        window.localStorage.setItem(railWidthKey(owner), String(next));
      } catch {
        // A browser that keeps nothing still resizes; the width is just not kept.
      }
    },
    [owner],
  );

  // Posts about to be posted (Post now, or their time is here): the pane says so and offers Undo, not a time to change.
  const [soon, setSoon] = useState(false);
  const firstWaiting = pane.waiting[0] ?? null;
  const soonAt = firstWaiting?.publishAt ?? null;
  useEffect(() => {
    let timer: number | undefined;
    // A timer keeps at most about 24 days (lib/schedule-actions.ts `nextTimerWait`): for a post further ahead it
    // is set again each time it fires, until the post's time is near.
    const arm = () => {
      const wait = msUntilSoon(soonAt ? { state: 'scheduled', publishAt: soonAt } : null, Date.now());
      setSoon(wait === 0);
      if (wait === null || wait === 0) return;
      timer = window.setTimeout(arm, nextTimerWait(wait));
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [soonAt]);
  // Every waiting post whose time is here too (Post now gives each account its own second).
  const soonPosts = useMemo(() => (soon ? pane.waiting.filter((post) => msUntilSoon(post, Date.now()) === 0) : []), [pane.waiting, soon]);
  // Their time came while this pane was open: read them again until they are posted, so the pane says so by itself.
  useEffect(() => {
    for (const post of soonPosts) watchPost(post, owner);
  }, [soonPosts, owner]);
  // Edits the posts do not have yet keep the row with Update post in view, even in the last seconds. A post its
  // network asked Builtiz to wait with is not posted "in a few seconds": its own row says what it waits for.
  const aboutToPost = soonPosts.length > 0 && !pane.changed && !soonPosts.some((post) => waitsForNetwork(post));
  const soonLine = aboutToPostAll(soonPosts, soonPosts.some((post) => postNowMessageShown(post.id)));
  const [copying, setCopying] = useState(false);
  // Where the keyboard goes after Schedule and after Move to drafts: the pane's main button, else its date field.
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const focusMain = useCallback(() => (mainButtonRef.current ?? dateField.current ?? titleField.current)?.focus(), []);
  // A refusal about the words is about the words as they were: new typing clears it.
  useEffect(() => setActionProblem(null), [text, versions]);

  // "Add to this post" at the post's own time, or now (lib/schedule-actions.ts `addToPostWhen`).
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

  /**
   * One press: Schedule at `at` the date and time fields show, or Post now (`'now'`), on the accounts the chips show
   * whose words fit (`only`: one account alone, for "Add to this post" and "Try again"). A post never goes somewhere
   * this pane did not name: the social accounts are read again, and when they are not what the chips showed, nothing
   * is sent and the chips show what is true. Answers a sentence when nothing was sent.
   */
  const press = useCallback(
    async (at: number | 'now', only: TargetAccount | null = null): Promise<string | null> => {
      const now = at === 'now';
      let accountZone: string;
      try {
        // The first post of an account saves its zone, so every time after this has one zone to be in.
        accountZone = await ensureZone(owner, zone.saved);
      } catch {
        return now ? "Builtiz couldn't save your time zone, so nothing was posted. Try again." : "Builtiz couldn't save your time zone, so nothing was scheduled. Try again.";
      }
      await targets.choice.flush();
      const shown = only ? [only] : shownTargets.current;
      const read = await socialAccountsRead();
      if (!read) return now ? ACCOUNTS_NOT_READ_NOW : ACCOUNTS_NOT_READ;
      const readConnected = connectedOf(read.accounts).length;
      const current = shown.flatMap((account) => read.accounts.filter((one) => one.id === account.id && one.state !== 'disconnected'));
      if (targetsChanged(shown, current) || (!only && (connected === 0) !== (readConnected === 0))) return now ? PLACE_CHANGED_NOW : PLACE_CHANGED;
      const before = saver.snapshot().posts;
      const result = await scheduleWhatFits(actionsFor(owner), saver, at, { chosen: current, connected: readConnected });
      if (!result.ok) return result.message;
      const all = result.value.posts;
      const made = postsMade(all, result.value.targets);
      // A failed post or one on hold on an account sent again is set aside by the API for the new one.
      const replaced = before.filter((post) => !isLive(post) && !all.some((one) => one.id === post.id)).map((post) => post.id);
      if (result.value.existed || made.length === 0) alreadyScheduledAll(all, owner);
      else if (now) postingSoonAll(made, all, owner, { writeAnother, replaced, left: result.value.left });
      else scheduledAll(made, all, accountZone, owner, { writeAnother, replaced, left: result.value.left });
      if (!only && made[0]) afterScheduling(made[0]);
      return null;
    },
    [afterScheduling, connected, owner, saver, targets.choice, writeAnother, zone.saved],
  );

  /** The blue button (or Post now): Schedule on what fits, at the time the fields show. */
  const scheduleAt = useCallback(
    async (at: number | 'now') => {
      if (scheduling) return;
      setActionProblem(null);
      setScheduling(true);
      const problem = await press(at);
      setScheduling(false);
      if (problem) return setActionProblem(problem);
      // The keyboard goes to the button that shows now, not to the page.
      if (!panel) requestAnimationFrame(focusMain);
    },
    [focusMain, panel, press, scheduling],
  );

  /** A pressed chip whose account's post still waits: that account comes off this post, with Undo. */
  const onTakeOff = useCallback(
    (account: SocialAccount) => {
      const post = saver.snapshot().posts.find((one) => one.socialAccount?.id === account.id && (one.state === 'scheduled' || one.state === 'on_hold'));
      if (!post) return;
      void takeAccountOff(post, RULES[account.network].name, owner, {
        posts: () => saver.snapshot().posts,
        setPosts: (list) => saver.setPosts(list),
        unchoose: () => {
          if (targets.choice.chosen().includes(account.id)) targets.choice.toggle(account.id);
        },
        choose: () => {
          if (!targets.choice.chosen().includes(account.id)) targets.choice.toggle(account.id);
        },
      });
    },
    [owner, saver, targets.choice],
  );

  /** "Add to this post" or "Try again on LinkedIn": that one account alone. */
  const onOne = useCallback(
    async (account: TargetAccount, at: number | 'now') => {
      if (addingTo) return;
      setActionProblem(null);
      setAddingTo(account.id);
      const problem = await press(at, account);
      setAddingTo(null);
      if (problem) setActionProblem(problem);
    },
    [addingTo, press],
  );

  /**
   * Update post: one press puts whatever changed into every waiting post, the words first and then the time (`at`,
   * when the fields ask for another one), with Undo for the time. Answers a sentence when the time was not changed.
   */
  const onUpdate = useCallback(
    async (at: number | null): Promise<string | null> => {
      const id = saver.snapshot().id;
      if (!id || updating) return null;
      setActionProblem(null);
      setUpdating(true);
      const snap = saver.snapshot();
      if (wholePane(snap).changed) {
        const problem = await updateWholeShown(saver, id, zone.shown, owner, at === null);
        if (problem) {
          setUpdating(false);
          setActionProblem(problem);
          return null;
        }
      }
      const problem = at === null ? null : await changeWholeTimeWithUndo(wholePane(saver.snapshot()).waiting, at, zone.shown, owner);
      setUpdating(false);
      return problem;
    },
    [owner, saver, updating, zone.shown],
  );

  // Leaving a post whose waiting posts lack the newest words: a message that stays offers "Update post", so edits
  // never silently stay out of the post. Opening the post again takes the message away.
  const leaving = useRef({ zone: zone.shown, owner });
  leaving.current = { zone: zone.shown, owner };
  const openId = exists ? draft.id : null;
  useEffect(() => {
    if (openId) dismissWholeUnapplied(openId);
  }, [openId]);
  /** The time the fields ask for while it is not the post's: said on leaving, so it is never dropped in silence. */
  const chosenTime = useRef<number | null>(null);
  const left_ = useRef(false);
  useEffect(() => {
    left_.current = false;
    return () => {
      left_.current = true;
      void saver.flush().then(() => {
        // Only when the pane is really gone (in development React draws a screen twice, and it is still here).
        if (!left_.current) return;
        const offer = wholeLeavingOffer(saver.snapshot(), chosenTime.current, Date.now());
        if (offer) offerWholeUpdateAfterLeaving(offer, leaving.current.zone, leaving.current.owner);
      });
    };
  }, [saver]);

  const onMoveToDrafts = useCallback(() => {
    const id = saver.snapshot().id;
    if (!id) return;
    setActionProblem(null);
    void moveWholeToDraftsWithUndo(id, owner).then((moved) => {
      // The keyboard goes to the Schedule button that comes back, not to the page.
      if (moved) requestAnimationFrame(focusMain);
    });
  }, [focusMain, owner, saver]);

  const onCopy = useCallback(async () => {
    if (copying) return;
    setActionProblem(null);
    setCopying(true);
    const { title: words_, text: newer, versions: own } = saver.snapshot();
    const id = await copyToNewDraft({ title: words_, text: newer, versions: own }, owner);
    setCopying(false);
    if (!id) return setActionProblem("Builtiz couldn't copy your changes to a new draft. Nothing was changed. Try again.");
    // Over the Calendar the copy opens in the same panel.
    if (panel) panel.onOpen(id);
    else router.push(`/drafts/${id}`);
  }, [copying, owner, panel, router, saver]);

  const changeText = useCallback((next: string) => saver.change({ text: next }), [saver]);
  /** Typing in a network's own tab changes only that network's words. */
  const changeWords = useCallback(
    (next: string) => {
      if (activeTab === 'shared') return saver.change({ text: next });
      saver.change({ versions: { ...saver.snapshot().versions, [activeTab]: next } });
    },
    [activeTab, saver],
  );

  /** "Write a Bluesky version": a copy of the shared words, the network's own from now on, opened in its tab. */
  const onWriteVersion = useCallback(
    (network: SocialNetwork) => {
      const snap = saver.snapshot();
      saver.change({ versions: writeVersion(network, snap) });
      focusWords.current = true;
      setTab(network);
    },
    [saver],
  );

  /** "Use the shared words again": at once, with Undo, which puts the exact words back (saved like typing). */
  const onUseShared = useCallback(
    (network: SocialNetwork) => {
      const { versions: rest, removed } = withoutVersion(network, saver.snapshot().versions);
      if (removed === null) return;
      saver.change({ versions: rest });
      focusWords.current = true;
      setTab('shared');
      // As long as every other Undo: the short default went before a person could reach the button (24 Nov).
      say(sharedAgainWords(network), {
        id: sharedAgainToast,
        duration: UNDO_SECONDS * 1000,
        action: {
          label: 'Undo',
          onClick: () => {
            saver.change({ versions: withVersion(network, saver.snapshot().versions, removed) });
            focusWords.current = true;
            setTab(network);
          },
        },
      });
    },
    [saver, sharedAgainToast],
  );

  /** A press on an account's chip in the rail: on or off; a waiting post comes off with Undo; a posted one says so. */
  const onAccount = useCallback(
    (chip: ChipState<SocialAccount>) => {
      const { account, locked, postState } = chip;
      if (!locked) return targets.choice.toggle(account.id);
      if (postState === 'scheduled' || postState === 'on_hold') return onTakeOff(account);
      say(lockedChipWords(RULES[account.network].name, postState ?? ''));
    },
    [onTakeOff, targets.choice],
  );

  /** A fix from the rail or the left-out list: a version of its own, its own words, or the shared words again. */
  const onFix = useCallback(
    (fix: Fix, network: SocialNetwork) => {
      if (fix === 'write') return onWriteVersion(network);
      if (fix === 'shared') return onUseShared(network);
      focusWords.current = true;
      setTab(network);
    },
    [onUseShared, onWriteVersion],
  );

  const railActions: RailActions = {
    onNetwork: (network, range) => {
      const chosen = targets.choice.chosen();
      const from = anchor.current;
      anchor.current = network;
      if (range && from && from !== network) {
        const next = pressRange(chosen, rail, from, network, lastOn.current);
        lastOn.current = next.last;
        return chooseWithUndo(next.chosen, next.chosen.length === 0 ? GOES_NOWHERE : nowGoesTo(lineFor(next.chosen)));
      }
      const next = pressNetwork(chosen, rail, network, lastOn.current);
      lastOn.current = next.last;
      if (next.on) {
        // The mark shows it: no message over the marks, only words for screen readers.
        targets.choice.set(next.chosen);
        setRailSaid(onWords(network, lineFor(next.chosen)));
        return;
      }
      chooseWithUndo(next.chosen, notGoingWords([network]));
    },
    onAll: () => {
      const next = chooseAll(targets.choice.chosen(), rail);
      chooseWithUndo(next, nowGoesTo(lineFor(next)));
      // The button pressed goes away: the keyboard moves to the other one.
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-rail-none]')?.focus());
    },
    onNone: () => {
      const next = chooseNone(targets.choice.chosen(), rail, lastOn.current);
      lastOn.current = next.last;
      setDock((open) => (open?.kind === 'left-out' ? null : open));
      chooseWithUndo(next.chosen, GOES_NOWHERE);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-rail-all]')?.focus());
    },
    onOnly: (network) => {
      const before = targets.choice.chosen();
      const next = chooseOnly(before, rail, network, lastOn.current);
      lastOn.current = next.last;
      const changed = next.chosen.length !== before.length || next.chosen.some((id) => !before.includes(id));
      if (changed) chooseWithUndo(next.chosen, onlyWords(network));
    },
    onPostWithout: () => {
      const next = withoutLeftOut(targets.choice.chosen(), rail, lastOn.current);
      lastOn.current = next.last;
      setDock(null);
      chooseWithUndo(next.chosen, notGoingWords(leftOut.map((one) => one.network)));
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-network-mark][tabindex="0"]')?.focus());
    },
    onAccount,
    onFix,
    onSeePreview: (network) => {
      setPreviewShown(network);
      setRailMode('preview');
    },
  };

  /** "See the fixes" under the words: the left-out list opens in the rail and takes the keyboard. */
  const seeFixes = useCallback(() => {
    setRailMode('choose');
    setDock({ kind: 'left-out' });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-left-out-close]')?.focus());
  }, []);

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

  /** Until the editor's code has arrived: a plain text box in the editor's place and size, bound to the shared words. */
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
      className="block min-h-48 w-full resize-none bg-transparent p-0 text-title leading-7 outline-none placeholder:text-muted-foreground [overflow-wrap:anywhere]"
    />
  );

  const firstPost = posts[0] ?? null;
  const listOf = (post: Post) => (post.state === 'posted' ? 'posted' : post.state === 'failed' ? 'failed' : 'scheduled');
  const busy = scheduling || updating;
  // The previews: each pressed account, with the words its network posts (once posted, the words that went).
  const previews: PreviewItem[] = pressed.map((account) => {
    const own = posts.find((post) => post.socialAccount?.id === account.id);
    return { key: account.id, network: account.network, account, words: !pane.editable && own ? own.text : wordsFor(account.network, words) };
  });
  // Accounts shown that need reconnecting: the post waits on hold for them, and the form opens over this post.
  const waiting = pressed.filter((account) => account.state === 'needs_reconnecting' && !posts.some((post) => post.socialAccount?.id === account.id && isLive(post)));
  // The line under the date and time: where it appears when the button cannot name it (the test network).
  const placeWords = !ready ? '' : plan.testNetwork ? placeLine(null, social.accounts.length) : '';
  // Said once when the words pass a limit, and once when they fit again; an emptied region would say nothing.
  const overNow = overNotice(counted);
  if (overNow) overSaid.current = overNow;
  else if (overSaid.current) overSaid.current = FIT_AGAIN;
  const over = overSaid.current;
  /** Words for a network: the tab line shows with two or more connected networks, or once one has its own words. */
  const showTabs = pane.editable && (rail.length > 1 || tabs.length > 1);
  /** The chosen networks that post the shared words: each can get its own. */
  const sharing = networks.filter((network) => !tabs.includes(network));
  const connectLink = social.turnedOn ? (
    <Link
      href={social.offered.length === 1 && social.offered[0] === 'bluesky' ? connectAddress() : SOCIAL_ACCOUNTS}
      data-slot="quiet-link"
      className="rounded-sm text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      {social.offered.length === 1 && social.offered[0] === 'bluesky' ? 'Connect Bluesky' : 'Connect a social account'}
    </Link>
  ) : null;
  const waitsLines =
    waiting.length > 0 ? (
      <div className="flex flex-col gap-1.5 px-2 pt-2">
        {waiting.map((account) => (
          <WaitsLine key={account.id} account={account} />
        ))}
      </div>
    ) : null;
  /** Why a network is left out, over its preview, with its fixes. */
  const previewProblem = (one: (typeof rail)[number]) => (
    <div className="flex flex-col gap-1.5 text-xs">
      <p className="text-not-posted-foreground">{one.problem?.sentence}</p>
    </div>
  );
  const previewPane = (
    <PostPreviews
      items={previews}
      rail={rail}
      shown={previewShown}
      onShow={setPreviewShown}
      onChoose={solo ? null : () => setRailMode('choose')}
      problem={previewProblem}
      solo={solo}
      // Stage B: the link card goes here (`extra`).
    />
  );

  /** The words of the open tab (or the post's own, once they cannot change). */
  const wordsField = (
    <div className={FIELD}>
      <span id={textId} className="sr-only">
        {activeTab === 'shared' ? 'Text' : `${RULES[activeTab].name} text`}
      </span>
      {!pane.editable ? (
        // The post's own words: what went, or was meant to go. They cannot be changed here any more.
        <p className="min-h-48 text-title leading-7 whitespace-pre-wrap [overflow-wrap:anywhere]">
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
            key={`${activeTab} ${draft.textReplacements}`}
            initialText={shownWords}
            onChange={changeWords}
            limit={markFrom(activeTab, onTest || pressed.length === 0 ? [] : networks, words)}
            placeholder="Write what you want to say."
            labelledBy={textId}
            describedBy={countId}
            autoFocus={(!draftId && draft.textReplacements === 0) || earlyFocus.current || focusWords.current}
          />
        </Suspense>
      ) : (
        earlyEditor
      )}
      {/* Read aloud once, at the moment the words pass a limit or come back under it. */}
      <span role="status" className="sr-only">
        {over}
      </span>
    </div>
  );

  /** Under the words: one quiet line, how much room is left, and only the problems the words cause. */
  const limitRow = pane.editable ? (
    <div className="flex min-h-[52px] flex-none flex-col justify-center gap-1 py-3 text-xs">
      {/* The editor's description: the line's words alone, never the button beside them. */}
      <span id={countId} className="sr-only">
        {limitWords(limit)}
      </span>
      {limit.over ? (
        <p aria-hidden="true" className="tabular-nums">
          <span className="font-medium text-not-posted-foreground">{limit.over}</span>
          {leftOut.length > 0 && !solo ? (
            <>
              {' · '}
              <QuietLink onClick={seeFixes}>See the fixes</QuietLink>
            </>
          ) : null}
        </p>
      ) : null}
      {limit.fit ? (
        <p aria-hidden="true" className="text-muted-foreground tabular-nums">
          {limit.fit}
        </p>
      ) : null}
      {limit.quiet ? (
        <p aria-hidden="true" className="text-muted-foreground">
          {limit.quiet}
        </p>
      ) : null}
    </div>
  ) : null;

  /** The tab line over the words: "Shared words", each network with its own, and the way to give one its own. */
  const tabLine = showTabs ? (
    <div className="@container/tabline flex min-w-0 items-end gap-6 border-b">
      <TabsList aria-label="Words for" variant="line" className="h-auto min-w-0 shrink overflow-x-auto pb-1.5 pointer-coarse:h-11">
        {tabs.map((name) => {
          const mine = name === 'shared' ? null : counted.find((one) => one.network === name);
          return (
            <TabsTrigger key={name} value={name} className="flex-none px-0 pr-4 text-body font-medium" title={name === 'shared' ? 'Every chosen network posts these, unless it has its own' : undefined}>
              {name === 'shared' ? (
                <>
                  Shared words
                  {tabs.length > 1 && sharing.length > 0 ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{sharing.length === 1 ? '1 network' : `${sharing.length} networks`}</span> : null}
                </>
              ) : (
                <>
                  <NetworkIcon network={name} className="size-4" />
                  {RULES[name].name}
                  {mine && mine.over > 0 ? <span className="text-xs font-normal text-not-posted-foreground tabular-nums">{`${mine.over.toLocaleString('en-US')} over`}</span> : null}
                </>
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
      {tabs.length === 1 ? <span className="hidden min-w-0 truncate pb-2.5 text-xs text-muted-foreground @min-[420px]/tabline:block">Every network posts these</span> : null}
      {sharing.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="ml-auto mb-1 flex-none text-body text-ink-secondary pointer-coarse:h-11" title="One network posts different words">
              <Plus aria-hidden="true" />
              <span className="@min-[520px]/tabline:hidden">Own words</span>
              <span className="hidden @min-[520px]/tabline:inline">Own words for a network</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {sharing.map((network) => (
              <DropdownMenuItem key={network} onSelect={() => onWriteVersion(network)}>
                <NetworkIcon network={network} className="size-4" />
                {writeVersionLabel(network)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  ) : null;

  /** The rail: where the post goes (or, with one network, how it looks), beside the words. */
  const railBody = !ready ? (
    <RailWaiting failed={social.status === 'failed'} onRetry={() => loadSocialAccounts()} />
  ) : rail.length === 0 ? (
    social.turnedOn ? (
      <RailFirstUse connect={connectLink} />
    ) : (
      <div className="flex flex-col gap-1 px-4 pt-3.5 pb-4">
        <p className="text-xs text-muted-foreground">Posting to</p>
        <p className="text-lead font-semibold tracking-[-0.01em]">{RULES.test.name}</p>
      </div>
    )
  ) : solo ? (
    <div className="flex flex-col">
      <div className="flex flex-col gap-1 px-4 pt-3 pb-2.5">
        <p className="text-xs text-muted-foreground">Posting to</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <NetworkIcon network={rail[0]!.network} className="size-6" />
          <span className="font-semibold">{RULES[rail[0]!.network].name}</span>
          <span role="group" aria-label="Post to" className="flex flex-wrap gap-1">
            {rail[0]!.accounts.map((chip) => (
              <AccountChip key={chip.account.id} chip={chip} onPress={onAccount} />
            ))}
          </span>
        </div>
        {waitsLines}
      </div>
      <div className="border-t">{previewPane}</div>
    </div>
  ) : (
    <div className="flex flex-col">
      <Tabs value={railMode} onValueChange={(next) => setRailMode(next as 'choose' | 'preview')} className="gap-0">
        <TabsList aria-label="This side shows" className="mx-4 mt-3 w-auto pointer-coarse:h-11">
          <TabsTrigger value="choose">Posting to</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>
        <TabsContent value="preview" className="mt-2.5 border-t">
          {previewPane}
        </TabsContent>
        <TabsContent value="choose">
        <NetworkRail
          rail={rail}
          chosen={targets.chosen}
          count={count}
          dock={dock}
          onDock={setDock}
          actions={railActions}
          below={waitsLines}
          // Stage B: `saved` (the "Saved choices" chips) and `saveAction` ("Save this choice") go here.
        />
        </TabsContent>
      </Tabs>
    </div>
  );

  return (
    <Section aria-label="Open draft" className="@container/compose flex-1">
      {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
      <div className={`flex min-h-pane-header items-center gap-3 border-b px-4 py-2 ${panel ? 'justify-end' : 'justify-between'}`}>
        {/* Wide, where the list sits beside it, the bar names what is open instead of the way back. */}
        <h2 className={panel ? 'hidden' : 'hidden text-lead font-semibold lg:block'}>{!exists ? 'New post' : posts.length > 0 ? 'Post' : 'Draft'}</h2>
        <Button variant="ghost" size="sm" asChild className={panel ? 'hidden' : '-ml-2 lg:hidden'}>
          <Link href={firstPost ? (backTo ?? writeListAddress(listOf(firstPost))) : '/'}>
            <ArrowLeft aria-hidden="true" />
            {firstPost ? (backTo ? 'Calendar' : firstPost.state === 'posted' ? 'Posted' : firstPost.state === 'failed' ? 'Failed' : 'Scheduled') : 'All drafts'}
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Seen, not read aloud: it changes on every pause in typing. A save that fails is announced by its notice. */}
          <span className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            {saveState === 'saved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-posted-foreground" /> : null}
            {saveState === 'saving' || saveState === 'unsaved' ? <span aria-hidden="true" className="size-1.5 rounded-full bg-needs-you-mark" /> : null}
            {saveState === 'saving' ? 'Saving…' : null}
            {saveState === 'saved' ? (pane.changed ? 'Edits saved · post not updated' : 'Saved') : null}
            {saveState === 'unsaved' ? 'Not saved yet' : null}
          </span>
          {exists && posts.length === 0 ? (
            <Button variant="secondary" size="sm" disabled={deleting} onClick={() => void onDelete()}>
              Delete draft
            </Button>
          ) : null}
          {posts.some((post) => post.state === 'scheduled' || post.state === 'failed' || post.state === 'on_hold') ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="More for this post" className="pointer-coarse:size-11">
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

      {/* The words and the rail. Wide (832 px and more), side by side with a line to drag between them; narrower, the rail sits over the words. */}
      <div
        ref={split}
        className="flex flex-1 flex-col @min-compose-split/compose:flex-row"
        style={{ ['--rail-w' as string]: `${railW}px` }}
        // Command or Control with Enter, from the title or the text, presses the pane's main button (Schedule,
        // Update post), unless it is waiting or refused. Caught before the editor makes a new line.
        onKeyDownCapture={(event) => {
          if (!pressesMainButton(event)) return;
          // A held key repeats: one press, one action.
          if (event.repeat) return void event.preventDefault();
          event.preventDefault();
          event.stopPropagation();
          const main = mainButtonRef.current;
          if (main && main.getAttribute('aria-disabled') !== 'true' && !main.hasAttribute('data-refused')) main.click();
        }}
      >
        <div id={wordsPaneId} className="@container/words order-2 flex min-w-0 flex-1 flex-col px-5 pt-6 sm:px-8 @min-compose-split/compose:order-1 @min-compose-split/compose:pt-7 @min-[1100px]/compose:px-12">
          {/* One row per account, with what each needs: post state, at the words' left edge (the rail is for choosing). */}
          <div className="-mx-5 mb-4 empty:hidden sm:-mx-8 @min-[1100px]/compose:-mx-12">
            <PostRowsPane
              wide="max-w-none! px-5! sm:px-8! @min-[1100px]/compose:px-12!"
              posts={posts}
              zone={zone.shown}
              owner={owner}
              addable={addable}
              busy={addingTo}
              onTryAgain={(post) => {
                const account = social.accounts.find((one) => one.id === post.socialAccount?.id && one.state !== 'disconnected');
                // Every press answers: an account no longer here says so instead of doing nothing.
                if (account) void onOne(account, 'now');
                else setActionProblem(PLACE_CHANGED_NOW);
              }}
              onAdd={(account) => void onOne(account, addToPostWhen(posts, Date.now()))}
            />
          </div>
          <div className="flex flex-col gap-4">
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
                    {Object.entries(other.versions).map(([network, own]) => (
                      <span key={network} className="mt-1 block max-h-24 overflow-y-auto whitespace-pre-wrap">
                        <span className="text-xs font-semibold text-ink-secondary">{`${RULES[network as SocialNetwork].name}: `}</span>
                        {own}
                      </span>
                    ))}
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
          </div>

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
              className="w-full bg-transparent text-display font-semibold tracking-[-0.02em] outline-none placeholder:font-normal placeholder:text-muted-foreground"
              onChange={(event) => saver.change({ title: event.target.value })}
            />
            <span id={titleId} className="sr-only">
              Only you see the title.
            </span>
          </div>

          {/* The tab line is always there with two networks or more; the words are the open tab's panel. */}
          {showTabs ? (
            // Arrow keys move between tabs; Enter, Space or a click opens one, so the keyboard is never pulled into the words.
            <Tabs value={activeTab} onValueChange={(next) => setTab(next as WordsTab)} activationMode="manual" className="mt-4 flex flex-1 flex-col gap-0">
              {tabLine}
              {activeTab !== 'shared' ? (
                <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>{`${RULES[activeTab].name} posts these words, not the shared words.`}</span>
                  <QuietLink onClick={() => onUseShared(activeTab)}>Use the shared words again</QuietLink>
                </p>
              ) : null}
              <TabsContent value={activeTab} forceMount className="mt-5 flex-1 text-base">
                {wordsField}
              </TabsContent>
            </Tabs>
          ) : (
            <div className="mt-5 flex-1">
              <span className="sr-only">Words</span>
              {wordsField}
            </div>
          )}
          {limitRow}
        </div>

        <div className="order-3 hidden @min-compose-split/compose:flex">
          <RailDivider width={railW} room={room} onWidth={onRailWidth} onReset={() => setRailSaid(RAIL_RESET)} controls={wordsPaneId} />
        </div>

        {/* The rail. Esc goes back: from the preview to Posting to, and shuts what is open under the marks. */}
        <aside
          aria-label={solo ? 'Where this post goes, and how it looks' : railMode === 'preview' ? 'How this post looks' : 'Where this post goes'}
          className="order-1 flex-none border-b bg-rail @min-compose-split/compose:order-4 @min-compose-split/compose:w-(--rail-w) @min-compose-split/compose:border-b-0 @min-compose-split/compose:border-l"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            if (railMode === 'preview' && !solo) {
              event.preventDefault();
              setRailMode('choose');
              return;
            }
            if (dock) {
              event.preventDefault();
              const was = dock;
              setDock(null);
              requestAnimationFrame(() =>
                document.querySelector<HTMLElement>(was.kind === 'left-out' ? '[data-left-out]' : `[data-network-mark][data-network="${was.network}"]`)?.focus(),
              );
            }
          }}
        >
          <div className="@min-compose-split/compose:sticky @min-compose-split/compose:top-0 @min-compose-split/compose:max-h-[calc(100dvh-var(--compose-bar,9rem))] @min-compose-split/compose:overflow-y-auto">
            {railBody}
          </div>
          <span role="status" className="sr-only">
            {railSaid}
          </span>
        </aside>
      </div>
      {/* When it posts, and the buttons: from 640 px up in view at the foot of the window, as the last step after the words. */}
      {aboutToPost ? (
        <div role="status" data-compose-bar className="z-10 rounded-b-2xl border-t bg-card text-ink-secondary sm:sticky sm:bottom-0">
          <div className="mx-auto flex w-full max-w-column flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-3 sm:px-8">
            <span>{soonLine.words}</span>
            {soonLine.stop ? (
              <Button variant="secondary" size="sm" onClick={() => undoAllAboutToPost(soonPosts, owner)}>
                Don't post
              </Button>
            ) : null}
          </div>
        </div>
      ) : pane.mode === 'schedule' || pane.mode === 'update' ? (
        <ScheduleRow
          key={firstWaiting ? `${firstWaiting.id} ${firstWaiting.publishAt}` : 'new'}
          placeWords={placeWords}
          zone={zone.shown}
          askedAt={askedAt}
          post={pane.mode === 'update' && firstWaiting ? firstWaiting : null}
          wordsChanged={pane.changed}
          busy={busy}
          refused={actionProblem !== null}
          scheduleLabel={busy ? 'Scheduling…' : plan.label}
          unusable={ready ? (plan.disabled ? (plan.description ?? plan.label) : null) : null}
          quietWhy={plan.quiet}
          wide=""
          onBlocked={() => {
            // A press that cannot send answers by taking the keyboard to what is missing: a network's mark, or the words.
            const where = pressed.length === 0 && connected > 0 ? document.querySelector<HTMLElement>('[data-network-mark][tabindex="0"], [data-account-chip]') : document.querySelector<HTMLElement>('[data-lexical-editor]');
            where?.focus();
          }}
          beside={pane.mode === 'schedule' && left.length > 0 && !plan.disabled ? <LeftOutLine left={left} /> : null}
          buttonRef={mainButtonRef}
          dateRef={dateField}
          onSchedule={(at) => void scheduleAt(at)}
          onPostNow={() => void scheduleAt('now')}
          onUpdate={onUpdate}
          chosen={chosenTime}
        />
      ) : null}
    </Section>
  );
}

/** A chosen account that needs reconnecting: the post waits on hold for it, and the form opens over this post. */
function WaitsLine({ account }: { account: SocialAccount }) {
  const going = useLeaving() && signsInOnItsPage(account.network);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="min-w-0 text-xs text-ink-secondary">{waitsForReconnect(account.network)}</span>
      <Button variant="secondary" size="sm" className="pointer-coarse:h-11" aria-disabled={going || undefined} onClick={() => openConnectForm(account.id)}>
        {going ? leavingWords(account.network) : 'Reconnect'}
      </Button>
    </div>
  );
}

/** Beside the button: the chosen accounts it leaves out, and why, with the one-click fix where there is one. */
function LeftOutLine({ left }: { left: { reason: string }[] }) {
  // Two accounts on one network are left out for one reason: said once.
  const reasons = [...new Set(left.map((row) => row.reason))];
  return (
    <span className="flex flex-col gap-1">
      {reasons.map((reason) => (
        <span key={reason} className="text-xs text-not-posted-foreground">
          {reason}
        </span>
      ))}
    </span>
  );
}

/**
 * When the post posts, always in view: a date field and a time field in the account's zone, and one button. For a
 * new draft they start on the time a suggested time in the Calendar asked for, or the next open time
 * (lib/next-free-time.ts) over the posts of the next 30 days, fixed once those are read, and the blue button names
 * where it posts ("Schedule on Bluesky and LinkedIn"). For a post that waits they show its time, and one button,
 * "Update post", puts whatever changed into every waiting post (the words, the time, or both), with a line beside
 * it that says what is not in the post yet. A time that cannot be used is said under the fields, and the button is
 * neutral until it is fixed; under the time field, the earliest time Builtiz takes now. What the fields show and
 * refuse is plain code (lib/composer-time.ts).
 */
function ScheduleRow({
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
  wide,
  onBlocked,
  beside,
  buttonRef,
  dateRef,
  onSchedule,
  onPostNow,
  onUpdate,
  chosen,
}: {
  zone: string;
  askedAt: number | null;
  /** The first waiting post, or null for a draft not scheduled yet. */
  post: Pick<Post, 'publishAt'> | null;
  /** One line under the fields: where the post will appear when the button cannot say it (the test network). */
  placeWords: string;
  /** True when the draft's words differ from a waiting post's. */
  wordsChanged: boolean;
  busy: boolean;
  refused: boolean;
  /** The blue button's words, from lib/schedule-actions.ts `mainButton`. */
  scheduleLabel: string;
  /** Why nothing can be sent (no account chosen, every chosen network over): the button is neutral and says why. */
  unusable: string | null;
  /** True when the reason is plain on screen already (no words yet): said to screen readers only, so nothing moves. */
  quietWhy: boolean;
  /** Classes that widen the bar with the words when a preview sits beside them. */
  wide: string;
  /** A press while nothing can be sent. */
  onBlocked: () => void;
  /** Beside the button: the accounts it leaves out. */
  beside: ReactNode;
  buttonRef: Ref<HTMLButtonElement>;
  dateRef: Ref<HTMLInputElement>;
  onSchedule: (at: number) => void;
  /** Post now: posted a few seconds after the press, with Undo until then. Not offered for a waiting post. */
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
  const earliestId = useId();
  const whyId = useId();
  const besideId = useId();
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
    if (!post && unusable) return onBlocked();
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

  const label = post ? (busy ? 'Updating…' : 'Update post') : scheduleLabel;
  const blocked = !post && unusable !== null;
  // The bar's height, for the page's scroll padding (app/globals.css): a refusal or a left-out line makes it taller.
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
  // While there are no words, the buttons look ready: a press takes the keyboard to the words (the reason is told
  // to screen readers). Only a reason a person must act on (nothing fits, nothing chosen) turns them quiet.
  const quietBlock = blocked && quietWhy;
  const looksBlocked = blocked && !quietWhy;
  return (
    // At the foot of the window from 640 px up; on a phone it follows the words, so it never covers a third of the screen.
    <div ref={bar} data-compose-bar className="z-10 rounded-b-2xl border-t bg-card sm:sticky sm:bottom-0">
    {/* The same left edge as the words above. */}
    <div className={`mx-auto flex w-full max-w-column flex-col gap-2 px-5 py-3 sm:px-8 ${wide}`}>
      {looksBlocked && unusable !== scheduleLabel ? (
        <p id={whyId} className="text-xs text-ink-secondary">
          {unusable}
        </p>
      ) : blocked ? (
        <span id={whyId} className="sr-only">
          {unusable}
        </span>
      ) : null}
      {beside ? <div id={besideId}>{beside}</div> : null}
      {/* Always there, so a refusal that appears while typing is read when the reader is free, and one after a press at once. */}
      <p aria-live={pressed ? 'assertive' : 'polite'} className={fields.refusal ? 'text-xs font-semibold text-not-posted-foreground' : 'sr-only'}>
        {fields.refusal}
      </p>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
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
            aria-describedby={`${earliestId} ${noteId}`}
            onChange={(event) => type({ ...shown, time: event.target.value })}
          />
        </div>
        {/* The quiet button first, the blue one last, at the right: where the eye ends. One press each; a second waits. */}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {pending ? <span className="text-xs text-needs-you-foreground">{pending}</span> : null}
          {/* Quiet beside the blue button: posts in a few seconds to the same accounts, with Undo until then. */}
          {!post ? (
            <Button
              variant="secondary"
              className="h-10 pointer-coarse:h-11 aria-disabled:opacity-50"
              aria-disabled={busy || looksBlocked}
              aria-describedby={blocked ? whyId : undefined}
              onClick={() => (busy ? undefined : blocked ? onBlocked() : onPostNow())}
            >
              Post now
            </Button>
          ) : null}
          {!post || pending ? (
            <Button
              ref={buttonRef}
              data-main-action
              data-refused={fields.refusal || refused || looksBlocked ? '' : undefined}
              variant={!fields.refusal && !refused && !looksBlocked ? 'default' : 'secondary'}
              // The label names where it posts: it wraps rather than cutting those names off on a phone.
              className="h-auto min-h-10 max-w-full py-2 text-left whitespace-normal pointer-coarse:min-h-11"
              aria-disabled={busy || waiting || looksBlocked}
              aria-describedby={[blocked ? whyId : null, beside ? besideId : null].filter(Boolean).join(' ') || undefined}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              title="Ctrl+Enter, or Command+Enter on a Mac"
              data-quiet-block={quietBlock ? '' : undefined}
              onClick={() => void press()}
            >
              <span>{label}</span>
            </Button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-ink-secondary">
        <span id={noteId}>
          {fields.note} {placeWords}
        </span>{' '}
        {/* The earliest time Builtiz takes now, so a time too soon is never a surprise. */}
        <span id={earliestId} className="text-muted-foreground">
          {fields.earliest}
        </span>
      </p>
    </div>
    </div>
  );
}
