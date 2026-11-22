import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { SOCIAL_NETWORKS, type ConnectProblem, type Connected, type SocialAccount, type SocialAccounts, type SocialNetwork } from '@builtiz/contracts';
import type { Database, SocialAccountRow } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { currentAccount } from './account.js';
import { adoptTestPosts, connect, disconnect, list, undoAdoptTestPosts, type Networks } from './networks/social-accounts.js';
import type { TokenKeys } from './networks/secrets.js';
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
  async adopt(@Req() request: object, @Param('id') id: string): Promise<{ moved: number; undo: string | null }> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account, or it is not connected. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const accountId = currentAccount(request);
    const result = await adoptTestPosts(this.db, accountId, id.toLowerCase());
    if (result.kind === 'not_found') throw notFound();
    // Undo carries the posts this move took, sealed (encrypted and bound to this account and social account), so
    // Undo can only ever put back what the move took, and only for 2 minutes.
    const keys = this.networks.keys;
    const undo = keys && result.postIds.length > 0 && result.postIds.length <= UNDO_MOST ? sealUndo(keys, accountId, id.toLowerCase(), result.postIds) : null;
    return { moved: result.moved, undo };
  }

  /** Undo of that move: the posts it took go back to having no social account, each only while it is still scheduled on this one. */
  @Post(':id/test-network-posts/undo')
  @HttpCode(200)
  async undoAdopt(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<{ moved: number }> {
    const sealed = typeof body === 'object' && body !== null ? (body as { undo?: unknown }).undo : undefined;
    if (!UUID.test(id) || typeof sealed !== 'string' || sealed.length > 200_000) {
      throw new BadRequestException('Builtiz could not read which move to undo. Nothing was changed. Send `undo` as the value the move answered.');
    }
    const accountId = currentAccount(request);
    const postIds = this.networks.keys ? openUndo(this.networks.keys, accountId, id.toLowerCase(), sealed) : undefined;
    if (!postIds) throw new ConflictException('This Undo no longer works. Nothing was changed. Open each post to choose where it goes.');
    return { moved: await undoAdoptTestPosts(this.db, accountId, id.toLowerCase(), postIds) };
  }
}

/** The most posts one Undo can carry. A move of more posts offers no Undo. */
const UNDO_MOST = 1000;
/** How long an Undo works after its move. */
const UNDO_MS = 2 * 60_000;
const undoBinding = (accountId: string, socialAccountId: string) => `undo-move:${accountId}:${socialAccountId}`;

function sealUndo(keys: TokenKeys, accountId: string, socialAccountId: string, postIds: string[]): string {
  return keys.encrypt(JSON.stringify({ postIds, at: Date.now() }), undoBinding(accountId, socialAccountId));
}

/** The posts a sealed Undo carries, or undefined when it is not one of this account's, was changed, or is too old. */
function openUndo(keys: TokenKeys, accountId: string, socialAccountId: string, sealed: string): string[] | undefined {
  try {
    const value = JSON.parse(keys.decrypt(sealed, undoBinding(accountId, socialAccountId))) as { postIds?: unknown; at?: unknown };
    if (typeof value.at !== 'number' || Date.now() - value.at > UNDO_MS || Date.now() < value.at - 60_000) return undefined;
    if (!Array.isArray(value.postIds) || !value.postIds.every((postId) => typeof postId === 'string' && UUID.test(postId))) return undefined;
    return value.postIds as string[];
  } catch {
    return undefined;
  }
}
