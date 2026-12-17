/**
 * One press for missed posts, as plain code with tests (missed-posts.test.ts). A post "missed its time" when it
 * is on hold although its social account is connected: its time passed while it waited, and only the person can
 * give it a new one (`needsYou`). The press gives every such post a new time. The screens only show what these answer.
 *
 * The rules:
 * - The missed posts are scheduled again in the order of their original times, one call at a time.
 * - Each gets the next open time, by the rule a new post uses (lib/next-free-time.ts) over the account's posts
 *   of the next 30 days. A time handed out in this press counts as taken, so no two posts get the same time. A
 *   time is worked out at the moment its post is sent, so it is never in the past or under a minute ahead.
 * - Schedule again uses the draft's words as they are saved now, as the single post's button does.
 * - It stops at the first refusal and says how many were scheduled. An answer in another state stops the batch too.
 *   Only a reconnect hold on an account that still needs reconnecting gets that advice.
 * - The notice's press acts on exactly the posts the notice counted: the missed posts in the rows the list holds.
 *   It reads no more pages. The notice is not shown while a search narrows the list. The press in the message
 *   after a reconnect acts on that social account's missed posts only, read from the list's first page.
 * - The press belongs to the account it started for: once another account is signed in on this browser it
 *   stops, sends nothing more and writes to no list.
 */

import { RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { isMissedHold, type MissedHold, type Draft, type Post, type PostSummary } from '@builtiz/contracts';
import { dayOf, takenTimes, upcomingRange } from './calendar-dates';
import { nextFreeTime, TAKEN_WITHIN_MS } from './next-free-time';
import { NotThisAccount } from './owned-work';
import { postOn, SCHEDULE_UNCONFIRMED } from './schedule-actions';
import { EARLIEST_AHEAD_MS, whenWithCity } from './schedule-times';
import { heldPastItsTime, unclear } from './social-accounts';

/** The most rows the press after a reconnect reads. */
export const MISSED_MAX = 200;

type Row = Pick<PostSummary, 'id' | 'draftId' | 'state' | 'publishAt' | 'socialAccount' | 'problem'>;

type MissedRow<T extends Row> = T & { socialAccount: NonNullable<Row['socialAccount']>; problem: MissedHold };

/** The posts that missed their time, in the order of their original times (the id breaks a tie, as the list's order does). */
export function missedPosts<T extends Row>(posts: readonly T[], now = Date.now()): MissedRow<T>[] {
  return posts
    // Only connection holds. Restore, plan, network-specific and unknown holds need individual review.
    .filter((post): post is MissedRow<T> => heldPastItsTime(post, now) && isMissedHold(post.problem) &&
      Date.parse(post.publishAt) <= now && post.socialAccount?.network !== 'tiktok')
    .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The button that gives them new times, for 1 post and for more. */
export function newTimesButton(count: number): string {
  return count === 1 ? 'Give it a new time' : 'Give them new times';
}

export const SCHEDULING = 'Scheduling…';

/**
 * The notice at the top of the Scheduled list while the rows it holds include a post that missed its time. Null
 * when they include none, and while a search narrows the list. `posts`: the missed posts it counts, which are
 * exactly the ones its press gives new times. More rows read later (the person scrolls) are counted then.
 */
export function missedNotice<T extends Row>(rows: readonly T[], searching: boolean): { words: string; button: string; count: number; posts: T[] } | null {
  if (searching) return null;
  const posts = missedPosts(rows);
  const count = posts.length;
  if (count === 0) return null;
  return { words: count === 1 ? '1 post missed its time. Nothing was posted.' : `${count} posts missed their times. Nothing was posted.`, button: newTimesButton(count), count, posts };
}

/**
 * The next open time for one more post, or null when the next 30 days hold none. `taken`: the times of the
 * account's posts still to post, and the times already handed out in this press.
 */
export function nextOpenTime(now: number, zone: string, taken: readonly number[]): number | null {
  const at = nextFreeTime(now, zone, taken);
  // With every time of the 30 days taken, the rule answers its first time anyway: that one is not open.
  if (taken.some((other) => Math.abs(other - at) < TAKEN_WITHIN_MS)) return null;
  return at >= now + EARLIEST_AHEAD_MS ? at : null;
}

/** A list read so far: its rows and the mark of its next page (null: read to its end). */
export interface ReadSoFar<T> {
  posts: readonly T[];
  next: string | null;
}

/**
 * The list read to its end, or to `max` rows: the rows held so far, then the pages after them. With nothing
 * held (`start` null), from the first page.
 */
export async function readToEnd<T extends { id: string }>(start: ReadSoFar<T> | null, readPage: (after: string | null) => Promise<ReadSoFar<T>>, max = MISSED_MAX): Promise<T[]> {
  let { posts, next } = start ?? (await readPage(null));
  const rows = [...posts];
  const seen = new Set(rows.map((row) => row.id));
  while (next !== null && rows.length < max) {
    ({ posts, next } = await readPage(next));
    for (const row of posts) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }
  return rows.slice(0, max);
}

export interface RecoverMissedInput {
  revision: number;
  publishAt: string;
  socialAccountId: string;
  heldPostId: string;
  heldPublishAt: string;
  heldProblem: MissedHold;
}

export interface MissedDeps {
  now(): number;
  /** The account's time zone: the times of day offered are on its clock. */
  zone: string;
  /** False once another account is signed in on this browser. */
  stillTheirs(): boolean;
  /** One page of the Scheduled list, with no search. Read only for the press after a reconnect. */
  readPage(after: string | null): Promise<ReadSoFar<PostSummary>>;
  /** The account's posts between two times: the ones that take a time. */
  readUpcoming(from: number, to: number): Promise<readonly Pick<PostSummary, 'publishAt' | 'state'>[]>;
  /** The draft as it is saved now: the schedule call names its revision. */
  readDraft(draftId: string): Promise<Pick<Draft, 'revision'>>;
  schedule(draftId: string, input: RecoverMissedInput): Promise<{ posts: Post[] }>;
  reviewAfter(problem: unknown): 'changed' | 'reload' | undefined;
  /** The sentence of a refusal, or `otherwise` when there was none (no answer). */
  sentenceOf(problem: unknown, otherwise: string): string;
  /** One post is scheduled again: the post on hold leaves the lists and the Calendar, and the new one is in them. */
  placed(held: PostSummary, post: Post): void;
}

export type GivenResult =
  /** Another account is signed in now: nothing is said. What was scheduled before that stays scheduled. */
  | { kind: 'not_theirs' }
  /** The posts could not be read: nothing was sent. */
  | { kind: 'not_read'; words: string }
  /** A request after the confirmed rows may have succeeded. Check Calendar before another press. */
  | { kind: 'unconfirmed'; total: number; scheduled: Post[] }
  /** A different state is known, for example a post already sent from another tab. */
  | { kind: 'review'; total: number; scheduled: Post[]; network: PostNetwork; state: Exclude<Post['state'], 'scheduled'> | 'unclear' | 'changed' | 'reload' }
  /**
   * `total` posts had missed their time; `scheduled` are the ones scheduled again, in order; `refusal` is why it
   * stopped, when it did; `onHold`: the network whose social account needs reconnecting again, when it stopped
   * because the API answered a post on hold.
   */
  | { kind: 'given'; total: number; scheduled: Post[]; refusal: string | null; onHold?: PostNetwork | null };

/** Which missed posts one press is for. */
export type MissedScope =
  /** The notice's press: exactly the posts it counted. Nothing more is read. */
  | { posts: readonly PostSummary[] }
  /** The press in the message after a reconnect: that social account's missed posts, read from the list's first page. */
  | { accountId: string };

export const POSTS_NOT_READ = "Builtiz couldn't read your scheduled posts. Nothing was changed. Try again in 1 minute.";
export const NO_OPEN_TIME = 'The next 30 days have no open time left. Nothing more was scheduled.';
export const NOTHING_MISSED = 'No post needs a new time. Nothing was changed.';

/** Gives each post that missed its time in `scope` a new one. See the rules at the top. */
export async function giveNewTimes(deps: MissedDeps, scope: MissedScope): Promise<GivenResult> {
  if (!deps.stillTheirs()) return { kind: 'not_theirs' };
  let missed: MissedRow<PostSummary>[];
  let taken: number[];
  try {
    missed = 'posts' in scope ? missedPosts(scope.posts, deps.now()) : missedPosts(await readToEnd(null, deps.readPage), deps.now()).filter((post) => post.socialAccount.id === scope.accountId);
    if (!deps.stillTheirs()) return { kind: 'not_theirs' };
    if (missed.length === 0) return { kind: 'given', total: 0, scheduled: [], refusal: null };
    const { from, to } = upcomingRange(dayOf(deps.now(), deps.zone), deps.zone);
    taken = takenTimes(await deps.readUpcoming(from, to));
  } catch (problem) {
    if (problem instanceof NotThisAccount || !deps.stillTheirs()) return { kind: 'not_theirs' };
    return { kind: 'not_read', words: POSTS_NOT_READ };
  }
  const scheduled: Post[] = [];
  let refusal: string | null = null;
  for (const held of missed) {
    if (!deps.stillTheirs()) return { kind: 'not_theirs' };
    let submitted = false;
    try {
      const { revision } = await deps.readDraft(held.draftId);
      // Worked out at the moment it is sent: the clock moved while the posts before it were scheduled.
      const at = nextOpenTime(deps.now(), deps.zone, taken);
      if (at === null) {
        refusal = NO_OPEN_TIME;
        break;
      }
      // Taken from here on, whatever the answer: a call that got no answer may still have scheduled it.
      taken.push(at);
      submitted = true;
      const { posts } = await deps.schedule(held.draftId, {
        revision,
        publishAt: new Date(at).toISOString(),
        socialAccountId: held.socialAccount.id,
        heldPostId: held.id,
        heldPublishAt: held.publishAt,
        heldProblem: held.problem,
      });
      // The draft's post on the held post's account: its other accounts' posts are not this press's.
      const post = postOn(posts, held.socialAccount.id);
      if (!post) throw new Error('The schedule answer held no post on this account.');
      // The answer is the first account's: once another is signed in, it enters no list.
      if (!deps.stillTheirs()) return { kind: 'not_theirs' };
      deps.placed(held, post);
      // The post can change state between scheduling and the answer.
      if (post.state === 'on_hold' && post.problem === 'needs_reconnecting' && post.socialAccount?.state === 'needs_reconnecting') {
        return { kind: 'given', total: missed.length, scheduled, refusal: null, onHold: post.network };
      }
      if (post.state !== 'scheduled') return { kind: 'review', total: missed.length, scheduled, network: post.network, state: unclear(post) ? 'unclear' : post.state };
      taken.push(Date.parse(post.publishAt));
      scheduled.push(post);
    } catch (problem) {
      if (problem instanceof NotThisAccount || !deps.stillTheirs()) return { kind: 'not_theirs' };
      const review = submitted && deps.reviewAfter(problem);
      if (review) return { kind: 'review', total: missed.length, scheduled, network: held.network, state: review };
      refusal = deps.sentenceOf(problem, submitted ? '' : "Builtiz couldn't read this draft.");
      if (!refusal) return { kind: 'unconfirmed', total: missed.length, scheduled };
      break;
    }
  }
  return { kind: 'given', total: missed.length, scheduled, refusal };
}

const currentStatus = {
  posted: 'was already posted',
  posting: 'is posting now',
  checking: 'is still being checked',
  on_hold: 'is on hold',
  failed: 'failed',
};

/**
 * What is said after the press: `words` is the quiet message (null when there is none), `refusal` the sentence
 * of what stopped it, shown as a refusal is shown (it stays until it is closed).
 */
export function givenWords(result: Exclude<GivenResult, { kind: 'not_theirs' }>, zone: string, now: number): { words: string | null; refusal: string | null } {
  if (result.kind === 'not_read') return { words: null, refusal: result.words };
  const { total, scheduled } = result;
  const done = scheduled.length;
  if (result.kind === 'review' || result.kind === 'unconfirmed') {
    let check = "Builtiz didn't confirm the next request. Check Calendar before scheduling any more.";
    if (result.kind === 'review') {
      const network = RULES[result.network].name;
      if (result.state === 'changed') check = `Your ${network} post changed. Reload Builtiz and review your posts before choosing a new time.`;
      else if (result.state === 'reload') check = 'Reload Builtiz and review your posts before choosing a new time.';
      else if (result.state === 'unclear') check = `Builtiz couldn't confirm your post. Check ${network} before trying again.`;
      else check = `Your ${network} post ${currentStatus[result.state]}. Check Calendar for details.`;
      if (total > done + 1) check += ' We left the rest unchanged.';
    }
    if (done === 0) return { words: null, refusal: result.kind === 'review' ? check : SCHEDULE_UNCONFIRMED };
    return { words: null, refusal: done === 1 ? `1 of ${total} posts is scheduled again. ${check}` : `${done} of ${total} posts are scheduled again. ${check}` };
  }
  const { refusal } = result;
  if (total === 0) return { words: NOTHING_MISSED, refusal: null };
  if (result.onHold) return { words: null, refusal: onHoldAgainWords(done, total, result.onHold) };
  if (done === 0) return { words: null, refusal: refusal ?? SCHEDULE_UNCONFIRMED };
  if (done >= total) {
    const first = Math.min(...scheduled.map((post) => Date.parse(post.publishAt)));
    const when = whenWithCity(first, zone, now);
    return { words: total === 1 ? `1 post is scheduled again. It posts on ${when}.` : `${total} posts are scheduled again. The first posts on ${when}.`, refusal: null };
  }
  const others = total - done === 1 ? 'Open the other to schedule it.' : 'Open the others to schedule them.';
  return { words: done === 1 ? `1 of ${total} posts is scheduled again. ${others}` : `${done} of ${total} posts are scheduled again. ${others}`, refusal };
}

/**
 * The press stopped because the social account needs reconnecting again: `done` of `total` posts are scheduled
 * again, and the others wait on hold. Shown as a refusal is shown.
 */
export function onHoldAgainWords(done: number, total: number, network: PostNetwork): string {
  const name = RULES[network].name;
  if (done === 0) return total === 1 ? `${name} needs reconnecting, so the post waits on hold. Nothing was posted.` : `${name} needs reconnecting, so the posts wait on hold. Nothing was posted.`;
  const others = total - done === 1 ? `${name} needs reconnecting, so the other waits on hold.` : `${name} needs reconnecting, so the others wait on hold.`;
  return done === 1 ? `1 of ${total} posts is scheduled again. ${others}` : `${done} of ${total} posts are scheduled again. ${others}`;
}
