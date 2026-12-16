import type { NetworkRules } from '../rules-shape.js';
import { threadsCount } from '../threads/rules.ts';

/**
 * Instagram's rules, read 13 and 14 Dec 2026 from Meta's Instagram Platform pages (content publishing, the IG User
 * media and media_publish references, IG Media, resumable uploads, Unified Login). Sources and quotes:
 * docs/research/2026-12-14-media-and-networks/4-instagram.md and docs/research/2026-12-14-yt-tiktok-ig/instagram.md.
 *
 * - **A post is images or one video.** No words-only post: "Every container type … takes an image, a video … or
 *   `children`". A carousel takes images only here (a mix with videos is later).
 * - **Caption:** "Maximum 2200 characters, 30 hashtags, and 20 @ tags", on the post, never on a carousel's items. How
 *   the characters are counted is not stated: counted as Threads is (an emoji as its UTF-8 bytes, everything else per
 *   code point), never lower than any count Meta could use, until the live check shows Instagram's own.
 * - **Images:** "JPEG" only, 8 MB, an aspect ratio "within a 4:5 to 1.91:1 range" (error 2207009 outside it). Meta
 *   fetches each image from an address. Up to 10 in a carousel: the publishing guide says 20, its own error 2207028
 *   says "no more than 10"; 10 until the live check proves 20.
 * - **Reels:** "MOV or MP4", "15 mins maximum, 3 seconds minimum", "300MB maximum". Sent in Builtiz's own call to
 *   Meta's resumable upload ("available only for apps that have implemented Facebook Login for Business").
 * - **Posting:** a container, then its publish, as Threads. A lost answer is settled by the container's own status.
 * - **Posts a day:** Meta's pages say 100 and 50; Builtiz counts 50 in 24 hours until the account's own limit is read.
 */
export const INSTAGRAM_TEXT_MAX = 2_200;
export const INSTAGRAM_TAGS_MAX = 30;
export const INSTAGRAM_NAMES_MAX = 20;
/** Builtiz's own cap until the live check proves Meta's 20. */
export const INSTAGRAM_CAROUSEL_MAX = 10;
/** "Maximum 2200 characters": the caption, counted as Threads counts (see above). */
export const instagramCount = threadsCount;
/** Posts per account in any 24 hours (`content_publishing_limit`; Meta's pages say 50 and 100). */
export const INSTAGRAM_POSTS_PER_DAY = 50;
/** The shapes Instagram takes, as width over height: 4:5 tall to 1.91:1 wide. */
export const INSTAGRAM_RATIO = { min: 4 / 5, max: 1.91 } as const;

/**
 * A run of #tags as Instagram links them: `#` and letters, digits or `_`, not inside a word or a link; tags written
 * together (`#ship#build`) are a run, and each one in it counts.
 */
const HASHTAG = /(^|[^\p{L}\p{N}_&/#])((?:#+[\p{L}\p{N}_]+)+)/gu;
/** One tag inside a run: at least one letter or `_`, so `#1` is not a tag. */
const TAG = /#([\p{L}\p{N}_]*[\p{L}_][\p{L}\p{N}_]*)/gu;
/** An @name as Instagram links it: `@` and up to 30 letters, digits, `.` or `_`, not inside a word or an address. */
const MENTION = /(^|[^\p{L}\p{N}_.@/])@([A-Za-z0-9._]{1,30})/gu;
const withoutLinks = (text: string) => text.replace(/\bhttps?:\/\/[^\s<>"]+/gi, ' ');

/** The #tags in a caption, as Instagram's 30 may count them. */
export function instagramTags(text: string): number {
  // Every one counts, a repeat too: Meta's page says "30 hashtags" without saying whether a repeat counts, so Builtiz
  // never counts fewer than Instagram might and a post it takes is never refused for its tags.
  return Array.from(withoutLinks(text).matchAll(HASHTAG)).reduce((sum, run) => sum + Array.from(run[2]!.matchAll(TAG)).length, 0);
}

/** The @names in a caption, every one counted, as the hashtags. */
export function instagramNames(text: string): number {
  return Array.from(withoutLinks(text).matchAll(MENTION)).filter((found) => found[2]!.replace(/\.+$/, '') !== '').length;
}

export const INSTAGRAM_VIDEO = { maxBytes: 300_000_000, maxDurationMs: 15 * 60_000, minDurationMs: 3_000 } as const;

export const INSTAGRAM_RULES: NetworkRules = {
  name: 'Instagram',
  text: {
    max: INSTAGRAM_TEXT_MAX,
    count: instagramCount,
    countNote: { words: 'On Instagram, Builtiz counts an emoji as more than 1 character, to stay under its limit.', when: (text) => /[\p{Emoji_Presentation}\p{Regional_Indicator}⃣️]/u.test(text) },
  },
  tags: [
    { kind: 'tags', max: INSTAGRAM_TAGS_MAX, count: instagramTags },
    { kind: 'names', max: INSTAGRAM_NAMES_MAX, count: instagramNames },
  ],
  // JPEG only, 8 MB, 4:5 to 1.91:1, alt text up to 1,000. A photo of another type, wider than 1440 px or of another
  // shape is fitted on the worker and the media host the same way: a JPEG within 1440 px, with white bars to the
  // nearest shape Instagram takes (see-through parts white too). Meta fetches each from Builtiz's own address while
  // the post is being sent; nothing is kept between tries.
  images: {
    max: INSTAGRAM_CAROUSEL_MAX,
    maxBytes: 8_000_000,
    descriptionMax: 1000,
    gif: 'no',
    byAddress: true,
    fit: { maxSide: 1440, types: ['image/jpeg'], ratio: INSTAGRAM_RATIO },
  },
  video: INSTAGRAM_VIDEO,
  needsMedia: true,
  imagesOrVideo: true,
  linkPreview: 'none',
  // Instagram shows about 125 characters of a caption under the picture, then "… more".
  preview: { fold: 125 },
  check: 'exact',
  signIn: 'network-page',
  // The sign-in is a token of the person's business portfolio that does not end (Builtiz's configuration, 14 Dec
  // 2026): nothing to renew. It ends when the person removes Builtiz from the portfolio.
  renewal: 'builtiz',
  // A container is what a publish names, and stays ready for 24 hours: see `sendsUnderEarlierKey`.
  sendsUnderEarlierKey: true,
  checksBeforeSchedule: true,
  // Images and a carousel's items are waited for while the post is prepared; a Reel is processed after its upload.
  // Meta: "querying a container's status once per minute, for no more than 5 minutes". A Reel that is not ready in
  // this time is tried again with the same container.
  publishWaitSeconds: 120,
  beforeLeaving:
    'Instagram lets Builtiz post only to professional accounts (Business or Creator). Switching is free in the Instagram app: Settings, then Account type and tools. On the next page, pick your business portfolio, then your Instagram account.',
  removeAccessAt: 'https://business.facebook.com/settings/connected-apps',
  // Instagram's mark is a gradient; drawn in ink here so it shows in a dark look too.
  color: null,
  readOn: '2026-12-14',
};
