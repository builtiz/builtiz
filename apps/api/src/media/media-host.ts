import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { RULES } from '@builtiz/connectors/rules';
import { media, postMedia, posts, publishAttempts, type Database } from '@builtiz/db';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import type { TokenKeys } from '../networks/secrets.js';
import { IMAGE_MAX_BYTES, oneAtATime } from './convert.js';
import { fitImage, needsFitting } from './send-media.js';
import { ObjectTooLarge, type Storage } from './storage.js';

/**
 * The media address (founder's choice, 14 Dec 2026; docs/architecture.md, "The media address"): a host of its own on
 * the API (`MEDIA_HOST`, media.builtiz.com), outside the web app's proxy, from which a network that fetches a post's
 * files reads them (TikTok's PULL_FROM_URL, on a prefix verified in TikTok's portal). The proxy caps an answer at
 * 4 MiB and 60 s, and a video is up to 1 GB.
 *
 * - **One route, nothing else.** On that host only `GET` or `HEAD /m/<post>/<file>/<expires>/<mark>` is read; every
 *   other path, method or body answers an empty 404 before anything else in the API sees it: no cookie, no session,
 *   no CORS, no status check. The one exception is the host's readiness check, exactly `GET /api/readyz` with no
 *   body, since Render checks a service on its custom domain. The host is known from the `Host` header alone, never
 *   a forwarded one.
 * - **Signed, short-lived, one file of one post.** The mark is from `TOKEN_KEYS` (`TokenKeys.sign`, a purpose of its
 *   own) over the post, the file and the moment the address ends. It is checked first, with nothing read.
 * - **Only while the post is being sent:** `publishing`, or, for a network that fetches after taking the post
 *   (`fetchedAfterTake`, TikTok), `unconfirmed` (Checking) within `MEDIA_PULL_WINDOW_MS` of its last try being armed.
 *   The file is on the post, kept and checked at upload, and the network takes files by address.
 * - **The file as it was checked:** streamed from storage with the same etag, a range when asked, never a redirect
 *   (the verified prefix must stay this host), and kept by nobody (`no-store`).
 *
 * The mark is in the path, so a request log on the host may hold it: it opens one file of one post, for about an hour.
 */

const PURPOSE = 'post-media-pull';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATH = /^\/m\/([^/]+)\/([^/]+)\/(\d{1,12})\/([^/]+)$/;
/** The host's readiness check, the one other request the media host passes on (see `mediaHostRoute`). */
const READY_PATH = '/api/readyz';

/** Whether a request says it carries a body: such a GET of the readiness check is refused, never parsed. */
const hasBody = (request: Request) => request.headers['transfer-encoding'] !== undefined || (request.headers['content-length'] ?? '0') !== '0';

/**
 * How long a network may fetch after a try is armed. TikTok's download "times out one hour after the download task is
 * initiated" (docs/research/2026-12-14-yt-tiktok-ig/tiktok.md); a margin covers the send itself.
 */
export const MEDIA_PULL_WINDOW_MS = 70 * 60_000;

/** At most this many reads of one file at once: a network that fetches in parallel gets the rest refused, not queued. */
const READS_AT_ONCE = 4;

/** How long a read may go on after its address ends. */
const READ_MARGIN_MS = 10 * 60_000;

const HOST_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host's own name, lowercase, with no port and no final dots; null for anything that is not a plain host name. */
export function hostName(value: string | undefined): string | null {
  const name = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/:\d*$/, '')
    // The dots a full host name may end with.
    .replace(/(?<!\.)\.+$/, '');
  return HOST_NAME.test(name) ? name : null;
}

/** The request's one Host: null when there is none, more than one, or one that is not a plain host name. */
function requestHost(request: Request): string | null {
  const hosts = request.rawHeaders.filter((_, index) => index % 2 === 0 && request.rawHeaders[index]!.toLowerCase() === 'host');
  return hosts.length === 1 ? hostName(request.headers.host) : null;
}

/**
 * Reads `MEDIA_HOST`: a host name alone (media.builtiz.com), never an address with a scheme, a port or a path, so
 * the address it makes is exactly the prefix verified at the network. Empty: off.
 */
export function mediaHostFromEnv(value: string | undefined): string | undefined {
  const name = (value ?? '').trim();
  if (!name) return undefined;
  if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(name)) {
    throw new Error('MEDIA_HOST is a host name alone, such as media.example.com: no https://, port or path.');
  }
  return name.toLowerCase();
}

/** The address a network fetches one file of a post from, valid until `expiresAt` (whole seconds). */
export function mediaAddress(host: string, keys: TokenKeys): (postId: string, fileId: string, expiresAt: Date) => string {
  const name = hostName(host);
  if (!name) throw new Error('The media host is a host name alone.');
  return (postId, fileId, expiresAt) => {
    const expires = Math.floor(expiresAt.getTime() / 1000);
    return `https://${name}/m/${postId}/${fileId}/${expires}/${keys.sign(PURPOSE, `${postId}/${fileId}/${expires}`)}`;
  };
}

