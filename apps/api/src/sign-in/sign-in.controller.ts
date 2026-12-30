import { disconnectEveryAssistant } from '../assistants.js';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import type { Device, Me, SignInOptions } from '@builtiz/contracts';
import { accounts, authSignInMethods, authUsers, type Database } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { fromNodeHeaders } from 'better-auth/node';
import { signedIn } from '../account.js';
import { emailRefused } from '../mail-webhook.js';
import { DB, MAILER, NETWORKS as POSTING_NETWORKS, SIGN_IN, SIGN_IN_CONFIG } from '../tokens.js';
import { NOT_YOURS_YET, type SignIn } from './auth.js';
import { hostedSignupsHavePlan } from '../billing/billing-agree.js';
import type { Networks } from '../networks/social-accounts.js';
import { NETWORKS, type SignInConfig } from './config.js';
import { listDevices, signOutDevice } from './devices.js';
import { emails, type Mailer } from './mailer.js';
import { countPeople, isFirstPersonCode, issuePass, PASS_COOKIE, PASS_LIVES_SECONDS } from './first-person.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A first password can be set for this long after signing in. */
const SET_PASSWORD_WITHIN_MS = 10 * 60 * 1000;

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  append(name: string, value: string): unknown;
}

/** The routes Builtiz adds beside the sign-in library's own (which answer under /api/auth). */
@Controller()
export class SignInController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(SIGN_IN) private readonly signIn: SignIn,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(POSTING_NETWORKS) private readonly postingNetworks: Networks,
  ) {}

  /** Who is signed in, and which account they work in. */
  @Get('me')
  async me(@Req() request: object): Promise<Me> {
    const who = signedIn(request);
    const [account] = await this.db
      .select({ timeZone: accounts.timeZone, assistantPostEmails: accounts.assistantPostEmails, deletionRequestedAt: accounts.deletionRequestedAt, emailRefused })
      .from(accounts)
      .leftJoin(authUsers, eq(authUsers.id, who.userId))
      .where(eq(accounts.id, who.accountId));
    return { user: { id: who.userId, email: who.email, name: who.name }, accountId: who.accountId, timeZone: account?.timeZone ?? null, assistantPostEmails: account?.assistantPostEmails ?? true, emailRefused: account?.emailRefused ?? false, deletionPending: Boolean(account?.deletionRequestedAt) };
  }

  /** The browsers this person is signed in on. */
  @Get('devices')
  devices(@Req() request: object): Promise<Device[]> {
    const who = signedIn(request);
    return listDevices(this.db, who.userId, who.sessionToken);
  }

  /** Signs one other device out. Another person's device, or one already gone, answers "not found". */
  @Delete('devices/:id')
  @HttpCode(204)
  async signOutDevice(@Req() request: object, @Param('id') id: string): Promise<void> {
    const who = signedIn(request);
    const gone = UUID.test(id) && (await signOutDevice(this.db, who.userId, id, who.sessionToken));
    if (!gone) throw new NotFoundException("Builtiz couldn't find this device. It may already be signed out.");
  }

  /** What the sign-in screen shows: whether an account can be created, which networks are set up, whether email works. */
  @Get('sign-in-options')
  async options(): Promise<SignInOptions> {
    const { signUps } = this.config;
    const nobodyYet = signUps === 'first-person' && (await countPeople(this.db, { confirmedOnly: Boolean(this.config.mail) })) === 0;
    const open = signUps === 'open' && await hostedSignupsHavePlan(this.db, this.config.appUrl, this.postingNetworks.billing?.mode ?? 'off');
    return {
      signUps: open ? 'open' : nobodyYet ? 'set_up' : 'closed',
      networks: NETWORKS.filter((network) => this.config.networks[network]),
      email: Boolean(this.config.mail),
    };
  }

  /**
   * The first-person code, typed on the set-up screen. A right code gives this
   * browser 15 minutes to create the first account. It does not use the code up.
   */
  @Post('setup')
  @HttpCode(204)
  async setup(@Body() body: unknown, @Res({ passthrough: true }) response: HttpResponse): Promise<void> {
    const code = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).code : undefined;
    if (typeof code !== 'string' || code.length > 100 || !(await isFirstPersonCode(this.db, code, { confirmedOnly: Boolean(this.config.mail) }))) {
      throw new BadRequestException("That code doesn't match the one in the log, so nothing was changed. Send `code` as it is written there.");
    }
    const secure = this.config.appUrl.startsWith('https://') ? '; Secure' : '';
    response.append(
      'set-cookie',
      `${PASS_COOKIE}=${issuePass(this.config.secret, code)}; Path=/; Max-Age=${PASS_LIVES_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
    );
  }

  /**
   * A first password for someone who joined with a network. Someone who has a
   * password changes it with their current one instead. A stolen cookie must
   * not be enough to add a password, so this works only shortly after signing
   * in, tells the owner by email, and signs out every other device.
   */
  @Post('password')
  @HttpCode(204)
  async setPassword(@Req() request: HttpRequest, @Body() body: unknown): Promise<void> {
    const who = signedIn(request);
    const password = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).password : undefined;
    if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
      throw new BadRequestException('A password needs 10 to 128 characters. Nothing was changed.');
    }
    const headers = fromNodeHeaders(request.headers);
    const methods = await this.db.select({ method: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, who.userId));
    if (methods.some((row) => row.method === 'credential')) {
      throw new BadRequestException('This account already has a password, so nothing was changed. Change it with your current password.');
    }
    const session = await this.signIn.api.getSession({ headers });
    if (!session || Date.now() - new Date(session.session.createdAt).getTime() > SET_PASSWORD_WITHIN_MS) {
      throw new ForbiddenException('Sign in again, then set a password. Nothing was changed.');
    }
    // As for a changed password (auth.ts): an account never confirmed gets its password from its email's owner only.
    if (this.config.mail && !session.user.emailVerified) throw new ForbiddenException(NOT_YOURS_YET);
    await this.signIn.api.setPassword({ body: { newPassword: password }, headers });
    await this.signIn.api.revokeOtherSessions({ headers });
    // As for a changed or reset password: an assistant someone else connected does not outlive it.
    const disconnected = await disconnectEveryAssistant(this.db, who.userId);
    // Not waited for: the password is set whether or not the mail service answers.
    if (this.config.mail) void this.mailer.send(emails.passwordChanged(who.email, this.config.appUrl, disconnected)).catch(() => undefined);
  }
}
