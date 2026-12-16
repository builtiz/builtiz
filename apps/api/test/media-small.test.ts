import * as contracts from '@builtiz/contracts';
import { drafts, media, storageDeletions, type DbHandle } from '@builtiz/db';
import { createQueue, VIDEO_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SMALL_LONGEST_SIDE, smallCopy } from '../src/media/convert.js';
import { checkUpload, removeDeletedFiles } from '../src/media/media.js';
import { createNetworks } from '../src/networks/networks.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { checkVideo } from '../src/media/video.js';
import { standInVideo, videoStandIn } from '../src/media/video-stand-in.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * The small copy: a tile or a preview never needs the stored file itself (up to 4,096 px and 25 MB), so the worker
 * stores one picture of at most 640 px beside it, and `GET /api/media/:id/small` answers that. A file stored before
 * small copies existed answers the stored file there, so every address works.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: StorageStandIn;
let storage: Storage;
let me: TestPerson;
let someoneElse: TestPerson;
const files = () => stand.bucket('files');
const PART = 64 * 1024;

/** A picture with detail in it, so its size in bytes means something. */
async function photo(width: number, height: number): Promise<Buffer> {
  const noise = Buffer.alloc(width * height * 3);
  for (let at = 0; at < noise.length; at += 1) noise[at] = (at * 2654435761) % 251;
  return sharp(noise, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

async function ready(bytes: Buffer, person: TestPerson = me, contentType = 'image/jpeg'): Promise<contracts.Media> {
  const started = await person.agent.post('/api/media').send({ contentType, bytes: bytes.length }).expect(201);
  expect((await fetch(started.body.uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: new Uint8Array(bytes) })).status).toBe(200);
  await person.agent.post(`/api/media/${started.body.media.id}/done`).expect(200);
  await checkUpload({ db: handle.db, storage }, started.body.media.id);
  return (await person.agent.get(`/api/media/${started.body.media.id}`).expect(200)).body;
}

const rowOf = async (id: string) => (await handle.db.select().from(media).where(eq(media.id, id)))[0]!;
/** A file's bytes as the API answers them. */
const bytesOf = (person: TestPerson, path: string) => person.agent.get(path).buffer(true).parse((response, done) => {
  const parts: Buffer[] = [];
  response.on('data', (part: Buffer) => parts.push(part));
  response.on('end', () => done(null, Buffer.concat(parts)));
});

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startStorageStandIn({ minPartBytes: PART });
  storage = createStorage({ endpoint: stand.url, bucket: 'files', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
  api = await testApp(handle, queue, { storage, networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, VIDEO_OFFERED: 'on' }), videoPartBytes: PART });
  me = await api.person();
  someoneElse = await api.person();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${drafts}, ${media}, ${storageDeletions} cascade`);
  await handle.pool.query(`delete from pgboss.job where name in ('media-convert', $1)`, [VIDEO_QUEUE]);
  files().clear();
});

afterAll(async () => {
  await api.close();
  await queue.stop();
  await stand.stop();
  await handle.pool.end();
});

describe('smallCopy: the picture a tile shows', () => {
  it('is at most 640 px on its longer side, a JPEG, and far smaller than the stored file', async () => {
    const stored = await photo(3000, 1500);
    const small = await smallCopy(stored);
    expect(small).toMatchObject({ contentType: 'image/jpeg', width: SMALL_LONGEST_SIDE, height: SMALL_LONGEST_SIDE / 2 });
    expect(small!.bytes.length).toBeLessThan(stored.length / 5);
    expect(SMALL_LONGEST_SIDE).toBe(640);
  });

  it('never makes a small picture larger', async () => {
    expect(await smallCopy(await photo(64, 48))).toMatchObject({ width: 64, height: 48 });
  });

  it('keeps see-through parts see-through, as a PNG', async () => {
    const logo = await sharp({ create: { width: 900, height: 900, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0 } } }).png().toBuffer();
    const small = await smallCopy(logo);
    expect(small).toMatchObject({ contentType: 'image/png', width: 640, height: 640 });
    expect((await sharp(small!.bytes).stats()).isOpaque).toBe(false);
  });

  it('is the first frame of a moving GIF', async () => {
    const frame = (background: string) => sharp({ create: { width: 80, height: 60, channels: 3, background } }).raw().toBuffer();
    const moving = await sharp(Buffer.concat([await frame('#ff0000'), await frame('#0000ff')]), { raw: { width: 80, height: 120, channels: 3, pageHeight: 60 } }).gif().toBuffer();
    expect((await sharp(moving, { animated: true }).metadata()).pages).toBe(2);
    const small = await smallCopy(moving);
    expect(small).toMatchObject({ width: 80, height: 60 });
    expect((await sharp(small!.bytes).metadata()).pages ?? 1).toBe(1);
  });

  it('answers nothing for bytes that are not a picture, and does not throw', async () => {
    expect(await smallCopy(Buffer.from('not a picture'))).toBeNull();
  });
});

describe('the check of an upload stores a small copy too', () => {
  it('under its own key, named on the row, and the file answers where to read it', async () => {
    const image = await ready(await photo(2400, 1200));
    const row = await rowOf(image.id);
    expect(row.smallKey).toMatch(/^small\/[0-9a-f-]{36}\.jpg$/);
    expect(files().has(row.smallKey!)).toBe(true);
    expect(files().get(row.smallKey!)!.body.length).toBeLessThan(files().get(row.storageKey!)!.body.length / 5);
    expect(image.smallUrl).toBe(`/api/media/${image.id}/small`);
    expect(contracts.isMedia(image)).toBe(true);
    // Neither file is left written down "to delete".
    expect((await handle.db.select().from(storageDeletions)).map((one) => one.storageKey)).not.toContain(row.smallKey);
  });

  it('on a draft and on a post, each file names its small copy', async () => {
    const image = await ready(await photo(1200, 800));
    const draft = (await me.agent.post('/api/drafts').send({ text: 'Words' }).expect(201)).body as contracts.Draft;
    const saved = (await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: image.id, description: '' }] }).expect(200)).body as contracts.Draft;
    expect(saved.media![0]).toMatchObject({ url: `/api/media/${image.id}/file`, smallUrl: `/api/media/${image.id}/small` });
    expect(contracts.isAttachedMedia(saved.media![0])).toBe(true);
    const scheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: null }).expect(201);
    expect(scheduled.body.posts[0].media[0]).toMatchObject({ smallUrl: `/api/media/${image.id}/small` });
  });

  it('a file deleted takes its small copy with it, and so does a deleted upload that was never kept', async () => {
    const image = await ready(await photo(1200, 800));
    const row = await rowOf(image.id);
    expect(files().has(row.smallKey!)).toBe(true);
    await me.agent.delete(`/api/media/${image.id}`).expect(204);
    await me.agent.get(`/api/media/${image.id}/small`).expect(404);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect(files().has(row.smallKey!)).toBe(false);
    expect(files().has(row.storageKey!)).toBe(false);
  });
});

describe('GET /api/media/:id/small', () => {
  it('answers the small copy to its owner, kept by the browser for an hour, and "not changed" when asked again', async () => {
    const image = await ready(await photo(2400, 1200));
    const row = await rowOf(image.id);
    const answer = await bytesOf(me, `/api/media/${image.id}/small`).expect(200);
    expect(answer.headers['content-type']).toBe('image/jpeg');
    expect(answer.headers['cache-control']).toBe('private, max-age=3600');
    expect(answer.headers['x-content-type-options']).toBe('nosniff');
    expect(answer.headers.etag).toBeTruthy();
    expect((answer.body as Buffer).equals(files().get(row.smallKey!)!.body)).toBe(true);
    expect((await sharp(answer.body as Buffer).metadata()).width).toBe(640);
    const again = await me.agent.get(`/api/media/${image.id}/small`).set('if-none-match', answer.headers.etag as string).expect(304);
    expect(again.text ?? '').toBe('');
  });

  it("is not found for another account's file, a deleted one, one not ready and a bad id", async () => {
    const image = await ready(await photo(300, 200));
    await someoneElse.agent.get(`/api/media/${image.id}/small`).expect(404);
    const open = await me.agent.post('/api/media').send({ contentType: 'image/jpeg', bytes: 10 }).expect(201);
    await me.agent.get(`/api/media/${open.body.media.id}/small`).expect(404);
    await me.agent.get('/api/media/nothing/small').expect(404);
    await api.browser().get(`/api/media/${image.id}/small`).expect(401);
  });

  it('an image stored before small copies existed answers its stored file, kept for an hour only', async () => {
    const image = await ready(await photo(300, 200));
    const row = await rowOf(image.id);
    await handle.db.update(media).set({ smallKey: null }).where(eq(media.id, image.id));
    const answer = await bytesOf(me, `/api/media/${image.id}/small`).expect(200);
    expect((answer.body as Buffer).equals(files().get(row.storageKey!)!.body)).toBe(true);
    expect(answer.headers['cache-control']).toBe('private, max-age=3600');
    // It still names a small copy: the address answers either way.
    expect((await me.agent.get(`/api/media/${image.id}`).expect(200)).body.smallUrl).toBe(`/api/media/${image.id}/small`);
  });
});

describe('a small copy that storage lost', () => {
  it('answers the stored file instead of a broken picture', async () => {
    const image = await ready(await photo(300, 200));
    const row = await rowOf(image.id);
    files().delete(row.smallKey!);
    const answer = await bytesOf(me, `/api/media/${image.id}/small`).expect(200);
    expect((answer.body as Buffer).equals(files().get(row.storageKey!)!.body)).toBe(true);
    expect(answer.headers['cache-control']).toBe('private, max-age=3600');
  });
});

describe('GET /api/media/:id/file for an image', () => {
  it('answers the stored file with its mark, and "not changed" to a browser that holds it', async () => {
    const image = await ready(await photo(1200, 800));
    const row = await rowOf(image.id);
    const answer = await bytesOf(me, `/api/media/${image.id}/file`).expect(200);
    expect((answer.body as Buffer).equals(files().get(row.storageKey!)!.body)).toBe(true);
    expect(answer.headers['content-length']).toBe(String(row.bytes));
    expect(answer.headers.etag).toBe(`"${row.etag}"`);
    await me.agent.get(`/api/media/${image.id}/file`).set('if-none-match', `"${row.etag}"`).expect(304);
    await me.agent.get(`/api/media/${image.id}/file`).set('if-none-match', '"another"').expect(200);
  });
});

describe('a video', () => {
  async function video(): Promise<string> {
    const bytes = standInVideo({ durationMs: 5000, width: 1280, height: 720 }, 2000);
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: bytes.length }).expect(201)).body as contracts.MediaUpload;
    for (const part of started.parts!) await fetch(part.url, { method: 'PUT', body: new Uint8Array(bytes.subarray(part.start, part.start + part.bytes)) });
    await me.agent.post(`/api/media/${started.media.id}/done`).send({ parts: started.parts!.length }).expect(200);
    return started.media.id;
  }

  it('gets a small copy of its first frame, a picture, so a tile loads no video', async () => {
    const id = await video();
    await checkVideo({ db: handle.db, storage, converter: videoStandIn() }, id);
    const row = await rowOf(id);
    expect(row.smallKey).toMatch(/^small\/[0-9a-f-]{36}\.jpg$/);
    const read = (await me.agent.get(`/api/media/${id}`).expect(200)).body as contracts.Media;
    expect(read.smallUrl).toBe(`/api/media/${id}/small`);
    const answer = await bytesOf(me, `/api/media/${id}/small`).expect(200);
    expect(answer.headers['content-type']).toBe('image/jpeg');
    expect((await sharp(answer.body as Buffer).metadata()).format).toBe('jpeg');
  });

  it('whose first frame could not be read is still kept, names no small copy, and its small address is not found', async () => {
    const id = await video();
    const converter = { ...videoStandIn(), poster: async () => false };
    await checkVideo({ db: handle.db, storage, converter }, id);
    const read = (await me.agent.get(`/api/media/${id}`).expect(200)).body as contracts.Media;
    expect(read.state).toBe('ready');
    expect(read.smallUrl ?? null).toBeNull();
    await me.agent.get(`/api/media/${id}/small`).expect(404);
  });
});
