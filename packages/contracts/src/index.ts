/**
 * What the API and the web app say to each other, written once. The API
 * answers in these shapes and the web app reads them, so the two cannot drift
 * apart. No code here touches a database or a browser.
 */

/** X account labels in an assistant are owned by Builtiz, independent of provider names and handles. */
export function xAccountLabel(id: string | null | undefined): string {
  return id ? `X account · ${id.toLowerCase().slice(0, 8)}` : 'X account';
}

export const REVIEW_ACCESS_LABELS = {
  assistant: 'Manage assistant access',
  social: 'Reconnect account',
} as const;

export type ReviewAccessKind = keyof typeof REVIEW_ACCESS_LABELS;

export interface ReviewAccessAction {
  kind: ReviewAccessKind;
  link: string;
}

export function reviewAccessPath(kind: ReviewAccessKind, assistantId: string, socialAccountId: string): string {
  const account = encodeURIComponent(socialAccountId);
  return kind === 'assistant'
    ? `/settings?assistant=${encodeURIComponent(assistantId)}&account=${account}#ai-assistants`
    : `/social-accounts?access=${account}`;
}

/** The longest title and text a draft can hold. */
export const DRAFT_TITLE_MAX = 120;
export const DRAFT_TEXT_MAX = 10_000;

/** A draft as the API answers it: its own shape, never a table row. */
export interface Draft {
  id: string;
  title: string;
  /** The shared words: what every chosen network posts unless it has a version of its own in `versions`. */
  text: string;
  /** A network's own words, only for networks that have them (a version, in the glossary's sense). Saved with `text`, at the same revision. */
  versions: DraftVersions;
  /**
   * The person used Bold or Italic in the shared words, so `**` and `*` in them are marks: Telegram is sent them as
   * bold and italic, the Preview hides them. Set by a save that sends `formatted: true`; never unset. Missing from an
   * API older than the web app: read as false.
   */
  formatted?: boolean;
  /** The networks whose own words (`versions`) are formatted the same way. Missing: none. */
  formattedVersions?: SocialNetwork[];
  /** The social accounts the draft is set to post to, oldest choice first. Not part of the revision. */
  socialAccountIds: string[];
  /** Goes up by one on every save. A save names the revision it changes. */
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** The posts approved from this draft that are not canceled, one per social account, oldest first. Empty for a draft that is not scheduled. */
  posts: Post[];
  /** The draft's images, in order, each with its description. Part of the revision. Missing from an API older than the web app (they deploy apart): read as none. */
  media?: AttachedMedia[];
  /** How a network takes the images when it is not the default (the first ones it can take). Part of the revision. */
  mediaChoices?: MediaChoices;
  /**
   * What a network asks of a post besides its words: for YouTube the video's title, who can watch it, made for kids
   * and made with AI; for TikTok who can see it, its interactions and disclosure. Part of the revision. Missing: none chosen.
   */
  networkDetails?: NetworkDetails;
}

/** A network's own choices for a post, as the draft holds them: each field may still be unchosen. */
export interface NetworkDetails {
  youtube?: { videoTitle?: string; visibility?: 'public' | 'unlisted' | 'private'; madeForKids?: boolean; madeWithAi?: boolean };
  /** TikTok's choices (`tiktokDetailsProblem` in `@builtiz/connectors/rules` says what is still missing). */
  tiktok?: {
    visibility?: 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY';
    allowComments?: boolean;
    allowDuet?: boolean;
    allowStitch?: boolean;
    discloseYourBrand?: boolean;
    discloseBranded?: boolean;
    madeWithAi?: boolean;
    photoTitle?: string;
    nicknameSeen?: string;
    /** Disclose this post is on: Your brand or Branded content must then be ticked. */
    disclose?: boolean;
    /** The TikTok accounts (social account ids) the tab read these choices for. */
    seenFor?: string[];
  };
}

/**
 * What one social account may choose for a post now, read from its network (TikTok's `creator_info`, for TikTok's
 * tab): its nickname, the choices of who can see it Builtiz offers, the interactions the account turned off, its
 * longest video, and whether the account must turn private before TikTok takes its posts.
 */
export interface AccountChoices {
  nickname: string;
  visibilities: string[];
  commentsOff: boolean;
  duetOff: boolean;
  stitchOff: boolean;
  maxVideoSeconds: number;
  mustBePrivate: boolean;
}

export function isAccountChoices(value: unknown): value is AccountChoices {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.nickname === 'string' &&
    Array.isArray(v.visibilities) &&
    v.visibilities.every((one) => typeof one === 'string') &&
    typeof v.commentsOff === 'boolean' &&
    typeof v.duetOff === 'boolean' &&
    typeof v.stitchOff === 'boolean' &&
    typeof v.maxVideoSeconds === 'number' &&
    typeof v.mustBePrivate === 'boolean'
  );
}

/** The networks that ask for details of their own. */
export const DETAILED_NETWORKS = ['youtube', 'tiktok'] as const;

function isNetworkDetails(value: unknown): value is NetworkDetails {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([network, details]) => (DETAILED_NETWORKS as readonly string[]).includes(network) && typeof details === 'object' && details !== null && !Array.isArray(details));
}

/** The most images one draft carries, and the longest description of one. */
export const DRAFT_MEDIA_MAX = 10;
export const MEDIA_DESCRIPTION_MAX = 4000;

/** One image on a draft or a post. `url` is the API's own address for the file, answered only to its signed-in owner. */
export interface AttachedMedia {
  id: string;
  kind: MediaKind;
  url: string;
  /**
   * The API's address for the file's small copy, a picture of at most 640 px for a tile or a preview, answered only
   * to its signed-in owner. An image always has one. A video has one when its first frame was kept: without it, show
   * the video itself.
   */
  smallUrl?: string;
  /** What the image shows, for people who cannot see it (a network's "alt text"). Empty when none was written. */
  description: string;
  contentType: string;
  width: number;
  height: number;
  bytes: number;
  /** A video's length in milliseconds; absent for an image. */
  durationMs?: number;
}

/**
 * `chosen`: only these images, in the draft's order. `none`: the words alone. `first`: the first images the network
 * takes, which is what a network with no choice does; it can be sent to clear a choice, and is never answered.
 */
export type MediaChoice = { mode: 'chosen'; mediaIds: string[] } | { mode: 'none' } | { mode: 'first' };
export type MediaChoices = Partial<Record<SocialNetwork, MediaChoice>>;

export const MEDIA_KINDS = ['image', 'video'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Where an uploaded file is: the browser is still sending it, Builtiz is checking it, it can be used, or it was refused. */
export const MEDIA_STATES = ['uploading', 'checking', 'ready', 'refused'] as const;
export type MediaState = (typeof MEDIA_STATES)[number];

/** Why a file was refused. The web app has a sentence for each (docs/ui-copy.md). */
export const MEDIA_PROBLEMS = ['not_an_image', 'too_large', 'heic_too_many_pixels', 'too_many_pixels', 'upload_missing', 'not_a_video', 'video_too_long', 'video_too_short', 'video_too_slow', 'account_full'] as const;
export type MediaProblem = (typeof MEDIA_PROBLEMS)[number];

/** The types a browser may upload. What Builtiz stores is a JPEG, a PNG or a GIF. */
export const UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif'] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];
export const IMAGE_UPLOAD_MAX_BYTES = 25_000_000;

/**
 * Videos a browser may upload (the video base, docs/research/2026-12-14-media-and-networks/7-video-base.md). What is
 * stored is always one MP4 (H.264 and AAC), converted by the worker; the upload itself is removed once checked.
 */
export const VIDEO_UPLOAD_CONTENT_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export type VideoUploadContentType = (typeof VIDEO_UPLOAD_CONTENT_TYPES)[number];
/** The largest video upload Builtiz takes, and the longest and shortest video it keeps. */
export const VIDEO_UPLOAD_MAX_BYTES = 1_000_000_000;
export const VIDEO_MAX_DURATION_MS = 10 * 60_000;
export const VIDEO_MIN_DURATION_MS = 1000;
/** The size of each part of a video upload but the last (R2: all the same size, at least 5 MiB). */
export const VIDEO_PART_BYTES = 16 * 1024 * 1024;

/** One part of a video upload: where the browser PUTs exactly `bytes` bytes of the file, starting at `start`. */
export interface UploadPart {
  number: number;
  start: number;
  bytes: number;
  url: string;
}

/** One uploaded file as the API answers it. The stored file's facts are null until it is ready. */
export interface Media {
  id: string;
  kind: MediaKind;
  state: MediaState;
  problem: MediaProblem | null;
  url: string | null;
  /** The address of the file's small copy (`AttachedMedia.smallUrl`), once it is ready; null or absent when it has none. */
  smallUrl?: string | null;
  contentType: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  /** A video's length in milliseconds, once it is ready; null for an image. */
  durationMs?: number | null;
}

/**
 * The answer to starting an upload, before `expiresAt`. An image: one address (`uploadUrl`) to PUT the whole file
 * to, with exactly this content type. A video: one address per part (`parts`), each for its exact bytes; the
 * browser then says it is done, and Builtiz finishes the upload with the parts storage holds.
 */
export interface MediaUpload {
  media: Media;
  uploadUrl: string | null;
  parts?: UploadPart[];
  contentType: UploadContentType | VideoUploadContentType;
  expiresAt: string;
}

export function isAttachedMedia(value: unknown): value is AttachedMedia {
  return isRecord(value) && isText(value.id) && isOneOf(MEDIA_KINDS, value.kind) && isText(value.url) && (value.smallUrl === undefined || isText(value.smallUrl)) && isText(value.description) && isText(value.contentType) && typeof value.width === 'number' && typeof value.height === 'number' && typeof value.bytes === 'number' && (value.durationMs === undefined || typeof value.durationMs === 'number');
}

export function isMediaChoices(value: unknown): value is MediaChoices {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([network, choice]) => isOneOf(SOCIAL_NETWORKS, network) && isRecord(choice) && (choice.mode === 'none' || choice.mode === 'first' || (choice.mode === 'chosen' && Array.isArray(choice.mediaIds) && choice.mediaIds.every(isText))),
    )
  );
}