type RulesOf = Record<string, (typeof RULES)[keyof typeof RULES] | undefined>;

interface Found {
  storageKey: string;
  etag: string;
  bytes: number;
  contentType: string;
  /** When the address ends, in milliseconds: a read still going then is stopped. */
  endsAt: number;
  /** A photo the network takes only fitted (TikTok's JPEG or WebP within 1080): served fitted, made as the worker made it. */
  fit?: { width: number; height: number; maxBytes: number; rules: NonNullable<ImageRulesOf['fit']> };
}

type ImageRulesOf = NonNullable<NonNullable<RulesOf[string]>['images']>;

/** The file an address stands for, or null for anything that is not a live address. The mark is checked first. */
export async function mediaToServe(db: Database, keys: TokenKeys, postId: string, fileId: string, expires: string, mark: string): Promise<Found | null> {
  if (!UUID.test(postId) || !UUID.test(fileId) || !keys.verify(PURPOSE, `${postId}/${fileId}/${expires}`, mark)) return null;
  const [row] = await db
    .select({
      network: posts.network,
      status: posts.status,
      storageKey: media.storageKey,
      etag: media.etag,
      bytes: media.bytes,
      contentType: media.contentType,
      width: media.width,
      height: media.height,
      // The address's own end, and how long ago the post's last try was armed, both by the database's clock.
      ended: sql<boolean>`to_timestamp(${Number(expires)}) <= now()`,
      armedWithin: sql<boolean>`coalesce((select max(${publishAttempts.armedAt}) from ${publishAttempts} where ${publishAttempts.postId} = ${posts.id}) > now() - make_interval(secs => ${MEDIA_PULL_WINDOW_MS / 1000}), false)`,
    })
    .from(postMedia)
    .innerJoin(posts, eq(posts.id, postMedia.postId))
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(eq(postMedia.postId, postId), eq(postMedia.mediaId, fileId), eq(media.accountId, posts.accountId), isNull(media.deletedAt), isNotNull(media.uploadedAt)));
  if (!row || row.ended) return null;
  const images = (RULES as RulesOf)[row.network]?.images;
  if (!images?.byAddress) return null;
  const live = row.status === 'publishing' || (row.status === 'unconfirmed' && images.fetchedAfterTake === true && row.armedWithin);
  if (!live || !row.storageKey || !row.etag || !row.contentType || row.bytes === null) return null;
  const found: Found = { storageKey: row.storageKey, etag: row.etag, bytes: Number(row.bytes), contentType: row.contentType, endsAt: Number(expires) * 1000 };
  if (images.fit && row.contentType.startsWith('image/')) {
    if (!row.width || !row.height) return null;
    if (needsFitting({ contentType: row.contentType, width: row.width, height: row.height, bytes: found.bytes }, images)) found.fit = { width: row.width, height: row.height, maxBytes: images.maxBytes, rules: images.fit };
  }
  return found;
}

