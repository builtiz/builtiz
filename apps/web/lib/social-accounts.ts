/**
 * The rules and the sentences of social accounts, as plain code with tests (social-accounts.test.ts): what the
 * connect form checks and says, what a row says, which account a post goes to and what its chip shows, how a text is
 * counted for it, and what a post on hold, failed, waiting or posted says and offers. The screens only show
 * what these answer. Every sentence is whole, with placeholders (docs/ui-copy.md rule 15).
 */

import { earlierUploadWords, PLANS, type Connected, type ConnectProblem, type Post, type PostSummary, type SocialAccount } from '@builtiz/contracts';
import { countText, overLimit, RULES, type CountFunction, type PostNetwork } from '@builtiz/connectors/rules';
import { bannerFor, connectAddress, reconnectAddress, SOCIAL_ACCOUNTS, type BannerWords } from './connect-form';
import { usableLink } from './account-picture';
import { shownName } from './shown-name';
import { rowWords as timeRowWords, whenWithCity } from './schedule-times';
import { possessive } from './possessive';

// The banner's words and the addresses of the connect form live in a small module of their own, which the frame
// of every screen loads (lib/connect-form.ts).
export { bannerFor, connectAddress, reconnectAddress, SOCIAL_ACCOUNTS, type BannerWords };
export { shownName };

/** Where a person makes an app password. Quoted in the form as Bluesky labels it. */
export const APP_PASSWORDS_ADDRESS = 'https://bsky.app/settings/app-passwords';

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

/**
 * Under Disconnect: where Builtiz can be removed on the network too. LinkedIn and Threads name their settings page; a network
 * with an app password says Reconnect is enough for a new one; any other says to look for the apps it allowed.
 */
export function disconnectTip(network: PostNetwork): string {
  const name = RULES[network].name;
  if (network === 'linkedin') return `Builtiz deletes its sign-in here. To remove Builtiz on ${name} too, open ${possessive(name)} settings, then "Data privacy", then "Permitted services".`;
  // Meta's help page names the place; the deletion page says the same.
  if (network === 'threads') return `Builtiz deletes its sign-in here. To remove Builtiz on ${name} too, open ${possessive(name)} settings, then "Website permissions".`;
  // Said outside Telegram's form, so in Builtiz's words: no "bot token", no "channel" (docs/ui-copy.md).
  if (network === 'telegram') return `Builtiz deletes its sign-in here. To stop it posting on ${name} too, remove what you added for Builtiz in ${name}.`;
  if (RULES[network].signIn === 'app-password') return 'If you only need a new app password, use Reconnect.';
  // Discord: Builtiz deletes its webhook in the server itself; the deletion page names the same place.
  if (network === 'discord') return 'Builtiz deletes its sign-in here, and asks Discord to delete its link in your Discord server. Anything left is under "Integrations", then "Webhooks", in the Discord server\'s settings.';
  return `Builtiz deletes its sign-in here. To remove Builtiz on ${name} too, look for the apps you allowed in ${possessive(name)} settings.`;
}

/** The one sentence pair for a social account its network blocks, the same on every screen. */
export function cannotPostWords(network: PostNetwork): { what: string; next: string } {
  const { name, place } = RULES[network];
  // A channel (Discord): its settings, or its kind, keep Builtiz's webhook from posting there.
  if (place) {
    return {
      what: `${name} won't take posts from Builtiz in this ${place}.`,
      next: `Builtiz posts only to ${name} text and announcement ${place}s where it may send messages. Check the ${place}'s settings on ${name}, or connect a text ${name} ${place}.`,
    };
  }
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
  // The network's own page where Builtiz can be removed too, where its rules name one (LinkedIn's "Permitted services").
  const removeAt = RULES[account.network].removeAccessAt;
  const ownPage = removeAt ? { label: account.network === 'linkedin' ? `Open "Permitted services" on ${name}` : `Remove Builtiz on ${name}`, href: removeAt } : null;
  return {
    title: `Disconnect ${shownName(account)} on ${name}?`,
    body,
    tip: disconnectTip(account.network),
    link: ownPage,
    confirm: 'Disconnect',
    keep: account.state === 'needs_reconnecting' ? 'Keep it' : 'Keep connected',
  };
}

