import { networkFailureLine } from './networks/private-log.js';
import { readDestinationDisplayName, telegramChatTitle } from './networks/destination-name.js';
import { sendEvent } from '@builtiz/analytics';
import { randomUUID } from 'node:crypto';
import { SOCIAL_NETWORKS, SOCIAL_VERIFIED_CAPABILITIES, waitWords, type AccountChoices, type AccountName, type ConnectProblem, type TelegramChats, type ConnectStart, type Connected, type PictureRead, type ProfileCheck, type SocialAccount, type SocialAccountPermissions, type SocialAccounts, type SocialNetwork } from '@builtiz/contracts';
import { ConnectRefused as ConnectorRefused, RULES } from '@builtiz/connectors';
import { socialAccounts, type Database, type SocialAccountRow } from '@builtiz/db';
import { and, eq, ne } from 'drizzle-orm';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ServiceUnavailableException, Post, Put, Query, Redirect, Req } from '@nestjs/common';
import type { Queue } from '@builtiz/queue';
import { currentAccount } from './account.js';
import { outageOver, reportOutage } from './error-reports.js';
import { callLimitsOf } from './call-limit.js';
import { readAccountChoices } from './networks/account-choices.js';
import { readPictureAgain, refreshPicture } from './networks/account-pictures.js';
import { checkProfile } from './networks/account-profiles.js';
import { finishConnect, startConnect } from './networks/connect-starts.js';
import { placeChecker, refusalSentence } from './networks/schedule-checks.js';
import { botTokenOf, TELEGRAM_REFUSALS, telegramInput } from './telegram-connect.controller.js';
import { ACCOUNT_NAME_MAX, adoptTestPosts, connect, disconnect, list, nameAccount, offeredTo, undoAdoptTestPosts, type Networks } from './networks/social-accounts.js';
import type { SignInConfig } from './sign-in/config.js';
import type { TokenKeys } from './networks/secrets.js';
import type { Storage } from './media/storage.js';
import { DB, NETWORKS, QUEUE, SIGN_IN_CONFIG, STORAGE } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTHING = 'Nothing was connected.';

/**
 * Why a connect did not work, as the API says it, naming the network asked about. The web app shows its own
 * sentence beside the field.
 */
const refusals = (name: string): Record<ConnectProblem, string> => ({
  handle_shape: `That is not a Bluesky handle. ${NOTHING} Send \`handle\` as a name like name.bsky.social.`,
  handle_not_found: `Builtiz couldn't find that Bluesky account. ${NOTHING} Check the spelling of the handle.`,
  main_password: `That does not look like an app password. ${NOTHING} An app password has 4 groups of 4 characters. Make one under "App passwords" in Bluesky's settings and send it as \`appPassword\`. Never send a main Bluesky password.`,
  app_password_refused: `Bluesky refused this app password. ${NOTHING} Make a new one under "App passwords" in Bluesky's settings.`,
  account_cannot_post: `Bluesky says this account can't post right now. ${NOTHING} Check your account on Bluesky.`,
  limited: `${name} asked Builtiz to wait. ${NOTHING} Try again in 5 minutes.`,
  network_unreachable: `Builtiz couldn't reach ${name}. ${NOTHING} Try again in 1 minute.`,
  too_many_tries: `That was too many tries. ${NOTHING} Try again in 5 minutes.`,
  // These four come back only from a network's own sign-in page (LinkedIn, X); the web app says them by the network's name.
  canceled: `You canceled on the network's sign-in page. ${NOTHING}`,
  took_too_long: `That sign-in ran out of time, or was already used. ${NOTHING} Try again.`,
  posting_not_allowed: `The network didn't give Builtiz permission to post. ${NOTHING} Try again, and allow Builtiz on the network's page.`,
  other_account: `You signed in as someone else, not the account you asked to reconnect. ${NOTHING} Sign out of the network, then try again.`,
  // These two come back only from a network a person connects by their address (Mastodon).
  address_shape: `That is not a ${name} address. ${NOTHING} Send \`address\` as your full address, like @name@mastodon.social.`,
  address_not_found: `Builtiz couldn't find that address. ${NOTHING} Check the spelling of the name and the part after the last @.`,
  ...TELEGRAM_REFUSALS,
  // These three come back only from Instagram, through Meta's page.
  // The same words as the web app's (`refusedBackWords`) and docs/ui-copy.md, "Instagram".
  no_professional_account: `Instagram didn't share a business or creator account, so nothing was connected. Builtiz posts only to those. In Instagram's settings, choose "Account type and tools" to switch, then try again.`,
  several_accounts: `You shared more than one Instagram account, so nothing was connected. Try again, and pick one account. Each account is connected on its own.`,
  already_connected: `The Instagram account you shared is connected already, so nothing changed. To connect another, pick it on Meta's page.`,
  // These two come only with billing on, from the person's plan.
  needs_plan: `${name} needs a plan. ${NOTHING}`,
  plan_accounts_used: `Your plan's ${name} accounts are all connected. ${NOTHING} Disconnect one to connect another.`,
});
const refusal = (problem: ConnectProblem, network: SocialNetwork) => refusals(RULES[network].name)[problem];

