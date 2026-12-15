/**
 * What each network accepts, as data. The composer and the poster both read
 * this file, so the count a person sees is the count that is enforced. Nothing
 * here touches a server: it runs in a browser too.
 *
 * A network offers no way to read its rules, so they are written from its own
 * documentation, with the date they were read and a test per rule. Each network
 * keeps its row and its count in its own folder (`<network>/rules.ts`); this file
 * only collects them, so a network's pull request never edits it.
 *
 * The imports name `.ts` files: the web app reads this file as source (Next.js does not take `.js` for `.ts`), and
 * `rewriteRelativeImportExtensions` writes them as `.js` in the build. Type imports keep `.js`: they leave no import.
 */
import { BLUESKY_RULES } from './bluesky/rules.ts';
import { DISCORD_RULES } from './discord/rules.ts';
import { INSTAGRAM_RULES } from './instagram/rules.ts';
import { LINKEDIN_RULES } from './linkedin/rules.ts';
import { MASTODON_RULES } from './mastodon/rules.ts';
import { TELEGRAM_RULES } from './telegram/rules.ts';
import { THREADS_RULES } from './threads/rules.ts';
import { TIKTOK_RULES } from './tiktok/rules.ts';
import { X_RULES } from './x/rules.ts';
import { YOUTUBE_RULES } from './youtube/rules.ts';
import { readMarks } from './marks.ts';
import type { NetworkRules } from './rules-shape.js';

export * from './marks.ts';
export * from './mentions.ts';

export type { CountFunction, ImageRules, NetworkRules, TextCount } from './rules-shape.js';
export { X_FIRST_WEEK } from './x/rules.ts';
export { isShort, YOUTUBE_SHORT_MAX_MS, YOUTUBE_TITLE_MAX } from './youtube/rules.ts';
export * from './youtube/details.ts';
export * from './tiktok/details.ts';
export { TIKTOK_PHOTO_TITLE_MAX } from './tiktok/rules.ts';
export { INSTAGRAM_CAROUSEL_MAX, INSTAGRAM_NAMES_MAX, INSTAGRAM_POSTS_PER_DAY, INSTAGRAM_RATIO, INSTAGRAM_TAGS_MAX, INSTAGRAM_VIDEO, instagramTags, instagramNames } from './instagram/rules.ts';

/** The networks a social account can be on. `test` is Builtiz's own test network, used while no social account is connected. */
export const NETWORKS = ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'] as const;
export type Network = (typeof NETWORKS)[number];
export type PostNetwork = Network | 'test';

export const RULES: Record<PostNetwork, NetworkRules> = {
  bluesky: BLUESKY_RULES,
  linkedin: LINKEDIN_RULES,
  x: X_RULES,
  mastodon: MASTODON_RULES,
  threads: THREADS_RULES,
  telegram: TELEGRAM_RULES,
  discord: DISCORD_RULES,
  youtube: YOUTUBE_RULES,
  tiktok: TIKTOK_RULES,
  instagram: INSTAGRAM_RULES,
  // The test network keeps the limit every post had before a social account could be connected.
  test: {
    name: 'Test network',
    text: { max: 280, count: 'code-points' },
    // Small numbers on purpose, so every image rule can be met in a test and a local demo.
    images: { max: 4, maxBytes: 1_000_000, descriptionMax: 100, textMaxWithImages: 200, gif: 'alone' },
    linkPreview: 'none',
    check: 'exact',
    signIn: 'none',
    renewal: 'builtiz',
    color: null,
    readOn: '2026-11-22',
  },
};

/**
 * The white bars, in pixels, that bring a picture into the shapes a network takes (`fit.ratio`, Instagram's 4:5 to
 * 1.91:1): on the shorter sides only, so the longest side never grows, and rounded up so the result never lands past
 * the edge. None when the picture is inside them. The send pads by it, and the composer's preview shows the same.
 */
