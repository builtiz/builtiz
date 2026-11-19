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
import { posts, type Database, type Post as PostRow } from '@builtiz/db';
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
   * Schedules a post. Known gap: the insert and the queue send are not one
   * transaction yet. If the send fails the post stays `scheduled` with no job;
   * the plan is to enqueue inside the same transaction.
   */
  @Post()
  async create(@Body() body: unknown): Promise<PostRow> {
    const input = parseCreate(body);
    const [post] = await this.db.insert(posts).values(input).returning();
    if (!post) throw new Error('Insert returned no row.');
    await this.queue.schedulePublish(post.id, post.publishAt);
    return post;
  }

  @Get(':id')
  async get(@Param('id', new ParseUUIDPipe()) id: string): Promise<PostRow> {
    const [post] = await this.db.select().from(posts).where(eq(posts.id, id));
    if (!post) throw new NotFoundException();
    return post;
  }
}
