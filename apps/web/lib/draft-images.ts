/**
 * A draft's images as each network takes them, as plain code with tests (draft-images.test.ts). The rules
 * themselves are the ones the API reads (`@builtiz/connectors/rules`: `imagesByChoice`, `imageProblems`), so what
 * the screen shows as going is what Schedule accepts. This file adds the words and the fixes.
 *
 * The rules:
 * - A network gets the first images it can take, or the ones ticked for it, or none ("Post on X without images").
 * - Too many images is never a reason to leave a network out: the first ones post.
 * - A network whose image posting is not built yet is left out of a post with images, never posted with the images
 *   quietly dropped. Its fix posts the words alone there.
 * - An image with no description is never a reason: it is offered, and said once before Schedule.
 */

import { countSeen, imageProblems, imagesByChoice, RULES, type ImageProblem, type PostNetwork } from '@builtiz/connectors/rules';
import { DETAILED_NETWORKS, type AttachedMedia, type MediaChoices, type MediaKind, type Post, type SocialNetwork } from '@builtiz/contracts';

/** The part of a draft the image rules read. Missing fields read as no images and no choices. */
export interface Pictured {
  media?: readonly AttachedMedia[];
  mediaChoices?: MediaChoices;
}

const number = (value: number) => value.toLocaleString('en-US');

/** The images one network posts of the draft's, in the draft's order. */
export function imagesOn(network: PostNetwork, draft: Pictured): AttachedMedia[] {
  return imagesByChoice(network, draft.media ?? [], network === 'test' ? undefined : draft.mediaChoices?.[network]);
}

/** A delivered post's files belong to its exact account, even when two deliveries share a network. */
export function previewMedia(draft: Pictured, posts: readonly Pick<Post, 'socialAccount' | 'network' | 'media'>[], accountId: string, network: PostNetwork, editable: boolean): readonly AttachedMedia[] {
  if (editable) return imagesOn(network, draft);
  const post = posts.find(one => one.network === network && one.socialAccount?.id === accountId);
  return post ? (post.media ?? []) : imagesOn(network, draft);
}

/** What stops a network taking its images with these words: the first problem, or null. */
export function imageProblemOn(network: PostNetwork, draft: Pictured, text: string): ImageProblem | null {
  return imageProblems(network, imagesOn(network, draft), text)[0] ?? null;
}

/** A length of time in words: "12 hours", "1 second". */
function spanWords(ms: number): string {
  const [count, unit] = ms % 3_600_000 === 0 ? [ms / 3_600_000, 'hour'] : ms % 60_000 === 0 ? [ms / 60_000, 'minute'] : [Math.round(ms / 1000), 'second'];
  return `${number(count)} ${unit}${count === 1 ? '' : 's'}`;
}

/** A network's image problem as the left-out list says it. */
export function imageLeftSentence(network: PostNetwork, problem: ImageProblem): string {
  const name = RULES[network].name;
  switch (problem.kind) {
    case 'not_taken':
      return `Builtiz can't post images on ${name} yet.`;
    case 'video_not_taken':
      return `Builtiz can't post videos on ${name} yet.`;
    case 'media_needed':
      return `${name} needs a video or images.`;
    case 'images_and_video':
      return `${name} takes one video, or only images, in a post.`;
    case 'description_too_long':
      return `Image ${problem.position}'s description is ${number(problem.length - problem.max)} over for ${name}.`;
    case 'gif_not_taken':
      return `${name} doesn't take GIFs.`;
    case 'gif_not_alone':
      return `On ${name}, a GIF must be the only image.`;
    case 'shape_not_taken':
      return `Image ${problem.position} is too long and narrow for ${name}.`;
    case 'too_many':
      return `${name} takes up to ${number(problem.max)} images in a post.`;
    case 'video_needed':
      return `${name} needs a video.`;
    case 'too_many_videos':
      return `${name} takes one video in a post.`;
    case 'video_too_long':
      return `${name} takes videos up to ${spanWords(problem.maxMs)} long.`;
    case 'video_too_short':
      return `${name} takes videos at least ${spanWords(problem.minMs)} long.`;
    case 'video_too_large':
      return `${name} takes videos up to ${number(Math.floor(problem.maxBytes / 1_000_000))} MB.`;
    case 'text_too_long': {
      const over = problem.length - problem.max;
      return `${name} is ${number(over)} ${over === 1 ? 'character' : 'characters'} over with images, so this will not post there.`;
    }
  }
}

/** The few words under a network's mark for an image problem. */
export function imageTag(problem: ImageProblem): string {
  switch (problem.kind) {
    case 'not_taken':
      return 'Images';
    case 'video_not_taken':
      return 'Video';
    case 'media_needed':
      return 'No video or images';
    case 'video_needed':
      return 'No video';
    case 'video_too_long':
      return 'Too long';
    case 'video_too_short':
      return 'Too short';
    case 'video_too_large':
      return 'Too large';
    case 'description_too_long':
      return 'Too long';
    case 'text_too_long':
      return `${number(problem.length - problem.max)} over`;
    default:
      return 'Choose';
  }
}

