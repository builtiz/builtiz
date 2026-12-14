import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { convertImage, IMAGE_MAX_BYTES, STORED_LONGEST_SIDE } from '../src/media/convert.js';

const fixture = (name: string) => readFile(new URL(`./fixtures/media/${name}`, import.meta.url));
const flat = (width: number, height: number, background = '#336699') => sharp({ create: { width, height, channels: 3, background } });
/** The colour of one pixel of a stored image, as [red, green, blue]. */
async function pixel(bytes: Buffer, left: number, top: number): Promise<number[]> {
  const { data } = await sharp(bytes).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [...data];
}

describe('convertImage: what Builtiz stores of an uploaded image', () => {
  it('removes the place a photo was taken, and everything else that is not the picture', async () => {
    const photo = await flat(64, 48)
      .withExif({ IFD0: { Make: 'TestCam', Copyright: 'someone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 22/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '4/1 53/1 0/1' } })
      .jpeg()
      .toBuffer();
    // The test is only worth something if the place is in the file to begin with.
    expect((await sharp(photo).metadata()).exif?.includes(Buffer.from('TestCam'))).toBe(true);
    const stored = await convertImage(photo);
    if (!stored.ok) throw new Error(stored.refusal);
    const meta = await sharp(stored.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(stored.bytes.includes(Buffer.from('TestCam'))).toBe(false);
    expect(stored.bytes.includes(Buffer.from('GPS'))).toBe(false);
    expect(stored).toMatchObject({ contentType: 'image/jpeg', width: 64, height: 48 });
  });

  it('turns a photo upright before the turn mark is removed', async () => {
    // 80 wide and 40 high, marked "turn a quarter clockwise to see it": upright it is 40 wide and 80 high.
    const sideways = await flat(80, 40).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const stored = await convertImage(sideways);
    expect(stored).toMatchObject({ ok: true, width: 40, height: 80 });
  });

  it('turns an iPhone HEIC into a JPEG, the right way round and in its colours', async () => {
    const stored = await convertImage(await fixture('red-left-blue-right.heic'));
    if (!stored.ok) throw new Error(stored.refusal);
    expect(stored).toMatchObject({ contentType: 'image/jpeg', width: 80, height: 60 });
    expect((await sharp(stored.bytes).metadata()).format).toBe('jpeg');
    const [leftRed, , leftBlue] = await pixel(stored.bytes, 10, 30);
    const [rightRed, , rightBlue] = await pixel(stored.bytes, 70, 30);
    expect(leftRed).toBeGreaterThan(150);
    expect(leftBlue).toBeLessThan(60);
    expect(rightBlue).toBeGreaterThan(150);
    expect(rightRed).toBeLessThan(60);
  });

  it('refuses a HEIC over 12 megapixels without opening its pixels', async () => {
    expect(await convertImage(await fixture('over-12-megapixels.heic'))).toEqual({ ok: false, refusal: 'heic_too_many_pixels' });
  });

  it('takes a JPEG of the same size a HEIC is refused at', async () => {
    const stored = await convertImage(await flat(4100, 3100).jpeg().toBuffer());
    expect(stored).toMatchObject({ ok: true, contentType: 'image/jpeg', width: STORED_LONGEST_SIDE, height: 3097 });
  });

  it('never makes a small image larger', async () => {
    expect(await convertImage(await flat(30, 20).png().toBuffer())).toMatchObject({ ok: true, width: 30, height: 20 });
  });

  it('keeps a PNG with see-through parts a PNG, and makes one without them a JPEG', async () => {
    const seeThrough = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    const solid = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
    expect(await convertImage(seeThrough)).toMatchObject({ ok: true, contentType: 'image/png' });
    expect(await convertImage(solid)).toMatchObject({ ok: true, contentType: 'image/jpeg' });
  });

  it('turns a WebP into a JPEG, since not every network takes WebP', async () => {
    expect(await convertImage(await flat(20, 20).webp().toBuffer())).toMatchObject({ ok: true, contentType: 'image/jpeg' });
  });

  it('keeps an animated GIF moving, without the comments and other hidden blocks a GIF can carry', async () => {
    const oneFrame = await flat(10, 20, '#00ff00').gif().toBuffer();
    const twoFrames = await sharp(Buffer.concat([await flat(10, 10, '#ff0000').raw().toBuffer(), await flat(10, 10, '#0000ff').raw().toBuffer()]), { raw: { width: 10, height: 20, channels: 3, pageHeight: 10 } })
      .gif({ loop: 0 })
      .toBuffer();
    // A comment block right after the header and screen descriptor (and the colour table, when there is one), and
    // words after the file's end mark.
    const tableBytes = twoFrames[10]! & 0x80 ? 3 * 2 ** ((twoFrames[10]! & 0x07) + 1) : 0;
    const at = 13 + tableBytes;
    const secret = Buffer.from('52.3702N 4.8952E at home');
    const withHidden = Buffer.concat([twoFrames.subarray(0, at), Buffer.from([0x21, 0xfe, secret.length]), secret, Buffer.from([0x00]), twoFrames.subarray(at), Buffer.from('trailing words')]);
    expect((await sharp(withHidden).metadata()).pages).toBe(2);
    const stored = await convertImage(withHidden);
    if (!stored.ok) throw new Error(stored.refusal);
    expect(stored).toMatchObject({ contentType: 'image/gif', width: 10, height: 10 });
    expect((await sharp(stored.bytes).metadata()).pages).toBe(2);
    expect(stored.bytes.includes(secret)).toBe(false);
    expect(stored.bytes.includes(Buffer.from('trailing words'))).toBe(false);
    // One frame is a picture like any other.
    expect(await convertImage(oneFrame)).toMatchObject({ ok: true, contentType: 'image/jpeg' });
  });

  it('reads the type from the bytes: a text file, an empty file and a cut-off file are refused', async () => {
    expect(await convertImage(Buffer.from('<html>not a picture</html>'))).toEqual({ ok: false, refusal: 'not_an_image' });
    expect(await convertImage(Buffer.alloc(0))).toEqual({ ok: false, refusal: 'not_an_image' });
    const whole = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#123456', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).jpeg().toBuffer();
    expect(await convertImage(whole.subarray(0, Math.floor(whole.length / 2)))).toEqual({ ok: false, refusal: 'not_an_image' });
    // An SVG is a program a browser runs, not a picture Builtiz stores.
    expect(await convertImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toEqual({ ok: false, refusal: 'not_an_image' });
  });

  it('refuses a file over 25 MB before reading it', async () => {
    expect(await convertImage(Buffer.alloc(IMAGE_MAX_BYTES + 1, 1))).toEqual({ ok: false, refusal: 'too_large' });
  });

  it('refuses a picture with more pixels than the worker has memory for', async () => {
    // 8,000 by 7,000 is 56 megapixels; a flat colour keeps the file small.
    expect(await convertImage(await flat(8000, 7000).png({ compressionLevel: 9 }).toBuffer())).toEqual({ ok: false, refusal: 'too_many_pixels' });
  });
});
