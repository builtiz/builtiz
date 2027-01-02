/**
 * The bar at the foot of the open post, as plain code with tests (schedule-bar.test.ts): the two short lines beside
 * the date and time, the check before Schedule and Post now, and the settled bar that replaces the message after
 * either. The bar (components/schedule-bar.tsx) only shows what this answers.
 *
 * The rules:
 * - Schedule and Post now ask once, in a check that lists where the post goes and what is left out. A second
 *   Command or Control with Enter confirms it.
 * - After the press there is no message over the page: the bar itself says what happened, with its way back
 *   ("Unschedule", "Cancel post") and its ways on ("See it on the Calendar", "Write another").
 * - Post now counts down the real wait before posting (`POST_NOW_SECONDS`), which is also how long it can be
 *   canceled. A post past its time is no longer offered to cancel.
 * - Once settled, the networks left out are no longer chosen, so nothing on the screen stays red for a post that is
 *   done. Unschedule and Cancel post put the choice back as it was.
 * - Command or Control with Z unschedules or cancels, never while typing in a field or the words.
 */

import { POST_NOW_SECONDS, SOCIAL_NETWORKS, type Post, type SocialNetwork } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { daysBetween, dayWords, timeWords, toLocal, whenWords, zoneName } from './schedule-times';
import { problemTag, withoutLeftOut, type LastOn, type RailNetwork } from './network-rail';
import { shownName } from './shown-name';
import { msUntilSoon, nextTimerWait, type TargetAccount } from './schedule-actions';
import { targetsChanged } from './calendar-moves';
import { nextFreeTime } from './next-free-time';
import { assignedLaterSlot, couldStillAppear, waitsForAnotherPost, waitsForNetwork } from './social-accounts';
import { saysOnlyItsState, type AccountRow } from './post-rows';

const number = (value: number) => value.toLocaleString('en-US');
/** "1 network", "3 networks". */
export const networksWords = (count: number) => (count === 1 ? '1 network' : `${number(count)} networks`);

/** Each network once, in the one order networks have everywhere (SOCIAL_NETWORKS). */
export function networksOf(items: readonly { network: SocialNetwork | 'test' }[]): SocialNetwork[] {
  // In the one order networks have everywhere (the rail's), whatever order the posts came back in.
  const present = new Set(items.map((item) => item.network));
  return SOCIAL_NETWORKS.filter((network) => present.has(network));
}

/** Where, for a button or a title: the network's name when there is one, else "3 networks". Never more than one name. */
export function buttonWhere(networks: readonly SocialNetwork[]): string {
  return networks.length === 1 ? RULES[networks[0]!].name : networksWords(networks.length);
}

/** Where, in a sentence: "Bluesky", "Bluesky and LinkedIn", or "3 networks" from three on. */
export function sayWhere(networks: readonly SocialNetwork[]): string {
  if (networks.length === 0) return '';
  if (networks.length <= 2) return networks.map((network) => RULES[network].name).join(' and ');
  return networksWords(networks.length);
}

// ---------------------------------------------------------------------------------------------------------
// The two short lines beside the date and time
// ---------------------------------------------------------------------------------------------------------

