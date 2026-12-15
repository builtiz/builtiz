import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import type { UndoLinkAnswer } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { undoByLink } from './assistant-posting.js';
import { settleAfterChange } from './billing/billing-job.js';
import type { Networks } from './networks/social-accounts.js';
import { DB, NETWORKS, QUEUE } from './tokens.js';

@Controller('undo-links')
export class UndoLinksController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(NETWORKS) private readonly networks: Networks,
  ) {}

  /**
   * Undo from the email Builtiz sends when an AI assistant's post is due within the hour, Post now included. Open
   * without sign-in (`isOpenPath`): the secret from the link's end (after `#`, so it never reaches a server log) is
   * sent in the body. Always 200 with what happened, so a wrong secret and a missing link read the same.
   */
  @Post(':id')
  @HttpCode(200)
  async undo(@Param('id') id: string, @Body() body: unknown): Promise<UndoLinkAnswer> {
    const token = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).token : undefined;
    if (typeof token !== 'string') return { outcome: 'unknown', moved: 0, kept: 0 };
    // The places it freed in a plan month: the next posts held for the plan go back to waiting.
    return undoByLink(this.db, id, token, (accountId) => settleAfterChange({ db: this.db, queue: this.queue, billing: this.networks.billing }, accountId));
  }
}
