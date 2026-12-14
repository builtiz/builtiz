import type { NetworkRules } from '../rules-shape.js';

/**
 * TikTok's rules, read 13 and 14 Dec 2026 from TikTok's developer pages (Content Posting API: direct post, photo post,
 * media transfer guide, creator info, status; Content Sharing Guidelines, updated 30 Nov 2026). Sources and quotes:
 * docs/research/2026-12-14-media-and-networks/5-tiktok.md ("Closed 14 Dec").
 *
 * - **Words:** a video's words are its `title`, "2200 UTF-16 runes"; a photo post's are its `description`, 4,000, with
 *   a title of its own (90) chosen in TikTok's tab. Builtiz holds both to 2,200 for now: one count for the composer,
 *   never refused by TikTok. Counted in UTF-16 units, as TikTok counts.
 * - **Media:** one video, or a set of photos (up to 35; the draft holds 10), never words alone and never both.
 *   Both go by address (`PULL_FROM_URL`): "If video resources are already on API Clients' servers, do not use
 *   FILE_UPLOAD". Photos: JPEG or WebP, "Maximum 1080p", "Maximum of 20MB for each image". Video: "Maximum of 4GB",
 *   and no longer than the account may post (`max_video_post_duration_sec`, read at posting); Builtiz's own cap on
 *   a stored video applies first.
 * - **Posting:** the create (`init`) names the post (`publish_id`); TikTok then downloads, processes and moderates it,
 *   and its status says when it is up. TikTok takes no key against a second post, so a lost answer is the person's.
 * - **Sign-in:** TikTok's own page (Login Kit for web; "PKCE applies to desktop, iOS, and Android but not web"). The
 *   access token lasts hours and its refresh token months; each renewal answers a new refresh token.
 */
export const TIKTOK_TEXT_MAX = 2_200;
/** A photo post's title: "90 in UTF-16 runes". */
export const TIKTOK_PHOTO_TITLE_MAX = 90;
/** "up to 35 photo content URLs". */
export const TIKTOK_PHOTOS_MAX = 35;

/** TikTok counts UTF-16 units: an emoji outside the basic plane is 2. Runs in the browser too. */
export function tiktokCount(text: string): number {
  return text.length;
}

/**
 * TikTok's video, for its rules once the engine sends videos. Builtiz's own stored-video cap (1 GB, 10 minutes: the
 * video base) is below TikTok's 4 GB; TikTok's "10 minutes" is the longest any account may post, and each account's own
 * longest is read at posting.
 */
export const TIKTOK_VIDEO = { maxBytes: 1_000_000_000, maxDurationMs: 600_000, minDurationMs: 1_000 } as const;

export const TIKTOK_RULES: NetworkRules = {
  name: 'TikTok',
  text: { max: TIKTOK_TEXT_MAX, count: tiktokCount },
  // "WebP or JPEG", "Maximum 1080p", "Maximum of 20MB for each image". Whether 1080p is the longer or the shorter side
  // TikTok does not say (not checked on the live account): the longer side fits either reading.
  images: { max: TIKTOK_PHOTOS_MAX, maxBytes: 20_000_000, descriptionMax: null, gif: 'no', byAddress: true, fetchedAfterTake: true, fit: { maxSide: 1080, types: ['image/jpeg', 'image/webp'] } },
  // No `video` yet: nothing in the engine hands a post's video to a network, so a TikTok post with a video is left
  // out ("Builtiz can't post videos on TikTok yet") until it does. The connector already posts one (TIKTOK_VIDEO).
  needsMedia: true,
  imagesOrVideo: true,
  linkPreview: 'none',
  check: 'exact',
  // Every refusal TikTok names (its error codes) comes before it takes the post, and only a taken post has TikTok's
  // name to read it by: a refused try is never read for, so a retry or Schedule again is sent, not asked of the person.
  refusesBeforeWriting: true,
  signIn: 'network-page',
  renewal: 'builtiz',
  // TikTok's fields (who can see it, interactions, disclosure) belong to one account.
  onePerPost: true,
  // No `beforeLeaving`: the line that the account must be private until TikTok approves Builtiz depends on TIKTOK_AUDITED,
  // so it is said where the API's answer can say it (Connect TikTok and the TikTok tab, not built yet), never as fixed text.
  // TikTok's mark is black and white; drawn in ink so it shows in a dark look too.
  color: null,
  readOn: '2026-12-14',
};