/** "Today", "Tomorrow", "In 3 days", or nothing for a day that has passed. */
export function dayAhead(at: number, zone: string, now: number): string {
  const days = daysBetween(toLocal(now, zone).date, toLocal(at, zone).date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return days > 1 ? `In ${days} days` : '';
}

/** The first line: "Tomorrow · Los Angeles time". */
export function dayLine(at: number | null, zone: string, now: number): string {
  const ahead = at === null ? '' : dayAhead(at, zone, now);
  return ahead ? `${ahead} · ${zoneName(zone)}` : zoneName(zone);
}

/** The second line, when the fields show the next open time already. */
export const NEXT_IS_OPEN = 'Your next posting time with no post';

/**
 * The second line, a link that moves the fields to the next open time: "Next open time: Wed, 1:05 PM". A time a week
 * or more away (past a full plan month) is said with its date, since a weekday alone would be read as this week.
 */
export function nextOpenWords(at: number, zone: string, now = at): string {
  if (daysBetween(toLocal(now, zone).date, toLocal(at, zone).date) >= 7) return `Next open time: ${whenWords(at, zone, now)}`;
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(at);
  return `Next open time: ${day}, ${timeWords(at, zone)}`;
}

/** A plan month the plan covers no more posts in, from the check before Schedule: its start, and the moment the count starts again. */
export interface FullMonth {
  from: number;
  until: number;
}

interface Checked {
  leftOut: { problem: string; until: string | null; from?: string } | null;
}

/**
 * The month the check found full for every chosen account, so a time in it would post nothing. Null when any account
 * has room, is left out for another reason, or has no answer yet. Months that differ end with the one that ends last.
 */
export function fullMonth(chosen: readonly string[], checks: ReadonlyMap<string, Checked>): FullMonth | null {
  let full: FullMonth | null = null;
  for (const id of chosen) {
    const leftOut = checks.get(id)?.leftOut;
    if (leftOut?.problem !== 'plan_used' || !leftOut.until || !leftOut.from) return null;
    const month = { from: Date.parse(leftOut.from), until: Date.parse(leftOut.until) };
    full = full ? { from: Math.min(full.from, month.from), until: Math.max(full.until, month.until) } : month;
  }
  return full;
}

/**
 * The full months known so far, after an answer about the time `at`: a month the check now finds room in is
 * forgotten, a full one is added. An answer says nothing about any other month. The same list when nothing changed.
 */
export function fullMonths(known: readonly FullMonth[], at: number, full: FullMonth | null): readonly FullMonth[] {
  if (full && known.some((month) => month.from === full.from && month.until === full.until)) return known;
  const kept = known.filter((month) => !(month.from <= at && at < month.until) && !(full && month.from < full.until && full.from < month.until));
  if (!full && kept.length === known.length) return known;
  return full ? [...kept, full] : kept;
}

/** The full months known for one set of chosen accounts. */
export interface KnownFull {
  accounts: string;
  months: readonly FullMonth[];
}

/**
 * `fullMonths`, for the accounts chosen now: other accounts than before start with nothing known, since a month full
 * for one account says nothing about another. `at` is null while the answers on hand are not about this screen.
 * The same object when nothing changed.
 */
export function learnFullMonths(known: KnownFull, chosen: readonly string[], at: number | null, full: FullMonth | null): KnownFull {
  const accounts = [...chosen].sort().join(' ');
  const before = accounts === known.accounts ? known.months : [];
  const months = at === null ? before : fullMonths(before, at, full);
  return accounts === known.accounts && months === known.months ? known : { accounts, months };
}

/**
 * The open time to offer: `offered`, unless it falls in a month known to be full, where nothing would post. Then the
 * first open time from the moment that month's count starts again (and on, while that lands in a full month too).
 */
export function openTimeWithRoom(offered: number, known: readonly FullMonth[], zone: string, taken: readonly number[]): number {
  let open = offered;
  for (let tries = 0; tries <= known.length; tries += 1) {
    const month = known.find((one) => one.from <= open && open < one.until);
    if (!month) break;
    open = nextFreeTime(month.until, zone, taken);
  }
  return open;
}

/**
 * The second line when the open time was moved past a full month: why it is so far away. `onX`: every chosen account
 * is on X, whose posts a paid plan counts alone, so "more posts" would be untrue there.
 */
export function roomFromWords(until: number, zone: string, now: number, onX = false): string {
  return `Your plan does not cover more ${onX ? 'X posts' : 'posts'} until ${whenWords(until, zone, now)}. This is the first open time after that.`;
}

// ---------------------------------------------------------------------------------------------------------
// The check before Schedule and Post now
// ---------------------------------------------------------------------------------------------------------

/** One network the post goes to, with the accounts it posts as. */
export interface GoesTo {
  network: SocialNetwork;
  accounts: TargetAccount[];
  /** True when the network posts words of its own. */
  own: boolean;
}

/** One network chosen but left out, with the few words its mark shows ("12 over"). */
export interface LeftOutRow {
  network: SocialNetwork;
  tag: string;
  /** The accounts left out, named, when only some of the network's chosen accounts are ("@sam@small.example"); else null. */
  who: string | null;
  /** How many accounts are left out there. */
  count: number;
}

export interface CheckPlan {
  /** Only earlier attempts on destinations included in this confirmation. */
  repeatWarning?: string;
  goes: GoesTo[];
  left: LeftOutRow[];
  /** How many accounts post. */
  accounts: number;
}

/** What the check lists: the accounts the press sends, by network, and the chosen networks left out. */
export function checkPlan(
  targets: readonly TargetAccount[],
  rail: readonly Pick<RailNetwork, 'network' | 'on' | 'problem' | 'tag' | 'own' | 'accounts'>[],
  posts: readonly Pick<Post, 'network' | 'state' | 'problem' | 'socialAccount'>[] = [],
): CheckPlan {
  const goes = networksOf(targets).map((network) => ({
    network,
    accounts: targets.filter((account) => account.network === network),
    own: rail.find((one) => one.network === network)?.own ?? false,
  }));
  const left = rail
    .filter((one) => one.on > 0 && one.problem?.leftOut)
    .map((one) => {
      const ids = one.problem!.accounts;
      const named = ids.length < one.on ? one.accounts.filter((chip) => ids.includes(chip.account.id)).map((chip) => shownName(chip.account)) : [];
      return { network: one.network, tag: named.length > 0 ? (problemTag(one.problem!)) : (one.tag ?? ''), who: named.length > 0 ? named.join(', ') : null, count: ids.length };
    });
  const repeats = targets.filter((target) => posts.some((post) =>
    couldStillAppear(post) && post.network === target.network && post.socialAccount?.id === target.id,
  ));
  const first = repeats[0];
  const repeatWarning = repeats.length > 1
    ? `Earlier posts may still appear on ${number(repeats.length)} accounts. Check those accounts before sending again.`
    : first ? `An earlier post may still appear. Check ${shownName(first)} on ${RULES[first.network].name} before sending again.` : null;
  return { goes, left, accounts: targets.length, ...(repeatWarning ? { repeatWarning } : {}) };
}

/**
 * Where the check puts the keyboard, and whether Command or Control with Enter confirms it (decided 25 Nov): with
 * nothing left out and no risk of a duplicate, on the orange button, and the shortcut confirms (two presses schedule). With a network left out,
 * on "See the fixes", and the shortcut only moves to the orange button: a habitual second press never ships a post
 * without a network the person chose. A possible duplicate starts on its warning with the same shortcut guard. A click, or Enter on the orange button, still confirms.
 */
export function checkKeys(plan: Pick<CheckPlan, 'left' | 'repeatWarning'>): { startOn: 'go' | 'fixes' | 'warning'; shortcutConfirms: boolean } {
  if (plan.repeatWarning) return { startOn: 'warning', shortcutConfirms: false };
  return plan.left.length > 0 ? { startOn: 'fixes', shortcutConfirms: false } : { startOn: 'go', shortcutConfirms: true };
}

/** "1 account posts", "3 accounts post". */
export const accountsPost = (count: number) => (count === 1 ? '1 account posts' : `${number(count)} accounts post`);
const scheduledAccounts = (count: number) => (count === 1 ? '1 account' : `${number(count)} accounts`);

export interface CheckWords {
  title: string;
  line: string;
  /** The orange button, which is also what a second Command or Control with Enter presses. */
  button: string;
}

/** The check's title, its one line, and its button, for Schedule at `at` or Post now (`'now'`). */
export function checkWords(plan: CheckPlan, at: number | 'now', zone: string, now: number): CheckWords {
  const where = buttonWhere(plan.goes.map((one) => one.network));
  if (at === 'now') return { title: `Post now on ${where}?`, line: `${accountsPost(plan.accounts)} in ${POST_NOW_SECONDS} seconds. You can cancel until then.`, button: `Post now on ${where}` };
  return { title: `Schedule on ${where}?`, line: `Builtiz will schedule this post for ${dayWords(at, zone, now)} at ${timeWords(at, zone)} (${zoneName(zone)}) on ${scheduledAccounts(plan.accounts)}.`, button: `Schedule on ${where}` };
}

/** "Goes to · 2 networks". */
export const goesToWords = (count: number) => `Goes to · ${networksWords(count)}`;
export const NOTHING_LEFT_OUT = 'Nothing is left out.';

// ---------------------------------------------------------------------------------------------------------
// The settled bar
// ---------------------------------------------------------------------------------------------------------

export type Settled =
  /** Waits for its time: "Scheduled for Wed, Nov 25, 9:05 AM on 2 networks". */
  | { kind: 'scheduled'; at: number; networks: SocialNetwork[] }
  /** Post now, or a post whose time is here: it counts down to `at`. */
  | { kind: 'posting'; at: number; networks: SocialNetwork[]; pending?: WaitingPosts }
  /** Still scheduled beyond its countdown, with only these destinations available to cancel. */
  | ({ kind: 'waiting' } & WaitingPosts)
  /** Every post this pane made with Post now went out. */
  | { kind: 'posted'; networks: SocialNetwork[] };

type SettlePost = Pick<Post, 'id' | 'state' | 'publishAt' | 'network'> & Partial<Pick<Post, 'problem' | 'waitingForDelivery' | 'rescheduledFor'>>;
type WaitingPosts = { ids: string[]; networks: SocialNetwork[] };

const pendingOf = (posts: readonly SettlePost[]): WaitingPosts => {
  const pending = posts.filter((post) => post.state === 'scheduled');
  return { ids: pending.map((post) => post.id), networks: networksOf(pending) };
};

const delayed = (post: SettlePost): boolean => post.state === 'scheduled' &&
  (waitsForNetwork({ state: post.state, problem: post.problem ?? null }) || waitsForAnotherPost(post) || assignedLaterSlot(post) !== null);

const remainsScheduled = (post: SettlePost, now: number): boolean =>
  post.state === 'scheduled' && (delayed(post) || Date.parse(post.publishAt) <= now);

function postingOf(posts: readonly SettlePost[]): Settled {
  const pending = pendingOf(posts);
  return { kind: 'posting', at: Math.max(...posts.map((post) => Date.parse(post.publishAt))), networks: networksOf(posts), ...(pending.ids.length ? { pending } : {}) };
}

/**
 * What the bar says, or null when it shows the date and time with the buttons.
 * - `soon`: posts about to be posted (Post now, or their time is here), as the pane decides them.
 * - `waiting`: the posts that wait for their time; `changed`: their words are older than the draft's.
 * - `retiming`: "Change the time" was pressed; the fields are back.
 * - `madeHere`: the posts the last Post now in this pane made. Their actual state determines whether the bar says
 *   Still scheduled, Posting now or Posted.
 */
export function settledOf(input: { soon: readonly SettlePost[]; waiting: readonly SettlePost[]; changed: boolean; retiming: boolean; posts: readonly SettlePost[]; madeHere: readonly string[]; now: number }): Settled | null {
  const { soon, waiting, changed, retiming, posts, madeHere, now } = input;
  const made = posts.filter((post) => madeHere.includes(post.id));
  const going = made.filter((post) => post.state === 'scheduled' || post.state === 'posting');
  // One Post now can leave some accounts posting (or already posted) and others still waiting. The way back only
  // acts on the scheduled accounts of this press, even after their originally promised time.
  if (made.some((post) => remainsScheduled(post, now))) return changed || retiming ? null : { kind: 'waiting', ...pendingOf(made) };
  if (soon.length > 0 && !soon.some((post) => remainsScheduled(post, now))) return postingOf(soon);
  if (going.length > 0 && going.every((post) => post.state === 'posting')) return postingOf(going);
  if (waiting.length > 0) {
    if (changed || retiming) return null;
    const late = waiting.filter((post) => remainsScheduled(post, now));
    if (late.length > 0) return { kind: 'waiting', ...pendingOf(late) };
    return { kind: 'scheduled', at: Date.parse(waiting[0]!.publishAt), networks: networksOf(waiting) };
  }
  const posted = made.filter((post) => post.state === 'posted');
  if (made.length > 0 && posted.length > 0 && made.every((post) => post.state === 'posted' || post.state === 'on_hold')) return { kind: 'posted', networks: networksOf(posted) };
  return null;
}

/** Whole seconds until `at`, never below 0. */
export function secondsLeft(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 1000));
}

