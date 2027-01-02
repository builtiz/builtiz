import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { ASSISTANT_REQUEST_ENDED, type Assistant, type AssistantRedirect, type AssistantRequest } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { fromNodeHeaders } from 'better-auth/node';
import { currentAccount, signedIn } from './account.js';
import { allowAssistant, approveCode, assistantClient, changeAssistant, codeIsWaiting, COMMAND_LINE, denyCode, describeAssistantAccess, disconnectAssistant, listAssistants, readUserCode, type AssistantClient, type ConsentReview } from './assistants.js';
import { COMMAND_LINE_CLIENT_ID, scopesFor } from './sign-in/assistant-sign-in.js';
import { createSignIn, type SignIn } from './sign-in/auth.js';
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

function requestedScopes(query: string): string[] | undefined {
  return new URLSearchParams(query).get('scope')?.split(' ').filter(Boolean);
}

/** Only an explicit draft request limits the screen. Omitted scopes keep the usual choice. */
function draftsOnlySignIn(query: string): boolean {
  const scopes = requestedScopes(query);
  return !!scopes?.includes('drafts') && !scopes.includes('posts');
}

/** A terminal's code that is mistyped, used, or past its 10 minutes. */
const CODE_ENDED = "This code can't be used: it may be mistyped, already used, or more than 10 minutes old. Nothing was connected. Run builtiz login again for a new code.";

function readCode(value: unknown): string {
  const code = readUserCode(value);
  if (!code) throw new BadRequestException(CODE_ENDED);
  return code;
}

const CONSENT_CHANGED = 'Nothing was connected. Reload this screen or re-enter the command line code and review the current access.';
type ReviewedAssistantRequest = AssistantRequest & { accountId: string; accessVersion: string };