export function barsFor(width: number, height: number, ratio: { min: number; max: number } | undefined): { across: number; down: number } {
  if (!ratio || width <= 0 || height <= 0) return { across: 0, down: 0 };
  if (width / height > ratio.max) return { across: 0, down: Math.max(0, Math.ceil(width / ratio.max) - height) };
  if (width / height < ratio.min) return { across: Math.max(0, Math.ceil(height * ratio.min) - width), down: 0 };
  return { across: 0, down: 0 };
}

/**
 * The shapes a post's pictures are fitted to. One picture: the network's own range. A carousel on Instagram: every
 * picture to the first one's shape (its nearest edge when it is outside the range), since Meta cuts every item of a
 * carousel to the first one's shape. Padding to it keeps each picture whole. The send, the address Meta fetches from
 * and the composer's preview all read it.
 */
export function carouselRatio(images: ReadonlyArray<{ width: number; height: number }>, ratio: { min: number; max: number } | undefined): { min: number; max: number } | undefined {
  const first = images[0];
  if (!ratio || images.length < 2 || !first || first.width <= 0 || first.height <= 0) return ratio;
  const shape = Math.min(ratio.max, Math.max(ratio.min, first.width / first.height));
  return { min: shape, max: shape };
}

export function isNetwork(value: unknown): value is Network {
  return typeof value === 'string' && (NETWORKS as readonly string[]).includes(value);
}

let segmenter: Intl.Segmenter | undefined;

/** Characters as a person sees them: one family emoji is one. */
export function countSeen(text: string): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let total = 0;
  for (const _ of segmenter.segment(text)) total += 1;
  return total;
}

/** Code points, as the database counts them: never fewer than a person sees. */
export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

/** How many characters a text has, counted the way the network counts them. `formatted`: the person used Bold or Italic in it. */
export function countText(network: PostNetwork, text: string, formatted = false): number {
  // A network sent the words without their marks counts them without (Telegram); one that reads them, with.
  if (formatted && RULES[network].marks === 'entities') text = readMarks(text).text;
  const count = RULES[network].text.count;
  if (count === 'code-points') return countCodePoints(text);
  if (count === 'seen') return countSeen(text);
  return count(text);
}

const encoder = new TextEncoder();

/**
 * The most characters one social account takes: its own limit where the network sets one per account (a Mastodon
 * server's, X Premium's), else the network's. `textMax` is the account's, as stored at connect; null or left out
 * means the network's.
 */
export function textMaxOf(network: PostNetwork, textMax?: number | null): number {
  return textMax ?? RULES[network].text.max;
}

/** How many links past the network's most a text holds (Threads takes 5 different ones); 0 when it fits. */
export function linksOver(network: PostNetwork, text: string): number {
  const links = RULES[network].links;
  return links ? Math.max(0, links.count(text) - links.max) : 0;
}

/**
 * The first count past the network's most besides characters and links (Instagram's #tags, then its @names), with
 * how many the text holds; null when every one fits.
 */
export function tagsOver(network: PostNetwork, text: string): { kind: 'tags' | 'names'; max: number; count: number } | null {
  for (const tag of RULES[network].tags ?? []) {
    const count = tag.count(text);
    if (count > tag.max) return { kind: tag.kind, max: tag.max, count };
  }
  return null;
}

/**
 * How far a text is over the limit, in characters; 0 when it fits. `textMax`: the account's own limit, where it
 * has one. A text within the character limit but over the byte limit (long runs of joined emoji) answers at least 1.
 */
export function overLimit(network: PostNetwork, text: string, textMax?: number | null, formatted = false): number {
  const { maxBytes } = RULES[network].text;
  const over = countText(network, text, formatted) - textMaxOf(network, textMax);
  if (over > 0) return over;
  if (maxBytes !== undefined && encoder.encode(text).length > maxBytes) return 1;
  return 0;
}

