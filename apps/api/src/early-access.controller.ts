import { ADDRESS_UNNAMED_HEADER } from './request-limit.js';
import { BadRequestException, Body, Controller, HttpCode, HttpException, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { earlyAccessEmail, type EarlyAccessSaved } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { countCaller, countEveryone, saveEmail, type Counted } from './early-access.js';
import { CLIENT_ADDRESS_HEADER } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';
import { DB, SIGN_IN_CONFIG } from './tokens.js';

const NOT_AN_EMAIL = 'Check this email address. Nothing was saved.';

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  setHeader(name: string, value: string): unknown;
}

function refuse(response: HttpResponse, counted: Extract<Counted, { allowed: false }>, message: string): never {
  response.setHeader('retry-after', String(counted.retryAfterSeconds));
  throw new HttpException({ message }, HttpStatus.TOO_MANY_REQUESTS);
}

@Controller('early-access')
export class EarlyAccessController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
  ) {}

  /**
   * "Email me at launch", from the public pages: open to anyone (in `OPEN_PATHS`), since nobody has an account
   * yet. Every try counts toward the caller's limit, a refused one too; only a well-formed address counts toward
   * everyone's. The answer is the same whether or not the address was already on the list.
   */
  @Post()
  @HttpCode(200)
  async save(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse, @Body() body: unknown): Promise<EarlyAccessSaved> {
    // Set for every call before the routes (app.module.ts): the proxy's word for the caller, else the connection's.
    const caller = request.headers[CLIENT_ADDRESS_HEADER];
    // Through the proxy with no caller named, the address is the proxy's own and everyone's: not counted
    // (request-limit.ts). Everyone's count below still holds.
    const unnamed = request.headers[ADDRESS_UNNAMED_HEADER] !== undefined;
    const mine = unnamed ? ({ allowed: true } as const) : await countCaller(this.db, typeof caller === 'string' ? caller : '', this.config.secret);
    if (!mine.allowed) refuse(response, mine, 'Builtiz got too many email addresses from here. Yours was not saved. Try again in 1 hour.');
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const email = earlyAccessEmail(fields.email);
    if (!email) throw new BadRequestException(NOT_AN_EMAIL);
    const everyone = await countEveryone(this.db);
    if (!everyone.allowed) refuse(response, everyone, 'Builtiz is getting too many email addresses right now. Yours was not saved. Try again in 1 hour.');
    await saveEmail(this.db, email);
    return { saved: true };
  }
}
