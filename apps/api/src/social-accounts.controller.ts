import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { SOCIAL_NETWORKS, type ConnectProblem, type Connected, type SocialAccount, type SocialAccounts, type SocialNetwork } from '@builtiz/contracts';
import type { Database, SocialAccountRow } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { currentAccount } from './account.js';
import { adoptTestPosts, connect, disconnect, list, undoAdoptTestPosts, type Networks } from './networks/social-accounts.js';
import { DB, NETWORKS, QUEUE } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTHING = 'Nothing was connected.';

/** Why a connect did not work, as the API says it. The web app shows its own sentence beside the field. */
const REFUSALS: Record<ConnectProblem, string> = {
  handle_shape: `That is not a Bluesky handle. ${NOTHING} Send \`handle\` as a name like name.bsky.social.`,
  handle_not_found: `Builtiz couldn't find that Bluesky account. ${NOTHING} Check the spelling of the handle.`,
  main_password: `That does not look like an app password. ${NOTHING} An app password has 4 groups of 4 characters. Make one under "App passwords" in Bluesky's settings and send it as \`appPassword\`. Never send a main Bluesky password.`,
  app_password_refused: `Bluesky refused this app password. ${NOTHING} Make a new one under "App passwords" in Bluesky's settings.`,
  account_cannot_post: `Bluesky says this account can't post right now. ${NOTHING} Check your account on Bluesky.`,
  limited: `Bluesky asked us to wait. ${NOTHING} Try again in 5 minutes.`,
  network_unreachable: `Builtiz could not reach Bluesky. ${NOTHING} Try again in 1 minute.`,
  too_many_tries: `That was too many tries. ${NOTHING} Try again in 5 minutes.`,
};

function toSocialAccount(row: SocialAccountRow, onHold: number): SocialAccount {
  return {
    id: row.id,
    network: row.network,
    handle: row.handle,
    name: row.name,
    avatarUrl: row.avatarUrl,
    state: row.status,
    problem: row.status === 'needs_reconnecting' ? (row.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting') : null,
    connectedAt: row.connectedAt.toISOString(),
    onHold,
  };
}

/** At most this many connect tries per account in 5 minutes, so Builtiz cannot be used to guess a password at a network. */
const TRIES = 10;
const WINDOW_MS = 5 * 60_000;

@Controller('social-accounts')
export class SocialAccountsController {
  private readonly tries = new Map<string, number[]>();

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(NETWORKS) private readonly networks: Networks,
  ) {}

  /** The account's social accounts, oldest first. Never what Builtiz holds to post as the person. */
  @Get()
  async list(@Req() request: object): Promise<SocialAccounts> {
    const { accounts, onTestNetwork } = await list(this.db, currentAccount(request));
    return { accounts: accounts.map(({ row, onHold }) => toSocialAccount(row, onHold)), turnedOn: this.networks.keys !== undefined, onTestNetwork };
  }

  /**
   * Connect, and Reconnect: the same call. The app password is used once, to sign in at Bluesky, and is
   * never stored or logged. Posts on hold whose time is still ahead are scheduled again.
   */
  @Post(':network')
  @HttpCode(200)
  async connect(@Req() request: object, @Param('network') network: string, @Body() body: unknown): Promise<Connected> {
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network)) throw new NotFoundException(`Builtiz can't connect that network. ${NOTHING}`);
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const { handle, appPassword } = input;
    if (typeof handle !== 'string' || handle.trim() === '' || handle.length > 300) throw new BadRequestException({ message: REFUSALS.handle_shape, problem: 'handle_shape' });
    if (typeof appPassword !== 'string' || appPassword.trim() === '' || appPassword.length > 300) {
      throw new BadRequestException({ message: REFUSALS.main_password, problem: 'main_password' });
    }
    const accountId = currentAccount(request);
    const now = Date.now();
    const recent = (this.tries.get(accountId) ?? []).filter((at) => at > now - WINDOW_MS);
    if (recent.length >= TRIES) throw new HttpException({ message: REFUSALS.too_many_tries, problem: 'too_many_tries' }, 429);
    this.tries.set(accountId, [...recent, now]);
    // Accounts whose tries are all older than the window are forgotten, so the list never grows without end.
    if (this.tries.size > 1000) for (const [key, times] of this.tries) if (times.every((at) => at <= now - WINDOW_MS)) this.tries.delete(key);

    const result = await connect(this.db, this.queue, this.networks, accountId, network as SocialNetwork, { handle, password: appPassword });
    if (result.kind === 'turned_off') {
      throw new HttpException({ message: `Social accounts are not turned on for this copy of Builtiz. ${NOTHING}` }, 503);
    }
    if (result.kind === 'refused') throw new BadRequestException({ message: REFUSALS[result.problem], problem: result.problem });
    return {
      account: toSocialAccount(result.row, result.stillOnHold),
      scheduledAgain: result.scheduledAgain,
      nextAt: result.nextAt?.toISOString() ?? null,
      stillOnHold: result.stillOnHold,
    };
  }

  /** Disconnect. Its scheduled posts go on hold and are kept; connecting the same account again schedules them. */
  @Delete(':id')
  async disconnect(@Req() request: object, @Param('id') id: string): Promise<{ onHold: number }> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const result = await disconnect(this.db, this.networks, currentAccount(request), id.toLowerCase());
    if (result.kind === 'not_found') throw notFound();
    return { onHold: result.onHold };
  }

  /** Sets the account's scheduled posts that go to the test network to post on this social account, at their own times. */
  @Post(':id/test-network-posts')
  @HttpCode(200)
  async adopt(@Req() request: object, @Param('id') id: string): Promise<{ moved: number; postIds: string[] }> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account, or it is not connected. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const result = await adoptTestPosts(this.db, currentAccount(request), id.toLowerCase());
    if (result.kind === 'not_found') throw notFound();
    return { moved: result.moved, postIds: result.postIds };
  }

  /** Undo of that move: the named posts go back to having no social account, each only while it is still scheduled on this one. */
  @Post(':id/test-network-posts/undo')
  @HttpCode(200)
  async undoAdopt(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<{ moved: number }> {
    const ids = typeof body === 'object' && body !== null ? (body as { postIds?: unknown }).postIds : undefined;
    if (!UUID.test(id) || !Array.isArray(ids) || ids.length > 1000 || !ids.every((value) => typeof value === 'string' && UUID.test(value))) {
      throw new BadRequestException('Builtiz could not read which posts you mean. Nothing was changed. Send `postIds` as the list of ids the move answered.');
    }
    return { moved: await undoAdoptTestPosts(this.db, currentAccount(request), id.toLowerCase(), ids.map((value: string) => value.toLowerCase())) };
  }
}
