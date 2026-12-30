import { sendEvent } from '@builtiz/analytics';
import type { Problem } from '@builtiz/connectors';
import { afterCommit, countedNetwork, reportPosted, retryable } from './analytics-events.js';
import { verifiedIfRestored } from './restore-evidence.js';
import { laneOf, publishLane } from './lane.js';
import { nothingCanStillPost } from './late-success.js';
import { ordinaryMomentReached, ordinaryOrderCandidate, ordinaryLatePredecessor } from './late-drain-order.js';
import { inTransaction, posts, publishAttempts, type AttemptOutcome, type Database, type Post, type PostStatus, type TxDatabase } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, inArray, isNull, lte, ne, not, or, sql } from 'drizzle-orm';
import { reportError } from './error-reports.js';
import { mayPublish } from './deletion-hold.js';
import { SendError } from './http-client.js';

export interface NetworkAdapter {
  readonly name: string;
  /**
   * Everything before the create (renewing a sign-in, choosing the post's key, a link preview). It can run
   * twice and never creates a post, so a failure here always means nothing was sent. Throws SendError.
   */
  prepare?(post: Post, signal?: AbortSignal): Promise<unknown>;
  /** One create call. Throws SendError to say whether the request left. `prepared` is what `prepare` answered. */
  /** `text`: the words the network holds, when an earlier try posted words the person changed afterwards. */
  publish(post: Post, signal?: AbortSignal, prepared?: unknown): Promise<{ externalId: string; url?: string; text?: string }>;
  /**
   * A read-back of the post. Found (with its id and address, where the network gives them), absent, or
   * `cannot_check` for a network that cannot say. Throws on a read error, so the check is retried.
   */
  findPost?(post: Post): Promise<'found' | 'absent' | 'cannot_check' | 'pending' | 'resume' | { externalId: string; url: string; text?: string } | { failed: Problem; detail: string }>;
}

export interface PublisherDeps {
  db: Database;
  network: NetworkAdapter;
  queue: Pick<Queue, 'schedulePublish' | 'scheduleCheck'>;
  /** PUBLISHING_PAUSED: during a restore or an incident nothing is claimed. */
  paused?: () => boolean;
  /**
   * Billing on (`billing/plans.ts`, `planHold`): asked inside the claim, under the post's row lock, whether the
   * person's plan still covers the post. `needs_plan` holds it instead of claiming it: nothing is sent, and no attempt
   * is written. Undefined: billing is off, and the claim is as it always was.
   */
  holdFor?: (tx: TxDatabase, post: Post) => Promise<'needs_plan' | undefined>;
  /** True once the worker is stopping: a publish its stop ends is not reported as a timeout. */
  stopping?: () => boolean;
  /**
   * Called once per account per sweep, after the change committed, when the sweeper stopped posts that were more than
   * 24 hours late: the worker emails the account's owners (late-posts-email.ts). Left out: the app alone says so.
   */
  tellLate?: (late: LateTold) => Promise<unknown>;
}

/** What one sweep stopped for one account: posts put on hold as too late, posts failed after a day of "not sent", and posts it could not read for a day. */
export interface LateTold {
  accountId: string;
  tooLate: number;
  unreachable: number;
  /** Posts still being checked 24 hours after their last try, handed to the person to settle. */
  unclear: number;
  /** Posts put on hold because their network kept asking Builtiz to wait (`limited_too_late`), by network. Absent when there are none; never counted in `tooLate`. */
  limitedOn?: Record<string, number>;
}

export type PublishResult = 'posted' | 'skipped' | 'paused' | 'abandoned' | 'not_sent' | 'failed' | 'unconfirmed' | 'on_hold' | 'limited' | 'held';

export interface Claimed {
  post: Post;
  attemptId: string;
}

/** Minutes to wait after each "not sent" outcome, then hourly (docs/architecture.md, "How a post goes out"). */
export const BACKOFF_MINUTES = [1, 2, 5, 10, 20, 30, 60] as const;

/**
 * Tries after which a post whose upload in parts keeps stopping partway fails, instead of going back once more. A try
 * sends for up to 290 s, so the largest video (1 GB, `VIDEO_UPLOAD_MAX_BYTES`) finishes within 24 tries at 0.15 MB/s;
 * a slower link, or an upload cut every time, fails.
 */
