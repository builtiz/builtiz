import * as contracts from '@builtiz/contracts';
import { accounts, media, storageDeletions, type DbHandle } from '@builtiz/db';
import { createQueue, VIDEO_QUEUE, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { removeDeletedFiles, startUpload, sweepMedia, uploadKey } from '../src/media/media.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { checkVideo } from '../src/media/video.js';
import { standInVideo, videoStandIn } from '../src/media/video-stand-in.js';
import { diesAfterCommit, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * The video base (docs/research/2026-12-14-media-and-networks/7-video-base.md): a video goes from the browser to
 * storage in parts, the worker checks and converts it on its own queue, and the one stored file is an MP4. All of
 * it behind one switch, VIDEO_OFFERED. The converter here is the stand-in (`video-stand-in.ts`); FFmpeg's own
 * module is tested with the real program.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let off: TestApp;
let stand: StorageStandIn;
let storage: Storage;
let me: TestPerson;
let someoneElse: TestPerson;
const files = () => stand.bucket('files');
const PART = 64 * 1024;
const converter = videoStandIn();
const deps = () => ({ db: handle.db, storage, converter });

/** Sends a video the way the browser does: asks for parts, PUTs each, says it is done with how many it sent. */
async function sendVideo(person: TestPerson, bytes: Buffer, contentType = 'video/quicktime'): Promise<{ started: contracts.MediaUpload; done: contracts.Media }> {
  const answer = await person.agent.post('/api/media').send({ contentType, bytes: bytes.length }).expect(201);
  const started = answer.body as contracts.MediaUpload;
  expect(contracts.isMediaUpload(started)).toBe(true);
  for (const part of started.parts!) {
    const put = await fetch(part.url, { method: 'PUT', body: new Uint8Array(bytes.subarray(part.start, part.start + part.bytes)) });
    expect(put.status).toBe(200);
  }
  const done = await person.agent.post(`/api/media/${started.media.id}/done`).send({ parts: started.parts!.length }).expect(200);
  return { started, done: done.body };
}

const jobsFor = async (id: string) => (await handle.pool.query(`select 1 from pgboss.job where name = $1 and data->>'mediaId' = $2`, [VIDEO_QUEUE, id])).rowCount;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startStorageStandIn({ minPartBytes: PART });
  storage = createStorage({ endpoint: stand.url, bucket: 'files', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
  api = await testApp(handle, queue, { storage, networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, VIDEO_OFFERED: 'on' }), videoPartBytes: PART });
  off = await testApp(handle, queue, { storage });
  me = await api.person();
  someoneElse = await api.person();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${media}, ${storageDeletions} cascade`);
  await handle.pool.query(`delete from pgboss.job where name in ('media-convert', $1)`, [VIDEO_QUEUE]);
  files().clear();
});

afterAll(async () => {
  await api.close();
  await off.close();
  await queue.stop();
  await stand.stop();
  await handle.pool.end();
});

describe('the video switch', () => {
  it('off: a video upload is refused in words, images still upload, and the composer is not told videos are on', async () => {
    const person = await off.person();
    const refused = await person.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 1000 }).expect(400);
    expect(refused.body.message).toBe("This copy of Builtiz doesn't take videos yet. Nothing was uploaded.");
    await person.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
    const listed = (await person.agent.get('/api/social-accounts').expect(200)).body;
    expect(listed.images).toBe(true);
    expect(listed.videos).toBeUndefined();
  });

  it('on: the composer is told videos can be added', async () => {
    const listed = (await me.agent.get('/api/social-accounts').expect(200)).body;
    expect(contracts.isSocialAccounts(listed)).toBe(true);
    expect(listed.videos).toBe(true);
  });
});

describe('POST /api/media with a video: an upload in parts', () => {
  it('answers one address per part, each for its exact bytes, and no single address', async () => {
    const bytes = PART * 2 + 100;
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes }).expect(201)).body as contracts.MediaUpload;
    expect(started.media).toMatchObject({ kind: 'video', state: 'uploading', url: null });
    expect(started.uploadUrl).toBeNull();
    expect(started.parts!.map(({ number, start, bytes: size }) => ({ number, start, size }))).toEqual([
      { number: 1, start: 0, size: PART },
      { number: 2, start: PART, size: PART },
      { number: 3, start: PART * 2, size: 100 },
    ]);
    // A video has hours, not minutes, to arrive.
    expect(new Date(started.expiresAt).getTime()).toBeGreaterThan(Date.now() + 5 * 3600_000);
    // A part's address takes only its own size.
    expect((await fetch(started.parts![2]!.url, { method: 'PUT', body: new Uint8Array(101) })).status).toBe(403);
  });

  it('refuses a video larger than Builtiz takes, and a type it does not take, in words', async () => {
    const large = await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: contracts.VIDEO_UPLOAD_MAX_BYTES + 1 }).expect(400);
    expect(large.body.message).toBe('A video can be at most 1 GB. Nothing was uploaded.');
    const type = await me.agent.post('/api/media').send({ contentType: 'video/x-msvideo', bytes: 10 }).expect(400);
    expect(type.body.message).toBe('Builtiz takes JPEG, PNG, GIF, WebP, AVIF and HEIC images, and MP4, MOV and WebM videos. Nothing was uploaded.');
    expect(await handle.db.select().from(media)).toHaveLength(0);
  });

  it('a start storage refuses holds no place among the 3 videos uploading', async () => {
    for (let i = 0; i < 3; i += 1) {
      // The storage client tries a 500 three times in all.
      stand.failNext(/^POST /, 500, 3);
      await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(500);
    }
    await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201);
  });

  it('lets one account have at most 3 videos uploading at once', async () => {
    for (let i = 0; i < 3; i += 1) await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201);
    const refused = await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(429);
    expect(refused.body.message).toBe('Builtiz takes 3 videos at a time. Nothing was uploaded. Try again in a few minutes.');
    // Images still upload.
    await me.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
  });

  it('a video deleted while uploading counts until its parts are stopped in storage, so deleting does not open more', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push((await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body.media.id);
    for (const id of ids) await me.agent.delete(`/api/media/${id}`).expect(204);
    await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(429);
    await sweepMedia({ db: handle.db, storage });
    await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201);
  });

  it('counts a video in the account’s 5 GB', async () => {
    await handle.db.insert(media).values({ accountId: me.accountId, bytes: 5_000_000_000 - 1000, uploadedAt: sql`now()` });
    await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 1001 }).expect(507);
    await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 1000 }).expect(201);
  });
});

describe('POST /api/media/:id/done with a video', () => {
  it('finishes the upload with the parts that arrived and queues the check on the video queue, once', async () => {
    const body = standInVideo({ durationMs: 12_000, width: 1080, height: 1920 }, PART + 10);
    const { started, done } = await sendVideo(me, body);
    expect(done).toMatchObject({ kind: 'video', state: 'checking' });
    expect(files().get(uploadKey(started.media.id))?.body.equals(body)).toBe(true);
    const again = await me.agent.post(`/api/media/${started.media.id}/done`).send({ parts: started.parts!.length }).expect(200);
    expect(again.body).toEqual(done);
    expect(await jobsFor(started.media.id)).toBe(1);
    const [row] = await handle.db.select().from(media).where(eq(media.id, started.media.id));
    expect(row?.uploadId).toBeNull();
  });

  it('says so while a part has not arrived, and the upload stays open to finish', async () => {
    const body = standInVideo({ durationMs: 5000, width: 640, height: 360 }, PART + 10);
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: body.length }).expect(201)).body as contracts.MediaUpload;
    await fetch(started.parts![0]!.url, { method: 'PUT', body: new Uint8Array(body.subarray(0, PART)) });
    const early = await me.agent.post(`/api/media/${started.media.id}/done`).send({ parts: 2 }).expect(409);
    expect(early.body.message).toBe("The video didn't arrive. Nothing was saved. Try adding it again.");
    await fetch(started.parts![1]!.url, { method: 'PUT', body: new Uint8Array(body.subarray(PART)) });
    expect((await me.agent.post(`/api/media/${started.media.id}/done`).send({ parts: 2 }).expect(200)).body.state).toBe('checking');
  });

  it('needs the number of parts sent, and refuses another account’s video as not found', async () => {
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body as contracts.MediaUpload;
    const missing = await me.agent.post(`/api/media/${started.media.id}/done`).send({}).expect(400);
    expect(missing.body.message).toBe("Builtiz couldn't tell how many parts of the video were sent. Send `parts` as a whole number. Nothing was saved.");
    await someoneElse.agent.post(`/api/media/${started.media.id}/done`).send({ parts: 1 }).expect(404);
  });
});

describe('POST /api/media/:id/parts: the parts of a stopped upload still to send', () => {
  const start = async (bytes: number) => (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes }).expect(201)).body as contracts.MediaUpload;
  const put = (part: contracts.UploadPart, whole: Buffer) => fetch(part.url, { method: 'PUT', body: new Uint8Array(whole.subarray(part.start, part.start + part.bytes)) });

  it('answers only the parts that did not arrive, each with a new address that takes it, and the upload then finishes', async () => {
    const whole = standInVideo({ durationMs: 10_000, width: 640, height: 360 }, PART * 2 + 100);
    const started = await start(whole.length);
    expect((await put(started.parts![0]!, whole)).status).toBe(200);
    expect((await put(started.parts![2]!, whole)).status).toBe(200);
    const answer = (await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: whole.length }).expect(200)).body as contracts.PartsToSend;
    expect(contracts.isPartsToSend(answer)).toBe(true);
    expect(answer.parts.map(({ number, start: at, bytes }) => ({ number, at, bytes }))).toEqual([{ number: 2, at: PART, bytes: PART }]);
    expect((await put(answer.parts[0]!, whole)).status).toBe(200);
    expect((await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: whole.length }).expect(200)).body.parts).toEqual([]);
    const done = await me.agent.post(`/api/media/${started.media.id}/done`).send({ parts: 3 }).expect(200);
    expect(done.body.state).toBe('checking');
    expect((await storage.head(uploadKey(started.media.id)))?.bytes).toBe(whole.length);
  });

  it('answers every part when none arrived', async () => {
    const started = await start(PART + 5);
    const answer = (await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: PART + 5 }).expect(200)).body as contracts.PartsToSend;
    expect(answer.parts.map((part) => part.number)).toEqual([1, 2]);
  });

  it('is not found for another account, and needs the size as a whole number', async () => {
    const started = await start(PART + 5);
    const other = await someoneElse.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: PART + 5 }).expect(404);
    expect(other.body.message).toBe("Builtiz couldn't find this image. It may have been deleted.");
    await me.agent.post('/api/media/not-an-id/parts').send({ bytes: 5 }).expect(404);
    const odd = await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: 'many' }).expect(400);
    expect(odd.body.message).toBe("Builtiz couldn't read the video's size. Send `bytes` as a whole number. Nothing was uploaded.");
    await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: contracts.VIDEO_UPLOAD_MAX_BYTES + 1 }).expect(400);
  });

  it('says the upload is no longer open for an image, a video already sent, and one storage no longer holds', async () => {
    const words = 'This upload is no longer open. Nothing was uploaded. Add the file again.';
    const image = (await me.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201)).body as contracts.MediaUpload;
    expect((await me.agent.post(`/api/media/${image.media.id}/parts`).send({ bytes: 10 }).expect(409)).body.message).toBe(words);
    const { started } = await sendVideo(me, standInVideo({ durationMs: 10_000, width: 640, height: 360 }, PART + 5));
    expect((await me.agent.post(`/api/media/${started.media.id}/parts`).send({ bytes: PART + 5 }).expect(409)).body.message).toBe(words);
    const lost = await start(PART + 5);
    const [row] = await handle.db.select({ uploadId: media.uploadId }).from(media).where(eq(media.id, lost.media.id));
    await storage.stopParts(uploadKey(lost.media.id), row!.uploadId!);
    expect((await me.agent.post(`/api/media/${lost.media.id}/parts`).send({ bytes: PART + 5 }).expect(409)).body.message).toBe(words);
  });
});

describe('checking a video on the worker', () => {
  it('stores one MP4 with its length and size, and removes the upload', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 61_500, width: 1920, height: 1080 }, 2000));
    await checkVideo(deps(), started.media.id);
    const read = (await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body as contracts.Media;
    expect(read).toMatchObject({ kind: 'video', state: 'ready', contentType: 'video/mp4', durationMs: 61_500, width: 1920, height: 1080 });
    const [row] = await handle.db.select().from(media).where(eq(media.id, started.media.id));
    expect(row?.storageKey).toMatch(/^videos\/[0-9a-f-]{36}\.mp4$/);
    expect(files().get(row!.storageKey!)?.etag).toBe(row?.etag);
    expect(files().has(uploadKey(started.media.id))).toBe(false);
    // Safe twice: a video already checked is left alone.
    await checkVideo(deps(), started.media.id);
    expect([...files().keys()].filter((key) => key.startsWith('videos/'))).toHaveLength(1);
  });

  it('keeps its length on the draft it is added to, read again later', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 7_000, width: 1080, height: 1920 }, 2000));
    await checkVideo(deps(), started.media.id);
    const draft = (await me.agent.post('/api/drafts').send({}).expect(201)).body as contracts.Draft;
    await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: started.media.id, description: '' }] }).expect(200);
    const read = (await me.agent.get(`/api/drafts/${draft.id}`).expect(200)).body as contracts.Draft;
    expect(read.media).toMatchObject([{ id: started.media.id, kind: 'video', contentType: 'video/mp4', durationMs: 7_000, width: 1080, height: 1920 }]);
  });

  it('refuses what is not a video, one too long and one too short, each with its own reason', async () => {
    const cases: Array<[Buffer, contracts.MediaProblem]> = [
      [Buffer.from('not a video at all'), 'not_a_video'],
      [standInVideo({ durationMs: contracts.VIDEO_MAX_DURATION_MS + 1, width: 640, height: 360 }), 'video_too_long'],
      [standInVideo({ durationMs: contracts.VIDEO_MIN_DURATION_MS - 1, width: 640, height: 360 }), 'video_too_short'],
    ];
    for (const [body, problem] of cases) {
      const { started } = await sendVideo(me, body);
      await checkVideo(deps(), started.media.id);
      expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body).toMatchObject({ state: 'refused', problem });
      expect(files().has(uploadKey(started.media.id))).toBe(false);
    }
    expect([...files().keys()].filter((key) => key.startsWith('videos/'))).toHaveLength(0);
  });

  it('a video the converter cannot finish in time is refused, not tried again', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 3000, width: 640, height: 360, refuse: 'video_too_slow' }));
    await checkVideo(deps(), started.media.id);
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body).toMatchObject({ state: 'refused', problem: 'video_too_slow' });
  });

  it('refuses a video that no longer fits in the account’s 5 GB once converted, and keeps no file of it', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 3000, width: 640, height: 360 }));
    // Filled meanwhile, by files checked while this one was uploading.
    await handle.db.insert(media).values({ accountId: me.accountId, bytes: 5_000_000_000 - 10, uploadedAt: sql`now()` });
    await checkVideo(deps(), started.media.id);
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body).toMatchObject({ state: 'refused', problem: 'account_full' });
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect([...files().keys()].filter((key) => key.startsWith('videos/'))).toHaveLength(0);
  });

  it('a video whose every try failed is refused 4 hours after its first run, never left getting ready until the sweep deletes it', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 3000, width: 640, height: 360, failConvert: true }));
    // Waiting in the queue does not count: hours after it arrived, a video not yet tried is still getting ready.
    await handle.db.update(media).set({ receivedAt: sql`now() - interval '5 hours'` }).where(eq(media.id, started.media.id));
    await sweepMedia({ db: handle.db, storage });
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body.state).toBe('checking');
    await expect(checkVideo(deps(), started.media.id)).rejects.toThrow();
    await sweepMedia({ db: handle.db, storage });
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body.state).toBe('checking');
    await handle.db.update(media).set({ convertStartedAt: sql`now() - interval '5 hours'` }).where(eq(media.id, started.media.id));
    await sweepMedia({ db: handle.db, storage });
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body).toMatchObject({ state: 'refused', problem: 'video_too_slow' });
  });

  it('the stored file is not swept while it is still being written to storage', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 3000, width: 640, height: 360 }));
    // A slow write: 16 minutes go by while the file goes to storage, and the sweep runs meanwhile.
    const slow: Storage = {
      ...storage,
      async putFile(key, path, contentType) {
        await handle.db.update(storageDeletions).set({ createdAt: sql`${storageDeletions.createdAt} - interval '16 minutes'` }).where(eq(storageDeletions.storageKey, key));
        await removeDeletedFiles({ db: handle.db, storage });
        return storage.putFile(key, path, contentType);
      },
    };
    await checkVideo({ ...deps(), storage: slow }, started.media.id);
    const [row] = await handle.db.select().from(media).where(eq(media.id, started.media.id));
    expect(row?.uploadedAt).not.toBeNull();
    expect(files().has(row!.storageKey!)).toBe(true);
  });

  it('a converter that fails part way leaves nothing behind and the queue tries again', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 3000, width: 640, height: 360, failConvert: true }));
    await expect(checkVideo(deps(), started.media.id)).rejects.toThrow();
    const read = (await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body;
    expect(read.state).toBe('checking');
    expect(files().has(uploadKey(started.media.id))).toBe(true);
  });
});

describe('the stored video', () => {
  it('is streamed to its owner, a range at a time, as a player asks', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 4000, width: 640, height: 360 }, 5000));
    await checkVideo(deps(), started.media.id);
    const whole = await me.agent.get(`/api/media/${started.media.id}/file`).buffer(true).expect(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['accept-ranges']).toBe('bytes');
    const size = Number(whole.headers['content-length']);
    const part = await me.agent.get(`/api/media/${started.media.id}/file`).set('range', 'bytes=10-19').buffer(true).expect(206);
    expect(part.headers['content-range']).toBe(`bytes 10-19/${size}`);
    expect(Buffer.from(part.body).equals(Buffer.from(whole.body).subarray(10, 20))).toBe(true);
    await someoneElse.agent.get(`/api/media/${started.media.id}/file`).expect(404);
  });
});

describe('an upload in parts never finished', () => {
  it('is stopped in storage by the sweep after a day, with its row', async () => {
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body as contracts.MediaUpload;
    await fetch(started.parts![0]!.url, { method: 'PUT', body: new Uint8Array(10) });
    await handle.db.update(media).set({ createdAt: sql`now() - interval '25 hours'` }).where(eq(media.id, started.media.id));
    await sweepMedia({ db: handle.db, storage });
    const [row] = await handle.db.select().from(media).where(eq(media.id, started.media.id));
    expect(row?.deletedAt).not.toBeNull();
    expect(row?.uploadId).toBeNull();
    // Its parts are gone: a part sent now finds no upload.
    expect((await fetch(started.parts![0]!.url, { method: 'PUT', body: new Uint8Array(10) })).status).toBe(404);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
  });

  it('is stopped in storage when the person deletes it', async () => {
    const started = (await me.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body as contracts.MediaUpload;
    await me.agent.delete(`/api/media/${started.media.id}`).expect(204);
    await sweepMedia({ db: handle.db, storage });
    const [row] = await handle.db.select().from(media).where(eq(media.id, started.media.id));
    expect(row?.uploadId).toBeNull();
    expect((await fetch(started.parts![0]!.url, { method: 'PUT', body: new Uint8Array(10) })).status).toBe(404);
  });
});

describe('the upload a check turned into the one stored video', () => {
  it('is written down to go inside the transaction that keeps the video, not after it', async () => {
    const { started } = await sendVideo(me, standInVideo({ durationMs: 4000, width: 640, height: 360 }, 5000));
    await checkVideo({ ...deps(), db: diesAfterCommit(handle.db) }, started.media.id).catch(() => undefined);
    expect((await me.agent.get(`/api/media/${started.media.id}`).expect(200)).body.state).toBe('ready');
    const marked = await handle.db.select().from(storageDeletions).where(eq(storageDeletions.storageKey, uploadKey(started.media.id)));
    expect(marked).toHaveLength(1);
  });
});

describe('an account deleted while storage starts its video upload', () => {
  it('stops that upload in storage, so its parts are not left without a row', async () => {
    const person = await api.person();
    let started: string | undefined;
    const racing: Storage = {
      ...storage,
      async startParts(key, contentType) {
        started = await storage.startParts(key, contentType);
        // The account is deleted after its row was made and before the upload's id is saved on it.
        await handle.db.delete(accounts).where(eq(accounts.id, person.accountId));
        return started;
      },
    };
    await expect(startUpload(handle.db, racing, person.accountId, 'video/mp4', 10, PART)).rejects.toThrow();
    const [key] = stand.calls.filter((call) => call.startsWith('POST /files/uploads/')).slice(-1);
    expect(await storage.arrivedParts(key!.replace('POST /files/', ''), started!)).toBe('gone');
  });
});
