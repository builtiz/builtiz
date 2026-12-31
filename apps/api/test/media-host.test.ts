import { RULES } from '@builtiz/connectors/rules';
import { tiktokTakesPhoto } from '@builtiz/connectors/testing';
import sharp from 'sharp';
import { accounts, media, postMedia, posts, publishAttempts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import { connect } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { hostName, MEDIA_PULL_WINDOW_MS, mediaAddress, mediaHostFromEnv, mediaHostRoute } from '../src/media/media-host.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { ImagesRefused, imagesToSend } from '../src/media/send-media.js';
import { fileAddress } from '../src/networks/network-router.js';
import { freshDb, seedPost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * The media address (founder's choice, 14 Dec 2026): a host of its own (`MEDIA_HOST`, media.builtiz.com) on the API,
 * outside the web app's proxy, from which a network that fetches a post's files (TikTok's PULL_FROM_URL) reads them.
 * That host answers one route and nothing else (but the host's readiness check); an address is signed, lasts a little over an hour and opens one file
 * of one post, and only while that post is being sent or, for a network that fetches after taking it, Checking within
 * the hour after its last try was armed.
 */

const HOST = 'media.builtiz.test';
const SECRET = 'a-proxy-secret-for-tests-0123456789abcdef';
const keys = readTokenKeys(TEST_TOKEN_KEYS)!;
const address = mediaAddress(HOST, keys);

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: StorageStandIn;
let storage: Storage;
const files = () => stand.bucket('files');
const BYTES = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startStorageStandIn();
  storage = createStorage({ endpoint: stand.url, bucket: 'files', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
  api = await testApp(handle, queue, { storage, proxySecrets: [SECRET], mediaHost: HOST, networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }) });
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${posts}, ${media} cascade`);
  files().clear();
});

afterAll(async () => {
  await api.close();
  await queue.stop();
  await stand.stop();
  await handle.pool.end();
});

/** A post with one stored file, sent now: `publishing` with a try armed a moment ago, unless told otherwise. */
async function postWithFile(options: { network?: string; status?: string; armedAgoMs?: number | null; contentType?: string; bytes?: Buffer; width?: number; height?: number } = {}) {
  const [account] = await handle.db.insert(accounts).values({}).returning();
  const post = await seedPost(handle, { text: 'words', publishAt: new Date(Date.now() - 1000), accountId: account!.id, network: options.network ?? 'tiktok', status: (options.status ?? 'publishing') as 'publishing' });
  const key = `media/${account!.id}/${Math.random()}`;
  const bytes = options.bytes ?? BYTES;
  const etag = await storage.put(key, bytes, options.contentType ?? 'video/mp4');
  // A photo is 1080 on a side unless told: within what TikTok takes, so it is served as stored.
  const photo = (options.contentType ?? '').startsWith('image/');
  const [file] = await handle.db
    .insert(media)
    .values({ accountId: account!.id, kind: (options.contentType ?? 'video/mp4').startsWith('video/') ? 'video' : 'image', contentType: options.contentType ?? 'video/mp4', bytes: bytes.length, width: options.width ?? 1080, height: options.height ?? (photo ? 1080 : 1920), etag, storageKey: key, uploadedAt: new Date() })
    .returning();
  await handle.db.insert(postMedia).values({ postId: post.id, mediaId: file!.id, position: 0 });
  if (options.armedAgoMs !== null) {
    await handle.db.insert(publishAttempts).values({ postId: post.id, phase: 'sending', armedAt: sql`now() - make_interval(secs => ${(options.armedAgoMs ?? 1000) / 1000})` });
  }
  return { post, file: file!, key };
}

const later = () => new Date(Date.now() + MEDIA_PULL_WINDOW_MS);
const pathOf = (url: string) => new URL(url).pathname;
const onHost = (method: 'get' | 'head' | 'post', path: string, host = HOST) => request(api.app.getHttpServer())[method](path).set('host', host);

describe('the media address', () => {
  it('is on the media host, and holds the post, the file, when it ends and a mark', async () => {
    const url = address('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', new Date('2026-12-14T12:00:00Z'));
    expect(url).toMatch(/^https:\/\/media\.builtiz\.test\/m\/11111111-1111-4111-8111-111111111111\/22222222-2222-4222-8222-222222222222\/1797249600\/[A-Za-z0-9_-]{43}$/);
  });

  it('serves the file whole, as it was checked at upload, with no cookie, no cache and no redirect', async () => {
    const { post, file } = await postWithFile();
    const answer = await onHost('get', pathOf(address(post.id, file.id, later()))).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(answer.status).toBe(200);
    expect(Buffer.compare(answer.body as Buffer, BYTES)).toBe(0);
    expect(answer.headers['content-length']).toBe(String(BYTES.length));
    expect(answer.headers['content-type']).toBe('video/mp4');
    expect(answer.headers['accept-ranges']).toBe('bytes');
    expect(answer.headers['cache-control']).toBe('private, no-store');
    expect(answer.headers['set-cookie']).toBeUndefined();
    expect(answer.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a HEAD with the size and no body, and a range with 206 and its place in the file', async () => {
    const { post, file } = await postWithFile();
    const path = pathOf(address(post.id, file.id, later()));
    const head = await onHost('head', path);
    expect(head.status).toBe(200);
    expect(head.headers['content-length']).toBe(String(BYTES.length));
    const part = await onHost('get', path).set('range', 'bytes=10-19').buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 10-19/${BYTES.length}`);
    expect(Buffer.compare(part.body as Buffer, BYTES.subarray(10, 20))).toBe(0);
    const open = await onHost('get', path).set('range', `bytes=${BYTES.length - 5}-`);
    expect(open.status).toBe(206);
    expect(open.headers['content-range']).toBe(`bytes ${BYTES.length - 5}-${BYTES.length - 1}/${BYTES.length}`);
    const past = await onHost('get', path).set('range', `bytes=${BYTES.length + 10}-`);
    expect(past.status).toBe(416);
    // A range it does not read (several at once, words) gets the whole file, as HTTP allows.
    for (const range of ['bytes=0-1,5-6', 'bytes=abc', 'items=0-1']) expect((await onHost('get', path).set('range', range)).status).toBe(200);
  });

  it('serves a TikTok photo too', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/jpeg' });
    const answer = await onHost('get', pathOf(address(post.id, file.id, later())));
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('image/jpeg');
  });

  it('answers the same empty 404 for a forged, cut, other-purpose or other-post mark', async () => {
    const { post, file } = await postWithFile();
    const other = await postWithFile();
    const good = pathOf(address(post.id, file.id, later()));
    const [, , postId, fileId, expires, mark] = good.split('/');
    const forged = `${mark!.slice(0, -1)}${mark!.endsWith('A') ? 'B' : 'A'}`;
    const asPostImage = keys.sign('post-image', `${postId}/${fileId}`);
    for (const path of [
      `/m/${postId}/${fileId}/${expires}/${forged}`,
      `/m/${postId}/${fileId}/${expires}/${mark!.slice(0, 20)}`,
      `/m/${postId}/${fileId}/${expires}/${asPostImage}`,
      `/m/${postId}/${fileId}/${Number(expires) + 3600}/${mark}`,
      `/m/${other.post.id}/${fileId}/${expires}/${mark}`,
      `/m/${postId}/${other.file.id}/${expires}/${mark}`,
      `/m/${postId}/${fileId}/${expires}/${mark}/more`,
      `/m/${postId}/${fileId}/${expires}`,
      `/m/not-a-uuid/${fileId}/${expires}/${mark}`,
    ]) {
      const answer = await onHost('get', path);
      expect(answer.status, path).toBe(404);
      expect(answer.text, path).toBe('');
    }
    // A file of another post, with that other post's own mark, never opens through this post.
    const mixed = pathOf(address(post.id, other.file.id, later()));
    expect((await onHost('get', mixed)).status).toBe(404);
  });

  it('ends at its time', async () => {
    const { post, file } = await postWithFile();
    expect((await onHost('get', pathOf(address(post.id, file.id, new Date(Date.now() - 1000))))).status).toBe(404);
    expect((await onHost('get', pathOf(address(post.id, file.id, new Date(Date.now() + 60_000))))).status).toBe(200);
  });

  it('opens only while the post is being sent, or Checking within the hour for a network that fetches after taking it', async () => {
    const cases: [string, string, number | null, number][] = [
      ['tiktok', 'publishing', 1000, 200],
      ['tiktok', 'unconfirmed', 60_000, 200],
      ['tiktok', 'unconfirmed', MEDIA_PULL_WINDOW_MS - 60_000, 200],
      ['tiktok', 'unconfirmed', MEDIA_PULL_WINDOW_MS + 60_000, 404],
      ['tiktok', 'unconfirmed', null, 404],
      ['tiktok', 'scheduled', 1000, 404],
      ['tiktok', 'posted', 1000, 404],
      ['tiktok', 'failed', 1000, 404],
      ['tiktok', 'on_hold', 1000, 404],
      ['tiktok', 'canceled', 1000, 404],
      // A network that is sent the file itself never fetches one.
      ['bluesky', 'publishing', 1000, 404],
    ];
    for (const [network, status, armedAgoMs, expected] of cases) {
      const { post, file } = await postWithFile({ network, status, armedAgoMs, contentType: network === 'tiktok' ? 'video/mp4' : 'image/jpeg' });
      expect((await onHost('get', pathOf(address(post.id, file.id, later())))).status, `${network} ${status} ${armedAgoMs}`).toBe(expected);
    }
    // A network that fetches only while the post is sent (Threads): open while publishing, closed once Checking.
    const images = RULES.tiktok.images as { fetchedAfterTake?: true };
    delete images.fetchedAfterTake;
    try {
      const sending = await postWithFile({ status: 'publishing' });
      expect((await onHost('get', pathOf(address(sending.post.id, sending.file.id, later())))).status).toBe(200);
      const checking = await postWithFile({ status: 'unconfirmed', armedAgoMs: 60_000 });
      expect((await onHost('get', pathOf(address(checking.post.id, checking.file.id, later())))).status).toBe(404);
    } finally {
      images.fetchedAfterTake = true;
    }
  });

  it('answers nothing for a file deleted, changed in storage or gone', async () => {
    const deleted = await postWithFile();
    await handle.db.execute(sql`update ${media} set deleted_at = now() where id = ${deleted.file.id}`);
    expect((await onHost('get', pathOf(address(deleted.post.id, deleted.file.id, later())))).status).toBe(404);
    const changed = await postWithFile();
    // The same size, other bytes: only the etag tells them apart.
    await storage.put(changed.key, Buffer.from(BYTES.map((byte) => 255 - byte)), 'video/mp4');
    expect((await onHost('get', pathOf(address(changed.post.id, changed.file.id, later())))).status).toBe(404);
    const gone = await postWithFile();
    await storage.remove(gone.key);
    expect((await onHost('get', pathOf(address(gone.post.id, gone.file.id, later())))).status).toBe(404);
  });
});

