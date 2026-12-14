import { randomUUID } from 'node:crypto';
import type { ContentMedia } from '@builtiz/connectors';
import sharp from 'sharp';

/**
 * Small pictures made on the spot for a live check's image post: one colour each, a JPEG, a PNG and, when asked, a
 * GIF, with their descriptions. Nothing of the person's is sent. The engine's own path (storage, the fit) is proven by
 * the tests; a live check proves only what the network does with the files.
 */
export async function liveCheckImages(kinds: ReadonlyArray<'image/jpeg' | 'image/png' | 'image/gif'>): Promise<ContentMedia[]> {
  const colours = ['#1e6bd6', '#d6731e', '#2f9e44', '#9c36b5'];
  return Promise.all(
    kinds.map(async (contentType, at) => {
      const width = 640 + at * 80;
      const height = 480;
      const made = sharp({ create: { width, height, channels: 3, background: colours[at % colours.length]! } });
      const bytes = await (contentType === 'image/gif' ? made.gif() : contentType === 'image/png' ? made.png() : made.jpeg({ quality: 85 })).toBuffer();
      return { id: randomUUID(), contentType, width, height, description: `Builtiz live check: picture ${at + 1}, one colour`, bytes: new Uint8Array(bytes) };
    }),
  );
}