/**
 * A refused connect's answer: its sentence and its code. A network that said how long to wait (Telegram's
 * `retry_after`) has that wait in the sentence, and in `retryAfter` (seconds) for the web app's own sentence.
 */
function refusedAnswer(problem: ConnectProblem, network: SocialNetwork, retryAfterSeconds?: number): { message: string; problem: ConnectProblem; retryAfter?: number } {
  if (problem === 'limited' && retryAfterSeconds !== undefined) {
    return { message: `${RULES[network].name} asked Builtiz to wait. ${NOTHING} Try again in ${waitWords(retryAfterSeconds)}.`, problem, retryAfter: retryAfterSeconds };
  }
  return { message: refusal(problem, network), problem };
}

/** True for a network whose Connect sends the person to its own sign-in page (with or without their address first). */
const signsInOnItsPage = (network: SocialNetwork) => RULES[network].signIn === 'network-page' || RULES[network].signIn === 'network-page-by-address';

function permissionsOf({ network, status, permissionReceipt }: SocialAccountRow): SocialAccountPermissions {
  const destinationOnly = network === 'discord' || network === 'telegram';
  if (status !== 'connected') return { posting: 'unavailable', destinationOnly };
  const verified = Array.isArray(permissionReceipt?.capabilities)
    ? SOCIAL_VERIFIED_CAPABILITIES.filter((one) => permissionReceipt.capabilities.includes(one))
    : [];
  return {
    posting: verified.includes('publish') ? 'checked_at_connect' : 'requested_at_connect',
    destinationOnly,
    ...(verified.length ? { verified, verifiedAt: permissionReceipt?.checkedAt } : {}),
  };
}

function toSocialAccount(row: SocialAccountRow, onHold: number, displayName = row.name): SocialAccount {
  return {
    id: row.id,
    network: row.network,
    networkAccountId: row.networkAccountId,
    handle: row.handle,
    name: displayName,
    ...(row.network === 'telegram' && !row.handle ? {
      ...(row.telegramLabel ? { telegramLabel: row.telegramLabel } : {}),
      ...(displayName !== row.name ? { telegramChatTitle: telegramChatTitle(row) } : {}),
    } : {}),
    senderName: row.senderName,
    avatarUrl: row.avatarUrl,
    state: row.status,
    permissions: permissionsOf(row),
    problem: row.status === 'needs_reconnecting' ? (row.problem === 'account_cannot_post' ? 'account_cannot_post' : 'needs_reconnecting') : null,
    connectedAt: row.connectedAt.toISOString(),
    signInEndsAt: row.signInEndsAt?.toISOString() ?? null,
    textMax: row.textMax,
    onHold,
  };
}

/** At most this many connect tries per account in 5 minutes, so Builtiz cannot be used to guess a password at a network. */
const TRIES = 10;
const WINDOW_SECONDS = 5 * 60;