export interface SettledWords {
  line: string;
  /** Under the line: the zone, "Nothing is posted yet.", or "Just now". */
  sub: string;
  /** The way back in the bar, or null when there is none. */
  back: 'Unschedule' | 'Cancel post' | null;
  /** The header's pill. */
  pill: string;
}

/** What the settled bar says at `now`. */
function stillScheduledWords(pending: WaitingPosts): SettledWords {
  const names = sayWhere(pending.networks);
  return { line: names ? `Still scheduled on ${names}` : 'Still scheduled', sub: 'Delivery time is uncertain.', back: 'Cancel post', pill: 'Scheduled · waiting' };
}

export function settledWords(settled: Settled, zone: string, now: number): SettledWords {
  // The test network of a local build is named nowhere: the line says only what happened.
  const named = sayWhere(settled.networks);
  const where = named ? ` on ${named}` : '';
  if (settled.kind === 'scheduled') {
    const when = whenWords(settled.at, zone, now);
    return { line: `Scheduled for ${when}${where}`, sub: zoneName(zone), back: 'Unschedule', pill: `Scheduled · ${when}` };
  }
  if (settled.kind === 'waiting') return stillScheduledWords(settled);
  if (settled.kind === 'posting') {
    const left = secondsLeft(settled.at, now);
    if (left === 0 && settled.pending) return stillScheduledWords(settled.pending);
    if (left === 0) return { line: named ? `Posting on ${named} now` : 'Posting now', sub: '', back: null, pill: 'Posting now' };
    return { line: `Posting${where} in ${left} ${left === 1 ? 'second' : 'seconds'}`, sub: 'Nothing is posted yet.', back: 'Cancel post', pill: 'Posting now' };
  }
  return { line: named ? `Posted on ${named}` : 'Posted', sub: 'Just now', back: null, pill: 'Posted' };
}

