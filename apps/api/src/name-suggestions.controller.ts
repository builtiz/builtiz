import { BadRequestException, Body, Controller, HttpCode, HttpException, HttpStatus, Inject, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { isNameQuery, type NameSuggestions } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { currentAccount } from './account.js';
import { callLimitsOf } from './call-limit.js';
import { outageOver, reportOutage } from './error-reports.js';
import { suggestNames } from './name-suggestions.js';
import type { Networks } from './networks/social-accounts.js';
import { DB, NETWORKS } from './tokens.js';

/** Searches one account may make in a minute. The editor waits 300 ms after a key and sends at most one a second. */
export const NAME_SEARCHES_PER_MINUTE = 60;

const BAD_BODY = "Builtiz couldn't search for this name. Nothing was changed. Send `query` with 2 to 64 characters and no @ or spaces, and `socialAccountIds` as a list.";

@Controller('name-suggestions')
export class NameSuggestionsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
  ) {}

  /**
   * People to mention for the letters typed after `@` (in the body, never the address, so no log holds them), on
   * each named Bluesky or Mastodon social account of the caller's. A search that fails or is slow gives that group
   * no people, never a refusal. Past 60 searches a minute for one account, 429.
   */
  @Post()
  @HttpCode(200)
  async suggest(@Req() request: object, @Body() body: unknown, @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void }): Promise<NameSuggestions> {
    const accountId = currentAccount(request);
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
    const query = fields?.query;
    const ids = fields?.socialAccountIds;
    if (!isNameQuery(query) || !Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) throw new BadRequestException(BAD_BODY);
    const limits = callLimitsOf(this.db);
    const counted = await limits.take(`name-suggestions:${accountId}`, NAME_SEARCHES_PER_MINUTE, 60).catch((error: unknown) => {
      reportOutage('name-suggestions-count', error, { where: 'api' });
      throw new ServiceUnavailableException("Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
    });
    outageOver('name-suggestions-count');
    if (!counted.allowed) {
      response.setHeader('retry-after', String(counted.retryAfterSeconds));
      throw new HttpException({ message: 'Builtiz is getting too many requests right now. Nothing was changed. Try again in 1 minute.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return { groups: await suggestNames({ db: this.db, networks: this.networks, limits }, accountId, query, ids) };
  }
}
