'use client';

import { caretAtEnd, typedBeforeCode } from '../lib/early-text';
import { ArrowLeft, CalendarClock, ChevronRight, Ellipsis, Eye, List, PenLine, Plus, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { UNDO_SECONDS, type NetworkDetails, type Post, type SocialAccount, type SocialNetwork } from '@builtiz/contracts';
import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { leavingWords, signsInOnItsPage } from '../lib/network-sign-in';
import { useLeaving } from '../lib/network-sign-in-go';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetClose, SheetContent } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { offerUndo } from '../lib/delete-draft';
import { keptUploadsFor } from '../lib/kept-uploads';
import { createDraft, TEXT_MAX, TITLE_MAX } from '../lib/drafts-api';
import { draftDeleted, loadDrafts } from '../lib/drafts-store';
import { useDraftSaver } from '../lib/use-draft-saver';
import { YoutubeFields } from './youtube-fields';
import { TikTokFields } from './tiktok-fields';
import { checkDeclaration, detailsMissing } from '../lib/tiktok-tab';
import { useComposerImages } from '../lib/use-composer-images';
import { canTickMore, descriptionLimit, dropWords, fullWords, imagesOn, previewMedia, NO_LINK_PREVIEW, postsFirst, tabsWithImages, undescribedLine } from '../lib/draft-images';
import { filesNotReady, isImageFile } from '../lib/image-uploads';
import { withEmoji } from '../lib/emoji';
import { cardLink } from '../lib/link-card';
import { DRAFT_IMAGES_MAX } from '@builtiz/connectors/rules';
import { ImageSheet } from './image-sheet';
import { PreviewImages } from './previews/preview-images';
import { MediaStrip } from './media-strip';
import { ToolsLine } from './tools-line';
import type { EditorHandle, EditorMarks, EditorSuggestions } from './post-editor';
import { marksOffered, marksShown, mentionNetworks, nameAccounts, strayMarks, strayMarksWords, withoutMarks, withoutMarksLabel } from '../lib/rich-words';
import { readTags, searchNames } from '../lib/suggestions-api';
import { approvalArrival } from '../lib/approval-arrival';
import { addressOf, backAddress } from '../lib/calendar-address';
import { dayOf } from '../lib/calendar-dates';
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
  scheduledAll,
  takeAccountOff,
  undoAllAboutToPost,
  updateWholeShown,
  watchPost,
  watchVisibleDraftPosts,
} from '../lib/post-actions';
import { reviewOneAccount, keepScheduledReview, postRows, REVIEW_ACCOUNTS, REVIEW_TIMES, reviewScheduled, stillReviewed, wholeLeavingOffer, wholePane } from '../lib/post-rows';
import { chipStates, lockedChipWords, type ChipState } from '../lib/post-targets';
import { chosenNetworks, counters, FIT_AGAIN, limitsOf, limitLine, shortestNamed, limitWords, markFrom, overNotice, previewForWords, sharedAgainWords, withoutVersion, withVersion, wordsFor, wordsTabs, writeVersion, writeVersionLabel, type WordsTab } from '../lib/network-words';
import {
  chooseAll,
  chooseNone,
  chooseOnly,
  countLine,
  foldsRail,
  GOES_NOWHERE,
  keptRailWidth,
  leftOutOf,
  notGoingWords,
  nowGoesTo,
  addedWords,
  paintNetworks,
  postingLine,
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
  leftOutHeading,
  withoutWords,
} from '../lib/network-rail';
import { connectLinkOf, openConnectForm, openNetworkPicker } from '../lib/connect-form';
import { keepCheckAnswers, leftOutByPlan, leftOutSentence, placesToCheck, spendWords } from '../lib/schedule-checks';
import { shownName } from '../lib/shown-name';
import { useScheduleChecks } from '../lib/use-schedule-checks';
import { addToPostOffer, addToPostWhen, mainButton, postsMade, pressesMainButton, scheduleWhatFits, SCHEDULE_UNCONFIRMED, stillUploading, whatFits, type TargetAccount } from '../lib/schedule-actions';
import { ACCOUNTS_NOT_READ, ACCOUNTS_NOT_READ_NOW, connectedOf, PLACE_CHANGED, PLACE_CHANGED_NOW, placeLine, waitsForReconnect } from '../lib/social-accounts';
import { loadSocialAccounts, socialAccountsRead, useSocialAccounts } from '../lib/social-accounts-store';
import { clearTimedMessages, failureToast, say } from '../lib/toasts';
import { headerState, savedAgain } from '../lib/save-state';
import { useOnline } from '../lib/use-online';
import { SaveFeedback, SaveProblemLink, SaveStateMark } from './save-state';
import { usePostTargets } from '../lib/use-post-targets';
import { theSession } from '../lib/session-store';
import { PostTemplates } from './post-templates';
import { PublishingSetups } from './publishing-preferences-panel';
import { canInsertTemplate, newDraftFromTemplate, templateWords } from '../lib/post-templates';
import { ensureZone, useTimeZone } from '../lib/time-zone';
import { ExamplePostPreview, LinkCard, PostPreviews, type PreviewItem } from './composer-preview';
import { useSavedChoiceRail } from './saved-choices';
import { NetworkIcon } from './network-mark';
import { NetworkRail, RailFirstUse, RailWaiting, type Dock, type RailActions } from './network-rail';
import { AccountChip, FixButtons, QuietLink } from './network-rail-panels';
import { RailDivider } from './rail-divider';
import { EmptyState } from './empty-state';
import { Notice } from './notice';
import { CheckDialog, ScheduleBar, SettledBar } from './schedule-bar';
import { Badge } from '@/components/ui/badge';
import { scheduledByLine } from '../lib/assistants';
import { backOfferedAt, canceledWords, cancelTakes, checkPlan, choiceOnceSettled, countsDown, placeAtPress, setAsideBy, settledByPress, settledOf, settledSaid, settledWords, soonCheck, soonOf, coveredFor, openLayers, rowsRepeatBar, typingIn, undoKey, fullMonth } from '../lib/schedule-bar';
import { editScheduledTime, scheduledTimeFieldsOpen, type ScheduledTimeEdit } from '../lib/scheduled-time-edit';
import { PostRowsPane } from './post-rows-pane';
import { sameDelivery } from '../lib/delivery-row';
import { Section } from './section';
import { useWriteFold } from './write-fold';
import { foldButton } from '../lib/draft-list';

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
const FIELD = '-ml-3.5 border-l-2 border-transparent pl-3 transition-colors duration-150 focus-within:border-foreground';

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
export type StarterAction = (starter: string) => boolean;

