import { barsFor, carouselRatio, type ContentMedia, type ContentVideo, type ImageRules } from '@builtiz/connectors';
import { media, postMedia, type Database } from '@builtiz/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { IMAGE_MAX_BYTES, IMAGE_MAX_PIXELS, oneAtATime } from './convert.js';
import { ObjectTooLarge, type Storage } from './storage.js';

/**
 * A post's images on their way to a network (docs/architecture.md, "Images"). Everything here runs while the post is
 * prepared: after the claim, before it is armed, so a crash or a refusal here has sent nothing.
 */

/** Why a post's images cannot go: each fails the post in words before any call to the network. */
export class ImagesRefused extends Error {
  constructor(
    readonly problem: 'image_changed' | 'image_too_large' | 'images_not_taken' | 'image_refused',
    detail: string,
  ) {
    super(detail);
    this.name = 'ImagesRefused';
  }
}

/** How many images a post has, its video left out. One read by the primary key; 0 for nearly every post today. */
export async function countPostImages(db: Database, postId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(postMedia)
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(eq(postMedia.postId, postId), eq(media.kind, 'image')));
  return row?.count ?? 0;
}

/** A post's video as its row holds it: what a send and a check need to know before reading any byte. */
export interface PostVideoRow {
  id: string;
  storageKey: string | null;
  etag: string | null;
  bytes: number | null;
  contentType: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  deletedAt: Date | null;
}

/** The video of a post, or null when it has none. */
export async function readPostVideo(db: Database, postId: string): Promise<PostVideoRow | null> {
  const [row] = await db
    .select({ id: media.id, storageKey: media.storageKey, etag: media.etag, bytes: media.bytes, contentType: media.contentType, width: media.width, height: media.height, durationMs: media.durationMs, deletedAt: media.deletedAt })
    .from(postMedia)
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(eq(postMedia.postId, postId), eq(media.kind, 'video')))
    .orderBy(asc(postMedia.position))
    .limit(1);
  return row ?? null;
}

/**
 * A post's video as its connector takes it: never read whole. `open(start)` reads the stored file from byte `start`,
 * and refuses it when storage holds another file than the one that was checked (its mark), so a resumed upload never
 * joins two files. Throws `ImagesRefused` (`image_changed`) when the file is gone or was never stored.
 */
