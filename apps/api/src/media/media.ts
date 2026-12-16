import { randomUUID } from 'node:crypto';
import { IMAGE_UPLOAD_MAX_BYTES, VIDEO_PART_BYTES, VIDEO_UPLOAD_CONTENT_TYPES, VIDEO_UPLOAD_MAX_BYTES, type Media, type MediaProblem, type MediaUpload, type UploadContentType, type UploadPart, type VideoUploadContentType } from '@builtiz/contracts';
import { inTransaction, media, storageDeletions, type Database, type MediaRow, type TxDatabase } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { convertImage, IMAGE_MAX_BYTES, oneAtATime, smallCopy, type SmallCopy, type StoredContentType } from './convert.js';
import { ObjectTooLarge, type Storage } from './storage.js';

/**
 * A person's uploaded files: the upload address, the check that turns an upload into the one file Builtiz stores,
 * and deleting. A file is deleted only by a conditional change that finds nothing using it, under the file's row
 * lock, so a delete and a draft or post taking the file never both win (docs/architecture.md, "Images").
 */

type Reader = Database | TxDatabase;

/** How long the browser has to send the file to the address it was given. */
export const UPLOAD_SECONDS = 15 * 60;
/** A video is larger, and a phone's connection slower: its parts' addresses last 6 hours, inside the 23 hours the sweep allows. */
export const VIDEO_UPLOAD_SECONDS = 6 * 3600;
/**
 * An upload never finished, or never checked, is written down to go after this long. 23, not 24: its file then goes
 * at the first sweep (every 5 minutes) after `DELETION_WAIT_MINUTES`, so it is gone within the day the privacy page promises.
 */
export const UNFINISHED_HOURS = 23;
/** A ready file nothing has used for this long is removed (Register 13 Dec 2026, 14). */
export const UNUSED_DAYS = 30;
/**
 * How long a stored file's deletion waits before the sweep acts on it. The check of an upload writes down its new
 * file's key as "to delete" before storing it, and takes that back once the row points at the file: a check that
 * died in between leaves no file behind. The wait keeps the sweep away from a check still at work.
 */
export const DELETION_WAIT_MINUTES = 15;
/** After this long since its first run, a video is refused: longer than all of the video queue's tries together. */
export const VIDEO_GIVE_UP_HOURS = 4;
/** How many files one sweep deletes or removes at most; the next sweep takes the rest. */
const SWEEP_BATCH = 200;

/** Where the browser sends a file, before it is checked. */
export const uploadKey = (id: string): string => `uploads/${id}`;
/**
 * The upload's own file, written down to remove once its address has run out (`UPLOAD_SECONDS`): until then a PUT
 * to the address writes it again, after it was checked, refused or deleted. Removing it now as well is still right.
 */
const uploadToRemove = (id: string) => ({
  storageKey: uploadKey(id),
  // The address was made with the row: it runs out `UPLOAD_SECONDS` after that, and the file goes from then on.
  createdAt: sql`greatest(now(), (select ${media.createdAt} from ${media} where ${media.id} = ${id}) + make_interval(secs => ${UPLOAD_SECONDS}))`,
});
/** The API's own address for a stored file, answered only to its signed-in owner. */
export const fileUrl = (id: string): string => `/api/media/${id}/file`;
/**
 * The API's address for a file's small copy (at most 640 px), answered only to its signed-in owner: what a tile, a
 * list or a preview shows. It answers for every ready image (one stored before small copies existed gets its stored
 * file there), and for a video whose first frame was kept.
 */
export const smallFileUrl = (id: string): string => `/api/media/${id}/small`;
/** A file's small copy address, or undefined when it has none to show: a video without a kept first frame. */
export const smallUrlOf = (file: { id: string; kind: string; smallKey: string | null }): string | undefined => (file.kind === 'video' && !file.smallKey ? undefined : smallFileUrl(file.id));

/** Where a small copy is stored: a key of its own, never derived from the file's. */
export const newSmallKey = (small: Pick<SmallCopy, 'contentType'>): string => `small/${randomUUID()}.${small.contentType === 'image/png' ? 'png' : 'jpg'}`;