export function isMedia(value: unknown): value is Media {
  const optional = (field: unknown, type: 'string' | 'number') => field === null || typeof field === type;
  return isRecord(value) && isText(value.id) && isOneOf(MEDIA_KINDS, value.kind) && isOneOf(MEDIA_STATES, value.state) && (value.problem === null || isOneOf(MEDIA_PROBLEMS, value.problem)) && optional(value.url, 'string') && (value.smallUrl === undefined || optional(value.smallUrl, 'string')) && optional(value.contentType, 'string') && optional(value.width, 'number') && optional(value.height, 'number') && optional(value.bytes, 'number') && (value.durationMs === undefined || optional(value.durationMs, 'number'));
}

const isUploadPart = (value: unknown): value is UploadPart => isRecord(value) && typeof value.number === 'number' && typeof value.start === 'number' && typeof value.bytes === 'number' && isText(value.url);

/**
 * The parts of a video upload that stopped which are still to send (`POST /api/media/:id/parts`), each with a new
 * address. Empty when every part arrived: the browser then says the upload is done.
 */
export interface PartsToSend {
  parts: UploadPart[];
}

export function isPartsToSend(value: unknown): value is PartsToSend {
  return isRecord(value) && Array.isArray(value.parts) && value.parts.every(isUploadPart);
}

export function isMediaUpload(value: unknown): value is MediaUpload {
  return (
    isRecord(value) &&
    isMedia(value.media) &&
    (isText(value.uploadUrl) || (value.uploadUrl === null && Array.isArray(value.parts) && value.parts.length > 0 && value.parts.every(isUploadPart))) &&
    (isOneOf(UPLOAD_CONTENT_TYPES, value.contentType) || isOneOf(VIDEO_UPLOAD_CONTENT_TYPES, value.contentType)) &&
    isText(value.expiresAt)
  );
}

/** A draft's own words per network. A network missing here posts the shared words. */
export type DraftVersions = Partial<Record<SocialNetwork, string>>;

/** A chosen account Schedule or Post now left out because its network's count is full (X's daily cap, its allowance). */
export interface ScheduleLeftOut {
  socialAccountId: string;
  /** What is full, as the check before Schedule answers it (`PlaceCheck`). */
  problem: ScheduleProblem;
  until: string | null;
  /** For a monthly count: when the full month started (the person's own month), so its words can name it. */
  from?: string;
  /** Set when the day is full at the smaller count of an account's first week on Builtiz (X: 10). */
  firstWeekPerDay?: number;
  /** `allowance_used` counted by the person's plan (billing on), not by the account's own count. */
  planCount?: boolean;
  /** `allowance_used` for a post with images (X counts one as a post with a link): `alone` with no link in its words, else `and_link`. */
  images?: 'alone' | 'and_link';
  /** Why, and what to do, for a caller with no screen: "This X account has no posts left for that day. Choose another day." */
  reason: string;
}

/**
 * The answer to Schedule and Post now: every live post of the draft after the press, oldest first, and the chosen
 * accounts left out because they were full (each stays chosen, so the draft offers it again). Empty when none was.
 */
export interface Scheduled {
  posts: Post[];
  /** This new schedule was the account’s only post history, including canceled deliveries. Omitted while uncertain. */
  firstSchedule?: boolean;
  /** Missing from an API older than the web app (they deploy apart): read as none. */
  leftOut?: ScheduleLeftOut[];
  /** As `Post.alsoChanged`: the account's other posts the plan's settle changed (Schedule again can free a place). */
  alsoChanged?: Post[];
}

/** The answer to Move to drafts for one post: the draft it came from. */
export interface MovedPostToDrafts {
  draftId: string;
  /** As `Post.alsoChanged`. */
  alsoChanged?: Post[];
}

/** The answer to Move to drafts for a whole post: what was moved back, and what had already started or posted and so stayed. */
export interface MovedToDrafts {
  draftId: string;
  /** The ids of the posts moved back to drafts. Undo restores each. */
  canceled: string[];
  /**
   * Every live post of the draft that was not moved back, as it is now: posting, checking or posted; failed, when
   * another post of the draft is posting, checking or posted (it stays in Failed), or while a send whose reply was
   * lost could still turn out posted; on hold, only in that same case.
   */
  kept: Post[];
  /** As `Post.alsoChanged`. */
  alsoChanged?: Post[];
}

/** Which account the person reviewed for a scheduled post. Only a test post has a null account. */
export interface ReviewedDestination {
  postId: string;
  socialAccountId: string | null;
}

/** The answer to Update post for a whole post: the posts that took the new words, and those left as they were. */
export interface UpdatedPosts {
  updated: Post[];
  /** Posts that had started or posted, so kept their words. */
  kept: Post[];
  /** As `Post.alsoChanged`. */
  alsoChanged?: Post[];
}

/** A draft as a row in a list. */
export interface DraftSummary {
  id: string;
  title: string;
  /** The start of the text, on one line. */
  excerpt: string;
  updatedAt: string;
}

/** One page of the list of drafts. */
export interface DraftPage {
  drafts: DraftSummary[];
  /** How many drafts the account has, whatever the search and the page. */
  total: number;
  /** Send this as `after` to read the next page. Null on the last page. */
  next: string | null;
  /** How many drafts wait in Approvals: the count beside Approvals in the menu. Missing from an API older than the web app: no count is shown. */
  approvals?: number;
}

/**
 * The longest text the short network family takes (X and Bluesky count 280 and 300; the smaller wins until
 * each network's own counting rules exist). A post longer than this is not scheduled.
 */
export const SHORT_TEXT_LIMIT = 280;

/** The earliest a post can be scheduled, from now, and the latest. */
export const SCHEDULE_EARLIEST_SECONDS = 60;
export const SCHEDULE_LATEST_DAYS = 366;
/** How long after a "Move to drafts" Undo can put the post back. */
export const UNDO_SECONDS = 30;
/** Post now: the post is posted this many seconds after the press, and Undo works until then. */
export const POST_NOW_SECONDS = 15;
/** Post now from an AI assistant waits this long, and Builtiz emails the person an Undo at once. */
export const ASSISTANT_POST_NOW_MINUTES = 5;
/** The most posts AI assistants may schedule or post in one calendar day of the account, all assistants together. */
export const ASSISTANT_POSTS_PER_DAY = 10;

/**
 * Where a post is, in the words people see (docs/ui-copy.md): Scheduled, Posting now, Posted, Checking, Failed.
 * The API answers these, never the database's own names for them.
 */
export const POST_STATES = ['scheduled', 'posting', 'posted', 'checking', 'failed', 'on_hold'] as const;
export type PostState = (typeof POST_STATES)[number];

/** A post as the API answers it: what was approved from a draft, and when it posts. */
export interface Post {
  id: string;
  /** Version of the paused post shown for review. Echo only from that review, never from a retry read. */
  restoreReview?: string;
  draftId: string;
  /** The draft's title, which only the person sees. */
  title: string;
  /** The words as approved. Edits to the draft change them only with Update post. */
  text: string;
  /** Bold or Italic was used in `text`, so its `**` and `*` are marks (`Draft.formatted`). Missing: false. */
  formatted?: boolean;
  state: PostState;
  publishAt: string;
  postedAt: string | null;
  /** Where the post goes. `test` is Builtiz's test network: the post has no social account, and nothing appears on X, LinkedIn or Bluesky. */
  network: PostNetwork;
  /** The social account the post goes to. Null on the test network. */
  socialAccount: PostSocialAccount | null;
  /** The post's address on its network, once it is posted. */
  url: string | null;
  /** Why the post failed, is on hold, or waits: one of our own codes. The web app has a sentence for each. */
  problem: PostProblem | null;
  /** True when the draft's words or images differ from the post's: the person has changes they have not approved yet. */
  changed: boolean;
  /** The name of the AI assistant that scheduled it ("Scheduled by Claude"), or null when the person did. */
  scheduledBy: string | null;
  /** The images the post goes out with, in order, as approved. Answered with one post or a draft's posts, not in lists; missing reads as none. */
  media?: AttachedMedia[];
  /**
   * Only on a post on hold because the plan did not cover it (`needs_plan`), with billing on: when the plan's month
   * that holds its time ends, so the screen can name the day the count starts again (each person's own month, 11 Dec
   * 2026). Absent otherwise, and from an API older than the web app.
   */
  planUntil?: string;
  /**
   * Only on a post the person is asked about (`checking` with `unclear`) while a failed or set-aside post of the same
   * draft on the same account still keeps an upload (YouTube), which may yet become the post: nothing new is sent
   * beside it. Read from the rows, not a recorded cause. The screen says so beside the question. Absent otherwise,
   * and from an API older than the web app.
   */
  earlierMayPost?: true;
  /** A due connected post waits for an unresolved delivery on this destination. Read-time hint, absent otherwise. */
  waitingForDelivery?: true;
  /** A later moment assigned by the late drain, when known. The worker may still have to wait; this is not a promise. */
  rescheduledFor?: string;
  /**
   * Only on the answer to a change (a new time, Undo, Move to drafts, new words), with billing on: the account's other
   * posts that the change put on hold for the plan or took off that hold (the plan covers a month's earliest posts,
   * 13 Dec 2026), each as it stands now. Absent when there are none, and from an API older than the web app. Only
   * these answers carry it: a new time, Undo, Post as planned, new words, and Move to drafts for a post or a whole
   * post. After any other change (Schedule, Approve all's Undo, an assistant's change) the lists say it when next read.
   */
  alsoChanged?: Post[];
}

/** The delivery shown to a person before they confirmed a row's Try again action. */
export interface RetryReview {
  postId: string;
  socialAccountId: string | null;
  network: PostNetwork;
  state: PostState;
  problem: PostProblem | null;
  publishAt: string;
}