export const MAX_RESUMES = 24;
const CHECK_DELAY_MS = 60_000;
/** How long after its moment a post on a social account can still be claimed. Later, the sweeper gives it a new moment. */
export const LATE_MINUTES = 10;
/** A post on a social account this late is never posted: it waits for the person, or fails (sweeper.ts). */
export const TOO_LATE_HOURS = 24;

/**
 * What the claim takes: a post still `scheduled`, due by the database clock and past its `not_before` time. On a
 * social account, also only at its moment (Register 13 Dec 2026, 18): within `LATE_MINUTES` of the later of its time
 * and its `not_before`, and never more than `TOO_LATE_HOURS` after its time. A post that missed its moment is given a
 * new one by the sweeper, 30 minutes behind the last on its social account, so a backlog of late posts never goes out
 * in a burst: the jobs queued when the posts were scheduled all find nothing to claim. (Posts a network made wait
 * until one time it named, such as LinkedIn's next day, still share that moment, as before.) A post on the test network, which posts
 * nowhere, goes whenever it is due.
 */
const dueNow = () =>
  and(
    eq(posts.status, 'scheduled'),
    lte(posts.publishAt, sql`now()`),
    or(isNull(posts.notBefore), lte(posts.notBefore, sql`now()`)),
    or(
      isNull(posts.socialAccountId),
      and(
        verifiedIfRestored,
        sql`greatest(${posts.publishAt}, coalesce(${posts.notBefore}, ${posts.publishAt})) > now() - make_interval(mins => ${LATE_MINUTES})`,
        sql`${posts.publishAt} > now() - make_interval(hours => ${TOO_LATE_HOURS})`,
      ),
    ),
  );
const claimable = (postId: string) => and(eq(posts.id, postId), dueNow());
const RECORD_DEADLINE_MS = 9 * 60_000;

/**
 * Queue jobs can arrive in creation order, and a timed-out job can end while its request is still at the network.
 * Serialize claim decisions only. Read peers in a fresh statement after the lock, without locking a second post.
 * Never hold the lock for network I/O. Only currently eligible schedules compete, so backoff and late spacing stand.
 */