const EXTENSION: Record<StoredContentType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

const ownMedia = (accountId: string, id: string) => and(eq(media.id, id), eq(media.accountId, accountId), isNull(media.deletedAt));

export function toMedia(row: MediaRow): Media {
  const ready = row.uploadedAt !== null && row.problem === null;
  return {
    id: row.id,
    kind: row.kind,
    state: row.problem ? 'refused' : row.uploadedAt ? 'ready' : row.receivedAt ? 'checking' : 'uploading',
    problem: (row.problem as MediaProblem | null) ?? null,
    url: ready ? fileUrl(row.id) : null,
    smallUrl: ready ? (smallUrlOf(row) ?? null) : null,
    contentType: ready ? row.contentType : null,
    width: ready ? row.width : null,
    height: ready ? row.height : null,
    bytes: ready ? row.bytes : null,
    ...(row.kind === 'video' ? { durationMs: ready ? row.durationMs : null } : {}),
  };
}

export const isVideoType = (contentType: string): contentType is VideoUploadContentType => (VIDEO_UPLOAD_CONTENT_TYPES as readonly string[]).includes(contentType);

/** The parts of a video of `bytes` bytes: each `partBytes` long but the last (R2 asks for parts of one size). */
export function partsOf(bytes: number, partBytes = VIDEO_PART_BYTES): Array<{ number: number; start: number; bytes: number }> {
  const count = Math.max(1, Math.ceil(bytes / partBytes));
  return Array.from({ length: count }, (_, index) => ({ number: index + 1, start: index * partBytes, bytes: Math.min(partBytes, bytes - index * partBytes) }));
}

export async function readMedia(db: Reader, accountId: string, id: string): Promise<Media | undefined> {
  const [row] = await db.select().from(media).where(ownMedia(accountId, id));
  return row ? toMedia(row) : undefined;
}

/** How many uploads one account can have open (started, not yet checked) at once. */
export const OPEN_UPLOADS_MAX = 40;
/** And how many of them videos: each can be 1 GB, and storage holds an open upload until the sweep. */
export const OPEN_VIDEOS_MAX = 3;

/**
 * Whether a file of `bytes` still fits in its account's 5 GB, beside the files already kept. Run in the transaction
 * that marks the file kept: the account's row is locked, so files checked at once cannot each see room.
 */
export async function fitsInAccount(tx: TxDatabase, accountId: string, id: string, bytes: number): Promise<boolean> {
  await tx.execute(sql`select 1 from accounts where id = ${accountId} for update`);
  const [kept] = await tx
    .select({ bytes: sql<string>`coalesce(sum(${media.bytes}), 0)::text` })
    .from(media)
    .where(and(eq(media.accountId, accountId), isNull(media.deletedAt), isNull(media.problem), isNotNull(media.uploadedAt), sql`${media.id} <> ${id}`));
  return Number(kept?.bytes ?? 0) + bytes <= STORED_BYTES_MAX;
}

/**
 * The most images Builtiz keeps for one account, whichever comes first: 2,000 files or 5 GB (coordinator's call, 14
 * Dec 2026; about $0.08 a month of storage at the cap, far above a solo builder's use). Counted on the account's files
 * that are not deleted and not refused (a refused file holds nothing). The bytes are those of checked files plus the
 * new one; an upload still open counts as a file, its size once it is checked.
 */
export const STORED_IMAGES_MAX = 2000;
export const STORED_BYTES_MAX = 5_000_000_000;

/**
 * Starts an upload: a row for the file, and an address the browser can PUT exactly this type and size to.
 * `too_many`: the account already has `OPEN_UPLOADS_MAX` uploads open, so nobody fills storage with files that
 * are never used; the sweep clears unfinished ones after 23 hours (`UNFINISHED_HOURS`). The account's row is locked for the count, so
 * requests sent at once cannot each see room.
 */