/** The networks a social account can be on, and `test`, Builtiz's own test network. */
export const SOCIAL_NETWORKS = ['bluesky', 'linkedin', 'x', 'mastodon', 'threads', 'telegram', 'discord', 'youtube', 'tiktok', 'instagram'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export type PostNetwork = SocialNetwork | 'test';

/** The social account of a post, as much as a list needs to name it. */
export interface PostSocialAccount {
  id: string;
  network: SocialNetwork;
  /** The @name, without the @. Empty on a network that gives none (LinkedIn): the name stands for the account there. */
  handle: string;
  /** The name the person shows on the network. May be empty. */
  name: string;
  state: SocialAccountState;
}

/** Why a post failed, is on hold, or waits. Never a network's own text. */
export const POST_PROBLEMS = ['needs_reconnecting', 'disconnected', 'account_cannot_post', 'too_long', 'refused', 'limited', 'not_found_after_check', 'unclear', 'not_on_network', 'held_by_builtiz', 'duplicate', 'needs_plan', 'posting_paused', 'too_late', 'limited_too_late', 'network_unreachable', 'image_changed', 'image_too_large', 'images_not_taken', 'image_refused', 'network_choice_changed', 'video_too_long', 'account_not_private', 'cannot_post_now', 'video_refused', 'fetch_failed'] as const;
export type PostProblem = (typeof POST_PROBLEMS)[number];

/** Only connection holds can be given new times together. Other holds need individual review. */
export const MISSED_HOLD_PROBLEMS = ['needs_reconnecting', 'disconnected', 'account_cannot_post'] as const satisfies readonly PostProblem[];
export type MissedHold = (typeof MISSED_HOLD_PROBLEMS)[number];
export function isMissedHold(problem: unknown): problem is MissedHold {
  return MISSED_HOLD_PROBLEMS.some((value) => value === problem);
}

/** Connected: Builtiz can post. Needs reconnecting: the network no longer accepts our sign-in. Disconnected: the person disconnected it. */
export const SOCIAL_ACCOUNT_STATES = ['connected', 'needs_reconnecting', 'disconnected'] as const;
export type SocialAccountState = (typeof SOCIAL_ACCOUNT_STATES)[number];

export const SOCIAL_VERIFIED_CAPABILITIES = ['publish', 'read_profile', 'read_posts', 'upload_media'] as const;
export type SocialVerifiedCapability = (typeof SOCIAL_VERIFIED_CAPABILITIES)[number];

export const SOCIAL_POSTING_EVIDENCE = ['checked_at_connect', 'requested_at_connect', 'unavailable'] as const;

/** What the connection flow checked or requested. This is a connection summary, with no live provider probe. */
export interface SocialAccountPermissions {
  posting: (typeof SOCIAL_POSTING_EVIDENCE)[number];
  verified?: SocialVerifiedCapability[];
  verifiedAt?: string;
  /** Builtiz selected a specific chat or channel as its publishing destination. */
  destinationOnly: boolean;
}

/** A social account as the API answers it. What Builtiz holds to post as the person is never part of an answer. */
export interface SocialAccount {
  id: string;
  network: SocialNetwork;
  /**
   * The account's permanent id at the network (a Telegram chat's id), so a connect whose answer was lost can find it.
   * Absent from an API older than the web app (the two deploy apart).
   */
  networkAccountId?: string;
  /** A connected Discord channel identified by a delivery receipt. */
  channelUrl?: string;
  /** The network connection only. Assistant posting access is managed separately. */
  permissions?: SocialAccountPermissions;
  /** A confirmed LinkedIn or X post or private Telegram message, when available on the account list. */
  recentPostUrl?: string;
  handle: string;
  /** The name the person shows on the network. May be empty. */
  name: string;
  telegramLabel?: string;
  telegramChatTitle?: string;
  /** The name its posts show as sent by, when it is not the account's own (a Telegram group: the person's bot). Null or absent: its name. */
  senderName?: string | null;
  /** The address of the picture the person shows on the network. Null when they have none. */
  avatarUrl: string | null;
  state: SocialAccountState;
  /** Why it needs reconnecting. Null while connected. */
  problem: 'needs_reconnecting' | 'account_cannot_post' | null;
  connectedAt: string;
  /** When the network stops accepting the sign-in unless the person signs in again. Null where Builtiz renews it. */
  signInEndsAt: string | null;
  /** The account's own text limit, where it differs from its network's (a Mastodon server's, X Premium's). Null: the network's. */
  textMax: number | null;
  /** How many of its posts are on hold. */
  onHold: number;
}

/** The answer to naming an account (`PUT /api/social-accounts/:id/name`): the name as Builtiz keeps it. */
export interface AccountName {
  id: string;
  name: string;
  telegramLabel?: string;
  telegramChatTitle?: string;
}

export function isAccountName(value: unknown): value is AccountName {
  return isRecord(value) && isText(value.id) && isText(value.name) &&
    (value.telegramLabel === undefined || isText(value.telegramLabel)) &&
    (value.telegramChatTitle === undefined || isText(value.telegramChatTitle));
}

/**
 * What reading a social account's picture again changed: the account and its picture now (null: it shows none),
 * or null when nothing was read. The failed-address and requested-refresh routes return the same shape.
 */
export interface PictureRead {
  socialAccount: { id: string; avatarUrl: string | null } | null;
  /** Only when a requested refresh reached the connection's limit. */
  retryAfterSeconds?: number;
}

export function isPictureRead(value: unknown): value is PictureRead {
  if (!isRecord(value)) return false;
  const account = value.socialAccount;
  const wait = value.retryAfterSeconds;
  if (wait !== undefined) return account === null && typeof wait === 'number' && Number.isSafeInteger(wait) && wait > 0;
  return account === null || (isRecord(account) && isText(account.id) && (account.avatarUrl === null || isText(account.avatarUrl)));
}

/** A fresh match for a selected connection. The browser builds the destination itself. */
export interface ProfileCheck {
  profile: { id: string; network: SocialNetwork; networkAccountId: string; handle: string } | null;
}

export function isProfileCheck(value: unknown): value is ProfileCheck {
  if (!isRecord(value)) return false;
  const profile = value.profile;
  return profile === null || (
    isRecord(profile) &&
    isOneOf(SOCIAL_NETWORKS, profile.network) &&
    [profile.id, profile.networkAccountId, profile.handle].every((part) => isText(part) && part.trim().length > 0)
  );
}

export interface SocialAccounts {
  accounts: SocialAccount[];
  /** False on a copy of Builtiz that is not set up to keep sign-ins: nothing can be connected there. */
  turnedOn: boolean;
  /** The networks this copy of Builtiz can connect. A network that signs people in on its own page needs its app's keys. */
  offered: SocialNetwork[];
  /** How many scheduled posts go to the test network, and so will appear nowhere. */
  onTestNetwork: number;
  /** The networks that count an account's posts before Schedule (X's allowance and daily cap): the rail asks first. */
  counted: SocialNetwork[];
  /** True on a copy of Builtiz set up to keep images (its storage values). Missing: it runs text only, and the composer offers no images. */
  images?: boolean;
  /** Set when videos can be added too (storage, and VIDEO_OFFERED on). */
  videos?: boolean;
  /** Networks that post only from a private account, seen only by the person, until they approve Builtiz (TikTok before its audit). */
  privateOnly?: SocialNetwork[];
}

/** The answer to Connect and Reconnect. */
export interface Connected {
  account: SocialAccount;
  /** Posts that were on hold and are scheduled again. */
  scheduledAgain: number;
  /** When the first of them posts. Null when there are none. */
  nextAt: string | null;
  /** Missed connection holds eligible for new times together. Other holds need individual review. */
  stillOnHold: number;
}

/** Why a connect did not work. The web app shows its own sentence for each, beside the field it is about. */
export const CONNECT_PROBLEMS = [
  'handle_not_found',
  'handle_shape',
  'main_password',
  'app_password_refused',
  'account_cannot_post',
  'limited',
  'network_unreachable',
  'too_many_tries',
  'canceled',
  'took_too_long',
  'posting_not_allowed',
  'other_account',
  'address_shape',
  'address_not_found',
  'bot_token_refused',
  'chat_shape',
  'chat_not_found',
  'bot_cannot_post',
  'bot_in_use',
  /** Instagram: no professional (business or creator) account was shared on Meta's page. */
  'no_professional_account',
  /** Instagram: more than one account was shared; each is connected on its own. */
  'several_accounts',
  /** Instagram: every account Meta handed back is connected already. */
  'already_connected',
  /** The plan in force has no X (Free): X needs a plan. */
  'needs_plan',
  /** The plan's social accounts on this network are all connected. */
  'plan_accounts_used',
] as const;
export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

/** A Telegram channel or group a bot was added to: its id, its name, its @name when public. */
export interface TelegramChat {
  id: string;
  title: string;
  username: string | null;
  kind: 'channel' | 'group';
}

/** The answer to listing the chats a Telegram bot was added to in the last 24 hours, newest first. */
export interface TelegramChats {
  chats: TelegramChat[];
}

export function isTelegramChats(value: unknown): value is TelegramChats {
  return (
    isRecord(value) &&
    Array.isArray(value.chats) &&
    value.chats.every((chat) => isRecord(chat) && isText(chat.id) && isText(chat.title) && (chat.username === null || isText(chat.username)) && (chat.kind === 'channel' || chat.kind === 'group'))
  );
}

/** The answer to starting a connect on a network's own sign-in page: where to send the person. */
export interface ConnectStart {
  address: string;
}

export function isConnectStart(value: unknown): value is ConnectStart {
  return isRecord(value) && isText(value.address) && /^https?:\/\//.test(value.address);
}

/**
 * Why an account is left out of a post before Schedule: X's allowance or its day's posts are used; the plan in force
 * has no X (`needs_plan`); the plan's posts for that month are used (`plan_used`: X's monthly posts, or Free's 15).
 */
export const SCHEDULE_PROBLEMS = ['allowance_used', 'daily_cap', 'needs_plan', 'plan_used'] as const;
export type ScheduleProblem = (typeof SCHEDULE_PROBLEMS)[number];
/** What an allowance counts. */
export const ALLOWANCE_KINDS = ['link_posts'] as const;
export type AllowanceKind = (typeof ALLOWANCE_KINDS)[number];

/** One chosen account, as a network that counts posts before Schedule sees it (`POST /api/drafts/:id/schedule-check`). */
export interface PlaceCheck {
  socialAccountId: string;
  /** Null when it fits. */
  /** `from`: for a monthly count, when the full month started (the person's own month). */
  /** `images`: a post with images counted among X's posts with links: `alone` (posting it without them fixes it) or `and_link` (the link must go too). */
  leftOut: { problem: ScheduleProblem; until: string | null; from?: string; firstWeekPerDay?: number; planCount?: boolean; images?: 'alone' | 'and_link' } | null;
  /** What the post uses of an allowance, when it uses one: "This is post 1 of your 25 X posts with links. The count starts again …". */
  /** `images`: counted among X's posts with links for its images alone. */
  uses: { kind: AllowanceKind; used: number; of: number; images?: boolean } | null;
  /**
   * With billing on for the account: what the post uses of the plan's posts that month ("Post 12 of your 150 X posts.
   * The count starts again …"), on X or on Free's other networks. Left out (or null) when no plan counts this account's posts.
   */
  planUses?: { used: number; of: number } | null;
  /** With `uses` or `planUses`: when the month they count in ends (the person's own month), so their words name it. */
  monthUntil?: string;
}

export interface ScheduleCheckAnswer {
  places: PlaceCheck[];
}

export function isScheduleCheckAnswer(value: unknown): value is ScheduleCheckAnswer {
  return (
    isRecord(value) &&
    Array.isArray(value.places) &&
    value.places.every(
      (place: unknown) =>
        isRecord(place) &&
        isText(place.socialAccountId) &&
        (place.leftOut === null || (isRecord(place.leftOut) && isOneOf(SCHEDULE_PROBLEMS, place.leftOut.problem) && (place.leftOut.until === null || isText(place.leftOut.until)) && (place.leftOut.from === undefined || isText(place.leftOut.from)))) &&
        (place.uses === null || (isRecord(place.uses) && isOneOf(ALLOWANCE_KINDS, place.uses.kind) && typeof place.uses.used === 'number' && typeof place.uses.of === 'number')) &&
        (place.planUses === undefined || place.planUses === null || (isRecord(place.planUses) && typeof place.planUses.used === 'number' && typeof place.planUses.of === 'number')) &&
        (place.monthUntil === undefined || isText(place.monthUntil)),
    )
  );
}

/** A post as a row in a list. */
export interface PostSummary {
  id: string;
  /** Version of the paused post shown for review. Echo only from that review, never from a retry read. */
  restoreReview?: string;
  draftId: string;
  title: string;
  /** The start of the text, on one line. */
  excerpt: string;
  state: PostState;
  publishAt: string;
  postedAt: string | null;
  network: PostNetwork;
  socialAccount: PostSocialAccount | null;
  url: string | null;
  problem: PostProblem | null;
  changed: boolean;
  /** The name of the AI assistant that scheduled it, or null when the person did. */
  scheduledBy: string | null;
  /** As `Post.planUntil`: on a row held for a plan, the day its plan month ends. */
  planUntil?: string;
  /** As `Post.earlierMayPost`: asked of the person because an earlier upload may still become this post. */
  earlierMayPost?: true;
  /** As `Post.waitingForDelivery`. */
  waitingForDelivery?: true;
  /** As `Post.rescheduledFor`. */
  rescheduledFor?: string;
}

/** `scheduled`: every post not posted yet, soonest first (Scheduled, Posting now, Checking, Failed). `posted`: posted, newest first. */
export const POST_VIEWS = ['scheduled', 'posted', 'failed'] as const;
export type PostView = (typeof POST_VIEWS)[number];

export interface PostPage {
  posts: PostSummary[];
  /** How many posts this view holds, whatever the page. */
  total: number;
  next: string | null;
}

/** Public engagement on a confirmed delivery. Null means the network supplied no count for that metric. */
export type PostEngagement =
  | { status: 'available'; network: 'mastodon'; favourites: number | null; replies: number | null; boosts: number | null; acceptedQuotes: number | null }
  | { status: 'available'; likes: number | null; replies: number | null; reposts: number | null; quotes: number | null }
  | { status: 'unavailable' };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';

/** True when an answer has the shape of a draft. Read at the edge, so a wrong answer is caught where it arrives. */
export function isDraft(value: unknown): value is Draft {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isText(value.title) &&
    isText(value.text) &&
    typeof value.revision === 'number' &&
    isText(value.createdAt) &&
    isText(value.updatedAt) &&
    isVersions(value.versions) &&
    Array.isArray(value.socialAccountIds) &&
    value.socialAccountIds.every(isText) &&
    Array.isArray(value.posts) &&
    value.posts.every(isPost) &&
    (value.media === undefined || (Array.isArray(value.media) && value.media.every(isAttachedMedia))) &&
    (value.mediaChoices === undefined || isMediaChoices(value.mediaChoices)) &&
    (value.networkDetails === undefined || isNetworkDetails(value.networkDetails)) &&
    (value.formatted === undefined || typeof value.formatted === 'boolean') &&
    (value.formattedVersions === undefined || (Array.isArray(value.formattedVersions) && value.formattedVersions.every((network) => isOneOf(SOCIAL_NETWORKS, network))))
  );
}

