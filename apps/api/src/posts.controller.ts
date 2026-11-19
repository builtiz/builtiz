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
} from '@nestjs/common';
import { inTransaction, posts, type Database, type Post as PostRow } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { DB, QUEUE } from './tokens.js';

const MAX_TEXT = 5000;

function parseCreate(body: unknown): { text: string; publishAt: Date } {
  if (typeof body !== 'object' || body === null) throw new BadRequestException('Body must be a JSON object.');
  const { text, publishAt } = body as Record<string, unknown>;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_TEXT) {
    throw new BadRequestException(`text must be 1 to ${MAX_TEXT} characters.`);
  }
  if (typeof publishAt !== 'string' || Number.isNaN(Date.parse(publishAt))) {
    throw new BadRequestException('publishAt must be an ISO 8601 date and time.');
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
  async create(@Body() body: unknown): Promise<PostRow> {
    const input = parseCreate(body);
    return inTransaction(this.db, async ({ db, executor }) => {
      const [post] = await db.insert(posts).values(input).returning();
      if (!post) throw new Error('Insert returned no row.');
      await this.queue.schedulePublish(post.id, post.publishAt, executor);
      return post;
    });
  }

  @Get(':id')
  async get(@Param('id', new ParseUUIDPipe()) id: string): Promise<PostRow> {
    const [post] = await this.db.select().from(posts).where(eq(posts.id, id));
    if (!post) throw new NotFoundException();
    return post;
  }
}
