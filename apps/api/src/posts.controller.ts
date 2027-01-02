import { RULES } from '@builtiz/connectors/rules';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isMissedHold, POST_PROBLEMS, POST_VIEWS, RANGE_LATEST_DAYS, SOCIAL_NETWORKS, type SocialNetwork, type AccountSettings, type ScheduleCheckAnswer, type MovedPostToDrafts, type MovedToDrafts, type Post as ApiPost, type Scheduled, type ReviewedDestination, type RetryReview, type PostProblem, type PostNetwork, type UpdatedPosts, type PostCounts, type PostEngagement, type PostPage, type PostRange, type PostView } from '@builtiz/contracts';
import { accounts, inTransaction, posts, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, isNull } from 'drizzle-orm';
import { currentAccount } from './account.js';
import { readEngagement } from './assistant-insights-engagement.js';
import { placeChecker, refusalSentence, type CheckPlace } from './networks/schedule-checks.js';
import { READ_FIRST_MS, readBeforeNewPost, type ReadFirst } from './read-before-new-post.js';
import { settleAfterChange } from './billing/billing-job.js';
import { reportError } from './error-reports.js';
import { planMonth, type PlanInForce } from './billing/plans.js';
import { cityTime, dayTime } from './city-time.js';
import type { Networks } from './networks/social-accounts.js';
import { deletionRefusal } from './deletion-hold.js';
import { MOVE_TO_DRAFTS_UNCERTAIN, cancel, cancelDraft, changeSocialAccount, changeTime, checkPlaces, checkingPostRefusal, countPosts, decodeCursor, listDeliveries, listPosts, listPostsBetween, postAsPlanned, readPost, restore, withPlanUntil, schedule, scheduleRefusal, settle, updateDraftPosts, updateText } from './posts.js';
import { TOO_MANY_REQUESTS } from './request-limit.js';
import { DB, NETWORKS, QUEUE } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A 90-day local period can cross the change out of daylight saving time.
const DELIVERY_RANGE_MAX_MS = 91 * 86_400_000;
const validReview = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const REVIEW_CHANGED = 'Reload the post and check its social account before approving it again. Nothing new was scheduled.';
const REVISION_MAX = 2_147_483_647;
/** A date and time with its offset or `Z`, as JSON writes it. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

const POSTING_NOW = 'Builtiz is posting this now. Nothing was changed.';
const TOO_LATE_EDIT = 'The earlier text was posted. Your changes were not.';

function postNotFound(): NotFoundException {
  return new NotFoundException("Builtiz couldn't find this post. It may have been moved to drafts.");
}

function fields(body: unknown, nothing: string): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequestException(nothing);
  return body as Record<string, unknown>;
}

function readTime(value: unknown, nothing: string, field = 'publishAt'): Date {
  if (typeof value !== 'string' || !ISO_TIME.test(value) || Number.isNaN(Date.parse(value))) {
    throw new BadRequestException(`Builtiz couldn't read the time. ${nothing} Send \`${field}\` as a date and time, like \`2026-12-01T09:05:00-08:00\`.`);
  }
  return new Date(value);
}

function deliveryBoundary(value: unknown): Date | null {
  if (typeof value !== 'string' || !ISO_TIME.test(value)) return null;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return null;

  // Date accepts some impossible dates by rolling into the following month.
  const day = value.slice(0, 10);
  return new Date(day).toISOString().startsWith(day) ? time : null;
}

/** The social account a call names, when it names one. */
function readSocialAccount(value: unknown, nothing: string, field = 'socialAccountId'): string | null | undefined {
  if (value === undefined) return undefined;
  // `null` names the test network, on purpose.
  if (value === null) return null;
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new BadRequestException(`Builtiz couldn't read which social account you mean. ${nothing} Send \`${field}\` as the id of one of your social accounts.`);
  }
  return value.toLowerCase();
}

/** Where Schedule sends a draft: `socialAccountIds`, or one `socialAccountId` (`null`: the test network), or neither. */
function readSocialAccounts(input: Record<string, unknown>, nothing: string): string[] | null | undefined {
  if (input.socialAccountIds !== undefined && input.socialAccountId !== undefined) {
    throw new BadRequestException(`Builtiz couldn't tell where to post. ${nothing} Send \`socialAccountIds\` or \`socialAccountId\`, not both.`);
  }
  if (input.socialAccountIds !== undefined) {
    const ids = input.socialAccountIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50 || !ids.every((value) => typeof value === 'string' && UUID.test(value))) {
      throw new BadRequestException(`Builtiz couldn't read which social accounts you mean. ${nothing} Send \`socialAccountIds\` as a list of your social accounts' ids.`);
    }
    return (ids as string[]).map((value) => value.toLowerCase());
  }
  const one = readSocialAccount(input.socialAccountId, nothing);
  return one === undefined ? undefined : one === null ? null : [one];
}

function readRevision(value: unknown, nothing: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > REVISION_MAX) {
    throw new BadRequestException(`The request did not say which save of the draft it means. ${nothing} Send \`revision\` as the number from your last read.`);
  }
  return value;
}

function readRetryReview(value: unknown, nothing: string): RetryReview {
  const invalid = `Builtiz couldn't read which post you checked. ${nothing} Refresh the page and check the post before trying again.`;
  const review = fields(value, invalid);
  const socialAccountId = readSocialAccount(review.socialAccountId, nothing);
  if (typeof review.postId !== 'string' || !UUID.test(review.postId) || socialAccountId === undefined ||
      !(review.network === 'test' || SOCIAL_NETWORKS.some(network => network === review.network)) ||
      !(review.state === 'failed' || review.state === 'on_hold') ||
      !(review.problem === null || POST_PROBLEMS.some(problem => problem === review.problem))) {
    throw new BadRequestException(invalid);
  }
  return {
    postId: review.postId.toLowerCase(), socialAccountId, network: review.network as PostNetwork,
    state: review.state, problem: review.problem as PostProblem | null,
    publishAt: readTime(review.publishAt, nothing, 'retryReview.publishAt').toISOString(),
  };
}

