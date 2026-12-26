import { randomUUID } from 'node:crypto';
import * as contracts from '@builtiz/contracts';
import { UPLOAD_CONTENT_TYPES as RULES_UPLOAD_TYPES, IMAGE_UPLOAD_MAX_BYTES as RULES_UPLOAD_MAX, DRAFT_IMAGES_MAX, IMAGE_DESCRIPTION_MAX } from '@builtiz/connectors/rules';
import { draftMedia, drafts, media, MEDIA_DESCRIPTION_MAX, postMedia, posts, storageDeletions, type DbHandle } from '@builtiz/db';
import { createQueue, SWEEP_CRON, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkUpload, DELETION_WAIT_MINUTES, deleteMedia, OPEN_UPLOADS_MAX, removeDeletedFiles, STORED_BYTES_MAX, STORED_IMAGES_MAX, sweepMedia, UNFINISHED_HOURS, uploadKey } from '../src/media/media.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { saveDraft } from '../src/drafts.js';
import { diesAfterCommit, freshDb, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let bare: TestApp;
let stand: StorageStandIn;
let storage: Storage;
let me: TestPerson;
/** What the sweep may remove now: not the upload addresses' own files, written down to go once each address runs out. */
const dueNow = async () => (await handle.db.select().from(storageDeletions)).filter((row) => row.removedAt === null && row.createdAt.getTime() <= Date.now());
let someoneElse: TestPerson;
const http = () => me.agent;
const files = () => stand.bucket('files');

const photo = (width = 64, height = 48, background = '#336699') => sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer();

/** Sends a file the way the browser does: asks for an address, PUTs the bytes there, says it is done. */
async function upload(person: TestPerson, bytes: Buffer, contentType = 'image/jpeg'): Promise<contracts.Media> {
  const started = await person.agent.post('/api/media').send({ contentType, bytes: bytes.length }).expect(201);
  expect(contracts.isMediaUpload(started.body)).toBe(true);
  const put = await fetch(started.body.uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: new Uint8Array(bytes) });
  expect(put.status).toBe(200);
  const done = await person.agent.post(`/api/media/${started.body.media.id}/done`).expect(200);
  return done.body;
}

/** An image that is uploaded, checked and ready, as after the worker's job. */
async function ready(person: TestPerson = me, bytes?: Buffer): Promise<contracts.Media> {
  const sent = await upload(person, bytes ?? (await photo()));
  await checkUpload({ db: handle.db, storage }, sent.id);
  const read = await person.agent.get(`/api/media/${sent.id}`).expect(200);
  expect(read.body.state).toBe('ready');
  return read.body;
}