/** The message after a disconnect. `handle`: the account as it is shown (`shownName`). */
export function disconnectedWords(handle: string, onHold: number, network?: SocialAccount['network'], accessEnded = true): string {
  const done = onHold <= 0 ? `Disconnected ${handle}.` : onHold === 1 ? `Disconnected ${handle}. 1 post is on hold.` : `Disconnected ${handle}. ${onHold} posts are on hold.`;
  if (!network || !disconnectedAction(network, accessEnded)) return done;
  const owner = accessOwner(network);
  return `${done} ${owner} did not confirm that Builtiz's access ended. Remove Builtiz at ${owner} too.`;
}

/** Who holds the page where Builtiz's access is removed: Google for YouTube, otherwise the network itself. */
const accessOwner = (network: SocialAccount['network']): string => (network === 'youtube' ? 'Google' : RULES[network].name);

/**
 * The button after a disconnect the network did not confirm (a revoke at Google still failing): its own page where the
 * person removes Builtiz (`removeAccessAt`). Null when the access ended, or the network names no such page.
 */
export function disconnectedAction(network: SocialAccount['network'], accessEnded: boolean): { label: string; href: string } | null {
  const href = RULES[network].removeAccessAt;
  if (accessEnded || !href) return null;
  return { label: `Remove Builtiz at ${accessOwner(network)}`, href };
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

export interface TextCount {
  used: number;
  max: number;
  /** How many characters to cut; 0 when the text fits. */
  over: number;
  /** Where the editor starts marking, as a length in the editor's own units (UTF-16). */
  markFrom: number;
}

let segmenter: Intl.Segmenter | undefined;

/**
 * For a network that counts with a function of its own (X's weights): the length, in the editor's units, of the
 * longest start of `text` whose count fits `max`. It ends between characters as people see them, never inside a
 * link the count names. Outside links a count only grows as words are added, so the place is found by halving: a
 * few dozen counts, however long the text or the limit.
 */
export function fittingLength(text: string, max: number, count: CountFunction): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const links = count.links?.(text) ?? [];
  const ends = [0];
  let next = 0;
  for (const { index, segment } of segmenter.segment(text)) {
    const at = index + segment.length;
    // Links come in order: one pointer walks them with the text.
    while (next < links.length && links[next]!.end <= at) next += 1;
    const link = links[next];
    if (!link || at <= link.start) ends.push(at);
  }
  let low = 0;
  let high = ends.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (count(text.slice(0, ends[middle])) <= max) low = middle;
    else high = middle - 1;
  }
  return ends[low]!;
}

/**
 * The count under the text, by the network's own rules, so the count a person sees is the one that is enforced. A
 * network with a count of its own marks from the longest start that fits (`fittingLength`).
 */
