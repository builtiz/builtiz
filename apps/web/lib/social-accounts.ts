/**
 * The rules and the sentences of social accounts, as plain code with tests (social-accounts.test.ts): what the
 * connect form checks and says, what a row and the banner say, which account a new post goes to, how a text is
 * counted for it, and what a post on hold, failed, waiting or posted says and offers. The screens only show
 * what these answer. Every sentence is whole, with placeholders (docs/ui-copy.md rule 15).
 */

import type { Connected, ConnectProblem, Post, PostSummary, SocialAccount } from '@builtiz/contracts';
import { countText, overLimit, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { whenWithCity } from './schedule-times';

/** Where a person makes an app password. Quoted in the form as Bluesky labels it. */
export const APP_PASSWORDS_ADDRESS = 'https://bsky.app/settings/app-passwords';

/** The fixed explanation of an app password (docs/ui-copy.md, "Where a technical word may appear"). */
export const APP_PASSWORD_EXPLAINED = 'An app password is a separate password you make in Bluesky, under "App passwords" in its settings. Never enter your main Bluesky password here.';
export const APP_PASSWORD_USED_ONCE = 'Builtiz uses it once to sign in and does not keep it.';
export const CHECKING_WITH_BLUESKY = 'Checking with Bluesky…';
export const NOT_TURNED_ON = 'Social accounts are not turned on for this copy of Builtiz.';

/** The place a link to the social accounts screen opens: the list, the connect form, or the form for one account. */
export const SOCIAL_ACCOUNTS = '/social-accounts';
export const connectAddress = () => `${SOCIAL_ACCOUNTS}?connect=1`;
export const reconnectAddress = (id: string) => `${SOCIAL_ACCOUNTS}?reconnect=${encodeURIComponent(id)}`;
/** Where "See posts" leads: Write's Scheduled list, which holds the posts on hold. */
export const SCHEDULED_LIST = '/?view=scheduled';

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

/** Everything the form can say went wrong: the API's own codes, and the cases that never reach Bluesky. */
export type FormProblem = ConnectProblem | 'no_handle' | 'no_password' | 'turned_off' | 'other';
export type FormField = 'handle' | 'password';

/** The field a problem is about, and so where its sentence shows and the cursor goes. Null: about neither field. */
export function fieldOf(problem: FormProblem): FormField | null {
  if (problem === 'handle_shape' || problem === 'handle_not_found' || problem === 'no_handle') return 'handle';
  if (problem === 'main_password' || problem === 'app_password_refused' || problem === 'no_password') return 'password';
  return null;
}

/** Only a password Bluesky will not take is emptied: everything else the person typed stays. */
export function emptiesPassword(problem: FormProblem): boolean {
  return problem === 'main_password' || problem === 'app_password_refused';
}

/** The sentence for a problem. `typed` is the handle field as typed. */
export function problemWords(problem: FormProblem, typed: string): string {
  const handle = shownHandle(typed);
  switch (problem) {
    case 'no_handle':
      return 'Enter your Bluesky handle, like name.bsky.social.';
    case 'handle_shape':
    case 'handle_not_found':
      return handle ? `We couldn't find @${handle}. Check the spelling.` : 'Enter your Bluesky handle, like name.bsky.social.';
    case 'no_password':
      return 'Paste an app password from Bluesky.';
    case 'main_password':
      return 'That looks like your main Bluesky password. Use an app password instead.';
    case 'app_password_refused':
      return 'Bluesky refused this app password. Make a new one in Bluesky and paste it here.';
    case 'account_cannot_post':
      return "Bluesky says this account can't be used right now.";
    case 'limited':
      return 'Bluesky asked us to wait. Try again in 5 minutes.';
    case 'network_unreachable':
      return 'Builtiz could not reach Bluesky. Try again in 1 minute.';
    case 'turned_off':
      return NOT_TURNED_ON;
    default:
      return 'Builtiz could not connect right now. Nothing was connected. Try again in 1 minute.';
  }
}

/**
 * Checked before anything is sent: a handle is there, and the password has the shape of an app password. A
 * password of any other shape is taken for the main password, and no request is made with it.
 */
export function checkBeforeSending(input: { handle: string; appPassword: string }): { ok: true; handle: string; appPassword: string } | { ok: false; problem: FormProblem } {
  const handle = input.handle.trim();
  const appPassword = input.appPassword.trim();
  if (handle === '') return { ok: false, problem: 'no_handle' };
  if (shownHandle(handle) === '') return { ok: false, problem: 'handle_shape' };
  if (appPassword === '') return { ok: false, problem: 'no_password' };
  if (!looksLikeAppPassword(appPassword)) return { ok: false, problem: 'main_password' };
  return { ok: true, handle, appPassword };
}

/** What the form is for: a new social account, one that needs reconnecting, or a disconnected one connected again. */
export type FormKind = 'connect' | 'reconnect' | 'connect_again';

export function formKind(account: Pick<SocialAccount, 'state'> | null): FormKind {
  if (!account) return 'connect';
  return account.state === 'disconnected' ? 'connect_again' : 'reconnect';
}

/** The form's title and its main button. */
export function formWords(kind: FormKind, handle: string): { title: string; button: string } {
  if (kind === 'reconnect') return { title: `Reconnect @${handle}`, button: 'Reconnect' };
  if (kind === 'connect_again') return { title: `Connect @${handle} again`, button: 'Connect' };
  return { title: 'Connect Bluesky', button: 'Connect' };
}

/**
 * The messages after a connect worked. `known` is true when the list already held this social account (a
 * reconnect, or a disconnected one connected again). The second message, with "See posts", is there when posts
 * stay on hold because their time passed.
 */
export function connectedWords(result: Connected, known: boolean, zone: string, now: number): { first: string; stillOnHold: string | null } {
  const { handle } = result.account;
  const name = RULES[result.account.network].name;
  let first: string;
  if (!known) first = `Connected @${handle}. New posts will post on ${name}.`;
  else if (result.scheduledAgain > 0 && result.nextAt) {
    const when = whenWithCity(Date.parse(result.nextAt), zone, now);
    first =
      result.scheduledAgain === 1
        ? `Reconnected @${handle}. 1 post on hold is scheduled again. It posts on ${when}.`
        : `Reconnected @${handle}. ${result.scheduledAgain} posts on hold are scheduled again. The next one posts on ${when}.`;
  } else first = `Reconnected @${handle}. Builtiz can post on ${name} again.`;
  const stillOnHold =
    result.stillOnHold === 0 ? null : result.stillOnHold === 1 ? '1 post is still on hold because its time passed.' : `${result.stillOnHold} posts are still on hold because their time passed.`;
  return { first, stillOnHold };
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
export function rowWords(account: Pick<SocialAccount, 'state' | 'problem' | 'onHold'>): RowWords {
  const held = onHoldCount(account.onHold);
  if (account.state === 'connected') return { state: 'Connected', needsYou: false, line: null, button: null, canDisconnect: true };
  if (account.state === 'needs_reconnecting') {
    const line = account.problem === 'account_cannot_post' ? "Bluesky says this account can't post right now." : held;
    return { state: 'Needs reconnecting', needsYou: true, line, button: 'Reconnect', canDisconnect: true };
  }
  return { state: 'Disconnected', needsYou: false, line: held, button: 'Connect again', canDisconnect: false };
}

/** The connected social accounts, oldest first, as the API lists them. */
export function connectedOf<T extends Pick<SocialAccount, 'state'>>(accounts: readonly T[]): T[] {
  return accounts.filter((account) => account.state === 'connected');
}

/**
 * The notice when scheduled posts still go to the test network although a social account is connected: they
 * would appear nowhere. One button sets them to post on the oldest connected account, named when there are several.
 */
export function testNetworkNotice(accounts: readonly SocialAccount[], onTestNetwork: number): { words: string; button: string; accountId: string } | null {
  const connected = connectedOf(accounts);
  const first = connected[0];
  if (!first || onTestNetwork <= 0) return null;
  const name = RULES[first.network].name;
  const one = onTestNetwork === 1;
  const words = one ? `1 scheduled post is not set to post on ${name}.` : `${onTestNetwork} scheduled posts are not set to post on ${name}.`;
  const place = connected.length > 1 ? `@${first.handle}` : name;
  return { words, button: one ? `Post it on ${place}` : `Post them on ${place}`, accountId: first.id };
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

/** The question before a disconnect, which Builtiz cannot undo: the sign-in is deleted. */
export function disconnectQuestion(account: Pick<SocialAccount, 'handle' | 'network'>, scheduled: number | null): { title: string; body: string; tip: string; confirm: string; keep: string } {
  const name = RULES[account.network].name;
  const body =
    scheduled === null
      ? 'Its scheduled posts will be on hold, not deleted. Connect it again to schedule them.'
      : scheduled === 0
        ? `Builtiz will no longer post to it. Posts already posted stay on ${name}.`
        : scheduled === 1
          ? 'Its 1 scheduled post will be on hold, not deleted. Connect it again to schedule it.'
          : `Its ${scheduled} scheduled posts will be on hold, not deleted. Connect it again to schedule them.`;
  return { title: `Disconnect @${account.handle} on ${name}?`, body, tip: 'If you only need a new app password, use Reconnect.', confirm: 'Disconnect', keep: 'Keep connected' };
}

/** The message after a disconnect. */
export function disconnectedWords(handle: string, onHold: number): string {
  if (onHold <= 0) return `Disconnected @${handle}.`;
  return onHold === 1 ? `Disconnected @${handle}. 1 post is on hold.` : `Disconnected @${handle}. ${onHold} posts are on hold.`;
}

export const DISCONNECT_FAILED = 'Builtiz could not disconnect this social account. Nothing was changed. Try again in 1 minute.';
export const TEST_POSTS_FAILED = 'Builtiz could not change these posts. Nothing was changed. Try again in 1 minute.';

// ---------------------------------------------------------------------------------------------------------
// The banner on every screen
// ---------------------------------------------------------------------------------------------------------

export interface BannerWords {
  words: string;
  button: 'Reconnect' | 'See social accounts';
  href: string;
}

/** At most 2 sentences and 1 button: what stopped, and that the posts are on hold (kept, not posted). */
export function bannerFor(accounts: readonly SocialAccount[]): BannerWords | null {
  const waiting = accounts.filter((account) => account.state === 'needs_reconnecting');
  const first = waiting[0];
  if (!first) return null;
  const held = waiting.reduce((sum, account) => sum + account.onHold, 0);
  if (waiting.length === 1) {
    const name = RULES[first.network].name;
    const words =
      held === 0
        ? `${name} (@${first.handle}) needs reconnecting.`
        : held === 1
          ? `${name} (@${first.handle}) needs reconnecting. 1 post is on hold.`
          : `${name} (@${first.handle}) needs reconnecting. ${held} posts are on hold.`;
    return { words, button: 'Reconnect', href: reconnectAddress(first.id) };
  }
  const words =
    held === 0
      ? `${waiting.length} social accounts need reconnecting.`
      : held === 1
        ? `${waiting.length} social accounts need reconnecting. 1 post is on hold.`
        : `${waiting.length} social accounts need reconnecting. ${held} posts are on hold.`;
  return { words, button: 'See social accounts', href: SOCIAL_ACCOUNTS };
}

// ---------------------------------------------------------------------------------------------------------
// Where a post goes, and how its text is counted
// ---------------------------------------------------------------------------------------------------------

/**
 * The social account a new post goes to: the one remembered for this Builtiz account while it is still
 * connected, else the oldest connected one, else none (the test network).
 */
export function chosenAccount<T extends Pick<SocialAccount, 'id' | 'state'>>(accounts: readonly T[], rememberedId: string | null): T | null {
  const connected = connectedOf(accounts);
  return connected.find((account) => account.id === rememberedId) ?? connected[0] ?? null;
}

/**
 * Where the open draft goes at the next Schedule, Schedule again or Post now. A post scheduled again goes back
 * to its own social account while that is connected; anything else to the chosen one.
 */
export function placeFor<T extends Pick<SocialAccount, 'id' | 'state'>>(post: Pick<Post, 'socialAccount'> | null, accounts: readonly T[], rememberedId: string | null, picked: string | null = null): T | null {
  const connected = connectedOf(accounts);
  return connected.find((account) => account.id === picked) ?? connected.find((account) => account.id === post?.socialAccount?.id) ?? chosenAccount(accounts, rememberedId);
}

/** The network whose rules count the open text: the post's own while it has one to go to, else the chosen account's. */
export function networkOf(post: Pick<Post, 'state' | 'network' | 'socialAccount'> | null, chosen: Pick<SocialAccount, 'network'> | null): PostNetwork {
  // A failed post, and one on hold past its time, are scheduled again: they go where the chip says.
  if (post && post.state !== 'failed' && !heldPastItsTime(post)) return post.network;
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
  if (count.over <= 0) return `${count.used} of ${count.max} characters`;
  return `${count.used} of ${count.max} characters, ${count.over} too many`;
}

/** Whose limit the count is, said beside it. */
export function countOwner(network: PostNetwork): string {
  return network === 'test' ? 'Short version, for X and Bluesky' : `Counted as ${RULES[network].name} counts`;
}

/** A social account as the chip names it: its @name. The test network by its own name. */
export function chipName(account: Pick<SocialAccount, 'handle'> | null): string {
  return account ? `@${account.handle}` : RULES.test.name;
}

/**
 * Whether a scheduled post's own chip can be changed: with 2 or more connected accounts, or when the post goes
 * to the test network and an account is connected. The test network is never offered as a choice.
 */
export function canChangeAccount(post: Pick<Post, 'state' | 'network'>, connectedCount: number): boolean {
  if (post.state !== 'scheduled') return false;
  return connectedCount >= 2 || (post.network === 'test' && connectedCount >= 1);
}

/** Under Change time: where the post goes, when it goes nowhere a person can see. Null for a post on a social account. */
export function testNetworkNote(network: PostNetwork, connectedCount: number, known = 0): string | null {
  if (network !== 'test') return null;
  if (connectedCount === 0) return known > 0 ? NONE_CONNECTED_LINE : NO_SOCIAL_ACCOUNT;
  return 'This post goes to the test network, so it will not appear on Bluesky. Open it to choose a social account.';
}

/** Until a social account is connected, every post goes to the test network (decided 21 Nov). */
export const NO_SOCIAL_ACCOUNT = 'No social account is connected yet. Builtiz posts to a test network, so nothing appears on X, LinkedIn or Bluesky.';
/** The same, in one line, under the composer's date and time. */
export const TEST_NETWORK_LINE = 'No social account is connected yet, so this will not appear on X, LinkedIn or Bluesky.';

/** The same when social accounts exist but none is connected now (they need reconnecting, or were disconnected). */
export const NONE_CONNECTED_LINE = 'No social account is connected right now, so this will not appear on Bluesky.';

/** The line under the composer's date and time: where the post will appear. `known`: how many social accounts the list holds. */
export function placeLine(account: Pick<SocialAccount, 'handle' | 'network'> | null, known = 0): string {
  if (!account) return known > 0 ? NONE_CONNECTED_LINE : TEST_NETWORK_LINE;
  return `This will post on ${RULES[account.network].name} as @${account.handle}.`;
}

/** The same line for a scheduled post, which has a place of its own. */
export function postPlaceLine(post: Pick<Post, 'network' | 'socialAccount'>, connectedCount: number, known = 0): string {
  if (post.socialAccount) return placeLine(post.socialAccount);
  return connectedCount === 0 ? placeLine(null, known) : `This post goes to the test network, so it will not appear on ${RULES.bluesky.name}. Choose a social account for it.`;
}

/** Schedule and Post now wait for the list of social accounts: a post must never go somewhere the screen did not name. */
export const ACCOUNTS_NOT_READ = "Builtiz couldn't read your social accounts, so nothing was scheduled. Try again in 1 minute.";
export const ACCOUNTS_NOT_READ_NOW = "Builtiz couldn't read your social accounts, so nothing was posted. Try again in 1 minute.";

// ---------------------------------------------------------------------------------------------------------
// What a post says about itself
// ---------------------------------------------------------------------------------------------------------

/** The line over a failed post's date and time when no reason is known: what happened, whether anything was posted, what to do. */
export const FAILED_LINE = 'This post failed, so nothing was posted. Pick a time and schedule it again.';

export interface PostLineWords {
  /** The sentence beside the state. Null when the state says it all. */
  words: string | null;
  /** A button that leads to the connect form for the post's social account. */
  action: { label: 'Reconnect' | 'Connect again'; href: string } | null;
  /** A link to the post on its network, opened in a new tab. */
  link: { label: string; href: string } | null;
}

type LinePost = Pick<Post, 'state' | 'network' | 'socialAccount' | 'problem' | 'url'>;

/** True for a post on hold whose social account is connected again: its time passed while it waited, and it is scheduled again like a failed one. */
export function heldPastItsTime(post: Pick<Post, 'state' | 'socialAccount'>): boolean {
  return post.state === 'on_hold' && post.socialAccount?.state === 'connected';
}

/** The sentence, button and link a post's own pane shows for its state. */
export function postLine(post: LinePost): PostLineWords {
  const name = RULES[post.network].name;
  const account = post.socialAccount;
  const none: PostLineWords = { words: null, action: null, link: null };
  if (post.state === 'on_hold') {
    if (!account) return { ...none, words: 'On hold: its social account is gone. Nothing was posted.' };
    if (account.state === 'connected') return { ...none, words: `On hold: its time passed while ${name} was not connected. Nothing was posted.` };
    if (account.state === 'disconnected' || post.problem === 'disconnected') {
      return { ...none, words: `On hold: @${account.handle} is disconnected. Nothing was posted.`, action: { label: 'Connect again', href: reconnectAddress(account.id) } };
    }
    const words = post.problem === 'account_cannot_post' ? `On hold: ${name} says this account can't post right now. Nothing was posted.` : `On hold: ${name} needs reconnecting. Nothing was posted.`;
    return { ...none, words, action: { label: 'Reconnect', href: reconnectAddress(account.id) } };
  }
  if (post.state === 'failed') {
    if (post.problem === 'refused') return { ...none, words: `${name} refused this post. Nothing was posted. Edit it, then schedule it again.` };
    if (post.problem === 'too_long') return { ...none, words: `This post is too long for ${name}. Nothing was posted. Cut it, then schedule it again.` };
    if (post.problem === 'not_found_after_check') return { ...none, words: `Builtiz checked, and ${name} does not have this post. Nothing was posted. Pick a time and schedule it again.` };
    return { ...none, words: FAILED_LINE };
  }
  if (post.state === 'scheduled') {
    return post.problem === 'limited' ? { ...none, words: `${name} asked us to wait. Builtiz will post this as soon as ${name} allows.` } : none;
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

/** What a list row or a Calendar card says under a post that needs the person, in a few words. Null when the state says it all. */
export function rowNote(post: Pick<PostSummary, 'state' | 'network' | 'socialAccount' | 'problem'>): string | null {
  if (post.state === 'failed') return 'Nothing was posted.';
  if (post.state !== 'on_hold') return null;
  const account = post.socialAccount;
  if (!account) return 'Nothing was posted.';
  if (account.state === 'connected') return 'Its time passed. Nothing was posted.';
  if (account.state === 'disconnected' || post.problem === 'disconnected') return `@${account.handle} is disconnected.`;
  return `${RULES[post.network].name} needs reconnecting.`;
}