async function newDraft(person: TestPerson = me, text = 'Words'): Promise<contracts.Draft> {
  return (await person.agent.post('/api/drafts').send({ text }).expect(201)).body;
}

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startStorageStandIn();
  storage = createStorage({ endpoint: stand.url, bucket: 'files', backupBucket: 'files-backup', accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
  api = await testApp(handle, queue, { storage });
  bare = await testApp(handle, queue);
  me = await api.person();
  someoneElse = await api.person();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${drafts}, ${media}, ${storageDeletions} cascade`);
  await handle.pool.query(`delete from pgboss.job where name = 'media-convert'`);
  files().clear();
});

afterAll(async () => {
  await api.close();
  await bare.close();
  await queue.stop();
  await stand.stop();
  await handle.pool.end();
});

const jobsFor = async (id: string) => (await handle.pool.query(`select 1 from pgboss.job where name = 'media-convert' and data->>'mediaId' = $1`, [id])).rowCount;

describe('one list of upload rules', () => {
  it('the contracts and the connectors name the same types and sizes', () => {
    expect([...contracts.UPLOAD_CONTENT_TYPES]).toEqual([...RULES_UPLOAD_TYPES]);
    expect(contracts.IMAGE_UPLOAD_MAX_BYTES).toBe(RULES_UPLOAD_MAX);
    expect(contracts.DRAFT_MEDIA_MAX).toBe(DRAFT_IMAGES_MAX);
    expect(contracts.MEDIA_DESCRIPTION_MAX).toBe(IMAGE_DESCRIPTION_MAX);
    expect(MEDIA_DESCRIPTION_MAX).toBe(IMAGE_DESCRIPTION_MAX);
  });
});

describe('POST /api/media: starting an upload', () => {
  it('answers an address the browser can PUT exactly that type to', async () => {
    const started = await http().post('/api/media').send({ contentType: 'image/png', bytes: 1000 }).expect(201);
    expect(contracts.isMediaUpload(started.body)).toBe(true);
    expect(started.body.media).toMatchObject({ kind: 'image', state: 'uploading', problem: null, url: null });
    expect(new Date(started.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    // Another type than the one signed is refused by storage itself.
    const wrong = await fetch(started.body.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array(4) });
    expect(wrong.status).toBe(403);
    // So is another size than the one said: an address for 1,000 bytes cannot store a larger file.
    const larger = await fetch(started.body.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Uint8Array(1001) });
    expect(larger.status).toBe(403);
    const right = await fetch(started.body.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Uint8Array(1000) });
    expect(right.status).toBe(200);
    expect(files().has(uploadKey(started.body.media.id))).toBe(true);
  });

  it('refuses a type Builtiz does not take, and a file said to be too large, in words', async () => {
    const type = await http().post('/api/media').send({ contentType: 'application/pdf', bytes: 10 }).expect(400);
    expect(type.body.message).toBe('Builtiz takes JPEG, PNG, GIF, WebP, AVIF and HEIC images. Nothing was uploaded.');
    const size = await http().post('/api/media').send({ contentType: 'image/jpeg', bytes: contracts.IMAGE_UPLOAD_MAX_BYTES + 1 }).expect(400);
    expect(size.body.message).toBe('An image can be at most 25 MB. Nothing was uploaded.');
    await http().post('/api/media').send({ contentType: 'image/jpeg' }).expect(400);
    await http().post('/api/media').send('nonsense').expect(400);
    expect(await handle.db.select().from(media)).toHaveLength(0);
  });

  const FULL = 'Your account has 2,000 files or 5 GB, the most Builtiz keeps. Nothing was uploaded. Builtiz deletes a file 30 days after nothing uses it.';

  it('keeps at most 2,000 images for one account: a new upload is refused in a sentence, and room comes back as images are deleted', async () => {
    await handle.db.insert(media).values(Array.from({ length: STORED_IMAGES_MAX }, () => ({ accountId: me.accountId, bytes: 1000, uploadedAt: sql`now()` })));
    const refused = await http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(507);
    expect(refused.body.message).toBe(FULL);
    // Nothing was added, and another account is not counted.
    expect((await handle.db.select().from(media).where(eq(media.accountId, me.accountId))).length).toBe(STORED_IMAGES_MAX);
    await someoneElse.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
    // A refused file holds nothing and is not counted; a deleted one makes room.
    const [one] = await handle.db.select({ id: media.id }).from(media).where(eq(media.accountId, me.accountId)).limit(1);
    await handle.db.update(media).set({ deletedAt: sql`now()` }).where(eq(media.id, one!.id));
    await http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
  });

  it('keeps at most 5 GB of images for one account, counting the new file', async () => {
    expect(STORED_BYTES_MAX).toBe(5_000_000_000);
    await handle.db.insert(media).values({ accountId: me.accountId, bytes: STORED_BYTES_MAX - 100, uploadedAt: sql`now()` });
    expect((await http().post('/api/media').send({ contentType: 'image/png', bytes: 101 }).expect(507)).body.message).toBe(FULL);
    await http().post('/api/media').send({ contentType: 'image/png', bytes: 100 }).expect(201);
  });

  it('lets one account have only so many uploads open at once, and frees room as they finish', async () => {
    await handle.db.insert(media).values(Array.from({ length: OPEN_UPLOADS_MAX - 1 }, () => ({ accountId: me.accountId })));
    // Sent at once for the last free place: one gets it.
    const both = await Promise.all([http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }), http().post('/api/media').send({ contentType: 'image/png', bytes: 10 })]);
    expect(both.map((answer) => answer.status).sort()).toEqual([201, 429]);
    expect(both.find((answer) => answer.status === 429)!.body.message).toBe('Too many images are still uploading. Nothing was uploaded. Wait for them to finish, then add this one again.');
    // Another account is not counted, and a finished upload makes room.
    await someoneElse.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
    await handle.db.update(media).set({ problem: 'not_an_image' }).where(eq(media.id, both.find((answer) => answer.status === 201)!.body.media.id));
    await http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
  });

  it('needs a signed-in person', async () => {
    await api.browser().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(401);
  });

  it('answers a plain refusal on a copy of Builtiz with no storage set, and drafts still work there', async () => {
    const person = await bare.person();
    const refused = await person.agent.post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(503);
    expect(refused.body.message).toBe("This copy of Builtiz isn't set up to store images. Nothing was uploaded.");
    const draft = await person.agent.post('/api/drafts').send({ text: 'Text only' }).expect(201);
    expect(draft.body.media).toEqual([]);
    const withImage = await person.agent.patch(`/api/drafts/${draft.body.id}`).send({ revision: draft.body.revision, media: [{ id: randomUUID(), description: '' }] }).expect(400);
    expect(withImage.body.message).toBe("One of these images isn't ready or was deleted. Nothing was saved. Wait a few seconds, or add it again.");
  });

  it('tells the composer whether this copy keeps images, with the list of social accounts', async () => {
    const withStorage = (await http().get('/api/social-accounts').expect(200)).body;
    expect(contracts.isSocialAccounts(withStorage)).toBe(true);
    expect(withStorage.images).toBe(true);
    const without = (await (await bare.person()).agent.get('/api/social-accounts').expect(200)).body;
    expect(contracts.isSocialAccounts(without)).toBe(true);
    expect(without.images).toBeUndefined();
  });
});

describe('POST /api/media/:id/done: the upload is in storage', () => {
  it('queues the check once, however often it is said', async () => {
    const sent = await upload(me, await photo());
    expect(sent).toMatchObject({ state: 'checking', problem: null, url: null });
    const again = await http().post(`/api/media/${sent.id}/done`).expect(200);
    expect(again.body).toEqual(sent);
    expect(await jobsFor(sent.id)).toBe(1);
  });

  it('says so when nothing was uploaded, and changes nothing', async () => {
    const started = await http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
    const refused = await http().post(`/api/media/${started.body.media.id}/done`).expect(409);
    expect(refused.body.message).toBe("The image didn't arrive. Nothing was saved. Try adding it again.");
    expect((await http().get(`/api/media/${started.body.media.id}`).expect(200)).body.state).toBe('uploading');
    expect(await jobsFor(started.body.media.id)).toBe(0);
  });

  it('refuses a file larger than Builtiz takes without reading it, and removes it', async () => {
    const started = await http().post('/api/media').send({ contentType: 'image/png', bytes: 10 }).expect(201);
    const id = started.body.media.id as string;
    files().set(uploadKey(id), { body: Buffer.alloc(contracts.IMAGE_UPLOAD_MAX_BYTES + 1), contentType: 'image/png', etag: 'x' });
    const done = await http().post(`/api/media/${id}/done`).expect(200);
    expect(done.body).toMatchObject({ state: 'refused', problem: 'too_large' });
    expect(files().has(uploadKey(id))).toBe(false);
    expect(await jobsFor(id)).toBe(0);
    expect(stand.calls.filter((call) => call === `GET /files/${uploadKey(id)}`)).toHaveLength(0);
  });

  it("is not found for another account's upload", async () => {
    const sent = await upload(me, await photo());
    for (const call of [someoneElse.agent.post(`/api/media/${sent.id}/done`), someoneElse.agent.get(`/api/media/${sent.id}`), someoneElse.agent.get(`/api/media/${sent.id}/file`), someoneElse.agent.delete(`/api/media/${sent.id}`)]) {
      const answer = await call.expect(404);
      expect(answer.body.message).toBe("Builtiz couldn't find this image. It may have been deleted.");
    }
    await http().get('/api/media/not-an-id').expect(404);
  });
});

describe('the check of an upload (the worker job)', () => {
  it('stores one converted file, describes it from its own bytes, and removes the upload', async () => {
    const original = await sharp({ create: { width: 80, height: 40, channels: 3, background: '#aa3311' } }).withExif({ IFD0: { Make: 'TestCam' } }).webp().toBuffer();
    const sent = await upload(me, original, 'image/webp');
    await checkUpload({ db: handle.db, storage }, sent.id);
    const read = (await http().get(`/api/media/${sent.id}`).expect(200)).body as contracts.Media;
    expect(contracts.isMedia(read)).toBe(true);
    expect(read).toMatchObject({ state: 'ready', problem: null, contentType: 'image/jpeg', width: 80, height: 40, url: `/api/media/${sent.id}/file` });
    const [row] = await handle.db.select().from(media).where(eq(media.id, sent.id));
    expect(row!.storageKey).toMatch(/^images\/[0-9a-f-]{36}\.jpg$/);
    const stored = files().get(row!.storageKey!)!;
    expect(stored.etag).toBe(row!.etag);
    expect(stored.body.length).toBe(row!.bytes);
    expect(stored.body.includes(Buffer.from('TestCam'))).toBe(false);
    expect(files().has(uploadKey(sent.id))).toBe(false);
    expect(await dueNow()).toHaveLength(0);
    // The file is answered to its owner, with its stored type.
    const file = await http().get(`/api/media/${sent.id}/file`).buffer(true).parse((response, done) => {
      const parts: Buffer[] = [];
      response.on('data', (part: Buffer) => parts.push(part));
      response.on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cache-control']).toBe('private, max-age=3600');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect((file.body as Buffer).equals(stored.body)).toBe(true);
  });

  it('refuses what is not an image, says why, and keeps nothing of it', async () => {
    const sent = await upload(me, Buffer.from('%PDF-1.7 not an image at all'), 'image/png');
    await checkUpload({ db: handle.db, storage }, sent.id);
    const read = (await http().get(`/api/media/${sent.id}`).expect(200)).body;
    expect(read).toMatchObject({ state: 'refused', problem: 'not_an_image', url: null });
    expect(files().size).toBe(0);
    await http().get(`/api/media/${sent.id}/file`).expect(404);
  });

  it('run twice, or for a file deleted meanwhile, stores nothing more', async () => {
    const sent = await upload(me, await photo());
    await checkUpload({ db: handle.db, storage }, sent.id);
    const before = [...files().keys()];
    await checkUpload({ db: handle.db, storage }, sent.id);
    expect([...files().keys()]).toEqual(before);

    const second = await upload(me, await photo());
    await http().delete(`/api/media/${second.id}`).expect(204);
    await checkUpload({ db: handle.db, storage }, second.id);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect([...files().keys()]).toEqual(before);
  });

  it('a storage fault leaves the file to be checked again, and a stored file with no row is cleaned up', async () => {
    const sent = await upload(me, await photo());
    // The storage client tries three times in all.
    stand.failNext(/^PUT \/files\/images\//, 500, 3);
    await expect(checkUpload({ db: handle.db, storage }, sent.id)).rejects.toThrow();
    expect((await http().get(`/api/media/${sent.id}`).expect(200)).body.state).toBe('checking');
    expect(files().has(uploadKey(sent.id))).toBe(true);
    // The next try stores it; the first try's file, if any was written, is left written down for the sweep.
    await checkUpload({ db: handle.db, storage }, sent.id);
    expect((await http().get(`/api/media/${sent.id}`).expect(200)).body.state).toBe('ready');
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    const [row] = await handle.db.select().from(media).where(eq(media.id, sent.id));
    // What stays is the stored file and its small copy, and nothing of the first try.
    expect([...files().keys()].sort()).toEqual([row!.storageKey!, row!.smallKey!].sort());
  });
});

describe('an upload address used again', () => {
  // The address stays good for its 15 minutes after the file was checked, refused or deleted. A second PUT to it
  // writes the upload again; it is written down to remove once the address has run out, never left in storage.
  async function putAgain(id: string) {
    await storage.put(uploadKey(id), await photo(), 'image/jpeg');
    expect(files().has(uploadKey(id))).toBe(true);
  }
  async function afterTheAddressRunsOut(id: string) {
    expect(await removeDeletedFiles({ db: handle.db, storage }, 0)).toBeGreaterThanOrEqual(0);
    // Not before the address has run out: a PUT then would only write it again.
    expect(files().has(uploadKey(id))).toBe(true);
    await handle.db.update(storageDeletions).set({ createdAt: sql`now() - interval '1 minute'` }).where(eq(storageDeletions.storageKey, uploadKey(id)));
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect(files().has(uploadKey(id))).toBe(false);
  }

  it('after the file was checked', async () => {
    const image = await ready();
    await putAgain(image.id);
    await afterTheAddressRunsOut(image.id);
  });

  it('after the file was refused', async () => {
    const sent = await upload(me, Buffer.from('not a picture at all'));
    await checkUpload({ db: handle.db, storage }, sent.id);
    await putAgain(sent.id);
    await afterTheAddressRunsOut(sent.id);
  });

  it('after the file was deleted', async () => {
    const image = await ready();
    await http().delete(`/api/media/${image.id}`).expect(204);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    await putAgain(image.id);
    await afterTheAddressRunsOut(image.id);
  });
});

describe('DELETE /api/media/:id', () => {
  it('deletes a file nothing uses, and its stored file goes after that has committed', async () => {
    const image = await ready();
    const [row] = await handle.db.select().from(media).where(eq(media.id, image.id));
    await http().delete(`/api/media/${image.id}`).expect(204);
    await http().get(`/api/media/${image.id}`).expect(404);
    await http().get(`/api/media/${image.id}/file`).expect(404);
    // Deleting twice is the same as once.
    await http().delete(`/api/media/${image.id}`).expect(404);
    expect(files().has(row!.storageKey!)).toBe(true);
    expect(await removeDeletedFiles({ db: handle.db, storage }, 0)).toBeGreaterThan(0);
    expect(files().size).toBe(0);
    expect(await dueNow()).toHaveLength(0);
  });

  it('refuses while a draft carries the file, and says where to remove it', async () => {
    const image = await ready();
    const draft = await newDraft();
    await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: image.id, description: '' }] }).expect(200);
    const refused = await http().delete(`/api/media/${image.id}`).expect(409);
    expect(refused.body.message).toBe('This image is on a draft. Nothing was deleted. Remove it from the draft first.');
    await http().get(`/api/media/${image.id}/file`).expect(200);
  });

  it('refused for a draft deleted in the last day, and for a post: each says why, and what to do', async () => {
    const image = await ready();
    const draft = await newDraft();
    await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: image.id, description: '' }] }).expect(200);
    await handle.db.update(drafts).set({ deletedAt: sql`now()` }).where(eq(drafts.id, draft.id));
    expect((await http().delete(`/api/media/${image.id}`).expect(409)).body.message).toBe('This image is on a draft deleted in the last day, which can still be brought back. Nothing was deleted. Try again tomorrow.');
    await handle.db.delete(draftMedia).where(eq(draftMedia.mediaId, image.id));
    const [post] = await handle.db.insert(posts).values({ accountId: me.accountId, draftId: draft.id, text: 'Words', publishAt: new Date(Date.now() + 3_600_000), status: 'scheduled' }).returning();
    await handle.db.insert(postMedia).values({ postId: post!.id, mediaId: image.id, position: 0 });
    expect((await http().delete(`/api/media/${image.id}`).expect(409)).body.message).toBe('This image is on a post that has not posted yet. Nothing was deleted. Remove it from that post first.');
    await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, post!.id));
    expect((await http().delete(`/api/media/${image.id}`).expect(409)).body.message).toBe("This image is on a post that didn't post. Nothing was deleted. Move that post to drafts, then remove the image there.");
  });

  it('raced against adding the file to a draft, never leaves a draft with a deleted file', async () => {
    for (let round = 0; round < 12; round += 1) {
      const image = await ready();
      const draft = await newDraft();
      const [attached, deleted] = await Promise.all([
        saveDraft(handle.db, me.accountId, draft.id, { revision: draft.revision, media: [{ id: image.id, description: '' }] }),
        deleteMedia(handle.db, me.accountId, image.id),
      ]);
      const [row] = await handle.db.select().from(media).where(eq(media.id, image.id));
      const onDraft = await handle.db.select().from(draftMedia).where(eq(draftMedia.mediaId, image.id));
      // Exactly one of them won.
      expect([attached.kind, deleted]).toSatisfy(([a, d]: string[]) => (a === 'saved' && d === 'in_use') || (a === 'refused' && d === 'deleted'));
      expect(row!.deletedAt === null).toBe(onDraft.length === 1);
    }
  });
});

describe('the sweep of files', () => {
  const dayAgo = (days: number) => sql`now() - make_interval(days => ${days})`;

  it('removes an upload never finished after a day, and leaves a newer one', async () => {
    const old = await http().post('/api/media').send({ contentType: 'image/png', bytes: 4 }).expect(201);
    const fresh = await http().post('/api/media').send({ contentType: 'image/png', bytes: 4 }).expect(201);
    await fetch(old.body.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Uint8Array(4) });
    await handle.db.update(media).set({ createdAt: dayAgo(2) }).where(eq(media.id, old.body.media.id));
    const swept = await sweepMedia({ db: handle.db, storage });
    expect(swept.unfinished).toBe(1);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect(files().has(uploadKey(old.body.media.id))).toBe(false);
    await http().get(`/api/media/${old.body.media.id}`).expect(404);
    await http().get(`/api/media/${fresh.body.media.id}`).expect(200);
  });

  it('removes an upload never finished within the day the privacy page promises, counting the wait after the sweep', async () => {
    const late = await http().post('/api/media').send({ contentType: 'image/png', bytes: 4 }).expect(201);
    const early = await http().post('/api/media').send({ contentType: 'image/png', bytes: 4 }).expect(201);
    await handle.db.update(media).set({ createdAt: sql`now() - interval '23 hours 1 minute'` }).where(eq(media.id, late.body.media.id));
    await handle.db.update(media).set({ createdAt: sql`now() - interval '22 hours 59 minutes'` }).where(eq(media.id, early.body.media.id));
    const swept = await sweepMedia({ db: handle.db, storage });
    expect(swept.unfinished).toBe(1);
    await http().get(`/api/media/${late.body.media.id}`).expect(404);
    await http().get(`/api/media/${early.body.media.id}`).expect(200);
    // Written down at 23 hours, the file goes 15 minutes later, at the first sweep after (every 5 minutes): under 24 hours.
    expect(SWEEP_CRON).toBe('*/5 * * * *');
    expect(UNFINISHED_HOURS * 60 + 5 + DELETION_WAIT_MINUTES + 5).toBeLessThan(24 * 60);
  });

  it('removes a ready file nothing has used for 30 days, and keeps one a draft carries', async () => {
    const unused = await ready();
    const used = await ready();
    const recent = await ready();
    const draft = await newDraft();
    await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: used.id, description: '' }] }).expect(200);
    await handle.db.update(media).set({ uploadedAt: dayAgo(31) }).where(sql`${media.id} in (${unused.id}, ${used.id})`);
    const swept = await sweepMedia({ db: handle.db, storage });
    expect(swept.unused).toBe(1);
    await http().get(`/api/media/${unused.id}`).expect(404);
    await http().get(`/api/media/${used.id}`).expect(200);
    await http().get(`/api/media/${recent.id}`).expect(200);
  });

  it('waits before removing a stored file, so a check still writing it is never undone', async () => {
    const image = await ready();
    const [row] = await handle.db.select().from(media).where(eq(media.id, image.id));
    await http().delete(`/api/media/${image.id}`).expect(204);
    expect(await removeDeletedFiles({ db: handle.db, storage })).toBe(0);
    expect(files().has(row!.storageKey!)).toBe(true);
  });

  it('keeps the deletion when storage fails, logs no storage detail, and removes the file at the next sweep', async () => {
    const image = await ready();
    await http().delete(`/api/media/${image.id}`).expect(204);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Three keys (the upload's, the stored file's and its small copy's), three tries each.
    stand.failNext(/^DELETE /, 500, 9);
    expect(await removeDeletedFiles({ db: handle.db, storage }, 0)).toBe(0);
    expect(logged).toHaveBeenCalledWith('[media] a stored file could not be removed and stays for the next sweep; private details omitted');
    expect(await dueNow()).toHaveLength(3);
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    // With a backup bucket the rows stay, marked removed, until the copies' 7 days end (media-backup.test.ts).
    expect(await dueNow()).toHaveLength(0);
    expect(files().size).toBe(0);
    logged.mockRestore();
  });

  it('keeps an unfinished video upload for recovery without logging the storage refusal', async () => {
    const marker = 's3://access:private-secret@bucket.example uploads/private-file';
    const [row] = await handle.db
      .insert(media)
      .values({ accountId: me.accountId, kind: 'video', uploadId: 'private-upload', deletedAt: sql`now()` })
      .returning();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refusing: Storage = { ...storage, stopParts: async () => { throw new Error(marker); } };
    await sweepMedia({ db: handle.db, storage: refusing });
    expect(logged).toHaveBeenCalledWith('[media] an unfinished video upload could not be stopped and stays for the next sweep; private details omitted');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(marker);
    expect((await handle.db.select().from(media).where(eq(media.id, row!.id)))[0]!.uploadId).toBe('private-upload');
    await sweepMedia({ db: handle.db, storage: { ...storage, stopParts: async () => undefined } });
    expect((await handle.db.select().from(media).where(eq(media.id, row!.id)))[0]!.uploadId).toBeNull();
    logged.mockRestore();
  });
});

describe('images on a draft', () => {
  const save = (draft: contracts.Draft, change: Record<string, unknown>) => http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, ...change });

  it('saves the images in order with their descriptions, as part of the revision', async () => {
    const [a, b] = [await ready(), await ready()];
    const draft = await newDraft();
    expect(draft.media).toEqual([]);
    expect(draft.mediaChoices).toEqual({});
    const saved = (await save(draft, { media: [{ id: b.id, description: 'A harbour at dusk' }, { id: a.id, description: '' }] }).expect(200)).body as contracts.Draft;
    expect(contracts.isDraft(saved)).toBe(true);
    expect(saved.revision).toBe(draft.revision + 1);
    expect(saved.media).toEqual([
      { id: b.id, kind: 'image', url: `/api/media/${b.id}/file`, smallUrl: `/api/media/${b.id}/small`, description: 'A harbour at dusk', contentType: 'image/jpeg', width: 64, height: 48, bytes: b.bytes },
      { id: a.id, kind: 'image', url: `/api/media/${a.id}/file`, smallUrl: `/api/media/${a.id}/small`, description: '', contentType: 'image/jpeg', width: 64, height: 48, bytes: a.bytes },
    ]);
    // Reordered and described again: the same rows, in the new order.
    const before = await handle.db.select().from(draftMedia).where(eq(draftMedia.draftId, draft.id));
    const again = (await save(saved, { media: [{ id: a.id, description: 'First now' }, { id: b.id, description: 'A harbour at dusk' }] }).expect(200)).body as contracts.Draft;
    expect(again.media!.map((image) => [image.id, image.description])).toEqual([[a.id, 'First now'], [b.id, 'A harbour at dusk']]);
    const after = await handle.db.select().from(draftMedia).where(eq(draftMedia.draftId, draft.id));
    expect(after.map((row) => row.id).sort()).toEqual(before.map((row) => row.id).sort());
    expect((await http().get(`/api/drafts/${draft.id}`).expect(200)).body.media).toEqual(again.media);
  });

  it('leaves the images as they are when a save does not name them, and removes them with an empty list', async () => {
    const image = await ready();
    const draft = await newDraft();
    const withImage = (await save(draft, { media: [{ id: image.id, description: 'Kept' }] }).expect(200)).body as contracts.Draft;
    const words = (await save(withImage, { text: 'New words' }).expect(200)).body as contracts.Draft;
    expect(words.media).toEqual(withImage.media);
    const none = (await save(words, { media: [] }).expect(200)).body as contracts.Draft;
    expect(none.media).toEqual([]);
  });

  it('refuses a save from an older copy, so two tabs never mix their images', async () => {
    const [a, b] = [await ready(), await ready()];
    const draft = await newDraft();
    await save(draft, { media: [{ id: a.id, description: '' }] }).expect(200);
    await save(draft, { media: [{ id: b.id, description: '' }] }).expect(409);
    expect((await http().get(`/api/drafts/${draft.id}`).expect(200)).body.media.map((image: contracts.AttachedMedia) => image.id)).toEqual([a.id]);
  });

  it('refuses images that are not ready, not the account\'s, deleted, repeated, too many or badly described, and saves nothing', async () => {
    const draft = await newDraft();
    const mine = await ready();
    const theirs = await ready(someoneElse);
    const checking = await upload(me, await photo());
    const gone = await ready();
    await http().delete(`/api/media/${gone.id}`).expect(204);
    const cases: Array<[unknown, string]> = [
      [[{ id: theirs.id, description: '' }], "One of these images isn't ready or was deleted. Nothing was saved. Wait a few seconds, or add it again."],
      [[{ id: checking.id, description: '' }], "One of these images isn't ready or was deleted. Nothing was saved. Wait a few seconds, or add it again."],
      [[{ id: gone.id, description: '' }], "One of these images isn't ready or was deleted. Nothing was saved. Wait a few seconds, or add it again."],
      [[{ id: randomUUID(), description: '' }], "One of these images isn't ready or was deleted. Nothing was saved. Wait a few seconds, or add it again."],
      [[{ id: mine.id, description: '' }, { id: mine.id, description: '' }], 'An image can be on a draft once. Nothing was saved.'],
      [Array.from({ length: 11 }, () => ({ id: randomUUID(), description: '' })), 'A draft can have at most 10 images. Nothing was saved.'],
      [[{ id: mine.id, description: 'x'.repeat(4001) }], 'An image description can have at most 4,000 characters. Nothing was saved.'],
      [[{ id: mine.id }], "Builtiz couldn't read the images. Send `media` as a list like `[{ \"id\": \"…\", \"description\": \"…\" }]`. Nothing was saved."],
      [[{ id: 'nope', description: '' }], "Builtiz couldn't read the images. Send `media` as a list like `[{ \"id\": \"…\", \"description\": \"…\" }]`. Nothing was saved."],
      ['all', "Builtiz couldn't read the images. Send `media` as a list like `[{ \"id\": \"…\", \"description\": \"…\" }]`. Nothing was saved."],
    ];
    for (const [sent, sentence] of cases) {
      const refused = await save(draft, { text: 'changed', media: sent }).expect(400);
      expect(refused.body.message).toBe(sentence);
    }
    const read = (await http().get(`/api/drafts/${draft.id}`).expect(200)).body as contracts.Draft;
    expect(read).toMatchObject({ text: 'Words', revision: draft.revision, media: [] });
  });

  it("saves each network's choice: only some images, or the words alone", async () => {
    const [a, b, c] = [await ready(), await ready(), await ready()];
    const draft = await newDraft();
    const media = [a, b, c].map((image) => ({ id: image.id, description: '' }));
    const saved = (await save(draft, { media, mediaChoices: { bluesky: { mode: 'chosen', mediaIds: [c.id, a.id] }, x: { mode: 'none' } } }).expect(200)).body as contracts.Draft;
    // Answered in the draft's order, whatever order was sent.
    expect(saved.mediaChoices).toEqual({ bluesky: { mode: 'chosen', mediaIds: [a.id, c.id] }, x: { mode: 'none' } });
    expect(saved.revision).toBe(draft.revision + 1);
    // A choice is part of what posts: changing it alone is a new revision. `null` goes back to the first images.
    const back = (await save(saved, { mediaChoices: { x: null } }).expect(200)).body as contracts.Draft;
    expect(back.mediaChoices).toEqual({ bluesky: { mode: 'chosen', mediaIds: [a.id, c.id] } });
    expect(back.revision).toBe(saved.revision + 1);
    // An image that leaves the draft leaves the choice; a choice with nothing left is gone.
    const fewer = (await save(back, { media: [{ id: b.id, description: '' }, { id: c.id, description: '' }] }).expect(200)).body as contracts.Draft;
    expect(fewer.mediaChoices).toEqual({ bluesky: { mode: 'chosen', mediaIds: [c.id] } });
    const one = (await save(fewer, { media: [{ id: b.id, description: '' }] }).expect(200)).body as contracts.Draft;
    expect(one.mediaChoices).toEqual({});
    // `first` is what no choice means: sending it clears the network's choice.
    const none = (await save(one, { mediaChoices: { bluesky: { mode: 'none' } } }).expect(200)).body as contracts.Draft;
    expect(none.mediaChoices).toEqual({ bluesky: { mode: 'none' } });
    const cleared = (await save(none, { mediaChoices: { bluesky: { mode: 'first' } } }).expect(200)).body as contracts.Draft;
    expect(cleared.mediaChoices).toEqual({});
  });

  it('refuses a choice it cannot read or that names an image not on the draft', async () => {
    const [a, b] = [await ready(), await ready()];
    const draft = await newDraft();
    const withA = (await save(draft, { media: [{ id: a.id, description: '' }] }).expect(200)).body as contracts.Draft;
    const cases: Array<[unknown, RegExp]> = [
      [{ bluesky: { mode: 'chosen', mediaIds: [b.id] } }, /^Choose from the images on this draft\. Nothing was saved\.$/],
      [{ bluesky: { mode: 'chosen', mediaIds: [] } }, /^Choose at least one image, or post the words alone\. Nothing was saved\.$/],
      [{ myspace: { mode: 'none' } }, /^Builtiz has no network called "myspace"\./],
      [{ bluesky: { mode: 'all' } }, /^Builtiz couldn't read the image choices\./],
      [{ bluesky: 'none' }, /^Builtiz couldn't read the image choices\./],
      [[], /^Builtiz couldn't read the image choices\./],
    ];
    for (const [sent, sentence] of cases) {
      const refused = await save(withA, { mediaChoices: sent }).expect(400);
      expect(refused.body.message).toMatch(sentence);
      expect(refused.body.message).toMatch(/Nothing was saved\.$/);
    }
    expect((await http().get(`/api/drafts/${draft.id}`).expect(200)).body).toMatchObject({ revision: withA.revision, mediaChoices: {} });
  });

  it("never answers another account's draft images", async () => {
    const image = await ready();
    const draft = await newDraft();
    await save(draft, { media: [{ id: image.id, description: 'Mine' }] }).expect(200);
    await someoneElse.agent.get(`/api/drafts/${draft.id}`).expect(404);
    await someoneElse.agent.get(`/api/media/${image.id}/file`).expect(404);
  });
});

describe('the account’s 5 GB, when the check stores a file', () => {
  it('refuses an image that no longer fits once converted, because others were kept meanwhile, and keeps no file of it', async () => {
    const sent = await upload(me, await photo());
    await handle.db.insert(media).values({ accountId: me.accountId, bytes: STORED_BYTES_MAX - 10, uploadedAt: sql`now()` });
    await checkUpload({ db: handle.db, storage }, sent.id);
    expect((await http().get(`/api/media/${sent.id}`).expect(200)).body).toMatchObject({ state: 'refused', problem: 'account_full' });
    await removeDeletedFiles({ db: handle.db, storage }, 0);
    expect([...files().keys()].filter((key) => key.startsWith('images/'))).toHaveLength(0);
  });
});

describe('the upload a check turned into the one stored file', () => {
  it('is written down to go inside the transaction that keeps the file, not after it', async () => {
    const sent = await upload(me, await photo());
    await checkUpload({ db: diesAfterCommit(handle.db), storage }, sent.id).catch(() => undefined);
    expect((await http().get(`/api/media/${sent.id}`).expect(200)).body.state).toBe('ready');
    const marked = await handle.db.select().from(storageDeletions).where(eq(storageDeletions.storageKey, uploadKey(sent.id)));
    expect(marked).toHaveLength(1);
  });
});
