/**
 * The rules of Schedule, Update post, Change time and Move to drafts, as plain code with tests
 * (schedule-actions.test.ts). The screens only show what these answer.
 *
 * The rules:
 * - A draft is scheduled, or its post updated, only from text the API has: the saver sends what was typed
 *   first, and the call names the revision it saved. If that save did not land, nothing is sent.
 * - Text the API would refuse (empty, over the limit) and a time that has passed are refused here first, in
 *   the API's own words, and asked again at the moment of the press.
 * - Every refusal is one sentence the person can act on; the API's own sentences are shown as they are.
 */

import { POST_NOW_SECONDS, type Post } from '@builtiz/contracts';
import { overLimit, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import type { DraftSaver, Snapshot } from './draft-saver';
import { NotThisAccount } from './owned-work';
import { refuseTime, whenWithCity } from './schedule-times';
import type { SocialAccount } from '@builtiz/contracts';
import { cannotPostWords, FAILED_LINE, NO_SOCIAL_ACCOUNT, PLACE_CHANGED, PLACE_CHANGED_NOW, placeFor, scheduledAgain, TEST_NETWORK_LINE } from './social-accounts';
import type { Choices } from './social-account-choice';

export { FAILED_LINE, NO_SOCIAL_ACCOUNT, TEST_NETWORK_LINE };

/** Where a new post goes: the social account its chip shows, or null for the test network (no account can be chosen). */
export interface Place {
  id: string;
  network: PostNetwork;
}

/**
 * What Schedule and Post now send: the saved revision, when, and where. `socialAccountId` is always sent: the
 * social account the screen showed, or null when it showed the test network. It is never left out, so the API
 * never chooses a place the screen did not name; when the accounts changed meanwhile, the API refuses.
 */
export type ScheduleInput = ({ revision: number; publishAt: string } | { revision: number; now: true }) & { socialAccountId: string | null };

export interface ActionApi {
  /** At a time (`publishAt`), or now (`now`): posted a few seconds after the press, so Undo still works. */
  schedule(draftId: string, input: ScheduleInput): Promise<{ post: Post; existed: boolean }>;
  update(postId: string, revision: number): Promise<Post>;
  /** `ifPublishAt`: change only while the post is still at that time; the API refuses otherwise. */
  changeTime(postId: string, publishAt: string, ifPublishAt?: string): Promise<Post>;
  cancel(postId: string): Promise<{ draftId: string }>;
  restore(postId: string): Promise<Post>;
  /** Changes where a scheduled post goes. The API refuses once posting started. */
  changeSocialAccount(postId: string, socialAccountId: string): Promise<Post>;
}

export interface ActionDeps {
  api: ActionApi;
  now(): number;
  /** The sentence of a refusal, or `otherwise` when there was none (no answer). */
  sentenceOf(problem: unknown, otherwise: string): string;
  /**
   * The schedule call was refused or not answered: the social accounts may have changed in another tab, so the
   * list is read again, quietly, and the chip then shows what is true.
   */
  scheduleRefused?(): void;
}

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const NOTHING_SCHEDULED = 'Nothing was scheduled.';
const NOTHING_POSTED = 'Nothing was posted.';
const NOTHING_CHANGED = 'Nothing was changed.';
const POST_NOT_CHANGED = 'The post was not changed.';

/**
 * Why words cannot be posted, in the API's words, or null when they can. Counted by the rules of the network the
 * post goes to (`@builtiz/connectors/rules`), which the API reads too; the test network when none is named.
 */
export function refuseText(text: string, network: PostNetwork = 'test'): string | null {
  if (text.trim() === '') return 'Write something first.';
  const over = overLimit(network, text);
  if (over <= 0) return null;
  // On a social account the sentence names the network, as the API's does.
  if (network !== 'test') return over === 1 ? `Cut 1 character to post this on ${RULES[network].name}.` : `Cut ${over} characters to post this on ${RULES[network].name}.`;
  return over === 1 ? 'Cut 1 character to post this.' : `Cut ${over} characters to post this.`;
}

type SaverView = Pick<DraftSaver, 'flush' | 'snapshot'>;

/** Sends what was typed, and answers the saved revision, or null when the API does not have the newest text. */
async function savedRevision(saver: SaverView): Promise<{ id: string; revision: number; text: string } | null> {
  await saver.flush();
  const after = saver.snapshot();
  // The id is read after the save: a new draft gets its id with its first save, which this flush may be.
  if (after.saveState !== 'saved' || after.revision === null || !after.exists || !after.id) return null;
  return { id: after.id, revision: after.revision, text: after.text };
}

/**
 * Schedule: the approval of the open draft at `at`. `existed` is true when the draft already had a post (another
 * tab scheduled it first): that post is answered as it is, and nothing was scheduled now.
 */
export async function scheduleDraft(deps: ActionDeps, saver: SaverView, at: number, place: Place | null = null): Promise<Result<{ post: Post; existed: boolean }>> {
  const before = saver.snapshot();
  const network = place?.network ?? 'test';
  const words = refuseText(before.text, network);
  if (words) return { ok: false, message: `${words} ${NOTHING_SCHEDULED}` };
  const time = refuseTime(at, deps.now());
  if (time) return { ok: false, message: time };
  const saved = await savedRevision(saver);
  if (!saved) return { ok: false, message: `Builtiz couldn't save this draft, so nothing was scheduled. Try again.` };
  // Asked again: the saved text is what is approved, and the clock moved while it saved.
  const savedWords = refuseText(saved.text, network);
  if (savedWords) return { ok: false, message: `${savedWords} ${NOTHING_SCHEDULED}` };
  const late = refuseTime(at, deps.now());
  if (late) return { ok: false, message: late };
  try {
    return { ok: true, value: await deps.api.schedule(saved.id, { revision: saved.revision, publishAt: new Date(at).toISOString(), ...placed(place) }) };
  } catch (problem) {
    deps.scheduleRefused?.();
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_SCHEDULED} Try again.`) };
  }
}

/**
 * The social account as every schedule call names it: the one the screen shows, or null when it shows the test
 * network. Never left out: a post must never go somewhere the screen did not name.
 */
export const placed = (place: Pick<Place, 'id'> | null): { socialAccountId: string | null } => ({ socialAccountId: place ? place.id : null });

/** What the chip showed at the press: a social account's id (and its state), or null for the test network. Null as a whole: the chip was not there yet. */
export type ShownPlace = { id: string | null; state?: SocialAccount['state'] } | null;

/**
 * Asked at the press of Schedule, Schedule again, Post now and the Calendar's "Schedule for …", with the social
 * accounts just read: the place worked out from them (`placeFor`) must be the one the screen showed. When it is
 * (`ok`), the post is sent there. When the chip was not there yet, or an account was connected, disconnected or
 * now needs reconnecting meanwhile, nothing is sent: the sentence says so, and `place` is what the screen shows next.
 */
/** A press that came before the screen showed where the post goes. */
export const PLACE_NOT_SHOWN = 'Builtiz was still reading your social accounts. Nothing was scheduled. Try again.';
export const PLACE_NOT_SHOWN_NOW = 'Builtiz was still reading your social accounts. Nothing was posted. Try again.';

export function placeAtPress<T extends Pick<SocialAccount, 'id' | 'state'>>(input: {
  shown: ShownPlace;
  post: Pick<Post, 'state' | 'socialAccount'> | null;
  accounts: readonly T[];
  choices: Choices;
  draftId: string | null;
  picked?: string | null;
  /** True for Post now: the sentence then says "Nothing was posted." */
  now?: boolean;
}): { ok: true; place: T | null } | { ok: false; place: T | null; message: string } {
  const place = placeFor(input.post, input.accounts, input.choices, input.draftId, input.picked ?? null);
  const shown = input.shown;
  // The same account, and in the state the screen showed: one that now needs reconnecting would put the post on hold.
  const same = shown !== null && shown.id === (place?.id ?? null) && (shown.state === undefined || place === null || shown.state === place.state);
  if (same) return { ok: true, place };
  // No chip was on screen yet: nothing changed, the accounts were only still being read.
  if (shown === null) return { ok: false, place, message: input.now ? PLACE_NOT_SHOWN_NOW : PLACE_NOT_SHOWN };
  return { ok: false, place, message: input.now ? PLACE_CHANGED_NOW : PLACE_CHANGED };
}

/** The message after Post now, for as long as Undo works. It names the network when the post has a social account. */
export const POSTING_SOON = `Posting in ${POST_NOW_SECONDS} seconds.`;
export function postingSoonWords(post: Pick<Post, 'network'>): string {
  return post.network === 'test' ? POSTING_SOON : `Posting on ${RULES[post.network].name} in ${POST_NOW_SECONDS} seconds.`;
}

/**
 * The post's own line while it is about to be posted. Post now's message already counts down and offers Undo,
 * so while it shows, the line is quiet and has no button of its own. A post that reached its time by itself
 * has no message: its line keeps "Don't post".
 */
export function aboutToPostLine(post: Pick<Post, 'network'>, messageShown: boolean): { words: string; stop: boolean } {
  const words = post.network === 'test' ? 'This will be posted in a few seconds.' : `Posting on ${RULES[post.network].name} in a few seconds.`;
  return { words, stop: !messageShown };
}

/** A scheduled post this close to its time is about to be posted: the pane says so and offers Undo, not a time to change. */
export const SOON_MS = (POST_NOW_SECONDS + 5) * 1000;
const OVERDUE_MS = 60_000;

/**
 * How long until a scheduled post is "about to be posted": 0 when it already is, null when the post is not
 * waiting for a time at all. Post now lands here at once; a post scheduled for later arrives here by itself.
 */
export function msUntilSoon(post: Pick<Post, 'state' | 'publishAt'> | null, now: number): number | null {
  if (!post || post.state !== 'scheduled') return null;
  const at = Date.parse(post.publishAt);
  // Well past its time and still waiting (posting is paused, or the queue is busy): "in a few seconds" would not be true.
  if (now - at > OVERDUE_MS) return null;
  return Math.max(0, at - SOON_MS - now);
}
/**
 * The longest wait a browser's timer keeps: a longer one fires at once. A post scheduled 25 or more days ahead
 * would say "This will be posted in a few seconds" and lose its date and time fields.
 */
export const LONGEST_TIMER_MS = 2 ** 31 - 1;

/**
 * How long to set the timer for, when `wait` is how long is left: never longer than a timer keeps. When it
 * fires, `msUntilSoon` is asked again, and the timer is set again until nothing is left.
 */
export function nextTimerWait(wait: number): number {
  return Math.min(Math.max(0, wait), LONGEST_TIMER_MS);
}

/** The message after that Undo. */
export const NOT_POSTED_IN_DRAFTS = 'Not posted. It is in your drafts.';

/**
 * Post now: the approval of the open draft, posted a few seconds after the press. The same checks as Schedule, but
 * no time to choose: the API sets it, so the Undo in the message always comes before the post. Undo is Move to
 * drafts (`moveToDrafts`); once posting has started the API refuses it and its sentence is shown.
 */
export async function postNow(deps: ActionDeps, saver: SaverView, place: Place | null = null): Promise<Result<{ post: Post; existed: boolean }>> {
  const before = saver.snapshot();
  const network = place?.network ?? 'test';
  const words = refuseText(before.text, network);
  if (words) return { ok: false, message: `${words} ${NOTHING_POSTED}` };
  const saved = await savedRevision(saver);
  if (!saved) return { ok: false, message: `Builtiz couldn't save this draft, so nothing was posted. Try again.` };
  // Asked again: the saved text is what is approved.
  const savedWords = refuseText(saved.text, network);
  if (savedWords) return { ok: false, message: `${savedWords} ${NOTHING_POSTED}` };
  try {
    return { ok: true, value: await deps.api.schedule(saved.id, { revision: saved.revision, now: true, ...placed(place) }) };
  } catch (problem) {
    deps.scheduleRefused?.();
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_POSTED} Try again.`) };
  }
}

/** Command or Control with Enter, and nothing else held: it presses the pane's main button from the title or the text. */
export function pressesMainButton(key: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return key.key === 'Enter' && (key.metaKey || key.ctrlKey) && !key.altKey && !key.shiftKey;
}

/** Update post: the draft's newest words become the post's, which keeps its time. */
export async function updateFromDraft(deps: ActionDeps, saver: SaverView, postId: string, network: PostNetwork = 'test'): Promise<Result<Post>> {
  const words = refuseText(saver.snapshot().text, network);
  if (words) return { ok: false, message: `${words} ${POST_NOT_CHANGED}` };
  const saved = await savedRevision(saver);
  if (!saved) return { ok: false, message: `Builtiz couldn't save this draft, so the post was not changed. Try again.` };
  try {
    return { ok: true, value: await deps.api.update(postId, saved.revision) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${POST_NOT_CHANGED} Try again.`) };
  }
}

/** Change time. `from` is the time the person saw: the API changes nothing if the post moved since. */
export async function moveToTime(deps: ActionDeps, postId: string, at: number, from?: string): Promise<Result<Post>> {
  const time = refuseTime(at, deps.now());
  if (time) return { ok: false, message: time };
  try {
    return { ok: true, value: await deps.api.changeTime(postId, new Date(at).toISOString(), from) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_CHANGED} Try again.`) };
  }
}

