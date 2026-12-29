import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, ObjectTooLarge, readStorageConfig, StorageFailure, type Storage } from '../src/media/storage.js';

let stand: StorageStandIn;
let storage: Storage;
let clock = new Date();
const ORIGIN = 'http://localhost:3999';

beforeAll(async () => {
  stand = await startStorageStandIn({ allowedOrigin: ORIGIN, now: () => clock });
  storage = createStorage({ endpoint: stand.url, bucket: 'files', backupBucket: 'files-backup', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
});
afterAll(() => stand.stop());

describe('storage settings', () => {
  const whole = { STORAGE_ENDPOINT: 'https://abc.r2.cloudflarestorage.com', STORAGE_BUCKET: 'files', STORAGE_ACCESS_KEY_ID: 'id', STORAGE_SECRET_ACCESS_KEY: 'secret' };

  it('none set means text only', () => {
    expect(readStorageConfig({})).toBeNull();
  });

  it('some set names what is missing, so a half-set copy stops at start-up', () => {
    expect(readStorageConfig({ STORAGE_BUCKET: 'files' })).toEqual({ missing: ['STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY'] });
    expect(readStorageConfig({ STORAGE_BACKUP_BUCKET: 'copy' })).toMatchObject({ missing: expect.any(Array) });
  });

  it('all set answers the settings, with "auto" as the region and no backup unless named', () => {
    expect(readStorageConfig(whole)).toEqual({ endpoint: 'https://abc.r2.cloudflarestorage.com', bucket: 'files', accessKeyId: 'id', secretAccessKey: 'secret', region: 'auto' });
    expect(readStorageConfig({ ...whole, STORAGE_BACKUP_BUCKET: 'copy' })).toMatchObject({ backupBucket: 'copy' });
  });

  it('refuses an endpoint with a path or that is not an address', () => {
    expect(readStorageConfig({ ...whole, STORAGE_ENDPOINT: 'https://abc.example/files' })).toEqual({ missing: ['STORAGE_ENDPOINT'] });
    expect(readStorageConfig({ ...whole, STORAGE_ENDPOINT: 'abc' })).toEqual({ missing: ['STORAGE_ENDPOINT'] });
  });
});

describe('storage', () => {
  it('writes, describes, reads and removes a file', async () => {
    const etag = await storage.put('a/one.jpg', Buffer.from('hello'), 'image/jpeg');
    expect(etag).toMatch(/^[0-9a-f]{32}$/);
    expect(await storage.head('a/one.jpg')).toEqual({ bytes: 5, etag, contentType: 'image/jpeg' });
    const read = await storage.get('a/one.jpg', 100);
    expect(read?.body.toString()).toBe('hello');
    expect(read?.object.etag).toBe(etag);
    await storage.remove('a/one.jpg');
    expect(await storage.head('a/one.jpg')).toBeNull();
    expect(await storage.get('a/one.jpg', 100)).toBeNull();
    // A delete can run twice.
    await storage.remove('a/one.jpg');
  });

  it('never reads more than it was told to', async () => {
    await storage.put('a/big.bin', Buffer.alloc(2000, 1), 'image/png');
    await expect(storage.get('a/big.bin', 1999)).rejects.toBeInstanceOf(ObjectTooLarge);
    expect((await storage.get('a/big.bin', 2000))?.body.length).toBe(2000);
  });

  it('copies a file to the backup bucket inside storage', async () => {
    const etag = await storage.put('a/kept.jpg', Buffer.from('keep me'), 'image/jpeg');
    await storage.copyToBackup('a/kept.jpg');
    expect(await storage.head('a/kept.jpg', 'files-backup')).toEqual({ bytes: 7, etag, contentType: 'image/jpeg' });
    await storage.remove('a/kept.jpg');
    expect(stand.bucket('files-backup').get('a/kept.jpg')?.body.toString()).toBe('keep me');
  });

  it.each([
    '',
    '<CopyObjectResult/>',
    '<CopyObjectResult><ETag>"abc"</ETag>',
    '<CopyObjectResult><ETag>""</ETag></CopyObjectResult>',
    '<CopyObjectResult><ETag>&quot;&quot;</ETag></CopyObjectResult>',
    '<CopyObjectResult><ETag>abc</ETag><LastModified></CopyObjectResult>',
    '<Error xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Code>InternalError</Code></Error>',
    '<CopyObjectResult><ETag>abc</ETag><Error type="copy">InternalError</Error></CopyObjectResult>',
  ])('refuses an incomplete or error response to a successful HTTP copy (%s)', async (body) => {
    stand.failNext(/^PUT \/files-backup\/a\/response.jpg$/, 200, 1, { body });
    await expect(storage.copyToBackup('a/response.jpg')).rejects.toBeInstanceOf(StorageFailure);
  });

  it('refuses a copy response whose connection ends before the promised length', async () => {
    stand.failNext(/^PUT \/files-backup\/a\/response.jpg$/, 200, 1, {
      body: '<CopyObjectResult><ETag>abc</ETag></CopyObjectResult>',
      interrupted: true,
    });
    await expect(storage.copyToBackup('a/response.jpg')).rejects.toBeInstanceOf(StorageFailure);
  });

  it('accepts a complete namespaced copy response with an entity-quoted opaque ETag', async () => {
    const body = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<s3:CopyObjectResult xmlns:s3="http://s3.amazonaws.com/doc/2006-03-01/">' +
      '<s3:ETag>&quot;opaque-2&quot;</s3:ETag><s3:LastModified>2026-03-01T10:00:00.000Z</s3:LastModified>' +
      '</s3:CopyObjectResult>';
    stand.failNext(/^PUT \/files-backup\/a\/response.jpg$/, 200, 1, { body });
    await expect(storage.copyToBackup('a/response.jpg')).resolves.toBe('copied');
  });

  it('says a file is missing when the main bucket no longer has it, and copies nothing', async () => {
    expect(await storage.copyToBackup('a/kept.jpg')).toBe('missing');
    expect(await storage.copyToBackup('a/never.jpg')).toBe('missing');
    expect(stand.bucket('files-backup').has('a/never.jpg')).toBe(false);
  });

  it('fails, never "missing", when the backup bucket itself does not exist', async () => {
    const wrong = createStorage({ ...storage.config, backupBucket: 'no-such-bucket' });
    await storage.put('a/here.jpg', Buffer.from('here'), 'image/jpeg');
    await expect(wrong.copyToBackup('a/here.jpg')).rejects.toBeInstanceOf(StorageFailure);
    await storage.remove('a/here.jpg');
  });

  it('removes a copy from the backup bucket and leaves the main bucket alone, twice without harm', async () => {
    await storage.put('a/both.jpg', Buffer.from('both'), 'image/jpeg');
    expect(await storage.copyToBackup('a/both.jpg')).toBe('copied');
    await storage.remove('a/both.jpg', 'files-backup');
    await storage.remove('a/both.jpg', 'files-backup');
    expect(stand.bucket('files-backup').has('a/both.jpg')).toBe(false);
    expect(await storage.head('a/both.jpg')).not.toBeNull();
    await storage.remove('a/both.jpg');
  });

  it('takes only keys Builtiz makes itself', async () => {
    for (const key of ['../other', 'a//b', '/a', 'a b', 'a?x=1', 'a/%2e%2e/b', '']) await expect(storage.head(key)).rejects.toThrow('not a storage key');
  });

  it('says so when storage fails, after trying again', async () => {
    stand.failNext(/^HEAD \/files\/a\/down\.jpg$/, 500, 10);
    await expect(storage.head('a/down.jpg')).rejects.toBeInstanceOf(StorageFailure);
    stand.failNext(/^HEAD \/files\/a\/blip\.jpg$/, 503, 1);
    expect(await storage.head('a/blip.jpg')).toBeNull();
  });

  it('refuses a request signed with another secret', async () => {
    const other = createStorage({ ...storage.config, secretAccessKey: 'wrong' });
    await expect(other.head('a/one.jpg')).rejects.toMatchObject({ status: 403 });
  });
});

describe('the address a browser uploads to', () => {
  it('takes one file of the signed content type, and nothing after its time', async () => {
    clock = new Date();
    const url = await storage.uploadUrl('u/photo', 'image/heic', 11, 900);
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
    expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
    expect(url).not.toContain(stand.secretAccessKey);

    const wrongType = await fetch(url, { method: 'PUT', body: 'x', headers: { 'content-type': 'text/html' } });
    expect(wrongType.status).toBe(403);
    expect(stand.bucket('files').has('u/photo')).toBe(false);

    // The size is signed too: an address for 11 bytes takes no larger file.
    const wrongSize = await fetch(url, { method: 'PUT', body: 'a much larger file than was signed for', headers: { 'content-type': 'image/heic' } });
    expect(wrongSize.status).toBe(403);
    expect(stand.bucket('files').has('u/photo')).toBe(false);

    const sent = await fetch(url, { method: 'PUT', body: 'photo bytes', headers: { 'content-type': 'image/heic' } });
    expect(sent.status).toBe(200);
    expect(await storage.head('u/photo')).toMatchObject({ bytes: 11, contentType: 'image/heic' });

    // The same address does not read the file back, and does not reach another key.
    expect((await fetch(url)).status).toBe(403);
    expect((await fetch(url.replace('/u/photo', '/u/other'), { method: 'PUT', body: 'x', headers: { 'content-type': 'image/heic' } })).status).toBe(403);

    clock = new Date(Date.now() + 901_000);
    expect((await fetch(url, { method: 'PUT', body: 'late', headers: { 'content-type': 'image/heic' } })).status).toBe(403);
    clock = new Date();
    expect((await storage.get('u/photo', 100))?.body.toString()).toBe('photo bytes');
  });

  it("answers the web app's browser, and no other site's", async () => {
    const url = await storage.uploadUrl('u/cors', 'image/png', 4, 900);
    const ask = (origin: string) => fetch(url, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' } });
    const ours = await ask(ORIGIN);
    expect(ours.status).toBe(204);
    expect(ours.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await ask('https://elsewhere.example')).headers.get('access-control-allow-origin')).toBeNull();
  });
});
