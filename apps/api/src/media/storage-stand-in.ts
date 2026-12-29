import { AwsV4Signer } from 'aws4fetch';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for S3-compatible storage, for tests and local runs: it keeps files in memory and forgets them when
 * it stops. It checks every request's signature the way storage does, so a signed upload address works only for
 * its key, its content type and its time, and it answers a browser's CORS questions for the web app's address.
 *
 * Uploads in parts work as S3 and R2 describe them (start, a part per signed address, list, finish, stop), with R2's
 * rule that every part but the last is at least `minPartBytes` and all of them the same size. A read can ask for a
 * range. It is not storage: no listing of files, path-style addresses only (`/<bucket>/<key>`).
 */
export interface StorageStandIn {
  url: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** What a bucket holds, by key. Tests read and change it to play a file that went missing or changed. */
  bucket(name: string): Map<string, { body: Buffer; contentType: string; etag: string }>;
  /** Every request served, oldest first: "PUT /bucket/key". */
  calls: string[];
  /** Answer the next requests whose line matches with this status, `times` times. */
  failNext(match: RegExp, status: number, times?: number, response?: { body: string; interrupted?: boolean }): void;
  stop(): Promise<void>;
}

const etagOf = (body: Buffer) => createHash('md5').update(body).digest('hex');
const xml = (code: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code></Error>`;

async function bodyOf(request: IncomingMessage, most: number): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let read = 0;
  for await (const part of request) {
    read += (part as Buffer).length;
    if (read > most) return null;
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts);
}

export async function startStorageStandIn(options: { port?: number; allowedOrigin?: string; now?: () => Date; minPartBytes?: number } = {}): Promise<StorageStandIn> {
  const minPartBytes = options.minPartBytes ?? 5 * 1024 * 1024;
  /** Uploads in parts still open, by their id: the key, its type and the parts that arrived. */
  const partUploads = new Map<string, { bucket: string; key: string; contentType: string; parts: Map<number, { body: Buffer; etag: string }> }>();
  let nextUpload = 0;
  const accessKeyId = 'stand-in-key';
  const secretAccessKey = 'stand-in-secret';
  const now = options.now ?? (() => new Date());
  const buckets = new Map<string, Map<string, { body: Buffer; contentType: string; etag: string }>>();
  const bucket = (name: string) => buckets.get(name) ?? buckets.set(name, new Map()).get(name)!;
  const calls: string[] = [];
  const failures: { match: RegExp; status: number; left: number; response?: { body: string; interrupted?: boolean } }[] = [];

  /** Signs the request again with the same key, time and headers; the signatures must be equal. */
  async function signedBy(request: IncomingMessage, url: URL): Promise<'ok' | 'SignatureDoesNotMatch' | 'ExpiredRequest' | 'AccessDenied'> {
    const query = url.searchParams.get('X-Amz-Signature');
    const header = /^AWS4-HMAC-SHA256 Credential=[^,]+, SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/.exec(request.headers.authorization ?? '');
    if (!query && !header) return 'AccessDenied';
    const names = (query ? (url.searchParams.get('X-Amz-SignedHeaders') ?? '') : header![1]!).split(';');
    const headers: Record<string, string> = {};
    for (const name of names) {
      const value = name === 'host' ? request.headers.host : request.headers[name];
      if (typeof value !== 'string') return 'SignatureDoesNotMatch';
      headers[name] = value;
    }
    const datetime = query ? url.searchParams.get('X-Amz-Date') : headers['x-amz-date'];
    if (!datetime || !/^\d{8}T\d{6}Z$/.test(datetime)) return 'AccessDenied';
    const at = Date.parse(datetime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    const lifeSeconds = query ? Number(url.searchParams.get('X-Amz-Expires') ?? 0) : 900;
    if (now().getTime() > at + lifeSeconds * 1000) return 'ExpiredRequest';
    const unsigned = new URL(url);
    unsigned.searchParams.delete('X-Amz-Signature');
    const signer = new AwsV4Signer({ method: request.method!, url: unsigned.toString(), headers, accessKeyId, secretAccessKey, service: 's3', region: 'auto', datetime, signQuery: Boolean(query), allHeaders: true });
    const signature = query ? new URL((await signer.sign()).url).searchParams.get('X-Amz-Signature') : /Signature=([0-9a-f]+)$/.exec(await signer.authHeader())?.[1];
    return signature === (query ?? header![2]) ? 'ok' : 'SignatureDoesNotMatch';
  }

  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
      const line = `${request.method} ${url.pathname}`;
      calls.push(line);
      const origin = request.headers.origin;
      const cors: Record<string, string> = origin && origin === options.allowedOrigin ? { 'access-control-allow-origin': origin, 'access-control-expose-headers': 'ETag', vary: 'Origin' } : {};
      const answer = (status: number, headers: Record<string, string> = {}, body: Buffer | string = '') => {
        response.writeHead(status, { ...cors, ...headers });
        response.end(request.method === 'HEAD' ? undefined : body);
      };
      if (request.method === 'OPTIONS') {
        return answer(origin && origin === options.allowedOrigin ? 204 : 403, { 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '3600' });
      }
      const failure = failures.find((f) => f.left > 0 && f.match.test(line));
      if (failure) {
        failure.left -= 1;
        request.resume();
        const body = failure.response?.body ?? xml('InternalError');
        const interrupted: Record<string, string> = failure.response?.interrupted
          ? { 'content-length': String(Buffer.byteLength(body) + 1), connection: 'close' }
          : {};
        return answer(failure.status, { 'content-type': 'application/xml', ...interrupted }, body);
      }
      const signed = await signedBy(request, url);
      if (signed !== 'ok') {
        request.resume();
        return answer(403, { 'content-type': 'application/xml' }, xml(signed));
      }
      const [, name, ...rest] = url.pathname.split('/');
      const key = rest.join('/');
      if (!name || !key) return answer(400, {}, xml('InvalidRequest'));
      // A bucket storage does not have, as S3 and R2 answer one: 404 too, under another code than a missing file.
      if (name === 'no-such-bucket') return answer(404, { 'content-type': 'application/xml' }, xml('NoSuchBucket'));
      const files = bucket(name);
      const found = files.get(key);
      const uploadId = url.searchParams.get('uploadId');
      if (request.method === 'POST' && url.searchParams.has('uploads')) {
        const id = `upload-${(nextUpload += 1)}`;
        partUploads.set(id, { bucket: name, key, contentType: request.headers['content-type'] ?? 'application/octet-stream', parts: new Map() });
        return answer(200, { 'content-type': 'application/xml' }, `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>${name}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      if (uploadId !== null) {
        const open = partUploads.get(uploadId);
        if (!open || open.bucket !== name || open.key !== key) {
          request.resume();
          // Stopping an upload storage no longer has: S3 documents 404 NoSuchUpload, as for any other call on it.
          return answer(404, { 'content-type': 'application/xml' }, xml('NoSuchUpload'));
        }
        if (request.method === 'PUT') {
          const number = Number(url.searchParams.get('partNumber'));
          if (!Number.isInteger(number) || number < 1 || number > 10_000) return answer(400, {}, xml('InvalidArgument'));
          const body = await bodyOf(request, 60_000_000);
          if (!body) return answer(400, {}, xml('EntityTooLarge'));
          const etag = etagOf(body);
          open.parts.set(number, { body, etag });
          return answer(200, { etag: `"${etag}"` });
        }
        if (request.method === 'GET') {
          const listed = [...open.parts.entries()].sort(([a], [b]) => a - b);
          const parts = listed.map(([number, part]) => `<Part><PartNumber>${number}</PartNumber><ETag>"${part.etag}"</ETag><Size>${part.body.length}</Size></Part>`).join('');
          return answer(200, { 'content-type': 'application/xml' }, `<?xml version="1.0" encoding="UTF-8"?><ListPartsResult><UploadId>${uploadId}</UploadId><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`);
        }
        if (request.method === 'POST') {
          const said = (await bodyOf(request, 1_000_000))?.toString() ?? '';
          const named = [...said.matchAll(/<Part>\s*<PartNumber>(\d+)<\/PartNumber>\s*<ETag>"?([0-9a-f]+)"?<\/ETag>\s*<\/Part>/g)].map((m) => ({ number: Number(m[1]), etag: m[2]! }));
          if (named.length === 0) return answer(400, {}, xml('MalformedXML'));
          const chosen: Buffer[] = [];
          for (const [index, { number, etag }] of named.entries()) {
            const part = open.parts.get(number);
            if (!part || part.etag !== etag || (index > 0 && named[index - 1]!.number >= number)) return answer(400, {}, xml('InvalidPart'));
            chosen.push(part.body);
          }
          const sizes = chosen.map((part) => part.length);
          // R2: every part but the last at least the smallest size, and all of them the same size.
          if (sizes.slice(0, -1).some((size) => size < minPartBytes || size !== sizes[0])) return answer(400, {}, xml('EntityTooSmall'));
          const body = Buffer.concat(chosen);
          const etag = `${createHash('md5').update(Buffer.concat(named.map(({ etag: e }) => Buffer.from(e, 'hex')))).digest('hex')}-${named.length}`;
          files.set(key, { body, contentType: open.contentType, etag });
          partUploads.delete(uploadId);
          return answer(200, { 'content-type': 'application/xml' }, `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Key>${key}</Key><ETag>"${etag}"</ETag></CompleteMultipartUploadResult>`);
        }
        if (request.method === 'DELETE') {
          partUploads.delete(uploadId);
          return answer(204);
        }
        return answer(405);
      }
      if (request.method === 'PUT') {
        const source = request.headers['x-amz-copy-source'];
        if (typeof source === 'string') {
          const [, fromBucket, ...fromKey] = source.split('/');
          const from = bucket(fromBucket ?? '').get(fromKey.join('/'));
          if (!from) return answer(404, {}, xml('NoSuchKey'));
          files.set(key, { ...from });
          return answer(200, { 'content-type': 'application/xml' }, `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LastModified>${now().toISOString()}</LastModified><ETag>"${from.etag}"</ETag></CopyObjectResult>`);
        }
        const body = await bodyOf(request, 60_000_000);
        if (!body) return answer(400, {}, xml('EntityTooLarge'));
        const etag = etagOf(body);
        files.set(key, { body, contentType: request.headers['content-type'] ?? 'application/octet-stream', etag });
        return answer(200, { etag: `"${etag}"` });
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        if (!found) return answer(404, { 'content-type': 'application/xml' }, xml('NoSuchKey'));
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
        if (range && request.method === 'GET') {
          const start = Number(range[1]);
          const end = Math.min(range[2] ? Number(range[2]) : found.body.length - 1, found.body.length - 1);
          if (start > end) return answer(416, { 'content-range': `bytes */${found.body.length}` });
          return answer(206, { 'content-type': found.contentType, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${found.body.length}`, etag: `"${found.etag}"` }, found.body.subarray(start, end + 1));
        }
        return answer(200, { 'content-type': found.contentType, 'content-length': String(found.body.length), etag: `"${found.etag}"` }, found.body);
      }
      if (request.method === 'DELETE') {
        files.delete(key);
        return answer(204);
      }
      return answer(405);
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    accessKeyId,
    secretAccessKey,
    bucket,
    calls,
    failNext: (match, status, times = 1, response) => void failures.push({ match, status, left: times, response }),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
