import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { inTransaction, posts, type Database, type Post as PostRow } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq } from 'drizzle-orm';
import { currentAccount } from './account.js';
import { DB, QUEUE } from './tokens.js';

const MAX_TEXT = 5000;

function parseCreate(body: unknown): { text: string; publishAt: Date } {
  if (typeof body !== 'object' || body === null) {
    throw new BadRequestException(
      'The request had no post in it, so nothing was scheduled. Send the post as a JSON object with `text` and `publishAt`.',
    );
  }
  const { text, publishAt } = body as Record<string, unknown>;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_TEXT) {
    throw new BadRequestException(`The post text must have 1 to ${MAX_TEXT} characters. Nothing was scheduled.`);
  }
  if (typeof publishAt !== 'string' || Number.isNaN(Date.parse(publishAt))) {
    throw new BadRequestException(
      "Builtiz couldn't read the post's time, so nothing was scheduled. Send `publishAt` as a date and time, like `2026-12-01T09:04:00-08:00`.",
    );
  }
  return { text, publishAt: new Date(publishAt) };
}

@Controller('posts')
export class PostsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
  ) {}

  /**
   * Schedules a post. The row and its publish job are written in one
   * transaction, so a post is never saved without the job that publishes it.
   */
  @Post()
  async create(@Req() request: object, @Body() body: unknown): Promise<PostRow> {
    // The post belongs to the signed-in person's account. The column stays text until posts are reworked.
    const input = { ...parseCreate(body), accountId: currentAccount(request) };
    return inTransaction(this.db, async ({ db, executor }) => {
      const [post] = await db.insert(posts).values(input).returning();
      if (!post) throw new Error('Insert returned no row.');
      await this.queue.schedulePublish(post.id, post.accountId, post.publishAt, executor);
      return post;
    });
  }

  @Get(':id')
  async get(@Req() request: object, @Param('id', new ParseUUIDPipe()) id: string): Promise<PostRow> {
    // Another account's post answers "not found", the same as a missing one.
    const [post] = await this.db
      .select()
      .from(posts)
      .where(and(eq(posts.id, id), eq(posts.accountId, currentAccount(request))));
    if (!post) throw new NotFoundException();
    return post;
  }
}
