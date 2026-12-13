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
 * address with no sign-in, by its sign-in's token when signed in. Neither then reads the database. What stays: a
 * made-up sign-in cookie is looked up once per call before its address is counted, as before these limits. The sign-in library's routes and the MCP
 * server answer before these routes and have their own limits (auth.ts, mcp-server.ts).
 */
export const CALLS_PER_MINUTE = { account: 600, address: 300 } as const;
export type RequestLimits = { account: number; address: number };

/** Set by the API itself on a call that came through the proxy with no caller's address named (app.module.ts). */
export const ADDRESS_UNNAMED_HEADER = 'x-builtiz-address-unnamed';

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

  /**
   * The key of the caller's address, as the proxy named it or the connection has it (app.module.ts). None when the
   * call came through the proxy with no address named: that address is the proxy's, shared by every caller, and a
   * count on it would let one caller close the open routes for all. Such a call is not counted by address.
   */
  address(headers: Record<string, string | string[] | undefined>): string | undefined {
    if (headers[ADDRESS_UNNAMED_HEADER] !== undefined) return undefined;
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
   * with remembered, by the token the sign-in library itself read (`sessionToken`), so the flood's next calls are
   * refused before the sign-in is read again. Only a real sign-in is ever remembered: nothing a caller makes up.
   */
  async countAccount(accountId: string, sessionToken: string, response: Answer): Promise<void> {
    try {
      await this.count(`account:${accountId}`, this.perMinute.account, response);
    } catch (error) {
      const refused = this.limits.refused(`account:${accountId}`);
      if (refused) this.limits.remember(signInKey(sessionToken), refused.retryAfterSeconds);
      throw error;
    }
  }

  /**
   * Refuses a call that carries a sign-in whose account is already known to be over its limit, before anything is
   * read. Every cookie with the sign-in cookie's exact name is looked at (the library reads one of them; whichever,
   * it is among these), so a made-up cookie beside the real one changes nothing.
   */
  refuseKnownSignIn(headers: Record<string, string | string[] | undefined>, response: Answer): void {
    for (const token of sessionTokensIn(typeof headers.cookie === 'string' ? headers.cookie : '')) {
      const known = this.limits.refused(signInKey(token));
      if (known) throw tooMany(response, known);
    }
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

/** The sign-in cookie's names: `cookiePrefix` in sign-in/auth.ts, with the browser's prefix when the app is on https. */
const SIGN_IN_COOKIES = new Set(['builtiz.session_token', '__Secure-builtiz.session_token']);

/** A sign-in as it is remembered: a hash of its token, in memory only. */
function signInKey(sessionToken: string): string {
  return `sign-in:${createHash('sha256').update(sessionToken).digest('hex')}`;
}

/**
 * The session tokens a `cookie` header carries under the sign-in cookie's name. The cookie's value is the token, a
 * dot and a signature, written for an address (`%2B` for `+`); the signature is not checked here, since a token is
 * only compared with ones the sign-in library already read from a real sign-in. Every such cookie is read, with no
 * cap: the library takes the first of the one name it uses, so a cap could be filled with made-up ones under the other
 * name. The header itself is at most 16 KB (Node's limit), a few hundred hashes at the very most.
 */
export function sessionTokensIn(cookie: string): string[] {
  const tokens: string[] = [];
  for (const pair of cookie.split(';')) {
    const at = pair.indexOf('=');
    if (at === -1 || !SIGN_IN_COOKIES.has(pair.slice(0, at).trim())) continue;
    let value = pair.slice(at + 1).trim();
    if (value.startsWith('"')) value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      // Not written for an address: compared as it is.
    }
    const token = value.split('.')[0];
    if (token) tokens.push(token);
  }
  return tokens;
}