function isVersions(value: unknown): value is DraftVersions {
  return isRecord(value) && Object.entries(value).every(([network, text]) => isOneOf(SOCIAL_NETWORKS, network) && isText(text));
}

function isScheduleLeftOut(left: unknown): left is ScheduleLeftOut {
  return isRecord(left) && typeof left.socialAccountId === 'string' && isOneOf(SCHEDULE_PROBLEMS, left.problem) && (left.until === null || isText(left.until)) && (left.from === undefined || isText(left.from)) && typeof left.reason === 'string';
}

export function isScheduled(value: unknown): value is Scheduled {
  return (
    isRecord(value) &&
    Array.isArray(value.posts) &&
    value.posts.every(isPost) &&
    (value.firstSchedule === undefined || typeof value.firstSchedule === 'boolean') &&
    (value.leftOut === undefined || (Array.isArray(value.leftOut) && value.leftOut.every(isScheduleLeftOut))) &&
    hasAlsoChanged(value)
  );
}

export function isMovedPostToDrafts(value: unknown): value is MovedPostToDrafts {
  return isRecord(value) && isText(value.draftId) && hasAlsoChanged(value);
}

export function isMovedToDrafts(value: unknown): value is MovedToDrafts {
  return isRecord(value) && isText(value.draftId) && Array.isArray(value.canceled) && value.canceled.every(isText) && Array.isArray(value.kept) && value.kept.every(isPost) && hasAlsoChanged(value);
}

export function isUpdatedPosts(value: unknown): value is UpdatedPosts {
  return isRecord(value) && Array.isArray(value.updated) && value.updated.every(isPost) && Array.isArray(value.kept) && value.kept.every(isPost) && hasAlsoChanged(value);
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);

function isPostSocialAccount(value: unknown): value is PostSocialAccount {
  return isRecord(value) && isText(value.id) && isOneOf(SOCIAL_NETWORKS, value.network) && isText(value.handle) && isText(value.name) && isOneOf(SOCIAL_ACCOUNT_STATES, value.state);
}

/** The parts every post answer carries about where it goes. */
function hasPlace(value: Record<string, unknown>): boolean {
  return (
    (value.network === 'test' || isOneOf(SOCIAL_NETWORKS, value.network)) &&
    (value.socialAccount === null || isPostSocialAccount(value.socialAccount)) &&
    (value.url === null || isText(value.url)) &&
    (value.problem === null || isOneOf(POST_PROBLEMS, value.problem))
  );
}

/**
 * How long to wait, as a person reads it: whole minutes, at least 1; whole hours from 2 hours on; "about N days" past
 * 48 hours. One rule for the API's refusals and the web app's sentences. No wait named: 5 minutes, as every network's
 * "asked Builtiz to wait".
 */
export function waitWords(seconds?: number): string {
  const minutes = seconds === undefined ? 5 : Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 120) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.ceil(minutes / 60);
  if (hours <= 48) return `${hours} hours`;
  return `about ${Math.round(hours / 24)} days`;
}

export function isSocialAccount(value: unknown): value is SocialAccount {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isOneOf(SOCIAL_NETWORKS, value.network) &&
    (value.networkAccountId === undefined || isText(value.networkAccountId)) &&
    (value.channelUrl === undefined || (value.network === 'discord' && isText(value.channelUrl))) &&
    (value.permissions === undefined || (
      isRecord(value.permissions) &&
      isOneOf(SOCIAL_POSTING_EVIDENCE, value.permissions.posting) &&
      (value.permissions.verified === undefined ||
        (Array.isArray(value.permissions.verified) && value.permissions.verified.every((one) => isOneOf(SOCIAL_VERIFIED_CAPABILITIES, one)))) &&
      (value.permissions.verifiedAt === undefined || isText(value.permissions.verifiedAt)) &&
      typeof value.permissions.destinationOnly === 'boolean'
    )) &&
    (value.recentPostUrl === undefined || ((value.network === 'telegram' || value.network === 'linkedin' || value.network === 'x') && isText(value.recentPostUrl))) &&
    isText(value.handle) &&
    isText(value.name) &&
    (value.telegramLabel === undefined || (value.network === 'telegram' && !value.handle && isText(value.telegramLabel))) &&
    (value.telegramChatTitle === undefined || (value.network === 'telegram' && !value.handle && isText(value.telegramChatTitle))) &&
    (value.senderName === undefined || value.senderName === null || isText(value.senderName)) &&
    (value.avatarUrl === null || isText(value.avatarUrl)) &&
    isOneOf(SOCIAL_ACCOUNT_STATES, value.state) &&
    (value.problem === null || value.problem === 'needs_reconnecting' || value.problem === 'account_cannot_post') &&
    isText(value.connectedAt) &&
    (value.signInEndsAt === null || isText(value.signInEndsAt)) &&
    (value.textMax === null || (typeof value.textMax === 'number' && Number.isInteger(value.textMax) && value.textMax > 0)) &&
    typeof value.onHold === 'number'
  );
}

