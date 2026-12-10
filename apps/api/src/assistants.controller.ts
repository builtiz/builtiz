import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { ASSISTANT_REQUEST_ENDED, type Assistant, type AssistantRedirect, type AssistantRequest } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { fromNodeHeaders } from 'better-auth/node';
import { currentAccount, signedIn } from './account.js';
import { allowAssistant, assistantClient, changeAssistant, connectedAssistant, disconnectAssistant, forgetYes, listAssistants, ownSocialAccounts, type AssistantClient } from './assistants.js';
import { scopesFor } from './sign-in/assistant-sign-in.js';
import type { SignIn } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';
import { emails, type Mailer } from './sign-in/mailer.js';
import { DB, MAILER, SIGN_IN, SIGN_IN_CONFIG } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** More social accounts than any account can connect. */
const SOCIAL_ACCOUNTS_MAX = 50;
/** A sign-in request is a signed address query; a real one is well under this. */
const REQUEST_MAX = 8_000;

const NOT_FOUND = "Builtiz couldn't find this AI assistant. It may already be disconnected.";
/** The request to connect has passed its 10 minutes, was used, or was changed on the way. */
const EXPIRED = ASSISTANT_REQUEST_ENDED;

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}

function fields(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException("Builtiz couldn't read the request, so nothing was changed. Send a JSON object.");
  }
  return body as Record<string, unknown>;
}

function readCanPost(value: unknown, required: boolean): boolean | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'boolean') {
    throw new BadRequestException("Builtiz couldn't read what the AI assistant may do, so nothing was changed. Send `canPost` as true or false.");
  }
  return value;
}

function readSocialAccountIds(value: unknown, required: boolean): string[] | undefined {
  if (value === undefined && !required) return undefined;
  if (!Array.isArray(value) || value.length > SOCIAL_ACCOUNTS_MAX || !value.every((id) => typeof id === 'string' && UUID.test(id))) {
    throw new BadRequestException("Builtiz couldn't read which social accounts you chose, so nothing was changed. Send `socialAccountIds` as a list of the ids of your social accounts.");
  }
  return [...new Set((value as string[]).map((id) => id.toLowerCase()))];
}

/** The permission screen's "Email me before an AI assistant posts", sent only with posting chosen and the box changed; the account's setting. */
function readAssistantPostEmails(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new BadRequestException("Builtiz couldn't read the email setting, so nothing was connected. Send `assistantPostEmails` as true or false.");
  }
  return value;
}

function readRequest(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > REQUEST_MAX || value.includes('\u0000')) throw new BadRequestException(EXPIRED);
  return value.startsWith('?') ? value.slice(1) : value;
}

const UNKNOWN_SOCIAL_ACCOUNT = 'One of those social accounts is not connected, so nothing was changed. Choose from your connected social accounts.';

/**
 * Settings > AI assistants, and the permission screen an assistant opens when it connects (docs/architecture.md,
 * "AI assistants"). Every route here is a signed-in person's, through the web app, like the rest of the API.
 */