/** Read aloud once, right after the press. */
export function settledSaid(settled: Settled, zone: string, now: number): string {
  const named = sayWhere(settled.networks);
  const where = named ? ` on ${named}` : '';
  if (settled.kind === 'scheduled') return `Scheduled for ${whenWords(settled.at, zone, now)} (${zoneName(zone)})${where}. Unschedule is in the bar.`;
  if (settled.kind === 'waiting' || (settled.kind === 'posting' && settled.pending && secondsLeft(settled.at, now) === 0)) {
    const words = settledWords(settled, zone, now);
    return `${words.line}. ${words.sub} Cancel post is in the bar.`;
  }
  if (settled.kind === 'posting') {
    const left = secondsLeft(settled.at, now);
    return left === 0 ? settledWords(settled, zone, now).line : `Posting${where} in ${left === 1 ? '1 second' : `${left} seconds`}. Cancel post is in the bar.`;
  }
  return named ? `Posted on ${named}.` : 'Posted.';
}

/**
 * True when the rows of the post's accounts would only repeat the settled bar: it says Scheduled or Posting, every
 * row waits or is posting at the bar's one time and says nothing more (no time of its own, no edit, no words, button
 * or link), and no account is offered to add. Rows that need the person (a failure, a post on hold, an account to
 * add), rows that differ, and the posted rows (with their links) always show.
 */
