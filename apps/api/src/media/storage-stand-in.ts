import { AwsV4Signer } from 'aws4fetch';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for S3-compatible storage, for tests and local runs: it keeps files in memory and forgets them when
 * it stops. It checks every request's signature the way storage does, so a signed upload address works only for
 * its key, its content type and its time, and it answers a browser's CORS questions for the web app's address.
 *
 * It is not storage: no multipart, no listing, path-style addresses only (`/<bucket>/<key>`).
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
  failNext(match: RegExp, status: number, times?: number): void;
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

export async function startStorageStandIn(options: { port?: number; allowedOrigin?: string; now?: () => Date } = {}): Promise<StorageStandIn> {
  const accessKeyId = 'stand-in-key';
  const secretAccessKey = 'stand-in-secret';
  const now = options.now ?? (() => new Date());
  const buckets = new Map<string, Map<string, { body: Buffer; contentType: string; etag: string }>>();
  const bucket = (name: string) => buckets.get(name) ?? buckets.set(name, new Map()).get(name)!;
  const calls: string[] = [];
  const failures: { match: RegExp; status: number; left: number }[] = [];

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
        return answer(failure.status, { 'content-type': 'application/xml' }, xml('InternalError'));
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
      if (request.method === 'PUT') {
        const source = request.headers['x-amz-copy-source'];
        if (typeof source === 'string') {
          const [, fromBucket, ...fromKey] = source.split('/');
          const from = bucket(fromBucket ?? '').get(fromKey.join('/'));
          if (!from) return answer(404, {}, xml('NoSuchKey'));
          files.set(key, { ...from });
          return answer(200, { 'content-type': 'application/xml' }, '<CopyObjectResult/>');
        }
        const body = await bodyOf(request, 60_000_000);
        if (!body) return answer(400, {}, xml('EntityTooLarge'));
        const etag = etagOf(body);
        files.set(key, { body, contentType: request.headers['content-type'] ?? 'application/octet-stream', etag });
        return answer(200, { etag: `"${etag}"` });
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        if (!found) return answer(404, { 'content-type': 'application/xml' }, xml('NoSuchKey'));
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
    failNext: (match, status, times = 1) => void failures.push({ match, status, left: times }),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