/** The most images one draft carries, and the most characters Builtiz keeps of one image description: below every network's own. */
export const DRAFT_IMAGES_MAX = 10;
export const IMAGE_DESCRIPTION_MAX = 4000;
/** The types a browser may send. What is stored is always a JPEG, a PNG or a GIF (the worker converts). */
export const UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif'] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];
export const IMAGE_UPLOAD_MAX_BYTES = 25_000_000;

/** One image of a post, as the rules need it. */
export interface RuledImage {
  id: string;
  contentType: string;
  description: string;
  /** Its size in pixels, where known: read for a network that limits a photo's shape (`maxRatio`). */
  width?: number;
  height?: number;
  /** A video's size and length, where known: read against the network's `video` rules. */
  bytes?: number;
  durationMs?: number | null;
}

/**
 * The images one network gets of a draft's images, in the draft's order: the ones the person picked for it
 * (`picked`, ids), else the first ones up to the network's most. A network that takes no images yet gets none.
 */
export function imagesFor<T extends RuledImage>(network: PostNetwork, images: readonly T[], picked?: readonly string[] | null): T[] {
  const rules = RULES[network].images;
  if (!rules) return [];
  const chosen = picked && picked.length > 0 ? images.filter((image) => picked.includes(image.id)) : images;
  // A network that takes no video yet gets its images and every video, wherever the videos stand, so the check
  // leaves it out (`video_not_taken`) instead of cutting a video off past the most images it takes.
  if (!RULES[network].video && chosen.some(isVideo)) return [...chosen.filter((image) => !isVideo(image)).slice(0, rules.max), ...chosen.filter(isVideo)];
  return chosen.slice(0, rules.max);
}

const isVideo = (image: RuledImage): boolean => image.contentType.startsWith('video/');

/** How one network takes a draft's images: the first ones it can take (also when nothing is chosen), the ticked ones, or none. */
export type ImageChoice = { mode: 'first' } | { mode: 'chosen'; mediaIds: readonly string[] } | { mode: 'none' };

/**
 * The images one network gets of a draft's, by its choice. The composer and the API both call this. A network that
 * posts no images yet is given them all, so the check says so (`imageProblems`, `not_taken`): never dropped quietly.
 */
export function imagesByChoice<T extends RuledImage>(network: PostNetwork, all: readonly T[], choice?: ImageChoice | null): T[] {
  if (choice?.mode === 'none') return [];
  // A network that posts a video and no images (YouTube) gets the videos only: images are never what it posts.
  if (RULES[network].needsVideo && !RULES[network].images) return all.filter(isVideo);
  if (!RULES[network].images) return [...all];
  return imagesFor(network, all, choice?.mode === 'chosen' ? choice.mediaIds : null);
}

/** Why a network cannot take a post's images as they are. `position` counts from 1, in the post's order. */
export type ImageProblem =
  | { kind: 'not_taken' }
  /** The post holds a video, and Builtiz does not post videos on this network yet (`NetworkRules.video`). */
  | { kind: 'video_not_taken' }
  /** The network posts no words alone (`needsMedia`, TikTok), and the post has no video or images for it. */
  | { kind: 'media_needed' }
  /** The network takes images or one video, never both in a post (`imagesOrVideo`, TikTok). */
  | { kind: 'images_and_video' }
  /** A post on this network is a video (YouTube), and the post has none. */
  | { kind: 'video_needed' }
  /** More videos than the network takes in one post (YouTube: one). */
  | { kind: 'too_many_videos'; max: number }
  /** The video is longer than the network takes. */
  | { kind: 'video_too_long'; maxMs: number }
  /** The video is shorter than the network takes. */
  | { kind: 'video_too_short'; minMs: number }
  /** The video is larger than the network takes (Instagram's Reels: 300 MB). */
  | { kind: 'video_too_large'; maxBytes: number }
  | { kind: 'too_many'; max: number; count: number }
  | { kind: 'description_too_long'; position: number; max: number; length: number }
  | { kind: 'gif_not_taken'; position: number }
  | { kind: 'gif_not_alone' }
  | { kind: 'shape_not_taken'; position: number; max: number }
  | { kind: 'text_too_long'; max: number; length: number };