export function Composer({ draftId, startAt, panel, starterRef }: { starterRef?: React.Ref<StarterAction>; draftId?: string; startAt?: number | null; panel?: ComposerPanel }) {
  const router = useRouter();
  // A post opened from the Calendar goes back to the view it was opened from (`?back=`).
  const query = useSearchParams();
  const approval = panel ? null : approvalArrival(draftId, query);
  const calendarBack = backAddress(query.get('back'));
  const backTo = approval?.back ?? calendarBack;
  const arrivalOpened = useRef(false);
  const [returning, setReturning] = useState(false);
  const returnBusy = useRef(false);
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
  const { phase, saveState, title, text, versions, exists, other, posts, media, mediaChoices, networkDetails, formattedWords } = draft;
  // Everything this pane schedules belongs to the account that opened it, as its saver does.
  const [owner] = useState(() => theSession().account());
  const zone = useTimeZone();
  /** The time a suggested time in the Calendar asked for, kept from when the draft opened. */
  /** The time the fields start on: one the Calendar asked for, or the time a post had before Unschedule. */
  const [askedAt, setAskedAt] = useState<number | null>(() => startAt ?? null);
  const [scheduling, setScheduling] = useState(false);
  /** The account an "Add to this post" or "Try again" press works on. */
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  // Where the post goes: one chip per social account, and the set chosen for this draft (lib/post-targets.ts).
  const social = useSocialAccounts();
  const ready = social.status === 'ready';
  const targets = usePostTargets(owner, draft, social, () => saver.snapshot().posts);
  // A network that counts an account's posts before Schedule (X): the API is asked once typing stops, and an account
  // past its allowance or its day's posts is left out with the reason; one within it says what the post uses.
  const toCheck = useMemo(
    () => placesToCheck(social.accounts.filter((account) => targets.chosen.includes(account.id)), social.counted, (network) => wordsFor(network, { text, versions }), (network) => imagesOn(network, { media, mediaChoices }).length),
    [social.accounts, social.counted, targets.chosen, text, versions, media, mediaChoices],
  );
  /** The time the bar's fields show: a check before Schedule asks about that day. */
  const [barAt, setBarAt] = useState<number | null>(null);
  const { answers: checks, exactAt: checksAt } = useScheduleChecks({ draftId: exists ? draft.id : null, places: toCheck, publishAt: barAt ?? askedAt ?? Date.now(), owner });
  const accounts = useMemo(() => {
    // Another network chosen too: used-up posts with links are fixed by a version of their own without the link.
    const chosenNetworks = new Set(chipStates(social.accounts, targets.chosen, posts).filter((chip) => chip.pressed).map((chip) => chip.account.network));
    const chosenElsewhere = (network: SocialNetwork) => [...chosenNetworks].some((other) => other !== network);
    return checks.size === 0
        ? social.accounts
        : social.accounts.map((account) => {
            const check = checks.get(account.id);
            const when = { zone: zone.shown, now: Date.now() };
            // Another chosen account on this network fits: the sentence names this one, not the whole network.
            const partly = social.accounts.some((other) => other.id !== account.id && other.network === account.network && targets.chosen.includes(other.id) && checks.get(other.id)?.leftOut === null);
            return check ? { ...account, leftOut: check.leftOut ? leftOutSentence(account.network, check.leftOut, shownName(account), false, when, chosenElsewhere(account.network), partly) : null, leftOutLinks: check.leftOut?.problem === 'allowance_used' && check.leftOut.images !== 'alone', leftOutImages: check.leftOut?.problem === 'allowance_used' && check.leftOut.images !== undefined, leftOutPlan: leftOutByPlan(check.leftOut), uses: spendWords(account.network, check, when) } : account;
          });
  }, [checks, social.accounts, zone.shown, targets.chosen, posts]);
  // The plan month the check found full for every chosen account at the time shown: the bar never offers a time in it.
  const full = useMemo(() => fullMonth(targets.chosen, checks), [checks, targets.chosen]);
  const chips = useMemo(() => chipStates(accounts, targets.chosen, posts), [accounts, targets.chosen, posts]);
  /** The accounts the chips show pressed: chosen, or already holding a post of this draft. */
  const pressed = useMemo(() => chips.filter((chip) => chip.pressed).map((chip) => chip.account), [chips]);
  /** The chosen TikTok accounts: its tab reads what each allows now, and the dialog carries TikTok's declaration. */
  const tiktokIds = useMemo(() => pressed.filter((account) => account.network === 'tiktok').map((account) => account.id), [pressed]);
  const connected = connectedOf(social.accounts).length;
  // `networkDetails`: TikTok's and YouTube's own choices leave their network out until made, as the API asks them.
  // Availability belongs to this editor session, never to a saved draft.
  const [tiktokIssues, setTikTokIssues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const tiktokIssuesRef = useRef(tiktokIssues);
  tiktokIssuesRef.current = tiktokIssues;
  const checkTikTokChoices = useCallback((ids: readonly string[], issue: string | null) => {
    setTikTokIssues((current) => {
      if (ids.every((id) => (current.get(id) ?? null) === issue)) return current;
      const next = new Map(current);
      for (const id of ids) {
        if (issue) next.set(id, issue);
        else next.delete(id);
      }
      return next;
    });
  }, []);
  const words = useMemo(() => ({ text, versions, media, mediaChoices, formattedWords, networkDetails, tiktokIssues }), [text, versions, media, mediaChoices, formattedWords, networkDetails, tiktokIssues]);
  const networks = chosenNetworks(pressed);
  /**
   * No account can be chosen and none is, where social accounts cannot be connected at all (a local or test build
   * without network keys): the post goes to the test network, as before accounts existed. Where they can be, the
   * rail and the button ask for a connection instead, and nothing speaks of the test network.
   */
  const onTest = ready && !social.turnedOn && pressed.length === 0 && connected === 0;
  /** First use: social accounts can be connected and none is. The words are saved; nothing is counted yet. */
  const firstUse = ready && social.turnedOn && connected === 0;
  // No account chosen while some are connected: no counter until one is (the button says to choose).
  const countedNetworks: readonly PostNetwork[] = onTest ? ['test'] : networks;
  const networkLimits = limitsOf(pressed, { media, mediaChoices });
  const counted = counters(countedNetworks, words, networkLimits);
  const pane = wholePane({ text, versions, posts, media, mediaChoices });
  const currentReview = useMemo(() => reviewScheduled(draft.id, posts), [draft.id, posts]);
  const [previousReview, setPreviousReview] = useState<typeof currentReview | null>(null);
  const review = keepScheduledReview(previousReview, currentReview, pane.changed);
  // An empty review belongs to a loaded draft. The loading screen has no destinations to review.
  if (phase === 'ready' && review !== previousReview) setPreviousReview(review);
  // The time fields can remount after a refresh. Keep what the person typed and the schedule they reviewed together.
  const [timeEdit, setTimeEdit] = useState<ScheduledTimeEdit | null>(null);
  const shownTimeEdit = timeEdit?.review.draftId === draft.id ? timeEdit : null;
  const chosenReview = shownTimeEdit?.review ?? null;
  /** The time the fields ask for while it is not the post's: said on leaving, so it is never dropped in silence. */
  const chosenTime = useRef<number | string | null>(null);
  const timeConflict = chosenReview && pane.mode === 'update' &&
    (pane.waiting.length !== chosenReview.reviewed.length || !stillReviewed(pane.waiting, chosenReview.reviewed, chosenReview.times))
    ? REVIEW_TIMES : null;
  const reviewConflict = timeConflict ?? (pane.changed && !stillReviewed(pane.waiting, review.reviewed) ? REVIEW_ACCOUNTS : null);
  const leavingReview = chosenReview ?? review;
  // The header's save state (lib/save-state.ts), and the green "Saved." notice when a failed save goes through.
  const online = useOnline();
  // The post's images: uploads, the strip's changes, and the open image's sheet (lib/use-composer-images.ts).
  const images = useComposerImages(saver, owner, online, social.videos);
  /** Files not on the post yet: Schedule, Post now and Update post wait for them (lib/schedule-actions.ts). */
  const uploading = filesNotReady(images.uploads);
  const uploadingRef = useRef(uploading);
  uploadingRef.current = uploading;
  // Nothing connected where one can be: the button connects one (`canConnect`); a local build keeps the test network.
  const plan = mainButton({ chosen: pressed, connected, draft: words, now: false, posts, canConnect: social.turnedOn, uploading });
  const addable = addToPostOffer(posts, pressed).filter((account): account is SocialAccount => 'avatarUrl' in account);
  /** What the press compares with: the accounts the chips showed. */
  const shownTargets = useRef<TargetAccount[]>([]);
  shownTargets.current = pressed;
  /** The time the check's answers are exactly about (same words, accounts and minute), or null: read at the press. */
  const checksAtRef = useRef<number | null>(null);
  checksAtRef.current = checksAt;

  // The words in the editor: the shared words, or one network's own (a version) in its tab.
  const [tab, chooseTab] = useState<WordsTab>('shared');
  const [previewShown, setPreviewShown] = useState<SocialNetwork | 'all' | null>(null);
  const setTab = useCallback((next: WordsTab) => {
    chooseTab(next);
    setPreviewShown(null);
  }, []);
  /** A request that YouTube's or TikTok's tab put the keyboard on the field that stops Schedule: taken once, by the tab. */
  const [detailsAsk, setDetailsAsk] = useState<{ network: 'youtube' | 'tiktok'; n: number } | null>(null);
  // Every request gets a new number, so a tab that took one request takes the next too (the tab stays open between them).
  const asks = useRef(0);
  // Where the keyboard was when Schedule was refused. A request that waits (TikTok's choices loading) moves the keyboard
  // only if it is still there: a person who went on typing or pressing elsewhere keeps their place.
  const askedFrom = useRef<Element | null>(null);
  const stillAsked = useCallback(() => {
    const now = document.activeElement;
    return !now || now === document.body || now === askedFrom.current || !!now.closest('[data-main-action]');
  }, []);
  const askDetails = useCallback((network: 'youtube' | 'tiktok') => {
    askedFrom.current = document.activeElement;
    setTab(network);
    asks.current += 1;
    setDetailsAsk({ network, n: asks.current });
  }, [setTab]);
  /** Set by "Write a … version", "Use the shared words again" and its Undo: the words that show next take the keyboard. Not by a tab press. */
  const focusWords = useRef(false);
  /** What the status under the words said last: a limit passed, or the words fitting again. */
  const overSaid = useRef<string | null>(null);
  /** The Undo of "Use the shared words again" acts on this draft's saver: it goes when the draft closes. */
  const sharedAgainToast = useId();
  useEffect(() => () => void toast.dismiss(sharedAgainToast), [sharedAgainToast, saver]);
  // A tab per network with its own words, and per network that needs something about its images.
  const tabs = tabsWithImages(wordsTabs(networks, words), networks, words) as WordsTab[];
  const activeTab: WordsTab = tabs.includes(tab) ? tab : 'shared';
  // A request not taken while its tab was open (TikTok's choices still loading) is dropped when the person leaves the tab,
  // so opening it later never moves the keyboard unasked.
  useEffect(() => {
    if (detailsAsk && activeTab !== detailsAsk.network) setDetailsAsk(null);
  }, [activeTab, detailsAsk]);
  const shownWords = activeTab === 'shared' ? text : wordsFor(activeTab, words);
  // The tab line scrolls sideways on a phone: the chosen tab, and the tab the arrow keys move to, are brought into view,
  // never left cut at the edge (a tab the arrows reach is focused only, not chosen, and the browser does not scroll back).
  const tabLineRef = useRef<HTMLDivElement>(null);
  const revealTab = useCallback((tab: Element | null) => {
    const line = tabLineRef.current;
    if (!line || !(tab instanceof HTMLElement) || tab.getAttribute('role') !== 'tab') return;
    // Only the line moves, never the page: the tab's edges are kept inside the line's own width, 4 px in, so its focus
    // outline is not cut either.
    const box = line.getBoundingClientRect();
    const edges = tab.getBoundingClientRect();
    if (edges.left < box.left + 4) line.scrollLeft -= box.left + 4 - edges.left;
    else if (edges.right > box.right - 4) line.scrollLeft += edges.right - (box.right - 4);
  }, []);
  useEffect(() => revealTab(tabLineRef.current?.querySelector('[role="tab"][aria-selected="true"]') ?? null), [activeTab, revealTab]);
  /** The open tab is a network's that posts the shared words: they are shown there, and changed in "Shared words". */
  const sharedInTab = activeTab !== 'shared' && typeof versions[activeTab] !== 'string';
  // Words that go to one network alone are marked by its own link finder (X: `builtiz.com` is a link it counts 23).
  const alone: SocialNetwork | null = activeTab !== 'shared' ? activeTab : networks.length === 1 ? networks[0]! : null;
  const aloneCount = alone ? RULES[alone].text.count : null;
  const linksOfWords = typeof aloneCount === 'function' ? aloneCount.links : undefined;
  // Bold and Italic where every network these words go to shows them; the marks shown where they are read (lib/rich-words.ts).
  const offersMarks = !sharedInTab && marksOffered(activeTab, networks, versions);
  const showsMarks = marksShown(activeTab, networks, versions, formattedWords);
  const [cursorMarks, setCursorMarks] = useState({ bold: false, italic: false });
  const strays = activeTab === 'shared' ? strayMarks(networks, { text, versions, formattedWords }) : [];
  /** The one quiet line under the words (lib/network-words.ts `limitLine`). */
  const savingIssue = saveState === 'failed' || saveState === 'changed_elsewhere' || saveState === 'gone' || saveState === 'too_long' || (!online && (saveState === 'unsaved' || saveState === 'saving'));
  const limit = firstUse
    ? { over: null, fit: null, quiet: savingIssue ? null : 'Drafts save automatically.' }
    : ready
    ? limitLine(counted, activeTab, shortestNamed(pressed))
    : { over: null, fit: null, quiet: social.status === 'failed' ? 'Scheduling waits until your social accounts load.' : savingIssue ? null : 'Drafts save automatically.' };

  // The rail beside the words: one mark per connected network, the one count, what is left out (lib/network-rail.ts).
  const rail = useMemo(() => railNetworks(chips, words, posts), [chips, words, posts]);
  // What the post spends of an allowance (X's posts with links), said under the words: in view with one network, on
  // a phone, and beside many. Only where the post goes: a network left out spends nothing.
  const spends = rail.find((one) => one.uses && !one.problem?.leftOut)?.uses ?? null;
  const count = countLine(rail);
  const leftOut = leftOutOf(rail);
  const reviewProblems = useMemo(() => {
    if (panel || !pane.editable) return new Map<string, string>();
    const problems = new Map(whatFits(pressed, words, posts).left.map(({ account, reason }) => [account.id, reason]));
    for (const account of pressed) {
      if (account.state === 'needs_reconnecting' && !problems.has(account.id) &&
        !posts.some((post) => post.socialAccount?.id === account.id && isLive(post))) {
        problems.set(account.id, waitsForReconnect(account.network));
      }
    }
    return problems;
  }, [panel, pane.editable, pressed, words, posts]);
  /** One network connected: there is nothing to choose between, so the rail is the preview, with its accounts on top. */
  const solo = ready && rail.length === 1;
  const [dock, setDock] = useState<Dock>(null);
  const [railMode, setRailMode] = useState<'choose' | 'preview'>('choose');
  /** Each network's accounts last on this post, so turning it on again restores them. */
  const lastOn = useRef<LastOn>({});
  /** The network pressed last: Shift and a press reach from it. */
  const anchor = useRef<SocialNetwork | null>(null);
  /** Told to screen readers when no message is shown (a network turned on). */
  const [railSaid, setRailSaid] = useState('');
  // A check's answer that newly leaves a chosen account out is said once to screen readers, and so is the account
  // coming back: only when a fresh answer says it fits and the rail sends the post there. While answers are being
  // asked again (a new time, a failed ask), what was said is kept. The region is emptied first, so words said before
  // are said again.
  const checkSaid = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const chosen = (accounts as readonly TargetAccount[]).filter((account) => targets.chosen.includes(account.id));
    const goes = (id: string) => !rail.some((one) => one.problem?.leftOut && one.problem.accounts.includes(id));
    const next = new Map<string, string>();
    const fresh: string[] = [];
    const back: string[] = [];
    for (const account of chosen) {
      const before = checkSaid.current.get(account.id);
      if (account.leftOut) {
        next.set(account.id, account.leftOut);
        if (before !== account.leftOut) fresh.push(account.leftOut);
      } else if (before !== undefined) {
        const answer = checks.get(account.id);
        if (answer && answer.leftOut === null && goes(account.id)) back.push(`${shownName(account)} will post on ${RULES[account.network].name} again.`);
        else next.set(account.id, before);
      }
    }
    // Two accounts on one network left out for the same reason share one sentence: said once.
    const said = [...new Set([...fresh, ...back])].join(' ');
    if (!said) {
      checkSaid.current = next;
      return;
    }
    setRailSaid('');
    const later = window.setTimeout(() => {
      // Remembered only once said, so a change inside the pause is said in full next time.
      checkSaid.current = next;
      setRailSaid(said);
    }, 50);
    return () => window.clearTimeout(later);
  }, [accounts, targets.chosen, checks, rail]);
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
      // X takes one account per post: an account holding this post may keep the set from being what was asked.
      const applied = targets.choice.chosen();
      if (applied.length === before.length && applied.every((id, index) => id === before[index])) return;
      const changed = applied.length !== next.length || applied.some((id, index) => id !== next[index]);
      const said = changed ? (applied.length === 0 ? GOES_NOWHERE : nowGoesTo(lineFor(applied))) : message;
      if (!said) return;
      say(said, { tone: 'done', id: railToast, undo: () => targets.choice.set(before) });
    },
    [lineFor, railToast, targets.choice],
  );
  /** Saved choices and "Last post": chips under the count, "Save this choice" beside All and None. */
  const savedChoices = useSavedChoiceRail({ accounts: social.accounts, chosen: targets.chosen, ready, choose: chooseWithUndo, lineFor });

  // The rail's width is the person's, kept in this browser for the account (it holds only a number).
  const [railAsked, setRailAsked] = useState(() => {
    try {
      return owner ? keptRailWidth(window.localStorage.getItem(railWidthKey(owner))) : keptRailWidth(null);
    } catch {
      return keptRailWidth(null);
    }
  });
  const split = useRef<HTMLDivElement>(null);
  const composerBox = useRef<HTMLElement>(null);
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
  /** The phone layout, by the composer's own width (also the Calendar's panel): the rail folds to one line over the words. */
  const phone = foldsRail(room);
  /** In the phone layout: the sheet open over the page, "Where this post goes" or "Preview". */
  const [sheet, setSheet] = useState<'rail' | 'preview' | null>(null);
  /** What takes the keyboard once the sheet is open; and whether the keyboard stays where it went once it shuts. */
  const sheetFocus = useRef<string | null>(null);
  const focusAfterFix = useRef<'words' | 'keep' | null>(null);
  // Wide again: the rail is beside the words, so its sheet goes.
  useEffect(() => {
    if (!phone) setSheet(null);
  }, [phone]);
  /** Opens "Where this post goes" over the page, the keyboard on what the selector names. */
  const openRailSheet = useCallback((focus: string | null) => {
    sheetFocus.current = focus;
    setSheet('rail');
  }, []);
  const writeFold = useWriteFold();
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
    // For a post further ahead than a timer keeps, it is set again each time it fires (lib/schedule-bar.ts `soonCheck`).
    const arm = () => {
      const next = soonCheck(soonAt, Date.now());
      setSoon(next.soon);
      if (next.wait !== null) timer = window.setTimeout(arm, next.wait);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [soonAt]);
  // Every waiting post whose time is here too (Post now gives each account its own second).
  const soonPosts = useMemo(() => (soon ? soonOf(pane.waiting, Date.now()) : []), [pane.waiting, soon]);
  // Their time came while this pane was open: read them again until they are posted, so the pane says so by itself.
  useEffect(() => {
    for (const post of soonPosts) watchPost(post, owner);
  }, [soonPosts, owner]);
  // A delivery can wait much longer than the short countdown watch. Read only post outcomes while this draft is visible.
  useEffect(() => watchVisibleDraftPosts(saver, owner), [saver, owner]);
  // Edits the posts do not have yet keep the row with Update post in view, even in the last seconds. A post its
  // network asked Builtiz to wait with is not posted "in a few seconds": its own row says what it waits for.
  const aboutToPost = countsDown(soonPosts, pane.changed);
  const [copying, setCopying] = useState(false);
  // Where the keyboard goes after Schedule and after Move to drafts: the pane's main button, else its date field.
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLButtonElement>(null);
  const focusMain = useCallback(() => (mainButtonRef.current ?? dateField.current ?? titleField.current)?.focus(), []);
  // A refusal about the words is about the words as they were: new typing clears it. State is set only when there is
  // one to clear: set on every keystroke, each commit left React more to draw at once, and past 50 quick ones in a row
  // it stopped with "Maximum update depth exceeded" (apps/e2e/tests/fast-typing.spec.ts).
  const shownProblem = useRef(actionProblem);
  shownProblem.current = actionProblem;
  useEffect(() => {
    if (shownProblem.current !== null) setActionProblem(null);
  }, [text, versions, media, mediaChoices]);

  // "Add to this post" at the post's own time, or now (lib/schedule-actions.ts `addToPostWhen`).
  /** What the message after Schedule or Post now offers: "Write another", in Write or in the Calendar's panel. */
  const writeAnother = useCallback(() => (panel ? panel.onNew() : router.push('/drafts/new')), [panel, router]);
  /**
   * The post is made, and the bar at the foot says so: over the Calendar the panel stays ("See it on the Calendar"
   * closes it onto the post's card); in Write the list shows Scheduled, with this post selected. A new draft's pane
   * stays the same pane (its address changes without a new screen), so the settled bar and its keyboard stay.
   */
  const afterScheduling = useCallback(
    (post: Post) => {
      if (panel) return;
      const address = `/drafts/${post.draftId}?view=scheduled`;
      if (draftId) router.replace(address, { scroll: false });
      else window.history.replaceState(null, '', address);
    },
    [draftId, panel, router],
  );

  // The settled bar (lib/schedule-bar.ts): after Schedule or Post now there is no message; the bar says what happened.
  /** The posts the last Post now here made: past their time the bar says Posting, then Posted. */
  const [madeHere, setMadeHere] = useState<string[]>([]);
  /** True from this pane's own Schedule or Post now until its way back: only then does Command or Control with Z unschedule. */
  const [pressedHere, setPressedHere] = useState(false);
  const [firstSchedule, setFirstSchedule] = useState(false);
  /** "Change the time" pressed: the fields come back with "Keep this time". */
  const [retiming, setRetiming] = useState(false);
  const timeFieldsOpen = scheduledTimeFieldsOpen(retiming, pane.mode === 'update' ? shownTimeEdit : null);
  /** Read aloud once, right after a press: what happened and where the way back is. */
  const [barSaid, setBarSaid] = useState('');
  /** The choice before the press: the left-out networks are un-chosen once settled, and the way back puts them back. */
  const settleBefore = useRef<string[] | null>(null);
  const railNow = useRef<typeof rail>([]);
  railNow.current = rail;
  /** Where the keyboard goes once the bar has changed: "Write another" after a press, the main button after the way back. */
  const focusNext = useRef<'another' | 'main' | null>(null);
  const anotherRef = useRef<HTMLButtonElement>(null);
  const settle = useCallback(
    (made: readonly Post[], at: number | 'now', accountZone: string, first: boolean) => {
      const pressed = settledByPress(made, at);
      if (!pressed) return;
      const next = choiceOnceSettled(targets.choice.chosen(), railNow.current, lastOn.current);
      lastOn.current = next.last;
      settleBefore.current = next.before;
      if (next.chosen.length !== next.before.length) targets.choice.set(next.chosen, { remember: false });
      setRetiming(false);
      setMadeHere(pressed.madeHere);
      setPressedHere(true);
      setFirstSchedule(first);
      setBarSaid((first ? 'Your first post is scheduled. ' : '') + settledSaid(pressed.settled, accountZone, Date.now()));
      focusNext.current = 'another';
    },
    [targets.choice],
  );
  // The tab says which post is open (in Write; over the Calendar the tab stays the Calendar's).
  const shownTitle = title.trim() || (!exists ? 'New post' : pane.editable ? 'Untitled draft' : 'Untitled post');
  useEffect(() => {
    if (panel) return;
    document.title = `${shownTitle}, Builtiz`;
  }, [panel, shownTitle]);
  /**
   * The check before Schedule and Post now: open while it holds the time asked for. `only`: one TikTok account from
   * "Add to this post" or "Try again", which goes only after its declaration is shown here.
   */
  // An autosave can return a different restore pause behind the dialog. Keep the rows the person saw before opening it.
  const [check, setCheck] = useState<{ at: number | 'now'; only?: TargetAccount; posts: readonly Post[]; retry?: Post } | null>(null);
  /** What the check shows going, and what its press then sends (and agrees to): every press sends only these. */
  const checkGoes = check?.only ? whatFits([check.only], words, posts).targets : plan.targets;
  /** What had the keyboard when the check opened, so "Keep editing" returns there. */
  const checkOpener = useRef<HTMLElement | null>(null);
  /** What the bar at the foot says now, or null when it shows the date, the time and the buttons. */
  const settled = settledOf({ soon: aboutToPost ? soonPosts : [], waiting: pane.waiting, changed: pane.changed, retiming: timeFieldsOpen, posts, madeHere, now: Date.now() });
  const settledKind = settled?.kind ?? null;
  // After this pane's Post now, the moment it posts is read aloud too, not only the countdown.
  const settledNow = useRef(settled);
  settledNow.current = settled;
  useEffect(() => {
    if (settledKind === 'posted' && pressedHere && settledNow.current) setBarSaid(settledSaid(settledNow.current, zone.shown, Date.now()));
  }, [settledKind, pressedHere, zone.shown]);
  /** True where this copy of Builtiz stores images; without storage the composer is text only, and nothing says so. */
  const imagesOnHere = social.images;
  const [openImage, setOpenImage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const editorHandle = useRef<EditorHandle | null>(null);
  const pickFiles = useCallback(() => fileInput.current?.click(), []);
  /** Before Schedule, once: the images going out with no description, and the first of them. */
  const undescribed = useMemo(() => {
    const going = chosenNetworks(pressed);
    const line = undescribedLine(going, words);
    const ids = new Set(going.flatMap((network) => imagesOn(network, words).map((image) => image.id)));
    const first = media.find((image) => ids.has(image.id) && image.description.trim() === '');
    return line && first ? { line, first: first.id } : null;
  }, [media, pressed, words]);
  /** Files held over the words: how many, for "Drop to add 3 images". Null while none are. */
  const [dropping, setDropping] = useState<number | null>(null);
  const onEmoji = useCallback(
    (emoji: string) => {
      if (editorHandle.current) return editorHandle.current.insert(emoji);
      // The editor's code has not arrived: the plain text box holds the words.
      const box = earlyBox.current;
      const now = saver.snapshot().text;
      saver.change({ text: withEmoji(now, emoji, box?.selectionStart ?? now.length, box?.selectionEnd ?? now.length).text });
    },
    [saver],
  );
  // "Change the time" opens the fields, but the post still waits at its time: the header keeps saying so.
  const headerSettled = timeFieldsOpen ? settledOf({ soon: aboutToPost ? soonPosts : [], waiting: pane.waiting, changed: pane.changed, retiming: false, posts, madeHere, now: Date.now() }) : settled;
  const headerNow = headerState({
    save: saveState,
    online,
    settled: headerSettled ? { kind: headerSettled.kind === 'posted' ? 'posted' : 'scheduled', pill: settledWords(headerSettled, zone.shown, Date.now()).pill } : null,
    changed: pane.changed,
  });
  const saveNotice = useRef<HTMLDivElement>(null);
  const [recovery, setRecovery] = useState<'waiting' | 'saved' | null>(null);
  const offlineEdit = !online && (saveState === 'unsaved' || saveState === 'saving' || saveState === 'failed');
  useEffect(() => {
    setRecovery(previous => {
      if (offlineEdit || saveState === 'failed') return 'waiting';
      if (savedAgain(previous === 'waiting', saveState)) return 'saved';
      return previous === 'waiting' && (saveState === 'saving' || saveState === 'unsaved') ? previous : null;
    });
  }, [saveState, offlineEdit]);
  const feedback = offlineEdit ? 'offline' : saveState === 'failed' ? 'failed'
    : recovery === 'waiting' && (saveState === 'saving' || saveState === 'unsaved') ? 'retrying'
    : recovery === 'saved' && saveState === 'saved' ? 'saved' : null;
  // Read the saver when the browser comes back online. Watching every edit here would bypass the save delay.
  useEffect(() => {
    if (!online) return;
    const { saveState } = saver.snapshot();
    if (saveState === 'failed' || saveState === 'unsaved') void saver.flush();
  }, [online, saver]);
  useEffect(() => {
    if (recovery !== 'saved') return;
    const timer = setTimeout(() => setRecovery(null), 5_000);
    return () => clearTimeout(timer);
  }, [recovery]);
  // Once the bar has changed, the keyboard goes where the press asked: "Write another", or the button that came back.
  // The check's focus trap would pull the keyboard back while it is open: wait until it has closed.
  const checkOpen = check !== null;
  useEffect(() => {
    const where = focusNext.current;
    if (!where || checkOpen) return;
    const target = where === 'another' ? anotherRef.current : settledKind === null ? (mainButtonRef.current ?? dateField.current) : null;
    if (!target) return;
    focusNext.current = null;
    // After the dialog has gone from the page, so its closing never takes the focus back.
    requestAnimationFrame(() => target.focus());
  }, [settledKind, checkOpen]);
  /** Unschedule and Cancel post put back what was chosen before the press. */
  const unsettle = useCallback(() => {
    const before = settleBefore.current;
    settleBefore.current = null;
    if (before) targets.choice.set(before);
    setMadeHere([]);
    setPressedHere(false);
    setFirstSchedule(false);
    chosenTime.current = null;
    setTimeEdit(null);
    setRetiming(false);
    focusNext.current = 'main';
  }, [targets.choice]);

  /**
   * One press: Schedule at `at` the date and time fields show, or Post now (`'now'`), on the accounts the chips show
   * whose words fit (`only`: one account alone, for "Add to this post" and "Try again"). A post never goes somewhere
   * this pane did not name: the social accounts are read again, and when they are not what the chips showed, nothing
   * is sent and the chips show what is true. Answers a sentence when nothing was sent.
   */
  /** TikTok's choices, written as the tab changes them (one function, so the tab's own effect runs only on a change). */
  const changeTikTok = useCallback((next: NonNullable<NetworkDetails['tiktok']>) => saver.change({ networkDetails: { ...saver.snapshot().networkDetails, tiktok: next } }), [saver]);

  const press = useCallback(
    async (at: number | 'now', only: TargetAccount | null = null, checked?: readonly TargetAccount[], retry?: Post): Promise<string | null> => {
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
      // Read with `shown`, before any wait: an answer arriving during the press must not pair old answers with a new time.
      const checkedAt = checksAtRef.current;
      const read = await socialAccountsRead();
      if (!read) return now ? ACCOUNTS_NOT_READ_NOW : ACCOUNTS_NOT_READ;
      const readConnected = connectedOf(read.accounts).length;
      const { current, changed: placeChanged } = placeAtPress(shown, read.accounts, { shown: connected, now: readConnected }, only !== null);
      if (placeChanged) return now ? PLACE_CHANGED_NOW : PLACE_CHANGED;
      const before = saver.snapshot().posts;
      // TikTok's declaration is said in the check before Schedule: only that press agrees to it, and only when the
      // check showed TikTok going. The press sends what the check showed, or nothing (`shown` in scheduleWhatFits);
      // without a check, TikTok gets no consent and the API leaves it out in its own words.
      const agreed = checked?.some((account) => account.network === 'tiktok') === true;
      const result = await scheduleWhatFits(actionsFor(owner), saver, at, { tiktokIssues: () => tiktokIssuesRef.current, shownPosts: check?.posts ?? posts, retry, chosen: only ? current : keepCheckAnswers(current, shown, at, checkedAt), connected: readConnected, zone: zone.shown, uploading: () => uploadingRef.current, ...(checked ? { shown: checked } : {}), ...(agreed ? { consent: ['tiktok'] as SocialNetwork[] } : {}) });
      if (!result.ok) return result.message;
      // What a message still offers (an Undo of the Unschedule before, of a rail change) is stale now. Before this
      // press's own message, which is kept.
      if (!only) clearTimedMessages();
      const all = result.value.posts;
      const made = postsMade(all, result.value.targets);
      // A failed post or one on hold on an account sent again is set aside by the API for the new one.
      const replaced = setAsideBy(before, all);
      // The pane's own press settles the bar instead of a message (lib/schedule-bar.ts); "Add to this post" and
      // "Try again" keep theirs, since the bar does not speak of one account.
      const quiet = !only;
      // A late left-out account is said on its own below when the bar stays quiet, so not again here.
      const left = quiet ? result.value.left.filter((row) => !result.value.late.includes(row)) : result.value.left;
      if (result.value.existed || made.length === 0) alreadyScheduledAll(all, owner);
      else if (now) postingSoonAll(made, all, owner, { writeAnother, replaced, left, quiet });
      else scheduledAll(made, all, accountZone, owner, { writeAnother, replaced, left, quiet });
      // An account the screen showed as going, left out by the API at the press (its day filled up meanwhile): the
      // quiet bar does not speak of it, so it is said once, by name, with what to do.
      if (quiet && result.value.late.length > 0) say([...new Set(result.value.late.map((row) => row.reason))].join(' '), { tone: 'news' });
      if (!only && made.length > 0 && !result.value.existed) {
        const first = !now && result.value.left.length === 0 && result.value.firstSchedule === true && made.every(post => post.state === 'scheduled');
        settle(made, at, accountZone, first);
      }
      if (!only && made[0]) afterScheduling(made[0]);
      return null;
    },
    [afterScheduling, check, connected, owner, posts, saver, settle, targets.choice, writeAnother, zone.saved, zone.shown],
  );

  /** The orange button (or Post now): Schedule on what fits, at the time the fields show. */
  const scheduleAt = useCallback(
    async (at: number | 'now', checked?: readonly TargetAccount[], only: TargetAccount | null = null, retry?: Post) => {
      if (scheduling) return;
      setActionProblem(null);
      setScheduling(true);
      const problem = await press(at, only, checked, retry);
      setScheduling(false);
      setCheck(null);
      if (problem) setActionProblem(problem);
    },
    [press, scheduling],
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

  /** "Add to this post" or "Try again now on LinkedIn": that one account alone. */
  const onOne = useCallback(
    async (account: TargetAccount, at: number | 'now', retry?: Post) => {
      if (addingTo) return;
      // Check the destination again before a possible duplicate, or when TikTok requires its declaration.
      if (reviewOneAccount(account.network, retry)) {
        setActionProblem(null);
        // Its choices not made yet: said here, with nothing to agree to.
        const fit = whatFits([account], words, posts);
        if (fit.targets.length === 0) return void setActionProblem(fit.left[0] ? `${fit.left[0].reason} ${at === 'now' ? 'Nothing was posted.' : 'Nothing was scheduled.'}` : null);
        checkOpener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        setCheck({ at, only: account, posts, retry });
        return;
      }
      setActionProblem(null);
      setAddingTo(account.id);
      const problem = await press(at, account, undefined, retry);
      setAddingTo(null);
      if (problem) setActionProblem(problem);
    },
    [addingTo, posts, press, words],
  );

  /**
   * Update post: send the words and time together when both were edited. Offer Undo for the time.
   */
  const onUpdate = useCallback(
    async (at: number | null): Promise<string | null> => {
      const id = saver.snapshot().id;
      if (!id || id !== review.draftId || updating) return null;
      if (reviewConflict) return reviewConflict;
      const checked = at === null ? review : chosenReview;
      if (!checked) return REVIEW_TIMES;
      // A file still uploading is not in the post yet: Update post waits for it, as Schedule does.
      if (uploadingRef.current > 0) {
        setActionProblem(stillUploading(uploadingRef.current, 'Nothing was changed.'));
        return null;
      }
      setActionProblem(null);
      setUpdating(true);
      const snap = saver.snapshot();
      if (wholePane(snap).changed) {
        const problem = await updateWholeShown(saver, checked, zone.shown, owner, at);
        setUpdating(false);
        return problem;
      }
      const waiting = wholePane(saver.snapshot()).waiting;
      const problem = at === null
        ? null
        : waiting.length === checked.reviewed.length && stillReviewed(waiting, checked.reviewed, checked.times)
          ? await changeWholeTimeWithUndo(waiting, at, zone.shown, owner)
          : REVIEW_TIMES;
      setUpdating(false);
      return problem;
    },
    [chosenReview, owner, review, reviewConflict, saver, updating, zone.shown],
  );

  // Leaving a post whose waiting posts lack the newest words: a message that stays offers "Update post", so edits
  // never silently stay out of the post. Opening the post again takes the message away.
  const leaving = useRef({ zone: zone.shown, owner, review: leavingReview, conflict: reviewConflict });
  useLayoutEffect(() => {
    leaving.current = { zone: zone.shown, owner, review: leavingReview, conflict: reviewConflict };
  }, [zone.shown, owner, leavingReview, reviewConflict]);
  const openId = exists ? draft.id : null;
  useEffect(() => {
    if (openId) dismissWholeUnapplied(openId);
  }, [openId]);
  const left_ = useRef(false);
  useEffect(() => {
    left_.current = false;
    const chosen = chosenTime;
    return () => {
      left_.current = true;
      // The revision comes from the completed save. The accounts and time come from the last screen the person saw.
      const shown = leaving.current;
      const at = chosen.current;
      void saver.flush().then(() => {
        // Only when the pane is really gone (in development React draws a screen twice, and it is still here).
        if (!left_.current || !theSession().stillSignedInAs(shown.owner)) return;
        const offer = wholeLeavingOffer(saver.snapshot(), shown.conflict ?? at, Date.now(), shown.review);
        if (typeof offer === 'string') return failureToast(offer);
        if (offer) offerWholeUpdateAfterLeaving(offer, shown.zone, shown.owner);
      });
    };
  }, [saver]);

  const [backBusy, setBackBusy] = useState(false);
  const onMoveToDrafts = useCallback(
    (words: 'move' | 'unschedule' = 'move', keepAt: number | null = null) => {
      const id = saver.snapshot().id;
      if (!id || backBusy) return;
      setActionProblem(null);
      setBackBusy(true);
      void moveWholeToDraftsWithUndo(id, owner, words)
        .finally(() => setBackBusy(false))
        .then((moved) => {
        if (!moved) return;
        // The fields come back on the time it had, so scheduling it again is one press (never a time now past).
        if (keepAt !== null && keepAt > Date.now()) setAskedAt(keepAt);
        unsettle();
        // The keyboard goes to the Schedule button that comes back, not to the page.
        requestAnimationFrame(focusMain);
      });
    },
    [backBusy, focusMain, owner, saver, unsettle],
  );

  /** "Cancel post" while Post now counts down: every post about to go back to drafts, nothing posted. */
  const onCancelPost = useCallback(() => {
    const going = cancelTakes(soonPosts, posts, madeHere, settled);
    if (going.length === 0 || backBusy) return;
    setActionProblem(null);
    setBackBusy(true);
    // The bar stays until the posts are back in drafts: a cancel that came too late leaves it saying Posted.
    void undoAllAboutToPost(going, owner, canceledWords(going, posts))
      .finally(() => setBackBusy(false))
      .then((back) => {
        if (back) unsettle();
      });
  }, [backBusy, madeHere, owner, posts, settled, soonPosts, unsettle]);
  /** The way back the settled bar offers: Unschedule, or Cancel post while it counts down. */
  const settledBack = settled?.kind === 'scheduled' ? () => onMoveToDrafts('unschedule', settled.at) : onCancelPost;

  // Command or Control with Z unschedules or cancels while the bar is settled by this pane's own press (a post opened
  // later from the Calendar or the list is not undone by a key): never while typing in a field or the words, and
  // never under a dialog or a menu.
  const backKey = useRef<{ run: () => void; live: () => boolean }>({ run: settledBack, live: () => false });
  backKey.current = { run: settledBack, live: () => backOfferedAt(settled, zone.shown, Date.now()) };
  const backOffered = pressedHere && backOfferedAt(settled, zone.shown, Date.now());
  useEffect(() => {
    if (!backOffered) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !undoKey(event) || event.repeat) return;
      if (typingIn(event.target as HTMLElement | null) || coveredFor(document.activeElement, openLayers())) return;
      // Read at the press: the countdown may have ended since this screen was last drawn.
      if (!backKey.current.live()) return;
      event.preventDefault();
      backKey.current.run();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [backOffered]);

  /** Over the Calendar the panel closes onto the post's card; from Write, open its scheduled day. */
  const onCalendar = useCallback(() => {
    const first = posts.find((post) => post.state !== 'failed') ?? posts[0];
    if (!first) return;
    if (panel) return panel.onScheduled(first);
    router.push(addressOf('day', dayOf(Date.parse(first.publishAt), zone.shown)));
  }, [panel, posts, router, zone.shown]);

  /**
   * "Connect a social account": over this post, the connect form of the one network offered, or the tiles of every
   * network. The person never leaves the post: a form opens over it, and a network's own page comes back to it.
   */
  const onConnect = useCallback(() => {
    if (social.offered.length === 1) openConnectForm(null, social.offered[0]);
    else openNetworkPicker();
  }, [social.offered]);

  const onCopy = useCallback(async () => {
    if (copying) return;
    setActionProblem(null);
    setCopying(true);
    const { title: words_, text: newer, versions: own, media: pictures, mediaChoices: choices, networkDetails: details } = saver.snapshot();
    const id = await copyToNewDraft({ title: words_, text: newer, versions: own, media: pictures, mediaChoices: choices, networkDetails: details }, owner);
    setCopying(false);
    if (!id) return setActionProblem("Builtiz couldn't copy your changes to a new draft. Nothing was changed. Try again.");
    // Over the Calendar the copy opens in the same panel.
    if (panel) panel.onOpen(id);
    else router.push(`/drafts/${id}`);
  }, [copying, owner, panel, router, saver]);

  const changeText = useCallback((next: string) => saver.change({ text: next }), [saver]);
  // A starter is a deliberate edit. Recheck the live draft, including unsaved typing, on click.
  useImperativeHandle(starterRef, () => (starter: string) => {
    const live = saver.snapshot();
    if (draftId || live.phase !== 'ready' || live.exists || live.text || Object.keys(live.versions).length || activeTab !== 'shared') return false;
    if (editorHandle.current) editorHandle.current.insert(starter);
    else if (earlyBox.current) changeText(starter);
    else return false;
    return true;
  }, [activeTab, changeText, draftId, saver]);
  /** Typing in a network's own tab changes only that network's words. */
  const changeWords = useCallback(
    (next: string) => {
      if (activeTab === 'shared') return saver.change({ text: next });
      saver.change({ versions: { ...saver.snapshot().versions, [activeTab]: next } });
    },
    [activeTab, saver],
  );

  /** Bold or Italic was used in the open words: they are formatted from now on (its first press sets it). */
  const onUseMarks = useCallback(() => {
    const snap = saver.snapshot();
    if (!snap.formattedWords.includes(activeTab)) saver.change({ formattedWords: [...snap.formattedWords, activeTab] });
  }, [activeTab, saver]);
  const editorMarks = useMemo<EditorMarks>(() => ({ offered: offersMarks, shown: showsMarks, onUse: onUseMarks, onCursor: setCursorMarks }), [offersMarks, showsMarks, onUseMarks]);
  const onMark = useCallback(
    (kind: 'bold' | 'italic') => {
      if (!editorHandle.current) return;
      onUseMarks();
      editorHandle.current.toggle(kind);
    },
    [onUseMarks],
  );
  const chosenToSearch = useMemo(() => nameAccounts(activeTab, pressed, versions), [activeTab, pressed, versions]);
  const editorSuggestions = useMemo<EditorSuggestions>(() => ({ nameAccounts: chosenToSearch, searchNames, readTags }), [chosenToSearch]);
  const markedFor = useMemo(() => mentionNetworks(activeTab, networks, versions), [activeTab, networks, versions]);

  /** "Write a Bluesky version": a copy of the shared words, the network's own from now on, opened in its tab. */
  const onWriteVersion = useCallback(
    (network: SocialNetwork) => {
      const snap = saver.snapshot();
      // Formatted shared words stay formatted in the copy: its marks mean the same there.
      saver.change({ versions: writeVersion(network, snap), ...(snap.formattedWords.includes('shared') ? { formattedWords: [...snap.formattedWords, network] } : {}) });
      focusWords.current = true;
      setTab(network);
    },
    [saver, setTab],
  );

  /** "Use the shared words again": at once, with Undo, which puts the exact words back (saved like typing). */
  const onUseShared = useCallback(
    (network: SocialNetwork) => {
      const { versions: rest, removed } = withoutVersion(network, saver.snapshot().versions);
      if (removed === null) return;
      // Undo puts the words back as they were, Bold and Italic included.
      const wasFormatted = (saver.snapshot().formattedWords ?? []).includes(network);
      saver.change({ versions: rest });
      focusWords.current = true;
      setTab('shared');
      // As long as every other Undo: the short default went before a person could reach the button (24 Nov).
      say(sharedAgainWords(network), {
        tone: 'done',
        id: sharedAgainToast,
        duration: UNDO_SECONDS * 1000,
        undo: () => {
          const now = saver.snapshot();
          saver.change({ versions: withVersion(network, now.versions, removed), ...(wasFormatted ? { formattedWords: [...(now.formattedWords ?? []), network] } : {}) });
          focusWords.current = true;
          setTab(network);
        },
      });
    },
    [saver, setTab, sharedAgainToast],
  );

  /** A press on an account's chip in the rail: on or off; a waiting post comes off with Undo; a posted one says so. */
  const onAccount = useCallback(
    (chip: ChipState<SocialAccount>) => {
      const { account, locked, postState } = chip;
      if (!locked) {
        // A message about the choice before ("This post goes nowhere yet.") is no longer true: the chips say it now.
        toast.dismiss(railToast);
        return targets.choice.toggle(account.id);
      }
      if (postState === 'scheduled' || postState === 'on_hold') return onTakeOff(account);
      say(lockedChipWords(RULES[account.network].name, postState ?? ''), { tone: 'news' });
    },
    [onTakeOff, railToast, targets.choice],
  );

  /** A fix from the rail or the left-out list: a version of its own, its own words, or the shared words again. */
  const onFix = useCallback(
    (fix: Fix, network: SocialNetwork) => {
      if (fix === 'write') return onWriteVersion(network);
      if (fix === 'shared') return onUseShared(network);
      if (fix === 'no_images') return images.withoutImages(network);
      if (fix === 'no_video') return images.withoutVideos(network);
      if (fix === 'shorten') {
        // The image whose description is too long for this network, else its first.
        const going = imagesOn(network, saver.snapshot());
        const max = RULES[network].images?.descriptionMax;
        const long = going.find((image) => typeof max === 'number' && image.description.length > max) ?? going[0];
        if (long) setOpenImage(long.id);
        return;
      }
      if (fix === 'choose') {
        // Its own choices stop it: the keyboard goes to the field in its tab, else the tab opens on its images.
        if ((network === 'youtube' || network === 'tiktok') && detailsMissing(network, saver.snapshot().networkDetails, tiktokIds)) return askDetails(network);
        return setTab(network);
      }
      focusWords.current = true;
      setTab(network);
    },
    [askDetails, images, onUseShared, onWriteVersion, saver, setTab, tiktokIds],
  );

  // A fix can be pressed while the plain text box still stands in for the editor.
  const returnToEditor = () => {
    if (editorHandle.current) editorHandle.current.focus();
    else earlyBox.current?.focus();
  };

  const postWithout = (shownRail: typeof rail) => {
    const next = withoutLeftOut(targets.choice.chosen(), shownRail, lastOn.current);
    lastOn.current = next.last;
    setDock(null);
    chooseWithUndo(next.chosen, withoutWords(shownRail));
    // To the marks; with one network there are none: to its first account.
    requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-network-mark][tabindex="0"]') ?? document.querySelector<HTMLElement>('[role="group"][aria-label="Post to"] button'))?.focus());
  };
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
      // A post waits or went out on one of its accounts: its accounts open, where each post comes off with Undo.
      if (next.held) return setDock({ kind: 'network', network });
      if (next.on) {
        // The mark shows it: no message over the marks, only words for screen readers. A message about the choice
        // before ("This post goes nowhere yet.") is no longer true, so it goes (seen on the first live TikTok post).
        toast.dismiss(railToast);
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
      chooseWithUndo(next.chosen, next.chosen.length === 0 ? GOES_NOWHERE : nowGoesTo(lineFor(next.chosen)));
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-rail-all]')?.focus());
    },
    onOnly: (network) => {
      const before = targets.choice.chosen();
      const next = chooseOnly(before, rail, network, lastOn.current);
      lastOn.current = next.last;
      const changed = next.chosen.length !== before.length || next.chosen.some((id) => !before.includes(id));
      if (changed) chooseWithUndo(next.chosen, onlyWords(network));
    },
    onPaint: (marks, on) => {
      const next = paintNetworks(targets.choice.chosen(), rail, marks, on, lastOn.current);
      lastOn.current = next.last;
      anchor.current = marks.at(-1) ?? anchor.current;
      if (next.changed.length === 0) return;
      chooseWithUndo(next.chosen, on ? addedWords(next.changed.length, lineFor(next.chosen)) : next.chosen.length === 0 ? GOES_NOWHERE : notGoingWords(next.changed));
    },
    onPostWithout: () => postWithout(rail),
    onAccount,
    // In the phone layout a fix works on the words: the sheet shuts so they show, with the keyboard in them.
    onFix: (fix, network) => {
      // The X image fix removes its own button. Put the keyboard in the words once the sheet releases it.
      const returnToWords = fix === 'no_images' && network === 'x';
      if (returnToWords) {
        const snap = saver.snapshot();
        const chosen = targets.choice.chosen();
        const sharesElsewhere = chipStates(social.accounts, chosen, snap.posts).some(
          ({ account, pressed }) => pressed && account.network !== 'x',
        );
        const count = RULES.x.text.count;
        const hasLink = typeof count === 'function' && (count.links?.(snap.text.normalize('NFC')).length ?? 0) > 0;
        // The allowance check can lag behind typing. Use the current link so the person can remove it on X alone.
        if (typeof snap.versions.x === 'string') setTab('x');
        else if (sharesElsewhere && hasLink) onWriteVersion('x');
        else setTab('shared');
      }
      if (phone) {
        focusAfterFix.current = returnToWords ? 'words' : 'keep';
        setSheet(null);
      }
      onFix(fix, network);
      if (returnToWords && !phone) requestAnimationFrame(returnToEditor);
    },
    onSeePreview: (network) => {
      setPreviewShown(network);
      if (phone) return setSheet('preview');
      setRailMode('preview');
    },
  };

  /** "See the fixes" under the words: the left-out list opens in the rail and takes the keyboard. */
  const seeFixes = useCallback(() => {
    setRailMode('choose');
    setDock({ kind: 'left-out' });
    // In the phone layout the list is in the sheet: it opens with the keyboard on the list.
    if (phone) return openRailSheet('[data-left-out-close]');
    requestAnimationFrame(() => {
      const list = document.querySelector<HTMLElement>('[data-left-out-close]');
      if (list) return list.focus();
      // One network connected: there is no list, the reason shows over the words. The keyboard goes to the words.
      document.getElementById(wordsPaneId)?.querySelector<HTMLElement>('[contenteditable="true"], textarea')?.focus();
    });
  }, [openRailSheet, phone, wordsPaneId]);
  const sheetNow = useRef(sheet);
  sheetNow.current = sheet;
  const onSheetCloseFocus = (event: Event) => {
    // Switching sheets or opening another field must not move the keyboard back to the old opener.
    if (focusAfterFix.current || sheetNow.current !== null) event.preventDefault();
    if (focusAfterFix.current === 'words' && sheetNow.current === null) returnToEditor();
    focusAfterFix.current = null;
  };

  useEffect(() => {
    // Text typed into the box the server drew, before this page's code ran, is the person's: keep it. Only text
    // that differs from what the server drew counts as typed, so a draft's own text is never replaced by it.
    const box = earlyBox.current;
    const typed = typedBeforeCode(box);
    if (typed !== null) changeText(typed);
    if (box && document.activeElement === box) earlyFocus.current = true;
    setInBrowser(true);
  }, [changeText]);

  const onDelete = useCallback(async () => {
    const id = saver.snapshot().id;
    if (!id) return;
    setDeleting(true);
    setDeleteFailed(false);
    // Files still uploading end with the delete: Undo brings the draft back without them, and says so.
    const lost = keptUploadsFor(id);
    if (await saver.delete()) {
      draftDeleted(id);
      offerUndo(id, undefined, lost);
      if (panel) panel.onClose();
      else router.push('/');
      return;
    }
    setDeleting(false);
    setDeleteFailed(true);
  }, [panel, router, saver]);

  // Let the loaded editor and account choices mount before opening the actual chooser.
  useEffect(() => {
    if (!approval?.chooseAccounts || arrivalOpened.current || phase !== 'ready' || !ready || !pane.editable) return;
    const frame = requestAnimationFrame(() => {
      const element = split.current;
      if (!element) return;
      arrivalOpened.current = true;
      const isPhone = foldsRail(Math.round(element.getBoundingClientRect().width));
      if (isPhone) openRailSheet(null);
      else {
        setRailMode('choose');
        const side = composerBox.current?.querySelector<HTMLElement>('[data-composer-rail]');
        const first = side?.querySelector<HTMLElement>('[data-network-mark][tabindex="0"], [data-account-chip], a[href], button:not([disabled])');
        (first ?? side)?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [approval?.chooseAccounts, phase, ready, pane.editable, openRailSheet]);

  async function returnToApprovals() {
    if (!approval || returnBusy.current || scheduling || updating || addingTo || deleting) return;
    if (uploadingRef.current > 0) {
      say('Wait for the files to finish uploading before returning to Approvals.', { tone: 'failed' });
      return;
    }
    returnBusy.current = true;
    setReturning(true);
    try {
      const choice = targets.choice;
      const selected = [...choice.chosen()];
      // A deselection may match the last saved set while the previous selection is still in flight.
      await choice.flush();
      if (!['saved', 'idle'].includes(saver.snapshot().saveState)) await saver.flush();
      if (!['saved', 'idle'].includes(saver.snapshot().saveState)) {
        say('Save your draft before returning to Approvals.', { tone: 'failed' });
        if (sheet === 'rail') {
          setSheet(null);
          requestAnimationFrame(() => saveNotice.current?.focus());
        } else saveNotice.current?.focus();
        return;
      }
      if (choice.unsent() || selected.length !== choice.chosen().length || selected.some(id => !choice.chosen().includes(id))) {
        say('Builtiz could not save the selected accounts. Review them before returning to Approvals.', { tone: 'failed' });
        return;
      }
      if (uploadingRef.current > 0) return;
      router.push(approval.back);
    } finally {
      returnBusy.current = false;
      setReturning(false);
    }
  }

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
                  <Link href={approval?.back ?? "/"}>{approval ? "Back to Approvals" : "See your drafts"}</Link>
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
            {approval ? <Link className="underline" href={approval.back}>Back to Approvals</Link> : null}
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

  /** Until the editor's code has arrived, edit the same words the open tab will show. */
  const earlyEditor = (
    <textarea
      ref={earlyBox}
      value={shownWords}
      onChange={(event) => changeWords(event.target.value)}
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
      rows={3}
      className="block draft-writing-area w-full resize-none bg-transparent p-0 text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 focus:outline-hidden placeholder:text-muted-foreground [overflow-wrap:anywhere]"
    />
  );

  const firstPost = posts[0] ?? null;
  const listOf = (post: Post) => (post.state === 'posted' ? 'posted' : post.state === 'failed' ? 'failed' : 'scheduled');
  const busy = scheduling || updating;
  // The previews: each pressed account, with the words its network posts (once posted, the words that went).
  const previews: PreviewItem[] = pressed.map((account) => {
    const own = posts.find((post) => post.socialAccount?.id === account.id);
    const formatted = !pane.editable && own ? own.formatted === true : formattedWords.includes(typeof versions[account.network] === 'string' ? account.network : 'shared');
    const videoTitle = account.network === 'youtube' ? networkDetails.youtube?.videoTitle : undefined;
    return { key: account.id, network: account.network, account, words: !pane.editable && own ? own.text : wordsFor(account.network, words), formatted, ...(videoTitle ? { videoTitle } : {}) };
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
  const sharing = networks.filter((network) => typeof versions[network] !== 'string');
  const connectLink = social.turnedOn ? (
    <Link
      href={connectLinkOf(social.offered).href}
      // The address still opens Social accounts in a new tab; a plain press opens the networks over this post.
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        onConnect();
      }}
      data-slot="quiet-link"
      className="rounded-sm text-xs text-link underline-offset-2 underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      {connectLinkOf(social.offered).words}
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
      {solo && one.network === 'x' && one.problem?.kind === 'counted' && one.problem.withImages ? (
        <FixButtons one={one} chosenNetworks={1} onFix={railActions.onFix} />
      ) : null}
      {/* Some of its accounts are left out, the others still post: the same one-press fix as the left-out list. */}
      {one.problem && one.problem.accounts.length < one.on ? (
        <div>
          <Button variant="secondary" size="sm" className="h-7 pointer-coarse:h-11" onClick={() => postWithout([one])}>
            {leftOutHeading(one.problem.accounts.length).button}
          </Button>
        </div>
      ) : null}
    </div>
  );
  /** The link card's limit: the accounts of the network that get the post, else (all left out) every one pressed, as the rail counts. */
  const cardLimit = (network: PostNetwork) => {
    const out = rail.find((one) => one.network === network)?.problem?.accounts ?? [];
    const mine = pressed.filter((account) => account.network === network);
    const goes = mine.filter((account) => !out.includes(account.id));
    return limitsOf(goes.length > 0 ? goes : mine, { media, mediaChoices })[network];
  };
  const editPreviewWords = (network: SocialNetwork) => {
    const next = typeof versions[network] === 'string' ? network : 'shared';
    if (next !== activeTab) focusWords.current = true;
    setTab(next);
    if (sheet === 'preview') {
      focusAfterFix.current = 'words';
      setSheet(null);
    } else {
      requestAnimationFrame(returnToEditor);
    }
  };
  const previewPane = (
    <PostPreviews
      items={previews}
      rail={rail}
      shown={previewShown ?? previewForWords(activeTab, networks, words)}
      onShow={setPreviewShown}
      onChoose={solo ? null : () => (phone ? openRailSheet(null) : setRailMode('choose'))}
      problem={previewProblem}
      solo={solo}
      review={panel ? undefined : {
        problems: reviewProblems,
        ...(pane.editable ? { tailored: new Set(networks.filter((network) => typeof versions[network] === 'string')), onEdit: editPreviewWords } : {}),
      }}
      extra={(item) => {
        const images = previewMedia(words, posts, item.key, item.network, pane.editable);
        return images.length > 0 ? (
          <PreviewImages images={images} fit={RULES[item.network].images?.fit?.ratio} />
        ) : (
          <LinkCard network={item.network} words={item.words} textMax={item.account ? item.account.textMax : cardLimit(item.network)} />
        );
      }}
    />
  );

  // The images under the words (lib/draft-images.ts): shown where this copy of Builtiz stores images, or the draft has some.
  const shownMedia = !pane.editable && posts[0]?.media ? posts[0].media : media;
  const stripNetwork = activeTab === 'shared' ? null : activeTab;
  const strip =
    imagesOnHere || shownMedia.length > 0 ? (
      <MediaStrip
        media={shownMedia}
        uploads={pane.editable ? images.uploads : []}
        editable={pane.editable}
        phone={phone}
        network={pane.editable ? stripNetwork : null}
        going={stripNetwork ? new Set(imagesOn(stripNetwork, words).map((image) => image.id)) : undefined}
        canTick={stripNetwork ? canTickMore(stripNetwork, words) : false}
        room={images.room}
        videos={social.videos}
        onAdd={pickFiles}
        onOpen={setOpenImage}
        onRemove={images.remove}
        onMove={images.move}
        onTick={(id, on) => stripNetwork && images.tick(stripNetwork, id, on)}
        onRetry={images.retry}
        onDismiss={images.dismiss}
        say={images.say}
      />
    ) : null;
  /** What a network's tab says about its images, under its strip. */
  const stripNote =
    pane.editable && stripNetwork && media.length > 0 ? (
      mediaChoices[stripNetwork]?.mode === 'none' ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{`${RULES[stripNetwork].name} posts the words without images.`}</span>
          <QuietLink onClick={() => images.firstImages(stripNetwork)}>Put the images back</QuietLink>
        </p>
      ) : RULES[stripNetwork].images ? (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{`${RULES[stripNetwork].name} takes ${RULES[stripNetwork].images.max} images. The ticked ones post there.`}</span>
          {mediaChoices[stripNetwork] ? <QuietLink onClick={() => images.firstImages(stripNetwork)}>{`Post the first ${Math.min(RULES[stripNetwork].images.max, media.length)} again`}</QuietLink> : null}
        </p>
      ) : null
    ) : null;
  /** Files can be added: this copy stores images, the post can change, and the shared words are open. */
  const takesFiles = imagesOnHere && pane.editable;
  const toolsLine =
    pane.editable && !sharedInTab ? (
      <ToolsLine
        phone={phone}
        owner={owner}
        canAdd={imagesOnHere && activeTab === 'shared'}
        videos={social.videos}
        full={imagesOnHere && activeTab === 'shared' ? fullWords(media.length, DRAFT_IMAGES_MAX) : null}
        reuse={imagesOnHere && activeTab === 'shared' && owner ? { draftId: draft.id, media, room: images.room, onAdd: images.reuse } : undefined}
        onAdd={pickFiles}
        onEmoji={onEmoji}
        onEmojiClosed={() => editorHandle.current?.focus()}
        marks={offersMarks ? cursorMarks : null}
        onMark={onMark}
      />
    ) : null;

  /** The words of the open tab (or the post's own, once they cannot change). */
  const wordsField = (
    <div className={FIELD}>
      <span id={textId} className="sr-only">
        {activeTab === 'shared' ? 'Text' : `${RULES[activeTab].name} text`}
      </span>
      {sharedInTab ? (
        // A network's tab without words of its own: the shared words, shown. They change in "Shared words".
        <p className="min-h-24 text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 whitespace-pre-wrap text-ink-secondary [overflow-wrap:anywhere]">
          {text.trim() === '' ? <span className="text-muted-foreground">The shared words are empty.</span> : text}
        </p>
      ) : !pane.editable ? (
        // The post's own words: what went, or was meant to go. They cannot be changed here any more.
        <p className="min-h-48 text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {markedParts(pane.text).map((part, index) =>
            part.mark ? (
              <span key={index} className={part.mark === 'link' ? 'text-link underline underline-offset-2' : 'text-link'}>
                {part.text}
              </span>
            ) : (
              part.text
            ),
          )}
        </p>
      ) : inBrowser ? (
        <Suspense fallback={earlyEditor}>
          {/* Once the editor itself has the keyboard, the asks to focus it are spent: a later tab or version that
              draws the editor again leaves the keyboard where the person put it. */}
          <div
            className="contents"
            onFocus={(event) => {
              if ((event.target as Element) === earlyBox.current) return;
              focusWords.current = false;
              earlyFocus.current = false;
            }}
          >
            <PostEditor
            key={`${activeTab} ${draft.textReplacements}`}
            initialText={shownWords}
            onChange={changeWords}
            limit={markFrom(activeTab, countedNetworks, words, networkLimits)}
            placeholder="Write what you want to say."
            labelledBy={textId}
            describedBy={countId}
            autoFocus={focusWords.current || (!draftId && draft.textReplacements === 0 ? 'if-idle' : earlyFocus.current)}
            linksOf={linksOfWords}
            handle={editorHandle}
            mentionNetworks={markedFor}
            marks={editorMarks}
            suggestions={editorSuggestions}
          />
          </div>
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
        {spends ? `${limitWords(limit)} ${spends}` : limitWords(limit)}
      </span>
      {limit.over ? (
        <p>
          {/* The words are the editor's description already; the button stays reachable and named. */}
          <span aria-hidden="true" className="font-medium text-not-posted-foreground">
            {limit.over}
          </span>
          {leftOut.length > 0 && !solo ? (
            <>
              <span aria-hidden="true">{' · '}</span>
              <QuietLink onClick={seeFixes}>See the fixes</QuietLink>
            </>
          ) : null}
        </p>
      ) : null}
      {limit.fit ? (
        <p aria-hidden="true" className="text-muted-foreground">
          {limit.fit}
        </p>
      ) : null}
      {limit.quiet ? (
        <p aria-hidden="true" className="text-muted-foreground">
          {limit.quiet}
        </p>
      ) : null}
      {/* Why a network's count drops faster than the typing; read to screen readers with the description above. */}
      {limit.note ? (
        <p aria-hidden="true" className="text-muted-foreground">
          {limit.note}
        </p>
      ) : null}
      {/* Read to screen readers with the editor's description above. */}
      {spends ? (
        <p aria-hidden="true" className="text-muted-foreground">
          {spends}
        </p>
      ) : null}
      {/* Formatted shared words going to a network that shows the marks as typed: said per network, with its fix. */}
      {strays.map((network) => (
        <p key={network} className="text-muted-foreground">
          {strayMarksWords(network)}
          {' · '}
          <QuietLink
            onClick={() => {
              saver.change({ versions: { ...saver.snapshot().versions, [network]: withoutMarks(text) } });
              focusWords.current = true;
              setTab(network);
            }}
          >
            {withoutMarksLabel(network)}
          </QuietLink>
        </p>
      ))}
      {/* A network that takes fewer images posts the first ones: said once, with the way to choose others. */}
      {activeTab === 'shared'
        ? postsFirst(networks, words).map((one) => (
            <p key={one.network} className="text-muted-foreground" data-posts-first>
              {one.words}
              {' · '}
              <QuietLink onClick={() => setTab(one.network)}>Choose</QuietLink>
            </p>
          ))
        : null}
      {media.length > 0 && networks.some((network) => imagesOn(network, words).length > 0 && cardLink(network, wordsFor(network, words), cardLimit(network)) !== null) ? <p className="text-muted-foreground">{NO_LINK_PREVIEW}</p> : null}
    </div>
  ) : null;

  /** The tab line over the words: "Shared words", each network with its own, and the way to give one its own. */
  const tabLine = showTabs ? (
    <div className="@container/tabline flex min-w-0 items-end gap-1 border-b sm:gap-6">
      {/* It scrolls, so it clips: 4 px of room round each tab (its margin gives it back, so the words stay 3 px in as
          before) keeps the focus outline whole. From the start, not centred: a centred line that overflows puts its first tab past
          the left edge, where scrolling never reaches. On touch the line grows by that room, so a tab stays as tall as it was. */}
      <TabsList ref={tabLineRef} aria-label="Words for" variant="line" onFocus={(event) => revealTab(event.target)} className="-mx-1 h-auto min-w-0 flex-1 justify-start overflow-x-auto pt-1 pr-1 pb-1.5 pl-[7px] pointer-coarse:h-12">
        {tabs.map((name) => {
          const mine = name === 'shared' ? null : counted.find((one) => one.network === name);
          return (
            <TabsTrigger key={name} value={name} className="min-w-max flex-none px-0 pr-2 text-body font-medium @min-[420px]/tabline:pr-4" title={name === 'shared' ? 'Every chosen network posts these, unless it has its own' : undefined}>
              {name === 'shared' ? (
                <>
                  Shared words
                  {tabs.length > 1 && sharing.length > 0 ? <span className="text-xs font-normal text-muted-foreground tabular-nums @max-[420px]/tabline:sr-only">{sharing.length === 1 ? '1 network' : `${sharing.length} networks`}</span> : null}
                </>
              ) : (
                <>
                  <NetworkIcon network={name} className="size-4" />
                  {RULES[name].name}
                  {mine && mine.over > 0 ? <span className="text-xs font-normal text-not-posted-foreground">{`${mine.over.toLocaleString('en-US')} over`}</span> : null}
                  {/* A network whose own choices still stop the post: a dot, and its name says so to a screen reader. */}
                  {pane.editable && detailsMissing(name, networkDetails, tiktokIds) ? (
                    <span data-tab-missing className="size-1.5 rounded-full bg-not-posted-foreground">
                      <span className="sr-only">{`, ${RULES[name].name}'s choices need a look`}</span>
                    </span>
                  ) : null}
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
            <Button variant="ghost" size="sm" className="ml-auto mb-1 flex-none gap-1 px-2 text-body text-ink-secondary pointer-coarse:h-11" aria-label="Own words for a network" title="One network posts different words">
              <Plus aria-hidden="true" />
              <span className="@max-[305px]/tabline:sr-only @min-[520px]/tabline:hidden">Own words</span>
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

  /** A post that went out and cannot change: the rail says where it went, without the ways to choose again. */
  const railPosted = pane.mode === 'none' && posts.length > 0 && posts.every((post) => post.state === 'posted');
  const railHead = railPosted ? 'Posted to' : 'Posting to';

  /** One network: its accounts, on top of its preview. */
  const soloHead = solo ? (
    <div className="flex flex-col gap-1 px-4 pt-3 pb-2.5">
      <p className="text-xs text-muted-foreground">{railHead}</p>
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
  ) : null;
  const networkRail = (
    <NetworkRail rail={rail} chosen={targets.chosen} count={count} dock={dock} onDock={setDock} actions={railActions} below={waitsLines} posted={railPosted} {...(railPosted ? {} : savedChoices)} />
  );
  /** Where the post goes, before the accounts are read and with none connected: the same beside the words and in the sheet. */
  const samplePreview = ready && social.turnedOn && rail.length === 0 && pane.editable && phase === 'ready';
  const railWaits = !ready ? (
    <RailWaiting failed={social.status === 'failed'} onRetry={() => loadSocialAccounts()} />
  ) : rail.length === 0 ? (
    social.turnedOn ? (
      <RailFirstUse connect={connectLink} example={samplePreview ? <ExamplePostPreview words={words} /> : undefined} />
    ) : (
      <div className="flex flex-col gap-1 px-4 pt-3.5 pb-4">
        <p className="text-xs text-muted-foreground">Posting to</p>
        <p className="text-lead font-semibold tracking-[-0.01em]">{RULES.test.name}</p>
      </div>
    )
  ) : null;

  /** The rail: where the post goes (or, with one network, how it looks), beside the words. */
  const railBody =
    railWaits ??
    (solo ? (
      <div className="flex flex-col">
        {soloHead}
        <div data-composer-preview tabIndex={-1} className="border-t">{previewPane}</div>
      </div>
    ) : (
      <div className="flex flex-col">
        <Tabs value={railMode} onValueChange={(next) => {
          if (next === 'preview') setPreviewShown(null);
          setRailMode(next as 'choose' | 'preview');
        }} className="gap-0">
          <TabsList aria-label="This side shows" className="mx-4 mt-3 w-auto pointer-coarse:h-11">
            <TabsTrigger value="choose">{railHead}</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          <TabsContent value="preview" data-composer-preview tabIndex={-1} className="mt-2.5 border-t">
            {previewPane}
          </TabsContent>
          <TabsContent value="choose" tabIndex={-1}>{networkRail}</TabsContent>
        </Tabs>
      </div>
    ));
  /** The phone layout's sheet "Where this post goes": the rail without its preview, which has its own button. */
  /**
   * One network, in the phone layout's sheet: why an account is left out, under its chips, with the fix. Beside the
   * words the preview says it; the sheet has no preview, and the count line that opened it says "1 left out".
   */
  const soloLeftOut =
    solo && rail[0]!.problem?.leftOut ? (
      // "See the fixes" puts the keyboard here, on the reason (it has no list to land on).
      <div data-left-out-close tabIndex={-1} className="flex flex-col gap-2 border-t px-4 py-3 text-xs focus:outline-hidden">
        {previewProblem(rail[0]!)}
      </div>
    ) : null;
  const sheetBody =
    railWaits ??
    (solo ? (
      <>
        {soloHead}
        {soloLeftOut}
      </>
    ) : (
      networkRail
    ));
  /** The folded rail: one line over the words that opens the sheet (lib/network-rail.ts `postingLine`). */
  const line = postingLine(rail, railPosted);
  /** The list this item is in, for the folded list's button. */
  const inList = firstPost ? listOf(firstPost) : 'drafts';
  const fold = writeFold && !backTo ? foldButton(inList, writeFold.countOf(inList)) : null;
  const writingDraft = pane.editable && !panel && !calendarBack;
  // These are shortcuts to the real controls, in the usual writing order.
  // They never move a draft forward or mark a review as done.
  const showJourney = pane.editable && posts.length === 0 && phase === 'ready' && ready && social.turnedOn;
  const nextAction = !text.trim() && !Object.values(versions).some((version) => version?.trim())
    ? 'write' : pressed.length === 0 ? 'accounts' : 'review';
  const focusRail = (preview = false) => requestAnimationFrame(() => {
    const side = composerBox.current?.querySelector<HTMLElement>('[data-composer-rail]');
    const target = preview ? '[data-composer-preview]' : '[role="tab"][aria-selected="true"], [data-account-chip]';
    (side?.querySelector<HTMLElement>(target) ?? side)?.focus();
  });
  const openAccounts = () => {
    if (ready && social.turnedOn && rail.length === 0 && social.offered.length) return onConnect();
    if (phone) return openRailSheet(null);
    setRailMode('choose');
    focusRail();
  };
  const openReview = () => {
    setPreviewShown(null);
    if (phone) {
      sheetFocus.current = null;
      setSheet('preview');
    } else {
      setRailMode('preview');
      focusRail(true);
    }
  };
  const journey = [
    { id: 'write', label: 'Write', access: 'Write post text', icon: PenLine, action: returnToEditor },
    { id: 'accounts', label: 'Accounts', access: 'Accounts and versions', icon: UsersRound, action: openAccounts },
    { id: 'review', label: 'Review', access: 'Review post preview', icon: Eye, action: openReview, disabled: !ready || (!samplePreview && pressed.length === 0) },
    { id: 'time', label: 'Time', access: 'Time to post', icon: CalendarClock, action: () => dateField.current?.focus() },
  ];
  /** Where the sheets from the foot sit: over the composer, so a narrow pane on a wide window keeps them in it. */
  const sheetPlace = () => {
    const box = composerBox.current?.getBoundingClientRect();
    if (!box || typeof window === 'undefined' || window.innerWidth < 640) return undefined;
    return { left: box.left, right: 'auto', width: box.width };
  };

  return (
    <Section ref={composerBox} aria-label="Open draft" className="@container/compose flex-1 md:min-h-0">
      {/* What belongs to this draft: the way back on a narrow window, whether it is saved, and delete. */}
      {/* data-message-anchor: a message sits centred in this bar, between what is open and whether it is saved. */}
      <div data-message-anchor className={`flex min-h-pane-header flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 @min-[480px]/compose:flex-nowrap ${panel ? 'justify-end' : 'justify-between'}`}>
        {/* Where it is: the list folded into a button ("Drafts 3", until the list stays beside it from 1600 px), then
            what is open. Opened from the Calendar, the way back to it instead. */}
        <div className={panel ? 'hidden' : 'flex min-w-0 shrink-0 items-center gap-1 @min-[480px]/compose:shrink'}>
          {fold && writeFold ? (
            <>
              <Button variant="ghost" size="sm" aria-haspopup="dialog" className="-ml-2 flex-none text-ink-secondary wide:hidden pointer-coarse:h-11" onClick={() => writeFold.open(inList)}>
                <List aria-hidden="true" />
                {fold.words}
                {fold.count ? <span className="text-xs text-muted-foreground tabular-nums">{fold.count}</span> : null}
              </Button>
              <ChevronRight aria-hidden="true" className="hidden size-3 flex-none text-muted-foreground @min-[480px]/compose:block wide:hidden!" />
            </>
          ) : approval ? (
            <Button variant="ghost" size="sm" className="-ml-2 flex-none pointer-coarse:h-11" aria-disabled={returning || scheduling || updating || !!addingTo || deleting} onClick={() => void returnToApprovals()}>
              <ArrowLeft aria-hidden="true" />
              {returning ? 'Saving…' : 'Back to Approvals'}
            </Button>
          ) : backTo ? (
            <Button variant="ghost" size="sm" asChild className="-ml-2 flex-none">
              <Link href={backTo}>
                <ArrowLeft aria-hidden="true" />
                Calendar
              </Link>
            </Button>
          ) : null}
          <h2 className={`hidden min-w-0 truncate px-1 text-body font-medium @min-[480px]/compose:block ${writingDraft ? 'text-ink-secondary' : ''}`}>{title.trim() || (!exists ? 'New post' : pane.editable ? 'Untitled draft' : 'Untitled post')}</h2>
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2">
          {/* Saved, Saving…, Not saved yet, Offline, or the post's state in its own colour (lib/save-state.ts). */}
          <SaveStateMark state={headerNow} onSaveProblem={() => saveNotice.current?.focus()} />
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
                {/* One name for one action on this screen: the bar says Unschedule, so the menu does while a post waits. */}
                {posts.some((post) => post.state === 'scheduled') ? (
                  <DropdownMenuItem onSelect={() => onMoveToDrafts('unschedule', firstWaiting ? Date.parse(firstWaiting.publishAt) : null)}>Unschedule</DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => onMoveToDrafts()}>Move to drafts</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      {showJourney ? (
        <div role="group" aria-label="Post preparation" className="flex-none border-b bg-background/65 px-2 py-1 sm:px-4">
          <ol className="grid grid-cols-4 gap-1 @min-compose-split/compose:max-w-column">
            {journey.map(({ id, label, access, icon: Icon, action, disabled }) => (
              <li key={id} className="min-w-0">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={disabled}
                  aria-label={access}
                  onClick={action}
                  className={`h-11 w-full min-w-0 gap-1 rounded-lg px-1 text-xs font-semibold @min-[480px]/compose:gap-2 @min-[480px]/compose:text-body ${nextAction === id ? 'bg-scheduled text-scheduled-foreground hover:bg-scheduled/80' : 'text-ink-secondary'}`}
                >
                  <Icon aria-hidden="true" className="hidden size-3.5 @min-[380px]/compose:block @min-[480px]/compose:size-4" />
                  {label}
                </Button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {/* The phone layout (a pane under 832 px): the rail folds to one line over the words, and opens as a sheet. */}
      <div className="flex flex-none border-b bg-rail @min-compose-split/compose:hidden">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={openAccounts}
          className="flex min-h-15 min-w-0 flex-1 items-center gap-2.5 px-4 py-2 text-left @max-[375px]/compose:gap-1.5 @max-[375px]/compose:px-2.5 -outline-offset-2 hover:bg-muted/60"
        >
          <span className="flex flex-none items-center gap-1.5">
            {line.marks.length > 0 ? (
              <span className="flex flex-none -space-x-1.5">
                {line.marks.map((network) => (
                  <span key={network} className="rounded-md ring-2 ring-rail">
                    <NetworkIcon network={network} className="size-6" />
                  </span>
                ))}
              </span>
            ) : (
              <span className="flex size-6 items-center justify-center rounded-md border border-dashed border-input-edge text-ink-secondary">
                <Plus aria-hidden="true" className="size-3" />
              </span>
            )}
            {line.more > 0 ? <span className="text-xs font-medium text-ink-secondary">{`+${line.more}`}</span> : null}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-xs leading-4 text-muted-foreground">
              {ready ? (line.leftOut > 0 ? <span className="font-medium text-not-posted-foreground">{line.top}</span> : line.top) : railHead}
            </span>
            <span className="wrap-anywhere text-body leading-[17px] font-semibold">
              {!ready ? (social.status === 'failed' ? 'Social accounts did not load' : 'Loading your social accounts…') : rail.length === 0 && !social.turnedOn ? RULES.test.name : line.line}
            </span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
        </button>
        {ready && (rail.length > 0 || samplePreview) ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={openReview}
            className="flex min-h-15 w-17 flex-none flex-col items-center justify-center gap-1 border-l text-xs font-medium text-ink-secondary -outline-offset-2 hover:bg-muted/60"
          >
            <Eye aria-hidden="true" className="size-4" />
            Preview
          </button>
        ) : null}
      </div>

      {/* The words and the rail, side by side with a line to drag between them, from 832 px of pane. From a window of
          768 px the header and the bar stay put: the words and the rail scroll inside. */}
      <div
        ref={split}
        className="flex flex-1 flex-col md:min-h-0 @min-compose-split/compose:flex-row"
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
          // Save recovery must never invoke the scheduling shortcut or decide a conflict.
          if (saveNotice.current?.contains(event.target as Node) || (event.target as HTMLElement).closest('[data-save-help]')) return;
          // After a refusal the shortcut tries again, as a click does ("Try again" must work from the keyboard).
          if (main && main.getAttribute('aria-disabled') !== 'true') main.click();
        }}
      >
        <div
          id={wordsPaneId}
          data-save-scroll
          className={`@container/words relative flex min-w-0 flex-1 flex-col px-4 pt-4 sm:px-8 sm:pt-6 md:min-h-0 md:overflow-y-auto @min-compose-split/compose:pt-7 @min-[1100px]/compose:px-12 ${dropping !== null ? 'outline-2 -outline-offset-4 outline-foreground outline-dashed' : ''}`}
          // Files dropped on the words, or an image pasted into them, go to the strip: never into the text.
          onDragEnter={(event) => {
            if (!takesFiles || !event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            setDropping(event.dataTransfer.items.length);
          }}
          onDragOver={(event) => {
            if (!takesFiles || !event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(null);
          }}
          onDropCapture={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return;
            // Never the browser's own answer to a dropped file (it would open it in place of Builtiz).
            event.preventDefault();
            event.stopPropagation();
            setDropping(null);
            if (takesFiles) images.add(Array.from(event.dataTransfer.files));
          }}
          onPasteCapture={(event) => {
            const files = Array.from(event.clipboardData.files).filter((file) => isImageFile(file, social.videos));
            if (!takesFiles || files.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            images.add(files);
          }}
        >
          {dropping !== null ? (
            <p aria-hidden="true" className="pointer-events-none sticky top-2 z-10 mx-auto -mb-7 w-fit rounded-full bg-foreground px-3 py-1 text-xs font-medium text-card">
              {dropWords(dropping, social.videos)}
            </p>
          ) : null}
          {/* One comfortable column of writing (680 px, decided 25 Nov), whatever the window: lines stay readable
              on a wide screen, and the count sits right under the words. */}
          <div className="mx-auto flex w-full max-w-column flex-1 flex-col">
          {/* One row per account, with what each needs: post state, at the words' left edge (the rail is for choosing).
              Hidden while they would only repeat the settled bar (lib/schedule-bar.ts rowsRepeatBar). */}
          <div className="-mx-4 mb-4 empty:hidden sm:-mx-8 @min-[1100px]/compose:-mx-12">
            {rowsRepeatBar(settledKind, postRows(posts, { zone: zone.shown, now: Date.now() }), addable.length) ? null : <PostRowsPane
              wide="max-w-none! px-4! sm:px-8! @min-[1100px]/compose:px-12!"
              posts={posts}
              accounts={social.status === 'ready' && social.turnedOn && social.owner === owner ? social.accounts : []}
              offered={social.status === 'ready' && social.owner === owner ? social.offered : undefined}
              zone={zone.shown}
              owner={owner}
              addable={addable}
              busy={addingTo}
              onTryAgain={(post) => {
                const account = social.accounts.find((one) => one.id === post.socialAccount?.id && one.state !== 'disconnected');
                // Every press answers: an account no longer here says so instead of doing nothing.
                const current = saver.snapshot().posts.find((one) => one.id === post.id);
                if (account && sameDelivery(post, current)) void onOne(account, 'now', post);
                else setActionProblem(PLACE_CHANGED_NOW);
              }}
              onAdd={(account) => void onOne(account, addToPostWhen(posts, Date.now()))}
            />}
          </div>
          <div className="flex flex-col gap-4">
            {actionProblem ? (
              <Notice actions={actionProblem === SCHEDULE_UNCONFIRMED ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href="/calendar" target="_blank" rel="noopener" aria-label="Check Calendar in a new tab">Check Calendar</Link>
                </Button>
              ) : undefined}>{actionProblem}</Notice>
            ) : null}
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
          </div>
          {/* Keep the one save alert in reach as the text scrolls. Longer conflict choices stay in the page. */}
          <div
            ref={saveNotice}
            tabIndex={-1}
            data-save-help={feedback ?? undefined}
            className={`flex flex-col gap-4 empty:hidden [div:not(:empty)+&]:mt-4 ${feedback ? 'sticky top-0 z-10 bg-card py-1' : ''}`}
          >
            {feedback ? (
              <SaveFeedback state={feedback} retry={() => {
                if (saver.snapshot().saveState !== 'failed' || !online) return;
                if (saveNotice.current?.contains(document.activeElement)) returnToEditor();
                void saver.flush();
              }} />
            ) : null}
            {saveState === 'changed_elsewhere' ? (
              <Notice
                actions={
                  <>
                    <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => void saver.settle('mine')}>
                      Save my text
                    </Button>
                    <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => void saver.settle('theirs')}>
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
                  <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => void saver.saveAsNew()}>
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

          {saveState === 'changed_elsewhere' || saveState === 'gone' || saveState === 'too_long' ? (
            <SaveProblemLink state={saveState} notice={saveNotice} />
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
              className={`w-full text-ellipsis bg-transparent text-display tracking-[-0.02em] focus:text-clip focus:outline-hidden placeholder:font-normal placeholder:text-muted-foreground ${writingDraft ? 'font-bold' : 'font-semibold'}`}
              onChange={(event) => saver.change({ title: event.target.value })}
            />
            <span id={titleId} className="sr-only">
              Only you see the title.
            </span>
          </div>

          {/* The tab line is always there with two networks or more; the words are the open tab's panel. */}
          {showTabs ? (
            // Arrow keys move between tabs; Enter, Space or a click opens one, so the keyboard is never pulled into the words.
            <Tabs value={activeTab} onValueChange={(next) => setTab(next as WordsTab)} activationMode="manual" className={`flex flex-col gap-0 ${writingDraft ? 'mt-3' : 'mt-4'}`}>
              {tabLine}
              {activeTab !== 'shared' ? (
                sharedInTab ? (
                  <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>Uses the shared words</span>
                    <QuietLink onClick={() => onWriteVersion(activeTab)}>{writeVersionLabel(activeTab)}</QuietLink>
                  </p>
                ) : (
                <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>{`${RULES[activeTab].name} posts these words, not the shared words.`}</span>
                  <QuietLink onClick={() => onUseShared(activeTab)}>Use the shared words again</QuietLink>
                </p>
                )
              ) : null}
              <TabsContent value={activeTab} forceMount tabIndex={-1} className="mt-5">
                {wordsField}
                {strip}
                {stripNote}
                {activeTab === 'youtube' ? (
                  <YoutubeFields
                    details={networkDetails.youtube ?? {}}
                    video={imagesOn('youtube', { media, mediaChoices }).find((one) => one.kind === 'video')}
                    ask={detailsAsk?.network === 'youtube' ? detailsAsk.n : 0}
                    onAsked={() => setDetailsAsk(null)}
                    onNothingToFix={focusMain}
                    stillAsked={stillAsked}
                    onChange={(next) => saver.change({ networkDetails: { ...saver.snapshot().networkDetails, youtube: next } })}
                  />
                ) : null}
                {activeTab === 'tiktok' ? (
                  <TikTokFields
                    details={networkDetails.tiktok ?? {}}
                    accountIds={tiktokIds}
                    onAvailability={checkTikTokChoices}
                    owner={owner}
                    privateOnly={social.privateOnly.includes('tiktok')}
                    waiting={posts.some((post) => post.network === 'tiktok' && isLive(post))}
                    ask={detailsAsk?.network === 'tiktok' ? detailsAsk.n : 0}
                    onAsked={() => setDetailsAsk(null)}
                    onNothingToFix={focusMain}
                    stillAsked={stillAsked}
                    onChange={changeTikTok}
                  />
                ) : null}
              </TabsContent>
            </Tabs>
          ) : (
            <div className="mt-5">
              <span className="sr-only">Words</span>
              {wordsField}
              {strip}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-1 sm:gap-x-2">
            {toolsLine}
            {writingDraft && activeTab === 'shared' && owner && theSession().stillSignedInAs(owner) ? (
              <PostTemplates
                owner={owner}
                words={templateWords(draft)}
                canInsert={canInsertTemplate(draft)}
                readWords={() => theSession().stillSignedInAs(owner) ? templateWords(saver.snapshot()) : null}
                createNew={async (id, text, stillHere) => {
                  const result = await newDraftFromTemplate({ id, text }, {
                    stillHere: () => stillHere() && theSession().stillSignedInAs(owner),
                    uploadsPending: () => uploadingRef.current > 0,
                    flush: () => saver.flush(),
                    snapshot: () => saver.snapshot(),
                    create: (draft) => createDraft(draft, owner),
                  });
                  if (result === 'created' && stillHere() && theSession().stillSignedInAs(owner)) {
                    loadDrafts(true);
                    router.push(`/drafts/${id}`);
                  }
                  return result;
                }}
                insert={(starter) => {
                  if (!theSession().stillSignedInAs(owner) || !canInsertTemplate(saver.snapshot())) return false;
                  if (editorHandle.current) editorHandle.current.insert(starter);
                  else if (earlyBox.current) changeText(starter);
                  else return false;
                  return true;
                }}
              />
            ) : null}
            {writingDraft && activeTab === 'shared' && owner && theSession().stillSignedInAs(owner) ? (
              <PublishingSetups key={owner} owner={owner} zone={zone.shown} createNew={async (id, text, stillHere, setup) => {
                const result = await newDraftFromTemplate({ id, text, socialAccountIds: setup.socialAccountIds }, {
                  stillHere: () => stillHere() && theSession().stillSignedInAs(owner),
                  uploadsPending: () => uploadingRef.current > 0,
                  flush: () => saver.flush(),
                  snapshot: () => saver.snapshot(),
                  create: (draft) => createDraft(draft, owner),
                });
                if (result === 'created' && stillHere() && theSession().stillSignedInAs(owner)) {
                  loadDrafts(true);
                  const at = setup.at !== null && setup.at > Date.now() ? `?at=${encodeURIComponent(new Date(setup.at).toISOString())}` : '';
                  router.push(`/drafts/${id}${at}`);
                }
                return result;
              }} />
            ) : null}
          </div>
          {/* The strip's one polite voice: an upload starting and ending, a move, a remove. */}
          <span role="status" className="sr-only" data-strip-said>
            {images.said}
          </span>
          {imagesOnHere && pane.editable ? (
            <input
              ref={fileInput}
              type="file"
              accept={`image/jpeg,image/png,image/gif,image/webp,image/avif,image/heic,image/heif,.heic,.heif,.avif${social.videos ? ',video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm' : ''}`}
              multiple
              hidden
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                images.add(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          ) : null}
          {limitRow}
          {/* The room under the count is the words' too: a press there puts the cursor in them, at the end. */}
          <div
            aria-hidden="true"
            className={`min-h-6 flex-1 ${pane.editable ? 'cursor-text' : ''}`}
            onMouseDown={(event) => {
              if (!pane.editable) return;
              const words = document.getElementById(wordsPaneId)?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
              if (!words) return;
              event.preventDefault();
              words.focus();
              if (words instanceof HTMLTextAreaElement) words.setSelectionRange(words.value.length, words.value.length);
              else {
                const range = document.createRange();
                range.selectNodeContents(words);
                range.collapse(false);
                window.getSelection()?.removeAllRanges();
                window.getSelection()?.addRange(range);
              }
            }}
          />
          </div>
        </div>

        <div className="hidden @min-compose-split/compose:flex">
          <RailDivider width={railW} room={room} onWidth={onRailWidth} onReset={() => setRailSaid(RAIL_RESET)} controls={wordsPaneId} />
        </div>

        {/* The rail. Esc goes back: from the preview to Posting to, and shuts what is open under the marks. */}
        <aside
          data-composer-rail
          tabIndex={-1}
          aria-label={solo ? 'Where this post goes, and how it looks' : railMode === 'preview' ? 'How this post looks' : 'Where this post goes'}
          className="hidden flex-none border-l bg-rail @min-compose-split/compose:block @min-compose-split/compose:w-(--rail-w) md:overflow-y-auto"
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
          {/* In the phone layout the rail is drawn only in its sheet: one rail on the page, one place for the keyboard. */}
          {phone ? null : railBody}
          <span role="status" className="sr-only">
            {railSaid}
          </span>
        </aside>
      </div>
      {/* When it posts, and the buttons, pinned at the foot. After Schedule or Post now the bar itself says what happened. */}
      {settled ? (
        <SettledBar
          settled={settled}
          zone={zone.shown}
          backBusy={backBusy}
          onBack={settledBack}
          onCalendar={onCalendar}
          onWriteAnother={writeAnother}
          onRetime={() => {
            setRetiming(true);
            requestAnimationFrame(() => dateField.current?.focus());
          }}
          anotherRef={anotherRef}
          keyOffered={backOffered}
          fresh={pressedHere}
          firstSchedule={firstSchedule}
          scheduledBy={scheduledByLine(posts)}
        />
      ) : pane.mode === 'schedule' || pane.mode === 'update' ? (
        <ScheduleBar
          key={firstWaiting ? `${firstWaiting.id} ${firstWaiting.publishAt}` : 'new'}
          placeWords={placeWords}
          full={full}
          checkedAt={checksAt}
          chosenAccounts={targets.chosen}
          fullOnX={targets.chosen.length > 0 && targets.chosen.every((id) => accounts.find((account) => account.id === id)?.network === 'x')}
          owner={owner}
          zone={zone.shown}
          askedAt={askedAt}
          post={pane.mode === 'update' && firstWaiting ? firstWaiting : null}
          wordsChanged={pane.changed}
          busy={busy}
          refused={actionProblem !== null}
          scheduleLabel={busy ? 'Scheduling…' : plan.label}
          unusable={ready ? (plan.disabled ? (plan.description ?? plan.label) : null) : null}
          quietWhy={plan.quiet}
          postNow={!plan.connect}
          connect={ready && plan.connect}
          retiming={timeFieldsOpen}
          onBlocked={() => {
            // A press that cannot send answers by taking the keyboard to what is missing: the field in YouTube's or
            // TikTok's tab, a network's mark, or the words.
            if (plan.fixIn === 'youtube' || plan.fixIn === 'tiktok') return askDetails(plan.fixIn);
            const marks = '[data-network-mark][tabindex="0"], [data-account-chip]';
            // In the phone layout the marks are in the sheet: it opens with the keyboard on them.
            if (phone && pressed.length === 0 && connected > 0) return openRailSheet(marks);
            const where = pressed.length === 0 && connected > 0 ? document.querySelector<HTMLElement>(marks) : document.querySelector<HTMLElement>('[data-lexical-editor]');
            where?.focus();
          }}
          buttonRef={mainButtonRef}
          dateRef={dateField}
          onCheck={(at) => {
            setActionProblem(null);
            // The test network of a local build has no networks to list: it schedules at once, as before.
            if (plan.testNetwork) return void scheduleAt(at);
            // Where the keyboard was (the words, after Command or Control with Enter): "Keep editing" goes back there.
            checkOpener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
            setCheck({ at, posts });
          }}
          onConnect={onConnect}
          reviewConflict={reviewConflict}
          scheduledTime={shownTimeEdit?.fields ?? null}
          onTimeEdit={(fields) => setTimeEdit((previous) => editScheduledTime(previous, currentReview, fields))}
          onUpdate={async (at) => {
            const problem = await onUpdate(at);
            // Updated: the bar settles again on the post's time.
            if (!problem && !wholePane(saver.snapshot()).changed) {
              chosenTime.current = null;
              setTimeEdit(null);
              focusNext.current = 'another';
              setRetiming(false);
            }
            return problem;
          }}
          onKeepTime={() => {
            chosenTime.current = null;
            setTimeEdit(null);
            focusNext.current = 'another';
            setRetiming(false);
          }}
          onUnschedule={() => onMoveToDrafts('unschedule')}
          onTimeShown={setBarAt}
          chosen={chosenTime}
          consent={plan.targets.some((account) => account.network === 'tiktok') ? { branded: networkDetails.tiktok?.discloseBranded === true } : null}
        />
      ) : null}
      <CheckDialog
        open={check !== null}
        plan={checkPlan(checkGoes, check?.only ? rail.filter((one) => one.network === check.only!.network) : rail, check?.posts ?? posts)}
        tiktok={checkDeclaration(checkGoes, networkDetails.tiktok ?? {})}
        at={check?.at ?? 'now'}
        zone={zone.shown}
        busy={scheduling}
        onConfirm={() => check && void scheduleAt(check.at, checkGoes, check.only ?? null, check.retry)}
        onClose={() => {
          setCheck(null);
          const back = checkOpener.current;
          checkOpener.current = null;
          requestAnimationFrame(() => (back?.isConnected ? back.focus() : focusMain()));
        }}
        onSeeFixes={() => {
          setCheck(null);
          seeFixes();
        }}
        images={
          undescribed
            ? {
                line: undescribed.line,
                onAdd: () => {
                  setCheck(null);
                  checkOpener.current = null;
                  setTab('shared');
                  setOpenImage(undescribed.first);
                },
              }
            : null
        }
      />
      <ImageSheet
        media={shownMedia}
        openId={openImage}
        editable={pane.editable}
        phone={phone}
        limit={openImage ? descriptionLimit(networks, words, openImage) : null}
        onOpen={setOpenImage}
        onClose={() => setOpenImage(null)}
        onDescribe={images.describe}
        onMove={images.move}
      />
      {/* The phone layout's sheets from the foot, over the composer: where the post goes, and how it looks. */}
      <Sheet open={sheet === 'rail'} onOpenChange={(open) => setSheet(open ? 'rail' : null)}>
        <SheetContent
          // A place, not a question: Command or Control with Z works inside it (lib/schedule-bar.ts coveredFor).
          data-place
          side="bottom"
          title="Where this post goes"
          titleHidden
          style={sheet ? sheetPlace() : undefined}
          footer={
            approval?.chooseAccounts ? (
              <div className="flex flex-wrap gap-2">
                <SheetClose asChild>
                  <Button variant="outline" className="min-h-11 flex-1">Done</Button>
                </SheetClose>
                <Button className="min-h-11 flex-1" aria-disabled={returning} onClick={() => void returnToApprovals()}>
                  {returning ? 'Saving…' : 'Back to Approvals'}
                </Button>
              </div>
            ) : (
              <SheetClose asChild>
                <Button className="h-11 w-full bg-foreground text-lead font-medium text-card hover:bg-foreground/90">Done</Button>
              </SheetClose>
            )
          }
          onOpenAutoFocus={(event) => {
            const want = sheetFocus.current;
            sheetFocus.current = null;
            if (!want) return;
            event.preventDefault();
            const box = event.currentTarget as HTMLElement;
            requestAnimationFrame(() => box.querySelector<HTMLElement>(want)?.focus());
          }}
          onCloseAutoFocus={onSheetCloseFocus}
          onEscapeKeyDown={(event) => {
            // Esc shuts what is open under the marks first, as beside the words.
            if (!dock) return;
            event.preventDefault();
            const was = dock;
            setDock(null);
            requestAnimationFrame(() =>
              document.querySelector<HTMLElement>(was.kind === 'left-out' ? '[data-left-out]' : `[data-network-mark][data-network="${was.network}"]`)?.focus(),
            );
          }}
        >
          {sheetBody}
          <span role="status" className="sr-only">
            {sheet === 'rail' ? railSaid : ''}
          </span>
        </SheetContent>
      </Sheet>
      <Sheet open={sheet === 'preview'} onOpenChange={(open) => setSheet(open ? 'preview' : null)}>
        <SheetContent
          side="bottom"
          title="Preview"
          style={sheet ? sheetPlace() : undefined}
          footer={
            <SheetClose asChild>
              <Button className="h-11 w-full bg-foreground text-lead font-medium text-card hover:bg-foreground/90">Back to the words</Button>
            </SheetClose>
          }
          onCloseAutoFocus={onSheetCloseFocus}
        >
          {sheet === 'preview' ? (samplePreview ? <ExamplePostPreview words={words} /> : previewPane) : null}
        </SheetContent>
      </Sheet>
      {/* Read once, right after Schedule or Post now: what happened, and where the way back is. */}
      <span role="status" className="sr-only">
        {barSaid}
      </span>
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
