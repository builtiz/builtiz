import { AwsClient } from 'aws4fetch';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Object storage for the files people upload: Cloudflare R2 on the hosted copy, any S3-compatible store on a
 * self-hosted one. This is the only module that signs requests to it (aws4fetch, Register 13 Dec, 31).
 *
 * A browser sends a file straight to storage with an address signed here for one key and one content type, valid a
 * short time. Storage cannot bound a signed upload's size, so the size is read after the upload (`head`) and a file
 * over the cap is removed.
 */
export interface StorageConfig {
  /** The S3 address, with no bucket and no path: https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  /** Where files live. Private: nothing in it is public. */
  bucket: string;
  /** Where the nightly copy goes (Register 13 Dec, 14). Without it no copy is made. */
  backupBucket?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 takes "auto". */
  region: string;
}

export interface StoredObject {
  bytes: number;
  /** Storage's own mark of the bytes, without quotes. It changes when the bytes do. */
  etag: string;
  contentType: string;
}

export class StorageFailure extends Error {
  constructor(
    readonly status: number,
    what: string,
  ) {
    super(`storage ${what} answered ${status}`);
  }
}
export class ObjectTooLarge extends Error {}

const STORAGE_KEYS = ['STORAGE_ENDPOINT', 'STORAGE_BUCKET', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY'] as const;

/**
 * The storage settings from the environment. None set: `null`, and Builtiz runs with text only. Some set: the
 * names still missing, so a half-configured copy stops at start-up and never loses an upload later.
 */
export function readStorageConfig(env: Record<string, string | undefined>): StorageConfig | null | { missing: string[] } {
  const missing = STORAGE_KEYS.filter((key) => !env[key]);
  if (missing.length === STORAGE_KEYS.length && !env.STORAGE_BACKUP_BUCKET) return null;
  if (missing.length > 0) return { missing: [...missing] };
  let endpoint: URL;
  try {
    endpoint = new URL(env.STORAGE_ENDPOINT!);
  } catch {
    return { missing: ['STORAGE_ENDPOINT'] };
  }
  if (endpoint.pathname !== '/' || endpoint.search || endpoint.hash) return { missing: ['STORAGE_ENDPOINT'] };
  return {
    endpoint: endpoint.origin,
    bucket: env.STORAGE_BUCKET!,
    ...(env.STORAGE_BACKUP_BUCKET ? { backupBucket: env.STORAGE_BACKUP_BUCKET } : {}),
    accessKeyId: env.STORAGE_ACCESS_KEY_ID!,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY!,
    region: env.STORAGE_REGION || 'auto',
  };
}

const CALL_MS = 20_000;
/** Reading or writing a whole video can take minutes on a small machine; a call still ends if storage stops answering. */
export const FILE_CALL_MS = 15 * 60_000;
/** The most parts one upload may have; Builtiz's own part size keeps far below it (S3 and R2 allow 10,000). */
const PARTS_MAX = 10_000;
const xmlEscape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unquote = (etag: string | null) => (etag ?? '').replace(/^W\//, '').replace(/^"|"$/g, '');
/** A key is letters, digits, "-", "_", "." and "/" only (Builtiz makes every key itself), so it needs no escaping. */
function checkedKey(key: string): string {
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(key) || key.length > 512 || key.split('/').some((part) => part === '.' || part === '..')) throw new Error('not a storage key');
  return key;
}

export type Storage = ReturnType<typeof createStorage>;

export function createStorage(config: StorageConfig) {
  const client = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: 's3', region: config.region, retries: 2 });
  const address = (key: string, bucket = config.bucket) => `${config.endpoint}/${bucket}/${checkedKey(key)}`;
  const described = (answer: Response): StoredObject => ({
    bytes: Number(answer.headers.get('content-length') ?? 0),
    etag: unquote(answer.headers.get('etag')),
    contentType: answer.headers.get('content-type') ?? 'application/octet-stream',
  });
  const call = (url: string, init: RequestInit = {}) => client.fetch(url, { ...init, signal: AbortSignal.timeout(CALL_MS) });
  const headOf = async (key: string, bucket?: string): Promise<StoredObject | null> => {
    const answer = await call(address(key, bucket), { method: 'HEAD' });
    if (answer.status === 404) return null;
    if (!answer.ok) throw new StorageFailure(answer.status, 'head');
    return described(answer);
  };

  return {
    config,

    /**
     * An address a browser can PUT one file to, for `seconds`. The content type and the size in bytes are part of
     * the signature: a browser that sends another type, or a file of another size, is refused by storage, so an
     * address signed for a small image cannot be used to store a large file.
     */
    async uploadUrl(key: string, contentType: string, bytes: number, seconds: number): Promise<string> {
      const url = new URL(address(key));
      url.searchParams.set('X-Amz-Expires', String(seconds));
      const signed = await client.sign(url.toString(), { method: 'PUT', headers: { 'content-type': contentType, 'content-length': String(bytes) }, aws: { signQuery: true, allHeaders: true } });
      return signed.url;
    },

    /** What storage holds under a key, or `null` when nothing is there. */
    head: headOf,

    /** The bytes under a key, or `null`. More than `maxBytes` is never read into memory: it throws. */
    async get(key: string, maxBytes: number): Promise<{ object: StoredObject; body: Buffer } | null> {
      const answer = await call(address(key));
      if (answer.status === 404) {
        // Only "no such key" means the file is gone. A missing bucket (a wrong STORAGE_BUCKET) answers 404 too, and
        // must never read as every file being gone: it is a failure, tried again.
        if (/NoSuchBucket/.test(await answer.text().catch(() => ''))) throw new StorageFailure(404, 'get (no such bucket)');
        return null;
      }
      if (!answer.ok) throw new StorageFailure(answer.status, 'get');
      const object = described(answer);
      if (object.bytes > maxBytes) {
        await answer.body?.cancel();
        throw new ObjectTooLarge();
      }
      const parts: Uint8Array[] = [];
      let read = 0;
      for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) {
        read += part.length;
        if (read > maxBytes) throw new ObjectTooLarge();
        parts.push(part);
      }
      return { object: { ...object, bytes: read }, body: Buffer.concat(parts) };
    },

    /** Writes bytes under a key and answers storage's mark of them. */
    async put(key: string, body: Buffer, contentType: string): Promise<string> {
      const answer = await call(address(key), { method: 'PUT', body: new Uint8Array(body), headers: { 'content-type': contentType } });
      if (!answer.ok) throw new StorageFailure(answer.status, 'put');
      const etag = unquote(answer.headers.get('etag'));
      // Without its mark a stored file could never be compared again when a post sends it.
      if (!etag) throw new StorageFailure(answer.status, 'put (no etag answered)');
      return etag;
    },

    /** Starts an upload in parts under a key, for one content type. Answers storage's id for it. */
    async startParts(key: string, contentType: string): Promise<string> {
      const answer = await call(`${address(key)}?uploads`, { method: 'POST', headers: { 'content-type': contentType } });
      const said = await answer.text().catch(() => '');
      const id = /<UploadId>([^<]+)<\/UploadId>/.exec(said)?.[1];
      if (!answer.ok || !id) throw new StorageFailure(answer.status, 'start parts');
      return id;
    },

    /**
     * One address per part, each signed for its part number and its exact size in bytes, valid for `seconds`: a
     * browser cannot send a larger part, or a part of another upload, to it.
     */
    async partUrls(key: string, uploadId: string, sizes: readonly number[], seconds: number): Promise<string[]> {
      if (sizes.length < 1 || sizes.length > PARTS_MAX) throw new Error('an upload has 1 to 10,000 parts');
      return Promise.all(
        sizes.map(async (size, index) => {
          const url = new URL(address(key));
          url.searchParams.set('partNumber', String(index + 1));
          url.searchParams.set('uploadId', uploadId);
          url.searchParams.set('X-Amz-Expires', String(seconds));
          const signed = await client.sign(url.toString(), { method: 'PUT', headers: { 'content-length': String(size) }, aws: { signQuery: true, allHeaders: true } });
          return signed.url;
        }),
      );
    },

    /**
     * Finishes an upload in parts with the parts storage says arrived, so the browser never has to read storage's
     * marks. `missing`: fewer than `count` parts are there (or the upload was stopped): nothing is finished. Safe
     * twice: once storage has made the file, the upload is gone and the file there answers `done`.
     */
    async finishParts(key: string, uploadId: string, count: number): Promise<'done' | 'missing'> {
      const listed = await call(`${address(key)}?uploadId=${encodeURIComponent(uploadId)}&max-parts=1000`);
      const said = await listed.text().catch(() => '');
      if (listed.status === 404 && /NoSuchUpload/.test(said)) return (await headOf(key)) ? 'done' : 'missing';
      if (!listed.ok || /<IsTruncated>true<\/IsTruncated>/.test(said)) throw new StorageFailure(listed.status, 'list parts');
      const parts = listedParts(said);
      for (let number = 1; number <= count; number += 1) if (!parts.some((part) => part.number === number)) return 'missing';
      const body = `<CompleteMultipartUpload>${parts
        .filter((part) => part.number <= count)
        .sort((a, b) => a.number - b.number)
        .map((part) => `<Part><PartNumber>${part.number}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      const answer = await call(`${address(key)}?uploadId=${encodeURIComponent(uploadId)}`, { method: 'POST', body, headers: { 'content-type': 'application/xml' } });
      const done = await answer.text().catch(() => '');
      if (answer.status === 404 && /NoSuchUpload/.test(done)) return (await headOf(key)) ? 'done' : 'missing';
      // A finish can answer 200 and still carry an error in its body. Another finish of the same upload (a second
      // "done" at the same moment) may have made the file meanwhile: then it is done, not a fault.
      if (!answer.ok || /<Error>/.test(done)) {
        if (await headOf(key)) return 'done';
        throw new StorageFailure(answer.status, 'finish parts');
      }
      return 'done';
    },

    /**
     * The parts of an open upload that storage holds, each with its size. `gone`: storage has no such upload (it
     * was finished or stopped).
     */
    async arrivedParts(key: string, uploadId: string): Promise<Array<{ number: number; bytes: number }> | 'gone'> {
      const listed = await call(`${address(key)}?uploadId=${encodeURIComponent(uploadId)}&max-parts=1000`);
      const said = await listed.text().catch(() => '');
      if (listed.status === 404 && /NoSuchUpload/.test(said)) return 'gone';
      if (!listed.ok || /<IsTruncated>true<\/IsTruncated>/.test(said)) throw new StorageFailure(listed.status, 'list parts');
      return listedParts(said).map((part) => ({ number: part.number, bytes: part.bytes }));
    },

    /**
     * Stops an upload in parts and drops what arrived. Stopping one already gone is fine: only a 404 that says so
     * (`NoSuchUpload`), never another, such as a bucket that is not there, which would leave the parts in place.
     */
    async stopParts(key: string, uploadId: string): Promise<void> {
      const answer = await call(`${address(key)}?uploadId=${encodeURIComponent(uploadId)}`, { method: 'DELETE' });
      if (answer.ok) return;
      if (answer.status === 404 && /NoSuchUpload/.test(await answer.text().catch(() => ''))) return;
      throw new StorageFailure(answer.status, 'stop parts');
    },

    /**
     * Reads a stored file into a local file, never into memory. `null` when nothing is there; more than `maxBytes`
     * is refused before reading (`ObjectTooLarge`), and the local file is removed if the read stops part way.
     */
    async download(key: string, path: string, maxBytes: number): Promise<StoredObject | null> {
      const answer = await client.fetch(address(key), { signal: AbortSignal.timeout(FILE_CALL_MS) });
      if (answer.status === 404) {
        if (/NoSuchBucket/.test(await answer.text().catch(() => ''))) throw new StorageFailure(404, 'download (no such bucket)');
        return null;
      }
      if (!answer.ok || !answer.body) throw new StorageFailure(answer.status, 'download');
      const object = described(answer);
      if (object.bytes > maxBytes) {
        await answer.body.cancel();
        throw new ObjectTooLarge();
      }
      let read = 0;
      const counted = Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream<Uint8Array>).on('data', (part: Buffer) => {
        read += part.length;
        if (read > maxBytes) counted.destroy(new ObjectTooLarge());
      });
      try {
        await pipeline(counted, createWriteStream(path));
      } catch (error) {
        await unlink(path).catch(() => undefined);
        throw error;
      }
      return { ...object, bytes: read };
    },

    /** Writes a local file to storage as it is read from disk, and answers storage's mark of it. */
    async putFile(key: string, path: string, contentType: string): Promise<string> {
      const { size } = await stat(path);
      const answer = await client.fetch(address(key), {
        method: 'PUT',
        body: Readable.toWeb(createReadStream(path)) as unknown as BodyInit,
        headers: { 'content-type': contentType, 'content-length': String(size), 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' },
        signal: AbortSignal.timeout(FILE_CALL_MS),
        duplex: 'half',
      } as RequestInit);
      if (!answer.ok) throw new StorageFailure(answer.status, 'put file');
      const etag = unquote(answer.headers.get('etag'));
      if (!etag) throw new StorageFailure(answer.status, 'put file (no etag answered)');
      return etag;
    },

    /**
     * Storage's own answer for a file, to pass on as it streams: all of it, or a range of bytes (a video player
     * asks for ranges, and Safari plays nothing without them). `null` when nothing is there. With `signal`, the read
     * lasts until it is aborted, not `FILE_CALL_MS`: a network pulling a 1 GB video may read slowly.
     */
    async read(key: string, range?: { start: number; end?: number }, signal?: AbortSignal): Promise<Response | null> {
      const headers: Record<string, string> = range ? { range: `bytes=${range.start}-${range.end ?? ''}` } : {};
      const clock = AbortSignal.timeout(FILE_CALL_MS);
      const answer = await client.fetch(address(key), { headers, signal: signal ? AbortSignal.any([signal, clock]) : clock });
      if (answer.status === 404) {
        if (/NoSuchBucket/.test(await answer.text().catch(() => ''))) throw new StorageFailure(404, 'read (no such bucket)');
        return null;
      }
      if (!answer.ok && answer.status !== 416) throw new StorageFailure(answer.status, 'read');
      return answer;
    },

    /** Removes a key. Removing what is not there is fine: a delete can run twice. */
    async remove(key: string, bucket?: string): Promise<void> {
      const answer = await call(address(key, bucket), { method: 'DELETE' });
      if (!answer.ok && answer.status !== 404) throw new StorageFailure(answer.status, 'delete');
    },

    /**
     * Copies a file into the backup bucket under the same key, inside storage: the bytes never pass through Builtiz.
     * `missing`: the main bucket no longer has the file, so nothing was copied. Only storage's own "no such key"
     * means that; a backup bucket that does not exist answers 404 too and is a failure, so a mistyped
     * STORAGE_BACKUP_BUCKET never reads as every file being gone. A copy is removed with `remove(key, backupBucket)`.
     */
    async copyToBackup(key: string): Promise<'copied' | 'missing'> {
      if (!config.backupBucket) throw new Error('no backup bucket is set');
      const answer = await call(address(key, config.backupBucket), { method: 'PUT', headers: { 'x-amz-copy-source': `/${config.bucket}/${checkedKey(key)}` } });
      const said = await answer.text().catch(() => { throw new StorageFailure(answer.status, 'copy (incomplete response)'); });
      if (answer.status === 404 && /<Code>NoSuchKey<\/Code>/.test(said)) return 'missing';
      // S3-compatible copies may return HTTP 200 before reporting an embedded error. Require a
      // complete CopyObjectResult document with a nonempty ETag, even if the transport says success.
      const result = /^(?:<\?xml\s+[^?]*\?>\s*)?<((?:[\w.-]+:)?CopyObjectResult)(?:\s+[^<>]*?)?>([\s\S]*)<\/\1>$/u.exec(said.trim());
      const fields = result?.[2] ?? '';
      const completeFields = /^\s*(?:<((?:[\w.-]+:)?[A-Za-z_][\w.-]*)(?:\s+[^<>]*?)?>[^<>]*<\/\1>\s*)+$/u.test(fields);
      const etags = [...fields.matchAll(/<((?:[\w.-]+:)?ETag)>([^<>]+)<\/\1>/gu)];
      const etag = unquote(etags[0]?.[2]?.trim().replace(/&quot;|&#34;|&#x22;/gi, '"') ?? '').trim();
      if (!answer.ok || !result || !completeFields || !etag || etags.length !== 1 || /<(?:[\w.-]+:)?Error\b/u.test(fields)) {
        throw new StorageFailure(answer.status, 'copy');
      }
      return 'copied';
    },
  };
}

/**
 * Storage as this process's settings name it: `null` with none set (this copy runs text only). Settings that are
 * half there stop the start, naming what is missing, before anything connects: a copy that looks set up for images
 * must not find out at the first upload.
 */
export function storageFromEnv(env: Record<string, string | undefined> = process.env): Storage | null {
  const config = readStorageConfig(env);
  if (config === null) return null;
  if ('missing' in config) throw new Error(`Image storage is half set up. Set ${config.missing.join(', ')}, or remove every STORAGE_ value to run without images.`);
  return createStorage(config);
}

/** The parts a ListParts answer names, each read from its own `<Part>` block, whatever order its fields come in. */
export function listedParts(xml: string): Array<{ number: number; etag: string; bytes: number }> {
  return [...xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].flatMap((block) => {
    const number = /<PartNumber>(\d+)<\/PartNumber>/.exec(block[1]!)?.[1];
    const etag = /<ETag>([^<]+)<\/ETag>/.exec(block[1]!)?.[1];
    const size = /<Size>(\d+)<\/Size>/.exec(block[1]!)?.[1];
    // A part whose size storage does not say counts as empty, so it is sent again, never trusted.
    return number && etag ? [{ number: Number(number), etag: etag.replace(/&quot;/g, '"'), bytes: Number(size ?? 0) }] : [];
  });
}
