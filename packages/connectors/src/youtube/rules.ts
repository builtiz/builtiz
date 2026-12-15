import type { NetworkRules } from '../rules-shape.js';

/**
 * YouTube's rules, read 13 to 14 Dec 2026 from Google's YouTube Data API pages (videos resource, videos.insert,
 * resumable uploads, Required Minimum Functionality, Developer Policies) and YouTube Help
 * (`docs/research/2026-12-14-media-and-networks/6-youtube.md`, and `docs/research/2026-12-14-yt-tiktok-ig/youtube.md`).
 *
 * - **A post is one video.** The words are its description: "YouTube returns an error if the value exceeds 5000
 *   bytes" (Required Minimum Functionality), so the description is counted in UTF-8 bytes as well as characters. The
 *   video's title, who can see it and made for kids are YouTube's own choices (`details.ts`).
 * - **Neither the title nor the description may hold `<` or `>`** (videos resource, `snippet.title`, `snippet.description`).
 * - **Sending:** one resumable upload session, then the bytes in one go; a lost answer is settled by asking the same
 *   session, never by a second one. A video exists once its bytes are in.
 * - **Sign-in:** Google's page, `youtube.upload` and `youtube.readonly`; access lasts an hour and Builtiz renews it.
 */
export const YOUTUBE_DESCRIPTION_MAX_BYTES = 5000;
/** "The property value has a maximum length of 100 characters" (videos resource, `snippet.title`). */
export const YOUTUBE_TITLE_MAX = 100;
/** Builtiz's own cap on a stored video (the video base's 1 GB) is far under YouTube's 256 GB. */
export const YOUTUBE_VIDEO_MAX_BYTES = 256 * 1024 ** 3;
/** YouTube takes up to 12 hours (YouTube Help, "Upload videos longer than 15 minutes"). */
export const YOUTUBE_VIDEO_MAX_MS = 12 * 3_600_000;
/** A video is a Short when it is square or vertical and up to three minutes long (YouTube Help, 3-minute Shorts). */
export const YOUTUBE_SHORT_MAX_MS = 3 * 60_000;

/** Whether YouTube will show this video as a Short: square or vertical, three minutes or less. Said on the tab. */
export function isShort(video: { width: number; height: number; durationMs?: number | null }): boolean {
  return video.width > 0 && video.height >= video.width && (video.durationMs ?? Infinity) <= YOUTUBE_SHORT_MAX_MS;
}

export const YOUTUBE_RULES: NetworkRules = {
  name: 'YouTube',
  // 5,000 bytes is never more than 5,000 characters, so the count a person sees is the characters, with the bytes as
  // the second limit (`overLimit`).
  text: { max: YOUTUBE_DESCRIPTION_MAX_BYTES, maxBytes: YOUTUBE_DESCRIPTION_MAX_BYTES, count: 'code-points' },
  video: { maxBytes: YOUTUBE_VIDEO_MAX_BYTES, maxDurationMs: YOUTUBE_VIDEO_MAX_MS, minDurationMs: 1_000 },
  needsVideo: true,
  forbidden: { characters: ['<', '>'] },
  linkPreview: 'none',
  check: 'words',
  // A refused start or a refused send stores no video: only a try with no answer, or a lost one, is read for.
  refusesBeforeWriting: true,
  signIn: 'network-page',
  renewal: 'builtiz',
  // The channel's name, handle and picture: read again at each renewal, deleted when 30 days old or on Disconnect.
  profileDays: 30,
  // Said beside Connect while Google's check of Builtiz is not done: its "unverified app" screen comes first.
  beforeLeaving: 'Google will warn that Builtiz is not verified yet. Press Advanced, then the link that goes to Builtiz at the bottom. Builtiz reads your channel and your newest uploads only to check that a video it sent arrived.',
  // The page YouTube's Developer Policies name (III.A.2.i, III.D.2); Google sends it on to the account's own page.
  removeAccessAt: 'https://security.google.com/settings/security/permissions',
  // YouTube's red (brand resources page).
  color: '#FF0000',
  readOn: '2026-12-14',
};