/**
 * What stops one network from taking these images with these words; empty when nothing does. The composer and the
 * API both call this, so what the screen allows is what Schedule accepts. `images` are the ones this network gets
 * (`imagesFor`); with none there is nothing to check.
 */
export function imageProblems(network: PostNetwork, images: readonly RuledImage[], text: string): ImageProblem[] {
  const videos = images.filter(isVideo);
  if (RULES[network].needsVideo && videos.length === 0) return [{ kind: 'video_needed' }];
  if (images.length === 0) return RULES[network].needsMedia ? [{ kind: 'media_needed' }] : [];
  // A video goes only where its network's video is built; until then it is never sent, as an image or otherwise.
  if (videos.length > 0 && !RULES[network].video) return [{ kind: 'video_not_taken' }];
  if (RULES[network].imagesOrVideo && videos.length > 0 && (videos.length < images.length || videos.length > 1)) return [{ kind: 'images_and_video' }];
  // A network that posts one video and no images (YouTube): the video's own limits.
  const video = RULES[network].video;
  if (video && RULES[network].needsVideo) {
    if (videos.length > 1) return [{ kind: 'too_many_videos', max: 1 }];
    const [one] = videos;
    if (one?.durationMs != null && one.durationMs > video.maxDurationMs) return [{ kind: 'video_too_long', maxMs: video.maxDurationMs }];
    if (one?.durationMs != null && one.durationMs < video.minDurationMs) return [{ kind: 'video_too_short', minMs: video.minDurationMs }];
    return [];
  }
  // A network that takes images or one video (Instagram's Reel): a post of one video is held to the video's limits.
  if (video && videos.length > 0) {
    if (videos.length > 1) return [{ kind: 'too_many_videos', max: 1 }];
    const [one] = videos;
    if (one?.durationMs != null && one.durationMs > video.maxDurationMs) return [{ kind: 'video_too_long', maxMs: video.maxDurationMs }];
    if (one?.durationMs != null && one.durationMs < video.minDurationMs) return [{ kind: 'video_too_short', minMs: video.minDurationMs }];
    if (one?.bytes != null && one.bytes > video.maxBytes) return [{ kind: 'video_too_large', maxBytes: video.maxBytes }];
    return [];
  }
  const rules = RULES[network].images;
  if (!rules) return [{ kind: 'not_taken' }];
  const problems: ImageProblem[] = [];
  if (images.length > rules.max) problems.push({ kind: 'too_many', max: rules.max, count: images.length });
  const gifs = images.filter((image) => image.contentType === 'image/gif').length;
  if (gifs > 0 && rules.gif === 'no') problems.push({ kind: 'gif_not_taken', position: images.findIndex((image) => image.contentType === 'image/gif') + 1 });
  if (gifs > 0 && rules.gif === 'alone' && images.length > 1) problems.push({ kind: 'gif_not_alone' });
  if (rules.maxRatio !== undefined) {
    const max = rules.maxRatio;
    const position = images.findIndex((image) => image.contentType !== 'image/gif' && image.width && image.height && Math.max(image.width, image.height) / Math.min(image.width, image.height) > max);
    if (position >= 0) problems.push({ kind: 'shape_not_taken', position: position + 1, max });
  }
  if (rules.descriptionMax !== null) {
    images.forEach((image, at) => {
      const length = countSeen(image.description);
      if (length > rules.descriptionMax!) problems.push({ kind: 'description_too_long', position: at + 1, max: rules.descriptionMax!, length });
    });
  }
  if (rules.textMaxWithImages !== undefined) {
    const length = countText(network, text);
    if (length > rules.textMaxWithImages) problems.push({ kind: 'text_too_long', max: rules.textMaxWithImages, length });
  }
  return problems;
}