export function isSocialAccounts(value: unknown): value is SocialAccounts {
  if (!isRecord(value)) return false;
  // `counted` is newer than the rest: an API from before it answers none, read as no network counted.
  if (value.counted === undefined) value.counted = [];
  return Array.isArray(value.accounts) && value.accounts.every(isSocialAccount) && typeof value.turnedOn === 'boolean' && Array.isArray(value.offered) && value.offered.every((n) => isOneOf(SOCIAL_NETWORKS, n)) && typeof value.onTestNetwork === 'number' && Array.isArray(value.counted) && value.counted.every((n) => isOneOf(SOCIAL_NETWORKS, n)) && (value.images === undefined || typeof value.images === 'boolean') && (value.videos === undefined || typeof value.videos === 'boolean') && (value.privateOnly === undefined || (Array.isArray(value.privateOnly) && value.privateOnly.every((n) => isOneOf(SOCIAL_NETWORKS, n))));
}

export function isConnected(value: unknown): value is Connected {
  return (
    isRecord(value) &&
    isSocialAccount(value.account) &&
    typeof value.scheduledAgain === 'number' &&
    (value.nextAt === null || isText(value.nextAt)) &&
    typeof value.stillOnHold === 'number'
  );
}

const isState = (value: unknown): value is PostState => typeof value === 'string' && (POST_STATES as readonly string[]).includes(value);
const isTimeOrNull = (value: unknown) => value === null || typeof value === 'string';

/** `alsoChanged`, when there: posts, none of which carries one of its own. */
const hasAlsoChanged = (value: Record<string, unknown>): boolean =>
  value.alsoChanged === undefined || (Array.isArray(value.alsoChanged) && value.alsoChanged.every((one) => isPost(one) && one.alsoChanged === undefined));

/** The API omits delivery timing hints when there is nothing to tell. Its times use canonical UTC ISO strings. */
function hasDeliveryTiming(value: Record<string, unknown>): boolean {
  if (value.waitingForDelivery !== undefined && value.waitingForDelivery !== true) return false;
  const at = value.rescheduledFor;
  return at === undefined || (typeof at === 'string' && !Number.isNaN(Date.parse(at)) && new Date(at).toISOString() === at);
}

export function isPost(value: unknown): value is Post {
  return (
    isRecord(value) &&
    (value.restoreReview === undefined || (isText(value.restoreReview) && /^[a-f0-9]{64}$/.test(value.restoreReview))) &&
    isText(value.id) &&
    isText(value.draftId) &&
    isText(value.title) &&
    isText(value.text) &&
    (value.formatted === undefined || typeof value.formatted === 'boolean') &&
    isState(value.state) &&
    isText(value.publishAt) &&
    isTimeOrNull(value.postedAt) &&
    hasPlace(value) &&
    hasDeliveryTiming(value) &&
    typeof value.changed === 'boolean' &&
    (value.scheduledBy === null || isText(value.scheduledBy)) &&
    (value.planUntil === undefined || isText(value.planUntil)) &&
    hasAlsoChanged(value)
  );
}

export function isPostSummary(value: unknown): value is PostSummary {
  return (
    isRecord(value) &&
    (value.restoreReview === undefined || (isText(value.restoreReview) && /^[a-f0-9]{64}$/.test(value.restoreReview))) &&
    isText(value.id) &&
    isText(value.draftId) &&
    isText(value.title) &&
    isText(value.excerpt) &&
    isState(value.state) &&
    isText(value.publishAt) &&
    isTimeOrNull(value.postedAt) &&
    hasPlace(value) &&
    hasDeliveryTiming(value) &&
    typeof value.changed === 'boolean' &&
    (value.scheduledBy === null || isText(value.scheduledBy)) &&
    (value.planUntil === undefined || isText(value.planUntil)) &&
    (value.earlierMayPost === undefined || value.earlierMayPost === true)
  );
}

/** How many posts each list of Write holds. */
export interface PostCounts {
  scheduled: number;
  posted: number;
  failed: number;
}

export function isPostEngagement(value: unknown): value is PostEngagement {
  if (!isRecord(value)) return false;
  if (value.status === 'unavailable') return true;
  if (value.status !== 'available' || ('network' in value && value.network !== 'mastodon')) return false;
  const counts = value.network === 'mastodon'
    ? [value.favourites, value.replies, value.boosts, value.acceptedQuotes]
    : [value.likes, value.replies, value.reposts, value.quotes];
  return counts.every(
    count => count === null || (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0),
  );
}

export function isPostCounts(value: unknown): value is PostCounts {
  return isRecord(value) && typeof value.scheduled === 'number' && typeof value.posted === 'number' && typeof value.failed === 'number';
}

/** The longest range one Calendar read may ask for: a month view with the days around it. */
export const RANGE_LATEST_DAYS = 62;
/** The most posts one Calendar read answers. */
export const RANGE_LIMIT = 1000;

/** The Calendar's posts between two times (from included, to left out), soonest first. Canceled posts are never in it. */
export interface PostRange {
  posts: PostSummary[];
  /** False when the range held more posts than `RANGE_LIMIT`: the answer stops there. */
  complete: boolean;
}

export function isPostRange(value: unknown): value is PostRange {
  return isRecord(value) && Array.isArray(value.posts) && value.posts.every(isPostSummary) && typeof value.complete === 'boolean';
}

export function isPostPage(value: unknown): value is PostPage {
  return (
    isRecord(value) &&
    Array.isArray(value.posts) &&
    value.posts.every(isPostSummary) &&
    typeof value.total === 'number' &&
    (value.next === null || isText(value.next))
  );
}

export function isDraftSummary(value: unknown): value is DraftSummary {
  return isRecord(value) && isText(value.id) && isText(value.title) && isText(value.excerpt) && isText(value.updatedAt);
}

export function isDraftPage(value: unknown): value is DraftPage {
  return (
    isRecord(value) &&
    Array.isArray(value.drafts) &&
    value.drafts.every(isDraftSummary) &&
    typeof value.total === 'number' &&
    (value.next === null || isText(value.next)) &&
    (value.approvals === undefined || typeof value.approvals === 'number')
  );
}

/** Who is signed in, and the account they work in. */
export interface Me {
  user: { id: string; email: string; name: string };
  accountId: string;
  /** The account's time zone as a city name (`America/Los_Angeles`). Null until the first post is scheduled. */
  timeZone: string | null;
  /**
   * Email notices before an AI assistant posts now or schedules a post due within the hour. Missing only from an API
   * older than 5 Dec 2026, which always emailed: read it as on (`assistantPostEmailsOf`).
   */
  assistantPostEmails?: boolean;
  /** Builtiz's emails to this person's address do not arrive. Missing from an API older than 27 Dec 2026: not known. */
  emailRefused?: boolean;
  /** A confirmed deletion request pauses all future publishing for this account. Missing from an older API. */
  deletionPending?: boolean;
}

/** The account's own settings, as `PATCH /api/account` answers them. */
export interface AccountSettings {
  timeZone: string | null;
  assistantPostEmails: boolean;
}

/**
 * Whether the account is emailed before an AI assistant posts, or null when it isn't known: the answer could not be
 * read, or came from an API older than the setting, which cannot save it. A screen shows its control only when known.
 */
export function assistantPostEmailsOf(value: { assistantPostEmails?: boolean } | null | undefined): boolean | null {
  return typeof value?.assistantPostEmails === 'boolean' ? value.assistantPostEmails : null;
}

export function isAccountSettings(value: unknown): value is AccountSettings {
  return isRecord(value) && (value.timeZone === null || isText(value.timeZone)) && typeof value.assistantPostEmails === 'boolean';
}

/** "Share how I use Builtiz", as `GET` and `PATCH /api/analytics` answer it. */
export interface AnalyticsSharing {
  /** True while Builtiz may count what the account does (`accounts.analytics_off_at` empty). */
  on: boolean;
  /** True when this copy counts at all (`POSTHOG_KEY` is set). Settings shows the switch only then. */
  available: boolean;
}

export function isAnalyticsSharing(value: unknown): value is AnalyticsSharing {
  return isRecord(value) && typeof value.on === 'boolean' && typeof value.available === 'boolean';
}

/** The networks a person can sign in with. X is `twitter`, the sign-in library's name for it. */
export const SIGN_IN_NETWORKS = ['google', 'github', 'microsoft', 'twitter', 'linkedin'] as const;
export type SignInNetwork = (typeof SIGN_IN_NETWORKS)[number];

/** What the sign-in screen needs to know before anyone is signed in. */
export interface SignInOptions {
  /** `open`: anyone may create an account. `set_up`: nobody has one yet, and the first needs the code from the log. `closed`: nobody may. */
  signUps: 'open' | 'set_up' | 'closed';
  /** The networks this copy is set up for, in the order to show them. */
  networks: SignInNetwork[];
  /** True when this copy can send email: confirming an email and "Forgot password?" exist only then. */
  email: boolean;
}

export function isMe(value: unknown): value is Me {
  return isRecord(value) && isRecord(value.user) && isText(value.user.id) && isText(value.user.email) && isText(value.user.name) && isText(value.accountId) && (value.timeZone === null || isText(value.timeZone)) && (value.assistantPostEmails === undefined || typeof value.assistantPostEmails === 'boolean') && (value.emailRefused === undefined || typeof value.emailRefused === 'boolean') && (value.deletionPending === undefined || typeof value.deletionPending === 'boolean');
}