const REVIEW_AGAIN = 'The post was not changed. Refresh the page and check which accounts will get the post before updating it.';

function readUpdate(body: unknown, nothing: string, reviewTime?: (postId: string, pair: Record<string, unknown>) => void): { revision: number; reviewed: ReviewedDestination[] } {
  const input = fields(body, `The request had no draft in it. ${nothing} Send \`revision\` and \`reviewed\` as a JSON object.`);
  const revision = readRevision(input.revision, nothing);
  // Older pages send only a revision. Compare an empty review under lock so a missing or unowned post still gives 404.
  if (input.reviewed === undefined) return { revision, reviewed: [] };
  const invalid = `Builtiz couldn't read which accounts you checked. ${nothing} Send \`reviewed\` with a post ID and social account ID for each post, once each.`;
  if (!Array.isArray(input.reviewed) || input.reviewed.length === 0) throw new BadRequestException(invalid);
  // A draft can have only one live post per account, including the test network.
  const seenPosts = new Set<string>();
  const seenAccounts = new Set<string | null>();
  const reviewed = input.reviewed.map((value: unknown) => {
    const pair = fields(value, invalid);
    if (typeof pair.postId !== 'string' || !UUID.test(pair.postId)) throw new BadRequestException(invalid);
    const postId = pair.postId.toLowerCase();
    const socialAccountId = readSocialAccount(pair.socialAccountId, nothing);
    if (socialAccountId === undefined || seenPosts.has(postId) || seenAccounts.has(socialAccountId)) throw new BadRequestException(invalid);
    reviewTime?.(postId, pair);
    seenPosts.add(postId);
    seenAccounts.add(socialAccountId);
    return { postId, socialAccountId };
  });
  return { revision, reviewed };
}

/**
 * A post held for a plan, said by the plan in force now, with the day its plan month ends in the person's zone (each
 * person's own month, 11 Dec 2026). With X on the plan, its month was full: the day it starts again is offered. On a
 * plan with no X (or none known), Schedule again and a reconnect of X are refused by the same plan, so what always
 * works is said.
 */
export function planHoldRefusal(post: Pick<ApiPost, 'network' | 'publishAt'>, plan: PlanInForce | null | undefined, now = Date.now(), timeZone: string | null = null): string {
  const at = new Date(post.publishAt);
  const end = plan ? planMonth(plan, at).next : null;
  const until = end ? cityTime(end, timeZone, new Date(now)) : '';
  // Off X and still ahead: held when the plan ended, past Free's posts a month (decided 11 Dec 2026). Its time has not come.
  // Still ahead of its time: nothing has happened to it yet, so nothing is said to be posted or not. As its pane says
  // it (the web app's `postLine`): what the plan does not cover, and Change time where a time would be covered.
  const ahead = at.getTime() > now;
  if (plan && post.network !== 'x' && plan.limits.postsPerMonth !== null && ahead) {
    return `Free covers ${plan.limits.postsPerMonth} posts a month on networks other than X. It does not cover this post in the month ending ${until}. Nothing was changed. Change its time, move it to drafts, or choose a plan.`;
  }
  if (plan && end && post.network === 'x' && plan.limits.xPostsPerMonth > 0) {
    if (ahead) return `Your plan does not cover this X post in the month ending ${until}. Nothing was changed. Change its time to ${dayTime(end, timeZone, new Date(now))} or later, or move it to drafts.`;
    // Its month is over: the month running now has its own count, so no day that has passed is offered.
    if (end.getTime() <= now) return 'Your plan did not cover this X post at its time. Nothing was posted. Schedule it again, or move it to drafts.';
    return `Your plan did not cover this X post in the month ending ${until}. Nothing was posted. Schedule it for ${dayTime(end, timeZone, new Date(now))} or later, or move it to drafts.`;
  }
  // A plan with no X, or none known: Schedule again is refused by the same plan, so what always works is said.
  // "Choose a plan" only on Free, where a plan would cover it; with no plan known, only what always works.
  const step = plan?.name === 'free' ? 'Move it to drafts, or choose a plan.' : 'Move it to drafts.';
  if (ahead) return `Your plan does not cover this post. Nothing was changed. ${step}`;
  return `Your plan did not cover this post at its time. Nothing was posted. ${step}`;
}

/** A post that is posting, checking or posted can no longer change. A failed one is moved to drafts instead. */
function tooLate(post: ApiPost, edit = false): ConflictException {
  // A missing post can still appear after the person or the network checked for it.
  if (post.state === 'failed' && (post.problem === 'not_on_network' || post.problem === 'not_found_after_check')) {
    return new ConflictException('This post may still appear. Nothing was changed. Check the social account before trying again.');
  }
  if (post.state === 'failed') return new ConflictException('This post failed. Nothing was posted. Schedule it again to send it.');
  // Paused after a restore: a reconnect does not send it, and it may be on its network, so never "Nothing was posted".
  if (post.state === 'on_hold' && post.problem === 'posting_paused') return new ConflictException('Builtiz paused posting for this post. Nothing was changed. Open it to post it as planned, or schedule it again.');
  if (post.state === 'on_hold') return new ConflictException('This post is on hold. Nothing was posted. Reconnect its social account, or schedule it again.');
  if (edit && post.state === 'posted') return new ConflictException(TOO_LATE_EDIT);
  if (post.state === 'posted') return new ConflictException('This post was posted. Nothing was changed.');
  if (post.state === 'checking') return new ConflictException(checkingPostRefusal(post.problem));
  return new ConflictException(POSTING_NOW);
}

