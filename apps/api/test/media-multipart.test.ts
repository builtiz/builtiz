import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, listedParts, ObjectTooLarge, StorageFailure, type Storage } from '../src/media/storage.js';

/**
 * Videos go to storage in parts, straight from the browser (docs/research/2026-12-14-media-and-networks/
 * 7-video-base.md): Builtiz starts the upload, signs one address per part for its exact size, and finishes it by
 * asking storage which parts arrived, so the browser never needs to read storage's marks. The worker then reads
 * the file to a local file and writes its converted file from one, never holding a video in memory.
 */

let stand: StorageStandIn;
let storage: Storage;
let folder: string;
const PART = 1024;

beforeAll(async () => {
  stand = await startStorageStandIn({ minPartBytes: PART });
  storage = createStorage({ endpoint: stand.url, bucket: 'files', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
  folder = await mkdtemp(join(tmpdir(), 'builtiz-multipart-'));
});
afterAll(async () => {
  await stand.stop();
  await rm(folder, { recursive: true, force: true });
});

const bytesOf = (size: number, seed: number) => Buffer.from(Array.from({ length: size }, (_, i) => (i * 7 + seed) % 256));

async function putPart(url: string, body: Buffer) {
  return fetch(url, { method: 'PUT', body: new Uint8Array(body), headers: { 'content-length': String(body.length) } });
}

describe('an upload in parts', () => {
  it('sends parts to signed addresses and finishes with what storage says arrived', async () => {
    const whole = bytesOf(PART * 2 + 300, 1);
    const id = await storage.startParts('uploads/v1', 'video/mp4');
    const urls = await storage.partUrls('uploads/v1', id, [PART, PART, 300], 900);
    expect(urls).toHaveLength(3);
    // Out of order, as a browser sending several at once may.
    expect((await putPart(urls[2]!, whole.subarray(PART * 2))).status).toBe(200);
    expect((await putPart(urls[0]!, whole.subarray(0, PART))).status).toBe(200);
    expect((await putPart(urls[1]!, whole.subarray(PART, PART * 2))).status).toBe(200);
    expect(await storage.finishParts('uploads/v1', id, 3)).toBe('done');
    const head = await storage.head('uploads/v1');
    expect(head).toMatchObject({ bytes: whole.length, contentType: 'video/mp4' });
    expect((await storage.get('uploads/v1', whole.length))?.body.equals(whole)).toBe(true);
  });

  it('a part address takes only its own size', async () => {
    const id = await storage.startParts('uploads/v2', 'video/mp4');
    const [url] = await storage.partUrls('uploads/v2', id, [PART, 10], 900);
    expect((await putPart(url!, bytesOf(PART + 1, 2))).status).toBe(403);
    await storage.stopParts('uploads/v2', id);
  });

  it('answers "missing" while a part has not arrived, and finishes once it has', async () => {
    const id = await storage.startParts('uploads/v3', 'video/quicktime');
    const urls = await storage.partUrls('uploads/v3', id, [PART, 5], 900);
    await putPart(urls[0]!, bytesOf(PART, 3));
    expect(await storage.finishParts('uploads/v3', id, 2)).toBe('missing');
    expect(await storage.head('uploads/v3')).toBeNull();
    await putPart(urls[1]!, bytesOf(5, 4));
    expect(await storage.finishParts('uploads/v3', id, 2)).toBe('done');
    expect((await storage.head('uploads/v3'))?.bytes).toBe(PART + 5);
  });

  it('finishing twice is safe: the second answers "done" when the file is there', async () => {
    const id = await storage.startParts('uploads/v4', 'video/mp4');
    const [url] = await storage.partUrls('uploads/v4', id, [7], 900);
    await putPart(url!, bytesOf(7, 5));
    expect(await storage.finishParts('uploads/v4', id, 1)).toBe('done');
    expect(await storage.finishParts('uploads/v4', id, 1)).toBe('done');
  });

  it('stopping an upload removes its parts; stopping twice is fine', async () => {
    const id = await storage.startParts('uploads/v5', 'video/mp4');
    const [url] = await storage.partUrls('uploads/v5', id, [9], 900);
    await putPart(url!, bytesOf(9, 6));
    await storage.stopParts('uploads/v5', id);
    await storage.stopParts('uploads/v5', id);
    expect(await storage.finishParts('uploads/v5', id, 1)).toBe('missing');
    expect((await putPart(url!, bytesOf(9, 6))).status).toBe(404);
  });

  it('a storage fault is a failure, never "missing"', async () => {
    const id = await storage.startParts('uploads/v6', 'video/mp4');
    stand.failNext(/^GET \/files\/uploads\/v6$/, 500, 3);
    await expect(storage.finishParts('uploads/v6', id, 1)).rejects.toBeInstanceOf(StorageFailure);
    await storage.stopParts('uploads/v6', id);
  });
});

describe('the parts of an open upload', () => {
  it('names each part that arrived with its size, and says when the upload is gone', async () => {
    const id = await storage.startParts('uploads/v9', 'video/mp4');
    const urls = await storage.partUrls('uploads/v9', id, [PART, PART, 300], 900);
    await putPart(urls[2]!, bytesOf(300, 3));
    await putPart(urls[0]!, bytesOf(PART, 3));
    expect(await storage.arrivedParts('uploads/v9', id)).toEqual(expect.arrayContaining([{ number: 1, bytes: PART }, { number: 3, bytes: 300 }]));
    await storage.stopParts('uploads/v9', id);
    expect(await storage.arrivedParts('uploads/v9', id)).toBe('gone');
  });
});

describe('files on disk', () => {
  it('reads a stored file to a local file, and refuses one over the limit before reading it', async () => {
    const body = bytesOf(5000, 7);
    await storage.put('videos/a.mp4', body, 'video/mp4');
    const path = join(folder, 'a.mp4');
    const object = await storage.download('videos/a.mp4', path, 5000);
    expect(object).toMatchObject({ bytes: 5000, contentType: 'video/mp4' });
    expect((await readFile(path)).equals(body)).toBe(true);
    await expect(storage.download('videos/a.mp4', join(folder, 'b.mp4'), 4999)).rejects.toBeInstanceOf(ObjectTooLarge);
    expect(await storage.download('videos/none.mp4', join(folder, 'c.mp4'), 5000)).toBeNull();
  });

  it('writes a local file to storage without reading it into memory, and answers its mark', async () => {
    const body = bytesOf(70_000, 8);
    const path = join(folder, 'up.mp4');
    await writeFile(path, body);
    const etag = await storage.putFile('videos/up.mp4', path, 'video/mp4');
    expect(await storage.head('videos/up.mp4')).toEqual({ bytes: body.length, etag, contentType: 'video/mp4' });
  });

  it('reads part of a file, for a player that asks for a range', async () => {
    const body = bytesOf(3000, 9);
    await storage.put('videos/r.mp4', body, 'video/mp4');
    const part = await storage.read('videos/r.mp4', { start: 100, end: 199 });
    expect(part?.status).toBe(206);
    expect(part?.headers.get('content-range')).toBe('bytes 100-199/3000');
    expect(Buffer.from(await part!.arrayBuffer()).equals(body.subarray(100, 200))).toBe(true);
    const all = await storage.read('videos/r.mp4');
    expect(all?.status).toBe(200);
    expect(Buffer.from(await all!.arrayBuffer()).equals(body)).toBe(true);
    expect(await storage.read('videos/none.mp4')).toBeNull();
  });
});

describe('reading which parts arrived', () => {
  it('reads each part from its own block, whichever field a storage writes first', () => {
    const awsOrder = '<ListPartsResult><Part><PartNumber>1</PartNumber><LastModified>x</LastModified><ETag>&quot;a&quot;</ETag><Size>5</Size></Part><Part><PartNumber>2</PartNumber><ETag>&quot;b&quot;</ETag></Part></ListPartsResult>';
    const etagFirst = '<ListPartsResult><Part><ETag>"a"</ETag><PartNumber>1</PartNumber></Part><Part><ETag>"b"</ETag><Size>5</Size><PartNumber>2</PartNumber></Part></ListPartsResult>';
    // A part whose size storage does not say reads as empty, so a resumed upload sends it again.
    expect(listedParts(awsOrder)).toEqual([{ number: 1, etag: '"a"', bytes: 5 }, { number: 2, etag: '"b"', bytes: 0 }]);
    expect(listedParts(etagFirst)).toEqual([{ number: 1, etag: '"a"', bytes: 0 }, { number: 2, etag: '"b"', bytes: 5 }]);
  });
});