export async function startUpload(db: Database, storage: Storage, accountId: string, contentType: UploadContentType | VideoUploadContentType, bytes: number, partBytes = VIDEO_PART_BYTES): Promise<MediaUpload | 'too_many' | 'full'> {
  const video = isVideoType(contentType);
  const row = await inTransaction(db, async ({ db: tx }) => {
    await tx.execute(sql`select 1 from accounts where id = ${accountId} for update`);
    const [counts] = await tx
      .select({
        open: sql<number>`count(*) filter (where ${media.uploadedAt} is null)::int`,
        openVideos: sql<number>`count(*) filter (where ${media.uploadedAt} is null and ${media.kind} = 'video')::int`,
        kept: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${media.bytes}), 0)::text`,
      })
      .from(media)
      .where(and(eq(media.accountId, accountId), isNull(media.deletedAt), isNull(media.problem)));
    if ((counts?.kept ?? 0) >= STORED_IMAGES_MAX || Number(counts?.bytes ?? 0) + bytes > STORED_BYTES_MAX) return 'full' as const;
    // A video deleted while uploading still holds its parts in storage until the sweep stops it: it still counts.
    const [held] = video
      ? await tx.select({ count: sql<number>`count(*)::int` }).from(media).where(and(eq(media.accountId, accountId), isNotNull(media.deletedAt), isNotNull(media.uploadId)))
      : [];
    if ((counts?.open ?? 0) >= OPEN_UPLOADS_MAX || (video && (counts?.openVideos ?? 0) + (held?.count ?? 0) >= OPEN_VIDEOS_MAX)) return undefined;
    const [created] = await tx.insert(media).values({ accountId, kind: video ? 'video' : 'image' }).returning();
    if (!created) throw new Error('Insert returned no row.');
    return created;
  });
  if (row === 'full') return 'full';
  if (!row) return 'too_many';
  if (video) {
    // The upload in parts is started after the row exists. A start storage refuses deletes the row, so it holds no
    // place among the videos uploading; an upload it did start is stopped by the sweep, as for any deleted video.
    let urls: string[];
    const parts = partsOf(bytes, partBytes);
    try {
      const uploadId = await storage.startParts(uploadKey(row.id), contentType);
      const saved = await db.update(media).set({ uploadId }).where(eq(media.id, row.id)).returning({ id: media.id });
      // The row went meanwhile (its account was deleted): nothing would ever stop this upload, so it is stopped now.
      if (saved.length === 0) {
        await storage.stopParts(uploadKey(row.id), uploadId);
        throw new Error('the file was deleted while its upload was being started');
      }
      urls = await storage.partUrls(uploadKey(row.id), uploadId, parts.map((part) => part.bytes), VIDEO_UPLOAD_SECONDS);
    } catch (error) {
      await db.update(media).set({ deletedAt: sql`now()` }).where(eq(media.id, row.id));
      throw error;
    }
    const sent: UploadPart[] = parts.map((part, index) => ({ ...part, url: urls[index]! }));
    return { media: toMedia(row), uploadUrl: null, parts: sent, contentType, expiresAt: new Date(Date.now() + VIDEO_UPLOAD_SECONDS * 1000).toISOString() };
  }
  const uploadUrl = await storage.uploadUrl(uploadKey(row.id), contentType, bytes, UPLOAD_SECONDS);
  return { media: toMedia(row), uploadUrl, contentType: contentType as UploadContentType, expiresAt: new Date(Date.now() + UPLOAD_SECONDS * 1000).toISOString() };
}

/**
 * The parts of a video upload that stopped which storage does not hold, each with a new address, so the browser
 * sends only those. `closed`: the file is not an upload in parts still open (an image, a video already sent, or
 * one storage no longer holds), and the browser starts again. The size is the browser's word, as at the start: a
 * part's address still takes only its exact bytes, and "done" reads the real size from storage.
 */
export async function partsToSend(db: Database, storage: Storage, accountId: string, id: string, bytes: number, partBytes = VIDEO_PART_BYTES): Promise<UploadPart[] | 'not_found' | 'closed'> {
  const [row] = await db.select().from(media).where(ownMedia(accountId, id));
  if (!row) return 'not_found';
  if (row.kind !== 'video' || !row.uploadId || row.receivedAt || row.uploadedAt || row.problem) return 'closed';
  const arrived = await storage.arrivedParts(uploadKey(id), row.uploadId);
  if (arrived === 'gone') return 'closed';
  const parts = partsOf(bytes, partBytes);
  const missing = parts.filter((part) => !arrived.some((have) => have.number === part.number && have.bytes === part.bytes));
  if (missing.length === 0) return [];
  // An address is signed for its part number, so every part is signed and the ones that arrived are left out.
  const urls = await storage.partUrls(uploadKey(id), row.uploadId, parts.map((part) => part.bytes), VIDEO_UPLOAD_SECONDS);
  return missing.map((part) => ({ ...part, url: urls[part.number - 1]! }));
}

export type DoneResult = { kind: 'done'; media: Media } | { kind: 'not_found' } | { kind: 'not_arrived' };

/**
 * The browser says the file is in storage. Its size is read from storage (never from the browser): a file over the
 * limit is refused and removed without being read. Otherwise the check is queued, once: saying "done" again answers
 * the file as it is.
 */
export async function uploadDone(db: Database, storage: Storage, queue: Pick<Queue, 'scheduleMediaConvert' | 'scheduleVideoConvert'>, accountId: string, id: string, parts?: number): Promise<DoneResult> {
  const [row] = await db.select().from(media).where(ownMedia(accountId, id));
  if (!row) return { kind: 'not_found' };
  if (row.receivedAt || row.uploadedAt || row.problem) return { kind: 'done', media: toMedia(row) };
  const video = row.kind === 'video';
  // A video: storage makes the file from the parts that arrived. Said twice at once, both finishes answer "done".
  if (video && row.uploadId) {
    if ((await storage.finishParts(uploadKey(id), row.uploadId, parts ?? 1)) === 'missing') return { kind: 'not_arrived' };
    await db.update(media).set({ uploadId: null }).where(and(eq(media.id, id), eq(media.uploadId, row.uploadId)));
  }
  const object = await storage.head(uploadKey(id));
  if (!object) return { kind: 'not_arrived' };
  if (object.bytes > (video ? VIDEO_UPLOAD_MAX_BYTES : IMAGE_UPLOAD_MAX_BYTES)) {
    await refuse(db, storage, id, 'too_large');
  } else {
    await inTransaction(db, async ({ db: tx, executor }) => {
      const marked = await tx
        .update(media)
        .set({ receivedAt: sql`now()` })
        .where(and(ownMedia(accountId, id), isNull(media.receivedAt), isNull(media.problem)))
        .returning({ id: media.id });
      // Said twice at once: the first one queued the check.
      if (marked.length > 0) await (video ? queue.scheduleVideoConvert(id, executor) : queue.scheduleMediaConvert(id, executor));
    });
  }
  const after = await readMedia(db, accountId, id);
  return after ? { kind: 'done', media: after } : { kind: 'not_found' };
}

/** Marks a file refused, only while it is still unchecked, and removes its upload. */
export async function refuse(db: Database, storage: Storage, id: string, problem: MediaProblem): Promise<void> {
  await db
    .update(media)
    .set({ problem, receivedAt: sql`coalesce(${media.receivedAt}, now())` })
    .where(and(eq(media.id, id), isNull(media.uploadedAt), isNull(media.problem)));
  await db.insert(storageDeletions).values(uploadToRemove(id));
  await storage.remove(uploadKey(id));
}

export interface MediaDeps {
  db: Database;
  storage: Storage;
}

/**
 * The worker's job for one upload: read it, refuse it in words or store the one converted file, then remove the
 * upload. Safe to run twice: a file already checked, refused or deleted is left alone. A storage fault throws, so
 * the queue tries again; nothing is half done, because the row points at the stored file only once it is there.
 */
export async function checkUpload({ db, storage }: MediaDeps, id: string): Promise<void> {
  const [row] = await db.select().from(media).where(eq(media.id, id));
  if (!row || row.deletedAt || row.uploadedAt || row.problem || !row.receivedAt) return;
  let upload: Awaited<ReturnType<Storage['get']>>;
  try {
    upload = await storage.get(uploadKey(id), IMAGE_UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof ObjectTooLarge) return refuse(db, storage, id, 'too_large');
    throw error;
  }
  if (!upload) return refuse(db, storage, id, 'upload_missing');
  const body = upload.body;
  const converted = await oneAtATime(() => convertImage(body));
  if (!converted.ok) return refuse(db, storage, id, converted.refusal);
  // What is stored must be readable again when a post sends it: a picture that grew past the most Builtiz reads
  // (a see-through one, kept as a PNG) is refused now, not found unreadable at its post's time.
  if (converted.bytes.length > IMAGE_MAX_BYTES) return refuse(db, storage, id, 'too_large');

  // The small copy for tiles and previews, made while the picture is at hand. A file is kept without one if it cannot be made.
  const small = await oneAtATime(() => smallCopy(converted.bytes));
  const storageKey = `images/${randomUUID()}.${EXTENSION[converted.contentType]}`;
  const smallKey = small ? newSmallKey(small) : null;
  // Written down as "to delete" before it exists: if this run dies after storing it, the sweep removes it.
  await db.insert(storageDeletions).values([{ storageKey }, ...(smallKey ? [{ storageKey: smallKey }] : [])]);
  const etag = await storage.put(storageKey, converted.bytes, converted.contentType);
  if (small && smallKey) await storage.put(smallKey, small.bytes, small.contentType);
  const kept = await inTransaction(db, async ({ db: tx }) => {
    if (!(await fitsInAccount(tx, row.accountId, id, converted.bytes.length))) return 'full' as const;
    const stored = await tx
      .update(media)
      .set({ contentType: converted.contentType, bytes: converted.bytes.length, width: converted.width, height: converted.height, etag, storageKey, smallKey, uploadedAt: sql`now()` })
      .where(and(eq(media.id, id), isNull(media.deletedAt), isNull(media.uploadedAt), isNull(media.problem)))
      .returning({ id: media.id });
    // Deleted or checked by another run meanwhile: this run's file stays "to delete".
    if (stored.length === 0) return false;
    const taken = await tx
      .delete(storageDeletions)
      .where(and(inArray(storageDeletions.storageKey, [storageKey, ...(smallKey ? [smallKey] : [])]), isNull(storageDeletions.removedAt)))
      .returning({ id: storageDeletions.id });
    // The sweep already acted on it (this run took far too long): a file may be gone, so nothing points at it.
    // With a backup bucket the sweep leaves the row, marked removed: that is the same, and never taken back.
    if (taken.length !== (smallKey ? 2 : 1)) throw new Error('the stored file was swept while it was being checked');
    // The upload goes, written down in this change: a run that dies after the commit leaves no original behind.
    await tx.insert(storageDeletions).values(uploadToRemove(id));
    return true;
  });
  if (kept === 'full') return refuse(db, storage, id, 'account_full');
  if (!kept) return;
  await storage.remove(uploadKey(id));
}

/**
 * Nothing that still needs the file points at it: no draft that is not deleted (or was deleted within a day, so
 * its Undo still brings back a whole draft), and no post that has not posted yet. Written with the tables' names by
 * hand: inside a change of `media`, Drizzle writes a column without its table (packages/db/CLAUDE.md).
 */
const notUsed = sql`not exists (
    select 1 from draft_media dm join drafts d on d.id = dm.draft_id
    where dm.media_id = media.id and (d.deleted_at is null or d.deleted_at > now() - interval '1 day')
  ) and not exists (
    select 1 from post_media pm join posts p on p.id = pm.post_id
    where pm.media_id = media.id and p.status in ('scheduled', 'on_hold', 'publishing', 'unconfirmed', 'failed')
  )`;

/** And nothing pointed at it lately: the sweep's rule, so a post that just went out keeps its picture for a while. */
const notUsedLately = sql`${notUsed} and not exists (
    select 1 from draft_media dm join drafts d on d.id = dm.draft_id
    where dm.media_id = media.id and d.deleted_at > now() - make_interval(days => ${UNUSED_DAYS})
  ) and not exists (
    select 1 from post_media pm join posts p on p.id = pm.post_id
    where pm.media_id = media.id and greatest(p.created_at, p.approved_at, coalesce(p.posted_at, p.created_at), coalesce(p.canceled_at, p.created_at)) > now() - make_interval(days => ${UNUSED_DAYS})
  )`;

/**
 * Deletes one file if `unless` finds nothing using it. The row is locked first and the change is a new statement,
 * so a save that just added the file to a draft (it locks the row too, `lockReadyMedia`) is seen: reading "unused"
 * and deleting in one statement would miss it. The stored file goes through `storage_deletions`, after the commit.
 */
async function deleteIf(tx: TxDatabase, where: ReturnType<typeof and>, unless: ReturnType<typeof sql>): Promise<'deleted' | 'not_found' | 'in_use'> {
  const [own] = await tx.select({ id: media.id }).from(media).where(where).for('update');
  if (!own) return 'not_found';
  const [gone] = await tx
    .update(media)
    .set({ deletedAt: sql`now()` })
    .where(and(eq(media.id, own.id), isNull(media.deletedAt), unless))
    .returning({ id: media.id, storageKey: media.storageKey, smallKey: media.smallKey });
  if (!gone) return 'in_use';
  await tx.insert(storageDeletions).values([{ storageKey: uploadKey(gone.id) }, uploadToRemove(gone.id), ...(gone.storageKey ? [{ storageKey: gone.storageKey }] : []), ...(gone.smallKey ? [{ storageKey: gone.smallKey }] : [])]);
  return 'deleted';
}

/** Delete, by the person: refused while a draft or a post that has not posted yet uses the file. */
export async function deleteMedia(db: Database, accountId: string, id: string): Promise<'deleted' | 'not_found' | 'in_use'> {
  return inTransaction(db, async ({ db: tx }) => deleteIf(tx, ownMedia(accountId, id), notUsed));
}

/** What keeps a file from being deleted, for the sentence that says so: the first found, in this order. */
export type InUse = 'draft' | 'deleted_draft' | 'post' | 'failed_post';

/** Why the person's file is in use (`notUsed`), read after a delete was refused. */
export async function whyInUse(db: Database, accountId: string, id: string): Promise<InUse> {
  const result = await db.execute<{ draft: boolean; deleted_draft: boolean; post: boolean }>(sql`select
    exists (select 1 from draft_media dm join drafts d on d.id = dm.draft_id where dm.media_id = ${id} and d.account_id = ${accountId} and d.deleted_at is null) as draft,
    exists (select 1 from draft_media dm join drafts d on d.id = dm.draft_id where dm.media_id = ${id} and d.account_id = ${accountId} and d.deleted_at > now() - interval '1 day') as deleted_draft,
    exists (select 1 from post_media pm join posts p on p.id = pm.post_id where pm.media_id = ${id} and p.account_id = ${accountId} and p.status in ('scheduled', 'on_hold', 'publishing', 'unconfirmed')) as post`);
  const row = result.rows[0];
  if (row?.draft) return 'draft';
  if (row?.deleted_draft) return 'deleted_draft';
  if (row?.post) return 'post';
  return 'failed_post';
}

/**
 * Locks the account's ready files with these ids, for a draft or post about to point at them, and answers the ones
 * it found. A delete of one of them waits for this transaction, then sees what it wrote; one deleted first is not
 * answered here.
 */
export async function lockReadyMedia(tx: TxDatabase, accountId: string, ids: string[]): Promise<MediaRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(media)
    .where(and(eq(media.accountId, accountId), sql`${media.id} in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`, isNull(media.deletedAt), isNotNull(media.uploadedAt), isNull(media.problem)))
    .orderBy(asc(media.id))
    .for('share');
}

/**
 * The sweep's part for files: uploads never finished or never checked after 23 hours, and ready files nothing has
 * used for 30 days. Each goes by the same locked, conditional delete as a person's own.
 */
export async function sweepMedia({ db, storage }: MediaDeps): Promise<{ unfinished: number; unused: number }> {
  // A video the worker could not get ready in all its tries (3 runs of at most an hour, with waits between), counted
  // from its first run, is refused, so its tile says so instead of "getting it ready" until the row is deleted 23 hours after it was made.
  const stuck = await db
    .select({ id: media.id })
    .from(media)
    .where(and(eq(media.kind, 'video'), isNull(media.uploadedAt), isNull(media.deletedAt), isNull(media.problem), lt(media.convertStartedAt, sql`now() - make_interval(hours => ${VIDEO_GIVE_UP_HOURS})`)))
    .limit(SWEEP_BATCH);
  for (const { id } of stuck) await refuse(db, storage, id, 'video_too_slow');
  const stale = await db
    .select({ id: media.id })
    .from(media)
    .where(and(isNull(media.uploadedAt), isNull(media.deletedAt), lt(media.createdAt, sql`now() - make_interval(hours => ${UNFINISHED_HOURS})`)))
    .orderBy(asc(media.createdAt))
    .limit(SWEEP_BATCH);
  let unfinished = 0;
  for (const { id } of stale) {
    const result = await inTransaction(db, async ({ db: tx }) => deleteIf(tx, and(eq(media.id, id), isNull(media.deletedAt), isNull(media.uploadedAt)), sql`true`));
    if (result === 'deleted') unfinished += 1;
  }
  const old = await db
    .select({ id: media.id })
    .from(media)
    .where(and(isNotNull(media.uploadedAt), isNull(media.deletedAt), lt(media.uploadedAt, sql`now() - make_interval(days => ${UNUSED_DAYS})`), notUsedLately))
    .orderBy(asc(media.uploadedAt))
    .limit(SWEEP_BATCH);
  let unused = 0;
  for (const { id } of old) {
    const result = await inTransaction(db, async ({ db: tx }) => deleteIf(tx, and(eq(media.id, id), isNull(media.deletedAt)), notUsedLately));
    if (result === 'deleted') unused += 1;
  }
  await stopOpenParts({ db, storage });
  return { unfinished, unused };
}

/**
 * Video uploads in parts whose file was deleted (by the person, or by the sweep 23 hours after it was started) are
 * stopped in storage, so their parts are not kept. One storage could not stop stays for the next sweep; storage
 * itself also drops unfinished uploads after a while (R2: 7 days).
 */
async function stopOpenParts({ db, storage }: MediaDeps): Promise<void> {
  const open = await db
    .select({ id: media.id, uploadId: media.uploadId })
    .from(media)
    .where(and(isNotNull(media.deletedAt), isNotNull(media.uploadId)))
    .limit(SWEEP_BATCH);
  for (const row of open) {
    try {
      await storage.stopParts(uploadKey(row.id), row.uploadId!);
    } catch (error) {
      console.error(`[media] an unfinished video upload could not be stopped and stays for the next sweep: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
      continue;
    }
    await db.update(media).set({ uploadId: null }).where(and(eq(media.id, row.id), eq(media.uploadId, row.uploadId!)));
  }
}

