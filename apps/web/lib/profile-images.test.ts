import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BIO_DESTINATIONS } from './site-bio-destinations';
import { ProfileImages } from '@/components/site/profile-images';
import { CENTER, PICTURE_SIZES, cropArea, drawPicture, movePicture, pictureFile, picturePicker, readPicture } from './profile-images';

afterEach(() => vi.unstubAllGlobals());

const square = PICTURE_SIZES[0];
const photo = { width: 1600, height: 1200 };

describe('profile picture tool', () => {
  const network = BIO_DESTINATIONS.find(item => item.id === 'linkedin')!;
  const profile = {
    network, networks: [BIO_DESTINATIONS[0]!, network], name: 'North & West', sample: false,
    text: 'My edited headline <em>here</em>', onNetwork: vi.fn(), onName: vi.fn(), onPicture: vi.fn(),
  };

  it('offers a local picker without a form, a name to submit, or a remote image source', () => {
    const page = renderToStaticMarkup(createElement(ProfileImages, profile));
    expect(page).toContain('id="pictures"');
    expect(page).toMatch(/<h2[^>]*>Profile preview<\/h2>/);
    expect(page).toContain('Add profile picture');
    expect(page).toContain('ph-no-capture');
    expect(page).toContain('out of the saved kit');
    expect(page).toContain('type="file"');
    expect(page).not.toMatch(/<form|<img| name=| src=/);
  });

  it('previews the active network and the literal edited wording before a picture is chosen', () => {
    const page = renderToStaticMarkup(createElement(ProfileImages, profile));
    expect(page).toContain('aria-label="Preview network"');
    expect(page).toMatch(/<option value="linkedin" selected="">LinkedIn<\/option>/);
    expect(page).toContain('North &amp; West');
    expect(page).toContain('LinkedIn · Headline');
    expect(page).toContain('My edited headline &lt;em&gt;here&lt;/em&gt;');
    expect(page).toContain('href="#versions"');
    expect(page).not.toContain('Sunday Walks');
  });

  it('lets the visitor add a missing name without inventing a bio or a handle for an empty edit', () => {
    const page = renderToStaticMarkup(createElement(ProfileImages, { ...profile, name: '', text: '' }));
    expect(page).toContain('Add your name');
    expect(page).toContain('No text yet.');
    expect(page).not.toContain(network.example);
    expect(page).not.toContain('Round picture preview');
  });

  it('centers the largest possible crop and respects edges and zoom', () => {
    expect(cropArea(photo, square, CENTER)).toEqual({ x: 200, y: 0, width: 1200, height: 1200 });
    expect(cropArea(photo, square, { x: 100, y: 0, zoom: 200 })).toEqual({ x: 1000, y: 0, width: 600, height: 600 });
    expect(cropArea(photo, PICTURE_SIZES[4], CENTER)).toEqual({ x: 0, y: 400, width: 1600, height: 400 });
  });

  it('keeps wide and tall pictures inside the original for every output size', () => {
    for (const target of PICTURE_SIZES) {
      for (const source of [photo, { width: 403, height: 791 }, { width: 200, height: 200 }]) {
        for (const zoom of [100, 135, 400]) {
          const area = cropArea(source, target, { x: 100, y: 100, zoom });
          expect(area.width / area.height).toBeCloseTo(target.width / target.height);
          expect(area.x).toBeGreaterThanOrEqual(0);
          expect(area.y).toBeGreaterThanOrEqual(0);
          expect(area.x + area.width).toBeCloseTo(source.width);
          expect(area.y + area.height).toBeCloseTo(source.height);
        }
      }
    }
  });

  it('maps a drag back to the sliders, clamps edges and leaves a locked axis centered', () => {
    expect(movePicture(photo, square, CENTER, 0.1, 1)).toEqual({ x: 20, y: 50, zoom: 100 });
    expect(movePicture(photo, square, { ...CENTER, zoom: 200 }, -1, 1)).toEqual({ x: 100, y: 0, zoom: 200 });
  });
});

// Minimal headers for the size guard. Browser decoding is stubbed separately.
function png(width = 800, height = 600) {
  const bytes = new Uint8Array(32);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, width);
  header.setUint32(20, height);
  return new Blob([bytes], { type: 'image/png' });
}

const bitmap = () => ({ ...photo, close: vi.fn() } as ImageBitmap);

