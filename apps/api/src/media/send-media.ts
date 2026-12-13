import type { ContentMedia, ImageRules } from '@builtiz/connectors';
import { media, postMedia, type Database } from '@builtiz/db';
import { asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { IMAGE_MAX_BYTES, IMAGE_MAX_PIXELS } from './convert.js';
import type { Storage } from './storage.js';

/**
 * A post's images on their way to a network (docs/architecture.md, "Images"). Everything here runs while the post is
 * prepared: after the claim, before it is armed, so a crash or a refusal here has sent nothing.
 */

/** Why a post's images cannot go: each fails the post in words before any call to the network. */
export class ImagesRefused extends Error {
  constructor(
    readonly problem: 'image_changed' | 'refused',
    detail: string,
  ) {
    super(detail);
    this.name = 'ImagesRefused';
  }
}

/** How many images a post has. One read by the primary key; 0 for nearly every post today. */
export async function countPostImages(db: Database, postId: string): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(postMedia).where(eq(postMedia.postId, postId));
  return row?.count ?? 0;
}

/** Sizes and qualities tried in turn for an image over a network's cap: the picture as it is first, then smaller. */
const FIT_STEPS: ReadonlyArray<{ side: number | null; quality: number }> = [
  { side: null, quality: 82 },
  { side: null, quality: 70 },
  { side: 3072, quality: 80 },
  { side: 2048, quality: 80 },
  { side: 2048, quality: 68 },
  { side: 1600, quality: 72 },
  { side: 1200, quality: 72 },
  { side: 800, quality: 68 },
];

export interface FittedImage {
  bytes: Uint8Array;
  contentType: string;
  width: number;
  height: number;
}

/**
 * Makes a stored image fit a network's cap in bytes. One within the cap goes as it is. A larger one becomes a JPEG,
 * at a lower quality first and then smaller, until it fits; see-through parts turn white, as the networks' own apps
 * draw them. A moving GIF cannot be made smaller without losing its movement: it answers null, as does a picture
 * that fits at no step.
 */
export async function fitImage(image: FittedImage, maxBytes: number): Promise<FittedImage | null> {
  if (image.bytes.length <= maxBytes) return image;
  if (image.contentType === 'image/gif') return null;
  for (const step of FIT_STEPS) {
    let pipeline = sharp(image.bytes, { limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' });
    if (step.side !== null) pipeline = pipeline.resize({ width: step.side, height: step.side, fit: 'inside', withoutEnlargement: true });
    const out = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: step.quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    if (out.data.length <= maxBytes) return { bytes: out.data, contentType: 'image/jpeg', width: out.info.width, height: out.info.height };
  }
  return null;
}

/**
 * The images of a post as its connector takes them, in order. Each is either an upload the network still keeps from
 * an earlier try (saved less than `keptSeconds` ago by the database's clock), or the stored file: read, compared with
 * what was checked when it was uploaded (its size and storage's own mark of its bytes), and made to fit the network.
 * Throws `ImagesRefused` when a file changed, is gone or cannot fit; any other error is a read that failed, and
 * the post is tried again.
 */
export async function imagesToSend(db: Database, storage: Storage, postId: string, rules: ImageRules): Promise<ContentMedia[]> {
  const kept = rules.keptSeconds ?? 0;
  const rows = await db
    .select({
      id: media.id,
      description: postMedia.description,
      storageKey: media.storageKey,
      etag: media.etag,
      bytes: media.bytes,
      contentType: media.contentType,
      width: media.width,
      height: media.height,
      deletedAt: media.deletedAt,
      networkMediaId: postMedia.networkMediaId,
      fresh: sql<boolean>`coalesce(${postMedia.networkMediaSavedAt} > now() - make_interval(secs => ${kept}), false)`,
    })
    .from(postMedia)
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(eq(postMedia.postId, postId))
    .orderBy(asc(postMedia.position));
  if (rows.length > rules.max) throw new ImagesRefused('refused', `the post has ${rows.length} images and the network takes ${rules.max}`);
  const images: ContentMedia[] = [];
  for (const row of rows) {
    if (row.deletedAt || !row.storageKey || !row.contentType || !row.etag || row.bytes === null || !row.width || !row.height) throw new ImagesRefused('image_changed', `image ${row.id} is gone`);
    const about = { id: row.id, contentType: row.contentType, width: row.width, height: row.height, description: row.description };
    if (kept > 0 && row.networkMediaId && row.fresh) {
      images.push({ ...about, networkMediaId: row.networkMediaId });
      continue;
    }
    const stored = await storage.get(row.storageKey, IMAGE_MAX_BYTES);
    if (!stored) throw new ImagesRefused('image_changed', `image ${row.id} is gone from storage`);
    if (stored.object.etag !== row.etag || stored.body.length !== Number(row.bytes)) throw new ImagesRefused('image_changed', `image ${row.id} is not the file that was checked`);
    const fitted = await fitImage({ bytes: stored.body, contentType: row.contentType, width: row.width, height: row.height }, rules.maxBytes);
    if (!fitted) throw new ImagesRefused('image_changed', `image ${row.id} cannot be made to fit ${rules.maxBytes} bytes`);
    images.push({ ...about, ...fitted });
  }
  return images;
}

/** Saves what the network called each new upload, with the database's time, before the create. */
export async function saveUploads(db: Database, postId: string, uploads: ReadonlyArray<{ id: string; networkMediaId: string }>): Promise<void> {
  for (const upload of uploads) {
    await db
      .update(postMedia)
      .set({ networkMediaId: upload.networkMediaId, networkMediaSavedAt: sql`now()` })
      .where(sql`${postMedia.postId} = ${postId} and ${postMedia.mediaId} = ${upload.id}`);
  }
}

/** Forgets every upload saved for a post: the network no longer knows one, so the next try uploads again. */
export async function forgetUploads(db: Database, postId: string): Promise<void> {
  await db.update(postMedia).set({ networkMediaId: null, networkMediaSavedAt: null }).where(eq(postMedia.postId, postId));
}
