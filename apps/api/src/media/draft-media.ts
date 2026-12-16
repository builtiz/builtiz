import type { AttachedMedia, MediaChoice, MediaChoices, SocialNetwork } from '@builtiz/contracts';
import { draftMedia, draftMediaChoices, draftMediaNetworks, media, type Database, type TxDatabase } from '@builtiz/db';
import { and, asc, eq, isNull, notInArray, sql } from 'drizzle-orm';
import { fileUrl, lockReadyMedia, smallUrlOf } from './media.js';

/** A file's small copy address as a field of its answer, left out when it has none. */
export function withSmall(file: { id: string; kind: string; smallKey: string | null }): { smallUrl?: string } {
  const smallUrl = smallUrlOf(file);
  return smallUrl ? { smallUrl } : {};
}

/**
 * The images a draft carries and how each network takes them. Part of what posts, so every change here is made
 * inside a save of the draft, at its revision (drafts.ts). Reached only through the draft, which carries the account.
 */

type Reader = Database | TxDatabase;

/** One image a save names, and a network's choice (`null`: back to the first images the network takes). */
export type MediaChange = Array<{ id: string; description: string }>;
export type MediaChoiceChange = Partial<Record<SocialNetwork, MediaChoice | null>>;

/** Thrown inside a save to undo everything it wrote; the save answers it as a refusal in words. */
export class DraftRefused extends Error {
  /** `more` is what to do next: it goes after the caller's "Nothing was saved." */
  constructor(
    readonly reason: string,
    readonly more?: string,
  ) {
    super(reason);
  }
}

/** A draft's images, in its order. A file that was deleted is not answered. */
export async function readDraftMedia(db: Reader, draftId: string): Promise<AttachedMedia[]> {
  const rows = await db
    .select({ id: media.id, kind: media.kind, description: draftMedia.description, contentType: media.contentType, width: media.width, height: media.height, bytes: media.bytes, durationMs: media.durationMs, smallKey: media.smallKey })
    .from(draftMedia)
    .innerJoin(media, eq(media.id, draftMedia.mediaId))
    .where(and(eq(draftMedia.draftId, draftId), isNull(media.deletedAt)))
    .orderBy(asc(draftMedia.position), asc(draftMedia.id));
  return rows.map((row) => ({ id: row.id, kind: row.kind, url: fileUrl(row.id), ...withSmall(row), description: row.description, contentType: row.contentType ?? '', width: row.width ?? 0, height: row.height ?? 0, bytes: row.bytes ?? 0, ...(row.durationMs !== null ? { durationMs: row.durationMs } : {}) }));
}

/** Each network's choice, with a `chosen` one's images in the draft's order. */
export async function readMediaChoices(db: Reader, draftId: string, order: readonly string[]): Promise<MediaChoices> {
  const choices = await db.select({ network: draftMediaChoices.network, mode: draftMediaChoices.mode }).from(draftMediaChoices).where(eq(draftMediaChoices.draftId, draftId));
  if (choices.length === 0) return {};
  const ticks = await db.select({ network: draftMediaNetworks.network, mediaId: draftMediaNetworks.mediaId }).from(draftMediaNetworks).where(eq(draftMediaNetworks.draftId, draftId));
  const answer: MediaChoices = {};
  for (const choice of choices) {
    if (choice.mode === 'none') answer[choice.network] = { mode: 'none' };
    else {
      const ticked = new Set(ticks.filter((tick) => tick.network === choice.network).map((tick) => tick.mediaId));
      answer[choice.network] = { mode: 'chosen', mediaIds: order.filter((id) => ticked.has(id)) };
    }
  }
  return answer;
}

/**
 * Writes a save's images and choices. `images` replaces the draft's list (left out: unchanged); each must be one
 * of the account's ready files, locked here so a delete of it waits and then finds it in use. A row keeps its id
 * while its image stays on the draft. A choice may name only images on the draft after this save.
 */
export async function saveDraftMedia(tx: TxDatabase, accountId: string, draftId: string, images: MediaChange | undefined, choices: MediaChoiceChange | undefined): Promise<void> {
  if (images !== undefined) {
    const ids = images.map((image) => image.id);
    const found = await lockReadyMedia(tx, accountId, ids);
    if (found.length !== ids.length) throw new DraftRefused("One of these images isn't ready or was deleted.", 'Wait a few seconds, or add it again.');
    await tx.delete(draftMedia).where(and(eq(draftMedia.draftId, draftId), ids.length > 0 ? notInArray(draftMedia.mediaId, ids) : undefined));
    for (const [position, image] of images.entries()) {
      await tx
        .insert(draftMedia)
        .values({ draftId, mediaId: image.id, position, description: image.description })
        .onConflictDoUpdate({ target: [draftMedia.draftId, draftMedia.mediaId], set: { position, description: image.description } });
    }
  }
  if (choices !== undefined) {
    const onDraft = new Set((await tx.select({ mediaId: draftMedia.mediaId }).from(draftMedia).where(eq(draftMedia.draftId, draftId))).map((row) => row.mediaId));
    for (const [network, choice] of Object.entries(choices) as Array<[SocialNetwork, MediaChoice | null]>) {
      // The ticks go with their choice (the table's own rule), so each choice is written fresh.
      await tx.delete(draftMediaChoices).where(and(eq(draftMediaChoices.draftId, draftId), eq(draftMediaChoices.network, network)));
      if (choice === null || choice.mode === 'first') continue;
      await tx.insert(draftMediaChoices).values({ draftId, network, mode: choice.mode });
      if (choice.mode !== 'chosen') continue;
      const ticked = [...new Set(choice.mediaIds)];
      if (ticked.some((id) => !onDraft.has(id))) throw new DraftRefused('Choose from the images on this draft.');
      await tx.insert(draftMediaNetworks).values(ticked.map((mediaId) => ({ draftId, network, mediaId })));
    }
  }
  // A network whose every chosen image left the draft takes the first images again, as if it had never chosen.
  await tx.execute(sql`
    delete from draft_media_choices c
    where c.draft_id = ${draftId} and c.mode = 'chosen'
      and not exists (select 1 from draft_media_networks n where n.draft_id = c.draft_id and n.network = c.network)`);
}
