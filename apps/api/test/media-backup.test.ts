import { randomUUID } from 'node:crypto';
import { accounts, createDb, jobRuns, media, storageDeletions, type DbHandle } from '@builtiz/db';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_JOB, BACKUP_KEPT_DAYS, backUpFiles, removeOldBackups } from '../src/media/backup.js';
import { checkUpload, removeDeletedFiles, uploadKey } from '../src/media/media.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { freshDb, testDatabaseUrl } from './helpers.js';

let handle: DbHandle;
let stand: StorageStandIn;
let storage: Storage;
let accountId: string;
const files = () => stand.bucket('files');
const copies = () => stand.bucket('files-backup');
const copyCalls = () => stand.calls.filter((line) => line.startsWith('PUT /files-backup/')).length;
const storageFor = (backupBucket?: string) => createStorage({ endpoint: stand.url, bucket: 'files', ...(backupBucket ? { backupBucket } : {}), accessKeyId: stand.accessKeyId, secretAccessKey: stand.secretAccessKey, region: 'auto' });
const deps = () => ({ db: handle.db, storage });
// A millisecond column can round now() into the future. A row due immediately must already be due at the next query.
const dueNow = sql`date_trunc('milliseconds', now())`;

/** One night, and moments around the midnight (UTC) that ends it. */
const NIGHT = new Date('2026-03-01T10:00:00.000Z');
const BEFORE_MIDNIGHT = new Date('2026-03-01T23:59:59.999Z');
const MIDNIGHT = new Date('2026-03-02T00:00:00.000Z');

/** A checked, stored file: its row, and its bytes in the main bucket unless `stored` is false. `minute` orders them. */
async function kept(minute: number, options: { stored?: boolean; deleted?: boolean } = {}): Promise<{ id: string; key: string }> {
  const key = `images/${randomUUID()}.jpg`;
  if (options.stored !== false) await storage.put(key, Buffer.from(`file ${minute}`), 'image/jpeg');
  const [row] = await handle.db
    .insert(media)
    .values({ accountId, kind: 'image', contentType: 'image/jpeg', bytes: 6, width: 1, height: 1, etag: 'x', storageKey: key, receivedAt: sql`now()`, uploadedAt: new Date(Date.UTC(2026, 1, 1, 0, minute)), ...(options.deleted ? { deletedAt: sql`now()` } : {}) })
    .returning();
  return { id: row!.id, key };
}
const backedUp = async (id: string) => (await handle.db.select().from(media).where(eq(media.id, id)))[0]!.backedUpAt !== null;