/** One press that fixes an image problem. */
export type ImageFix = 'no_images' | 'no_video' | 'shorten' | 'choose';

export function imageFixesFor(problem: ImageProblem): ImageFix[] {
  switch (problem.kind) {
    case 'not_taken':
      return ['no_images'];
    case 'video_not_taken':
      return ['no_video'];
    // Fixed by adding one with the tools line's "Add image or video", which is always in view.
    case 'media_needed':
    // No video on the draft: nothing to choose here. Adding one is above, and leaving YouTube out is the chip's.
    case 'video_needed':
      return [];
    case 'description_too_long':
      return ['shorten'];
    case 'text_too_long':
      return ['no_images'];
    default:
      return ['choose'];
  }
}

export function imageFixWords(fix: ImageFix, network: SocialNetwork): string {
  const name = RULES[network].name;
  if (fix === 'no_images') return `Post on ${name} without images`;
  if (fix === 'no_video') return `Post on ${name} without the video`;
  if (fix === 'shorten') return 'Shorten';
  return `Choose for ${name}`;
}

/** The choices with one network set to post the words alone. */
export function withoutImages(choices: MediaChoices, network: SocialNetwork): MediaChoices {
  return { ...choices, [network]: { mode: 'none' } };
}

/** The choices with one network posting what it posts now, less the videos: its images stay, or the words alone. */
export function withoutVideos(draft: Pictured, network: SocialNetwork): MediaChoices {
  const kept = imagesOn(network, draft).filter((one) => one.kind !== 'video').map((one) => one.id);
  return { ...(draft.mediaChoices ?? {}), [network]: kept.length === 0 ? { mode: 'none' } : { mode: 'chosen', mediaIds: kept } };
}

/** The choices with one network back to the first images it can take. */
export function withFirstImages(choices: MediaChoices, network: SocialNetwork): MediaChoices {
  const next = { ...choices };
  delete next[network];
  return next;
}

/** One image ticked or unticked for a network. Unticking the last one posts the words alone there. */
export function withTick(draft: Pictured, network: SocialNetwork, mediaId: string, on: boolean): MediaChoices {
  const now = imagesOn(network, draft).map((image) => image.id);
  const ticked = on ? [...now, mediaId] : now.filter((id) => id !== mediaId);
  const ordered = (draft.media ?? []).filter((image) => ticked.includes(image.id)).map((image) => image.id);
  return { ...(draft.mediaChoices ?? {}), [network]: ordered.length === 0 ? { mode: 'none' } : { mode: 'chosen', mediaIds: ordered } };
}

/** Whether one more image can be ticked for a network: it takes images, and fewer are ticked than it takes. */
export function canTickMore(network: SocialNetwork, draft: Pictured): boolean {
  const rules = RULES[network].images;
  return !!rules && imagesOn(network, draft).length < rules.max;
}

/**
 * The chosen networks that take fewer images than the draft holds and have no choice of their own: each posts the
 * first ones, said once under the words ("Bluesky posts the first 4 images") with "Choose".
 */
export function postsFirst(networks: readonly SocialNetwork[], draft: Pictured): Array<{ network: SocialNetwork; count: number; words: string }> {
  const total = (draft.media ?? []).length;
  return networks.flatMap((network) => {
    const rules = RULES[network].images;
    if (!rules || total <= rules.max || draft.mediaChoices?.[network]) return [];
    return [{ network, count: rules.max, words: `${RULES[network].name} posts the first ${number(rules.max)} images` }];
  });
}

/**
 * The networks that need something from the person about images, so each gets a tab: it takes fewer images than
 * the draft holds, or it has a choice of its own (ticked images, or none).
 */
export function needsImageTab(network: SocialNetwork, draft: Pictured): boolean {
  const total = (draft.media ?? []).length;
  if (total === 0) return false;
  const rules = RULES[network].images;
  return !!draft.mediaChoices?.[network] || (!!rules && total > rules.max);
}

/** The longest description every network that gets this image takes; null when none of them has a limit. */
export function descriptionLimit(networks: readonly SocialNetwork[], draft: Pictured, mediaId: string): number | null {
  const limits = networks.flatMap((network) => {
    const max = RULES[network].images?.descriptionMax;
    return typeof max === 'number' && imagesOn(network, draft).some((image) => image.id === mediaId) ? [max] : [];
  });
  return limits.length > 0 ? Math.min(...limits) : null;
}

/** The count beside a description: "12 of 2,000", or "12" where no network that gets it has a limit. */
export function descriptionCount(description: string, limit: number | null): { words: string; over: boolean } {
  const length = countSeen(description);
  return limit === null ? { words: number(length), over: false } : { words: `${number(length)} of ${number(limit)}`, over: length > limit };
}

/** Before Schedule, once: how many images going out have no description. Null when all have one. */
export function undescribedLine(networks: readonly PostNetwork[], draft: Pictured): string | null {
  // Only where a description shows (Telegram shows none): an offer to add one there would do nothing.
  const going = new Set(networks.filter((network) => RULES[network].images?.descriptionMax !== null).flatMap((network) => imagesOn(network, draft).map((image) => image.id)));
  const count = (draft.media ?? []).filter((image) => going.has(image.id) && image.description.trim() === '').length;
  if (count === 0) return null;
  return count === 1 ? '1 image has no description' : `${number(count)} images have no description`;
}

