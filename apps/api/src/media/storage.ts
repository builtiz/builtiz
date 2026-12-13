import { AwsClient } from 'aws4fetch';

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
    async head(key: string, bucket?: string): Promise<StoredObject | null> {
      const answer = await call(address(key, bucket), { method: 'HEAD' });
      if (answer.status === 404) return null;
      if (!answer.ok) throw new StorageFailure(answer.status, 'head');
      return described(answer);
    },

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
      const said = await answer.text().catch(() => '');
      if (answer.status === 404 && /<Code>NoSuchKey<\/Code>/.test(said)) return 'missing';
      // A copy can answer 200 and still carry an error in its body.
      if (!answer.ok || /<Error>/.test(said)) throw new StorageFailure(answer.status, 'copy');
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