export function rowsRepeatBar(kind: Settled['kind'] | null, rows: readonly AccountRow[], addable: number): boolean {
  if (kind !== 'scheduled' && kind !== 'posting') return false;
  return addable === 0 && rows.length > 0 && rows.every((row) => (row.state === 'scheduled' || row.state === 'posting') && saysOnlyItsState(row));
}

/** After Unschedule and Cancel post from the bar. */
export const CANCELED = 'Canceled. Nothing was posted.';
/** Read aloud after "Write another". */
export const NEW_DRAFT_OPEN = 'A new draft is open. It goes to the same accounts as your last post.';

/**
 * Once settled, what is chosen: the networks left out are no longer chosen (nothing stays red for a post that is
 * done), and `before` is the choice as it was, which Unschedule and Cancel post put back.
 */
export function choiceOnceSettled<T extends TargetAccount>(chosen: readonly string[], rail: readonly RailNetwork<T>[], last: LastOn): { chosen: string[]; last: LastOn; before: string[] } {
  return { ...withoutLeftOut(chosen, rail, last), before: [...chosen] };
}

/** Command or Control with Z alone. */
export function undoKey(key: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return key.key.toLowerCase() === 'z' && (key.metaKey || key.ctrlKey) && !key.altKey && !key.shiftKey;
}