export function textCount(network: PostNetwork, text: string, textMax?: number | null): TextCount {
  const { count } = RULES[network].text;
  const max = textMax ?? RULES[network].text.max;
  const used = countText(network, text);
  const over = overLimit(network, text, max);
  // A count of the network's own: the mark starts where the longest start that fits ends.
  if (typeof count === 'function') return { used, max, over, markFrom: used <= max ? text.length + (max - used) : fittingLength(text, max, count) };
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

/** What the chip says of an account that needs reconnecting, beside it, with a "Reconnect" button. */
export function waitsForReconnect(network: PostNetwork): string {
  return `${RULES[network].name} needs reconnecting. This post will wait on hold until you reconnect.`;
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
/** A post with more images than the network takes (Builtiz's backstop). */
export const tooManyImages = (name: string, max: number) =>
  `${name} takes up to ${max} ${max === 1 ? 'image' : 'images'} in a post. Nothing was posted. Remove some, then schedule it again.`;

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
  /** The button that sends a post Builtiz paused at its own time, while that time is ahead. */
  asPlanned?: string;
}

type LinePost = Pick<Post, 'state' | 'network' | 'socialAccount' | 'problem' | 'url'> & Partial<Pick<Post, 'publishAt' | 'planUntil' | 'earlierMayPost' | 'waitingForDelivery' | 'rescheduledFor'>>;

/**
 * What every sentence about a post waiting for the plan promises, and no more. It names no way the plan comes to
 * cover it (an earlier post moved, a bigger plan): each can be untrue for the post at hand, and the steps the person
 * can take follow it as actions.
 */
export const POSTS_IF_COVERED = 'Builtiz posts it at its time if your plan covers it by then.';

/**
 * When the plan month a held post was counted in ends, in the person's zone ("Mon, Dec 14, 9:30 AM"): the month is
 * the person's own (Register 11 Dec 2026, 8), which only the API knows (`Post.planUntil`). Null without it.
 */
export function planEnd(post: Pick<LinePost, 'planUntil'>, when: { zone: string; now: number } | undefined): string | null {
  const at = post.planUntil ? Date.parse(post.planUntil) : NaN;
  return when && Number.isFinite(at) ? timeRowWords(at, when.zone, when.now).replace(/^(Today|Tomorrow|Yesterday)/, (day) => day.toLowerCase()) : null;
}

/**
 * True for a post on hold whose social account is connected again: its time passed while it waited, and it is
 * scheduled again like a failed one (Try again, and "Give them new times"). Never a post held for a plan: a new time
 * does not help it, and on a plan with no X Schedule again is refused by the same plan, so it is moved to drafts.
 */
export function heldPastItsTime(post: Pick<Post, 'state' | 'socialAccount' | 'problem'> & Partial<Pick<Post, 'publishAt'>>, now = Date.now()): boolean {
  return post.state === 'on_hold' && post.problem !== 'needs_plan' && post.socialAccount?.state === 'connected' && !pausedAhead(post, now);
}

/**
 * A post Builtiz paused after it went back to a copy of its data (a restore from a backup; Register 13 Dec 2026, 17),
 * while its time is still ahead: the person may have changed it since, so only their "Post as planned" sends it. Once
 * its time has passed it is scheduled again like any post that missed its time.
 */
export function pausedAhead(post: Partial<Pick<Post, 'state' | 'problem' | 'publishAt'>>, now = Date.now()): boolean {
  return post.state === 'on_hold' && post.problem === 'posting_paused' && post.publishAt !== undefined && Date.parse(post.publishAt) > now;
}

/**
 * A post on another network than X held ahead of its time because the plan ended (decided 8 Dec 2026 for a refund or
 * a chargeback, 11 Dec for every end: then every network is limited to Free). Scheduling it again would be refused the same way: the person
 * moves it to drafts, or chooses a plan, which sends it at its time.
 */
export function heldAheadForPlan(post: Partial<Pick<Post, 'state' | 'network' | 'problem' | 'publishAt'>>, now = Date.now()): boolean {
  return post.state === 'on_hold' && post.problem === 'needs_plan' && post.network !== undefined && post.network !== 'x' && post.publishAt !== undefined && Date.parse(post.publishAt) > now;
}

/**
 * Two kinds of waiting never look the same. A post on hold past its time waits for the person, who must pick a
 * new time: its badge says "Needs you". A post on hold for a reconnect says "On hold".
 */
export function needsYou(post: Pick<Post, 'state' | 'socialAccount' | 'problem'> & Partial<Pick<Post, 'publishAt'>>, now = Date.now()): boolean {
  // Held for a plan: only the person can act (a plan, or moving it to drafts), whatever its account's state.
  // Paused by Builtiz: only the person's yes, or a new time, sends it, whatever its account's state.
  return heldPastItsTime(post, now) || unclear(post) || (post.state === 'on_hold' && (post.problem === 'needs_plan' || post.problem === 'posting_paused'));
}

/** A post whose answer was lost on a network that cannot be asked: only the person can say whether it is there. */
export function unclear(post: Partial<Pick<Post, 'state' | 'problem'>>): boolean {
  return post.state === 'checking' && post.problem === 'unclear';
}

/**
 * A scheduled post that waits on its network: the network asked Builtiz to wait, or Builtiz's own account there
 * cannot post for now (X out of credit). It posts by itself, later than "in a few seconds".
 */
export function waitsForNetwork(post: Pick<Post, 'state' | 'problem'> | null): boolean {
  return post?.state === 'scheduled' && (post.problem === 'limited' || post.problem === 'held_by_builtiz');
}

/** A previous attempt can still appear after Builtiz or the person did not find it. */
export const couldStillAppear = (post: { state: Post['state']; problem?: string | null }): boolean =>
  post.state === 'failed' && (post.problem === 'not_on_network' || post.problem === 'not_found_after_check');

type DelayPost = Pick<Post, 'state'> & Partial<Pick<Post, 'waitingForDelivery' | 'rescheduledFor'>>;

/** Waiting for a separate delivery on the same destination, not for a network or a plan. */
export function waitsForAnotherPost(post: DelayPost): boolean {
  return post.state === 'scheduled' && post.waitingForDelivery === true;
}

/** The original scheduled time remains publishAt; this is only the earliest later slot. */
export function assignedLaterSlot(post: DelayPost): number | null {
  const at = post.rescheduledFor ? Date.parse(post.rescheduledFor) : NaN;
  return post.state === 'scheduled' && Number.isFinite(at) ? at : null;
}

function slotWords(at: number, when?: { zone: string; now: number }): string | null {
  return when ? whenWithCity(at, when.zone, when.now).replace(/^(Today|Tomorrow|Yesterday)/, (day) => day.toLowerCase()) : null;
}

/** Where a person sees their own posts on a network; an address made from the @name only when there is one. */
function ownPostsHref(network: Post['network'], handle: string): string | undefined {
  const pattern = RULES[network].ownPosts;
  return pattern && (!pattern.includes('{handle}') || handle) ? pattern.replace('{handle}', encodeURIComponent(handle)) : undefined;
}

/**
 * The sentence, button and link a post's own pane shows for its state. The state's badge sits beside it, so the
 * sentence does not repeat "On hold".
 */
export function postLine(post: LinePost, when?: { zone: string; now: number }, connectionNotice?: string): PostLineWords {
  const name = RULES[post.network].name;
  const account = post.socialAccount;
  const none: PostLineWords = { words: null, action: null, link: null };
  if (post.state === 'on_hold') {
    if (!account && post.problem === 'posting_paused') {
      return { ...none, words: `Builtiz paused posting after it went back to a copy of its data. This post may still be on ${name}. Check your social account.` };
    }
    if (!account) return { ...none, words: REMOVED_ACCOUNT_LINE };
    // Held at its time because the plan did not cover it (billing on: no X on the plan, or its X posts for the month
    // used). A reconnect never sends it. The screen does not know the plan (it comes with Settings › Plan), so the line
    // says what is true on every plan, names the month that was counted, and offers what always works: never Schedule
    // again or Connect again (refused on a plan with no X), never "choose a plan" (wrong on a paid plan whose month is
    // full). The API, which knows the plan, says more when an edit is refused (posts.controller.ts). The exception: a
    // post on another network than X held ahead of its time, which only the end of a plan does, so the account is on
    // Free (decided 8 Dec 2026, every end 11 Dec).
    // Whatever its account's state: a plan sends it at its time, and a reconnect after that if it needs one.
    if (heldAheadForPlan(post, when?.now)) {
      const end = planEnd(post, when);
      const month = end ? `the month ending ${end}` : 'its month';
      // Change time is offered only with the month's end from the API (lib/schedule-times.ts `canChangeTime`), so only then is it named.
      return { ...none, words: `Free covers ${PLANS.free.postsPerMonth} posts a month on networks other than X. It does not cover this ${name} post in ${month}. ${POSTS_IF_COVERED} ${post.planUntil ? 'You can change its time, move it to drafts, or choose a plan.' : 'You can move it to drafts, or choose a plan.'}` };
    }
    // An X post held ahead of its time, in a month the plan has posts in (the API sends the month's end): it comes
    // after the ones the plan covers, and posts if the plan covers it by its time (a post moved to drafts or to another
    // month, a bigger plan). Present tense: nothing has happened to it yet.
    if (post.problem === 'needs_plan' && post.planUntil && post.publishAt !== undefined && Date.parse(post.publishAt) > (when?.now ?? Date.now())) {
      const end = planEnd(post, when);
      return { ...none, words: `Your plan does not cover this ${name} post in ${end ? `the month ending ${end}` : 'its month'}. ${POSTS_IF_COVERED} You can change its time, or move it to drafts.` };
    }
    if (post.problem === 'needs_plan') {
      // Without a month to show, X can be on hold because of Free or an overdue payment.
      // The post's time has not come. Match the guidance in `planHoldWhy`.
      if (!post.planUntil && post.publishAt !== undefined && Date.parse(post.publishAt) > (when?.now ?? Date.now())) {
        return { ...none, words: `Your plan does not cover this ${name} post. Nothing was posted. ${post.network === 'x' ? 'Review Plan & billing or move it to drafts.' : 'Move it to drafts.'}` };
      }
      const end = planEnd(post, when);
      // The month by its end, never "until": on a plan with no X, no X posts come back when it ends.
      const month = end ? ` in the month ending ${end}` : ' at its time';
      return { ...none, words: `Your plan did not cover this ${name} post${month}. Nothing was posted. Move it to drafts.` };
    }
    if (connectionNotice) {
      if (post.problem === 'posting_paused') {
        return { ...none, words: `This post may already be on ${name}. Check there before posting again. ${connectionNotice}` };
      }
      return { ...none, words: `${shownName(account)} is disconnected. Nothing was posted. ${connectionNotice}` };
    }
    // Paused after Builtiz went back to a copy of its data: said before anything about its account, since only the
    // person's yes sends it. Ahead of its time, one button; past it, they look on the network first, because the
    // post may have gone out before the copy was made current, and then pick a time.
    if (post.problem === 'posting_paused') {
      const fact = 'Builtiz paused posting after it went back to a copy of its data';
      // The post may be on its network either way (posted by hand since the copy was made, or sent before Builtiz
      // went back to it), so the line never says "Nothing was posted", and links to where the person can look.
      const ownPosts = ownPostsHref(post.network, account.handle);
      const link = ownPosts ? { label: `Your posts on ${name}`, href: ownPosts } : null;
      if (pausedAhead(post, when?.now)) {
        return { ...none, link, words: `${fact}. You may have changed or posted this post since. If it is still right and not on ${name} yet, post it as planned.`, asPlanned: 'Post as planned' };
      }
      const look = `${fact}, and this post's time passed. Look for it on ${name}. If it is not there,`;
      if (account.state === 'connected') return { ...none, link, words: `${look} pick a time and schedule it again.` };
      // Schedule does nothing until the account can post, so the line names that step and offers it.
      return account.state === 'disconnected'
        ? { ...none, link, words: `${look} connect ${name} again, then pick a time and schedule it again.`, action: { label: 'Connect again', accountId: account.id } }
        : { ...none, link, words: `${look} reconnect ${name}, then pick a time and schedule it again.`, action: { label: 'Reconnect', accountId: account.id } };
    }
    // Held by the network before anything was sent (TikTok): the line says what the network wants, whatever the
    // account's state, and Schedule again sends it once that is fixed. An account that needs reconnecting too says so
    // after, with its button: a reconnect alone never sends a post held at its time.
    const heldWords = networkHoldWords(post.problem, name);
    if (heldWords) {
      if (account.state === 'connected') return { ...none, words: heldWords };
      return account.state === 'disconnected'
        ? { ...none, words: `${heldWords} Before that, connect ${name} again.`, action: { label: 'Connect again', accountId: account.id } }
        : { ...none, words: `${heldWords} Before that, reconnect ${name}.`, action: { label: 'Reconnect', accountId: account.id } };
    }
    if (post.problem === 'limited_too_late' && account.state === 'connected') return { ...none, words: `Builtiz could not post this for 24 hours. ${name} was still asking Builtiz to wait, so Builtiz stopped trying. Nothing was posted. Pick a time and schedule it again.` };
    if (post.problem === 'too_late' && account.state === 'connected') return { ...none, words: 'Builtiz was more than 24 hours late with this post. Nothing was posted. Pick a time and schedule it again.' };
    if (account.state === 'connected') return { ...none, words: `${name} was not connected at this post's time. Nothing was posted. Pick a time and schedule it again.` };
    if (account.state === 'disconnected' || post.problem === 'disconnected') {
      return { ...none, words: `${shownName(account)} is disconnected. Nothing was posted.`, action: { label: 'Connect again', accountId: account.id } };
    }
    const blocked = cannotPostWords(post.network);
    const words = post.problem === 'account_cannot_post' ? `${blocked.what} Nothing was posted. ${blocked.next}` : `${name} needs reconnecting. Nothing was posted.`;
    return { ...none, words, action: { label: 'Reconnect', accountId: account.id } };
  }
  if (post.state === 'failed') {
    const failed = (reason: string, recovery: string): PostLineWords => ({
      ...none, words: `${reason} Nothing was posted. ${connectionNotice ?? recovery}`,
    });
    if (post.problem === 'refused') return failed(`${name} refused this post.`, 'Edit it, then schedule it again.');
    if (post.problem === 'duplicate') return failed(`${name} refused this post because it matches one of your earlier posts there.`, 'Edit it, then schedule it again.');
    if (post.problem === 'too_long') return failed(`This post is too long for ${name}.`, 'Cut it, then schedule it again.');
    if (couldStillAppear(post)) {
      // The scheduled time is not the time the network received this attempt.
      const checked = post.problem === 'not_on_network' ? `You said this post isn't on ${name}.` : `Builtiz couldn't find this post on ${name}.`;
      return { ...none, words: `${checked} It may still appear. Check ${name} before trying again.${connectionNotice ? ` ${connectionNotice}` : ''}` };
    }
    if (post.problem === 'network_unreachable') return failed(`Builtiz could not post this on ${name} for 24 hours.`, 'Pick a time and schedule it again.');
    if (post.problem === 'image_changed') return failed('An image in this post changed or is gone.', 'Add the image again, then schedule it again.');
    if (post.problem === 'image_too_large') return failed(`Builtiz couldn't make an image small enough for ${name}.`, 'Use a smaller image, then schedule it again.');
    if (post.problem === 'image_refused') return failed(`${name} can't take an image in this post.`, 'Change or remove the image, then schedule it again.');
    if (post.problem === 'images_not_taken') {
      if (connectionNotice) return { ...none, words: `${name} couldn't use these images. Nothing was posted. ${connectionNotice}` };
      const takes = RULES[post.network as PostNetwork]?.images;
      return { ...none, words: takes ? tooManyImages(name, takes.max) : `Builtiz can't post images on ${name} yet. Nothing was posted. Remove the images, then schedule it again.` };
    }
    if (post.problem === 'video_refused') return failed(`${name} couldn't use a file in this post.`, 'Change the video or images, then schedule it again.');
    if (post.problem === 'fetch_failed') return failed(`${name} couldn't get this post's video or images.`, 'Pick a time and schedule it again.');
    return { ...none, words: connectionNotice ? `Nothing was posted. ${connectionNotice}` : FAILED_LINE };
  }
  if (post.state === 'scheduled') {
    if (waitsForAnotherPost(post)) return { ...none, words: 'Builtiz is waiting for another post on this account to be resolved. This post stays scheduled. Its delivery time is uncertain.' };
    // Builtiz's own problem, not the person's: nothing for them to do, and nothing was posted twice.
    if (post.problem === 'held_by_builtiz') return { ...none, words: `Builtiz can't post on ${name} right now. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself.` };
    if (waitsForNetwork(post)) return { ...none, words: `${name} asked Builtiz to wait. Nothing was posted. This post stays scheduled, and Builtiz tries again by itself.` };
    const slot = assignedLaterSlot(post);
    if (slot !== null) {
      if (slot <= (when?.now ?? Date.now())) return { ...none, words: 'The assigned posting time has passed. This post stays scheduled. Its delivery time is uncertain.' };
      const time = slotWords(slot, when);
      const earliest = time ? ` The earliest it may post is ${time}.` : '';
      return { ...none, words: `Builtiz assigned a later posting time.${earliest} This post stays scheduled. Its delivery time is uncertain.` };
    }
    return none;
  }
  if (unclear(post)) {
    const ownPosts = ownPostsHref(post.network, account?.handle ?? '');
    // Asked again after Schedule again: the earlier upload may still become the video, so Builtiz sent nothing new.
    // The last sentence names the way on: that answer, then Schedule again, makes Builtiz ask the network about the
    // earlier upload once more before it sends anything.
    if (post.earlierMayPost) {
      return {
        ...none,
        // The first two sentences are the ones an AI assistant is told too (`earlierUploadWords`).
        words: `${earlierUploadWords(name, 'person')} Look at your videos there. If it still isn't there later, press "It's not there" and schedule it again.`,
        link: ownPosts ? { label: `Your posts on ${name}`, href: ownPosts } : null,
        settle: { yes: `It's on ${name}`, no: "It's not there" },
      };
    }
    return {
      ...none,
      words: ownPosts
        ? `We don't know if this was posted on ${name}. Look at your recent posts there, then say which.`
        : RULES[post.network].place
          ? `We don't know if this was posted on ${name}. Check the ${name} ${RULES[post.network].place} there.`
          : `We don't know if this was posted on ${name}. Check your profile there.`,
      link: ownPosts ? { label: `Your posts on ${name}`, href: ownPosts } : null,
      settle: { yes: `It's on ${name}`, no: "It's not there" },
    };
  }
  if (post.state === 'checking') {
    // TikTok takes a post, then processes it before it shows: a few minutes of Checking is usual there. A lost answer
    // reaches Checking too, so the line never says TikTok has the post.
    if (post.network === 'tiktok') return { ...none, words: `We don't know yet. We are checking with ${name}. ${name} can take a few minutes to process a post.` };
    return { ...none, words: post.network === 'test' ? "We don't know yet. We are checking with the test network." : `We don't know yet. We are checking with ${name}.` };
  }
  if (post.state === 'posted') {
    if (post.network === 'test') return { ...none, words: 'Posted on the test network.' };
    const href = usableLink(post.url);
    return { ...none, words: `Posted on ${name}.`, link: href ? { label: profileOnly(post.network, href) ? `Your ${name} profile` : `View on ${name}`, href } : null };
  }
  return none;
}

/**
 * True when a posted post's address is its account's profile, not the post: TikTok names a post only once it is
 * public and passed TikTok's review ("Returned only after the post is published for public viewing and has passed
 * TikTok's moderation"), so a private post links to the profile, and the link says so.
 */
function profileOnly(network: PostNetwork, href: string): boolean {
  return network === 'tiktok' && /^\/@[^/]+\/?$/.test(new URL(href).pathname);
}

/** What a network wants before it takes a post it held before anything was sent (TikTok). Null for any other hold. */
function networkHoldWords(problem: Post['problem'], name: string): string | null {
  if (problem === 'network_choice_changed') return `This post's ${name} choices are missing or don't fit what ${name} allows for this account now. Nothing was posted. Change its ${name} choices, then schedule it again.`;
  if (problem === 'video_too_long') return `This video is longer than ${name} lets this account post. Nothing was posted. Use a shorter video, then schedule it again.`;
  if (problem === 'account_not_private') return `Until ${name} approves Builtiz, Builtiz can post only to a private ${name} account. Nothing was posted. Turn on "Private account" in the ${name} app, then schedule it again.`;
  if (problem === 'cannot_post_now') return `${name} isn't taking more posts from this account right now. Nothing was posted. Pick a later time and schedule it again.`;
  return null;
}

/**
 * A post the network held until the person changes something (its choices, its video, the account's privacy): a new
 * time alone would be held again, so no Try again and no "Give them new times". It still needs them.
 */
export function fixFirst(post: Pick<Post, 'state' | 'problem'>): boolean {
  return post.state === 'on_hold' && (post.problem === 'network_choice_changed' || post.problem === 'video_too_long' || post.problem === 'account_not_private');
}

/** A post on hold whose social account no longer exists. The "On hold" badge sits beside it. */
const REMOVED_ACCOUNT_LINE = "This post's social account was removed. Nothing was posted.";

/** What a list row or a Calendar card says under a post that needs the person or waits for its network, in a few words. Null when the state says it all. */
export function rowNote(post: Pick<PostSummary, 'state' | 'network' | 'socialAccount' | 'problem'> & Partial<Pick<PostSummary, 'waitingForDelivery' | 'rescheduledFor'>>, when?: { zone: string; now: number }): string | null {
  const name = RULES[post.network].name;
  if (couldStillAppear(post)) return post.problem === 'not_on_network'
    ? `You said it isn't on ${name}. It may still appear.`
    : `Builtiz couldn't find it on ${name}. It may still appear.`;
  if (post.state === 'failed') return 'Nothing was posted.';
  if (unclear(post)) return `Check ${RULES[post.network].name}`;
  if (waitsForAnotherPost(post)) return `Waiting for another ${name} post on this account`;
  if (post.state === 'scheduled' && post.problem === 'held_by_builtiz') return `Builtiz can't post on ${RULES[post.network].name}`;
  if (waitsForNetwork(post)) return `Waiting for ${name}`;
  const slot = assignedLaterSlot(post);
  if (slot !== null) {
    if (slot <= (when?.now ?? Date.now())) return `Assigned ${name} posting time has passed`;
    const time = slotWords(slot, when);
    return time ? `Earliest new ${name} posting time ${time}` : `Later ${name} posting time assigned`;
  }
  if (post.state !== 'on_hold') return null;
  if (post.problem === 'posting_paused') return 'Builtiz paused posting';
  const account = post.socialAccount;
  if (!account) return 'Nothing was posted.';
  if (post.problem === 'needs_plan') return 'Not covered by your plan';
  if (post.problem === 'network_choice_changed') return `Check ${RULES[post.network].name} choices`;
  if (post.problem === 'video_too_long') return `Video too long for ${RULES[post.network].name}`;
  if (post.problem === 'account_not_private') return `Your ${RULES[post.network].name} account must be private`;
  if (post.problem === 'cannot_post_now') return `${RULES[post.network].name} isn't taking posts now`;
  if (account.state === 'connected') return 'Its time passed. Nothing was posted.';
  if (account.state === 'disconnected' || post.problem === 'disconnected') return `${shownName(account)} is disconnected.`;
  return `${RULES[post.network].name} needs reconnecting.`;
}