/**
 * Removes from storage the files written down as "to delete" at least `waitMinutes` ago, and forgets each once it
 * is gone. A file storage could not remove stays written down for the next sweep. Answers how many were removed.
 * With a backup bucket the row is not forgotten but marked removed (`removed_at`, by the database's clock): the
 * file's copy stays 7 days more, and `removeOldBackups` (backup.ts) removes it and the row then.
 */
export async function removeDeletedFiles({ db, storage }: MediaDeps, waitMinutes = DELETION_WAIT_MINUTES): Promise<number> {
  const due = await db
    .select()
    .from(storageDeletions)
    .where(and(isNull(storageDeletions.removedAt), sql`${storageDeletions.createdAt} <= now() - make_interval(mins => ${waitMinutes})`))
    .orderBy(asc(storageDeletions.createdAt))
    .limit(SWEEP_BATCH);
  let removed = 0;
  for (const row of due) {
    try {
      await storage.remove(row.storageKey);
    } catch (error) {
      console.error(`[media] a stored file could not be removed and stays for the next sweep: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`);
      continue;
    }
    if (storage.config.backupBucket) await db.update(storageDeletions).set({ removedAt: sql`now()` }).where(eq(storageDeletions.id, row.id));
    else await db.delete(storageDeletions).where(eq(storageDeletions.id, row.id));
    removed += 1;
  }
  return removed;
}
