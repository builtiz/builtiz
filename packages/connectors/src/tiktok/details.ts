/**
 * What a person chooses for a TikTok post beyond the words, and the rules that keep those choices within TikTok's
 * Content Sharing Guidelines (updated 30 Nov 2026; docs/research/2026-12-14-yt-tiktok-ig/tiktok.md, section 2). Runs
 * in the browser too: the TikTok tab, the API and the connector read the same rules.
 *
 * Kept in `draft_network_details.details` and copied to `posts.network_details` at approval, with the names below
 * (docs/research/2026-12-14-editor/design.md, "Data, in plain words").
 */

/** TikTok's own values for who can see a post. */
export const TIKTOK_VISIBILITIES = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const;
export type TikTokVisibility = (typeof TIKTOK_VISIBILITIES)[number];

export interface TikTokDetails {
  /** Chosen by the person from the account's own options; never a default. */
  visibility: TikTokVisibility;
  /** Each off until the person turns it on. Duet and Stitch are a video's only. */
  allow_comments: boolean;
  allow_duet: boolean;
  allow_stitch: boolean;
  /** "Disclose this post": on needs at least one of the two. */
  disclose_your_brand: boolean;
  disclose_branded: boolean;
  /** Labels the post as made with AI (`is_aigc`). */
  made_with_ai: boolean;
  /** A photo post's title (90 UTF-16 units). Empty for a video. */
  photo_title: string;
  /** The account's nickname as shown when the person chose: the guidelines ask that it be shown. */
  nickname_seen: string;
}

/** What TikTok says of an account when asked (`creator_info/query`). */
export interface TikTokCreator {
  nickname: string;
  username: string;
  avatarUrl: string | null;
  /** A public account answers `PUBLIC_TO_EVERYONE` among them, a private one `FOLLOWER_OF_CREATOR`. */
  visibilities: TikTokVisibility[];
  commentsOff: boolean;
  duetOff: boolean;
  stitchOff: boolean;
  /** The longest video this account may post, in seconds. */
  maxVideoSeconds: number;
}

const isVisibility = (value: unknown): value is TikTokVisibility => typeof value === 'string' && (TIKTOK_VISIBILITIES as readonly string[]).includes(value);

/** TikTok's details read from what was stored, or null when they are missing or not TikTok's shape. */
export function readTikTokDetails(value: unknown): TikTokDetails | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!isVisibility(v.visibility)) return null;
  const flags = ['allow_comments', 'allow_duet', 'allow_stitch', 'disclose_your_brand', 'disclose_branded', 'made_with_ai'] as const;
  if (flags.some((flag) => typeof v[flag] !== 'boolean')) return null;
  const photoTitle = typeof v.photo_title === 'string' ? v.photo_title : '';
  if (photoTitle.length > 90) return null;
  return {
    visibility: v.visibility,
    allow_comments: v.allow_comments as boolean,
    allow_duet: v.allow_duet as boolean,
    allow_stitch: v.allow_stitch as boolean,
    disclose_your_brand: v.disclose_your_brand as boolean,
    disclose_branded: v.disclose_branded as boolean,
    made_with_ai: v.made_with_ai as boolean,
    photo_title: photoTitle,
    nickname_seen: typeof v.nickname_seen === 'string' ? v.nickname_seen : '',
  };
}

/** Whether TikTok takes the account's posts from Builtiz now: before TikTok's audit, only from a private account. */
export const isPublicAccount = (creator: Pick<TikTokCreator, 'visibilities'>): boolean => creator.visibilities.includes('PUBLIC_TO_EVERYONE');

/**
 * The choices of who can see it that Builtiz offers for this account: before TikTok's audit (`audited` false), only
 * "Only you", and none at all for a public account (TikTok refuses its posts); after it, the account's own options.
 */
export function visibilitiesOffered(creator: Pick<TikTokCreator, 'visibilities'>, audited: boolean): TikTokVisibility[] {
  if (!audited) return isPublicAccount(creator) ? [] : creator.visibilities.filter((one) => one === 'SELF_ONLY');
  return [...creator.visibilities];
}

/**
 * What stops these choices from going to TikTok as they are, read against the account as TikTok describes it now;
 * null when nothing does. Asked before Schedule and again at posting: anything that changed since the person chose
 * holds the post for them, and nothing is sent.
 */
export function tiktokChoiceProblem(
  details: TikTokDetails | null,
  creator: TikTokCreator,
  post: { kind: 'video' | 'photos'; videoMs?: number | undefined; audited: boolean },
): 'account_not_private' | 'network_choice_changed' | 'video_too_long' | null {
  if (!post.audited && isPublicAccount(creator)) return 'account_not_private';
  if (!details) return 'network_choice_changed';
  if (!visibilitiesOffered(creator, post.audited).includes(details.visibility)) return 'network_choice_changed';
  if (details.allow_comments && creator.commentsOff) return 'network_choice_changed';
  if (post.kind === 'video' && ((details.allow_duet && creator.duetOff) || (details.allow_stitch && creator.stitchOff))) return 'network_choice_changed';
  if (post.kind === 'video' && post.videoMs !== undefined && post.videoMs > creator.maxVideoSeconds * 1000) return 'video_too_long';
  // "Branded content visibility cannot be set to private."
  if (details.disclose_branded && details.visibility === 'SELF_ONLY') return 'network_choice_changed';
  return null;
}
