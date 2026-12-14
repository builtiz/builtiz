import { BadRequestException, ConflictException, Controller, Delete, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, Res, ServiceUnavailableException, Body } from '@nestjs/common';
import { IMAGE_UPLOAD_MAX_BYTES, UPLOAD_CONTENT_TYPES, type Media, type MediaUpload, type UploadContentType } from '@builtiz/contracts';
import { media as mediaTable, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { currentAccount } from '../account.js';
import { DB, QUEUE, STORAGE } from '../tokens.js';
import { deleteMedia, readMedia, startUpload, uploadDone, whyInUse, type InUse } from './media.js';
import type { Storage } from './storage.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new NotFoundException("Builtiz couldn't find this image. It may have been deleted.");
/** A copy of Builtiz with no storage settings runs text only (README, "Images"). */
export const NO_STORAGE = "This copy of Builtiz isn't set up to store images.";

/**
 * A person's uploaded images. The browser sends the file straight to storage, at an address this API signs, and
 * then says it is done; the worker checks and converts it. Every route needs a signed-in person, and an id that is
 * not the account's answers "not found".
 */
/** Why a file was not deleted, and what to do. */
const IN_USE: Record<InUse, string> = {
  draft: 'This image is on a draft. Nothing was deleted. Remove it from the draft first.',
  deleted_draft: 'This image is on a draft deleted in the last day, which can still be brought back. Nothing was deleted. Try again tomorrow.',
  post: 'This image is on a post that has not posted yet. Nothing was deleted. Remove it from that post first.',
  failed_post: "This image is on a post that didn't post. Nothing was deleted. Move that post to drafts, then remove the image there.",
};

@Controller('media')
export class MediaController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(STORAGE) private readonly storage: Storage | null,
  ) {}

  private stored(): Storage {
    if (!this.storage) throw new ServiceUnavailableException(`${NO_STORAGE} Nothing was uploaded.`);
    return this.storage;
  }

  @Post()
  async start(@Req() request: object, @Body() body: unknown): Promise<MediaUpload> {
    const storage = this.stored();
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const { contentType, bytes } = fields;
    if (typeof contentType !== 'string' || !(UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType)) {
      throw new BadRequestException('Builtiz takes JPEG, PNG, GIF, WebP, AVIF and HEIC images. Nothing was uploaded.');
    }
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
      throw new BadRequestException("Builtiz couldn't read the image's size. Send `bytes` as a whole number. Nothing was uploaded.");
    }
    if (bytes > IMAGE_UPLOAD_MAX_BYTES) throw new BadRequestException(`An image can be at most ${IMAGE_UPLOAD_MAX_BYTES / 1_000_000} MB. Nothing was uploaded.`);
    const started = await startUpload(this.db, storage, currentAccount(request), contentType as UploadContentType, bytes);
    if (started === 'full') {
      throw new HttpException('Your account holds the most images Builtiz keeps: 2,000 or 5 GB. Nothing was uploaded. Remove images you no longer need from your drafts, and each is deleted 30 days after nothing uses it.', 507);
    }
    if (started === 'too_many') throw new HttpException('Too many images are still uploading. Nothing was uploaded. Wait for them to finish, then add this one again.', 429);
    return started;
  }

  @Post(':id/done')
  @HttpCode(200)
  async done(@Req() request: object, @Param('id') id: string): Promise<Media> {
    const storage = this.stored();
    if (!UUID.test(id)) throw notFound();
    const result = await uploadDone(this.db, storage, this.queue, currentAccount(request), id);
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'not_arrived') throw new ConflictException("The image didn't arrive. Nothing was saved. Try adding it again.");
    return result.media;
  }

  @Get(':id')
  async read(@Req() request: object, @Param('id') id: string): Promise<Media> {
    const found = UUID.test(id) ? await readMedia(this.db, currentAccount(request), id) : undefined;
    if (!found) throw notFound();
    return found;
  }

  /** The stored file itself, for its owner's screen. Never a public address: a network that fetches a file gets its own (later). */
  @Get(':id/file')
  async file(@Req() request: object, @Param('id') id: string, @Res() response: Response): Promise<void> {
    if (!UUID.test(id) || !this.storage) throw notFound();
    const [row] = await this.db
      .select({ storageKey: mediaTable.storageKey, contentType: mediaTable.contentType, bytes: mediaTable.bytes })
      .from(mediaTable)
      .where(and(eq(mediaTable.id, id), eq(mediaTable.accountId, currentAccount(request)), isNull(mediaTable.deletedAt), isNotNull(mediaTable.uploadedAt)));
    if (!row?.storageKey || !row.contentType) throw notFound();
    const file = await this.storage.get(row.storageKey, IMAGE_UPLOAD_MAX_BYTES);
    if (!file) throw notFound();
    response.setHeader('content-type', row.contentType);
    response.setHeader('content-length', String(file.body.length));
    // The stored file never changes under its id, and only its owner may keep a copy.
    response.setHeader('cache-control', 'private, max-age=3600');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-disposition', 'inline');
    response.end(file.body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: object, @Param('id') id: string): Promise<void> {
    const result = UUID.test(id) ? await deleteMedia(this.db, currentAccount(request), id) : 'not_found';
    if (result === 'not_found') throw notFound();
    if (result === 'in_use') throw new ConflictException(IN_USE[await whyInUse(this.db, currentAccount(request), id)]);
  }
}