beforeAll(async () => {
  handle = await freshDb();
  stand = await startStorageStandIn();
  storage = storageFor('files-backup');
  accountId = (await handle.db.insert(accounts).values({}).returning())[0]!.id;
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${media}, ${storageDeletions} cascade`);
  await handle.db.delete(jobRuns).where(eq(jobRuns.name, BACKUP_JOB));
  files().clear();
  copies().clear();
  stand.calls.length = 0;
});

afterAll(async () => {
  await stand.stop();
  await handle.pool.end();
});

describe('the nightly second copy of stored files', () => {
  it('copies each kept file once under the same key, and never a deleted or unfinished one', async () => {
    const one = await kept(1);
    const two = await kept(2);
    const deleted = await kept(3, { deleted: true });
    await handle.db.insert(media).values({ accountId, kind: 'image' });

    expect(await backUpFiles(deps(), { now: NIGHT })).toEqual({ ran: true, copied: 2, missing: 0, finished: true });
    expect([...copies().keys()].sort()).toEqual([one.key, two.key].sort());
    expect(copies().get(one.key)?.body.toString()).toBe('file 1');
    expect(await backedUp(one.id)).toBe(true);
    expect(await backedUp(deleted.id)).toBe(false);

    // The next night finds nothing new: no file is copied a second time.
    expect(await backUpFiles(deps(), { now: MIDNIGHT })).toEqual({ ran: true, copied: 0, missing: 0, finished: true });
    expect(copyCalls()).toBe(2);
  });

  it('runs at most once a night: not again before midnight UTC, and again from midnight', async () => {
    await kept(1);
    await backUpFiles(deps(), { now: NIGHT });
    const later = await kept(2);

    expect(await backUpFiles(deps(), { now: BEFORE_MIDNIGHT })).toEqual({ ran: false, copied: 0, missing: 0, finished: true });
    expect(copies().has(later.key)).toBe(false);
    expect(await backUpFiles(deps(), { now: MIDNIGHT })).toMatchObject({ ran: true, copied: 1, finished: true });
    expect(copies().has(later.key)).toBe(true);
  });

  it('a run that did not get through every file goes on at the next sweep, the same night', async () => {
    const all = [await kept(1), await kept(2), await kept(3)];
    expect(await backUpFiles(deps(), { now: NIGHT, most: 2, page: 2 })).toEqual({ ran: true, copied: 2, missing: 0, finished: false });
    expect(copies().has(all[2]!.key)).toBe(false);
    expect(await backUpFiles(deps(), { now: NIGHT, most: 2, page: 2 })).toEqual({ ran: true, copied: 1, missing: 0, finished: true });
    expect(copyCalls()).toBe(3);
    expect(await backUpFiles(deps(), { now: NIGHT })).toMatchObject({ ran: false });
  });

  it('a run that died on a storage fault keeps what it copied, and the next one copies only the rest', async () => {
    const first = await kept(1);
    const second = await kept(2);
    // The storage client tries three times in all.
    stand.failNext(new RegExp(`^PUT /files-backup/${second.key}$`), 500, 3);
    await expect(backUpFiles(deps(), { now: NIGHT })).rejects.toThrow('copy');
    expect(await backedUp(first.id)).toBe(true);
    expect(await backedUp(second.id)).toBe(false);

    expect(await backUpFiles(deps(), { now: NIGHT })).toEqual({ ran: true, copied: 1, missing: 0, finished: true });
    expect(copyCalls()).toBe(2 + 3);
    expect(copies().has(second.key)).toBe(true);
  });

  it('skips a missing file without logging its private row or storage key, and still copies the ones behind it', async () => {
    const gone = [await kept(1, { stored: false }), await kept(2, { stored: false }), await kept(3, { stored: false })];
    const good = await kept(4);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await backUpFiles(deps(), { now: NIGHT, page: 2 })).toEqual({ ran: true, copied: 1, missing: 3, finished: true });
    expect(logged).toHaveBeenCalledWith('[media] a kept file is not in the main bucket, so it has no copy; private details omitted');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(gone[0]!.id);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(gone[0]!.key);
    expect(copies().has(good.key)).toBe(true);
    expect(await backedUp(gone[0]!.id)).toBe(false);
    logged.mockRestore();
  });

  it('never lets missing files use up a sweep: the ones behind them are reached however few it may copy', async () => {
    await kept(1, { stored: false });
    await kept(2, { stored: false });
    const good = await kept(3);
    await kept(4);
    expect(await backUpFiles(deps(), { now: NIGHT, most: 1 })).toEqual({ ran: true, copied: 1, missing: 2, finished: false });
    expect(copies().has(good.key)).toBe(true);
  });

  it('fails, and marks nothing copied, when the backup bucket does not exist', async () => {
    const file = await kept(1);
    await expect(backUpFiles({ db: handle.db, storage: storageFor('no-such-bucket') }, { now: NIGHT })).rejects.toThrow('copy');
    expect(await backedUp(file.id)).toBe(false);
    expect(await handle.db.select().from(jobRuns).where(eq(jobRuns.name, BACKUP_JOB))).toHaveLength(0);
  });

  it('does nothing, and fails nothing, without a backup bucket', async () => {
    const plain = storageFor();
    const file = await kept(1);
    expect(await backUpFiles({ db: handle.db, storage: plain }, { now: NIGHT })).toEqual({ ran: false, copied: 0, missing: 0, finished: true });
    expect(await removeOldBackups({ db: handle.db, storage: plain })).toBe(0);
    expect(await backedUp(file.id)).toBe(false);
    expect(stand.calls.filter((line) => line.includes('backup'))).toEqual([]);
    // A deleted file's row goes as soon as the file does: there is no copy to wait for.
    await handle.db.insert(storageDeletions).values({ storageKey: file.key, createdAt: dueNow });
    expect(await removeDeletedFiles({ db: handle.db, storage: plain }, 0)).toBe(1);
    expect(files().has(file.key)).toBe(false);
    expect(await handle.db.select().from(storageDeletions)).toHaveLength(0);
  });
});

describe('the copy of a deleted file', () => {
  const REMOVED = new Date('2026-03-01T22:30:00.000Z');
  const retentionMs = BACKUP_KEPT_DAYS * 24 * 3_600_000;

  async function deletedWithCopy(): Promise<string> {
    const file = await kept(1);
    await backUpFiles(deps(), { now: NIGHT });
    await handle.db.update(media).set({ deletedAt: sql`now()` }).where(eq(media.id, file.id));
    await handle.db.insert(storageDeletions).values({ storageKey: file.key, createdAt: dueNow });
    expect(await removeDeletedFiles(deps(), 0)).toBe(1);
    return file.key;
  }

  it('keeps the copy and records when the file left the main bucket', async () => {
    const key = await deletedWithCopy();
    expect(files().has(key)).toBe(false);
    expect(copies().has(key)).toBe(true);
    const [row] = await handle.db.select().from(storageDeletions);
    expect(row?.removedAt).not.toBeNull();
    // The file is not removed from the main bucket again at each sweep while its copy waits.
    stand.calls.length = 0;
    expect(await removeDeletedFiles(deps(), 0)).toBe(0);
    expect(stand.calls).toEqual([]);
  });

  it.each([
    ['spring forward', '2026-03-01T22:30:00.000Z'],
    ['fall back', '2026-10-25T22:30:00.000Z'],
  ])('stays for seven full days across %s', async (_transition, removedAt) => {
    const key = await deletedWithCopy();
    const removed = new Date(removedAt);
    await handle.db.update(storageDeletions).set({ removedAt: removed });
    const url = new URL(testDatabaseUrl());
    const options = url.searchParams.get('options') ?? '';
    url.searchParams.set('options', `${options} -c TimeZone=America/Los_Angeles`.trim());
    const { db, pool } = createDb(url.toString(), 1);
    try {
      const { rows } = await db.execute(sql`select current_setting('TimeZone') as timezone`);
      expect(rows[0]?.timezone).toBe('America/Los_Angeles');
      const expiresAt = removed.getTime() + retentionMs;
      expect(await removeOldBackups({ db, storage }, new Date(expiresAt - 1))).toBe(0);
      expect(copies().has(key)).toBe(true);
      expect(await removeOldBackups({ db, storage }, new Date(expiresAt))).toBe(1);
      expect(copies().has(key)).toBe(false);
      expect(await db.select().from(storageDeletions)).toHaveLength(0);
    } finally {
      await pool.end();
    }
  });

  it('by the database clock when no time is given: a copy removed today stays', async () => {
    const key = await deletedWithCopy();
    expect(await removeOldBackups(deps())).toBe(0);
    expect(copies().has(key)).toBe(true);
    await handle.db.update(storageDeletions).set({ removedAt: sql`${dueNow} - make_interval(secs => ${retentionMs / 1_000})` });
    expect(await removeOldBackups(deps())).toBe(1);
    expect(copies().has(key)).toBe(false);
  });

  it('stays written down when storage fails, logs no storage detail, and goes at the next sweep', async () => {
    const key = await deletedWithCopy();
    await handle.db.update(storageDeletions).set({ removedAt: REMOVED });
    const due = new Date(REMOVED.getTime() + retentionMs);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stand.failNext(/^DELETE \/files-backup\//, 500, 3);
    expect(await removeOldBackups(deps(), due)).toBe(0);
    expect(logged).toHaveBeenCalledWith("[media] a file's copy could not be removed and stays for the next sweep; private details omitted");
    expect(await handle.db.select().from(storageDeletions)).toHaveLength(1);
    expect(await removeOldBackups(deps(), due)).toBe(1);
    expect(copies().has(key)).toBe(false);
    logged.mockRestore();
  });
});

describe('a check of an upload against the sweep, with a backup bucket', () => {
  it('never points a file at bytes the sweep removed while the check was still writing them', async () => {
    const [row] = await handle.db.insert(media).values({ accountId, kind: 'image', receivedAt: sql`now()` }).returning();
    const id = row!.id;
    await storage.put(uploadKey(id), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).jpeg().toBuffer(), 'image/jpeg');
    // The sweep acts on the new file's "to delete" row right after the check stored it: the row stays, marked removed.
    const slow: Storage = {
      ...storage,
      put: async (...args) => {
        const etag = await storage.put(...args);
        await removeDeletedFiles(deps(), 0);
        return etag;
      },
    };
    await expect(checkUpload({ db: handle.db, storage: slow }, id)).rejects.toThrow('swept');
    const [after] = await handle.db.select().from(media).where(eq(media.id, id));
    expect(after?.uploadedAt).toBeNull();
    expect(after?.storageKey).toBeNull();
  });
});
