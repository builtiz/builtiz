import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Patch, Post, Req } from '@nestjs/common';
import { EVENTS, sendEvent } from '@builtiz/analytics';
import { randomUUID } from 'node:crypto';
import type { Networks } from './networks/social-accounts.js';
import type { AnalyticsSharing } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { currentAccount } from './account.js';
import { readSharing, saveSharing, type SwitchDeps } from './analytics-switch.js';
import { ANALYTICS_SWITCH, DB, NETWORKS } from './tokens.js';

/** "Share how I use Builtiz" (Settings > Privacy): the account's choice, and whether this copy counts at all. */
@Controller()
export class AnalyticsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(ANALYTICS_SWITCH) private readonly deps: SwitchDeps,
  ) {}

  /** A signed-in browser can report a checkout step, never a sale. Live mode is gated at startup. */
  @Post('analytics/checkout')
  @HttpCode(204)
  checkout(@Req() request: object, @Body() body: unknown): void {
    const accountId = currentAccount(request);
    const result = EVENTS.checkout_stage.safeParse(body);
    if (!result.success) throw new BadRequestException('Builtiz could not read the checkout step.');
    if (this.networks.billing?.mode !== 'live') return;
    sendEvent(this.db, accountId, 'checkout_stage', result.data, { seed: randomUUID(), at: new Date() });
  }

  @Get('analytics')
  async read(@Req() request: object): Promise<AnalyticsSharing> {
    return readSharing(this.db, currentAccount(request), this.deps);
  }

  /**
   * `{ "on": true }` counts again; `{ "on": false }` stops counting and deletes what PostHog holds for the account.
   * The choice is the account's, and any member may change it: today every member is the account's owner (`owner`
   * is the only membership role, and the database refuses any other). A test fails when another role is added, so
   * this route is limited to the owner then.
   */
  @Patch('analytics')
  async save(@Req() request: object, @Body() body: unknown): Promise<AnalyticsSharing> {
    const on = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).on : undefined;
    if (typeof on !== 'boolean') throw new BadRequestException("Builtiz couldn't read the setting, so nothing was saved. Send `on` as true or false.");
    return saveSharing(this.db, currentAccount(request), on, this.deps);
  }
}
