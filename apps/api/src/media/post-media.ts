import type { AttachedMedia, MediaChoices, PostNetwork } from '@builtiz/contracts';
import { imageProblems, imagesByChoice, RULES, type ImageProblem } from '@builtiz/connectors/rules';
import { draftMedia, draftMediaChoices, draftMediaNetworks, isPooled, media, postMedia, type Database, type TxDatabase } from '@builtiz/db';
import { and, asc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { Refusal } from '../networks/schedule-checks.js';
import { readDraftMedia, readMediaChoices, withSmall } from './draft-media.js';
import { fileUrl, lockReadyMedia } from './media.js';

/**
 * The images a post goes out with: chosen from its draft's images for the post's network, checked by the one set
 * of rules the composer uses too (packages/connectors, `imageProblems`), and copied onto the post at approval, as
 * its words are. Later changes to the draft reach the post only with Update post.
 */

type Reader = Database | TxDatabase;
type Image = Pick<AttachedMedia, 'id' | 'contentType' | 'description'> & Partial<Pick<AttachedMedia, 'width' | 'height'>>;

/** A length of time in words: "12 hours", "1 second". */
function spanWords(ms: number): string {
  const [count, unit] = ms % 3_600_000 === 0 ? [ms / 3_600_000, 'hour'] : ms % 60_000 === 0 ? [ms / 60_000, 'minute'] : [Math.round(ms / 1000), 'second'];
  return `${count.toLocaleString('en-US')} ${unit}${count === 1 ? '' : 's'}`;
}

/** Why a network cannot take these images, as a sentence and what to do. */
function sentence(network: PostNetwork, problem: ImageProblem): Required<Refusal> {
  const name = RULES[network].name;
  switch (problem.kind) {
    case 'not_taken':
      return { reason: `Builtiz can't post images on ${name} yet.`, more: `Post the words alone on ${name}, or leave it out.` };
    case 'video_not_taken':
      return { reason: `Builtiz can't post videos on ${name} yet.`, more: `Post on ${name} without the video, or leave it out.` };
    case 'media_needed':
      return { reason: `${name} needs a video or images.`, more: `Add images, or leave ${name} out.` };
    case 'images_and_video':
      return { reason: `${name} takes one video, or only images, in a post.`, more: `Choose one video or only images for ${name}.` };
    case 'too_many':
      return { reason: `${name} takes up to ${problem.max} images in a post. This one has ${problem.count}.`, more: `Choose the images for ${name}.` };
    case 'description_too_long': {
      const over = problem.length - problem.max;
      return { reason: `Image ${problem.position}'s description is ${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'} over for ${name}.`, more: 'Shorten it.' };
    }
    case 'gif_not_taken':
      return { reason: `${name} doesn't take GIFs.`, more: `Choose other images for ${name}.` };
    case 'gif_not_alone':
      return { reason: `On ${name}, a GIF must be the only image.`, more: `Choose the images for ${name}.` };
    case 'shape_not_taken':
      return { reason: `Image ${problem.position} is too long and narrow for ${name}.`, more: `${name} takes an image whose long side is at most ${problem.max} times its short side. Choose other images for ${name}.` };
    case 'video_needed':
      return { reason: `${name} needs a video.`, more: `Add a video for ${name}, or leave it out.` };
    case 'too_many_videos':
      return { reason: `${name} takes one video in a post.`, more: `Choose the video for ${name}.` };
    case 'video_too_long':
      return { reason: `${name} takes videos up to ${spanWords(problem.maxMs)} long.`, more: `Choose a shorter video for ${name}.` };
    case 'video_too_short':
      return { reason: `${name} takes videos at least ${spanWords(problem.minMs)} long.`, more: `Choose a longer video for ${name}.` };
    case 'video_too_large':
      return { reason: `${name} takes videos up to ${Math.floor(problem.maxBytes / 1_000_000).toLocaleString('en-US')} MB.`, more: `Choose a smaller video for ${name}.` };
    case 'text_too_long': {
      const over = problem.length - problem.max;
      return { reason: over === 1 ? `Cut 1 character to post this with images on ${name}.` : `Cut ${over.toLocaleString('en-US')} characters to post this with images on ${name}.`, more: `${name} takes ${problem.max.toLocaleString('en-US')} characters with images.` };
    }
  }
}

/** What stops these images, as approved, from going to a network; undefined when nothing does. */
export function refuseImages(network: PostNetwork, images: readonly Image[], text: string): Required<Refusal> | undefined {
  const [first] = imageProblems(network, images, text);
  return first ? sentence(network, first) : undefined;
}

/** The images one network gets of a draft's, by its choice: none, the ticked ones, or the first it can take. */
export function chooseImages<T extends Image>(network: PostNetwork, all: readonly T[], choices: MediaChoices): T[] {
  return imagesByChoice(network, all, network === 'test' ? undefined : choices[network]);
}

/** A draft holds a file Builtiz has not finished checking. Said before the outcome sentence, with what to do after it. */
export const FILE_NOT_READY: Required<Refusal> = { reason: "One of this post's files isn't ready yet.", more: 'Wait a few seconds, then try again.' };

/** For one draft, read once: each network's images, or why it cannot take them with these words. */
export async function imagesOfDraft(db: Reader, draftId: string): Promise<(network: PostNetwork, text: string) => { images: AttachedMedia[] } | { refusal: Required<Refusal> }> {
  const all = await readDraftMedia(db, draftId);
  const choices = all.length > 0 ? await readMediaChoices(db, draftId, all.map((image) => image.id)) : {};
  // A save puts only a checked file on a draft (`saveDraftMedia`), so this finds nothing. If a file that is still
  // uploading, being checked or refused is ever there, no network posts: never the words without it.
  const [unready] =
    all.length > 0
      ? await db
          .select({ id: media.id })
          .from(draftMedia)
          .innerJoin(media, eq(media.id, draftMedia.mediaId))
          .where(and(eq(draftMedia.draftId, draftId), isNull(media.deletedAt), or(isNull(media.uploadedAt), isNotNull(media.problem))))
          .limit(1)
      : [];
  if (unready) return () => ({ refusal: FILE_NOT_READY });
  return (network, text) => {
    const images = chooseImages(network, all, choices);
    const refusal = refuseImages(network, images, text);
    return refusal ? { refusal } : { images };
  };
}

/**
 * Writes a post's images, replacing any it had (Update post). The files are locked first, so a delete of one
 * waits and then finds it on a post. A network's saved copies of the old images go with their rows.
 */
export async function copyToPost(tx: TxDatabase, accountId: string, postId: string, images: readonly AttachedMedia[]): Promise<void> {
  await tx.delete(postMedia).where(eq(postMedia.postId, postId));
  if (images.length === 0) return;
  const found = await lockReadyMedia(tx, accountId, images.map((image) => image.id));
  if (found.length !== images.length) throw new Error('An image of the draft is gone.');
  await tx.insert(postMedia).values(images.map((image, position) => ({ postId, mediaId: image.id, position, description: image.description })));
}

/** The images of each of these posts, in order. A deleted file (a post long gone out) is left out. */
export async function readPostMedia(db: Reader, postIds: string[]): Promise<Map<string, AttachedMedia[]>> {
  const answer = new Map<string, AttachedMedia[]>();
  if (postIds.length === 0) return answer;
  const rows = await db
    .select({ postId: postMedia.postId, id: media.id, kind: media.kind, description: postMedia.description, contentType: media.contentType, width: media.width, height: media.height, bytes: media.bytes, durationMs: media.durationMs, smallKey: media.smallKey })
    .from(postMedia)
    .innerJoin(media, eq(media.id, postMedia.mediaId))
    .where(and(inArray(postMedia.postId, postIds), isNull(media.deletedAt)))
    .orderBy(asc(postMedia.position));
  for (const row of rows) {
    const list = answer.get(row.postId) ?? [];
    list.push({ id: row.id, kind: row.kind, url: fileUrl(row.id), ...withSmall(row), description: row.description, contentType: row.contentType ?? '', width: row.width ?? 0, height: row.height ?? 0, bytes: row.bytes ?? 0, ...(row.durationMs !== null ? { durationMs: row.durationMs } : {}) });
    answer.set(row.postId, list);
  }
  return answer;
}

/**
 * For many posts at once (a list page): each post's images, and whether its draft's images for its network now
 * differ from them (other images, another order, another description): the person has changes not in the post yet.
 */
export async function mediaOfPosts(db: Reader, posts: ReadonlyArray<{ id: string; draftId: string; network: PostNetwork }>): Promise<Map<string, { media: AttachedMedia[]; changed: boolean }>> {
  const answer = new Map<string, { media: AttachedMedia[]; changed: boolean }>();
  if (posts.length === 0) return answer;
  const draftIds = [...new Set(posts.map((post) => post.draftId))];
  const postImages = () => readPostMedia(db, posts.map((post) => post.id));
  const draftImages = () => db
    .select({ draftId: draftMedia.draftId, id: media.id, description: draftMedia.description, contentType: media.contentType })
    .from(draftMedia)
    .innerJoin(media, eq(media.id, draftMedia.mediaId))
    .where(and(inArray(draftMedia.draftId, draftIds), isNull(media.deletedAt)))
    .orderBy(asc(draftMedia.position), asc(draftMedia.id));
  const draftChoices = () => db.select().from(draftMediaChoices).where(inArray(draftMediaChoices.draftId, draftIds));
  const selections = () => db.select().from(draftMediaNetworks).where(inArray(draftMediaNetworks.draftId, draftIds));
  // List pages can use the pool. A review snapshot must reuse one connection in order.
  const [onPosts, onDrafts, choiceRows, ticks] = isPooled(db)
    ? await Promise.all([postImages(), draftImages(), draftChoices(), selections()])
    : [await postImages(), await draftImages(), await draftChoices(), await selections()];
  for (const post of posts) {
    const mine = onPosts.get(post.id) ?? [];
    const all = onDrafts.filter((row) => row.draftId === post.draftId).map((row) => ({ id: row.id, description: row.description, contentType: row.contentType ?? '' }));
    const choices: MediaChoices = {};
    for (const choice of choiceRows.filter((row) => row.draftId === post.draftId)) {
      choices[choice.network] = choice.mode === 'none' ? { mode: 'none' } : { mode: 'chosen', mediaIds: ticks.filter((tick) => tick.draftId === post.draftId && tick.network === choice.network).map((tick) => tick.mediaId) };
    }
    const now = chooseImages(post.network, all, choices);
    const changed = now.length !== mine.length || now.some((image, at) => image.id !== mine[at]!.id || image.description !== mine[at]!.description);
    answer.set(post.id, { media: mine, changed });
  }
  return answer;
}