describe('the media host', () => {
  // Render sends its health check with a verified custom domain as Host, and the media host is the API's only one
  // (render.com/docs/health-checks; a deploy timed out on 15 Dec 2026 while this answered 404).
  it("answers the host's readiness check, GET /api/readyz alone, and nothing else on that path", async () => {
    const ready = await onHost('get', '/api/readyz').set('cookie', 'better-auth.session_token=x');
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ok' });
    expect(ready.headers['set-cookie']).toBeUndefined();
    for (const path of ['/api/readyz?x=1', '/api/readyz/', '/API/READYZ', '/api/readyz/x']) {
      expect((await onHost('get', path)).status, path).toBe(404);
    }
    for (const method of ['head', 'post'] as const) expect((await onHost(method, '/api/readyz')).status, method).toBe(404);
    // What a client library will not send: the whole address in the request line, a bare ?, an encoded letter, a
    // double slash, and a GET that carries a body (read nowhere, refused rather than parsed).
    for (const target of ['http://media.builtiz.test/api/readyz', '/api/readyz?', '/api/%72eadyz', '//api/readyz']) {
      expect(await raw([`GET ${target} HTTP/1.1`, `Host: ${HOST}`, 'Connection: close']), target).toMatch(/ 404 /);
    }
    expect((await onHost('get', '/api/readyz').set('content-type', 'application/json').send('{}')).status).toBe(404);
    expect(await raw(['GET /api/readyz HTTP/1.1', `Host: ${HOST}`, 'Transfer-Encoding: chunked', 'Connection: close', '', '0'])).toMatch(/ 404 /);
  });

  it('answers nothing else: every other path and method is 404, with the proxy secret and a cookie too', async () => {
    const { post, file } = await postWithFile();
    const good = pathOf(address(post.id, file.id, later()));
    for (const path of ['/api/healthz', '/api/status', '/api/posts', '/api/auth/get-session', '/api/billing/webhook/paddle', '/mcp', '/.well-known/oauth-authorization-server', '/', '/m/', '/api/post-images/x/y/z']) {
      const answer = await onHost('get', path).set('x-builtiz-proxy-secret', SECRET).set('cookie', 'better-auth.session_token=x');
      expect(answer.status, path).toBe(404);
      expect(answer.text, path).toBe('');
      expect(answer.headers['set-cookie'], path).toBeUndefined();
    }
    expect((await onHost('post', '/api/billing/webhook/paddle').send('{}')).status).toBe(404);
    for (const method of ['post', 'put', 'delete', 'patch', 'options'] as const) {
      const answer = await request(api.app.getHttpServer())[method](good).set('host', HOST).set('x-builtiz-proxy-secret', SECRET);
      expect(answer.status, method).toBe(404);
    }
  });

  it('is known by its name in any case, with a port or a final dot; a forwarded host never counts', async () => {
    const { post, file } = await postWithFile();
    const good = pathOf(address(post.id, file.id, later()));
    for (const host of ['MEDIA.Builtiz.TEST', `${HOST}:443`, `${HOST}.`]) {
      expect((await onHost('get', good, host)).status, host).toBe(200);
      expect((await onHost('get', '/api/healthz', host)).status, host).toBe(404);
    }
    // Another host that says it forwards for the media host is still another host.
    const forwarded = await onHost('get', '/api/healthz', 'api.builtiz.test').set('x-forwarded-host', HOST);
    expect(forwarded.status).toBe(200);
    expect((await onHost('get', good, 'api.builtiz.test').set('x-forwarded-host', HOST)).status).toBe(404);
  });

  it('is never reached from another host, with or without the proxy secret', async () => {
    const { post, file } = await postWithFile();
    const good = pathOf(address(post.id, file.id, later()));
    expect((await onHost('get', good, 'api.builtiz.test')).status).toBe(404);
    expect((await onHost('get', good, 'api.builtiz.test').set('x-builtiz-proxy-secret', SECRET)).status).toBe(404);
  });

  it('is off when no media host is set: the address path is 404 everywhere', async () => {
    const off = await testApp(handle, queue, { storage, networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }) });
    try {
      const { post, file } = await postWithFile();
      const good = pathOf(address(post.id, file.id, later()));
      expect((await request(off.app.getHttpServer()).get(good).set('host', HOST)).status).toBe(404);
    } finally {
      await off.close();
    }
  });
});

