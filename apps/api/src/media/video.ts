import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VIDEO_MAX_DURATION_MS, VIDEO_MIN_DURATION_MS, VIDEO_UPLOAD_MAX_BYTES, type MediaProblem } from '@builtiz/contracts';
import { inTransaction, media, storageDeletions, type Database } from '@builtiz/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { oneAtATime, smallCopy } from './convert.js';
import { fitsInAccount, newSmallKey, refuse, uploadKey } from './media.js';
import { FILE_CALL_MS, ObjectTooLarge, type Storage } from './storage.js';
import { VideoRefused, type ConvertedVideo, type VideoConverter, type VideoFacts } from './video-facts.js';

/**
 * A person's video, from upload to the one file Builtiz stores (the video base,
 * docs/research/2026-12-14-media-and-networks/7-video-base.md): the worker reads the upload to a local file, reads
 * its facts, refuses it in words or converts it to one MP4 (H.264 and AAC, at most 1,920 px on its longest side,
 * everything that is not the picture and the sound removed, the place it was filmed included), stores that, and
 * removes the upload. The original is not kept.
 */

export { VideoRefused, type VideoConverter, type VideoFacts } from './video-facts.js';

export interface VideoDeps {
  db: Database;
  storage: Storage;
  converter: VideoConverter;
}

/** Why a video's facts refuse it, or null when they do not. */
export function videoRefusal(facts: VideoFacts | null): MediaProblem | null {
  if (!facts || !(facts.width > 0) || !(facts.height > 0) || !Number.isFinite(facts.durationMs)) return 'not_a_video';
  if (facts.durationMs > VIDEO_MAX_DURATION_MS) return 'video_too_long';
  if (facts.durationMs < VIDEO_MIN_DURATION_MS) return 'video_too_short';
  return null;
}

/**
 * The worker's job for one video. Safe to run twice: a file already checked, refused or deleted is left alone. A
 * storage fault or a failed conversion throws, so the queue tries again; nothing is half done, because the row
 * points at the stored file only once it is there, and its key is written down "to delete" before it exists.
 */
export async function checkVideo({ db, storage, converter }: VideoDeps, id: string, signal?: AbortSignal): Promise<void> {
  const [row] = await db.select().from(media).where(eq(media.id, id));
  if (!row || row.kind !== 'video' || row.deletedAt || row.uploadedAt || row.problem || !row.receivedAt) return;
  // The 4 hours a video may take count from its first run, not from its time waiting in the queue.
  if (!row.convertStartedAt) await db.update(media).set({ convertStartedAt: sql`now()` }).where(and(eq(media.id, id), isNull(media.convertStartedAt)));
  const folder = await mkdtemp(join(tmpdir(), 'builtiz-video-'));
  try {
    const input = join(folder, 'upload');
    let arrived: Awaited<ReturnType<Storage['download']>>;
    try {
      arrived = await storage.download(uploadKey(id), input, VIDEO_UPLOAD_MAX_BYTES);
    } catch (error) {
      if (error instanceof ObjectTooLarge) return refuse(db, storage, id, 'too_large');
      throw error;
    }
    if (!arrived) return refuse(db, storage, id, 'upload_missing');
    let facts: VideoFacts | null;
    let stored: ConvertedVideo;
    const output = join(folder, 'stored.mp4');
    try {
      facts = await converter.probe(input, signal);
      const refused = videoRefusal(facts);
      if (refused) return refuse(db, storage, id, refused);
      stored = await converter.convert(input, output, facts!, signal);
    } catch (error) {
      if (error instanceof VideoRefused) return refuse(db, storage, id, error.problem);
      throw error;
    }
    // What was made must still be a video Builtiz keeps (a conversion can change the length a little).
    const after = videoRefusal(stored);
    if (after) return refuse(db, storage, id, after);
    const { size } = await stat(output);
    // Deleted while it was converting (Remove, or the composer closed): nothing is written to storage.
    const [still] = await db.select({ deletedAt: media.deletedAt }).from(media).where(eq(media.id, id));
    if (!still || still.deletedAt) return;

    // The video's small copy, for tiles and previews: its first frame as a picture. A video is kept without one.
    const frame = join(folder, 'frame.jpg');
    const small = (await converter.poster(output, frame, signal, stored.syntheticVideoLead).catch(() => false)) ? await oneAtATime(async () => smallCopy(await readFile(frame))).catch(() => null) : null;
    const storageKey = `videos/${randomUUID()}.mp4`;
    const smallKey = small ? newSmallKey(small) : null;
    const keys = [storageKey, ...(smallKey ? [smallKey] : [])];
    // Not due until the write to storage has had all its time (`FILE_CALL_MS`), so the sweep never removes the key
    // before the file is there and leaves the file with nothing pointing at it.
    await db.insert(storageDeletions).values(keys.map((key) => ({ storageKey: key, createdAt: sql`now() + make_interval(secs => ${FILE_CALL_MS / 1000})` })));
    const etag = await storage.putFile(storageKey, output, 'video/mp4');
    if (small && smallKey) await storage.put(smallKey, small.bytes, small.contentType);
    const kept = await inTransaction(db, async ({ db: tx }) => {
      // The account's 5 GB counts what is kept, and several videos can be checked at once: the stored file must fit.
      if (!(await fitsInAccount(tx, row.accountId, id, size))) return 'full' as const;
      const done = await tx
        .update(media)
        .set({ contentType: 'video/mp4', bytes: size, width: stored.width, height: stored.height, durationMs: Math.round(stored.durationMs), etag, storageKey, smallKey, uploadedAt: sql`now()` })
        .where(and(eq(media.id, id), isNull(media.deletedAt), isNull(media.uploadedAt), isNull(media.problem)))
        .returning({ id: media.id });
      if (done.length === 0) return false;
      const taken = await tx
        .delete(storageDeletions)
        .where(and(inArray(storageDeletions.storageKey, keys), isNull(storageDeletions.removedAt)))
        .returning({ id: storageDeletions.id });
      if (taken.length !== keys.length) throw new Error('the stored video was swept while it was being checked');
      // A finished upload in parts cannot be written again, so its file can go now; written down in this change, so a
      // run that dies after the commit leaves no original behind.
      await tx.insert(storageDeletions).values({ storageKey: uploadKey(id) });
      return true;
    });
    if (kept !== true) {
      // Not kept (the account is full, or the file was refused or deleted meanwhile): the stored copy can go now.
      await db.update(storageDeletions).set({ createdAt: sql`now()` }).where(and(inArray(storageDeletions.storageKey, keys), isNull(storageDeletions.removedAt)));
      if (kept === 'full') return refuse(db, storage, id, 'account_full');
      return;
    }
    await storage.remove(uploadKey(id));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