/** Move to drafts, also the Undo of Schedule. */
export async function moveToDrafts(deps: ActionDeps, postId: string): Promise<Result<{ draftId: string }>> {
  try {
    return { ok: true, value: await deps.api.cancel(postId) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${NOTHING_CHANGED} Try again.`) };
  }
}

/** The Undo of Move to drafts. */
export async function undoMoveToDrafts(deps: ActionDeps, postId: string): Promise<Result<Post>> {
  try {
    return { ok: true, value: await deps.api.restore(postId) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, "Builtiz couldn't undo this. The post is in your drafts. Open it and schedule it again.") };
  }
}

/** Changes where a scheduled post goes. The API's own sentence is shown when it refuses. */
export async function changeAccount(deps: ActionDeps, postId: string, socialAccountId: string): Promise<Result<Post>> {
  try {
    return { ok: true, value: await deps.api.changeSocialAccount(postId, socialAccountId) };
  } catch (problem) {
    return { ok: false, message: deps.sentenceOf(problem, `Builtiz did not answer. ${POST_NOT_CHANGED} Try again.`) };
  }
}

/** How a change of a scheduled post's social account shows, and whether the person it is for is still signed in here. */
export interface AccountScreen {
  show(post: Post): void;
  /** False once another account is signed in on this browser: nothing of this post is put on screen any more. */
  stillTheirs(): boolean;
}

/**
 * A scheduled post is set to post on another social account. It shows there at once; if the API refuses, it
 * shows as it was, and the API's sentence is answered. Null when done. Nothing is put on screen, neither the
 * answer nor the put-back, once another account is signed in: one account's posts never enter another's lists.
 */
export async function changeAccountOnScreen(deps: ActionDeps, screen: AccountScreen, post: Post, account: Pick<SocialAccount, 'id' | 'network' | 'handle' | 'name' | 'state'>): Promise<string | null> {
  if (!screen.stillTheirs()) return deps.sentenceOf(new NotThisAccount(), `Builtiz did not answer. ${POST_NOT_CHANGED} Try again.`);
  screen.show({ ...post, network: account.network, socialAccount: { id: account.id, network: account.network, handle: account.handle, name: account.name, state: account.state } });
  const result = await changeAccount(deps, post.id, account.id);
  if (!screen.stillTheirs()) return result.ok ? null : result.message;
  if (!result.ok) {
    screen.show(post);
    return result.message;
  }
  screen.show(result.value);
  return null;
}

export type MainAction = 'schedule' | 'schedule_again' | 'update' | 'change_time' | null;
export type MenuAction = 'schedule_again' | 'change_time' | 'move_to_drafts';

/** What the open draft's pane offers: one blue button, the "…" menu, and whether the post lacks the newest words. */
export function paneActions(snapshot: Pick<Snapshot, 'text' | 'post'>, elsewhere = false): { main: MainAction; menu: MenuAction[]; changed: boolean } {
  const { post } = snapshot;
  if (!post) return { main: 'schedule', menu: [], changed: false };
  // A failed post is scheduled again in one press, from the words on screen: no trip through Drafts first.
  if (post.state === 'failed') return { main: 'schedule_again', menu: ['move_to_drafts'], changed: false };
  // On hold: once its social account is connected again its time has passed, and it is scheduled again like a
  // failed post. Until then it waits for the reconnect, and only Move to drafts is offered, unless the person
  // set it to another connected account in the chip (`elsewhere`): then it is scheduled again for that one.
  if (post.state === 'on_hold') return { main: scheduledAgain(post, elsewhere) ? 'schedule_again' : null, menu: ['move_to_drafts'], changed: false };
  if (post.state !== 'scheduled') return { main: null, menu: [], changed: false };
  // Compared with the words on screen, so the line appears as the person types, before the save.
  const changed = post.text !== snapshot.text;
  return changed ? { main: 'update', menu: ['change_time', 'move_to_drafts'], changed } : { main: 'change_time', menu: ['move_to_drafts'], changed };
}

/** What a row of the Scheduled list offers in its "…" menu. */
export function rowActions(postState: Post['state']): MenuAction[] {
  if (postState === 'scheduled') return ['change_time', 'move_to_drafts'];
  if (postState === 'failed') return ['schedule_again', 'move_to_drafts'];
  // A post on hold is opened to see what it waits for; it has no time to change until then.
  if (postState === 'on_hold') return ['move_to_drafts'];
  return [];
}

/** The toast after Schedule, Change time or Update post: the post's time, with its city. */
export function scheduledSentence(post: Pick<Post, 'publishAt'> & Partial<Pick<Post, 'state' | 'network' | 'problem'>>, zone: string, now: number): string {
  // Its network blocks the account: a reconnect would not help, so none is promised.
  if (post.state === 'on_hold' && post.problem === 'account_cannot_post') return `On hold. ${cannotPostWords(post.network ?? 'test').what}`;
  // Its social account needs reconnecting: the post waits for that, and "Scheduled" would promise too much.
  if (post.state === 'on_hold') return `On hold until you reconnect ${RULES[post.network ?? 'test'].name}. It then posts on ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
  // A post on a social account names its network; one on the test network appears nowhere, and names none.
  if (post.network && post.network !== 'test') return `Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)} on ${RULES[post.network].name}.`;
  return `Scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
}

/** What Post now answers when the post's social account needs reconnecting: it waits, and nothing is posted in 15 seconds. */
export function heldInsteadOfPosting(post: Pick<Post, 'network'> & Partial<Pick<Post, 'problem'>>): string {
  if (post.problem === 'account_cannot_post') return `On hold. ${cannotPostWords(post.network).what} Nothing was posted.`;
  return `On hold until you reconnect ${RULES[post.network].name}. Nothing was posted.`;
}

/** The toast after a post was moved on the Calendar: its new time, with its city. */
export function movedSentence(post: Pick<Post, 'publishAt'>, zone: string, now: number): string {
  return `Moved to ${whenWithCity(Date.parse(post.publishAt), zone, now)}.`;
}

/** The toast when Schedule found the draft already had a post: what is true, and that nothing was done. No Undo. */
export function alreadyScheduledSentence(post: Pick<Post, 'state' | 'publishAt'>, zone: string, now: number): string {
  if (post.state === 'posted' || post.state === 'posting' || post.state === 'checking') return 'This draft was already posted. Nothing was scheduled.';
  return `This draft was already scheduled for ${whenWithCity(Date.parse(post.publishAt), zone, now)}. Nothing was changed.`;
}

export interface PostPane {
  /** Whether the title and text can be typed in: only while there is no post, or it is still scheduled. */
  editable: boolean;
  /** The words the pane shows: the post's own once posting has started or failed, else the draft's. */
  text: string;
  /** One line when the draft holds words the post does not have, said as the outcome; null when it has none. */
  unposted: string | null;
  /** Whether "Copy to a new draft" is offered, so those words can still be posted. */
  copy: boolean;
}

/**
 * What the pane shows for the open draft's post in each state. While it is scheduled the draft is edited, and
 * Update post sends the words; a failed one is edited the same way and scheduled again. Once it is posting, checking or posted, the words that went (or were meant
 * to go) are the post's, shown read-only: newer words typed in the draft are named as not posted, never shown
 * under "Posted" as if they were.
 */
export function postPane(snapshot: Pick<Snapshot, 'text' | 'post'>, elsewhere = false): PostPane {
  const { post, text } = snapshot;
  // A failed post never posted: its draft is edited and scheduled again, like any draft. So is a post on hold
  // past its time, or one the person set to another account.
  if (!post || post.state === 'scheduled' || scheduledAgain(post, elsewhere)) return { editable: true, text, unposted: null, copy: false };
  const differs = post.text !== text;
  if (!differs) return { editable: false, text: post.text, unposted: null, copy: false };
  // On hold, waiting for its social account: it will be scheduled again with the words it has.
  if (post.state === 'on_hold') return { editable: false, text: post.text, unposted: 'This post is on hold with its earlier text. Your changes are not in it.', copy: true };
  const unposted =
    post.state === 'posted'
      ? 'The earlier version was posted. Your changes were not.'
      : 'Builtiz is posting the earlier version. Your changes were not added.';
  return { editable: false, text: post.text, unposted, copy: true };
}

export const UNAPPLIED_ON_LEAVING = 'Your edits are saved, but this post will still be posted with the old text.';
export const UNAPPLIED_TIME_ON_LEAVING = 'The time was not changed. This post keeps the time it had.';

/** What "Update post" in the message after leaving puts into the post: the draft's words at a revision, a new time, or both. */
export interface LeavingOffer {
  postId: string;
  /** The saved revision whose words go into the post; null when the words are already the post's. */
  revision: number | null;
  /** The new time, with the time the post had when the person chose it (`from`); null when the time was not changed. */
  time: { at: number; from: string } | null;
}

/**
 * Leaving a scheduled post's draft with something the post does not have: words, a time chosen in the fields but
 * not applied, or both. Answers what "Update post" in the message that follows must send, or null when nothing
 * waits. Words are offered only once they are saved (else the save's own notice is on screen), by their saved
 * revision, so the press only ever applies the words the person saw. A time that cannot be used any more is not
 * offered.
 */
export function unappliedOnLeaving(snapshot: Pick<Snapshot, 'post' | 'text' | 'revision' | 'saveState'>, chosenAt: number | null = null, now = Date.now()): LeavingOffer | null {
  const { post, text, revision, saveState } = snapshot;
  if (!post || post.state !== 'scheduled') return null;
  const words = post.text !== text && saveState === 'saved' && revision !== null ? revision : null;
  const time = chosenAt !== null && chosenAt !== Date.parse(post.publishAt) && refuseTime(chosenAt, now) === null ? { at: chosenAt, from: post.publishAt } : null;
  return words === null && time === null ? null : { postId: post.id, revision: words, time };
}

/** The sentence of that message. */
export function leavingSentence(offer: LeavingOffer): string {
  return offer.revision === null ? UNAPPLIED_TIME_ON_LEAVING : UNAPPLIED_ON_LEAVING;
}

/**
 * Update post from that message: the words first, then the time, and the time only while the post is still at the
 * time it had when the person chose (the API checks). Answers the post as it is after, and the first refusal.
 */
export async function updateAfterLeaving(deps: ActionDeps, offer: LeavingOffer): Promise<{ post: Post | null; problem: string | null }> {
  let post: Post | null = null;
  try {
    if (offer.revision !== null) post = await deps.api.update(offer.postId, offer.revision);
  } catch (problem) {
    return { post: null, problem: deps.sentenceOf(problem, `Builtiz did not answer. ${POST_NOT_CHANGED} Try again.`) };
  }
  if (!offer.time) return { post, problem: null };
  const moved = await moveToTime(deps, offer.postId, offer.time.at, offer.time.from);
  // The words may be in the post although the time was refused: the post as it is now is answered either way.
  return moved.ok ? { post: moved.value, problem: null } : { post, problem: moved.message };
}