@Controller('social-accounts')
export class SocialAccountsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(SIGN_IN_CONFIG) private readonly signInConfig: SignInConfig,
    @Inject(STORAGE) private readonly storage: Storage | null,
  ) {}

  /**
   * One more connect try for the account: Bluesky's form, or a start on a network's own sign-in page. More than
   * 10 in 5 minutes are refused, so Builtiz cannot be used to guess a password, or to fill its table of starts.
   * Counted in Postgres (call-limit.ts): a restart, or a second copy of the API, does not start the count again.
   */
  private async countTry(accountId: string): Promise<void> {
    const counted = await callLimitsOf(this.db)
      .take(`connect:${accountId}`, TRIES, WINDOW_SECONDS)
      .catch((error: unknown) => {
        reportOutage('connect-count', error, { where: 'api' });
        throw new ServiceUnavailableException(`Builtiz couldn't answer this right now. ${NOTHING} Try again in 1 minute.`);
      });
    outageOver('connect-count');
    if (!counted.allowed) throw new HttpException({ message: refusal('too_many_tries', 'bluesky'), problem: 'too_many_tries' }, 429);
  }

  /** Where a network sends the person back after its own sign-in page. It must be on the network app's list. */
  private returnTo(network: SocialNetwork): string {
    return `${this.signInConfig.appUrl}/api/social-accounts/${network}/return`;
  }

  /** The account's social accounts, oldest first. Never what Builtiz holds to post as the person. */
  @Get()
  async list(@Req() request: object): Promise<SocialAccounts> {
    const accountId = currentAccount(request);
    const { accounts, onTestNetwork } = await list(this.db, accountId);
    // A plan that counts posts on every network (Free's 15, billing on) has every network checked before Schedule.
    const plan = this.networks.billing ? await this.networks.billing.planOf(this.db, accountId) : null;
    const everyNetwork = plan?.limits.postsPerMonth != null;
    const offered = offeredTo(this.networks, accountId);
    // Closing new connections leaves existing profiles usable. Their limits and visibility still apply.
    const relevant = new Set(offered);
    for (const { row } of accounts) if (row.status !== 'disconnected') relevant.add(row.network);
    const privateOnly = this.networks.privateOnly?.filter((network) => relevant.has(network));
    return {
      accounts: accounts.map(({ row, displayName, onHold, channelUrl, recentPostUrl }) => ({
        ...toSocialAccount(row, onHold, displayName),
        ...(channelUrl ? { channelUrl } : {}),
        ...(recentPostUrl ? { recentPostUrl } : {}),
      })),
      turnedOn: this.networks.keys !== undefined,
      offered,
      ...(privateOnly?.length ? { privateOnly } : {}),
      onTestNetwork,
      counted: [...relevant].filter((network) => everyNetwork || this.networks.connectors[network].beforeSchedule !== undefined),
      // Said only where images can be kept: a copy without the storage values runs text only.
      ...(this.storage ? { images: true } : {}),
      // Videos too, where they are also turned on (VIDEO_OFFERED).
      ...(this.storage && this.networks.video ? { videos: true } : {}),
    };
  }

  /**
   * A Telegram account of this person's, by its id in Builtiz: the chat it posts to, for a reconnect. While Telegram is
   * not offered (TELEGRAM_OFFERED off), only an account still here counts: a disconnected one would be a new connect.
   */
  private async telegramChatOf(accountId: string, socialAccountId: string): Promise<string | undefined> {
    if (!UUID.test(socialAccountId)) return undefined;
    const offered = offeredTo(this.networks, accountId).includes('telegram');
    const [row] = await this.db
      .select({ chat: socialAccounts.networkAccountId })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.id, socialAccountId), eq(socialAccounts.accountId, accountId), eq(socialAccounts.network, 'telegram'), offered ? undefined : ne(socialAccounts.status, 'disconnected')));
    return row?.chat;
  }

  /**
   * The channels and groups a Telegram bot was added to in the last 24 hours, for the person to pick one. The token
   * is used for this one read and never stored or logged. Counts as a connect try.
   */
  @Post('telegram/chats')
  @HttpCode(200)
  async telegramChats(@Req() request: object, @Body() body: unknown): Promise<TelegramChats> {
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const token = botTokenOf(input);
    await this.countTry(currentAccount(request));
    if (!this.networks.keys) throw new HttpException({ message: `Social accounts are not turned on for this copy of Builtiz. ${NOTHING}` }, 503);
    const connector = this.networks.connectors.telegram;
    if (!offeredTo(this.networks, currentAccount(request)).includes('telegram') || !connector.findChats) throw new NotFoundException(`Builtiz can't connect that network. ${NOTHING}`);
    try {
      return { chats: await connector.findChats(token, this.networks.base) };
    } catch (error) {
      if (error instanceof ConnectorRefused) throw new BadRequestException(refusedAnswer(error.problem, 'telegram', error.retryAfterSeconds));
      throw error;
    }
  }

  /**
   * A social account's picture at `avatarUrl` did not load in the person's browser: read it again from the network
   * (lib/account-picture.ts sends this once per address). Safe twice: an address no longer saved reads nothing.
   */
  @Post('picture')
  @HttpCode(200)
  async pictureFailed(@Req() request: object, @Body() body: unknown): Promise<PictureRead> {
    const raw = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).avatarUrl : undefined;
    if (typeof raw !== 'string' || raw === '' || raw.length > 2048 || raw.includes('\u0000')) {
      throw new BadRequestException({ message: "That isn't a picture's address. Nothing was changed. Send `avatarUrl` as the address of the picture that did not load." });
    }
    return readPictureAgain(this.db, this.networks, currentAccount(request), raw);
  }

  @Post(':id/profile/check')
  @HttpCode(200)
  async profileCheck(@Req() request: object, @Param('id') id: string): Promise<ProfileCheck> {
    return { profile: UUID.test(id) ? await checkProfile(this.db, this.networks, currentAccount(request), id) : null };
  }

  @Post(':id/picture/refresh')
  @HttpCode(200)
  async refreshPhoto(@Req() request: object, @Param('id') id: string): Promise<PictureRead> {
    return UUID.test(id) ? refreshPicture(this.db, this.networks, currentAccount(request), id) : { socialAccount: null };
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
    // A network not offered here takes no new account; one already connected can still be reconnected (Telegram, until
    // its live check passes: TELEGRAM_OFFERED).
    if (network === 'telegram' && !offeredTo(this.networks, currentAccount(request)).includes('telegram') && typeof input.socialAccountId !== 'string') {
      throw new NotFoundException(`Builtiz can't connect that network. ${NOTHING}`);
    }
    // Telegram's form sends the chat and the bot's token; every other network here, a handle and an app password.
    const { handle, appPassword } = network === 'telegram' ? await telegramInput(input, (id) => this.telegramChatOf(currentAccount(request), id)) : input;
    if (typeof handle !== 'string' || handle.trim() === '' || handle.length > 300) throw new BadRequestException({ message: refusal('handle_shape', 'bluesky'), problem: 'handle_shape' });
    if (typeof appPassword !== 'string' || appPassword.trim() === '' || appPassword.length > 300) {
      throw new BadRequestException({ message: refusal('main_password', 'bluesky'), problem: 'main_password' });
    }
    const accountId = currentAccount(request);
    await this.countTry(accountId);

    const result = await connect(this.db, this.queue, this.networks, accountId, network as SocialNetwork, { handle, password: appPassword });
    if (result.kind === 'unavailable') throw new HttpException({ message: `${RULES[network as SocialNetwork].name} connections are unavailable for this workspace. ${NOTHING}` }, 503);
    if (result.kind === 'turned_off') {
      throw new HttpException({ message: `Social accounts are not turned on for this copy of Builtiz. ${NOTHING}` }, 503);
    }
    if (result.kind === 'refused') {
      reportConnectFailed(this.db, accountId, network as SocialNetwork, result.problem);
      throw new BadRequestException(refusedAnswer(result.problem, network as SocialNetwork, result.retryAfterSeconds));
    }
    return {
      account: toSocialAccount(result.row, result.stillOnHold, await readDestinationDisplayName(this.db, result.row)),
      scheduledAgain: result.scheduledAgain,
      nextAt: result.nextAt?.toISOString() ?? null,
      stillOnHold: result.stillOnHold,
    };
  }

  /**
   * Starts a connect, or a reconnect (`socialAccountId`), on a network that signs people in on its own page
   * (LinkedIn). Answers the address to send the person to. `returnPath` is the page of Builtiz to come back to.
   */
  @Post(':network/start')
  @HttpCode(200)
  async start(@Req() request: object, @Param('network') network: string, @Body() body: unknown): Promise<ConnectStart> {
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network) || !signsInOnItsPage(network as SocialNetwork)) {
      throw new NotFoundException(`Builtiz can't connect that network this way. ${NOTHING}`);
    }
    const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const socialAccountId = input.socialAccountId;
    if (socialAccountId !== undefined && socialAccountId !== null && (typeof socialAccountId !== 'string' || !UUID.test(socialAccountId))) {
      throw new NotFoundException(`Builtiz couldn't find this social account. ${NOTHING}`);
    }
    const address = input.address;
    if (address !== undefined && address !== null && (typeof address !== 'string' || address.length > 300)) throw new BadRequestException({ message: refusal('address_shape', network as SocialNetwork), problem: 'address_shape' });
    const name = RULES[network as SocialNetwork].name;
    const accountId = currentAccount(request);
    await this.countTry(accountId);
    const result = await startConnect(
      this.db,
      this.networks,
      accountId,
      network as SocialNetwork,
      { socialAccountId: socialAccountId?.toLowerCase() ?? null, returnPath: input.returnPath, address: address ?? null },
      this.returnTo(network as SocialNetwork),
    );
    if (result.kind === 'started') return { address: result.address };
    if (result.kind === 'refused') {
      reportConnectFailed(this.db, accountId, network as SocialNetwork, result.problem);
      throw new BadRequestException({ message: refusal(result.problem, network as SocialNetwork), problem: result.problem });
    }
    if (result.kind === 'turned_off') throw new HttpException({ message: `Social accounts are not turned on for this copy of Builtiz. ${NOTHING}` }, 503);
    if (result.kind === 'not_offered') {
      const reason = this.networks.reconnectable?.includes(network as SocialNetwork)
        ? `${name} connections are unavailable for this workspace.`
        : `${name} is not set up on this copy of Builtiz.`;
      throw new HttpException({ message: `${reason} ${NOTHING}` }, 503);
    }
    throw new NotFoundException(`Builtiz couldn't find this social account. ${NOTHING}`);
  }

  /**
   * Where the network sends the person back, with a code, or with why they did not finish. The connect is
   * finished here, and the browser goes back to the page it started from, which says what happened.
   */
  @Get(':network/return')
  @Redirect()
  async return(
    @Req() request: object,
    @Param('network') network: string,
    @Query('state') state: unknown,
    @Query('code') code: unknown,
    @Query('error') error: unknown,
  ): Promise<{ url: string; statusCode: number }> {
    const back = (path: string, params: Record<string, string>) => {
      const url = new URL(path, this.signInConfig.appUrl);
      // A previous result in the return path belongs to a different attempt.
      for (const key of ['network', 'connected', 'again', 'held', 'problem', 'repairAccount', 'newConnect']) url.searchParams.delete(key);
      // A different account's form or permission panel may have been open when this attempt began.
      if (url.pathname === '/social-accounts') {
        for (const key of ['access', 'connect', 'reconnect']) url.searchParams.delete(key);
      }
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      return { url: url.toString(), statusCode: 303 };
    };
    if (!(SOCIAL_NETWORKS as readonly string[]).includes(network) || !signsInOnItsPage(network as SocialNetwork)) return back('/social-accounts', {});
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    let finished: Awaited<ReturnType<typeof finishConnect>>;
    const accountId = currentAccount(request);
    try {
      finished = await finishConnect(
      this.db,
      this.queue,
      this.networks,
      accountId,
      network as SocialNetwork,
        { state: text(state), code: text(code), error: text(error) },
        this.returnTo(network as SocialNetwork),
      );
    } catch (failure) {
      // Anything unexpected (the database, an answer LinkedIn sent that could not be read): the person still comes
      // back to Builtiz, told plainly that nothing was connected, never to an error page.
      console.error(networkFailureLine({ kind: 'return_unfinished', network: network as SocialNetwork }));
      return back('/social-accounts', { network, problem: 'network_unreachable' });
    }
    const { result, returnPath } = finished;
    if (result.kind === 'connected') {
      return back(returnPath, { network, connected: result.row.id, again: String(result.scheduledAgain), held: String(result.stillOnHold) });
    }
    if (result.kind === 'unavailable') return back(returnPath, { network, problem: result.problem });
    // Only a return that finished a start counts: a reload of the same address finds no start and is not a new try.
    if (result.kind === 'refused' && finished.startId) reportConnectFailed(this.db, accountId, network as SocialNetwork, result.problem, finished.startId);
    return back(returnPath, {
      network,
      problem: result.kind === 'refused' ? result.problem : 'network_unreachable',
      ...(result.kind === 'refused' && finished.repairAccount ? { repairAccount: finished.repairAccount } : {}),
      ...(result.kind === 'refused' && finished.newConnect ? { newConnect: '1' } : {}),
    });
  }

  /**
   * Names an account on a network that names nothing itself (a Discord channel), asked once after connecting. The
   * same name sent twice is the same change.
   */
  @Put(':id/name')
  async name(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<AccountName> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const raw = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).name : undefined;
    const name = typeof raw === 'string' ? raw.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
    // eslint-disable-next-line no-control-regex
    if (name === '' || Array.from(name).length > ACCOUNT_NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new BadRequestException({ message: `Give it a name of 1 to ${ACCOUNT_NAME_MAX} characters. Nothing was changed.` });
    }
    const row = await nameAccount(this.db, this.networks, currentAccount(request), id.toLowerCase(), name);
    if (!row) throw notFound();
    const displayName = await readDestinationDisplayName(this.db, row);
    return { id: row.id, name: displayName, ...(row.telegramLabel ? { telegramLabel: row.telegramLabel, telegramChatTitle: telegramChatTitle(row) } : {}) };
  }

  /**
   * What this social account may choose for a post now, read from its network each time (TikTok's tab). Not found for
   * another person's account, and for a network with no choices of its own.
   */
  @Get(':id/choices')
  async choices(@Req() request: object, @Param('id') id: string): Promise<AccountChoices> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account.");
    if (!UUID.test(id)) throw notFound();
    const read = await readAccountChoices(this.db, this.networks, currentAccount(request), id.toLowerCase());
    if (read === 'not_found') throw notFound();
    const name = 'TikTok';
    if (read === 'ended') throw new ConflictException(`${name} ended Builtiz's sign-in. Reconnect ${name}, then choose again.`);
    if (read === 'unreachable') throw new ServiceUnavailableException(`Builtiz couldn't reach ${name} to read this account's choices. Try again in 1 minute.`);
    return read;
  }

  /**
   * Disconnect. Its scheduled posts go on hold and are kept; connecting the same account again schedules them.
   * `accessEnded` false: the network did not confirm Builtiz's access ended, so the screen points to its own page.
   */
  @Delete(':id')
  async disconnect(@Req() request: object, @Param('id') id: string): Promise<{ onHold: number; accessEnded: boolean }> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const result = await disconnect(this.db, this.networks, currentAccount(request), id.toLowerCase());
    if (result.kind === 'not_found') throw notFound();
    return { onHold: result.onHold, accessEnded: result.accessEnded };
  }

  /** Sets the account's scheduled posts that go to the test network to post on this social account, at their own times. */
  @Post(':id/test-network-posts')
  @HttpCode(200)
  async adopt(@Req() request: object, @Param('id') id: string): Promise<{ moved: number; undo: string | null }> {
    const notFound = () => new NotFoundException("Builtiz couldn't find this social account, or it is not connected. Nothing was changed.");
    if (!UUID.test(id)) throw notFound();
    const accountId = currentAccount(request);
    const result = await adoptTestPosts(this.db, this.queue, accountId, id.toLowerCase(), placeChecker(this.networks));
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'refused') throw new BadRequestException(refusalSentence(result, 'Nothing was moved.'));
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
    return { moved: await undoAdoptTestPosts(this.db, this.queue, accountId, id.toLowerCase(), postIds) };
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

/**
 * `social_account_connect_failed`: a network, or its server, refused a connect. Form checks before any network
 * is asked (a handle's shape, too many tries) are not counted. A return from a network's page is seeded by its start;
 * a typed connect is its own try, so its id is random.
 */
function reportConnectFailed(db: Database, accountId: string, network: SocialNetwork, problem: ConnectProblem, startId?: string): void {
  sendEvent(db, accountId, 'social_account_connect_failed', { network, reason: problem }, { seed: startId ?? randomUUID(), at: new Date() });
}
