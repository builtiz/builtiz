import { BadRequestException, ConflictException, Controller, Delete, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, Res, ServiceUnavailableException, Body } from '@nestjs/common';
import { IMAGE_UPLOAD_MAX_BYTES, UPLOAD_CONTENT_TYPES, VIDEO_UPLOAD_MAX_BYTES, type Media, type MediaUpload, type PartsToSend, type UploadContentType } from '@builtiz/contracts';
import { media as mediaTable, type Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { currentAccount } from '../account.js';
import type { Networks } from '../networks/social-accounts.js';
import { DB, NETWORKS, QUEUE, STORAGE, VIDEO_PART_BYTES_TOKEN } from '../tokens.js';
import { deleteMedia, isVideoType, OPEN_VIDEOS_MAX, partsToSend, readMedia, startUpload, uploadDone, whyInUse, type InUse } from './media.js';
import type { Storage } from './storage.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new NotFoundException("Builtiz couldn't find this image. It may have been deleted.");
/** A stored file never changes under its id, and only its owner may keep a copy: the browser asks again after an hour. */
const KEPT_AN_HOUR = 'private, max-age=3600';

/** Whether the marks a browser says it holds (`If-None-Match`) include storage's mark of the file. */
function sameMark(held: string | string[] | undefined, etag: string): boolean {
  const bare = (mark: string) => mark.trim().replace(/^W\//, '');
  return [held ?? ''].flat().join(',').split(',').some((mark) => bare(mark) !== '' && bare(mark) === bare(etag));
}

/** A copy of Builtiz with no storage settings runs text only (README, "Images"). */
export const NO_STORAGE = "This copy of Builtiz isn't set up to store images.";

/**
 * A person's uploaded images. The browser sends the file straight to storage, at an address this API signs, and
 * then says it is done; the worker checks and converts it. Every route needs a signed-in person, and an id that is
 * not the account's answers "not found".
 */
/** Why a file was not deleted, and what to do. */
const IN_USE = (noun: 'image' | 'video'): Record<InUse, string> => ({
  draft: `This ${noun} is on a draft. Nothing was deleted. Remove it from the draft first.`,
  deleted_draft: `This ${noun} is on a draft deleted in the last day, which can still be brought back. Nothing was deleted. Try again tomorrow.`,
  post: `This ${noun} is on a post that has not posted yet. Nothing was deleted. Remove it from that post first.`,
  failed_post: `This ${noun} is on a post that didn't post. Nothing was deleted. Move that post to drafts, then remove the ${noun} there.`,
});

@Controller('media')
export class MediaController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(QUEUE) private readonly queue: Queue,
    @Inject(STORAGE) private readonly storage: Storage | null,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(VIDEO_PART_BYTES_TOKEN) private readonly partBytes: number | undefined,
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
    const videos = this.networks.video === true;
    const video = typeof contentType === 'string' && isVideoType(contentType);
    if (video && !videos) throw new BadRequestException("This copy of Builtiz doesn't take videos yet. Nothing was uploaded.");
    if (typeof contentType !== 'string' || !(video || (UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType))) {
      throw new BadRequestException(videos ? 'Builtiz takes JPEG, PNG, GIF, WebP, AVIF and HEIC images, and MP4, MOV and WebM videos. Nothing was uploaded.' : 'Builtiz takes JPEG, PNG, GIF, WebP, AVIF and HEIC images. Nothing was uploaded.');
    }
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
      throw new BadRequestException(`Builtiz couldn't read the ${video ? 'video' : 'image'}'s size. Send \`bytes\` as a whole number. Nothing was uploaded.`);
    }
    if (video && bytes > VIDEO_UPLOAD_MAX_BYTES) throw new BadRequestException(`A video can be at most ${VIDEO_UPLOAD_MAX_BYTES / 1_000_000_000} GB. Nothing was uploaded.`);
    if (!video && bytes > IMAGE_UPLOAD_MAX_BYTES) throw new BadRequestException(`An image can be at most ${IMAGE_UPLOAD_MAX_BYTES / 1_000_000} MB. Nothing was uploaded.`);
    const started = await startUpload(this.db, storage, currentAccount(request), contentType as UploadContentType, bytes, this.partBytes);
    if (started === 'full') {
      throw new HttpException('Your account has 2,000 files or 5 GB, the most Builtiz keeps. Nothing was uploaded. Builtiz deletes a file 30 days after nothing uses it.', 507);
    }
    if (started === 'too_many') {
      throw new HttpException(video ? `Builtiz takes ${OPEN_VIDEOS_MAX} videos at a time. Nothing was uploaded. Try again in a few minutes.` : 'Too many images are still uploading. Nothing was uploaded. Wait for them to finish, then add this one again.', 429);
    }
    return started;
  }

  @Post(':id/done')
  @HttpCode(200)
  async done(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<Media> {
    const storage = this.stored();
    if (!UUID.test(id)) throw notFound();
    const accountId = currentAccount(request);
    const found = await readMedia(this.db, accountId, id);
    if (!found) throw notFound();
    let parts: number | undefined;
    if (found.kind === 'video' && found.state === 'uploading') {
      const said = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).parts : undefined;
      if (typeof said !== 'number' || !Number.isInteger(said) || said < 1 || said > 10_000) {
        throw new BadRequestException("Builtiz couldn't tell how many parts of the video were sent. Send `parts` as a whole number. Nothing was saved.");
      }
      parts = said;
    }
    const result = await uploadDone(this.db, storage, this.queue, accountId, id, parts);
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'not_arrived') throw new ConflictException(`The ${found.kind} didn't arrive. Nothing was saved. Try adding it again.`);
    return result.media;
  }

  /** A video upload that stopped: the parts still to send, so "Try again" sends the rest and not the whole file. */
  @Post(':id/parts')
  @HttpCode(200)
  async parts(@Req() request: object, @Param('id') id: string, @Body() body: unknown): Promise<PartsToSend> {
    const storage = this.stored();
    if (!UUID.test(id)) throw notFound();
    const bytes = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>).bytes : undefined;
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1) {
      throw new BadRequestException("Builtiz couldn't read the video's size. Send `bytes` as a whole number. Nothing was uploaded.");
    }
    if (bytes > VIDEO_UPLOAD_MAX_BYTES) throw new BadRequestException(`A video can be at most ${VIDEO_UPLOAD_MAX_BYTES / 1_000_000_000} GB. Nothing was uploaded.`);
    const parts = await partsToSend(this.db, storage, currentAccount(request), id, bytes, this.partBytes);
    if (parts === 'not_found') throw notFound();
    if (parts === 'closed') throw new ConflictException('This upload is no longer open. Nothing was uploaded. Add the file again.');
    return { parts };
  }

  @Get(':id')
  async read(@Req() request: object, @Param('id') id: string): Promise<Media> {
    const found = UUID.test(id) ? await readMedia(this.db, currentAccount(request), id) : undefined;
    if (!found) throw notFound();
    return found;
  }

  /**
   * The stored file itself, for its owner's screen. Never a public address: a network that fetches a file gets its
   * own (later). A video streams from storage as it is read, a range at a time when the player asks for one.
   */
  @Get(':id/file')
  async file(@Req() request: Request, @Param('id') id: string, @Res() response: Response): Promise<void> {
    if (!UUID.test(id) || !this.storage) throw notFound();
    const [row] = await this.db
      .select({ storageKey: mediaTable.storageKey, contentType: mediaTable.contentType, bytes: mediaTable.bytes, kind: mediaTable.kind })
      .from(mediaTable)
      .where(and(eq(mediaTable.id, id), eq(mediaTable.accountId, currentAccount(request)), isNull(mediaTable.deletedAt), isNotNull(mediaTable.uploadedAt)));
    if (!row?.storageKey || !row.contentType) throw notFound();
    // An image streams as a video does: never read whole into this process, however many are asked for at once.
    return this.stream(request, response, row.storageKey, row.contentType, KEPT_AN_HOUR);
  }

  /**
   * The file's small copy (at most 640 px; a video's is its first frame), for a tile or a preview on its owner's
   * screen. Kept by the browser for an hour, as the stored file is, then asked about again with its mark (304, no
   * bytes): a private picture does not outlive its file in a browser's cache by more than that. An image stored
   * before small copies existed, or whose small copy storage lost, answers its stored file; a video without one is
   * not found.
   */
  @Get(':id/small')
  async small(@Req() request: Request, @Param('id') id: string, @Res() response: Response): Promise<void> {
    if (!UUID.test(id) || !this.storage) throw notFound();
    const [row] = await this.db
      .select({ storageKey: mediaTable.storageKey, smallKey: mediaTable.smallKey, contentType: mediaTable.contentType, kind: mediaTable.kind })
      .from(mediaTable)
      .where(and(eq(mediaTable.id, id), eq(mediaTable.accountId, currentAccount(request)), isNull(mediaTable.deletedAt), isNotNull(mediaTable.uploadedAt)));
    if (!row?.storageKey || !row.contentType) throw notFound();
    if (row.smallKey) {
      try {
        return await this.stream(request, response, row.smallKey, row.smallKey.endsWith('.png') ? 'image/png' : 'image/jpeg', KEPT_AN_HOUR);
      } catch (problem) {
        // Storage no longer has the small copy: an image answers its stored file, never a broken picture.
        if (!(problem instanceof NotFoundException) || response.headersSent) throw problem;
      }
    }
    if (row.kind === 'video') throw notFound();
    return this.stream(request, response, row.storageKey, row.contentType, KEPT_AN_HOUR);
  }

  private async stream(request: Request, response: Response, storageKey: string, contentType: string, kept: string): Promise<void> {
    const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const answer = await this.storage!.read(storageKey, asked ? { start: Number(asked[1]), ...(asked[2] ? { end: Number(asked[2]) } : {}) } : undefined);
    if (!answer) throw notFound();
    // Storage's mark of the bytes: a browser that already holds them is told so, and no bytes are sent.
    const etag = answer.headers.get('etag');
    if (etag && !asked && sameMark(request.headers['if-none-match'], etag)) {
      await answer.body?.cancel().catch(() => undefined);
      response.status(304);
      response.setHeader('etag', etag);
      response.setHeader('cache-control', kept);
      response.end();
      return;
    }
    if (etag) response.setHeader('etag', etag);
    if (answer.status === 416 || request.method === 'HEAD') {
      // Storage's own words about a range it cannot answer are not passed on, and a HEAD reads no body.
      await answer.body?.cancel().catch(() => undefined);
      if (answer.status === 416) {
        const size = answer.headers.get('content-range');
        if (size) response.setHeader('content-range', size);
        response.status(416).end();
        return;
      }
    }
    response.status(answer.status);
    for (const name of ['content-length', 'content-range']) {
      const value = answer.headers.get(name);
      if (value) response.setHeader(name, value);
    }
    response.setHeader('content-type', contentType);
    response.setHeader('accept-ranges', 'bytes');
    response.setHeader('cache-control', kept);
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-disposition', 'inline');
    if (!answer.body || request.method === 'HEAD') {
      response.end();
      return;
    }
    // A player that stops reading (a seek, a closed tab) ends the read from storage too.
    await pipeline(Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream<Uint8Array>), response).catch(() => undefined);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: object, @Param('id') id: string): Promise<void> {
    const result = UUID.test(id) ? await deleteMedia(this.db, currentAccount(request), id) : 'not_found';
    if (result === 'not_found') throw notFound();
    if (result === 'in_use') {
      const kind = (await readMedia(this.db, currentAccount(request), id))?.kind === 'video' ? 'video' : 'image';
      throw new ConflictException(IN_USE(kind)[await whyInUse(this.db, currentAccount(request), id)]);
    }
  }
}
