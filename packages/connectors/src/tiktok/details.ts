/**
 * What a person chooses for a TikTok post beyond the words, and the rules that keep those choices within TikTok's
 * Content Sharing Guidelines (updated 30 Nov 2026; docs/research/2026-12-14-yt-tiktok-ig/tiktok.md, section 2). Runs
 * in the browser too: the TikTok tab, the API and the connector read the same rules.
 *
 * Kept in `draft_network_details.details` and copied to `posts.network_details` at approval, with the names below
 * (docs/research/2026-12-14-editor/design.md, "Data, in plain words").
 */
import { TIKTOK_PHOTO_TITLE_MAX } from './rules.ts';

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


/**
 * TikTok's choices as the draft holds them while the person is still choosing, in the names the composer and the API
 * use; any field may be missing. `tiktokDetailsToSend` turns them into the post's names above.
 */
export interface TikTokDetailsDraft {
  visibility?: TikTokVisibility;
  allowComments?: boolean;
  allowDuet?: boolean;
  allowStitch?: boolean;
  discloseYourBrand?: boolean;
  discloseBranded?: boolean;
  madeWithAi?: boolean;
  photoTitle?: string;
  nicknameSeen?: string;
  /** Disclose this post is switched on: then Your brand or Branded content must be ticked. */
  disclose?: boolean;
  /** The TikTok accounts (social account ids) the tab read these choices for: the post goes only to those. */
  seenFor?: string[];
}

/** Why TikTok's choices cannot go as they are, before the account is asked. Each has one sentence a person sees. */
export type TikTokDetailsProblem = 'visibility_missing' | 'disclosure_unticked' | 'branded_only_you' | 'photo_title_too_long' | 'other_account';

const FLAGS = ['allowComments', 'allowDuet', 'allowStitch', 'discloseYourBrand', 'discloseBranded', 'madeWithAi', 'disclose'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The most TikTok accounts one post's choices are read for. */
export const TIKTOK_SEEN_FOR_MAX = 20;

/**
 * Reads what a client sent as TikTok's choices, keeping only known fields of the right type: anything else is left
 * out, never stored. Null when the value is not an object.
 */
export function readTikTokDraft(value: unknown): TikTokDetailsDraft | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: TikTokDetailsDraft = {};
  if (isVisibility(input.visibility)) out.visibility = input.visibility;
  for (const flag of FLAGS) if (typeof input[flag] === 'boolean') out[flag] = input[flag];
  if (typeof input.photoTitle === 'string') out.photoTitle = input.photoTitle.slice(0, 1_000);
  if (typeof input.nicknameSeen === 'string') out.nicknameSeen = input.nicknameSeen.slice(0, 200);
  if (Array.isArray(input.seenFor)) out.seenFor = input.seenFor.filter((one): one is string => typeof one === 'string' && UUID.test(one)).map((one) => one.toLowerCase()).slice(0, TIKTOK_SEEN_FOR_MAX);
  return out;
}

/**
 * The first thing that stops these choices from going to TikTok, read without asking TikTok; null when they can go.
 * `accounts`: the TikTok accounts (social account ids) the post goes to, each of which the tab must have read the
 * choices for. What an account allows today is checked against it in the tab and again at posting
 * (`tiktokChoiceProblem`).
 */
export function tiktokDetailsProblem(details: TikTokDetailsDraft | null | undefined, accounts: readonly string[] = []): TikTokDetailsProblem | null {
  if (!details?.visibility || !isVisibility(details.visibility)) return 'visibility_missing';
  if (details.disclose && !details.discloseYourBrand && !details.discloseBranded) return 'disclosure_unticked';
  // "Branded content visibility cannot be set to private."
  if (details.discloseBranded && details.visibility === 'SELF_ONLY') return 'branded_only_you';
  if ((details.photoTitle ?? '').length > TIKTOK_PHOTO_TITLE_MAX) return 'photo_title_too_long';
  if (accounts.some((one) => !(details.seenFor ?? []).includes(one.toLowerCase()))) return 'other_account';
  return null;
}

/** The sentence for a problem, and what to do (`docs/ui-copy.md`). */
export function tiktokDetailsSentence(problem: TikTokDetailsProblem): { reason: string; more: string } {
  switch (problem) {
    case 'visibility_missing':
      return { reason: 'Choose who can see it on TikTok.', more: "Choose it in TikTok's tab, then schedule the post." };
    case 'disclosure_unticked':
      return { reason: 'Tick Your brand or Branded content to disclose this post.', more: 'Or turn Disclose this post off.' };
    case 'branded_only_you':
      return { reason: "TikTok doesn't allow branded content that only you can see.", more: 'Choose who else can see it, or untick Branded content.' };
    case 'photo_title_too_long':
      return { reason: `TikTok takes a photo title of up to ${TIKTOK_PHOTO_TITLE_MAX} characters.`, more: 'Shorten the title.' };
    case 'other_account':
      return { reason: "TikTok's choices were made for another TikTok account.", more: "Open TikTok's tab to check them for this account, then schedule the post." };
  }
}

/** Choices that can go (`tiktokDetailsProblem` is null), in the post's names; null when they cannot. */
export function tiktokDetailsToSend(value: unknown): TikTokDetails | null {
  const details = readTikTokDraft(value);
  if (!details || tiktokDetailsProblem(details) !== null) return null;
  return {
    visibility: details.visibility!,
    allow_comments: details.allowComments === true,
    allow_duet: details.allowDuet === true,
    allow_stitch: details.allowStitch === true,
    disclose_your_brand: details.discloseYourBrand === true,
    disclose_branded: details.discloseBranded === true,
    made_with_ai: details.madeWithAi === true,
    photo_title: details.photoTitle ?? '',
    nickname_seen: details.nicknameSeen ?? '',
  };
}

/**
 * The pages TikTok's declaration links to, as its Content Sharing Guidelines write them (updated 30 Nov 2026, read
 * raw 15 Dec): "By posting, you agree to TikTok's [Music Usage Confirmation](…)".
 */
export const TIKTOK_MUSIC_USAGE_URL = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
export const TIKTOK_BRANDED_POLICY_URL = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

/** TikTok's declaration, in its own words, shown before the button that sends while TikTok is chosen. */
export function tiktokConsentLine(branded: boolean): string {
  return branded ? "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation." : "By posting, you agree to TikTok's Music Usage Confirmation.";
}