@Controller('assistants')
export class AssistantsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(SIGN_IN) private readonly signIn: SignIn,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  /** The account's connected assistants, newest first. */
  @Get()
  list(@Req() request: object): Promise<Assistant[]> {
    return listAssistants(this.db, currentAccount(request));
  }

  /** What the permission screen shows for a request to connect: the app asking, and what it may do today if connected. */
  @Get('allow')
  async describe(@Req() request: object, @Query('request') query: unknown): Promise<AssistantRequest> {
    const accountId = currentAccount(request);
    const client = await this.clientOf(readRequest(query));
    const connected = await connectedAssistant(this.db, accountId, client.clientId);
    return { name: client.name, address: client.address, connected: connected ?? null };
  }

  /**
   * Allow: the person's yes to the app, given to the sign-in library (which sends the browser back to the assistant
   * with a one-time code), and what the assistant may do, kept by Builtiz. The library's yes comes first: if keeping
   * ours then fails, the assistant holds a token that every call refuses, since no live row speaks for it.
   */
  @Post('allow')
  @HttpCode(200)
  async allow(@Req() request: object, @Body() body: unknown): Promise<AssistantRedirect> {
    const who = signedIn(request);
    const input = fields(body);
    const query = readRequest(input.request);
    const canPost = readCanPost(input.canPost, true)!;
    const socialAccountIds = readSocialAccountIds(input.socialAccountIds, true)!;
    // Kept only with posting chosen, the only time the screen shows the box; "Drafts only" leaves the setting as it is.
    const assistantPostEmails = readAssistantPostEmails(input.assistantPostEmails);
    const client = await this.clientOf(query);
    const notConnected = () =>
      new BadRequestException(`One of those social accounts is not connected, so ${client.name} was not connected. Choose from your connected social accounts.`);
    // Everything that can refuse is checked before the library is given the yes: once given, the app's next sign-in
    // skips this screen.
    if (!(await ownSocialAccounts(this.db, who.accountId, socialAccountIds))) throw notConnected();
    // Asked again for more (an assistant already connected): if this fails, the assistant keeps working as it was.
    const already = Boolean(await connectedAssistant(this.db, who.accountId, client.clientId));
    const url = await this.consent(request, query, true, canPost);
    // If Builtiz cannot keep its row now (a social account disconnected this instant, a database failure), the
    // library's yes is taken back, so the app is asked again rather than given a token every call refuses. An
    // assistant that was already connected keeps its tokens: only this new yes is forgotten.
    const undo = () => forgetYes(this.db, who.userId, client.clientId, { keepTokens: already });
    const allowed = await allowAssistant(this.db, { accountId: who.accountId, userId: who.userId, client, canPost, socialAccountIds, ...(canPost ? { assistantPostEmails } : {}) }).catch(async (error: unknown) => {
      await undo().catch(() => undefined);
      throw error;
    });
    if (allowed === 'unknown_social_account') {
      await undo();
      throw notConnected();
    }
    // A connected assistant allowed to do more is told to the person by email now, since the change applies at once:
    // they may not be the one who made it. A new one is told when its app collects its key (`markConnected`). Not
    // waited for: the change stands whether or not the mail service answers.
    if (allowed.widened && this.config.mail) {
      const email = emails.assistantMayDoMore(who.email, { name: client.name, address: client.address, canPost, settingsLink: `${this.config.appUrl}/settings#ai-assistants` });
      void this.mailer.send(email).catch(() => undefined);
    }
    return { url };
  }

  /** Not now: the assistant is told the person said no, and nothing is kept. */
  @Post('deny')
  @HttpCode(200)
  async deny(@Req() request: object, @Body() body: unknown): Promise<AssistantRedirect> {
    const query = readRequest(fields(body).request);
    await this.clientOf(query);
    return { url: await this.consent(request, query, false, false) };
  }

  /** Changes what a connected assistant may do, from Settings. Its next call follows the change. */
  @Patch(':id')
  async change(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Assistant> {
    const accountId = currentAccount(request);
    const input = fields(body);
    const canPost = readCanPost(input.canPost, false);
    const socialAccountIds = readSocialAccountIds(input.socialAccountIds, false);
    const changed = await changeAssistant(this.db, accountId, id, { ...(canPost !== undefined ? { canPost } : {}), ...(socialAccountIds ? { socialAccountIds } : {}) });
    if (changed === 'unknown_social_account') throw new BadRequestException(UNKNOWN_SOCIAL_ACCOUNT);
    if (!changed) throw new NotFoundException(NOT_FOUND);
    return changed;
  }

  /** Disconnect: the assistant's next call is refused, and it cannot get a new token. */
  @Delete(':id')
  @HttpCode(204)
  async disconnect(@Req() request: object, @Param('id') id: string): Promise<void> {
    if (!(await disconnectAssistant(this.db, currentAccount(request), id))) throw new NotFoundException(NOT_FOUND);
  }

  /** The app a signed request names. A request whose signature or time does not hold is refused in words. */
  private async clientOf(query: string): Promise<AssistantClient> {
    if (!(await verifyOAuthQueryParams(query, this.config.secret).catch(() => false))) throw new BadRequestException(EXPIRED);
    const params = new URLSearchParams(query);
    const clientId = params.get('client_id');
    const redirectUri = params.get('redirect_uri');
    const client = clientId && redirectUri ? await assistantClient(this.db, clientId, redirectUri) : undefined;
    if (client === 'unsafe_return') {
      throw new BadRequestException("Builtiz doesn't send a sign-in to the address this AI assistant gave, so nothing was connected. Its makers can use a web address or one on this computer.");
    }
    if (!client) throw new BadRequestException(EXPIRED);
    return client;
  }

  /**
   * Gives the person's answer to the sign-in library, inside the API: its own consent address is closed to browsers.
   * The scopes granted are the ones asked for that the person's choice allows. Answers where the browser goes next.
   */
  private async consent(request: object, query: string, accept: boolean, canPost: boolean): Promise<string> {
    const asked = new URLSearchParams(query).get('scope')?.split(' ').filter(Boolean);
    const allowed = scopesFor(canPost);
    const scope = (asked ?? allowed).filter((name) => allowed.includes(name)).join(' ');
    const headers = fromNodeHeaders((request as HttpRequest).headers);
    // The library's own type for its plugins' routes is not exported in a form a build can name (auth.ts, `SignIn`).
    const api = this.signIn.api as unknown as { oauth2Consent(input: unknown): Promise<unknown> };
    const answer = await api
      .oauth2Consent({ body: { accept, ...(accept ? { scope } : {}), oauth_query: query }, headers })
      .catch(() => {
        throw new BadRequestException(EXPIRED);
      });
    const url = (answer as { url?: unknown } | undefined)?.url;
    if (typeof url !== 'string') throw new BadRequestException(EXPIRED);
    return url;
  }
}