describe('local image selection', () => {
  it('refuses empty, disguised, oversized or malformed files before decoding', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    for (const file of [
      new Blob(), new Blob(['<svg onload="...">'.repeat(4)], { type: 'image/png' }),
      new Blob([png()], { type: 'image/svg+xml' }), new Blob([new Uint8Array(12_000_001)]),
      png(0, 30), png(8193, 10), png(6000, 4001),
      new Blob([new Uint8Array([255, 216, 255, 225, 0, 0]), new Uint8Array(32)]),
    ]) expect(await readPicture(file)).toEqual(expect.any(String));
    expect(decode).not.toHaveBeenCalled();
  });

  it('handles progressive JPEG with metadata and all three WebP headers', async () => {
    const image = bitmap();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
    for (const bytes of [
      [255, 216, 255, 225, 0, 4, 0, 0, 255, 194, 0, 12, 8, 4, 176, 6, 64],
      ...[
        [88, 0, 0, 0, 0, 0, 0, 0, 0, 63, 6, 0, 175, 4, 0],
        [76, 0, 0, 0, 0, 47, 63, 198, 43, 1],
        [32, 0, 0, 0, 0, 0, 0, 0, 157, 1, 42, 64, 6, 176, 4],
      ].map((part) => [82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, ...part]),
    ]) expect(await readPicture(new Blob([new Uint8Array(bytes), new Uint8Array(32)]))).toBe(image);
  });

  it('handles decode failures and releases decoded bitmaps exceeding the bounds', async () => {
    const large = { ...bitmap(), width: 9000 };
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValueOnce(new Error('private filename')).mockResolvedValueOnce(large));
    expect(await readPicture(png())).toMatch(/^Your browser/);
    expect(await readPicture(png())).toContain('24 megapixels');
    expect(large.close).toHaveBeenCalledOnce();
  });

  it('retains the current edit after failure and closes old bitmaps on replacement, removal or late completion', async () => {
    const a = bitmap(), b = bitmap(), late = bitmap();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(late));
    const picker = picturePicker();
    expect(await picker.open(png())).toEqual({ id: 1, image: a });
    expect(await picker.open(new Blob())).toEqual(expect.any(String));
    expect(a.close).not.toHaveBeenCalled();
    expect(await picker.open(png())).toEqual({ id: 3, image: b });
    expect(a.close).toHaveBeenCalledOnce();
    const pending = picker.open(png());
    picker.clear();
    expect(await pending).toBeNull();
    expect(b.close).toHaveBeenCalledOnce();
    expect(late.close).toHaveBeenCalledOnce();
  });
});

describe('picture export', () => {
  function canvasFor(blob: Blob | null) {
    const ctx = { clearRect: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
    const canvas = {
      width: 300, height: 300, getContext: () => ctx,
      toBlob: vi.fn((done: BlobCallback) => done(blob)),
    };
    vi.stubGlobal('document', { createElement: () => canvas });
    return { ctx, canvas };
  }

  it.each(['image/png', 'image/jpeg'] as const)('uses the preview area and selected output pixels for %s', async (format) => {
    const blob = new Blob(['encoded'], { type: format });
    const { ctx, canvas } = canvasFor(blob);
    const image = bitmap();
    const frame = { zoom: 200, x: 70, y: 40 };
    const size = PICTURE_SIZES[3];
    drawPicture(canvas as unknown as HTMLCanvasElement, image, cropArea(image, size, frame));
    const file = await pictureFile(image, size, frame, format);
    expect(ctx.drawImage.mock.calls[0]!.slice(0, 5)).toEqual(ctx.drawImage.mock.calls[1]!.slice(0, 5));
    expect(ctx.drawImage.mock.calls[1]!.slice(-4)).toEqual([0, 0, 1500, 500]);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), format, 0.92);
    expect(file).toEqual({ blob, filename: format === 'image/png' ? 'banner-1500x500.png' : 'banner-1500x500.jpg' });
    if (format === 'image/jpeg') {
      expect(ctx.fillStyle).toBe('white');
      expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 1500, 500);
    } else expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('does not offer a blank file or mislabel a silent fallback to PNG', async () => {
    for (const output of [null, new Blob([], { type: 'image/jpeg' }), new Blob(['fallback'], { type: 'image/png' })]) {
      canvasFor(output);
      await expect(pictureFile(bitmap(), square, CENTER, 'image/jpeg')).rejects.toThrow();
    }
  });
});
