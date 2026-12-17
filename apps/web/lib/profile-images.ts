/** A crop is a rectangle in the oriented source, never in a resized preview. */
export const PICTURE_SIZES = [
  { width: 800, height: 800 },
  { width: 400, height: 400 },
  { width: 1024, height: 1024 },
  { width: 1500, height: 500 },
  { width: 1584, height: 396 },
] as const;

type Size = { width: number; height: number };
export type Frame = { x: number; y: number; zoom: number };
export const CENTER: Frame = { x: 50, y: 50, zoom: 100 };
export type PictureFormat = 'image/jpeg' | 'image/png';

const percent = (n: number) => Math.max(0, Math.min(100, n));

export function cropArea(source: Size, target: Size, frame: Frame) {
  const scale = Math.min(source.width / target.width, source.height / target.height) * 100 / frame.zoom;
  const width = Math.min(source.width, target.width * scale);
  const height = Math.min(source.height, target.height * scale);
  return {
    width, height,
    x: (source.width - width) * percent(frame.x) / 100,
    y: (source.height - height) * percent(frame.y) / 100,
  };
}

/** Dragging a photo to the right reveals more of its left edge. Deltas are fractions of the preview. */
export function movePicture(source: Size, target: Size, start: Frame, dx: number, dy: number): Frame {
  const area = cropArea(source, target, start);
  const move = (position: number, full: number, visible: number, by: number) =>
    full - visible < 0.001 ? position : percent(Math.round(position - by * visible * 100 / (full - visible)));
  return { ...start, x: move(start.x, source.width, area.width, dx), y: move(start.y, source.height, area.height, dy) };
}

const TOO_LARGE = 'Choose an image up to 24 megapixels and 8,192 pixels on each side.';
const UNREADABLE = 'Your browser could not open this picture. Try another JPG, PNG or WebP file.';
const withinBounds = ({ width, height }: Size) =>
  width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 24_000_000;

// Check pixel cost before decoding, even for tiny compressed files. Bound the JPEG metadata walk.
// The browser still validates the file and handles camera orientation.
function header(data: DataView, type: string): Size | null {
  const byte = (offset: number) => data.getUint8(offset);
  const word = (offset: number) => data.getUint16(offset);
  const tag = (offset: number) => data.getUint32(offset);
  if (data.byteLength < 30) return null;
  if ((!type || type === 'image/png') && tag(0) === 0x89504e47 && tag(4) === 0x0d0a1a0a && tag(12) === 0x49484452) {
    return { width: tag(16), height: tag(20) };
  }
  if ((!type || type === 'image/jpeg') && word(0) === 0xffd8) {
    let pos = 2;
    while (pos + 9 <= data.byteLength && byte(pos) === 0xff) {
      const marker = byte(pos + 1);
      if (marker === 0xff) { pos++; continue; }
      if (marker === 0xda || marker === 0xd9) break;
      const length = word(pos + 2);
      if (length < 2) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) return { width: word(pos + 7), height: word(pos + 5) };
      pos += 2 + length;
    }
  }
  if ((!type || type === 'image/webp') && tag(0) === 0x52494646 && tag(8) === 0x57454250) {
    // Extended, lossless and lossy WebP have three different size encodings.
    if (tag(12) === 0x56503858) {
      const size = (i: number) => 1 + data.getUint16(i, true) + byte(i + 2) * 65536;
      return { width: size(24), height: size(27) };
    }
    if (tag(12) === 0x5650384c && byte(20) === 0x2f) {
      const bits = data.getUint32(21, true);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (tag(12) === 0x56503820 && word(23) === 0x9d01 && byte(25) === 0x2a) {
      return { width: data.getUint16(26, true) & 0x3fff, height: data.getUint16(28, true) & 0x3fff };
    }
  }
  return null;
}

export async function readPicture(file: Blob): Promise<ImageBitmap | string> {
  if (file.size > 12_000_000) return 'Choose a file up to 12 MB.';
  if (typeof createImageBitmap !== 'function') return 'Open this tool in a newer browser to crop pictures.';
  try {
    const size = header(new DataView(await file.slice(0, 1024 * 1024).arrayBuffer()), file.type);
    if (!size) return UNREADABLE;
    if (!withinBounds(size)) return TOO_LARGE;
    const image = await createImageBitmap(file);
    if (withinBounds(image)) return image;
    image.close();
    return TOO_LARGE;
  } catch {
    return UNREADABLE;
  }
}

/** Keep the current edit on read failure. Replacing or removing a picture also cancels pending reads. */
export function picturePicker() {
  let revision = 0;
  let current: ImageBitmap | null = null;
  return {
    async open(file: Blob) {
      const id = ++revision;
      const image = await readPicture(file);
      if (id !== revision) {
        if (typeof image !== 'string') image.close();
        return null;
      }
      if (typeof image === 'string') return image;
      current?.close();
      current = image;
      return { id, image };
    },
    clear() {
      revision++;
      current?.close();
      current = null;
    },
  };
}

/** Previews and downloads draw the same pixels. Only JPEG needs a solid background. */
export function drawPicture(canvas: HTMLCanvasElement, image: ImageBitmap, area: ReturnType<typeof cropArea>, opaque = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error();
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (opaque) {
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, width, height);
}

export async function pictureFile(image: ImageBitmap, size: Size, frame: Frame, format: PictureFormat) {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  drawPicture(canvas, image, cropArea(image, size, frame), format === 'image/jpeg');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, 0.92));
  if (!blob?.size || blob.type !== format) throw new Error();
  const name = size.width === size.height ? 'profile' : 'banner';
  return { blob, filename: `${name}-${size.width}x${size.height}.${format === 'image/png' ? 'png' : 'jpg'}` };
}
