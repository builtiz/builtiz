/**
 * The rules and the sentences of social accounts, as plain code with tests (social-accounts.test.ts): what the
 * connect form checks and says, what a row says, which account a post goes to and what its chip shows, how a text is
 * counted for it, and what a post on hold, failed, waiting or posted says and offers. The screens only show
 * what these answer. Every sentence is whole, with placeholders (docs/ui-copy.md rule 15).
 */

import type { Connected, ConnectProblem, Post, PostSummary, SocialAccount } from '@builtiz/contracts';
import { countText, overLimit, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { bannerFor, connectAddress, reconnectAddress, SOCIAL_ACCOUNTS, type BannerWords } from './connect-form';
import type { Choices } from './social-account-choice';
import { shownName } from './shown-name';
import { timeWords } from './schedule-times';

// The banner's words and the addresses of the connect form live in a small module of their own, which the frame
// of every screen loads (lib/connect-form.ts).
export { bannerFor, connectAddress, reconnectAddress, SOCIAL_ACCOUNTS, type BannerWords };
export { shownName };

/** Where a person makes an app password. Quoted in the form as Bluesky labels it. */
export const APP_PASSWORDS_ADDRESS = 'https://bsky.app/settings/app-passwords';
/** LinkedIn's own page of the apps a person allowed, where Builtiz can be removed on LinkedIn too. */
export const PERMITTED_SERVICES_ADDRESS = 'https://www.linkedin.com/mypreferences/d/permitted-services';

/** The fixed explanation of an app password (docs/ui-copy.md, "Where a technical word may appear"). */
export const APP_PASSWORD_EXPLAINED = 'An app password is a separate password you make in Bluesky, under "App passwords" in its settings. Never enter your main Bluesky password here.';
export const APP_PASSWORD_USED_ONCE = 'Builtiz uses it once to sign in and does not keep it.';
export const CHECKING_WITH_BLUESKY = 'Checking with Bluesky…';
export const NOT_TURNED_ON = 'Social accounts are not turned on for this copy of Builtiz.';

// ---------------------------------------------------------------------------------------------------------
// The connect form
// ---------------------------------------------------------------------------------------------------------

/** An app password as Bluesky makes them: four groups of four letters or digits 2 to 7, with hyphens between. */
const APP_PASSWORD = /^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/i;

export function looksLikeAppPassword(typed: string): boolean {
  return APP_PASSWORD.test(typed.trim());
}

/**
 * What was typed as a handle, the way the person knows it: without the @, without a profile address around it,
 * and with `.bsky.social` when no dot was typed. Empty when nothing usable was typed. The API reads the typed
 * value itself; this is only for the sentence that names the handle back.
 */
export function shownHandle(typed: string): string {
  let handle = typed.trim().toLowerCase();
  const profile = /^https?:\/\/bsky\.app\/profile\/([^/?#\s]+)/.exec(handle);
  if (profile) handle = profile[1]!;
  handle = handle.replace(/^@+/, '');
  if (handle === '' || /\s/.test(handle)) return '';
  if (!handle.includes('.')) return /^[a-z0-9-]+$/.test(handle) ? `${handle}.bsky.social` : '';
  return handle;
}

/**
 * Everything the form can say went wrong: the API's own codes, and the cases that never reach Bluesky.
 * `password_shape`: what was typed does not have the shape of an app password. `not_known`: nothing answered,
 * so Builtiz cannot tell whether it connected.
 */
export type FormProblem = ConnectProblem | 'no_handle' | 'no_password' | 'password_shape' | 'turned_off' | 'not_known' | 'other';
export type FormField = 'handle' | 'password';

/** The field a problem is about, and so where its sentence shows and the cursor goes. Null: about neither field. */
export function fieldOf(problem: FormProblem): FormField | null {
  if (problem === 'handle_shape' || problem === 'handle_not_found' || problem === 'no_handle') return 'handle';
  if (problem === 'main_password' || problem === 'password_shape' || problem === 'app_password_refused' || problem === 'no_password') return 'password';
  return null;
}

/** Only a password Bluesky will not take, or that may be the main password, is emptied: everything else the person typed stays. */
export function emptiesPassword(problem: FormProblem): boolean {
  return problem === 'main_password' || problem === 'password_shape' || problem === 'app_password_refused';
}

/** The one sentence pair for a social account its network blocks, the same on every screen. */
export function cannotPostWords(network: PostNetwork): { what: string; next: string } {
  const name = RULES[network].name;
  return { what: `${name} says this account can't post right now.`, next: `Check your account on ${name}.` };
}

/** The sentence for a problem. `typed` is the handle field as typed. */
export function problemWords(problem: FormProblem, typed: string, kind: FormKind = 'connect'): string {
  const handle = shownHandle(typed);
  switch (problem) {
    case 'no_handle':
      return 'Enter your Bluesky handle, like name.bsky.social.';
    case 'handle_shape':
    case 'handle_not_found':
      // In Reconnect and Connect again the handle is fixed text: there is no spelling to check.
      if (kind !== 'connect' && handle) return `Builtiz couldn't find @${handle} on ${RULES.bluesky.name}. It may have been renamed or deleted.`;
      return handle ? `We couldn't find @${handle}. Check the spelling.` : 'Enter your Bluesky handle, like name.bsky.social.';
    case 'no_password':
      return 'Paste an app password from Bluesky.';
    case 'main_password':
      return 'That looks like your main Bluesky password. Use an app password instead.';
    case 'password_shape':
      return 'This does not look like an app password. An app password has 4 groups of 4 characters.';
    case 'app_password_refused':
      return 'Bluesky refused this app password. Make a new one in Bluesky and paste it here.';
    case 'account_cannot_post': {
      const words = cannotPostWords('bluesky');
      return `${words.what} ${words.next}`;
    }
    case 'limited':
      return 'Bluesky asked Builtiz to wait. Try again in 5 minutes.';
    case 'too_many_tries':
      // Builtiz's own limit, so Bluesky is not named as the one who asked.
      return 'That was too many tries. Try again in 5 minutes.';
    case 'network_unreachable':
      return 'Builtiz could not reach Bluesky. Try again in 1 minute.';
    case 'turned_off':
      return NOT_TURNED_ON;
    case 'not_known':
      return 'Builtiz could not tell if it connected. Check the list, then try again.';
    default:
      return 'Builtiz could not connect right now. Nothing was connected. Try again in 1 minute.';
  }
}

/**
 * Checked before anything is sent: a handle is there, and the password has the shape of an app password. A
 * password of any other shape may be the main password, so no request is made with it.
 */
export function checkBeforeSending(input: { handle: string; appPassword: string }): { ok: true; handle: string; appPassword: string } | { ok: false; problem: FormProblem } {
  const handle = input.handle.trim();
  const appPassword = input.appPassword.trim();
  if (handle === '') return { ok: false, problem: 'no_handle' };
  if (shownHandle(handle) === '') return { ok: false, problem: 'handle_shape' };
  if (appPassword === '') return { ok: false, problem: 'no_password' };
  if (!looksLikeAppPassword(appPassword)) return { ok: false, problem: 'password_shape' };
  return { ok: true, handle, appPassword };
}

/** What the form is for: a new social account, one that needs reconnecting, or a disconnected one connected again. */
export type FormKind = 'connect' | 'reconnect' | 'connect_again';

export function formKind(account: Pick<SocialAccount, 'state'> | null): FormKind {
  if (!account) return 'connect';
  return account.state === 'disconnected' ? 'connect_again' : 'reconnect';
}

/** The form's title and its main button. `handle`: the account as it is shown (`shownName`). */
export function formWords(kind: FormKind, handle: string): { title: string; button: string } {
  if (kind === 'reconnect') return { title: `Reconnect ${handle}`, button: 'Reconnect' };
  if (kind === 'connect_again') return { title: `Connect ${handle} again`, button: 'Connect' };
  return { title: 'Connect Bluesky', button: 'Connect' };
}

/** What a connect was, for the message after it: the first social account, a later one, a reconnect, or a disconnected one connected again. */
export type ConnectKind = 'first' | 'another' | 'reconnect' | 'connect_again';

/** Which of those it was, from the list as it was before the connect. */
export function connectKind(before: readonly Pick<SocialAccount, 'id' | 'state'>[], connectedId: string): ConnectKind {
  const known = before.find((account) => account.id === connectedId);
  if (known) return known.state === 'disconnected' ? 'connect_again' : 'reconnect';
  return before.length === 0 ? 'first' : 'another';
}

/**
 * The one message after a connect worked: what was connected, how many posts on hold are scheduled again, and
 * how many still need a new time because theirs passed. `newTimes`: the message offers the button that gives
 * them new times (lib/missed-posts.ts).
 */
export function connectedWords(result: Connected, kind: ConnectKind): { words: string; newTimes: boolean } {
  const handle = shownName(result.account);
  if (kind === 'first') return { words: `Connected ${handle}. New posts will post on ${RULES[result.account.network].name}.`, newTimes: false };
  if (kind === 'another') return { words: `Connected ${handle}.`, newTimes: false };
  const sentences = [kind === 'reconnect' ? `Reconnected ${handle}.` : `Connected ${handle} again.`];
  if (result.scheduledAgain === 1) sentences.push('1 post is scheduled again.');
  else if (result.scheduledAgain > 1) sentences.push(`${result.scheduledAgain} posts are scheduled again.`);
  if (result.stillOnHold === 1) sentences.push('1 post needs a new time.');
  else if (result.stillOnHold > 1) sentences.push(`${result.stillOnHold} posts need a new time.`);
  return { words: sentences.join(' '), newTimes: result.stillOnHold > 0 };
}

// ---------------------------------------------------------------------------------------------------------
// The list of social accounts
// ---------------------------------------------------------------------------------------------------------

/** "3 posts on hold", by the plural rule. Null when there are none. */
export function onHoldCount(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? '1 post on hold' : `${count} posts on hold`;
}

export interface RowWords {
  /** The state, said quietly ("Connected", "Disconnected") or as a badge that needs the person. */
  state: string;
  needsYou: boolean;
  /** One line under the name, when there is something to say. */
  line: string | null;
  /** The button on the row itself. */
  button: 'Reconnect' | 'Connect again' | null;
  /** Whether the "…" menu offers Disconnect. */
  canDisconnect: boolean;
}

/** What a row of the list says and offers. */
export function rowWords(account: Pick<SocialAccount, 'state' | 'problem' | 'onHold' | 'network'>): RowWords {
  const held = onHoldCount(account.onHold);
  if (account.state === 'connected') return { state: 'Connected', needsYou: false, line: null, button: null, canDisconnect: true };
  if (account.state === 'needs_reconnecting') {
    const blocked = cannotPostWords(account.network);
    const line = account.problem === 'account_cannot_post' ? `${blocked.what} ${blocked.next}` : held;
    return { state: 'Needs reconnecting', needsYou: true, line, button: 'Reconnect', canDisconnect: true };
  }
  return { state: 'Disconnected', needsYou: false, line: held, button: 'Connect again', canDisconnect: false };
}

/** The connected social accounts, oldest first, as the API lists them. */
export function connectedOf<T extends Pick<SocialAccount, 'state'>>(accounts: readonly T[]): T[] {
  return accounts.filter((account) => account.state === 'connected');
}

/** The social accounts a post can be set to: connected, or needing reconnecting (the post then waits on hold). Never a disconnected one. */
export function choosableOf<T extends Pick<SocialAccount, 'state'>>(accounts: readonly T[]): T[] {
  return accounts.filter((account) => account.state !== 'disconnected');
}

/**
 * The notice when scheduled posts have no social account although one is connected: they would appear nowhere.
 * One button sets them to post on the oldest connected account, which the sentence names when there are several.
 */
export function testNetworkNotice(accounts: readonly SocialAccount[], onTestNetwork: number): { words: string; button: string; accountId: string } | null {
  const connected = connectedOf(accounts);
  const first = connected[0];
  if (!first || onTestNetwork <= 0) return null;
  const name = RULES[first.network].name;
  const one = onTestNetwork === 1;
  const several = connected.length > 1;
  const words = one
    ? several
      ? `1 scheduled post has no social account, so it will not appear anywhere. It will post as ${shownName(first)}.`
      : '1 scheduled post has no social account, so it will not appear anywhere.'
    : several
      ? `${onTestNetwork} scheduled posts have no social account, so they will not appear anywhere. They will post as ${shownName(first)}.`
      : `${onTestNetwork} scheduled posts have no social account, so they will not appear anywhere.`;
  return { words, button: one ? `Move it to ${name}` : `Move them to ${name}`, accountId: first.id };
}

/** The message after that button. */
export function testPostsMovedWords(moved: number, account: Pick<SocialAccount, 'network'>): string {
  const name = RULES[account.network].name;
  if (moved <= 0) return 'No scheduled post needed this. Nothing was changed.';
  return moved === 1 ? `1 post will post on ${name} at its time.` : `${moved} posts will post on ${name} at their times.`;
}

/**
 * How many of a social account's posts would go on hold at a disconnect, when the Scheduled list in memory can
 * say it exactly: every page was read and no search narrows it. Null otherwise, and the question is worded
 * without a number. The message after the disconnect says the number the API answered.
 */
export function scheduledFor(accountId: string, list: { complete: boolean; posts: readonly Pick<PostSummary, 'state' | 'socialAccount' | 'publishAt'>[] }, now: number): number | null {
  if (!list.complete) return null;
  // A post whose time has come may have posted since the list was read: only posts still ahead are counted.
  return list.posts.filter((post) => post.state === 'scheduled' && post.socialAccount?.id === accountId && Date.parse(post.publishAt) > now).length;
}

/**
 * What the disconnect question can say about the account's posts: how many scheduled posts would go on hold
 * (a connected account, when the Scheduled list in memory can count them; null when it cannot), `on_hold` when
 * the account needs reconnecting and its posts are on hold already, or 0 when it has none.
 */
export function postsAtDisconnect(
  account: Pick<SocialAccount, 'id' | 'state' | 'onHold'>,
  list: { complete: boolean; posts: readonly Pick<PostSummary, 'state' | 'socialAccount' | 'publishAt'>[] },
  now: number,
): number | null | 'on_hold' {
  if (account.state === 'connected') return scheduledFor(account.id, list, now);
  return account.onHold > 0 ? 'on_hold' : 0;
}

/**
 * The question before a disconnect, which Builtiz cannot undo: the sign-in is deleted. An account that needs
 * reconnecting is not connected, so its second button never says "Keep connected".
 */
export function disconnectQuestion(
  account: Pick<SocialAccount, 'handle' | 'name' | 'network'> & Partial<Pick<SocialAccount, 'state'>>,
  scheduled: number | null | 'on_hold',
): { title: string; body: string; tip: string; link: { label: string; href: string } | null; confirm: string; keep: string } {
  const name = RULES[account.network].name;
  const body =
    scheduled === 'on_hold'
      ? 'Its posts stay on hold, not deleted. Connect it again to schedule them.'
      : scheduled === null
        ? 'Its scheduled posts will be on hold, not deleted. Connect it again to schedule them.'
        : scheduled === 0
          ? `Builtiz will stop posting on it. Posts already posted stay on ${name}.`
          : scheduled === 1
            ? 'Its 1 scheduled post will be on hold, not deleted. Connect it again to schedule it.'
            : `Its ${scheduled} scheduled posts will be on hold, not deleted. Connect it again to schedule them.`;
  const ownPage = account.network === 'linkedin' ? { label: `Open "Permitted services" on ${name}`, href: PERMITTED_SERVICES_ADDRESS } : null;
  return {
    title: `Disconnect ${shownName(account)} on ${name}?`,
    body,
    tip: RULES[account.network].signIn === 'network-page' ? `Builtiz deletes its sign-in here. To remove Builtiz on ${name} too, open ${name}'s settings, then "Data privacy", then "Permitted services".` : 'If you only need a new app password, use Reconnect.',
    link: ownPage,
    confirm: 'Disconnect',
    keep: account.state === 'needs_reconnecting' ? 'Keep it' : 'Keep connected',
  };
}

/** The message after a disconnect. `handle`: the account as it is shown (`shownName`). */
export function disconnectedWords(handle: string, onHold: number): string {
  if (onHold <= 0) return `Disconnected ${handle}.`;
  return onHold === 1 ? `Disconnected ${handle}. 1 post is on hold.` : `Disconnected ${handle}. ${onHold} posts are on hold.`;
}

/**
 * The message after the Undo of that move. `back`: how many the API put back; `moved`: how many the move had
 * moved. Fewer came back when some were posted or changed meanwhile.
 */
export function testPostsUndoneWords(back: number, moved: number): string {
  if (back >= moved) return moved === 1 ? '1 post has no social account again.' : `${moved} posts have no social account again.`;
  if (moved === 1) return 'The post was not moved back. It had already changed.';
  if (back <= 0) return 'No post was moved back. They had already changed.';
  const others = moved - back === 1 ? 'The other had already changed.' : 'The others had already changed.';
  return back === 1 ? `1 of ${moved} posts was moved back. ${others}` : `${back} of ${moved} posts were moved back. ${others}`;
}

export const TEST_POSTS_UNDO_FAILED = 'Builtiz could not undo that. Nothing was changed. Try again in 1 minute.';

export const DISCONNECT_FAILED = 'Builtiz could not disconnect this social account. Nothing was changed. Try again in 1 minute.';
export const TEST_POSTS_FAILED = 'Builtiz could not change these posts. Nothing was changed. Try again in 1 minute.';

// ---------------------------------------------------------------------------------------------------------
// Where a post goes, and how its text is counted
// ---------------------------------------------------------------------------------------------------------

/**
 * The social account a draft starts on: the one chosen for this draft while it can still be chosen; else the one
 * chosen last; else the oldest connected one; else the oldest that needs reconnecting (the post then waits on
 * hold); else none, which is the test network. A disconnected account is never chosen.
 */
export function chosenAccount<T extends Pick<SocialAccount, 'id' | 'state'>>(accounts: readonly T[], choices: Choices, draftId: string | null): T | null {
  const choosable = choosableOf(accounts);
  const own = draftId ? choices.drafts[draftId] : undefined;
  return (
    choosable.find((account) => account.id === own) ??
    choosable.find((account) => account.id === choices.last) ??
    choosable.find((account) => account.state === 'connected') ??
    choosable[0] ??
    null
  );
}

type PlacedPost = Pick<Post, 'state' | 'socialAccount'>;

/**
 * True when a post on hold, waiting for its social account, was set in this pane to another account that is
 * connected: it is then scheduled again for that account, and the post on hold is set aside.
 */
export function sentElsewhere(post: PlacedPost | null, accounts: readonly Pick<SocialAccount, 'id' | 'state'>[], picked: string | null): boolean {
  if (!post || post.state !== 'on_hold' || heldPastItsTime(post) || !picked || picked === post.socialAccount?.id) return false;
  return accounts.some((account) => account.id === picked && account.state === 'connected');
}

/** True when the pane's blue button is "Schedule again": a failed post, one on hold past its time, or one on hold sent to another account. */
export function scheduledAgain(post: PlacedPost | null, elsewhere = false): boolean {
  return !!post && (post.state === 'failed' || heldPastItsTime(post) || (post.state === 'on_hold' && elsewhere));
}

/**
 * Where the open draft goes at the next Schedule, Schedule again or Post now, which is also what its chip
 * shows: the account picked in this pane; else, for a post scheduled again, its own social account while that
 * can still be chosen; else the draft's chosen one (`chosenAccount`). A post on hold that waits for its account
 * stays on it unless a connected one was picked.
 */
export function placeFor<T extends Pick<SocialAccount, 'id' | 'state'>>(post: PlacedPost | null, accounts: readonly T[], choices: Choices, draftId: string | null, picked: string | null = null): T | null {
  const choosable = choosableOf(accounts);
  const own = choosable.find((account) => account.id === post?.socialAccount?.id);
  if (post?.state === 'on_hold' && !heldPastItsTime(post)) {
    return sentElsewhere(post, accounts, picked) ? (choosable.find((account) => account.id === picked) ?? null) : (own ?? null);
  }
  return choosable.find((account) => account.id === picked) ?? own ?? chosenAccount(accounts, choices, draftId);
}

/** The network whose rules count the open text: the post's own while it has one to go to, else the chosen account's. */
export function networkOf(post: Pick<Post, 'state' | 'network' | 'socialAccount'> | null, chosen: Pick<SocialAccount, 'network'> | null, elsewhere = false): PostNetwork {
  // A post scheduled again goes where the chip says.
  if (post && !scheduledAgain(post, elsewhere)) return post.network;
  return chosen?.network ?? 'test';
}

export interface TextCount {
  used: number;
  max: number;
  /** How many characters to cut; 0 when the text fits. */
  over: number;
  /** Where the editor starts marking, as a length in the editor's own units (UTF-16). */
  markFrom: number;
}

let segmenter: Intl.Segmenter | undefined;

/** The count under the text, by the network's own rules, so the count a person sees is the one that is enforced. */
export function textCount(network: PostNetwork, text: string): TextCount {
  const { max, count } = RULES[network].text;
  const used = countText(network, text);
  const over = overLimit(network, text);
  // Plain text counts the same in every unit: the editor marks from the limit itself.
  if (used === text.length) return { used, max, over, markFrom: max };
  // Under the limit: the mark sits as many characters past the end as are left.
  if (used <= max) return { used, max, over, markFrom: text.length + (max - used) };
  // Over it with emoji or other long characters: the mark starts where the last allowed character ends.
  let length = 0;
  let seen = 0;
  if (count === 'seen') {
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const { segment } of segmenter.segment(text)) {
      if (seen === max) break;
      length += segment.length;
      seen += 1;
    }
  } else {
    for (const character of text) {
      if (seen === max) break;
      length += character.length;
      seen += 1;
    }
  }
  return { used, max, over, markFrom: length };
}

/** The count in words: "12 of 300 characters", and how many too many once it is past the limit. */
export function countWords(count: TextCount): string {
  const n = (value: number) => value.toLocaleString('en-US');
  if (count.over <= 0) return `${n(count.used)} of ${n(count.max)} characters`;
  return `${n(count.used)} of ${n(count.max)} characters, ${n(count.over)} too many`;
}

/** Whose limit the count is, said beside it. */
export function countOwner(network: PostNetwork): string {
  return network === 'test' ? 'Short version, for X and Bluesky' : `${RULES[network].name}'s limit`;
}

/** A social account as the chip names it: its @name. The test network by its own name. */
export function chipName(account: Pick<SocialAccount, 'handle' | 'name'> | null): string {
  return account ? `${shownName(account)}` : RULES.test.name;
}

/** The chip for screen readers: where the post goes, as a whole phrase. */
export function chipLabel(account: Pick<SocialAccount, 'handle' | 'name'> | null): string {
  return account ? `Posts on ${shownName(account)}` : 'Posts on the test network';
}

/**
 * Whether a scheduled post's own chip can be changed: when a connected account other than its own exists. The
 * test network is never offered as a choice.
 */
export function canChangeAccount(post: Pick<Post, 'state' | 'socialAccount'>, accounts: readonly Pick<SocialAccount, 'id' | 'state'>[]): boolean {
  if (post.state !== 'scheduled') return false;
  return accounts.some((account) => account.state === 'connected' && account.id !== post.socialAccount?.id);
}

/** Under Change time: where the post goes, when it goes nowhere a person can see. Null for a post on a social account. */
export function testNetworkNote(network: PostNetwork, connectedCount: number, known = 0): string | null {
  if (network !== 'test') return null;
  if (connectedCount === 0) return known > 0 ? NONE_CONNECTED_LINE : NO_SOCIAL_ACCOUNT;
  return 'This post has no social account, so it will not appear anywhere. Open it to choose one.';
}

/** Until a social account is connected, every post goes to the test network (decided 21 Nov). */
export const NO_SOCIAL_ACCOUNT = 'No social account is connected yet. Builtiz posts to a test network, so nothing appears on X, LinkedIn or Bluesky.';
/** The same, in one line, under the composer's date and time. */
export const TEST_NETWORK_LINE = 'No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.';

/** The same when social accounts exist but none can be chosen now (they were disconnected). */
export const NONE_CONNECTED_LINE = 'No social account is connected right now, so this will not appear anywhere.';

/**
 * The line under the composer's date and time: where the post will appear. It always agrees with the chip: an
 * account that needs reconnecting is named, with what the post waits for. `known`: how many social accounts the list holds.
 */
export function placeLine(account: (Pick<SocialAccount, 'handle' | 'name' | 'network'> & { state?: SocialAccount['state'] }) | null, known = 0): string {
  if (!account) return known > 0 ? NONE_CONNECTED_LINE : TEST_NETWORK_LINE;
  const name = RULES[account.network].name;
  if (account.state === 'needs_reconnecting') return `This will post on ${name} as ${shownName(account)} after you reconnect.`;
  return `This will post on ${name} as ${shownName(account)}.`;
}

/** The same line for a scheduled post, which has a place of its own. */
export function postPlaceLine(post: Pick<Post, 'network' | 'socialAccount'>, connectedCount: number, known = 0): string {
  if (post.socialAccount) return placeLine(post.socialAccount);
  return connectedCount === 0 ? placeLine(null, known) : 'This post has no social account, so it will not appear anywhere. Choose one above.';
}

/** What the chip says of an account that needs reconnecting, beside it, with a "Reconnect" button. */
export function waitsForReconnect(network: PostNetwork): string {
  return `${RULES[network].name} needs reconnecting. This post will wait on hold until you reconnect.`;
}

export interface ChipView {
  /** True when the chip names the post's own place (scheduled, posting, posted, waiting on hold); false for a draft or a post scheduled again, which go where the chip says. */
  ownPlace: boolean;
  /** The social account the chip names; null is the test network, shown only when no account can be chosen. */
  account: Pick<SocialAccount, 'id' | 'handle' | 'name'> | null;
  network: PostNetwork;
  /** The accounts the chip's menu offers. Empty: the chip only says. */
  choices: SocialAccount[];
  /** Beside the chip when its account needs reconnecting: the sentence, and the account "Reconnect" opens the form for. */
  waits: { words: string; accountId: string } | null;
  /** The line under the date and time. Empty until the social accounts are read, unless the post names its own. */
  placeWords: string;
}

/**
 * What the composer's chip shows and offers, and the line under the date and time, which always agree with it.
 * `place` is where the next Schedule sends the draft (`placeFor`); `again`: the pane's button is "Schedule again"
 * (`scheduledAgain`); `ready`: the social accounts are read.
 *
 * - A draft, or a post scheduled again: the chip is `place`, and its menu offers every account that can be
 *   chosen, when there are 2 or more.
 * - A scheduled post: its own account, and the connected accounts when another one exists.
 * - A post on hold that waits for its account: its own account, and the connected ones when there is one, so it
 *   can be sent there (`sentElsewhere`).
 * - Posting, checking, posted: it only says.
 */
export function chipFor(input: {
  post: Pick<Post, 'state' | 'network' | 'socialAccount'> | null;
  again: boolean;
  place: SocialAccount | null;
  accounts: readonly SocialAccount[];
  ready: boolean;
}): ChipView {
  const { post, again, place, accounts, ready } = input;
  const ownPlace = !!post && !again;
  const account = ownPlace ? post.socialAccount : place;
  const network = ownPlace ? post.network : (place?.network ?? 'test');
  const connected = connectedOf(accounts);
  const ownId = post?.socialAccount?.id;
  // The connected accounts, and the post's own while it can still be chosen, in the list's order.
  const withOwn = accounts.filter((row) => row.state === 'connected' || (row.id === ownId && row.state === 'needs_reconnecting'));
  const others = connected.some((row) => row.id !== ownId);
  let choices: SocialAccount[] = [];
  if (ready) {
    if (post?.state === 'on_hold' && !heldPastItsTime(post)) choices = others ? withOwn : [];
    else if (ownPlace) choices = canChangeAccount(post, accounts) ? withOwn : [];
    else {
      const choosable = choosableOf(accounts);
      choices = choosable.length >= 2 ? choosable : [];
    }
  }
  const listed = account ? accounts.find((row) => row.id === account.id) : undefined;
  const waits = listed?.state === 'needs_reconnecting' && (!ownPlace || post.state === 'scheduled') ? { words: waitsForReconnect(listed.network), accountId: listed.id } : null;
  const placeWords = ready
    ? ownPlace && post.state === 'scheduled'
      ? postPlaceLine({ network: post.network, socialAccount: listed && post.socialAccount ? { ...post.socialAccount, state: listed.state } : post.socialAccount }, connected.length, accounts.length)
      : placeLine(place, accounts.length)
    : ownPlace && post.state === 'scheduled' && post.socialAccount
      ? placeLine(post.socialAccount)
      : '';
  return { ownPlace, account, network, choices, waits, placeWords };
}

/** A row of the chip's menu: the @name, and "needs reconnecting" after it when that is so. */
export function choiceWords(account: Pick<SocialAccount, 'handle' | 'name' | 'state'>): { name: string; note: string | null } {
  return { name: `${shownName(account)}`, note: account.state === 'needs_reconnecting' ? 'needs reconnecting' : null };
}

/** Schedule and Post now wait for the list of social accounts: a post must never go somewhere the screen did not name. */
export const ACCOUNTS_NOT_READ = "Builtiz couldn't read your social accounts. Nothing was scheduled. Try again in 1 minute.";
export const ACCOUNTS_NOT_READ_NOW = "Builtiz couldn't read your social accounts. Nothing was posted. Try again in 1 minute.";
/** The social accounts changed between what the chip showed and the press: nothing is sent to a place the screen did not name. */
export const PLACE_CHANGED = 'Your social accounts changed. Nothing was scheduled. Check where this post goes, then try again.';
export const PLACE_CHANGED_NOW = 'Your social accounts changed. Nothing was posted. Check where this post goes, then try again.';

// ---------------------------------------------------------------------------------------------------------
// What a post says about itself
// ---------------------------------------------------------------------------------------------------------

/** The line over a failed post's date and time when no reason is known: what happened, whether anything was posted, what to do. */
export const FAILED_LINE = 'This post failed, so nothing was posted. Pick a time and schedule it again.';

export interface PostLineWords {
  /** The sentence beside the state. Null when the state says it all. */
  words: string | null;
  /** A button that opens the connect form for the post's social account, over the post. */
  action: { label: 'Reconnect' | 'Connect again'; accountId: string } | null;
  /** A link opened in a new tab: the post on its network, or the person's own posts there when Builtiz cannot tell. */
  link: { label: string; href: string } | null;
  /** The two answers to "did it reach the network?", when only the person can tell (LinkedIn cannot be asked). */
  settle?: { yes: string; no: string } | null;
}

type LinePost = Pick<Post, 'state' | 'network' | 'socialAccount' | 'problem' | 'url'> & Partial<Pick<Post, 'publishAt'>>;

/** How long after a send its result may still arrive at the network (the API's own wait, `LATE_SUCCESS_MINUTES`). */
const LATE_MS = 15 * 60_000;

/** True for a post on hold whose social account is connected again: its time passed while it waited, and it is scheduled again like a failed one. */
export function heldPastItsTime(post: Pick<Post, 'state' | 'socialAccount'>): boolean {
  return post.state === 'on_hold' && post.socialAccount?.state === 'connected';
}

/**
 * Two kinds of waiting never look the same. A post on hold past its time waits for the person, who must pick a
 * new time: its badge says "Needs you". A post on hold for a reconnect says "On hold".
 */
export function needsYou(post: Pick<Post, 'state' | 'socialAccount'> & Partial<Pick<Post, 'problem'>>): boolean {
  return heldPastItsTime(post) || unclear(post);
}

/** A post whose answer was lost on a network that cannot be asked: only the person can say whether it is there. */
export function unclear(post: Partial<Pick<Post, 'state' | 'problem'>>): boolean {
  return post.state === 'checking' && post.problem === 'unclear';
}

/** A scheduled post its network asked Builtiz to wait with: it posts by itself, later than "in a few seconds". */
export function waitsForNetwork(post: Pick<Post, 'state' | 'problem'> | null): boolean {
  return post?.state === 'scheduled' && post.problem === 'limited';
}

/**
 * The sentence, button and link a post's own pane shows for its state. The state's badge sits beside it, so the
 * sentence does not repeat "On hold".
 */
export function postLine(post: LinePost, when?: { zone: string; now: number }): PostLineWords {
  const name = RULES[post.network].name;
  const account = post.socialAccount;
  const none: PostLineWords = { words: null, action: null, link: null };
  if (post.state === 'on_hold') {
    if (!account) return { ...none, words: REMOVED_ACCOUNT_LINE };
    if (account.state === 'connected') return { ...none, words: `${name} was not connected at this post's time. Nothing was posted. Pick a time and schedule it again.` };
    if (account.state === 'disconnected' || post.problem === 'disconnected') {
      return { ...none, words: `${shownName(account)} is disconnected. Nothing was posted.`, action: { label: 'Connect again', accountId: account.id } };
    }
    const blocked = cannotPostWords(post.network);
    const words = post.problem === 'account_cannot_post' ? `${blocked.what} Nothing was posted. ${blocked.next}` : `${name} needs reconnecting. Nothing was posted.`;
    return { ...none, words, action: { label: 'Reconnect', accountId: account.id } };
  }
  if (post.state === 'failed') {
    if (post.problem === 'refused') return { ...none, words: `${name} refused this post. Nothing was posted. Edit it, then schedule it again.` };
    if (post.problem === 'too_long') return { ...none, words: `This post is too long for ${name}. Nothing was posted. Cut it, then schedule it again.` };
    if (post.problem === 'not_on_network') {
      // LinkedIn may still show a post late, so it can be posted again only 15 minutes after it was sent.
      const from = post.publishAt ? Date.parse(post.publishAt) + LATE_MS : 0;
      const wait = when && when.now < from ? ` You can schedule it again from ${timeWords(from, when.zone)}.` : ' Pick a time and schedule it again.';
      return { ...none, words: `You said this post isn't on ${name}. Nothing was posted.${wait}` };
    }
    if (post.problem === 'not_found_after_check') return { ...none, words: `Builtiz checked, and ${name} does not have this post. Nothing was posted. Pick a time and schedule it again.` };
    return { ...none, words: FAILED_LINE };
  }
  if (post.state === 'scheduled') {
    return waitsForNetwork(post) ? { ...none, words: `${name} asked Builtiz to wait. Builtiz will post this as soon as ${name} allows.` } : none;
  }
  if (unclear(post)) {
    const ownPosts = RULES[post.network].ownPosts;
    return {
      ...none,
      words: ownPosts ? `We don't know if this was posted on ${name}. Look at your recent posts there, then say which.` : `We don't know if this was posted on ${name}. Check your profile there.`,
      link: ownPosts ? { label: `Your posts on ${name}`, href: ownPosts } : null,
      settle: { yes: `It's on ${name}`, no: "It's not there" },
    };
  }
  if (post.state === 'checking') {
    return { ...none, words: post.network === 'test' ? "We don't know yet. We are checking with the test network." : `We don't know yet. We are checking with ${name}.` };
  }
  if (post.state === 'posted') {
    if (post.network === 'test') return { ...none, words: 'Posted on the test network.' };
    return { ...none, words: `Posted on ${name}.`, link: post.url ? { label: `View on ${name}`, href: post.url } : null };
  }
  return none;
}

/** A post on hold whose social account no longer exists. The "On hold" badge sits beside it. */
const REMOVED_ACCOUNT_LINE = "This post's social account was removed. Nothing was posted.";

/** What a list row or a Calendar card says under a post that needs the person or waits for its network, in a few words. Null when the state says it all. */
export function rowNote(post: Pick<PostSummary, 'state' | 'network' | 'socialAccount' | 'problem'>): string | null {
  if (post.state === 'failed') return 'Nothing was posted.';
  if (unclear(post)) return `Check ${RULES[post.network].name}`;
  if (waitsForNetwork(post)) return `Waiting for ${RULES[post.network].name}`;
  if (post.state !== 'on_hold') return null;
  const account = post.socialAccount;
  if (!account) return 'Nothing was posted.';
  if (account.state === 'connected') return 'Its time passed. Nothing was posted.';
  if (account.state === 'disconnected' || post.problem === 'disconnected') return `${shownName(account)} is disconnected.`;
  return `${RULES[post.network].name} needs reconnecting.`;
}
