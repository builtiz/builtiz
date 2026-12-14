import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { Database } from '@builtiz/db';
import type { Response } from 'express';
import type { Networks } from '../networks/social-accounts.js';
import { DB, NETWORKS, STORAGE } from '../tokens.js';
import { postImage } from './post-images.js';
import type { Storage } from './storage.js';

/** Every miss, whatever its reason: nothing here says whether a post, an image or a mark exists. */
const NOT_FOUND = JSON.stringify({ message: 'There is no image at this address.' });

/**
 * A post's image for the network that fetches it while the post is sent (Threads), `post-images.ts`. Open without
 * sign-in (`OPEN_PATTERNS`): the network has no session here; the mark in the address is what allows it. Never kept by
 * anyone on the way (`no-store`), so the address stops answering once the post is sent.
 */
@Controller('post-images')
export class PostImagesController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(NETWORKS) private readonly networks: Networks,
    @Inject(STORAGE) private readonly storage: Storage | null,
  ) {}

  @Get(':postId/:mediaId/:mark')
  async image(@Param('postId') postId: string, @Param('mediaId') mediaId: string, @Param('mark') mark: string, @Res() response: Response): Promise<void> {
    const image = await postImage(this.db, this.storage, this.networks.keys, postId, mediaId, mark);
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    if (!image) {
      response.status(404).setHeader('content-type', 'application/json; charset=utf-8');
      response.end(NOT_FOUND);
      return;
    }
    response.status(200).setHeader('content-type', image.contentType);
    response.setHeader('content-length', String(image.bytes.length));
    response.setHeader('content-disposition', 'inline');
    response.end(image.bytes);
  }
}
