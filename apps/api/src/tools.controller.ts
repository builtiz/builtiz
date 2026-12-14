import { ADDRESS_UNNAMED_HEADER } from './request-limit.js';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Inject, Post, Req, Res, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { MASTODON_LOOKUP_MAX, type ListedMastodonServers, type MastodonLimit } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { addressKey, callLimitsOf } from './call-limit.js';
import { outageOver, reportError, reportOutage } from './error-reports.js';
import { listedServerLimits, mastodonHost, readMastodonLimit, refreshListedServers } from './mastodon-limits.js';
import type { Networks } from './networks/social-accounts.js';
import { CLIENT_ADDRESS_HEADER } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';
import { DB, NETWORKS, SIGN_IN_CONFIG } from './tokens.js';

interface HttpRequest {
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  setHeader(name: string, value: string): void;
}

/** Lookups one visitor's address may start in a minute: far more than a person types, too few to make Builtiz call many hosts. */
export const LOOKUPS_PER_MINUTE = 20;

const NOT_AN_ADDRESS =
  "Builtiz couldn't read that Mastodon address. Nothing was saved. Type an address like @name@mastodon.social, or only its end, like mastodon.social.";
const TOO_MANY = 'Builtiz got many lookups from here in the last minute. Nothing was saved. Try again in 1 minute.';
const NOT_COUNTED = "Builtiz couldn't answer this right now. Nothing was saved. Try again in 1 minute.";
const BUSY = 'Builtiz has many lookups to do right now. Nothing was saved. Try again in 1 minute.';

/**
 * The public pages' free tools (docs/site-guide.md, "Free tool"). Open to anyone, with no account (in `OPEN_PATHS`):
 * the site's visitors have none. Nothing a visitor types is stored.
 */
@Controller('tools')
export class ToolsController {
  /** The refresh of the listed servers in flight, if any: one at a time, started at most once a minute. */
  private refreshing: Promise<void> | undefined;
  private refreshStarted = 0;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(SIGN_IN_CONFIG) private readonly config: SignInConfig,
  ) {}

  /**
   * One Mastodon server's limit, from `{ "server": "…" }`: a server's name, a link to it, or an address on it. Sent
   * in the body, not the address, so what a visitor typed stays out of request logs. Read through the guarded client
   * (never a name that leads inside our own network) and kept 10 minutes for everyone.
   */
  @Post('mastodon-limit')
  @HttpCode(200)
  async mastodonLimit(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse, @Body() body: unknown): Promise<MastodonLimit> {
    const typed = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).server : undefined;
    const server = typeof typed === 'string' && typed.length <= MASTODON_LOOKUP_MAX ? mastodonHost(typed) : undefined;
    if (!server) throw new BadRequestException(NOT_AN_ADDRESS);
    // Set for every call before the routes (app.module.ts): the proxy's word for the visitor, else the connection's.
    const address = request.headers[CLIENT_ADDRESS_HEADER];
    const caller = addressKey(typeof address === 'string' ? address : '', this.config.secret);
    // Counted in Postgres (call-limit.ts), so a restart or a second copy of the API does not start the count again.
    // Through the proxy with no caller named, the address is the proxy's own and everyone's: not counted (request-limit.ts).
    const unnamed = request.headers[ADDRESS_UNNAMED_HEADER] !== undefined;
    const counted = await (unnamed ? Promise.resolve({ allowed: true } as const) : callLimitsOf(this.db).take(`mastodon-limit:${caller}`, LOOKUPS_PER_MINUTE, 60))
      .catch((error: unknown) => {
        reportOutage('mastodon-limit-count', error, { where: 'api', route: 'POST /api/tools/mastodon-limit' });
        throw new ServiceUnavailableException(NOT_COUNTED);
      });
    outageOver('mastodon-limit-count');
    if (!counted.allowed) {
      response.setHeader('retry-after', String(counted.retryAfterSeconds));
      throw new HttpException({ message: TOO_MANY }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const found = await readMastodonLimit({ http: this.networks.base.http }, server, caller);
    if (found === 'busy') {
      response.setHeader('retry-after', '60');
      throw new HttpException({ message: BUSY }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (found === undefined) {
      // 422, never 404: a 404 is also what an API without this route answers, and the page shows only its own refusals.
      throw new UnprocessableEntityException(`Builtiz couldn't read the limit of ${server}. Nothing was saved. Check the address, or try again in 1 minute.`);
    }
    return { server, maxCharacters: found.maxCharacters, stated: found.stated };
  }

  /**
   * The servers the page lists, with each limit and when it was read. Each call also starts, in the background, a
   * read of the listed servers that are due (a limit a day old, or a server that did not answer an hour ago), so
   * the page's next drawing shows them; the answer never waits for it. Only a copy whose page is visited calls them.
   */
  @Get('mastodon-limits')
  async listedMastodonLimits(): Promise<ListedMastodonServers> {
    this.refreshListed();
    return listedServerLimits(this.db);
  }

  /** Starts a refresh unless one is running or one started in the last minute. Its failure is reported, never thrown. */
  refreshListed(now = Date.now()): Promise<void> | undefined {
    if (this.refreshing || now - this.refreshStarted < 60_000) return this.refreshing;
    this.refreshStarted = now;
    this.refreshing = refreshListedServers(this.db, this.networks.base.http)
      .then(() => undefined)
      .catch((error: unknown) => void reportError(error, { where: 'api', route: 'GET /api/tools/mastodon-limits' }))
      .finally(() => {
        this.refreshing = undefined;
      });
    return this.refreshing;
  }
}