const unquote = (value: string | null) => (value ?? '').replace(/^W\//, '').replace(/^"|"$/g, '');

/**
 * The media host's whole answer, first in the API (`createApp`): a request to another host goes on (and an address
 * path there is a 404 too); a request to the media host reaches nothing else but the readiness check.
 */
export function mediaHostRoute(deps: { db: Database; storage: Storage | null; keys: TokenKeys | undefined; host: string | undefined }) {
  const host = deps.host ? hostName(deps.host) : null;
  if (deps.host && (!host || !deps.storage || !deps.keys)) {
    throw new Error('MEDIA_HOST needs the storage settings and TOKEN_KEYS: without them it could serve nothing.');
  }
  const reading = new Map<string, number>();
  const fitted = fittedPhotos();
  const nothing = (response: Response) => {
    if (response.headersSent) return;
    response.status(404).setHeader('content-length', '0');
    response.setHeader('cache-control', 'no-store');
    response.end();
  };

  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    if (host === null) return next();
    // Fails closed: a request with no Host, two, or one that is not a plain name never reaches the rest of the API.
    const asked = requestHost(request);
    if (asked !== host) {
      if (asked === null || request.path.toLowerCase().startsWith('/m/')) return nothing(response);
      return next();
    }
    // Nothing a caller sends is read but the path: no cookie, no body.
    delete request.headers.cookie;
    // The one exception: Render sends its health check with a verified custom domain as Host, and this is the API's
    // only one (render.com/docs/health-checks). Exactly GET /api/readyz with no body, which answers what the API's own
    // address already answers to anyone; the cookie is gone, and nothing else it was sent is read.
    if (request.method === 'GET' && request.url === READY_PATH && !hasBody(request)) return next();
    const matched = PATH.exec(request.path);
    const query = request.url.indexOf('?');
    if ((request.method !== 'GET' && request.method !== 'HEAD') || !matched || query !== -1 || !deps.storage || !deps.keys) return nothing(response);
    const [, postId, fileId, expires, mark] = matched as unknown as [string, string, string, string, string];
    // Before the first wait: a caller that leaves during the lookup still stops the read from storage.
    const stop = new AbortController();
    response.on('close', () => stop.abort());
    let found: Found | null;
    try {
      found = await mediaToServe(deps.db, deps.keys, postId, fileId, expires, mark);
    } catch {
      response.status(503).setHeader('cache-control', 'no-store');
      response.end();
      return;
    }
    if (!found) return nothing(response);
    if (response.destroyed) return;

    const count = reading.get(fileId) ?? 0;
    if (count >= READS_AT_ONCE) {
      response.status(503).setHeader('retry-after', '5');
      response.end();
      return;
    }
    reading.set(fileId, count + 1);
    try {
      // A read lasts until the address ends (and a little more for the last bytes), however slowly it is read.
      const ends = AbortSignal.timeout(Math.max(0, found.endsAt - Date.now()) + READ_MARGIN_MS);
      const signal = AbortSignal.any([stop.signal, ends]);
      if (found.fit) await sendFitted(deps.storage!, request, response, found, found.fit, fitted, fileId, signal);
      else await send(deps.storage!, request, response, found, signal);
    } finally {
      const left = (reading.get(fileId) ?? 1) - 1;
      if (left > 0) reading.set(fileId, left);
      else reading.delete(fileId);
    }
  };
}

async function send(storage: Storage, request: Request, response: Response, found: Found, signal: AbortSignal): Promise<void> {
  // One range of bytes, as `bytes=a-b` or `bytes=a-`; anything else (several, a suffix, words) gets the whole file.
  const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  const range = asked ? { start: Number(asked[1]), ...(asked[2] ? { end: Number(asked[2]) } : {}) } : undefined;
  if (range && range.start >= found.bytes) {
    response.status(416).setHeader('content-range', `bytes */${found.bytes}`);
    response.end();
    return;
  }
  // A HEAD asks storage for one byte, not the whole file, and answers the whole file's size.
  const head = request.method === 'HEAD';
  let answer: globalThis.Response | null;
  try {
    answer = await storage.read(found.storageKey, head ? { start: 0, end: 0 } : range, signal);
  } catch {
    if (!response.headersSent) response.status(503).end();
    return;
  }
  // Only the file that was checked: the same etag, and the size it had.
  const total = answer?.status === 206 ? Number(answer.headers.get('content-range')?.split('/')[1]) : Number(answer?.headers.get('content-length'));
  if (!answer || !answer.ok || unquote(answer.headers.get('etag')) !== found.etag || total !== found.bytes || response.destroyed) {
    await answer?.body?.cancel().catch(() => undefined);
    return nothingFor(response);
  }
  if (head) {
    await answer.body?.cancel().catch(() => undefined);
    response.status(range ? 206 : 200);
    response.setHeader('content-length', String(range ? Math.min(range.end ?? found.bytes - 1, found.bytes - 1) - range.start + 1 : found.bytes));
    if (range) response.setHeader('content-range', `bytes ${range.start}-${Math.min(range.end ?? found.bytes - 1, found.bytes - 1)}/${found.bytes}`);
  } else {
    response.status(answer.status);
    for (const name of ['content-length', 'content-range']) {
      const value = answer.headers.get(name);
      if (value) response.setHeader(name, value);
    }
  }
  response.setHeader('content-type', found.contentType);
  response.setHeader('accept-ranges', 'bytes');
  response.setHeader('cache-control', 'private, no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  if (!answer.body || head) {
    await answer.body?.cancel().catch(() => undefined);
    response.end();
    return;
  }
  // A network that stops reading ends the read from storage too; a pipe that fails before it starts cancels it.
  const body = answer.body;
  await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>), response).catch(async () => {
    await body.cancel().catch(() => undefined);
  });
}

/** Fitted photos kept in memory, by file and the mark of its bytes, up to this many bytes in all. */
const FITTED_KEPT_BYTES = 64 * 1024 * 1024;

type Made = Uint8Array | null | 'left';

/**
 * Each fitted photo is made once and kept while its addresses may be fetched (the pull window), so a network's second
 * fetch or a range costs no second conversion, and two fetches at once share one. The oldest go first past the cap; a
 * restart or a second copy of the API makes them again, the same way, so nothing depends on the cache.
 */