export function isSignInOptions(value: unknown): value is SignInOptions {
  return (
    isRecord(value) &&
    (value.signUps === 'open' || value.signUps === 'set_up' || value.signUps === 'closed') &&
    Array.isArray(value.networks) &&
    value.networks.every((network) => (SIGN_IN_NETWORKS as readonly unknown[]).includes(network)) &&
    typeof value.email === 'boolean'
  );
}

/** One browser a person is signed in on, as the Settings screen lists it. */
export interface Device {
  id: string;
  /** "Chrome", "Safari", or "A browser" when it does not say. */
  browser: string;
  /** "Mac", "iPhone", or "a device" when it does not say. */
  system: string;
  /** When this browser signed in. */
  signedInAt: string;
  /** When it was last used, to within a day: a sign-in is marked as used once a day, not at every call. */
  lastUsedAt: string;
  /** True for the browser that asked. */
  current: boolean;
}

export function isDevices(value: unknown): value is Device[] {
  return (
    Array.isArray(value) &&
    value.every((d) => isRecord(d) && isText(d.id) && isText(d.browser) && isText(d.system) && isText(d.signedInAt) && isText(d.lastUsedAt) && typeof d.current === 'boolean')
  );
}

/**
 * How long an assistant's app has after Allow to collect its sign-in: the sign-in library's codes last 10 minutes, and 5
 * more cover a slow app. Until it collects one it is not listed in Settings; past this, one whose app never did can
 * never work, and the worker deletes it.
 */
export const ASSISTANT_SIGN_IN_MINUTES = 15;

/**
 * Whether an MCP call speaks revision 2026-07-28 or later, whose answers must say `resultType: 'complete'` or the
 * assistant refuses them. The version is the call's `mcp-protocol-version` header, else its `_meta`.
 */
export function speaksModernMcp(version: unknown): boolean {
  return typeof version === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(version) && version >= '2026-07-28';
}

/** The protocol version an MCP call names: its header, else the `_meta` of its parameters. */
export function mcpVersionOf(header: string | null, message: unknown): unknown {
  if (header) return header;
  const meta = (message as { params?: { _meta?: Record<string, unknown> } } | null)?.params?._meta;
  return meta?.['io.modelcontextprotocol/protocolVersion'];
}

/**
 * The MCP tools that change something, and those that only read. A tool call that got no answer is told that nothing
 * changed only for a tool that reads; any other, a new one too, is told to check before sending it again. The API's
 * tests tie both lists to the tools it serves and their annotations.
 */
export const ASSISTANT_TOOLS_THAT_CHANGE: readonly string[] = ['create_draft', 'update_draft', 'schedule_post', 'post_now', 'unschedule_post', 'undo_delivery', 'attach_draft_media', 'get_post_performance'];
export const ASSISTANT_TOOLS_THAT_READ: readonly string[] = [
  'find_mastodon_limit',
  'get_approve_link',
  'get_draft',
  'get_post',
  'list_drafts',
  'list_posts',
  'list_social_accounts',
  'preview_post',
  'review_draft',
  'check_schedule_availability',
  'get_delivery',
  'get_publishing_summary',
  'list_draft_media',
  'list_post_templates',
  'get_post_template',
  'list_account_groups',
];

// A missing response can hide a saved observation. Checking draft or post lists cannot resolve it.
export const PERFORMANCE_NOT_ANSWERED = "Builtiz couldn't return the public counts. It may have saved a snapshot. The post is unchanged. Try again in 1 minute.";

/** The API's answer (403, `{ message }`) to a call that did not come through the web app at its own address. */
export const NOT_THROUGH_THE_APP = 'Builtiz answers this address only through its own app, so nothing was changed.';

/** The longest name a saved choice can have, and how many saved choices one account can keep. */
export const SAVED_CHOICE_NAME_MAX = 40;
export const SAVED_CHOICES_MAX = 20;

/**
 * A saved choice: social accounts the person named in the composer ("Save this choice"), so one press chooses
 * them again. `socialAccountIds` leaves out a social account that was disconnected since; it may then be empty.
 */
export interface SavedChoice {
  id: string;
  name: string;
  /** In the order they were chosen. */
  socialAccountIds: string[];
  /** Accounts left out of socialAccountIds. Older API versions omit this count. */
  unavailableCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** The account's saved choices, oldest first: the order they were saved in, so a chip never moves. */
export interface SavedChoices {
  savedChoices: SavedChoice[];
}

export function isSavedChoice(value: unknown): value is SavedChoice {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isText(value.name) &&
    Array.isArray(value.socialAccountIds) &&
    value.socialAccountIds.every(isText) &&
    (value.unavailableCount === undefined || (typeof value.unavailableCount === 'number' &&
      Number.isSafeInteger(value.unavailableCount) && value.unavailableCount >= 0)) &&
    isText(value.createdAt) &&
    isText(value.updatedAt)
  );
}

export function isSavedChoices(value: unknown): value is SavedChoices {
  return isRecord(value) && Array.isArray(value.savedChoices) && value.savedChoices.every(isSavedChoice);
}

/** Shared plain-text templates saved under the signed-in account. */
export const POST_TEMPLATE_NAME_MAX = 60;
export const POST_TEMPLATES_MAX = 30;

export interface PostTemplate {
  id: string;
  name: string;
  text: string;
}

export interface PostTemplates {
  templates: PostTemplate[];
}

export interface PostTemplateResponse {
  template: PostTemplate;
}

export interface PostTemplateDelete {
  deleted: true;
}

export function isPostTemplate(value: unknown): value is PostTemplate {
  return isRecord(value) && isText(value.id) && isText(value.name) && isText(value.text)
    && value.name.trim().length > 0 && Array.from(value.name).length <= POST_TEMPLATE_NAME_MAX
    && value.text.trim().length > 0 && Array.from(value.text).length <= DRAFT_TEXT_MAX;
}

export function isPostTemplates(value: unknown): value is PostTemplates {
  return isRecord(value) && Array.isArray(value.templates) && value.templates.length <= POST_TEMPLATES_MAX
    && value.templates.every(isPostTemplate);
}

export function isPostTemplateResponse(value: unknown): value is PostTemplateResponse {
  return isRecord(value) && isPostTemplate(value.template);
}

export function isPostTemplateDelete(value: unknown): value is PostTemplateDelete {
  return isRecord(value) && value.deleted === true;
}

/** The longest address a link preview is read for. */
export const LINK_PREVIEW_URL_MAX = 2048;

/**
 * The card a network shows under a link (a link preview), as the composer shows it. `site` is the address's host
 * without `www.`. `image` is the page's picture as a `data:` address when it is small enough, else null.
 */
export interface LinkPreview {
  url: string;
  site: string;
  title: string;
  description: string;
  image: string | null;
}

export function isLinkPreview(value: unknown): value is LinkPreview {
  return (
    isRecord(value) &&
    isText(value.url) &&
    isText(value.site) &&
    isText(value.title) &&
    isText(value.description) &&
    (value.image === null || (isText(value.image) && value.image.startsWith('data:image/')))
  );
}

/**
 * "Email me at launch", before Builtiz opens: the sentence shown beside the email field. The API keeps this exact
 * sentence with each address, so the list records what each person agreed to. A change to it is a new sentence
 * kept with the addresses given from then on.
 */
export const EARLY_ACCESS_CONSENT = 'Builtiz emails you when it opens, and may ask you up to 3 short questions before then. To leave the list, write to hello@builtiz.com. Read the privacy policy.';

/** The longest email address the list takes (the longest a mail server accepts). */
export const EARLY_ACCESS_EMAIL_MAX = 254;

/** An address people can receive mail at, near enough: something, an @, a domain with a dot, no spaces. */
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * An email address as the early-access list keeps it (trimmed, in lower case), or null when it is not one. The page
 * checks with this before sending, and the API again before saving, so both say the same.
 */
export function earlyAccessEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > EARLY_ACCESS_EMAIL_MAX || email.includes('\u0000') || /\p{Surrogate}/u.test(email)) return null;
  return EMAIL_ADDRESS.test(email) ? email : null;
}

/**
 * The answer to `POST /api/early-access`: the same whether the address was new or already on the list, so the
 * answer never tells anyone whether an address is known.
 */
export interface EarlyAccessSaved {
  saved: true;
}

export function isEarlyAccessSaved(value: unknown): value is EarlyAccessSaved {
  return isRecord(value) && value.saved === true;
}

// ---- Free tools on the public pages (9 Dec 2026) ----

/** The most characters the Mastodon lookup takes: a server's name is at most 253, with room for `@name@` or a link. */
export const MASTODON_LOOKUP_MAX = 400;

/** A host name: labels of letters, digits and hyphens, a dot between them, a last label that starts with a letter. */
const MASTODON_HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * The server in what a person typed: a host, a link to it, or an address on it (`@name@host`), in lower case; or
 * undefined when it names none. The API looks up only what this returns; the page names the server it waits for.
 */
export function mastodonHost(typed: string): string | undefined {
  let value = typed.trim().toLowerCase();
  const address = /^@?[a-z0-9_.-]+@([^@/\s]+)$/.exec(value);
  if (address) value = address[1]!;
  value = value.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  return MASTODON_HOST.test(value) ? value : undefined;
}

/**
 * A Mastodon server's limit, from `POST /api/tools/mastodon-limit`. `stated` is false when the server answered as a
 * Mastodon server but did not say its limit (an older version): `maxCharacters` is then Mastodon's own 500.
 */
export interface MastodonLimit {
  server: string;
  maxCharacters: number;
  stated: boolean;
}

export function isMastodonLimit(value: unknown): value is MastodonLimit {
  return isRecord(value) && typeof value.server === 'string' && Number.isInteger(value.maxCharacters) && typeof value.stated === 'boolean';
}

/** A server on the page's list, with when its limit was read (ISO 8601). */
export interface ListedMastodonServer {
  server: string;
  maxCharacters: number;
  readAt: string;
}

/** `GET /api/tools/mastodon-limits`: the listed servers whose limit has been read, by name. */
export interface ListedMastodonServers {
  servers: ListedMastodonServer[];
}

