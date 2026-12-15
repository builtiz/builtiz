import { RULES } from '@builtiz/connectors/rules';
import { media, postMedia, posts, type Database } from '@builtiz/db';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { TokenKeys } from '../networks/secrets.js';
import { IMAGE_MAX_BYTES, oneAtATime } from './convert.js';
import { fitImage, needsFitting, shapedFor } from './send-media.js';
import { ObjectTooLarge, type Storage } from './storage.js';

/**
 * A post's image at an address a network fetches it from (`ImageRules.byAddress`, Threads), docs/architecture.md,
 * "Images". The address is `<APP_URL>/api/post-images/<post>/<image>/<mark>`: the web app passes it to the API like
 * any call. The mark is made from `TOKEN_KEYS` (`TokenKeys.sign`), so only Builtiz can make one, and it is the same for
 * every try of a post, which a network may fetch more than once. It answers only while the post is being sent
 * (`publishing`, from the claim until the post is settled), with the file as it was checked at upload, fitted to the
 * network's cap; every other ask gets the same "not found". The mark is in the path, so a host's request log may hold
 * it: it opens this one image of this one post, and only while that post is being sent.
 */

const PURPOSE = 'post-image';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The address a network fetches one image of a post from. */
export function postImageAddress(appUrl: string, keys: TokenKeys): (postId: string, mediaId: string) => string {
  const base = appUrl.replace(/\/+$/, '');
  return (postId, mediaId) => `${base}/api/post-images/${postId}/${mediaId}/${keys.sign(PURPOSE, `${postId}/${mediaId}`)}`;
}

export interface ServedImage {
  bytes: Uint8Array;
  contentType: string;
}

/**
 * The image an address stands for, or null for anything that is not a live address: a wrong mark (checked first,
 * with no read), a post not being sent now, an image not on it, a file deleted, changed or gone from storage.
 * A file over the network's cap is fitted to it, as the worker checked it could be.
 */
export async function postImage(db: Database, storage: Storage | null, keys: TokenKeys | undefined, postId: string, mediaId: string, mark: string): Promise<ServedImage | null> {
  if (!storage || !keys || !UUID.test(postId) || !UUID.test(mediaId) || !keys.verify(PURPOSE, `${postId}/${mediaId}`, mark)) return null;
  const [row] = await db
    .select({ network: posts.network, storageKey: media.storageKey, etag: media.etag, bytes: media.bytes, contentType: media.contentType, width: media.width, height: media.height })
    .from(postMedia)
    .innerJoin(posts, eq(posts.id, postMedia.postId))
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(eq(postMedia.postId, postId), eq(postMedia.mediaId, mediaId), eq(posts.status, 'publishing'), isNull(media.deletedAt), isNotNull(media.uploadedAt)));
  const rules = row ? (RULES as Record<string, (typeof RULES)[keyof typeof RULES] | undefined>)[row.network]?.images : undefined;
  if (!row || !rules?.byAddress || !row.storageKey || !row.etag || !row.contentType || row.bytes === null || !row.width || !row.height) return null;
  const { storageKey, etag, contentType, width, height } = row;
  // A carousel's pictures at the first one's shape, as the worker checked them (send-media.ts, `imagesToSend`).
  const shapes = rules.fit?.ratio
    ? await db
        .select({ width: media.width, height: media.height })
        .from(postMedia)
        .innerJoin(media, eq(media.id, postMedia.mediaId))
        .where(and(eq(postMedia.postId, postId), eq(media.kind, 'image')))
        .orderBy(asc(postMedia.position))
    : [];
  const shaped = shapedFor(rules, shapes.map((one) => ({ width: one.width ?? 0, height: one.height ?? 0 })));
  // A file over the cap is opened and fitted: one at a time in this process, as everywhere a picture is opened
  // (convert.ts), since a network fetches a carousel's images at once. A file within it is only read, never waits.
  const serve = async () => {
    let stored: Awaited<ReturnType<Storage['get']>>;
    try {
      stored = await storage.get(storageKey, IMAGE_MAX_BYTES);
    } catch (error) {
      if (error instanceof ObjectTooLarge) return null;
      throw error;
    }
    // Only the file that was checked: the same mark of its bytes and the same size.
    if (!stored || stored.object.etag !== etag || stored.body.length !== Number(row.bytes)) return null;
    const fitted = await fitImage({ bytes: stored.body, contentType, width, height }, shaped.maxBytes, shaped.fit);
    return fitted ? { bytes: fitted.bytes, contentType: fitted.contentType } : null;
  };
  return needsFitting({ contentType, width, height, bytes: Number(row.bytes) }, shaped) ? oneAtATime(serve) : serve();
}