function fittedPhotos() {
  const kept = new Map<string, { made: Promise<Made>; bytes: number; at: number }>();
  let total = 0;
  const drop = (key: string) => {
    const entry = kept.get(key);
    if (!entry) return;
    total -= entry.bytes;
    kept.delete(key);
  };
  return (key: string, make: () => Promise<Made>): Promise<Made> => {
    const now = Date.now();
    for (const [old, entry] of kept) if (now - entry.at > MEDIA_PULL_WINDOW_MS) drop(old);
    const there = kept.get(key);
    if (there) return there.made;
    const entry = { made: make(), bytes: 0, at: now };
    kept.set(key, entry);
    entry.made.then(
      (bytes) => {
        // Dropped meanwhile (past the window or the cap): a newer one under the same key is left alone.
        if (kept.get(key) !== entry) return;
        // Nothing made (a file that changed or could not be opened, or a fetch that left first): kept for no one.
        if (!bytes || bytes === 'left') return void drop(key);
        entry.bytes = bytes.length;
        total += bytes.length;
        // The oldest made go first; one still being made frees nothing, and fetches wait on it.
        for (const [old, other] of kept) {
          if (total <= FITTED_KEPT_BYTES) break;
          if (old !== key && other.bytes > 0) drop(old);
        }
      },
      () => {
        if (kept.get(key) === entry) drop(key);
      },
    );
    return entry.made;
  };
}

/**
 * A photo served fitted: the checked file read whole (one picture at a time in this process, as everywhere one is
 * opened), made a JPEG the same way the worker did, and answered from memory, a range of it too. The same file gives
 * the same bytes, so ranges of two fetches agree. The read slot is held until the answer is written or the caller left.
 */
async function sendFitted(storage: Storage, request: Request, response: Response, found: Found, fit: NonNullable<Found['fit']>, fittedPhoto: ReturnType<typeof fittedPhotos>, fileId: string, signal: AbortSignal): Promise<void> {
  const make = () =>
    oneAtATime(async (): Promise<Made> => {
      // A fetch that left, or an address that ended, while waiting its turn: nothing is read or made.
      if (signal.aborted) return 'left';
      const stored = await storage.get(found.storageKey, IMAGE_MAX_BYTES).catch((error: unknown) => (error instanceof ObjectTooLarge ? null : Promise.reject(error)));
      if (signal.aborted) return 'left';
      // Only the file that was checked: the same mark of its bytes and the same size.
      if (!stored || stored.object.etag !== found.etag || stored.body.length !== found.bytes) return null;
      const made = await fitImage({ bytes: stored.body, contentType: found.contentType, width: fit.width, height: fit.height }, fit.maxBytes, fit.rules).catch(() => null);
      return made?.bytes ?? null;
    });
  let fitted: Made = 'left';
  try {
    // A photo another fetch began and then left is begun again, once, for this one.
    for (let turn = 0; turn < 2 && fitted === 'left' && !signal.aborted; turn += 1) fitted = await fittedPhoto(`${fileId}:${found.etag}`, make);
  } catch {
    if (!response.headersSent) response.status(503).end();
    return;
  }
  if (signal.aborted) return void response.destroy();
  if (!fitted || fitted === 'left') return nothingFor(response);
  if (response.destroyed) return;
  const total = fitted.length;
  const asked = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  // A range that ends before it starts is not one: the whole photo, as HTTP asks.
  const start = asked ? Number(asked[1]) : 0;
  const askedEnd = asked?.[2] ? Number(asked[2]) : undefined;
  const range = asked && (askedEnd === undefined || askedEnd >= start) ? { start, end: Math.min(askedEnd ?? total - 1, total - 1) } : undefined;
  if (range && range.start >= total) {
    response.status(416).setHeader('content-range', `bytes */${total}`);
    response.end();
    return;
  }
  response.status(range ? 206 : 200);
  response.setHeader('content-length', String(range ? range.end - range.start + 1 : total));
  if (range) response.setHeader('content-range', `bytes ${range.start}-${range.end}/${total}`);
  response.setHeader('content-type', 'image/jpeg');
  response.setHeader('accept-ranges', 'bytes');
  response.setHeader('cache-control', 'private, no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  const done = new Promise<void>((resolve) => {
    response.once('finish', resolve);
    response.once('close', resolve);
  });
  const stop = () => response.destroy();
  signal.addEventListener('abort', stop, { once: true });
  if (request.method === 'HEAD') response.end();
  else response.end(Buffer.from(fitted.buffer, fitted.byteOffset, fitted.length).subarray(range?.start ?? 0, (range?.end ?? total - 1) + 1));
  await done;
  signal.removeEventListener('abort', stop);
}

function nothingFor(response: Response): void {
  if (response.headersSent) return;
  response.status(404).setHeader('content-length', '0');
  response.setHeader('cache-control', 'no-store');
  response.end();
}