describe('MEDIA_HOST', () => {
  it('is a host name alone, or empty for off; anything else stops the API at start', () => {
    expect(mediaHostFromEnv(undefined)).toBeUndefined();
    expect(mediaHostFromEnv(' ')).toBeUndefined();
    expect(mediaHostFromEnv('Media.Builtiz.com')).toBe('media.builtiz.com');
    for (const wrong of ['https://media.builtiz.com', 'media.builtiz.com/', 'media.builtiz.com:443', 'media', 'media.builtiz.com/m']) {
      expect(() => mediaHostFromEnv(wrong), wrong).toThrow('MEDIA_HOST is a host name alone');
    }
  });

  it('leaves the dots at the end out of a host name', () => {
    const started = performance.now();
    expect(hostName(`${HOST}${'.'.repeat(60_000)}`)).toBe(HOST);
    expect(hostName(`${'.'.repeat(60_000)}x`)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

/** A request written by hand, for what a client library will not send (no Host, two Hosts). Answers the status line. */
async function raw(lines: string[]): Promise<string> {
  const server = api.app.getHttpServer();
  if (!server.listening) await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return new Promise((done, fail) => {
    const socket = connect(port, '127.0.0.1', () => socket.end(`${lines.join('\r\n')}\r\n\r\n`));
    let said = '';
    socket.on('data', (chunk) => (said += chunk.toString()));
    socket.on('end', () => done(said.split('\r\n')[0] ?? ''));
    socket.on('error', fail);
  });
}

describe('the media host, closed by default (review, 14 Dec)', () => {
  it('a Host that is not a plain name, two Hosts, or none never reach the rest of the API', async () => {
    for (const host of ['media.builtiz.test:', 'media.builtiz.test..', 'user@media.builtiz.test', 'media builtiz.test']) {
      expect((await onHost('get', '/api/healthz', host)).status, host).toBe(404);
    }
    expect((await onHost('get', '/api/healthz', 'media.builtiz.test..')).status).toBe(404);
    expect(await raw(['GET /api/healthz HTTP/1.0'])).toMatch(/ 404 /);
    expect(await raw(['GET /api/healthz HTTP/1.1', 'Host: api.builtiz.test', 'Host: media.builtiz.test', 'Connection: close'])).toMatch(/ 404 /);
    expect(await raw(['GET /api/healthz HTTP/1.1', 'Host: api.builtiz.test', 'Connection: close'])).toMatch(/ 200 /);
  });

  it('refuses a query, and /m/ in any case on another host', async () => {
    const { post, file } = await postWithFile();
    const good = pathOf(address(post.id, file.id, later()));
    expect((await onHost('get', `${good}?x=1`)).status).toBe(404);
    expect((await onHost('get', good.replace('/m/', '/M/'), 'api.builtiz.test')).status).toBe(404);
  });

  it('never serves a file of another account, even if it were on the post', async () => {
    const { post } = await postWithFile();
    const stranger = await postWithFile();
    await handle.db.insert(postMedia).values({ postId: post.id, mediaId: stranger.file.id, position: 1 });
    expect((await onHost('get', pathOf(address(post.id, stranger.file.id, later())))).status).toBe(404);
  });

  it('answers a HEAD with a range by its size alone', async () => {
    const { post, file } = await postWithFile();
    const head = await onHost('head', pathOf(address(post.id, file.id, later()))).set('range', 'bytes=10-19');
    expect(head.status).toBe(206);
    expect(head.headers['content-length']).toBe('10');
    expect(head.headers['content-range']).toBe(`bytes 10-19/${BYTES.length}`);
  });

  it('will not start without storage or keys', () => {
    expect(() => mediaHostRoute({ db: handle.db, storage: null, keys, host: HOST })).toThrow('MEDIA_HOST needs the storage settings and TOKEN_KEYS');
    expect(() => mediaHostRoute({ db: handle.db, storage, keys: undefined, host: HOST })).toThrow('MEDIA_HOST needs');
    expect(() => mediaHostRoute({ db: handle.db, storage: null, keys: undefined, host: undefined })).not.toThrow();
  });
});

describe('a photo TikTok would not take is fitted: a JPEG within 1080 and 20 MB (14 Dec)', () => {
  const tiktok = RULES.tiktok.images!;
  const address = (post: string, file: string) => mediaAddress(HOST, keys)(post, file, later());
  const phonePhoto = () => sharp({ create: { width: 3024, height: 4032, channels: 3, background: '#3a7' } }).png().toBuffer();

  it('the engine tells TikTok the fitted photo, and the host serves that photo, which TikTok takes', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/png', bytes: await phonePhoto(), width: 3024, height: 4032 });
    const [sent] = await imagesToSend(handle.db, storage, post.id, tiktok, 1, undefined, address);
    expect(sent).toMatchObject({ contentType: 'image/jpeg', width: 810, height: 1080 });
    const answer = await onHost('get', pathOf(sent!.url!)).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('image/jpeg');
    const body = answer.body as Buffer;
    expect(Number(answer.headers['content-length'])).toBe(body.length);
    expect(tiktokTakesPhoto(body)).toEqual({ ok: true, width: 810, height: 1080 });
    // The same file every time it is fetched, so a range of it is a range of the whole.
    const again = await onHost('get', pathOf(address(post.id, file.id))).set('range', 'bytes=0-9').buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(again.status).toBe(206);
    expect(again.headers['content-range']).toBe(`bytes 0-9/${body.length}`);
    expect(again.body).toEqual(body.subarray(0, 10));
    const head = await onHost('head', pathOf(address(post.id, file.id)));
    expect(head.status).toBe(200);
    expect(Number(head.headers['content-length'])).toBe(body.length);
    expect((await onHost('get', pathOf(address(post.id, file.id))).set('range', `bytes=${body.length}-`)).status).toBe(416);
  });

  it('several fetches at once each get the whole fitted photo, the same bytes (one made, kept for the pull)', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/png', bytes: await phonePhoto(), width: 3024, height: 4032 });
    const path = pathOf(address(post.id, file.id));
    const reads = vi.spyOn(storage, 'get');
    const answers = await Promise.all([1, 2, 3].map(() => onHost('get', path).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    })));
    expect(answers.map((one) => one.status)).toEqual([200, 200, 200]);
    expect(answers[1]!.body).toEqual(answers[0]!.body);
    expect(answers[2]!.body).toEqual(answers[0]!.body);
    // A range afterwards, and a range that ends before it starts (the whole photo, as HTTP asks): no new read.
    expect((await onHost('get', path).set('range', 'bytes=0-9')).status).toBe(206);
    const backwards = await onHost('get', path).set('range', 'bytes=5-3');
    expect(backwards.status).toBe(200);
    expect(Number(backwards.headers['content-length'])).toBe((answers[0]!.body as Buffer).length);
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
  });

  it('a fetch that leaves before its photo is made never costs the next fetch its photo', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/png', bytes: await phonePhoto(), width: 3024, height: 4032 });
    const path = pathOf(address(post.id, file.id));
    const server = api.app.getHttpServer();
    if (!server.listening) await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    // Asked, then gone at once, while the photo waits its turn.
    await new Promise<void>((resolve) => {
      const left = connect(port, '127.0.0.1', () => {
        left.end(`GET ${path} HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`);
        left.destroy();
        resolve();
      });
      left.on('error', () => resolve());
    });
    const next = await onHost('get', path);
    expect(next.status).toBe(200);
    expect(next.headers['content-type']).toBe('image/jpeg');
  });

  it('a JPEG within what TikTok takes is served as stored', async () => {
    const stored = await sharp({ create: { width: 1080, height: 720, channels: 3, background: '#123' } }).jpeg().toBuffer();
    const { post, file } = await postWithFile({ contentType: 'image/jpeg', bytes: stored, width: 1080, height: 720 });
    const [sent] = await imagesToSend(handle.db, storage, post.id, tiktok, 1, undefined, address);
    expect(sent).toMatchObject({ contentType: 'image/jpeg', width: 1080, height: 720 });
    const answer = await onHost('get', pathOf(address(post.id, file.id)));
    expect(Number(answer.headers['content-length'])).toBe(stored.length);
  });

  it('a photo over TikTok\'s bytes is fitted, not refused', async () => {
    const { post } = await postWithFile({ contentType: 'image/png', bytes: await phonePhoto(), width: 3024, height: 4032 });
    const [sent] = await imagesToSend(handle.db, storage, post.id, { ...tiktok, maxBytes: 20_000 }, 1, undefined, address);
    expect(sent).toMatchObject({ contentType: 'image/jpeg' });
  });
});