export function isListedMastodonServers(value: unknown): value is ListedMastodonServers {
  return (
    isRecord(value) &&
    Array.isArray(value.servers) &&
    value.servers.every((one) => isRecord(one) && typeof one.server === 'string' && Number.isInteger(one.maxCharacters) && typeof one.readAt === 'string' && !Number.isNaN(Date.parse(one.readAt)))
  );
}

// ---- AI assistants (the assistant connection, 4 Dec 2026) ----

/** An AI assistant connected to the account, as Settings > AI assistants shows it. */
/**
 * An assistant's `address` when its sign-in returns to an app on the person's computer, as the permission screen and
 * Settings say it; an app's own link adds "that opens …: links". Settings marks such a row with a laptop, not a globe.
 */
export const ON_THIS_COMPUTER = 'an app on this computer';

export interface Assistant {
  id: string;
  /** The name the assistant gave itself, as the person saw it when allowing it. */
  name: string;
  /** Where its sign-in came from (a host such as `claude.ai`), shown beside the name so a look-alike name is visible. */
  address: string;
  /** False is "Drafts only". */
  canPost: boolean;
  /** Permission to read saved templates and account groups. Absent on older servers. */
  canReadSavedContent?: boolean;
  /** The social accounts it may post to. */
  socialAccountIds: string[];
  /** When its app first collected its sign-in after Allow. Only such an assistant is listed (Register 9 Dec, 19). */
  connectedAt: string;
  /** When it last used Builtiz, to within an hour, or null if it has not yet. */
  lastUsedAt: string | null;
  /** How many posts the account's AI assistants, all of them, scheduled or posted today (of `ASSISTANT_POSTS_PER_DAY`). */
  postsToday: number;
  /** Social accounts it may post to that are disconnected now: reconnecting one lets it post there again. */
  disconnectedSocialAccounts: number;
}

export function isAssistant(value: unknown): value is Assistant {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isText(value.name) &&
    isText(value.address) &&
    typeof value.canPost === 'boolean' &&
    (value.canReadSavedContent === undefined || typeof value.canReadSavedContent === 'boolean') &&
    Array.isArray(value.socialAccountIds) &&
    value.socialAccountIds.every(isText) &&
    isText(value.connectedAt) &&
    (value.lastUsedAt === null || isText(value.lastUsedAt)) &&
    typeof value.postsToday === 'number' &&
    typeof value.disconnectedSocialAccounts === 'number'
  );
}

export function isAssistants(value: unknown): value is Assistant[] {
  return Array.isArray(value) && value.every(isAssistant);
}

/**
 * The API's refusal of a permission-screen request that ran out of time (10 minutes) or was already answered. The
 * screen then shows its "can't be used" card instead of buttons that can no longer work.
 */
export const ASSISTANT_REQUEST_ENDED = 'This request ran out of time, or was already used. Nothing was connected. Start again from your AI assistant.';

/** What the permission screen shows: the app asking, and whether it is already connected (allowing again changes it). */
export interface AssistantRequest {
  /** The browser client explicitly requested drafts without posting. Saved posting settings do not change. */
  draftsOnlySignIn?: true;
  /** The signed-in account and connection revision shown for review. Older servers omit both. */
  accountId?: string;
  accessVersion?: string;
  name: string;
  address: string;
  /** The assistant already connected for this app on the account, if any: its choices are the screen's starting point. */
  connected: Assistant | null;
}

export function isAssistantRequest(value: unknown): value is AssistantRequest {
  return isRecord(value) && (value.draftsOnlySignIn === undefined || value.draftsOnlySignIn === true) && isText(value.name) && isText(value.address)
    && (value.accountId === undefined || isText(value.accountId))
    && (value.accessVersion === undefined || isText(value.accessVersion))
    && (value.connected === null || isAssistant(value.connected));
}

/** The answer to Allow or Not now: where the browser goes next (back to the assistant). */
export interface AssistantRedirect {
  url: string;
}

export function isAssistantRedirect(value: unknown): value is AssistantRedirect {
  return isRecord(value) && isText(value.url);
}

// ---- Approvals: drafts an AI assistant wrote, approved on a phone (4 Dec 2026) ----

/** The most drafts one Approve all schedules, and the most posts one Undo of it moves back. */
export const APPROVE_MANY_MAX = 50;

/** A draft an AI assistant wrote, waiting for the person's approval. */
export interface ApprovalDraft {
  id: string;
  title: string;
  /** The start of the text, on one line. */
  excerpt: string;
  /** All the shared words, as they will post: Approve all posts exactly what the person can read here. */
  text: string;
  /** Each network's own words, where it has them. They post on that network instead of `text`. */
  versions: DraftVersions;
  revision: number;
  /** The social accounts it is set to post to (connected or needing a reconnect), oldest choice first. */
  socialAccountIds: string[];
  /** As `media`, without each file's kind: kept for a web app older than the API (they deploy apart). */
  images?: Array<{ id: string; url: string; description: string }>;
  /**
   * What the check before Schedule reads, as the draft itself answers it (`Draft`): the files in the order they post,
   * each with its kind, so a video is drawn as a video; each network's choice of files; each network's own choices;
   * and which words use Bold or Italic. Missing from an API older than the web app: the row is then not judged here,
   * and Builtiz answers at the press.
   */
  media?: AttachedMedia[];
  mediaChoices?: MediaChoices;
  networkDetails?: NetworkDetails;
  formatted?: boolean;
  formattedVersions?: SocialNetwork[];
  /** The time the assistant proposed, or null. It may have passed: the screen then asks for a time. */
  proposedPublishAt: string | null;
  /** YouTube's own choices (title, who can see it), where the draft has any: Approve all posts them too, so the row shows them. Missing from an older API: read as none. */
  youtube?: NetworkDetails['youtube'] | null;
  /** The name of the assistant that wrote it, as the person saw it when allowing it. */
  writtenBy: string;
  createdAt: string;
}

/** The drafts waiting in Approvals, oldest first, and how many there are. */
export interface Approvals {
  drafts: ApprovalDraft[];
  total: number;
}

/** How many drafts wait in Approvals, alone: what the menu reads again when the list of drafts is not read. */
export interface ApprovalsCount {
  total: number;
}

export function isApprovalsCount(value: unknown): value is ApprovalsCount {
  return isRecord(value) && typeof value.total === 'number';
}

export function isApprovalDraft(value: unknown): value is ApprovalDraft {
  return (
    isRecord(value) &&
    isText(value.id) &&
    isText(value.title) &&
    isText(value.excerpt) &&
    isText(value.text) &&
    isRecord(value.versions) &&
    Object.values(value.versions).every(isText) &&
    typeof value.revision === 'number' &&
    Array.isArray(value.socialAccountIds) &&
    value.socialAccountIds.every(isText) &&
    (value.images === undefined || (Array.isArray(value.images) && value.images.every((one) => isRecord(one) && isText(one.id) && isText(one.url) && typeof one.description === 'string'))) &&
    (value.youtube === undefined || value.youtube === null || isNetworkDetails({ youtube: value.youtube })) &&
    (value.media === undefined || (Array.isArray(value.media) && value.media.every(isAttachedMedia))) &&
    (value.mediaChoices === undefined || isMediaChoices(value.mediaChoices)) &&
    (value.networkDetails === undefined || isNetworkDetails(value.networkDetails)) &&
    (value.formatted === undefined || typeof value.formatted === 'boolean') &&
    (value.formattedVersions === undefined || (Array.isArray(value.formattedVersions) && value.formattedVersions.every((network) => isOneOf(SOCIAL_NETWORKS, network)))) &&
    (value.proposedPublishAt === null || isText(value.proposedPublishAt)) &&
    isText(value.writtenBy) &&
    isText(value.createdAt)
  );
}

export function isApprovals(value: unknown): value is Approvals {
  return isRecord(value) && Array.isArray(value.drafts) && value.drafts.every(isApprovalDraft) && typeof value.total === 'number';
}

/**
 * One draft's answer in Approve all. `scheduled`: this press wrote `posts`, and only those are its Undo's;
 * `keepsOthers`: the draft also has live posts this press did not write (an assistant's, another tab's), so after an
 * Undo it stays in Scheduled. `already`: the draft was scheduled before this press (another tab, the person, or an
 * assistant after their yes) on the accounts pressed, and this press wrote nothing: `state` is how its post there
 * stands, and `publishAt` its earliest waiting time (null when none waits). `refused`: nothing was written, with the
 * sentence that says why.
 */
export type ScheduledOne =
  | { id: string; outcome: 'scheduled'; posts: Post[]; leftOut: ScheduleLeftOut[]; keepsOthers?: boolean }
  | { id: string; outcome: 'already'; state: PostState; publishAt: string | null; leftOut: ScheduleLeftOut[] }
  | { id: string; outcome: 'refused'; reason: string };

/** The answer to Approve all: one entry per draft sent, in the order sent. */
export interface ScheduledMany {
  results: ScheduledOne[];
}

export function isScheduledMany(value: unknown): value is ScheduledMany {
  return (
    isRecord(value) &&
    Array.isArray(value.results) &&
    value.results.every(
      (one) =>
        isRecord(one) &&
        isText(one.id) &&
        ((one.outcome === 'scheduled' && Array.isArray(one.posts) && one.posts.every(isPost) && Array.isArray(one.leftOut) && (one.keepsOthers === undefined || typeof one.keepsOthers === 'boolean')) ||
          (one.outcome === 'already' && isState(one.state) && (one.publishAt === null || isText(one.publishAt)) && Array.isArray(one.leftOut)) ||
          (one.outcome === 'refused' && isText(one.reason))),
    )
  );
}

/** The answer to the Undo of Approve all: the posts moved back to drafts, and those that had started, with why. */
export interface CanceledMany {
  canceled: string[];
  kept: Array<{ id: string; reason: string }>;
}