async function laneDelay(db: TxDatabase, due: Post): Promise<Date | undefined> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`builtiz.publish:${laneOf(due)}`}, 0))`);
  const sameLane = due.socialAccountId
    ? eq(posts.socialAccountId, due.socialAccountId)
    : and(isNull(posts.socialAccountId), eq(posts.accountId, due.accountId));
  const earlier = sql`(${posts.publishAt}, ${posts.id}) < (${due.publishAt.toISOString()}::timestamptz, ${due.id}::uuid)`;
  // A missed moment may be waiting for a sweep or have a replacement after a younger reserved moment.
  // Allocated ordinary rows wait behind that earlier ordinary post. A normal due row only waits until the
  // missed moment is reallocated. Restrict this exception to untouched schedules; network retry/backoff, recovery holds and future user-selected times keep their own rules.
  const autoLateOrder = due.socialAccountId ? sql`exists (select 1 from posts candidate
    where candidate.id = ${due.id} and ${ordinaryOrderCandidate('candidate', LATE_MINUTES, TOO_LATE_HOURS)}
      and (candidate.not_before is not null or ${ordinaryMomentReached('posts')}))
    and ${ordinaryLatePredecessor('posts', LATE_MINUTES, TOO_LATE_HOURS)}` : undefined;
  // Yield briefly to the earlier eligible job. Poll unresolved sends and expired late slots less often.
  const [blocker] = await db
    .select({ wake: sql<Date>`clock_timestamp() + case when ${dueNow()} then interval '1 second' else interval '15 seconds' end` })
    .from(posts)
    .where(and(sameLane, ne(posts.id, due.id), or(
      inArray(posts.status, ['publishing', 'unconfirmed']),
      // A late network confirmation can still win over either outcome in record.
      and(or(eq(posts.status, 'failed'), and(eq(posts.status, 'on_hold'), eq(posts.problem, 'posting_paused'))), not(nothingCanStillPost)),
      and(dueNow(), earlier),
      autoLateOrder ? and(earlier, autoLateOrder) : undefined,
    )))
    .orderBy(sql`${posts.status} = 'scheduled'`)
    .limit(1);
  return blocker ? new Date(blocker.wake) : undefined;
}

export function publishOutcomeLine(outcome: AttemptOutcome, step: 'before sending' | 'after sending'): string {
  return `[publish] ${outcome} ${step}; private details omitted`;
}

export function publishRecordRetryLine(waitSeconds: number): string {
  return `[publish] outcome recording failed; retrying in ${waitSeconds} s; private details omitted`;
}

/**
 * Step 1, the claim: one transaction moves the post out of `scheduled` only if it
 * is still scheduled, due by the database clock, past its not-before time and, on a
 * social account, at its moment (`claimable`), and writes the attempt row. A second
 * delivery, or a second worker, finds nothing.
 */
export async function claimPost(deps: PublisherDeps, postId: string): Promise<Claimed | 'skipped' | 'paused' | 'on_hold'> {
  if (deps.paused?.()) return 'paused';
  let held: { accountId: string; network: string; at: Date } | undefined;
  const result = await inTransaction(deps.db, async ({ db, executor }): Promise<Claimed | 'skipped' | 'paused' | 'on_hold'> => {
    held = undefined;
    // Take the account lock before the post and plan locks. Concurrent claims share this lock.
    const [owner] = await db.select({ accountId: posts.accountId }).from(posts).where(claimable(postId));
    if (!owner) return 'skipped';
    if (!(await mayPublish(db, owner.accountId))) return 'paused';
    // Keep the post → plan lock order of every change to a waiting post.
    const [due] = await db.select().from(posts).where(claimable(postId)).for('update');
    if (!due) return 'skipped';
    if ((await deps.holdFor?.(db, due)) === 'needs_plan') {
      const [onHold] = await db
        .update(posts)
        .set({ status: 'on_hold', problem: 'needs_plan', notBefore: null })
        .where(and(eq(posts.id, postId), eq(posts.status, 'scheduled')))
        .returning({ accountId: posts.accountId, network: posts.network, at: sql<Date>`now()` });
      if (!onHold) return 'skipped';
      held = { ...onHold, at: new Date(onHold.at) };
      return 'on_hold';
    }
    const wake = await laneDelay(db, due);
    if (wake) {
      // Only replace this job. Do not move the promised time, reset a late limit or retry the uncertain post.
      if (!(await deps.queue.schedulePublish(postId, laneOf(due), wake, executor))) throw new Error('Could not defer publish job');
      return 'skipped';
    }
    const [post] = await db
      .update(posts)
      .set({ status: 'publishing', attempts: sql`${posts.attempts} + 1` })
      .where(claimable(postId))
      .returning();
    if (!post) return 'skipped';
    const [attempt] = await db.insert(publishAttempts).values({ postId }).returning({ id: publishAttempts.id });
    return { post, attemptId: attempt!.id };
  });
  if (held) {
    const { accountId, network, at } = held;
    afterCommit(() => sendEvent(deps.db, accountId, 'post_on_hold', { post_id: postId, network: countedNetwork(network), reason: 'needs_plan' }, { seed: `${postId}:needs_plan:${at.toISOString()}`, at }));
  }
  return result;
}

/** Reported, by its type only, when the queue's time limit ended a publish: a connector that hung. */
export class PublishTimedOut extends Error {
  constructor() {
    super('publish timed out');
    this.name = 'PublishTimedOut';
  }
}

/**
 * A connector answers what a network said as a `SendError`. Anything else it throws (a `TypeError` from a bug in it)
 * is caught here and recorded like a lost answer, so it would never reach the job's own report: it is reported
 * here. A publish the job's signal ended is reported as `PublishTimedOut`, tagged with the network, when the queue's
 * time limit ended it (a connector that hung); the worker's own stop is not reported. Nothing of the post is sent.
 */
function reportUnexpected(deps: PublisherDeps, post: Post, error: unknown, signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    if (!deps.stopping?.()) reportError(new PublishTimedOut(), { where: 'worker', route: 'publish', ...(post.network ? { network: post.network } : {}) });
    return;
  }
  if (error instanceof SendError) return;
  reportError(error, { where: 'worker', route: 'publish' });
}

/** Steps 2 to 5: prepare, arm, send once, record. */
export async function sendClaimed(deps: PublisherDeps, claimed: Claimed, signal?: AbortSignal): Promise<PublishResult> {
  // Prepare: never creates a post, so whatever fails here, nothing was sent. The attempt is still `preparing`.
  let prepared: unknown;
  try {
    prepared = await deps.network.prepare?.(claimed.post, signal);
  } catch (e) {
    reportUnexpected(deps, claimed.post, e, signal);
    const said = e instanceof SendError ? e.outcome : 'not_sent';
    // Nothing was sent by this try. Only an earlier try the network cannot rule out (`unclear`) stops it being tried
    // again on its own: the post waits for the person to look, as after a lost reply.
    const outcome: AttemptOutcome = said === 'unknown' ? (e instanceof SendError && e.more.problem === 'unclear' ? 'unknown' : 'not_sent') : said;
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.log(publishOutcomeLine(outcome, 'before sending'));
    return recordWithRetry(() => record(deps, claimed, outcome, null, error, e instanceof SendError ? e.more : {}, 'preparing'));
  }

  // Arm: only an attempt still preparing may send. A deletion confirmed during preparation must stop here.
  // The arm and hold serialize on the account row, defining the boundary for a send already started.
  const armed = await inTransaction(deps.db, async ({ db }) => {
    if (!(await mayPublish(db, claimed.post.accountId))) {
      const abandoned = await db.update(publishAttempts).set({ phase: 'abandoned', finishedAt: sql`now()` })
        .where(and(eq(publishAttempts.id, claimed.attemptId), eq(publishAttempts.phase, 'preparing')))
        .returning({ id: publishAttempts.id });
      if (abandoned.length > 0) {
        await db.update(posts).set({ status: 'scheduled' })
          .where(and(eq(posts.id, claimed.post.id), eq(posts.status, 'publishing')));
      }
      return 'paused' as const;
    }
    const sending = await db.update(publishAttempts)
      .set({ phase: 'sending', armedAt: sql`now()` })
      .where(and(eq(publishAttempts.id, claimed.attemptId), eq(publishAttempts.phase, 'preparing')))
      .returning({ id: publishAttempts.id });
    return sending.length > 0 ? 'armed' as const : 'abandoned' as const;
  });
  if (armed !== 'armed') return armed;

  let outcome: AttemptOutcome;
  let externalId: string | null = null;
  let error: string | null = null;
  let more: Recorded = {};
  try {
    const posted = await deps.network.publish(claimed.post, signal, prepared);
    externalId = posted.externalId;
    more = { url: posted.url, ...(posted.text !== undefined ? { text: posted.text } : {}) };
    outcome = 'posted';
  } catch (e) {
    reportUnexpected(deps, claimed.post, e, signal);
    // Anything that is not a SendError happened after arming, so it may have been sent.
    outcome = e instanceof SendError ? e.outcome : 'unknown';
    error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    if (e instanceof SendError) more = e.more;
  }
  // Written before recording, so the outcome survives even if the database is down.
  console.log(publishOutcomeLine(outcome, 'after sending'));
  return recordWithRetry(() => record(deps, claimed, outcome, externalId, error, more, 'sending'));
}

export async function publishPost(deps: PublisherDeps, postId: string, signal?: AbortSignal): Promise<PublishResult> {
  const claimed = await claimPost(deps, postId);
  if (typeof claimed === 'string') return claimed;
  return sendClaimed(deps, claimed, signal);
}

/** What an outcome carries besides its name: the post's address, our code for why, and when a limited post may be sent. */
interface Recorded {
  url?: string | undefined;
  /** The words the network holds, when they are not the post's. */
  text?: string | undefined;
  problem?: string | undefined;
  retryAt?: Date | undefined;
  /** The network's own name for a post it took and is still finishing: written with the move to Checking. */
  postKey?: string | undefined;
}

/** Records the outcome and the post's state together. Safe to repeat. */
async function record(
  deps: PublisherDeps,
  claimed: Claimed,
  outcome: AttemptOutcome,
  externalId: string | null,
  error: string | null,
  more: Recorded,
  phase: 'preparing' | 'sending',
): Promise<PublishResult> {
  const postId = claimed.post.id;
  // The event this outcome makes, sent only once the outcome has committed: never inside the transaction, and a
  // failure in it can never change the outcome (packages/analytics).
  let report: (() => void) | undefined;
  const result = await inTransaction(deps.db, async ({ db, executor }): Promise<PublishResult> => {
    const canRetry = await mayPublish(db, claimed.post.accountId);
    const closed = await db
      .update(publishAttempts)
      .set({ phase: 'done', outcome, error, finishedAt: sql`now()` })
      .where(and(eq(publishAttempts.id, claimed.attemptId), eq(publishAttempts.phase, phase)))
      .returning({ id: publishAttempts.id });
    // A try that failed before sending and was meanwhile taken back by the sweeper is no longer this run's:
    // the post may already be claimed again, so it is left alone.
    if (phase === 'preparing' && closed.length === 0) return 'abandoned';

    switch (outcome) {
      case 'posted': {
        // A confirmed success wins even if the sweeper or a check moved the post meanwhile.
        const [posted] = await db
          .update(posts)
          // The words the network holds, when an earlier try posted words the person changed afterwards.
          .set({ status: 'posted', postedAt: sql`now()`, externalId, url: more.url || null, problem: null, lastError: null, uploadSessionUrl: null, ...(more.text !== undefined ? { text: more.text } : {}) })
          // Also a post the restore's check held as not found while this send was still at the network (the settle
          // step closed its try): the network's own answer wins, so the person is never asked to post it again.
          .where(and(eq(posts.id, postId), or(inArray(posts.status, ['publishing', 'unconfirmed', 'failed'] satisfies PostStatus[]), and(eq(posts.status, 'on_hold'), eq(posts.problem, 'posting_paused')))))
          .returning({ postedAt: posts.postedAt });
        if (posted?.postedAt) report = () => reportPosted(deps.db, claimed.post, posted.postedAt!, claimed.attemptId);
        return 'posted';
      }
      case 'not_sent': {
        const minutes = BACKOFF_MINUTES[Math.min(claimed.post.attempts, BACKOFF_MINUTES.length) - 1] ?? 60;
        const [back] = await db
          .update(posts)
          .set({ status: 'scheduled', notBefore: sql`now() + make_interval(mins => ${minutes})`, lastError: error })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ notBefore: posts.notBefore, lane: publishLane });
        if (canRetry && back?.notBefore) await deps.queue.schedulePublish(postId, back.lane, back.notBefore, executor);
        return 'not_sent';
      }
      case 'rejected': {
        const reason = (more.problem ?? 'refused') as Problem;
        const [failed] = await db
          .update(posts)
          .set({ status: 'failed', problem: reason, lastError: error, uploadSessionUrl: null })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ id: posts.id, at: sql<Date>`now()` });
        if (failed) {
          report = () =>
            sendEvent(deps.db, claimed.post.accountId, 'post_failed', { post_id: postId, network: countedNetwork(claimed.post.network), reason, retryable: retryable(reason) }, { seed: claimed.attemptId, at: new Date(failed.at) });
        }
        return 'failed';
      }
      case 'auth': {
        // The network refused our sign-in before writing anything. The post waits for the person to reconnect.
        const reason = (more.problem ?? 'needs_reconnecting') as Problem;
        const [held] = await db
          .update(posts)
          .set({ status: 'on_hold', problem: reason, lastError: error })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ id: posts.id, at: sql<Date>`now()` });
        if (held) {
          report = () =>
            sendEvent(deps.db, claimed.post.accountId, 'post_on_hold', { post_id: postId, network: countedNetwork(claimed.post.network), reason }, { seed: claimed.attemptId, at: new Date(held.at) });
        }
        return 'on_hold';
      }
      case 'limited': {
        // The network asked us to wait, before writing anything: the post is scheduled for the time it named.
        const retryAt = more.retryAt ?? new Date(Date.now() + 15 * 60_000);
        const [back] = await db
          .update(posts)
          .set({ status: 'scheduled', notBefore: retryAt, problem: 'limited', lastError: error })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ notBefore: posts.notBefore, lane: publishLane });
        if (canRetry && back?.notBefore) await deps.queue.schedulePublish(postId, back.lane, back.notBefore, executor);
        return 'limited';
      }
      case 'held_by_builtiz': {
        // Builtiz's own account at the network cannot post (X out of credit), answered before anything was written.
        // Not the person's problem: the post stays scheduled, says it waits on the network, and is tried again at
        // `retryAt`. Nothing requeues it when the hold ends: a post that goes out there ends the hold, and each
        // waiting post goes at its own `retryAt`. The engine (network-router.ts) told the owner.
        const retryAt = more.retryAt ?? new Date(Date.now() + 60 * 60_000);
        const [back] = await db
          .update(posts)
          .set({ status: 'scheduled', notBefore: retryAt, problem: 'held_by_builtiz', lastError: error })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ notBefore: posts.notBefore, lane: publishLane });
        if (canRetry && back?.notBefore) await deps.queue.schedulePublish(postId, back.lane, back.notBefore, executor);
        return 'held';
      }
      case 'unknown': {
        const [moved] = await db
          .update(posts)
          .set({ status: 'unconfirmed', problem: more.problem ?? null, lastError: error, requeuedAt: sql`now()`, ...(more.postKey ? { postKey: more.postKey } : {}) })
          .where(and(eq(posts.id, postId), eq(posts.status, 'publishing')))
          .returning({ id: posts.id, at: posts.requeuedAt });
        // A post waiting for the person (`unclear`) was just read, or cannot be: no check is queued to read it again.
        if (moved && more.problem !== 'unclear') await deps.queue.scheduleCheck(postId, new Date(Date.now() + CHECK_DELAY_MS), executor);
        if (moved) {
          report = () =>
            sendEvent(deps.db, claimed.post.accountId, 'post_unconfirmed', { post_id: postId, network: countedNetwork(claimed.post.network) }, { seed: claimed.attemptId, at: moved.at ?? new Date() });
        }
        return 'unconfirmed';
      }
    }
  });
  afterCommit(report);
  return result;
}

/** The outcome is known; only the database is in the way. Keep trying for 9 minutes. */
export async function recordWithRetry<T>(write: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + RECORD_DEADLINE_MS;
  for (let wait = 1_000; ; wait = Math.min(wait * 2, 30_000)) {
    try {
      return await write();
    } catch (error) {
      if (Date.now() + wait > deadline) throw error;
      console.error(publishRecordRetryLine(wait / 1000));
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/**
 * Settles an unconfirmed post by reading the network. Found: posted. Absent: failed, or on hold for the person when
 * the post came back in a restore from a backup.
 * A read error throws, so the queue retries with growing waits.
 * `includeFailed` lets a later confirmation override a failed status (the read before Schedule again,
 * read-before-new-post.ts); a failed post the network clearly does not have answers `absent`, and stays failed.
 * A post waiting for the person (`unclear`) is theirs to settle: never read, and never failed by a read begun before.
 * `found_after_change`: the network has the post, and its row was changed meanwhile so that it could not be marked.
 * `resumed`: the post's upload in parts (YouTube) waits for the rest of its file, and nothing else can finish it, so
 * the post goes back to the queue, and its next try sends only the rest into that same upload. After
 * `MAX_RESUMES` tries the post fails instead: the file keeps stopping partway.
 */
export async function checkPost(
  deps: PublisherDeps,
  postId: string,
  options: { includeFailed?: boolean; includeCanceled?: boolean; signal?: AbortSignal } = {},
): Promise<'posted' | 'failed' | 'on_hold' | 'skipped' | 'absent' | 'found_after_change' | 'pending' | 'resumed'> {
  options.signal?.throwIfAborted();
  const allowed: PostStatus[] = ['unconfirmed'];
  if (options.includeFailed) allowed.push('failed');
  if (options.includeCanceled) allowed.push('canceled');
  const [post] = await deps.db.select().from(posts).where(eq(posts.id, postId));
  if (!post || !allowed.includes(post.status) || !deps.network.findPost) return 'skipped';
  // A post waiting for the person is theirs to settle: a read here could use a narrower window than the one that
  // left it in doubt (a duplicate looked for over a day) and call words that are up "absent".
  if (post.problem === 'unclear') return 'skipped';
  options.signal?.throwIfAborted();
  const found = await deps.network.findPost(post);
  // A queue expiry may start a fresh check while this network read is still returning. The expired run must not
  // settle the row after its replacement has begun.
  options.signal?.throwIfAborted();
  // A network that cannot say (LinkedIn) leaves the post Checking: only an exact answer, or the person, may settle
  // it. It is marked `unclear` at once, since waiting would learn nothing, so the person is asked to look.
  if (found === 'cannot_check') {
    await deps.db.update(posts).set({ problem: 'unclear' }).where(and(eq(posts.id, postId), eq(posts.status, 'unconfirmed')));
    return 'skipped';
  }
  // The network took the post and is still finishing it (TikTok): it stays Checking, read again soon by its own check,
  // not the hourly sweep, since the network said it takes minutes. Marked as just read, so the sweep leaves it be.
  if (found === 'pending') {
    if (post.status !== 'unconfirmed') return 'pending';
    await inTransaction(deps.db, async ({ db, executor }) => {
      const [waiting] = await db
        .update(posts)
        .set({ requeuedAt: sql`now()` })
        .where(and(eq(posts.id, postId), eq(posts.status, 'unconfirmed'), sql`${posts.problem} is distinct from 'unclear'`))
        .returning({ id: posts.id });
      if (waiting) await deps.queue.scheduleCheck(postId, new Date(Date.now() + processingWait(await lastTry(db, postId))), executor);
    });
    return 'pending';
  }
  // The network says it took the post and then posted nothing, and why: failed with its reason.
  if (typeof found === 'object' && 'failed' in found) {
    if (post.status !== 'unconfirmed') return 'absent';
    const failed = await deps.db
      .update(posts)
      .set({ status: 'failed', problem: found.failed, lastError: found.detail.slice(0, 500) })
      .where(and(eq(posts.id, postId), eq(posts.status, 'unconfirmed'), sql`${posts.problem} is distinct from 'unclear'`))
      .returning({ id: posts.id, at: sql<Date>`now()` });
    if (failed[0]) {
      sendEvent(deps.db, post.accountId, 'post_failed', { post_id: postId, network: countedNetwork(post.network), reason: found.failed, retryable: retryable(found.failed) }, { seed: `check:${postId}`, at: new Date(failed[0].at) });
    }
    return failed.length > 0 ? 'failed' : 'skipped';
  }
  if (found === 'resume') {
    // A failed post read again: the network has no post of it.
    if (post.status !== 'unconfirmed') return 'absent';
    // A post back from a restore is the person's to send on, as when it is not found.
    const held = await holdAfterRestore(deps, post);
    if (held) return held;
    const unsettled = and(eq(posts.id, postId), eq(posts.status, 'unconfirmed'), sql`${posts.problem} is distinct from 'unclear'`);
    if (post.attempts >= MAX_RESUMES) {
      const failed = await deps.db
        .update(posts)
        .set({ status: 'failed', problem: 'network_unreachable', uploadSessionUrl: null, lastError: 'The video stopped partway on every try.' })
        .where(unsettled)
        .returning({ id: posts.id, at: sql<Date>`now()` });
      if (failed[0]) sendEvent(deps.db, post.accountId, 'post_failed', { post_id: postId, network: countedNetwork(post.network), reason: 'network_unreachable', retryable: true }, { seed: `check:${postId}`, at: new Date(failed[0].at) });
      return failed.length > 0 ? 'failed' : 'skipped';
    }
    return inTransaction(deps.db, async ({ db, executor }) => {
      const canRetry = await mayPublish(db, post.accountId);
      const [back] = await db.update(posts).set({ status: 'scheduled', notBefore: sql`now()` }).where(unsettled).returning({ notBefore: posts.notBefore, lane: publishLane });
      if (!back?.notBefore) return 'skipped' as const;
      // The upload says it still waits for bytes, so no earlier try made a video: one upload per post, opened before
      // its first byte. Those tries are settled as not sent, so a try that has to open a new upload (Update post, a
      // move to another channel, an upload that ended) is not stopped by a read for a video that cannot exist.
      await db
        .update(publishAttempts)
        .set({ outcome: 'not_sent' })
        .where(and(eq(publishAttempts.postId, postId), sql`${publishAttempts.armedAt} is not null`, or(isNull(publishAttempts.outcome), eq(publishAttempts.outcome, 'unknown'))));
      if (canRetry) await deps.queue.schedulePublish(postId, back.lane, back.notBefore, executor);
      return 'resumed' as const;
    });
  }
  if (found !== 'absent') {
    // No address (a TikTok account whose name TikTok never gave): no link, rather than an empty one.
    const where = found === 'found' ? {} : { externalId: found.externalId, url: found.url || null, ...(found.text !== undefined ? { text: found.text } : {}) };
    const [posted] = await deps.db
      .update(posts)
      .set({ status: 'posted', postedAt: sql`coalesce(${posts.postedAt}, now())`, problem: null, lastError: null, uploadSessionUrl: null, ...where })
      .where(and(eq(posts.id, postId), inArray(posts.status, allowed)))
      .returning({ postedAt: posts.postedAt });
    if (posted?.postedAt) afterCommit(() => reportPosted(deps.db, post, posted.postedAt!, `check:${postId}`));
    if (posted) return 'posted';
    // The network has the post, and this check marked nothing: the row changed while the network was read (another
    // press set it aside or moved it to drafts, or another check settled it). Only a row that is Posted now answers
    // "posted"; any other is said as it is, so no caller goes on as if this post were settled (review, 13 Dec).
    const [now] = await deps.db.select({ status: posts.status }).from(posts).where(eq(posts.id, postId));
    return now?.status === 'posted' ? 'posted' : 'found_after_change';
  }
  // A failed post read again (`includeFailed`): the network answered, and the post is not there. Nothing changes.
  if (post.status !== 'unconfirmed') return 'absent';
  // A post the settle step of a restore sent to be checked (restore-settle.ts): "absent" is what the network says of
  // the copy's words, key and social account, and the person may have changed any of them after the backup, or moved
  // the post to drafts. So it is neither failed nor sent again: it waits on hold, and the person says what happens.
  // Only for the restore's own check: once a try has gone out since, an absent answer means what it always does.
  // Never a post on Builtiz's test network (no social account): it has no line or button for a pause.
  const held = await holdAfterRestore(deps, post);
  if (held) return held;
  const failed = await deps.db
    .update(posts)
    .set({ status: 'failed', problem: 'not_found_after_check', lastError: 'The network has no record of this post.' })
    // Also in the write: a post handed to the person meanwhile is theirs, never failed by a read begun before.
    .where(and(eq(posts.id, postId), eq(posts.status, 'unconfirmed'), sql`${posts.problem} is distinct from 'unclear'`))
    .returning({ id: posts.id, at: sql<Date>`now()` });
  if (failed[0]) {
    sendEvent(deps.db, post.accountId, 'post_failed', { post_id: postId, network: countedNetwork(post.network), reason: 'not_found_after_check', retryable: true }, { seed: `check:${postId}`, at: new Date(failed[0].at) });
  }
  return failed.length > 0 ? 'failed' : 'skipped';
}

/**
 * How long a post the network is still finishing waits for its next read, by how long ago it went: TikTok says most
 * posts are through moderation in a minute and some take hours. Its status read allows 30 a minute per person.
 */
export function processingWait(sentAt: Date | null, now = Date.now()): number {
  const age = sentAt ? now - sentAt.getTime() : 0;
  if (age < 5 * 60_000) return 30_000;
  if (age < 60 * 60_000) return 2 * 60_000;
  return 15 * 60_000;
}

/** When the last try of a post went to the network, or null when none did. */
async function lastTry(db: Database | TxDatabase, postId: string): Promise<Date | null> {
  const [row] = await db.select({ at: sql<Date | null>`max(${publishAttempts.armedAt})` }).from(publishAttempts).where(eq(publishAttempts.postId, postId));
  return row?.at ? new Date(row.at) : null;
}

/**
 * A post the settle step of a restore sent to be checked, and that is not on the network as the copy knew it: held
 * for the person (`posting_paused`), since they may have changed its words, key or account after the backup. Only
 * when no try went out since the restore. Answers 'on_hold' when it held the post, null when it does not apply.
 */
async function holdAfterRestore(deps: PublisherDeps, post: Post): Promise<'on_hold' | null> {
  if (!post.restoredAt || !post.socialAccountId) return null;
  const held = await deps.db
    .update(posts)
    .set({ status: 'on_hold', problem: 'posting_paused', notBefore: null, lastError: 'Not found on the network after a restore from a backup.' })
    .where(
      and(
        eq(posts.id, post.id),
        eq(posts.status, 'unconfirmed'),
        sql`${posts.problem} is distinct from 'unclear'`,
        // The mark is kept to the millisecond and a try's time to the microsecond: a try armed in the mark's own
        // millisecond was before the restore, so "since" starts a millisecond after it.
        sql`not exists (select 1 from ${publishAttempts} where ${publishAttempts.postId} = ${posts.id} and ${publishAttempts.armedAt} > ${posts.restoredAt} + interval '1 millisecond')`,
      ),
    )
    .returning({ id: posts.id, at: sql<Date>`now()` });
  if (held[0]) {
    sendEvent(deps.db, post.accountId, 'post_on_hold', { post_id: post.id, network: countedNetwork(post.network), reason: 'posting_paused' }, { seed: `restore:${post.id}`, at: new Date(held[0].at) });
    return 'on_hold';
  }
  return null;
}