/**
 * True when something sits over the place the keys are in: a menu, a question, a popover, or any dialog that is not
 * a place holding the focus. Command or Control with Z waits then. A place (`data-place`: the post's panel over the
 * Calendar, the phone's rail sheet) that holds the focus is where the person works, so the key works there; a place
 * under it (the panel under its own rail sheet) is where it came from, not something over it.
 */
export function coveredFor(focused: Element | null, open: readonly { role: string; place?: boolean; contains: (node: Element | null) => boolean }[]): boolean {
  if (open.length === 0) return false;
  if (open.some((layer) => layer.role !== 'dialog' || !layer.place)) return true;
  return !open.some((layer) => layer.contains(focused));
}

/** The open dialogs, menus and questions on the page, for coveredFor. */
export function openLayers(): { role: string; place: boolean; contains: (node: Element | null) => boolean }[] {
  return [...document.querySelectorAll('[role="dialog"], [role="menu"], [role="alertdialog"]')].map((layer) => ({ role: layer.getAttribute('role') ?? '', place: layer.hasAttribute('data-place'), contains: (node) => layer.contains(node) }));
}

/** True while the keys go into a field or the words: Command or Control with Z is theirs then. */
export function typingIn(target: { tagName?: string; isContentEditable?: boolean; type?: string } | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  return tag === 'input' && !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(target.type ?? 'text');
}

// ---------------------------------------------------------------------------------------------------------
// The press, and its way back
// ---------------------------------------------------------------------------------------------------------

/**
 * The accounts a press sends to, as the social accounts read at the press say them: those the chips showed that are
 * still connected. `changed` when they are not what the chips showed (an account went or changed in another tab), or,
 * for the pane's own press (not `only` one account), when the first account was connected or the last one went
 * since: then nothing is sent, so a post never goes somewhere the pane did not name.
 */
export function placeAtPress<T extends Pick<TargetAccount, 'id' | 'state'>>(
  shown: readonly Pick<TargetAccount, 'id' | 'state'>[],
  read: readonly T[],
  connected: { shown: number; now: number },
  only: boolean,
): { current: T[]; changed: boolean } {
  const current = shown.flatMap((account) => read.filter((one) => one.id === account.id && one.state !== 'disconnected'));
  const changed = targetsChanged(shown, current) || (!only && (connected.shown === 0) !== (connected.now === 0));
  return { current, changed };
}