export function videoToSend(storage: Storage, row: PostVideoRow): ContentVideo {
  const { storageKey, etag, bytes, contentType, width, height, durationMs } = row;
  if (row.deletedAt || !storageKey || !etag || bytes === null || !contentType || !width || !height || durationMs === null) throw new ImagesRefused('image_changed', `video ${row.id} is gone`);
  return {
    id: row.id,
    contentType,
    bytes,
    width,
    height,
    durationMs,
    async open(start, signal) {
      if (start < 0 || start > bytes) throw new Error(`no byte ${start} in a file of ${bytes}`);
      if (start === bytes) return (async function* () {})();
      const answer = await storage.read(storageKey, start > 0 ? { start } : undefined, signal);
      if (!answer || !answer.body) throw new ImagesRefused('image_changed', `video ${row.id} is gone from storage`);
      const mark = answer.headers.get('etag')?.replace(/^W\//, '').replace(/"/g, '');
      if (mark !== etag) {
        await answer.body.cancel().catch(() => undefined);
        throw new ImagesRefused('image_changed', `video ${row.id} is not the file that was checked`);
      }
      return answer.body as unknown as AsyncIterable<Uint8Array>;
    },
  };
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
export async function fitImage(image: FittedImage, maxBytes: number, fit?: ImageRules['fit']): Promise<FittedImage | null> {
  if (!needsFitting({ ...image, bytes: image.bytes.length }, { maxBytes, fit })) return image;
  if (image.contentType === 'image/gif') return null;
  return shrink(image, maxBytes, fit?.maxSide, fit?.ratio);
}

/** A post's image rules with its pictures' shapes: a carousel's at its first picture's shape (`carouselRatio`). */
export function shapedFor<T extends Pick<ImageRules, 'maxBytes' | 'fit'>>(rules: T, images: ReadonlyArray<{ width: number; height: number }>): T {
  if (!rules.fit?.ratio) return rules;
  return { ...rules, fit: { ...rules.fit, ratio: carouselRatio(images, rules.fit.ratio) } };
}

/** Whether a picture's shape is outside the shapes a network takes (`fit.ratio`, Instagram's 4:5 to 1.91:1). */
function outsideRatio(width: number, height: number, ratio?: { min: number; max: number }): boolean {
  if (!ratio || width <= 0 || height <= 0) return false;
  return width / height < ratio.min || width / height > ratio.max;
}

/**
 * Whether a stored photo must be fitted before a network takes it: over its bytes, or (where the network limits them)
 * another type or over its longest side. The worker and the media address decide by this one rule, so the photo a
 * connector is told of is the one the address serves.
 */
export function needsFitting(file: { contentType: string; width: number; height: number; bytes: number }, rules: Pick<ImageRules, 'maxBytes' | 'fit'>): boolean {
  if (file.bytes > rules.maxBytes) return true;
  if (!rules.fit) return false;
  return !rules.fit.types.includes(file.contentType) || Math.max(file.width, file.height) > rules.fit.maxSide || outsideRatio(file.width, file.height, rules.fit.ratio);
}

async function shrink(image: FittedImage, maxBytes: number, maxSide?: number, ratio?: { min: number; max: number }): Promise<FittedImage | null> {
  // A picture more than twice the size cannot fit by a lower quality alone: those steps are not tried.
  const tried = image.bytes.length > maxBytes * 2 ? FIT_STEPS.filter((step) => step.side !== null) : FIT_STEPS;
  // A network with a longest side (TikTok's 1080): no step is larger, and the first steps are that side.
  const steps = maxSide === undefined ? tried : tried.map((step) => ({ ...step, side: Math.min(step.side ?? maxSide, maxSide) }));
  for (const step of steps) {
    let pipeline = sharp(image.bytes, { limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' });
    if (step.side !== null) pipeline = pipeline.resize({ width: step.side, height: step.side, fit: 'inside', withoutEnlargement: true });
    // A shape the network does not take gets white bars to the nearest one it does (Instagram): the whole picture
    // stays, nothing is cut off. The bars go on the shorter sides, so the longest side never grows.
    // Asked of the resized picture, not the stored one: rounding can carry a picture at the edge (1.91:1) just past it.
    if (ratio) {
      const sized = await pipeline.flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true });
      const { width, height } = sized.info;
      pipeline = sharp(sized.data, { raw: sized.info });
      if (outsideRatio(width, height, ratio)) {
        const { across, down } = barsFor(width, height, ratio);
        pipeline = pipeline.extend({ left: Math.floor(across / 2), right: Math.ceil(across / 2), top: Math.floor(down / 2), bottom: Math.ceil(down / 2), background: '#ffffff' });
      }
    }
    // The plain encoder, not the slower one the stored file was made with: this runs while a post waits to go out
    // (measured 13 Dec 2026 on a laptop: four 12-megapixel pictures full of detail took 66 seconds with it, and 4
    // seconds without).
    const out = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: step.quality }).toBuffer({ resolveWithObject: true });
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
export async function imagesToSend(db: Database, storage: Storage, postId: string, rules: ImageRules, expected: number, signal?: AbortSignal, address?: (postId: string, mediaId: string) => string): Promise<ContentMedia[]> {
  // A network that fetches the images (Threads) is given addresses, and the worker holds no file for it.
  if (rules.byAddress && !address) throw new Error(rules.fetchedAfterTake ? 'this copy has no media address for the network to fetch files from (MEDIA_HOST)' : 'this copy has no address for the network to fetch images from (APP_URL)');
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
    .where(and(eq(postMedia.postId, postId), eq(media.kind, 'image')))
    .orderBy(asc(postMedia.position));
  // Fewer rows than the post was counted with (a file's row is gone): never a post with some of its images.
  if (rows.length !== expected) throw new ImagesRefused('image_changed', `the post has ${expected} images and ${rows.length} could be read`);
  if (rows.length > rules.max) throw new ImagesRefused('images_not_taken', `the post has ${rows.length} images and the network takes ${rules.max}`);
  // A carousel's pictures at the first one's shape (Instagram), as the address serves them (post-images.ts).
  const shaped = shapedFor(rules, rows.map((row) => ({ width: row.width ?? 0, height: row.height ?? 0 })));
  const images: ContentMedia[] = [];
  for (const row of rows) {
    if (row.deletedAt || !row.storageKey || !row.contentType || !row.etag || row.bytes === null || !row.width || !row.height) throw new ImagesRefused('image_changed', `image ${row.id} is gone`);
    const about = { id: row.id, contentType: row.contentType, width: row.width, height: row.height, description: row.description };
    if (kept > 0 && row.networkMediaId && row.fresh) {
      images.push({ ...about, networkMediaId: row.networkMediaId });
      continue;
    }
    const { storageKey, etag, contentType, width, height } = row;
    const bytes = Number(row.bytes);
    if (rules.byAddress) {
      // The network fetches the file itself, so it is read here only when it must be fitted, to check it can be and to
      // tell the connector what it gets; the address fits it again, the same way, when it is fetched (post-images.ts,
      // media-host.ts), and serves only this same file.
      if (rules.gif === 'no' && contentType === 'image/gif') throw new ImagesRefused('image_refused', `image ${row.id} is a GIF, and the network takes none`);
      if (!needsFitting({ contentType, width, height, bytes }, shaped)) {
        // Within the cap: storage's own record of the file is compared with what was checked, without its bytes.
        if (signal?.aborted) throw new Error('out of time before every image was read');
        const object = await storage.head(storageKey);
        if (!object) {
          // A HEAD's 404 cannot tell a gone file from a wrong bucket; the read can (`Storage.get`), so only it fails the post.
          if ((await storage.get(storageKey, IMAGE_MAX_BYTES).catch((error: unknown) => (error instanceof ObjectTooLarge ? 'there' : Promise.reject(error)))) === null) throw new ImagesRefused('image_changed', `image ${row.id} is gone from storage`);
          throw new Error(`storage had no record of image ${row.id}, then had its file`);
        }
        if (object.etag !== etag || object.bytes !== bytes) throw new ImagesRefused('image_changed', `image ${row.id} is not the file that was checked`);
      } else {
        const fits = await oneAtATime(async () => {
          if (signal?.aborted) throw new Error('out of time before every image was read');
          const stored = await storage.get(storageKey, IMAGE_MAX_BYTES).catch((error: unknown) => {
            if (error instanceof ObjectTooLarge) throw new ImagesRefused('image_changed', `image ${row.id} is larger than any stored file`);
            throw error;
          });
          if (!stored || stored.object.etag !== etag || stored.body.length !== bytes) throw new ImagesRefused('image_changed', `image ${row.id} is not the file that was checked`);
          try {
            return await fitImage({ bytes: stored.body, contentType, width, height }, rules.maxBytes, shaped.fit);
          } catch (error) {
            throw new ImagesRefused('image_changed', `image ${row.id} cannot be opened: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
          }
        });
        if (!fits) throw new ImagesRefused('image_too_large', `image ${row.id} cannot be made to fit ${rules.maxBytes} bytes`);
        // The connector is told of the photo the address serves: the fitted one.
        images.push({ ...about, contentType: fits.contentType, width: fits.width, height: fits.height, url: address!(postId, row.id) });
        continue;
      }
      images.push({ ...about, url: address!(postId, row.id) });
      continue;
    }
    // One file is read and fitted at a time in a worker, so what waits in memory is the fitted pictures only.
    const fitted = await oneAtATime(async () => {
      // Out of time (the job's, or the images' own) while waiting its turn: nothing was read, and the post is tried again.
      if (signal?.aborted) throw new Error('out of time before every image was read');
      let stored: Awaited<ReturnType<Storage['get']>>;
      try {
        stored = await storage.get(storageKey, IMAGE_MAX_BYTES);
      } catch (error) {
        // Larger than anything Builtiz stores: not the file that was checked.
        if (error instanceof ObjectTooLarge) throw new ImagesRefused('image_changed', `image ${row.id} is larger than any stored file`);
        throw error;
      }
      if (!stored) throw new ImagesRefused('image_changed', `image ${row.id} is gone from storage`);
      if (stored.object.etag !== etag || stored.body.length !== bytes) throw new ImagesRefused('image_changed', `image ${row.id} is not the file that was checked`);
      try {
        return await fitImage({ bytes: stored.body, contentType, width, height }, rules.maxBytes);
      } catch (error) {
        // The checked file cannot be opened: trying again would fail the same way.
        throw new ImagesRefused('image_changed', `image ${row.id} cannot be opened: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
      }
    });
    if (!fitted) throw new ImagesRefused('image_too_large', `image ${row.id} cannot be made to fit ${rules.maxBytes} bytes`);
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