/**
 * Reads `consent`: the networks whose declaration the Schedule dialog showed before the press (TikTok's). Only the
 * composer's dialog sends it.
 */
function readConsent(value: unknown, nothing: string): SocialNetwork[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > SOCIAL_NETWORKS.length || !value.every((one) => typeof one === 'string' && (SOCIAL_NETWORKS as readonly string[]).includes(one))) {
    throw new BadRequestException(`Builtiz couldn't read \`consent\`. ${nothing} Send it as a list of networks, like \`["tiktok"]\`.`);
  }
  return value as SocialNetwork[];
}

@Controller()
export class PostsController {
  /** A network's own count before Schedule (X's allowance and daily cap). */
  private readonly check: CheckPlace;
  private readonly readFirst: ReadFirst;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(NETWORKS) private readonly networks: Networks,
  ) {
    this.check = placeChecker(networks);
    this.readFirst = readBeforeNewPost(networks, READ_FIRST_MS, 'person', queue);
  }

  /** The change is saved: the plan covers the month's earliest posts again (`settleAfterChange`). Never fails the request. */
  private freed(request: object): Promise<string[]> {
    return settleAfterChange({ db: this.db, queue: this.queue, billing: this.networks.billing }, currentAccount(request));
  }

  /**
   * After `freed`: the account's other posts its settle changed (put on hold for the plan, or sent back to waiting),
   * as they stand now, for the answer's `alsoChanged`. Nothing when there are none, so the field is left out.
   */
  private async also(request: object, but?: string): Promise<{ alsoChanged?: ApiPost[] }> {
    const ids = (await this.freed(request)).filter((id) => id !== but);
    if (ids.length === 0 || !this.networks.billing) return {};
    const account = currentAccount(request);
    try {
      // One moved to drafts or deleted since the settle is left out.
      const read = (await Promise.all(ids.map((id) => readPost(this.db, account, id)))).filter((post): post is ApiPost => post !== undefined && post !== null);
      const alsoChanged = await withPlanUntil(this.db, this.networks.billing, account, read);
      return alsoChanged.length > 0 ? { alsoChanged } : {};
    } catch (error) {
      // The change is saved: a read that failed after it never turns the answer into a failure.
      reportError(error, { where: 'api', route: 'posts' });
      return {};
    }
  }

  /**
   * The changed post as it stands after `freed`: the settle may have left this very post waiting for the plan, or
   * sent it back to waiting, and the answer says which, with the day its plan month ends.
   */
  private async settled(request: object, post: ApiPost): Promise<ApiPost> {
    const also = await this.also(request, post.id);
    if (!this.networks.billing) return post;
    const account = currentAccount(request);
    try {
      const now = (await readPost(this.db, account, post.id)) ?? post;
      const [shown] = await withPlanUntil(this.db, this.networks.billing, account, [now]);
      return { ...(shown ?? now), ...also };
    } catch (error) {
      // The change is saved: a read that failed after it never turns the answer into a failure.
      reportError(error, { where: 'api', route: 'posts' });
      return { ...post, ...also };
    }
  }

  /** `tooLate`, with a post held for a plan said by the person's plan in force (billing on). */
  private async late(request: object, post: ApiPost, edit = false): Promise<ConflictException> {
    if (post.state === 'on_hold' && post.problem === 'needs_plan') {
      const account = currentAccount(request);
      const plan = this.networks.billing ? await this.networks.billing.planOf(this.db, account) : null;
      const [row] = await this.db.select({ timeZone: accounts.timeZone }).from(accounts).where(eq(accounts.id, account));
      return new ConflictException(planHoldRefusal(post, plan, Date.now(), row?.timeZone ?? null));
    }
    return tooLate(post, edit);
  }

  /**
   * Before Schedule: whether each chosen account of a network that counts its posts (X) can take this one, with
   * the words the person sees now (they may not be saved yet). Changes nothing; Schedule asks again itself.
   */
  @Post('drafts/:id/schedule-check')
  @HttpCode(200)
  async scheduleCheck(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ScheduleCheckAnswer> {
    const nothing = 'Nothing was changed.';
    const input = fields(body, `Builtiz couldn't read the social accounts to check. ${nothing} Send \`places\` as a list of \`socialAccountId\` and \`text\`.`);
    const list = input.places;
    if (!Array.isArray(list) || list.length > 20) throw new BadRequestException(`Builtiz couldn't read the social accounts to check. ${nothing} Send \`places\` as a list of at most 20.`);
    const places = list.map((place: unknown) => {
      const one = typeof place === 'object' && place !== null ? (place as Record<string, unknown>) : {};
      if (typeof one.socialAccountId !== 'string' || !UUID.test(one.socialAccountId) || typeof one.text !== 'string' || one.text.length > 10_000) {
        throw new BadRequestException(`Builtiz couldn't read one of the social accounts to check. ${nothing} Send each as \`socialAccountId\` and \`text\`.`);
      }
      // The images the screen shows going there (X counts a post with images as one with a link). Left out: the draft's saved ones.
      if (one.imageCount !== undefined && (!Number.isInteger(one.imageCount) || (one.imageCount as number) < 0 || (one.imageCount as number) > 20)) {
        throw new BadRequestException(`Builtiz couldn't read one of the social accounts to check. ${nothing} Send \`imageCount\` as a whole number from 0 to 20.`);
      }
      return { socialAccountId: one.socialAccountId.toLowerCase(), text: one.text, ...(typeof one.imageCount === 'number' ? { imageCount: one.imageCount } : {}) };
    });
    const publishAt = input.publishAt === undefined || input.publishAt === null ? new Date() : readTime(input.publishAt, nothing);
    if (!UUID.test(id)) throw new NotFoundException("Builtiz couldn't find this draft. It may have been deleted.");
    const result = await checkPlaces(this.db, currentAccount(request), id.toLowerCase(), places, publishAt, this.check);
    if (result.kind === 'not_found') throw new NotFoundException("Builtiz couldn't find this draft. It may have been deleted.");
    return { places: result.places };
  }

  /** A batch press names the original held post. Never fall back to ordinary Schedule. */
  @Post('drafts/:id/recover-missed')
  async recoverMissed(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Scheduled> {
    const nothing = 'Nothing was scheduled for this post.';
    const invalid = `Builtiz couldn't tell which post missed its time. ${nothing} Refresh the page and check your posts.`;
    const input = fields(body, invalid);
    const allowed = ['revision', 'publishAt', 'socialAccountId', 'heldPostId', 'heldPublishAt', 'heldProblem'];
    if (Object.keys(input).some((key) => !allowed.includes(key))) throw new BadRequestException(invalid);
    const socialAccountId = readSocialAccount(input.socialAccountId, nothing);
    if (!socialAccountId || typeof input.heldPostId !== 'string' || !UUID.test(input.heldPostId) || !isMissedHold(input.heldProblem)) {
      throw new BadRequestException(invalid);
    }
    if (!UUID.test(id)) throw new NotFoundException(scheduleRefusal({ kind: 'not_found' }, nothing));
    const result = await schedule(this.db, this.queue, currentAccount(request), id.toLowerCase(), {
      revision: readRevision(input.revision, nothing),
      publishAt: readTime(input.publishAt, nothing),
      socialAccountIds: [socialAccountId],
      missed: { id: input.heldPostId.toLowerCase(), publishAt: readTime(input.heldPublishAt, nothing, 'heldPublishAt'), problem: input.heldProblem },
    }, this.check);
    if (result.kind === 'created') return this.scheduled(request, result);
    if (result.kind === 'refused') throw new BadRequestException(scheduleRefusal(result, nothing));
    throw new ConflictException({ code: 'missed_post_changed', message: 'This post changed. Refresh the page and check your posts before choosing a new time.' });
  }

  /** A general confirmation must name all failed deliveries it reviewed. Older servers refuse this route. */
  @Post('drafts/:id/schedule-reviewed')
  async scheduleReviewed(
    @Headers('x-builtiz-fetch-mode') browser: string | undefined,
    @Req() request: object,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ): Promise<Scheduled> {
    return this.schedule(browser, request, id, body, response, true);
  }

  /** A row retry must name the delivery reviewed. Older servers cannot accept this route. */
  @Post('drafts/:id/retry-reviewed')
  async retryReviewed(
    @Headers('x-builtiz-fetch-mode') browser: string | undefined,
    @Req() request: object,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ): Promise<Scheduled> {
    const input = fields(body, 'Nothing was scheduled.');
    if (input.retryReview === undefined) throw new BadRequestException('Check the post before trying again. Nothing was scheduled.');
    return this.schedule(browser, request, id, input, response);
  }

  /**
   * Schedule: the approval of a draft, on the social accounts in `socialAccountIds` (or one, `socialAccountId`;
   * `null` names the test network). Answers every live post of the draft: 201 when one was written, 200 when
   * each chosen account already had its post, so a request sent twice makes one post per account.
   */
  @Post('drafts/:id/schedule')
  async schedule(
    @Headers('x-builtiz-fetch-mode') browser: string | undefined,
    @Req() request: object,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
    generalReviewed = false,
  ): Promise<Scheduled> {
    const input = fields(body, 'The request had no time in it. Nothing was scheduled. Send `revision` and `publishAt` as a JSON object.');
    // Post now is answered in its own words: the person pressed "Post now", not "Schedule".
    const nothing = input.now === true ? 'Nothing was posted.' : 'Nothing was scheduled.';
    const revision = readRevision(input.revision, nothing);
    if (input.now !== undefined && input.publishAt !== undefined) {
      throw new BadRequestException(`Builtiz can post now or at a time. ${nothing} Send \`publishAt\` or \`now\`, not both.`);
    }
    if (input.now !== undefined && input.now !== true) {
      throw new BadRequestException(`Builtiz couldn't read the time. ${nothing} Send \`now\` as \`true\` to post now, or send \`publishAt\`.`);
    }
    const publishAt = input.now === true ? ('now' as const) : readTime(input.publishAt, nothing);
    const socialAccountIds = readSocialAccounts(input, nothing);
    // Older web tabs used this shape only for missed posts. The proxy always sets the
    // browser header. Deliberate editor retries send a list, even for one real account.
    if (browser !== undefined && input.socialAccountId != null && publishAt !== 'now') {
      throw new ConflictException({ code: 'missed_post_changed', message: 'Refresh the page to give missed posts new times.' });
    }
    const consent = readConsent(input.consent, nothing);
    const retryReview = input.retryReview === undefined ? undefined : readRetryReview(input.retryReview, nothing);
    let failedReviews: RetryReview[] | undefined;
    if (generalReviewed) {
      const invalid = `Builtiz couldn't read which failed posts you checked. ${nothing} Refresh the page and check the post before trying again.`;
      if (retryReview || !Array.isArray(input.failedReviews) || input.failedReviews.length > 50) throw new BadRequestException(invalid);
      failedReviews = input.failedReviews.map(value => readRetryReview(value, nothing));
      if (failedReviews.some(review => review.state !== 'failed' || (review.socialAccountId === null) !== (review.network === 'test')) ||
          new Set(failedReviews.map(review => review.postId)).size !== failedReviews.length ||
          new Set(failedReviews.map(review => review.socialAccountId)).size !== failedReviews.length) throw new BadRequestException(invalid);
    } else if (input.failedReviews !== undefined) {
      throw new BadRequestException('Refresh the page and check the post before trying again.');
    }
    const reviews = input.restoreReviews;
    if (reviews !== undefined && (!Array.isArray(reviews) || reviews.length > 50 || !reviews.every(validReview) || new Set(reviews).size !== reviews.length)) {
      throw new BadRequestException(REVIEW_CHANGED);
    }
    if (!UUID.test(id)) throw new NotFoundException(scheduleRefusal({ kind: 'not_found' }, nothing));
    const result = await schedule(this.db, this.queue, currentAccount(request), id.toLowerCase(), { revision, publishAt, requireFailedReview: browser !== undefined || generalReviewed, ...(failedReviews !== undefined ? { failedReviews } : {}), ...(retryReview ? { retryReview } : {}), ...(reviews !== undefined ? { restoreReviews: reviews } : {}), ...(socialAccountIds !== undefined ? { socialAccountIds } : {}), ...(consent ? { consent } : {}) }, this.check, undefined, this.readFirst);
    switch (result.kind) {
      case 'created': {
        const answer = await this.scheduled(request, result);
        // Read after commit: concurrent first presses cannot both see only their own writes.
        // Canceled rows count too, so Undo and reschedule cannot repeat the celebration.
        if (publishAt !== 'now' && result.leftOut.length === 0 && result.written.length > 0 &&
            answer.posts.length === result.written.length && answer.posts.every(post => post.state === 'scheduled')) {
          try {
            const history = await this.db.select({ id: posts.id, status: posts.status }).from(posts)
              .where(eq(posts.accountId, currentAccount(request))).limit(result.written.length + 1);
            if (history.length === result.written.length && history.every(post =>
              post.status === 'scheduled' && result.written.includes(post.id))) {
              answer.firstSchedule = true;
            }
          } catch (error) {
            // The schedule succeeded. An unavailable optional milestone does not change that answer.
            reportError(error, { where: 'api', route: 'posts' });
          }
        }
        return answer;
      }
      case 'existing':
        response.status(200);
        return { posts: result.posts, leftOut: result.leftOut ?? [] };
      case 'not_found':
        throw new NotFoundException(scheduleRefusal(result, nothing));
      case 'changed_elsewhere':
      case 'not_yet':
        throw new ConflictException(scheduleRefusal(result, nothing));
      case 'refused':
        throw new BadRequestException(scheduleRefusal(result, nothing));
    }
  }

  private async scheduled(request: object, result: Pick<Scheduled, 'posts' | 'leftOut'>): Promise<Scheduled> {
    // Schedule again at a time in another plan month frees the place the replaced post had, and one moved behind
    // a post held for the plan may now be the one that waits: its posts are answered as they stand after the settle.
    // The rest of what the settle changed is `alsoChanged`.
    const now = new Map(((await this.also(request)).alsoChanged ?? []).map((post) => [post.id, post]));
    const own = new Set(result.posts.map((post) => post.id));
    const others = [...now.values()].filter((post) => !own.has(post.id));
    return { posts: result.posts.map((post) => now.get(post.id) ?? post), leftOut: result.leftOut, ...(others.length > 0 ? { alsoChanged: others } : {}) };
  }

  /**
   * The Calendar's posts between `from` and `to`; or one page of the Scheduled list (`view=scheduled`,
   * soonest first) the Posted list (`view=posted`, newest first) or the failed posts (`view=failed`, newest first).
   */
  @Get('posts')
  async list(
    @Req() request: object,
    @Query('view') view: unknown,
    @Query('after') after: unknown,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
    @Query('q') q: unknown,
  ): Promise<PostPage | PostRange> {
    if (from !== undefined || to !== undefined) return this.between(request, from, to);
    if (typeof view !== 'string' || !(POST_VIEWS as readonly string[]).includes(view)) {
      throw new BadRequestException('Builtiz needs to know which posts to show. Send `view` as `scheduled`, `posted` or `failed`.');
    }
    const cursor = typeof after === 'string' && after !== '' ? decodeCursor(after) : undefined;
    if (after !== undefined && after !== '' && !cursor) {
      throw new BadRequestException("Builtiz couldn't read where the last page ended. Send `after` as the `next` value from the page before.");
    }
    const page = await listPosts(this.db, currentAccount(request), view as PostView, cursor, typeof q === 'string' ? q : '');
    // A row held for a plan says the day its plan month ends, as the post's own read does (one plan read a page).
    return { ...page, posts: await withPlanUntil(this.db, this.networks.billing, currentAccount(request), page.posts) };
  }

  /** How many posts each of Write's lists holds. Declared before `posts/:id`, so "counts" is never read as an id. */
  @Get('posts/counts')
  async counts(@Req() request: object): Promise<PostCounts> {
    return countPosts(this.db, currentAccount(request));
  }

  private async between(request: object, from: unknown, to: unknown): Promise<PostRange> {
    const send = 'Send `from` and `to` as dates and times, like `2026-12-01T00:00:00-08:00`.';
    if (typeof from !== 'string' || typeof to !== 'string') throw new BadRequestException(`Builtiz needs to know which days to show. ${send}`);
    if (!ISO_TIME.test(from) || !ISO_TIME.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      throw new BadRequestException(`Builtiz couldn't read the days to show. ${send}`);
    }
    const start = new Date(from);
    const end = new Date(to);
    if (end <= start) throw new BadRequestException('The end of the days to show must be later than the start. Send `to` after `from`.');
    if (end.getTime() - start.getTime() > RANGE_LATEST_DAYS * 86_400_000) {
      throw new BadRequestException(`Builtiz shows at most ${RANGE_LATEST_DAYS} days at once. Send a shorter range.`);
    }
    const range = await listPostsBetween(this.db, currentAccount(request), start, end);
    return { ...range, posts: await withPlanUntil(this.db, this.networks.billing, currentAccount(request), range.posts) };
  }

  @Get('posts/deliveries')
  @Header('cache-control', 'private, no-store')
  async deliveries(@Req() request: object, @Query('from') from: unknown, @Query('to') to: unknown): Promise<PostPage> {
    const start = deliveryBoundary(from);
    const end = deliveryBoundary(to);
    if (!start || !end || end <= start) {
      throw new BadRequestException({ code: 'delivery_dates_invalid', message: "Builtiz couldn't read the dates. Choose a start date and a later end date." });
    }
    if (end.getTime() - start.getTime() > DELIVERY_RANGE_MAX_MS) {
      throw new BadRequestException({ code: 'delivery_dates_invalid', message: 'Choose a period of 90 days or less.' });
    }
    const page = await listDeliveries(this.db, currentAccount(request), start, end);
    if (!page) throw new BadRequestException({ code: 'delivery_limit_exceeded', message: 'Too many deliveries in this period. Choose a shorter period.' });
    return page;
  }

  @Get('posts/:id')
  async read(@Req() request: object, @Param('id') id: string): Promise<ApiPost> {
    const post = UUID.test(id) ? await readPost(this.db, currentAccount(request), id) : undefined;
    if (!post) throw postNotFound();
    const [shown] = await withPlanUntil(this.db, this.networks.billing, currentAccount(request), [post]);
    return shown!;
  }

  @Get('posts/:id/engagement')
  async engagement(
    @Req() request: object,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
  ): Promise<PostEngagement> {
    response.setHeader('cache-control', 'private, no-store');
    if (id.length !== 36 || !UUID.test(id)) throw postNotFound();
    const result = await readEngagement(this.db, this.networks.base.http, currentAccount(request), id);
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'limited') {
      response.setHeader('retry-after', String(result.retryAfterSeconds));
      throw new HttpException({ message: TOO_MANY_REQUESTS }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (result.kind === 'outage') {
      const from = result.network === 'bluesky' ? ' from Bluesky' : result.network === 'mastodon' ? ' from Mastodon' : ' right now';
      throw new ServiceUnavailableException(`Builtiz couldn't read this post's counts${from}. Try again in 1 minute.`);
    }
    return result.counts;
  }

  /** Change time: only a post that is still waiting for its time. */
  @Patch('posts/:id')
  async changeTime(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ApiPost> {
    const nothing = 'Nothing was changed.';
    const input = fields(body, `The request had no time in it. ${nothing} Send \`publishAt\` as a JSON object.`);
    // With `socialAccountId` and no time, the call changes where a scheduled post goes.
    const socialAccountId = readSocialAccount(input.socialAccountId, nothing);
    if (socialAccountId === null) throw new BadRequestException(`A scheduled post can be moved to a social account, not off one. ${nothing} Send \`socialAccountId\` as the id of one of your social accounts.`);
    if (socialAccountId && input.publishAt === undefined) {
      if (!UUID.test(id)) throw postNotFound();
      const moved = await changeSocialAccount(this.db, this.queue, currentAccount(request), id, socialAccountId, this.check);
      if (moved.kind === 'done') return this.settled(request, moved.post);
      if (moved.kind === 'not_found') throw postNotFound();
      if (moved.kind === 'refused') throw new BadRequestException(refusalSentence(moved, nothing));
      throw await this.late(request, moved.post);
    }
    if (socialAccountId) throw new BadRequestException(`Builtiz changes a post's time or its social account, one at a time. ${nothing} Send \`publishAt\` or \`socialAccountId\`, not both.`);
    return this.moveTime(request, id, input, nothing);
  }

  // An older API has no route here, so a new page cannot send a review that the older API would ignore.
  @Patch('posts/:id/move-reviewed')
  async moveReviewed(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ApiPost> {
    const nothing = 'Nothing was changed.';
    const input = fields(body, `The request had no time in it. ${nothing} Send \`publishAt\` as a JSON object.`);
    if (input.socialAccountId !== undefined) {
      throw new BadRequestException(`This request only changes the post's time. ${nothing} Send \`publishAt\`, \`ifPublishAt\` and \`ifSocialAccountId\`.`);
    }
    if (input.ifPublishAt === undefined) {
      throw new ConflictException('The time was not changed. Refresh the page and check the current time before moving this post.');
    }
    return this.moveTime(request, id, input, nothing);
  }

  private async moveTime(request: object, id: string, input: Record<string, unknown>, nothing: string): Promise<ApiPost> {
    const publishAt = readTime(input.publishAt, nothing);
    const ifPublishAt = input.ifPublishAt === undefined ? undefined : readTime(input.ifPublishAt, nothing, 'ifPublishAt');
    const ifSocialAccountId = readSocialAccount(input.ifSocialAccountId, nothing, 'ifSocialAccountId');
    if (!UUID.test(id)) throw postNotFound();
    const result = await changeTime(this.db, this.queue, currentAccount(request), id, publishAt, ifSocialAccountId, ifPublishAt, this.check);
    if (result.kind === 'done') return this.settled(request, result.post);
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, nothing));
    if (result.kind === 'review_required') throw new ConflictException(REVIEW_AGAIN);
    if (result.kind === 'changed_elsewhere') throw new ConflictException(`This post's time changed somewhere else. ${nothing}`);
    throw await this.late(request, result.post);
  }

  /** Update post: copies the draft's words at `revision` into the post, which keeps its time. */
  @Post('posts/:id/update')
  @HttpCode(200)
  async update(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ApiPost> {
    const nothing = 'The post was not changed.';
    const { revision, reviewed } = readUpdate(body, nothing);
    if (!UUID.test(id)) throw postNotFound();
    const result = await updateText(this.db, currentAccount(request), id.toLowerCase(), revision, reviewed, this.check);
    // New words may drop a link, which frees a place among the plan's X posts with links.
    if (result.kind === 'done') return this.settled(request, result.post);
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'review_required') throw new ConflictException(REVIEW_AGAIN);
    if (result.kind === 'changed_elsewhere') {
      throw new ConflictException(`This draft changed somewhere else after you opened it. ${nothing} Read the draft again, then update the post.`);
    }
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, nothing));
    throw await this.late(request, result.post, true);
  }

  /**
   * Move to drafts for the whole post: every post of the draft that can still stop is moved back; posts that
   * started or posted stay, and are answered in `kept`. Undo restores each moved post (`posts/:id/restore`).
   */
  @Post('drafts/:id/cancel')
  @HttpCode(200)
  async cancelDraft(@Req() request: object, @Param('id') id: string): Promise<MovedToDrafts> {
    if (!UUID.test(id)) throw postNotFound();
    const read = await this.readFirst(this.db, currentAccount(request), { draftId: id.toLowerCase() });
    if ('refusal' in read) throw new ConflictException(refusalSentence(read.refusal, 'Nothing was moved to drafts.'));
    const result = await cancelDraft(this.db, currentAccount(request), id.toLowerCase(), read.absent);
    if (result.kind === 'done') {
      return { draftId: id.toLowerCase(), canceled: result.canceled, kept: result.kept, ...(await this.also(request)) };
    }
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was moved to drafts.'));
    if (result.notYet) {
      throw new ConflictException(MOVE_TO_DRAFTS_UNCERTAIN);
    }
    // Said for a post that started or posted, when there is one: a failed post kept beside it is not why.
    throw await this.late(request, result.kept.find((post) => post.state !== 'failed' && post.state !== 'on_hold') ?? result.kept[0]!);
  }

  /** Update post for the whole post: every post still waiting takes the draft's words for its network at `revision`. */
  // New pages use the reviewed path so an older API cannot silently discard the review.
  @Post(['drafts/:id/update', 'drafts/:id/update-reviewed'])
  @HttpCode(200)
  async updateDraft(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<UpdatedPosts> {
    const nothing = 'The post was not changed.';
    const { revision, reviewed } = readUpdate(body, nothing);
    if (!UUID.test(id)) throw postNotFound();
    const result = await updateDraftPosts(this.db, currentAccount(request), id.toLowerCase(), revision, reviewed, this.check);
    return this.finishDraftUpdate(request, result, nothing);
  }

  /** Save the reviewed words and time together while the reviewed posts are still waiting. */
  @Post('drafts/:id/update-and-move')
  @HttpCode(200)
  async updateAndMoveDraft(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<UpdatedPosts> {
    const nothing = 'The post was not changed.';
    const input = fields(body, `The request had no time in it. ${nothing} Send \`publishAt\` as a JSON object.`);
    const publishAt = readTime(input.publishAt, nothing);
    const reviewedTimes = new Map<string, Date>();
    const { revision, reviewed } = readUpdate(input, nothing, (postId, pair) => {
      reviewedTimes.set(postId, readTime(pair.ifPublishAt, nothing, 'ifPublishAt'));
    });
    if (!UUID.test(id)) throw postNotFound();
    const result = await updateDraftPosts(this.db, currentAccount(request), id.toLowerCase(), revision, reviewed, this.check, {
      publishAt,
      reviewedTimes,
      queue: this.queue,
    });
    return this.finishDraftUpdate(request, result, nothing, true);
  }

  private async finishDraftUpdate(request: object, result: Awaited<ReturnType<typeof updateDraftPosts>>, nothing: string, movedTime = false): Promise<UpdatedPosts> {
    if (result.kind === 'done') {
      const also = await this.also(request);
      // A post that took the new words and that the settle then held or released is answered as it stands now, in
      // `updated`; the rest of what the settle changed is `alsoChanged`.
      const now = new Map((also.alsoChanged ?? []).map((post) => [post.id, post]));
      const updated = result.updated.map((post) => now.get(post.id) ?? post);
      const mine = new Set(result.updated.map((post) => post.id));
      const others = [...now.values()].filter((post) => !mine.has(post.id));
      return { updated, kept: result.kept, ...(others.length > 0 ? { alsoChanged: others } : {}) };
    }
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'review_required') {
      throw new ConflictException(movedTime
        ? `${nothing} Refresh the page and check the accounts and times before updating it.`
        : REVIEW_AGAIN);
    }
    if (result.kind === 'changed_elsewhere') {
      throw new ConflictException(`This draft changed somewhere else after you opened it. ${nothing} Read the draft again, then update the post.`);
    }
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, nothing));
    throw await this.late(request, result.post, true);
  }

  /** Move to drafts: the post will never post, and its draft is back in Drafts. */
  @Post('posts/:id/cancel')
  @HttpCode(200)
  async cancel(@Req() request: object, @Param('id') id: string): Promise<MovedPostToDrafts> {
    if (!UUID.test(id)) throw postNotFound();
    const read = await this.readFirst(this.db, currentAccount(request), { postId: id.toLowerCase() });
    if ('refusal' in read) throw new ConflictException(refusalSentence(read.refusal, 'Nothing was moved to drafts.'));
    const result = await cancel(this.db, currentAccount(request), id, read.absent);
    if (result.kind === 'done') {
      return { draftId: result.draftId, ...(await this.also(request)) };
    }
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was moved to drafts.'));
    // A post that failed as not found after this press's read began: the next press reads it.
    if (result.kind === 'needs_read') throw new ConflictException(`Builtiz has to check ${RULES[result.network].name} for this post first. Nothing was moved to drafts. Try again.`);
    if (result.kind === 'not_yet') {
      throw new ConflictException(MOVE_TO_DRAFTS_UNCERTAIN);
    }
    throw await this.late(request, result.post);
  }

  /**
   * The person's answer when Builtiz could not tell whether a post reached its network: `{ posted: true }` when
   * they see it there, `{ posted: false }` when they do not.
   */
  @Post('posts/:id/settle')
  @HttpCode(200)
  async settle(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ApiPost> {
    if (!UUID.test(id)) throw postNotFound();
    const posted = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).posted : undefined;
    if (typeof posted !== 'boolean') throw new BadRequestException('Builtiz needs to know whether the post is there. Nothing was changed. Send `posted` as true or false.');
    const result = await settle(this.db, currentAccount(request), id, posted);
    if (result.kind === 'done') {
      // "It's not there" frees the post's place in its plan month.
      if (!posted) await this.freed(request);
      return result.post;
    }
    if (result.kind === 'not_found') throw postNotFound();
    throw new ConflictException('This post no longer needs your answer. Nothing was changed.');
  }

  /**
   * "Post as planned": the person's yes for a post Builtiz paused after it restored its data from a backup. The post
   * goes at its own time. Safe to send twice.
   */
  @Post('posts/:id/post-as-planned')
  @HttpCode(200)
  async postAsPlanned(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<ApiPost> {
    if (!UUID.test(id)) throw postNotFound();
    const review = typeof body === 'object' && body !== null && 'restoreReview' in body ? body.restoreReview : undefined;
    const result = await postAsPlanned(this.db, this.queue, currentAccount(request), id, validReview(review) ? review : undefined, this.check);
    if (result.kind === 'review_changed') throw new ConflictException(REVIEW_CHANGED);
    if (result.kind === 'done') return this.settled(request, result.post);
    if (result.kind === 'not_found') throw postNotFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was scheduled.'));
    if (result.kind === 'time_passed') throw new ConflictException("This post's time has passed. Nothing was scheduled. Pick a time and schedule it again.");
    throw new ConflictException('Builtiz no longer pauses this post. Nothing was changed. Open it to see its time.');
  }

  /** Undo of Move to drafts, shortly after it. */
  @Post('posts/:id/restore')
  @HttpCode(200)
  async restore(@Req() request: object, @Param('id') id: string): Promise<ApiPost> {
    if (!UUID.test(id)) throw postNotFound();
    const result = await restore(this.db, this.queue, currentAccount(request), id, this.check);
    if (result.kind === 'done') return this.settled(request, result.post);
    if (result.kind === 'not_found') throw postNotFound();
    if (result === deletionRefusal) throw new BadRequestException(refusalSentence(result, 'The post was not scheduled again.'));
    if (result.kind === 'refused') throw new BadRequestException(`${result.reason} The post was not scheduled again. Open its draft and schedule it.`);
    throw new ConflictException("Builtiz couldn't undo this. Nothing was changed. Open the draft to check its posts.");
  }

  /**
   * The account's own settings: its time zone, as a city name such as `America/Los_Angeles`, and whether the person
   * is emailed before an AI assistant posts (`assistantPostEmails`). Either or both; the answer holds both.
   */
  @Patch('account')
  async account(@Req() request: object, @Body() body: unknown): Promise<AccountSettings> {
    const { timeZone, ifUnset, assistantPostEmails } = fields(body, NO_SETTINGS);
    if (timeZone === undefined && assistantPostEmails === undefined) throw new BadRequestException(NO_SETTINGS);
    if (timeZone !== undefined && (typeof timeZone !== 'string' || !isTimeZone(timeZone))) {
      throw new BadRequestException("Builtiz doesn't know that time zone, so nothing was saved. Send `timeZone` as a city name, like `America/Los_Angeles`.");
    }
    if (assistantPostEmails !== undefined && typeof assistantPostEmails !== 'boolean') {
      throw new BadRequestException("Builtiz couldn't read the email setting, so nothing was saved. Send `assistantPostEmails` as true or false.");
    }
    const account = currentAccount(request);
    await inTransaction(this.db, async ({ db: tx }) => {
      if (assistantPostEmails !== undefined) await tx.update(accounts).set({ assistantPostEmails }).where(eq(accounts.id, account));
      if (timeZone !== undefined) {
        // `ifUnset` is the first Schedule saving the browser's zone: a zone the person already chose (in another tab) stays.
        const mine = ifUnset === true ? and(eq(accounts.id, account), isNull(accounts.timeZone)) : eq(accounts.id, account);
        await tx.update(accounts).set({ timeZone }).where(mine);
      }
    });
    const [row] = await this.db.select({ timeZone: accounts.timeZone, assistantPostEmails: accounts.assistantPostEmails }).from(accounts).where(eq(accounts.id, account));
    return { timeZone: row?.timeZone ?? null, assistantPostEmails: row?.assistantPostEmails ?? true };
  }
}

const NO_SETTINGS = 'The request had no settings in it, so nothing was saved. Send `timeZone` or `assistantPostEmails` in a JSON object.';
const ZONES = new Set(Intl.supportedValuesOf('timeZone'));

/** A time zone this computer knows by a city name, or UTC. */
export function isTimeZone(value: string): boolean {
  if (value.length > 64) return false;
  if (ZONES.has(value) || value === 'UTC') return true;
  try {
    // Older names (Asia/Calcutta) are known but not listed.
    return value.includes('/') && new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone !== '';
  } catch {
    return false;
  }
}