/** The posts a press set aside: failed or on hold before it, and no longer among the posts the API answered (a new post took the account's place). */
export function setAsideBy(before: readonly Pick<Post, 'id' | 'state'>[], after: readonly Pick<Post, 'id'>[]): string[] {
  return before.filter((post) => (post.state === 'failed' || post.state === 'on_hold') && !after.some((one) => one.id === post.id)).map((post) => post.id);
}

/**
 * What the bar says right after the pane's own Schedule or Post now, and the posts a Post now made here (watched until
 * they are posted). Null when every post went straight on hold: their rows say so, and nothing is settled.
 */
export function settledByPress(made: readonly SettlePost[], at: number | 'now'): { settled: Settled; madeHere: string[] } | null {
  const going = made.filter((post) => post.state !== 'on_hold');
  if (going.length === 0) return null;
  const networks = networksOf(going);
  if (at === 'now') return { settled: going.some(delayed) ? { kind: 'waiting', ...pendingOf(going) } : postingOf(going), madeHere: going.map((post) => post.id) };
  return { settled: { kind: 'scheduled', at, networks }, madeHere: [] };
}

/** The posts "Cancel post" takes back: those about to be posted, else those this pane's Post now made that still wait. */
export function cancelTakes<T extends Pick<Post, 'id' | 'state'>>(soon: readonly T[], posts: readonly T[], madeHere: readonly string[], settled?: Settled | null): T[] {
  const ids = settled?.kind === 'waiting' ? settled.ids : settled?.kind === 'posting' ? settled.pending?.ids : undefined;
  if (ids) return posts.filter((post) => ids.includes(post.id) && post.state === 'scheduled');
  return soon.length > 0 ? soon.filter((post) => post.state === 'scheduled') : posts.filter((post) => madeHere.includes(post.id) && post.state === 'scheduled');
}

/** Never claim nothing was posted when a different destination was left alone. */
export function canceledWords(canceled: readonly Pick<Post, 'id'>[], all: readonly Pick<Post, 'id'>[]): string {
  if (all.every((post) => canceled.some((one) => one.id === post.id))) return CANCELED;
  return canceled.length === 1 ? 'Canceled the scheduled post.' : 'Canceled the scheduled posts.';
}

/** True while the settled bar offers its way back (Unschedule, or Cancel post while it counts down). */
export function backOfferedAt(settled: Settled | null, zone: string, now: number): boolean {
  return settled !== null && settledWords(settled, zone, now).back !== null;
}

// ---------------------------------------------------------------------------------------------------------
// Posts about to be posted
// ---------------------------------------------------------------------------------------------------------

/**
 * Whether the first waiting post (at `publishAt`) is about to be posted now, and how long to set the timer for until
 * it is: null when no timer is needed (it already is, or nothing waits for a time). A timer keeps about 24 days at
 * most, so for a post further ahead it fires early and this is asked again.
 */
export function soonCheck(publishAt: string | null, now: number): { soon: boolean; wait: number | null } {
  const wait = msUntilSoon(publishAt ? { state: 'scheduled', publishAt } : null, now);
  return { soon: wait === 0, wait: wait === null || wait === 0 ? null : nextTimerWait(wait) };
}

/** Of the waiting posts, those whose time is here (Post now gives each account its own second). */
export function soonOf<T extends Pick<Post, 'state' | 'publishAt'>>(waiting: readonly T[], now: number): T[] {
  return waiting.filter((post) => msUntilSoon(post, now) === 0);
}

/**
 * True when the bar counts the posts about to be posted down. Not while they lack the draft's newest words (the row
 * with Update post stays in view, even in the last seconds), nor when a network asked Builtiz to wait: such a post is
 * not posted "in a few seconds", and its own row says what it waits for or names its later slot.
 */
export function countsDown(soon: readonly (Pick<Post, 'state' | 'problem'> & Partial<Pick<Post, 'waitingForDelivery' | 'rescheduledFor'>>)[], changed: boolean): boolean {
  return soon.length > 0 && !changed && !soon.some((post) => waitsForNetwork(post) || waitsForAnotherPost(post) || assignedLaterSlot(post) !== null);
}