function readConsentReview(input: Record<string, unknown>, accountId: string, client: Pick<AssistantClient, 'name' | 'address'>): ConsentReview {
  const expected = input.expectedClient;
  if (input.expectedAccountId !== accountId || typeof input.expectedVersion !== 'string' || input.expectedVersion.length > 100 ||
      typeof expected !== 'object' || expected === null || Array.isArray(expected) ||
      !('name' in expected) || !('address' in expected) || expected.name !== client.name || expected.address !== client.address) {
    throw new ConflictException(CONSENT_CHANGED);
  }
  const version = input.expectedVersion;
  if (input.expectedAccess === null) return { version, access: null };
  if (input.expectedAccess === undefined) throw new ConflictException(CONSENT_CHANGED);
  const snapshot = fields(input.expectedAccess);
  if (typeof snapshot.id !== 'string' || !UUID.test(snapshot.id) || typeof snapshot.name !== 'string' || typeof snapshot.address !== 'string' ||
      (snapshot.canReadSavedContent !== undefined && typeof snapshot.canReadSavedContent !== 'boolean')) {
    throw new ConflictException(CONSENT_CHANGED);
  }
  return { version, access: {
    id: snapshot.id, name: snapshot.name, address: snapshot.address,
    canPost: readCanPost(snapshot.canPost, true)!,
    // Older screens may approve existing off access. If it is on, a missing value triggers a fresh review.
    canReadSavedContent: snapshot.canReadSavedContent === true,
    socialAccountIds: readSocialAccountIds(snapshot.socialAccountIds, true)!,
  } };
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
  async describe(@Req() request: object, @Query('request') query: unknown): Promise<ReviewedAssistantRequest> {
    const accountId = currentAccount(request);
    const signed = readRequest(query);
    const client = await this.clientOf(signed);
    return {
      name: client.name, address: client.address, ...await describeAssistantAccess(this.db, accountId, client.clientId),
      ...(draftsOnlySignIn(signed) ? { draftsOnlySignIn: true } : {}),
    };
  }

  /** Older screens must reload to prove which account and access the person reviewed. */
  @Post(['allow', 'code'])
  refuseUnreviewedConsent(): never {
    throw new ConflictException(CONSENT_CHANGED);
  }

  /** The browser gets its code only after the reviewed access and the library's consent commit together. */
  @Post('allow/reviewed')
  @HttpCode(200)
  async allow(@Req() request: object, @Body() body: unknown): Promise<AssistantRedirect> {
    return this.allowReviewed(request, body, false);
  }

  /** A drafts-only screen must reach an API that preserves the other sign-ins' posting access. */
  @Post('allow/drafts-reviewed')
  @HttpCode(200)
  async allowDrafts(@Req() request: object, @Body() body: unknown): Promise<AssistantRedirect> {
    return this.allowReviewed(request, body, true);
  }

  private async allowReviewed(request: object, body: unknown, draftsOnlyRoute: boolean): Promise<AssistantRedirect> {
    const who = signedIn(request);
    const input = fields(body);
    const query = readRequest(input.request);
    const canPost = readCanPost(input.canPost, true)!;
    const socialAccountIds = readSocialAccountIds(input.socialAccountIds, true)!;
    // Kept only with posting chosen, the only time the screen shows the box; "Drafts only" leaves the setting as it is.
    const assistantPostEmails = readAssistantPostEmails(input.assistantPostEmails);
    const client = await this.clientOf(query);
    const review = readConsentReview(input, who.accountId, client);
    const keepPostingAccess = draftsOnlySignIn(query);
    if ((draftsOnlyRoute && !keepPostingAccess) || (keepPostingAccess && assistantPostEmails !== undefined)) throw new ConflictException(CONSENT_CHANGED);
    let url = '';
    const allowed = await allowAssistant(this.db, {
      accountId: who.accountId, userId: who.userId, client, canPost, socialAccountIds, review, keepPostingAccess,
      ...(canPost ? { assistantPostEmails } : {}),
      claim: async (tx) => {
        const verified = await this.clientOf(query, tx);
        if (verified.name !== client.name || verified.address !== client.address) throw new ConflictException(CONSENT_CHANGED);
        // Make a per-call adapter on the open connection. Holding the access lock never requires a second pool slot.
        url = await this.consent(request, query, true, canPost, createSignIn({ db: tx, config: this.config, mailer: this.mailer }));
        return true;
      },
    });
    if (allowed === 'access_changed') throw new ConflictException(CONSENT_CHANGED);
    if (allowed === 'request_ended') throw new BadRequestException(EXPIRED);
    if (allowed === 'unknown_social_account') {
      throw new BadRequestException(`One of those social accounts is not connected, so ${client.name} was not connected. Choose from your connected social accounts.`);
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

  /**
   * What the screen shows for a terminal's code (`builtiz login`): Builtiz's own command line, and what it may do today
   * if connected. Only a code still waiting is described.
   */
  @Get('code')
  async describeCode(@Req() request: object, @Query('userCode') typed: unknown): Promise<ReviewedAssistantRequest> {
    const accountId = currentAccount(request);
    if (!(await codeIsWaiting(this.db, readCode(typed)))) throw new BadRequestException(CODE_ENDED);
    return { ...COMMAND_LINE, ...await describeAssistantAccess(this.db, accountId, COMMAND_LINE_CLIENT_ID) };
  }

  /**
   * Allow, for a terminal's code: the assistant's row and the code's yes in one transaction, so neither is kept
   * without the other. The command line collects its key at its next poll.
   */
  @Post('code/reviewed')
  @HttpCode(200)
  async allowCode(@Req() request: object, @Body() body: unknown): Promise<{ allowed: true }> {
    const who = signedIn(request);
    const input = fields(body);
    const code = readCode(input.userCode);
    const canPost = readCanPost(input.canPost, true)!;
    const socialAccountIds = readSocialAccountIds(input.socialAccountIds, true)!;
    const assistantPostEmails = readAssistantPostEmails(input.assistantPostEmails);
    const client: AssistantClient = { clientId: COMMAND_LINE_CLIENT_ID, ...COMMAND_LINE };
    const allowed = await allowAssistant(this.db, {
      accountId: who.accountId,
      userId: who.userId,
      client,
      canPost,
      socialAccountIds,
      review: readConsentReview(input, who.accountId, client),
      ...(canPost ? { assistantPostEmails } : {}),
      claim: (tx) => approveCode(tx, code, who.userId, canPost),
    });
    if (allowed === 'unknown_social_account') {
      throw new BadRequestException(`One of those social accounts is not connected, so ${client.name} was not connected. Choose from your connected social accounts.`);
    }
    if (allowed === 'access_changed') throw new ConflictException(CONSENT_CHANGED);
    if (allowed === 'request_ended') throw new BadRequestException(CODE_ENDED);
    if (this.config.mail) {
      const settingsLink = `${this.config.appUrl}/settings#ai-assistants`;
      // Every computer shares one "Command line": another one signing in is always told, with what it may now do.
      const email = allowed.wasConnected
        ? emails.commandLineSignedIn(who.email, { settingsLink, mayDoMore: allowed.widened })
        : allowed.widened
          ? emails.assistantMayDoMore(who.email, { name: client.name, address: client.address, canPost, settingsLink })
          : undefined;
      if (email) void this.mailer.send(email).catch(() => console.error(`[api] An email could not be sent: ${email.subject}`));
    }
    return { allowed: true };
  }

  /** Not now, for a terminal's code: the command line is told no, and nothing is kept. */
  @Post('code/deny')
  @HttpCode(200)
  async denyCode(@Req() request: object, @Body() body: unknown): Promise<{ allowed: false }> {
    const who = signedIn(request);
    if (!(await denyCode(this.db, readCode(fields(body).userCode), who.userId))) throw new BadRequestException(CODE_ENDED);
    return { allowed: false };
  }

  /** Saves the access edit only if it still matches what the person reviewed. */
  @Patch(':id/access')
  async changeAccess(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Assistant> {
    return this.saveAccess(request, id, body, true);
  }

  /** Lets older clients turn off posting. Editing where an assistant can post requires a review. */
  @Patch(':id')
  async change(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Assistant> {
    return this.saveAccess(request, id, body, false);
  }

  private async saveAccess(request: object, id: string, body: unknown, requireReview: boolean): Promise<Assistant> {
    const accountId = currentAccount(request);
    const input = fields(body);
    const canPost = readCanPost(input.canPost, false);
    const socialAccountIds = readSocialAccountIds(input.socialAccountIds, false);
    const canReadSavedContent = input.canReadSavedContent;
    if (canReadSavedContent !== undefined && (!requireReview || typeof canReadSavedContent !== 'boolean')) {
      throw new BadRequestException('Review saved template and group access in Settings. Nothing was changed.');
    }
    if (requireReview && input.expectedAccess === undefined) {
      throw new BadRequestException('Review the current assistant before saving. Nothing was changed.');
    }
    const before = input.expectedAccess === undefined ? undefined : fields(input.expectedAccess);
    if (!before && canPost !== false) {
      throw new ConflictException('Nothing was changed. Reload Settings and review which accounts this assistant may post to.');
    }
    // A failed account lookup must never reactivate the old selection.
    if (canPost === true && !socialAccountIds) {
      throw new BadRequestException('Nothing changed. Reload the social accounts and choose where this assistant may post.');
    }
    if (before && (typeof before.address !== 'string' || typeof before.name !== 'string')) throw new BadRequestException('Review the current assistant before saving.');
    const changed = await changeAssistant(this.db, accountId, id, {
      ...(canPost !== undefined ? { canPost } : {}),
      ...(typeof canReadSavedContent === 'boolean' ? { canReadSavedContent } : {}),
      // An older editor may send a stale account selection alongside a revoke.
      ...(before && socialAccountIds ? { socialAccountIds } : {}),
      ...(before ? { expectedAccess: {
        address: before.address as string,
        name: before.name as string,
        canPost: readCanPost(before.canPost, true)!,
        ...(typeof before.canReadSavedContent === 'boolean' ? { canReadSavedContent: before.canReadSavedContent } : {}),
        socialAccountIds: readSocialAccountIds(before.socialAccountIds, true)!,
      } } : {}),
    });
    if (changed === 'access_changed') {
      throw new ConflictException("This assistant’s access changed while you were reviewing it. Nothing was saved. Review the current accounts and try again.");
    }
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
  private async clientOf(query: string, db = this.db): Promise<AssistantClient> {
    if (!(await verifyOAuthQueryParams(query, this.config.secret).catch(() => false))) throw new BadRequestException(EXPIRED);
    const params = new URLSearchParams(query);
    const clientId = params.get('client_id');
    const redirectUri = params.get('redirect_uri');
    const client = clientId && redirectUri ? await assistantClient(db, clientId, redirectUri) : undefined;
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
  private async consent(request: object, query: string, accept: boolean, canPost: boolean, signIn = this.signIn): Promise<string> {
    const asked = requestedScopes(query);
    const allowed = scopesFor(canPost);
    const scope = (asked ?? allowed).filter((name) => allowed.includes(name)).join(' ');
    const headers = fromNodeHeaders((request as HttpRequest).headers);
    // The library's own type for its plugins' routes is not exported in a form a build can name (auth.ts, `SignIn`).
    const api = signIn.api as unknown as { oauth2Consent(input: unknown): Promise<unknown> };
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
