import { BadRequestException, Body, Controller, HttpCode, HttpException, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { earlyAccessEmail, type EarlyAccessSaved } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { countTry, saveEmail } from './early-access.js';
import { CLIENT_ADDRESS_HEADER } from './sign-in/auth.js';
import { DB } from './tokens.js';

const NOT_AN_EMAIL = 'Check this email address. Nothing was saved.';

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  setHeader(name: string, value: string): unknown;
}

@Controller('early-access')
export class EarlyAccessController {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * "Email me at launch", from the public pages: open to anyone (in `OPEN_PATHS`), since nobody has an account
   * yet. Every try counts toward the limits, a refused one too. The answer is the same whether or not the address
   * was already on the list.
   */
  @Post()
  @HttpCode(200)
  async save(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse, @Body() body: unknown): Promise<EarlyAccessSaved> {
    // Set for every call before the routes (app.module.ts): the proxy's word for the caller, else the connection's.
    const caller = request.headers[CLIENT_ADDRESS_HEADER];
    const counted = await countTry(this.db, typeof caller === 'string' ? caller : '');
    if (!counted.allowed) {
      response.setHeader('retry-after', String(counted.retryAfterSeconds));
      const message =
        counted.who === 'address'
          ? 'Too many emails were sent from here. Yours was not saved. Try again in 1 hour.'
          : 'Builtiz is taking many emails right now. Yours was not saved. Try again in 1 hour.';
      throw new HttpException({ message }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const email = earlyAccessEmail(fields.email);
    if (!email) throw new BadRequestException(NOT_AN_EMAIL);
    await saveEmail(this.db, email);
    return { saved: true };
  }
}
