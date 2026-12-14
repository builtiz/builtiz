import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { TagSuggestions } from '@builtiz/contracts';
import type { Database } from '@builtiz/db';
import { currentAccount } from './account.js';
import { listTags } from './tags.js';
import { DB } from './tokens.js';

@Controller('tags')
export class TagsController {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** The caller's own hashtags, from their drafts and posts, most used first (tags.ts). */
  @Get()
  async list(@Req() request: object): Promise<TagSuggestions> {
    return { tags: await listTags(this.db, currentAccount(request)) };
  }
}
