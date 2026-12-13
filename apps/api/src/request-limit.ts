import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import { addressKey, type CallLimits, type Counted } from './call-limit.js';
import { outageOver, reportOutage } from './error-reports.js';
import { CLIENT_ADDRESS_HEADER } from './sign-in/auth.js';

/**
 * Calls a minute to the API's own routes (drafts, posts, approvals, social accounts, settings, the open routes):
 * per account for a signed-in person, per caller's address for anyone else. A person never meets them: typing in
 * the editor saves a draft and asks the networks' checks about 170 times a minute at the very most, and two tabs
 * double that. A script that floods is refused from memory after its first minute's allowance (call-limit.ts): by its
 * address with no sign-in, by its sign-in cookie when signed in. Neither then reads the database. What stays: a
 * made-up sign-in cookie is looked up once per call before its address is counted, as before these limits. The sign-in library's routes and the MCP
 * server answer before these routes and have their own limits (auth.ts, mcp-server.ts).
 */
export const CALLS_PER_MINUTE = { account: 600, address: 300 } as const;
export type RequestLimits = { account: number; address: number };

export const TOO_MANY_REQUESTS = 'Builtiz is getting too many requests from you right now, so nothing was changed. Try again in 1 minute.';
const NOT_COUNTED = 'Builtiz could not answer right now, so nothing was changed. Try again in 1 minute.';

interface Answer {
  setHeader(name: string, value: string): unknown;
}

function tooMany(response: Answer, counted: Extract<Counted, { allowed: false }>): HttpException {
  response.setHeader('retry-after', String(counted.retryAfterSeconds));
  return new HttpException({ message: TOO_MANY_REQUESTS }, HttpStatus.TOO_MANY_REQUESTS);
}

export class RequestLimit {
  constructor(
    private readonly limits: CallLimits,
    private readonly perMinute: RequestLimits,
    /** Keys the hash a caller's address is kept as. */
    private readonly secret: string,
  ) {}

  /** The key of the caller's address, as the proxy named it or the connection has it (app.module.ts). */
  address(headers: Record<string, string | string[] | undefined>): string {
    const address = headers[CLIENT_ADDRESS_HEADER];
    return `api:${addressKey(typeof address === 'string' ? address : '', this.secret)}`;
  }

  /** Refuses an address already known to be over its limit, before anything is read from the database. Never for a call that may be a signed-in person's (signed-in.guard.ts). */
  refuseKnown(addressKeyOfCaller: string, response: Answer): void {
    const known = this.limits.refused(addressKeyOfCaller);
    if (known) throw tooMany(response, known);
  }

  /** One call by nobody signed in: an open route, or a call about to be told to sign in. */
  countAddress(addressKeyOfCaller: string, response: Answer): Promise<void> {
    return this.count(addressKeyOfCaller, this.perMinute.address, response);
  }

  /**
   * One call by a signed-in person, whatever address it came from. An account over its limit has the sign-in it came
   * with remembered (`signInKey`), so the flood's next calls are refused before the sign-in is read again.
   */
  async countAccount(accountId: string, signIn: string | undefined, response: Answer): Promise<void> {
    try {
      await this.count(`account:${accountId}`, this.perMinute.account, response);
    } catch (error) {
      const refused = this.limits.refused(`account:${accountId}`);
      if (signIn && refused) this.limits.remember(signIn, refused.retryAfterSeconds);
      throw error;
    }
  }

  /**
   * The name a sign-in is remembered under when its account is over the limit: a hash of the sign-in cookie alone
   * (other cookies do not change it), kept in memory only. None when the call carries no sign-in cookie.
   */
  signInKey(headers: Record<string, string | string[] | undefined>): string | undefined {
    const cookie = typeof headers.cookie === 'string' ? headers.cookie : '';
    const token = /(?:^|;\s*)[^=;]*session_token=([^;]+)/.exec(cookie)?.[1];
    return token ? `sign-in:${createHash('sha256').update(token).digest('hex')}` : undefined;
  }

  /** Refuses a sign-in whose account is already known to be over its limit, before anything is read. */
  refuseKnownSignIn(signIn: string | undefined, response: Answer): void {
    const known = signIn ? this.limits.refused(signIn) : undefined;
    if (known) throw tooMany(response, known);
  }

  private async count(key: string, limit: number, response: Answer): Promise<void> {
    // A count that cannot be made refuses the call: nothing else would limit it, and a database that does not
    // answer the count would not answer the route either. Reported once per outage.
    const counted = await this.limits.take(key, limit, 60).catch((error: unknown) => {
      reportOutage('request-limit', error, { where: 'api' });
      throw new ServiceUnavailableException(NOT_COUNTED);
    });
    outageOver('request-limit');
    if (!counted.allowed) throw tooMany(response, counted);
  }
}
