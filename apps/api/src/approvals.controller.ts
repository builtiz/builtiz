import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { APPROVE_MANY_MAX, type Approvals, type ApprovalsCount, type CanceledMany, type Post as ApiPost, type ScheduledMany } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { settleAfterChange } from './billing/billing-job.js';
import { currentAccount } from './account.js';
import { cancelMany, countApprovals, listApprovals, scheduleMany, type ApproveItem } from './approvals.js';
import { reportError } from './error-reports.js';
import { placeChecker, type CheckPlace } from './networks/schedule-checks.js';
import { READ_FIRST_MS, readBeforeNewPost, type ReadFirst } from './read-before-new-post.js';
import { readPost, withPlanUntil } from './posts.js';
import type { Networks } from './networks/social-accounts.js';
import { DB, NETWORKS, QUEUE } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVISION_MAX = 2_147_483_647;
/** A date and time with its offset or `Z`, as JSON writes it. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Approvals: the drafts AI assistants wrote, Approve all, and its Undo (approvals.ts). */
@Controller()
export class ApprovalsController {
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

  @Get('approvals')
  async list(@Req() request: object, @Query('order') order: unknown): Promise<Approvals> {
    return listApprovals(this.db, currentAccount(request), order === 'newest' ? 'newest' : 'oldest');
  }

  /** How many wait, alone: the menu's count, read again without the list. */
  @Get('approvals/count')
  async count(@Req() request: object): Promise<ApprovalsCount> {
    return { total: await countApprovals(this.db, currentAccount(request)) };
  }

  /** Approve all: `items`, each a draft's `id`, the `revision` shown, `publishAt` and `socialAccountIds`. */
  @Post('drafts/schedule-many')
  @HttpCode(200)
  async scheduleMany(@Req() request: object, @Body() body: unknown): Promise<ScheduledMany> {
    const nothing = 'Nothing was scheduled.';
    const send = `Send \`items\` as a list of at most ${APPROVE_MANY_MAX}, each with \`id\`, \`revision\`, \`publishAt\` and \`socialAccountIds\`.`;
    const list = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).items : undefined;
    if (!Array.isArray(list) || list.length === 0 || list.length > APPROVE_MANY_MAX) throw new BadRequestException(`Builtiz couldn't read the drafts to schedule. ${nothing} ${send}`);
    const items: ApproveItem[] = list.map((value: unknown) => {
      const one = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
      const { id, revision, publishAt, socialAccountIds } = one;
      const ok =
        typeof id === 'string' &&
        UUID.test(id) &&
        typeof revision === 'number' &&
        Number.isInteger(revision) &&
        revision >= 1 &&
        revision <= REVISION_MAX &&
        typeof publishAt === 'string' &&
        ISO_TIME.test(publishAt) &&
        !Number.isNaN(Date.parse(publishAt)) &&
        Array.isArray(socialAccountIds) &&
        socialAccountIds.length > 0 &&
        socialAccountIds.length <= 50 &&
        socialAccountIds.every((s) => typeof s === 'string' && UUID.test(s));
      if (!ok) throw new BadRequestException(`Builtiz couldn't read one of the drafts to schedule. ${nothing} ${send}`);
      return { id: (id as string).toLowerCase(), revision: revision as number, publishAt: new Date(publishAt as string), socialAccountIds: (socialAccountIds as string[]).map((s) => s.toLowerCase()) };
    });
    if (new Set(items.map((item) => item.id)).size !== items.length) throw new BadRequestException(`The same draft was sent twice. ${nothing} Send each draft once.`);
    const results = await scheduleMany(this.db, this.queue, currentAccount(request), items, this.check, this.readFirst);
    // A post scheduled again into another plan month frees the place it had: the next post held for the plan goes back to waiting.
    // One scheduled behind a post held for the plan may now be the one that waits: each is answered as it stands after the settle.
    if (!results.some((one) => one.outcome === 'scheduled')) return { results };
    const account = currentAccount(request);
    const ids = await settleAfterChange({ db: this.db, queue: this.queue, billing: this.networks.billing }, account);
    if (ids.length === 0 || !this.networks.billing) return { results };
    try {
      const read = (await Promise.all(ids.map((id) => readPost(this.db, account, id)))).filter((post): post is ApiPost => post !== undefined && post !== null);
      const now = new Map((await withPlanUntil(this.db, this.networks.billing, account, read)).map((post) => [post.id, post]));
      return { results: results.map((one) => ('posts' in one && one.posts ? { ...one, posts: one.posts.map((post) => now.get(post.id) ?? post) } : one)) };
    } catch (error) {
      // The posts are scheduled: a read that failed after it never turns the answer into a failure.
      reportError(error, { where: 'api', route: 'approvals' });
      return { results };
    }
  }

  /** The Undo of Approve all: `ids`, the posts it scheduled, each moved back to drafts while it still waits. */
  @Post('posts/cancel-many')
  @HttpCode(200)
  async cancelMany(@Req() request: object, @Body() body: unknown): Promise<CanceledMany> {
    const ids = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).ids : undefined;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > APPROVE_MANY_MAX * 5 || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
      throw new BadRequestException(`Builtiz couldn't read which posts to move back. Nothing was changed. Send \`ids\` as a list of at most ${APPROVE_MANY_MAX * 5} post ids.`);
    }
    const answer = await cancelMany(this.db, currentAccount(request), (ids as string[]).map((id) => id.toLowerCase()));
    // Places freed in a plan month send the next posts held for the plan back to waiting.
    if (answer.canceled.length > 0) await settleAfterChange({ db: this.db, queue: this.queue, billing: this.networks.billing }, currentAccount(request));
    return answer;
  }
}