/** With images, networks show no link preview: said once under the strip when the words hold a link. */
export const NO_LINK_PREVIEW = 'With images, networks show no link preview.';

/**
 * The tabs over the words once images count: the tabs the words give, plus one for each chosen network that needs
 * something about its images, in the networks' order.
 */
export function tabsWithImages<T extends string>(tabs: readonly T[], networks: readonly SocialNetwork[], draft: Pictured): Array<T | SocialNetwork> {
  const [first, ...own] = tabs;
  // A network with fields of its own (YouTube's title and the rest) always has its tab, where those fields are.
  const named = networks.filter((network) => (own as readonly string[]).includes(network) || needsImageTab(network, draft) || (DETAILED_NETWORKS as readonly string[]).includes(network));
  return first === undefined ? named : [first, ...named];
}

/** True when a post's images are not the ones its network takes from the draft now (the images, their order or a description). */
export function imagesDiffer(post: { network: PostNetwork; media?: readonly Pick<AttachedMedia, 'id' | 'description'>[] }, draft: Pictured): boolean {
  // A post read from a list carries no images: nothing to compare.
  if (post.media === undefined) return false;
  const now = imagesOn(post.network, draft);
  return now.length !== post.media.length || now.some((image, index) => image.id !== post.media![index]!.id || image.description !== post.media![index]!.description);
}

/** The images with one moved to another place (0 is first). The same list when it cannot move there. */
export function movedImage<T extends { id: string }>(media: readonly T[], id: string, to: number): T[] {
  const from = media.findIndex((image) => image.id === id);
  if (from < 0 || to < 0 || to >= media.length || to === from) return [...media];
  const next = media.filter((image) => image.id !== id);
  next.splice(to, 0, media[from]!);
  return next;
}

/** The images with one put back where it was (Undo of a remove). */
export function withImageAt<T extends { id: string }>(media: readonly T[], image: T, at: number): T[] {
  if (media.some((one) => one.id === image.id)) return [...media];
  const next = [...media];
  next.splice(Math.min(at, next.length), 0, image);
  return next;
}

/** A tile's name for screen readers: "Image 2 of 4, no description". */
/** "Image" or "Video": what a tile holds, as its words say it. */
const Noun = (kind: MediaKind) => (kind === 'video' ? 'Video' : 'Image');

export function tileName(place: number, total: number, description: string, kind: MediaKind = 'image'): string {
  return `${Noun(kind)} ${number(place)} of ${number(total)}, ${description.trim() === '' ? 'no description' : `described: ${description.trim()}`}`;
}

/** A tick's name in a network's tab: "Image 2, goes to Bluesky". */
export const tickName = (place: number, network: SocialNetwork, kind: MediaKind = 'image') => `${Noun(kind)} ${number(place)}, goes to ${RULES[network].name}`;
export const notOn = (network: SocialNetwork) => `Not on ${RULES[network].name}`;

/** For screen readers, one line per change of the strip. */
export const addedSaid = (name: string, place: number, total: number, kind: MediaKind = 'image') => `${name} added, ${Noun(kind).toLowerCase()} ${number(place)} of ${number(total)}`;
export const movedSaid = (from: number, to: number, total: number, kind: MediaKind = 'image') => `${Noun(kind)} ${number(from)} moved to place ${number(to)} of ${number(total)}`;
export const pickedUpSaid = (place: number, kind: MediaKind = 'image') => `${Noun(kind)} ${number(place)} picked up. Use the arrow keys to move it, Space to put it down, Escape to put it back.`;
export const putBackSaid = (place: number, kind: MediaKind = 'image') => `${Noun(kind)} ${number(place)} is back in place ${number(place)}.`;
export const removedWords = (place: number, kind: MediaKind = 'image') => `${Noun(kind)} ${number(place)} removed.`;
export const sheetTitle = (place: number, total: number, kind: MediaKind = 'image') => `${Noun(kind)} ${number(place)} of ${number(total)}`;
export const dropWords = (count: number, videos = false) =>
  videos ? (count === 1 ? 'Drop to add 1 file' : count > 1 ? `Drop to add ${number(count)} files` : 'Drop to add files') : count === 1 ? 'Drop to add 1 image' : count > 1 ? `Drop to add ${number(count)} images` : 'Drop to add images';
/** The count of the strip once it is full: "10 of 10 images". */
export const fullWords = (total: number, max: number) => (total >= max ? `${number(total)} of ${number(max)} images` : null);

/**
 * The picture a tile or a preview shows for a file: its small copy (at most 640 px), so a screen of tiles never
 * reads the stored files. An image answered without one (text kept in this browser from before small copies) shows
 * its stored file; a video without one has no picture, and the screen shows the video's own first frame.
 */
export function smallPicture(media: Pick<AttachedMedia, 'kind' | 'url' | 'smallUrl'>): string | null {
  if (media.smallUrl) return media.smallUrl;
  return media.kind === 'video' ? null : media.url;
}
