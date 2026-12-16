import decodeHeic from 'heic-decode';
import sharp, { type Metadata, type Sharp } from 'sharp';

/**
 * What Builtiz stores of an image a person uploads (Register 13 Dec, 12, 14, 30 and 32): one file, never the
 * original. A JPEG, or a PNG when the image has see-through parts, turned upright, at most 4,096 px on its longest
 * side, with everything that is not the picture removed (the place it was taken, the camera, the time). An
 * animated GIF stays a GIF, drawn again frame by frame so nothing hidden in the file is kept.
 *
 * Each network's own size cap is applied when the post is prepared, so a network chosen later still gets a file
 * that fits.
 */
export const IMAGE_MAX_BYTES = 25_000_000;
/** An iPhone's 12-megapixel photo is 4,032 by 3,024: 12,192,768 pixels. A larger HEIC is refused (13 Dec, 32). */
export const HEIC_MAX_PIXELS = 12_500_000;
/** Any other type: enough for a 48-megapixel photo, and a bound on the memory one image can take. */
export const IMAGE_MAX_PIXELS = 50_000_000;
export const STORED_LONGEST_SIDE = 4096;

export type StoredContentType = 'image/jpeg' | 'image/png' | 'image/gif';
export type ImageRefusal = 'not_an_image' | 'too_large' | 'heic_too_many_pixels' | 'too_many_pixels';
export type Converted =
  | { ok: true; bytes: Buffer; contentType: StoredContentType; width: number; height: number }
  | { ok: false; refusal: ImageRefusal };

// One image at a time, on one thread, and nothing kept between images: the worker has 512 MB for everything.
sharp.concurrency(1);
sharp.cache(false);

const JPEG_QUALITY = 88;

// One picture is open at a time in a process, whatever asks: the check of a new upload, or a post's image being read
// and made to fit while up to 10 posts go out at once. An opened picture takes tens of megabytes (up to 200 for the
// largest upload), and the worker has 512 MB for everything.
let line: Promise<unknown> = Promise.resolve();
export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const turn = line.then(work, work);
  line = turn.catch(() => undefined);
  return turn;
}

/**
 * Reads the type from the file's own bytes, never from a name or a header. Refuses what is not an image Builtiz
 * takes (JPEG, PNG, GIF, WebP, AVIF, HEIC), what is too large, and a file that cannot be read to its end.
 */
export async function convertImage(input: Buffer): Promise<Converted> {
  if (input.length === 0) return { ok: false, refusal: 'not_an_image' };
  if (input.length > IMAGE_MAX_BYTES) return { ok: false, refusal: 'too_large' };
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    return { ok: false, refusal: 'not_an_image' };
  }
  const { format, width, height } = meta;
  if (!width || !height || !format || !['jpeg', 'png', 'gif', 'webp', 'heif'].includes(format)) return { ok: false, refusal: 'not_an_image' };
  const pixels = width * height;
  const heic = format === 'heif' && meta.compression !== 'av1';
  if (heic && pixels > HEIC_MAX_PIXELS) return { ok: false, refusal: 'heic_too_many_pixels' };
  if (pixels > IMAGE_MAX_PIXELS) return { ok: false, refusal: 'too_many_pixels' };

  try {
    if (format === 'gif' && (meta.pages ?? 1) > 1) {
      // Drawn again frame by frame: a GIF can carry comments and other hidden blocks, and words after its end.
      // A file cut short is refused here and not by a network later.
      const moving = await sharp(input, { animated: true, limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' }).gif().toBuffer({ resolveWithObject: true });
      return { ok: true, bytes: moving.data, contentType: 'image/gif', width: moving.info.width, height: moving.info.pageHeight ?? height };
    }
    let image: Sharp;
    if (heic) {
      // sharp's ready-made build has no HEVC decoder, so the pixels come from libheif, already upright. The size
      // is asked of libheif itself before any pixel is opened: the two readers may not agree on a crafted file.
      const pictures = await decodeHeic.all({ buffer: input });
      try {
        const first = pictures[0];
        if (!first) return { ok: false, refusal: 'not_an_image' };
        if (first.width * first.height > HEIC_MAX_PIXELS) return { ok: false, refusal: 'heic_too_many_pixels' };
        const decoded = await first.decode();
        if (decoded.data.byteLength !== decoded.width * decoded.height * 4 || decoded.width * decoded.height > HEIC_MAX_PIXELS) return { ok: false, refusal: 'not_an_image' };
        image = sharp(Buffer.from(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength), { raw: { width: decoded.width, height: decoded.height, channels: 4 }, limitInputPixels: HEIC_MAX_PIXELS });
      } finally {
        pictures.dispose();
      }
    } else {
      image = sharp(input, { limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' }).rotate();
    }
    image = image.resize({ width: STORED_LONGEST_SIDE, height: STORED_LONGEST_SIDE, fit: 'inside', withoutEnlargement: true });
    // No withMetadata: sharp then writes the picture alone, in sRGB.
    const seeThrough = !heic && meta.hasAlpha === true && !(await sharp(input, { limitInputPixels: IMAGE_MAX_PIXELS }).stats()).isOpaque;
    const out = seeThrough ? await image.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true }) : await image.flatten({ background: '#ffffff' }).jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { ok: true, bytes: out.data, contentType: seeThrough ? 'image/png' : 'image/jpeg', width: out.info.width, height: out.info.height };
  } catch {
    return { ok: false, refusal: 'not_an_image' };
  }
}

/** The longer side of a file's small copy: a tile is 88 px and a preview at most 288 px tall, on a screen of 2 pixels a point. */
export const SMALL_LONGEST_SIDE = 640;
const SMALL_JPEG_QUALITY = 78;

export interface SmallCopy {
  bytes: Buffer;
  contentType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

/**
 * The small copy of a stored picture (or of a video's first frame): at most 640 px on its longer side, never made
 * larger, a JPEG, or a PNG when parts of it are see-through; a moving GIF gives its first frame. A screen that shows
 * a tile or a preview reads this and never the stored file. Null when the bytes cannot be read: a file is kept
 * without its small copy, never refused for it.
 */
export async function smallCopy(input: Buffer): Promise<SmallCopy | null> {
  try {
    const open = () => sharp(input, { limitInputPixels: IMAGE_MAX_PIXELS, pages: 1 });
    const meta = await open().metadata();
    const seeThrough = meta.hasAlpha === true && !(await open().stats()).isOpaque;
    const sized = open().rotate().resize({ width: SMALL_LONGEST_SIDE, height: SMALL_LONGEST_SIDE, fit: 'inside', withoutEnlargement: true });
    const out = seeThrough ? await sized.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true }) : await sized.flatten({ background: '#ffffff' }).jpeg({ quality: SMALL_JPEG_QUALITY, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { bytes: out.data, contentType: seeThrough ? 'image/png' : 'image/jpeg', width: out.info.width, height: out.info.height };
  } catch {
    return null;
  }
}