export function isCanceledMany(value: unknown): value is CanceledMany {
  return (
    isRecord(value) &&
    Array.isArray(value.canceled) &&
    value.canceled.every(isText) &&
    Array.isArray(value.kept) &&
    value.kept.every((one) => isRecord(one) && isText(one.id) && isText(one.reason))
  );
}

// ---- The Undo in the email for an AI assistant's post due within 1 hour, Post now included (4 Dec 2026) ----

/**
 * What pressing Undo from the email did. `undone`: every post was moved back to drafts. `partly`: some were moved,
 * some were not (`kept`, `checking`). `too_late`: none could be moved. `used`: the link was pressed before. `ended`:
 * its time is over. `unknown`: no such link, or the secret does not match.
 */
export const UNDO_LINK_OUTCOMES = ['undone', 'partly', 'too_late', 'used', 'ended', 'unknown'] as const;
export type UndoLinkOutcome = (typeof UNDO_LINK_OUTCOMES)[number];

export interface UndoLinkAnswer {
  outcome: UndoLinkOutcome;
  /** Posts moved back to drafts by this press. */
  moved: number;
  /** Posts that had started posting or posted, so they stayed. */
  kept: number;
  /**
   * Posts whose send failed but whose reply may have been lost, so Builtiz is still checking whether they posted;
   * they stayed. Left out by an API from before 8 Dec 2026, read as 0.
   */
  checking?: number;
}

export function isUndoLinkAnswer(value: unknown): value is UndoLinkAnswer {
  return (
    isRecord(value) &&
    (UNDO_LINK_OUTCOMES as readonly unknown[]).includes(value.outcome) &&
    typeof value.moved === 'number' &&
    typeof value.kept === 'number' &&
    (value.checking === undefined || typeof value.checking === 'number')
  );
}

/** Release gate for live paid acquisitions and public billing claims. */
export const PAID_CHECKOUT_READY = false;

/** The plans (decided 2 Dec 2026, the Register's "Pricing (2 Dec, 7)" row). Each country's price lives at the payment provider; the US dollar prices are `PLAN_PRICES_USD`. */
export const PLAN_NAMES = ['free', 'builder', 'pro'] as const;
export type PlanName = (typeof PLAN_NAMES)[number];

/** The plan's monthly usage, by account delivery, including posts already reserved for this period. */
export interface PlanUsage {
  plan: PlanName;
  startsAt: string;
  resetsAt: string;
  other: { used: number; limit: number | null };
  x: { used: number; limit: number };
  xLinks: { used: number; limit: number };
}

/** Accounts outside the sandbox have no plan to disclose and cannot start checkout. */
export type CheckoutPlanStatus =
  | { plan: null; checkoutAvailable: false; activeInterval?: never; checkout?: never; subscription?: never }
  | {
      plan: PlanName;
      checkoutAvailable: boolean;
      activeInterval?: 'month' | 'year';
      checkout?: CheckoutSelection & (
        | { state: 'open' | 'restart'; transactionId: string }
        | { state: 'processing' | 'uncertain'; reference?: string }
      );
      subscription?: {
        status: 'active' | 'past_due' | 'paused';
        /** When a missed payment stops X posts, evaluated against the same database clock as publishing. */
        xGrace?: { endsAt: string; expired: boolean };
        billingInterval: 'month' | 'year';
        periodEndsAt: string | null;
        cancelAt: string | null;
      };
    };

export interface CheckoutSelection {
  plan: Exclude<PlanName, 'free'>;
  billingInterval: 'month' | 'year';
}

export interface StartCheckoutRequest extends CheckoutSelection {
  /** The open transaction the customer explicitly chose to replace. Never taken from a URL. */
  replaceTransactionId?: string;
  /** Explicitly confirms canceling the payer-attached checkout before starting a new one. */
  restart?: true;
}

export interface StartCheckoutResponse {
  transactionId: string;
}

/**
 * What a plan allows, the same in every country (2 Dec 2026). Each post to each social account counts, by the post's
 * own time in the person's own month: Free's from the sign-up, a paid plan's by its billing period (Register 11 Dec
 * 2026, 8; it replaced the UTC month of 8 Dec). X's two monthly counts are the plan's, across all the
 * account's X accounts. A plan has no X posts a day, except in an X account's first week (11 Dec 2026, `docs/connectors.md`).
 */
export interface PlanLimits {
  /** X posts a month across the plan. 0: the plan has no X. */
  xPostsPerMonth: number;
  /** Of those, posts with a link. */
  xLinkPostsPerMonth: number;
  /** Posts a month on the networks other than X. Null: no limit. */
  postsPerMonth: number | null;
  /** Social accounts connected on one network. */
  socialAccountsPerNetwork: number;
}

/** One edit here changes the pricing page, the app and the API. */
export const PLANS: Readonly<Record<PlanName, Readonly<PlanLimits>>> = {
  free: { xPostsPerMonth: 0, xLinkPostsPerMonth: 0, postsPerMonth: 15, socialAccountsPerNetwork: 1 },
  builder: { xPostsPerMonth: 150, xLinkPostsPerMonth: 25, postsPerMonth: null, socialAccountsPerNetwork: 2 },
  pro: { xPostsPerMonth: 300, xLinkPostsPerMonth: 60, postsPerMonth: null, socialAccountsPerNetwork: 5 },
};

/**
 * What a paid plan costs in US dollars, before tax, by how often it is paid (the Register's "Pricing (2 Dec, 7)" row; Pro went from $59 to $49 on 12 Dec 2026).
 * The pricing page reads these; the payment provider holds the same amounts, and each country's own price, and is
 * what a person is charged. Whole dollars. A change here is a change at the provider too.
 */
export const PLAN_PRICES_USD: Readonly<Record<Exclude<PlanName, 'free'>, Readonly<{ month: number; year: number }>>> = {
  builder: { month: 29, year: 290 },
  pro: { month: 49, year: 490 },
};

/**
 * The commit a deploy runs, as its host names it (`RENDER_GIT_COMMIT` for the API, `VERCEL_GIT_COMMIT_SHA` for the web
 * app), so a merge can be checked live: `GET /api/healthz` answers the API's, and the web app adds its own as the header
 * `x-builtiz-web-commit`. Only a commit's lowercase hex, 7 to 40 characters; anything else, or unset, is `null`.
 */
export function commitOf(value: string | undefined): string | null {
  return value !== undefined && /^[0-9a-f]{7,40}$/.test(value) ? value : null;
}

/** Suggestions while a person writes: names after @ and their own tags after #. */
export * from './suggestions.ts';

/**
 * Said of a post asked about again because an earlier upload of the same video may still become it
 * (`Post.earlierMayPost`): the same words on the person's screen ("your") and to their AI assistant ("the person's").
 */
export function earlierUploadWords(network: string, to: 'person' | 'assistant'): string {
  const whose = to === 'person' ? 'your' : "the person's";
  return `We don't know if this was posted on ${network}. ${network} may still be making the video from ${whose} earlier try, so Builtiz posted nothing new.`;
}

/**
 * Whether a path on a Builtiz host answers as a machine, never a page to send a person to: `/api`, `/mcp` or
 * `/.well-known`, followed by nothing, `/`, or any sign that is not a letter, digit or hyphen (`/api;x`, `/api.x`).
 * Judged as a server may read it: decoded until it stops changing (`%2561` is `a` read twice), dot segments resolved
 * (`/x/%2e%2e/api`), in any case. A path that cannot be decoded counts as one. The API's return path after a network
 * connect (`safeReturnPath`) and the web app's place after sign-in (`nextPlace`) both refuse these.
 */
export function machinePath(pathname: string): boolean {
  let path = pathname;
  for (let round = 0; ; round += 1) {
    let next: string;
    try {
      next = decodeURIComponent(path);
    } catch {
      return true;
    }
    if (next === path) break;
    if (round === 4) return true;
    path = next;
  }
  if (/[\u0000-\u001f\\]/.test(path)) return true;
  let resolved: string;
  try {
    resolved = new URL(path, 'http://builtiz.invalid').pathname.toLowerCase();
  } catch {
    return true;
  }
  return /^\/(api|mcp|\.well-known)(?![a-z0-9-])/.test(resolved);
}

/** Times are wall clock times in the publisher's account zone, never scheduled jobs. */
export type PostingSlot = { weekday: number; time: string };
export type PublishingSetup = { id: string; name: string; templateId: string; groupId: string; slots: PostingSlot[] };
export type PublishingPreferences = { revision: number; slots: PostingSlot[]; setups: PublishingSetup[] };

function preferenceRecord(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validSlots(value: unknown): value is PostingSlot[] {
  if (!Array.isArray(value) || value.length > 21) return false;
  const times = new Set<string>();
  for (const slot of value) {
    if (!preferenceRecord(slot, ['weekday', 'time']) || typeof slot.weekday !== 'number' || !Number.isInteger(slot.weekday)
      || slot.weekday < 0 || slot.weekday > 6 || typeof slot.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) return false;
    times.add(String(slot.weekday) + slot.time);
  }
  return times.size === value.length;
}

const preferenceId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);

export function isPublishingPreferences(value: unknown): value is PublishingPreferences {
  if (!preferenceRecord(value, ['revision', 'slots', 'setups']) || typeof value.revision !== 'number'
    || !Number.isInteger(value.revision) || value.revision < 0 || value.revision > 2147483646
    || !validSlots(value.slots) || !Array.isArray(value.setups) || value.setups.length > 15) return false;
  const ids = new Set<string>();
  for (const setup of value.setups) {
    if (!preferenceRecord(setup, ['id', 'name', 'templateId', 'groupId', 'slots']) || !preferenceId(setup.id)
      || !preferenceId(setup.templateId) || !preferenceId(setup.groupId) || !validSlots(setup.slots)
      || typeof setup.name !== 'string' || !setup.name.trim() || setup.name !== setup.name.trim()
      || /\p{Cc}|\p{Surrogate}/u.test(setup.name) || Array.from(setup.name).length > 60) return false;
    ids.add(setup.id);
  }
  return ids.size === value.setups.length;
}