describe('the engine gives TikTok the media address', () => {
  const tiktok = RULES.tiktok.images!;
  const address = (post: string, file: string) => mediaAddress(HOST, keys)(post, file, later());

  it('a TikTok photo goes by an address on the media host that the host then serves', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/jpeg' });
    const sent = await imagesToSend(handle.db, storage, post.id, tiktok, 1, undefined, address);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toMatch(new RegExp(`^https://${HOST.replace(/\./g, '\\.')}/m/${post.id}/${file.id}/`));
    expect((await onHost('get', pathOf(sent[0]!.url!))).status).toBe(200);
  });

  it('a file that cannot be opened is refused before anything is sent, and the host serves nothing for it', async () => {
    const { post, file } = await postWithFile({ contentType: 'image/png', width: 3024, height: 4032 });
    await expect(imagesToSend(handle.db, storage, post.id, tiktok, 1, undefined, address)).rejects.toBeInstanceOf(ImagesRefused);
    expect((await onHost('get', pathOf(address(post.id, file.id)))).status).toBe(404);
  });

  it('TikTok is pointed at the media host, Threads at its own address, and TikTok at nothing without a media host', () => {
    const networks = { imageAddress: () => 'https://app.test/api/post-images/x', mediaAddress: mediaAddress(HOST, keys) };
    expect(fileAddress(RULES.tiktok.images!, networks)!('p', 'f')).toMatch(/^https:\/\/media\.builtiz\.test\/m\/p\/f\/\d+\//);
    expect(fileAddress({ ...RULES.tiktok.images!, fetchedAfterTake: undefined } as never, networks)!('p', 'f')).toBe('https://app.test/api/post-images/x');
    expect(fileAddress(RULES.tiktok.images!, { imageAddress: networks.imageAddress })).toBeUndefined();
  });

  it('with no media host, a TikTok post with files is not sent', async () => {
    const { post } = await postWithFile({ contentType: 'image/jpeg' });
    await expect(imagesToSend(handle.db, storage, post.id, tiktok, 1)).rejects.toThrow('MEDIA_HOST');
  });
});
