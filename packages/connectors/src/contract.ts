import type { Network, NetworkRules } from './rules.js';

/**
 * The contract every network's connector fills. A connector never touches the
 * database or the queue, and never logs: it is given what it needs and answers
 * in the shapes below. The engine (apps/api) loads the social account, keeps
 * its sign-in, and records what a connector answers.
 */

/** Why something did not work, in our own codes. Each has one sentence a person sees; a network's own text never is one. */
export const PROBLEMS = [
  /** The network no longer accepts our sign-in: the person connects again. */
  'needs_reconnecting',
  /** The person disconnected the social account. */
  'disconnected',
  /** The network says the account cannot post (taken down, suspended, deactivated). */
  'account_cannot_post',
  /** The text is too long for the network. */
  'too_long',
  /** The network refused the post for a reason we do not name. */
  'refused',
  /** The network asked us to wait. */
  'limited',
  /** A check found that the network does not have the post. */
  'not_found_after_check',
  /**
   * The answer was lost after the post was sent, and the network gives no way to ask whether it posted. Only
   * the person can tell, by looking at their profile; Builtiz never sends it again on its own.
   */
  'unclear',
  /** The person looked and said a post with an unclear answer is not on the network. */
  'not_on_network',
  /**
   * Builtiz's own account at the network cannot post for now (X: out of credit, or its spending limit reached).
   * Builtiz's problem, not the person's: the post waits, scheduled, and goes once it is fixed.
   */
  'held_by_builtiz',
  /**
   * The network refused the words as a duplicate of the account's own earlier post, and no post of ours was found
   * there: nothing new was posted. The person edits the words.
   */
  'duplicate',
  /** The person's plan does not cover the post (an X post on Free, or past the month's X posts). The engine's, never a connector's: it waits on hold, for the person (held at its time) or for the plan (held ahead of it). */
  'needs_plan',
  /**
   * Builtiz restored its data from a backup and can no longer tell whether the person changed this post after it, or
   * whether it already went out (docs/backup-and-restore.md). The engine's, never a connector's: the post waits on hold
   * until the person says "Post as planned", gives it a new time or moves it to drafts.
   */
  'posting_paused',
  /** Builtiz was more than 24 hours late with the post, so it was not posted (Register 13 Dec 2026, 18). The engine's: it waits on hold for the person. */
  'too_late',
  /** The network kept asking Builtiz to wait until the post was more than 24 hours late, so it was not posted. The engine's: it waits on hold for the person, like `too_late`, with words that say what happened. */
  'limited_too_late',
  /** Builtiz could not reach the network for 24 hours of tries, each of which sent nothing. The engine's: the post is failed. */
  'network_unreachable',
  /**
   * An image of the post is not the file that was checked, or is gone from storage, or cannot be opened. The
   * engine's, found before any call to the network: the post is failed.
   */
  'image_changed',
  /**
   * An image of the post cannot be made small enough for the network: found by the engine before any call, or a
   * network that takes the files inside the send refused it for its size, writing nothing. The post is failed.
   */
  'image_too_large',
  /**
   * The post has images the network does not take: none at all, or more than it takes. Builtiz's own rule, a backstop
   * behind scheduling, found before any call to the network: the post is failed.
   */
  'images_not_taken',
  /**
   * A network that takes the files inside the send refused an image of the post (its type, its shape, a file it
   * could not read), writing nothing; or Builtiz's own check found the same before the send. The post is failed.
   */
  'image_refused',
  /**
   * Something the person chose for the network is no longer allowed by it (TikTok: who can see it, an interaction the
   * account turned off, a video longer than the account may post). Read at posting, before anything is sent: the post
   * waits on hold until the person chooses again.
   */
  'network_choice_changed',
  /** The post's video is longer than the network lets this account post (TikTok reads each account's own limit). Found before anything is sent: on hold. */
  'video_too_long',
  /** The network takes posts from Builtiz only from a private account for now (TikTok before its audit), and this one is public. Found before anything is sent: on hold. */
  'account_not_private',
  /** The network says the account cannot post more for now (TikTok's daily posts). Found before anything is sent: on hold, for the person to try again. */
  'cannot_post_now',
  /** The network took the post, then refused its video (its format, length, frame rate or size). Nothing was posted: failed. */
  'video_refused',
  /** The network took the post, then could not fetch its files from Builtiz's address. Nothing was posted: failed, and safe to schedule again. */
  'fetch_failed',
] as const;
export type Problem = (typeof PROBLEMS)[number];

/** Why a connect did not work. Each is one sentence beside the form. */
export const CONNECT_PROBLEMS = [
  'handle_not_found',
  'handle_shape',
  'main_password',
  'app_password_refused',
  'account_cannot_post',
  'limited',
  'network_unreachable',
  /** The person pressed Cancel on the network's sign-in page. */
  'canceled',
  /** The person did not finish on the network's sign-in page within 10 minutes, or the return was already used. */
  'took_too_long',
  /** The person signed in but did not allow Builtiz to post. */
  'posting_not_allowed',
  /** A reconnect where the person signed in to the network as someone else. */
  'other_account',
  /** What the person typed is not an address on the network, such as `@name@mastodon.social`. */
  'address_shape',
  /** The address's server answered that it has no such account. */
  'address_not_found',
  /** A bot token Telegram does not know, or not the shape of one. */
  'bot_token_refused',
  /** What the person typed is not a Telegram channel or group: `@name` or its id. */
  'chat_shape',
  /** The bot cannot see that channel or group. */
  'chat_not_found',
  /** The bot is in the chat but may not post there (a channel: an admin with "Post messages"). */
  'bot_cannot_post',
  /** The bot's updates go to a webhook elsewhere, so Builtiz cannot list the chats it was added to. */
  'bot_in_use',
  /**
   * The person finished the network's page without sharing a professional account Builtiz can post to (Instagram: a
   * personal account, or none picked).
   */
  'no_professional_account',
  /** The person shared more than one account at one connect (Instagram accounts or YouTube channels): Builtiz connects one at a time. */
  'several_accounts',
  /** Every account the network handed back is connected here already, and no reconnect named one (Instagram). */
  'already_connected',
  /** The person's plan has no posts on this network (X on Free). The engine's, never a connector's. */
  'needs_plan',
  /** The person's plan has its social accounts on this network connected already. The engine's, never a connector's. */
  'plan_accounts_used',
] as const;
export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

export class ConnectRefused extends Error {
  constructor(
    readonly problem: ConnectProblem,
    /** For the log and support. Never holds a password or a pass. */
    detail: string,
    /** `limited`: how many seconds the network asked Builtiz to wait, when it said. */
    readonly retryAfterSeconds?: number,
  ) {
    super(detail);
    this.name = 'ConnectRefused';
  }
}

/** Thrown by `refresh` when the network refuses the sign-in for good: the person must connect again. */
export class SignInEnded extends Error {
  constructor(
    readonly problem: Extract<Problem, 'needs_reconnecting' | 'account_cannot_post'>,
    detail: string,
    /** The sign-in still works, but now posts where the person did not choose (a Discord webhook moved to another channel). */
    readonly moved = false,
  ) {
    super(detail);
    this.name = 'SignInEnded';
  }
}

/**
 * A read (`findPost`) the network refused because the pass ran out before Builtiz knew it would. Nothing was written:
 * the engine renews the sign-in once and reads again, as it does for a send.
 */
export class PassExpired extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'PassExpired';
  }
}

/**
 * Thrown by `refresh` when the network only asked Builtiz to come back later (a limit, a server error) and the
 * sign-in it has is still good. A renewal ahead of a post then leaves the sign-in as it is, and the post goes with
 * it. Any other error stops the post, to be tried again.
 */
export class RenewalDeferred extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'RenewalDeferred';
  }
}

/** What one create call led to. `detail` is the network's own text, kept for support and never shown. */
export type Outcome =
  /**
   * `thenReconnect`: the post went out, but not where the person chose (a Discord webhook moved to another channel in
   * the server's settings). It is posted; the account is then marked as needing a reconnect, so nothing more goes there.
   */
  | { kind: 'posted'; externalId: string; url: string; thenReconnect?: boolean }
  /** Provably nothing left this machine, or the network answered before writing anything and trying again is safe. */
  /**
   * `staleMedia`: the network refused the create because it no longer knows an upload saved earlier
   * (`network_media_id`), or an upload in parts (`uploadSession`) that ended before any video came of it. Nothing was
   * written: the engine forgets the saved uploads and the upload, and the next try uploads again.
   */
  | { kind: 'not_sent'; detail: string; staleMedia?: boolean }
  /** A definite refusal: it will not work unchanged. */
  | { kind: 'rejected'; problem: Problem; detail: string }
  /**
   * The sign-in was refused before anything was written. `expired`: a refresh may help. `movedTo`: the network says
   * the account now has a new id (a Telegram group that became a supergroup); the engine follows it once with
   * `canPostIn`, and asks the person to reconnect only if the account cannot post there.
   */
  | { kind: 'auth'; expired: boolean; problem: Extract<Problem, 'needs_reconnecting' | 'account_cannot_post'>; detail: string; movedTo?: string }
  /**
   * The network refused before writing and said when to come back. `fromEdge`: the refusal came from in front of the
   * network (no code of its own: a block of Builtiz's address), so it is Builtiz's to fix, not the person's. After a day
   * of such refusals of one post (`EDGE_TRIES`), the engine holds the network and tells the owner (`held_by_builtiz`).
   */
  | { kind: 'limited'; retryAt: Date; detail: string; fromEdge?: boolean }
  /** The request may have reached the network: never send again without a check. */
  | {
      kind: 'unknown';
      detail: string;
      /** The receipt conflicts with the request. Looking for the same words cannot settle it. */
      needsConfirmation?: boolean;
      /** A moved Discord webhook must stop receiving posts even if its receipt was incomplete. */
      thenReconnect?: boolean;
      /**
       * The network says these words are already on the account (X's duplicate refusal): maybe an earlier try of ours.
       * The engine looks back this far at once, and settles the post by what it finds.
       */
      alreadyThere?: { lookBackMs: number };
    }
  /**
   * Refused before writing because of Builtiz's own account at the network, not the person's (X: no credit left).
   * The post waits until `retryAt`, and the instance's owner is told once.
   */
  | { kind: 'held_by_builtiz'; retryAt: Date; detail: string }
  /**
   * The network took the post and is still finishing it (TikTok downloads, processes and moderates a video): not yet
   * posted. `postKey` is the network's own name for the post, the one a check reads; the engine saves it in the same
   * write that marks the post Checking, and the check (`findPost`) settles it.
   */
  | { kind: 'processing'; postKey: string; detail: string }
  /**
   * Refused before anything was sent because of a choice only the person can change (`HELD_PROBLEMS`): the post waits
   * on hold for them. Unlike `auth`, the account's sign-in is fine and is left as it is.
   */
  | { kind: 'held'; problem: HeldProblem; detail: string };

/** The problems a connector may answer as `held`. */
export const HELD_PROBLEMS = ['network_choice_changed', 'video_too_long', 'account_not_private', 'cannot_post_now'] as const satisfies readonly Problem[];
export type HeldProblem = (typeof HELD_PROBLEMS)[number];

/**
 * What a check answers of a post the network took and was still finishing (`processing`): `pending`, not finished yet,
 * so the post stays Checking and is read again soon; or `failed`, the network says it posted nothing, with why.
 */
/**
 * What one account may choose for a post now (TikTok's `creator_info`): its nickname, the choices of who can see it
 * that Builtiz offers (before TikTok's audit only "Only you", and none for a public account), the interactions the
 * account turned off, and its longest video. `mustBePrivate`: TikTok takes no post of this account until it is private.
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

export type CheckAnswer = Found | 'absent' | 'cannot_check' | 'resume' | 'pending' | { failed: Extract<Problem, 'video_refused' | 'fetch_failed' | 'refused' | 'account_cannot_post'>; detail: string };

/** One HTTP answer, whatever its status. */
export interface HttpAnswer {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * Thrown by `Http.request` when no answer came. `sent` is false only when the
 * connection provably never opened, so nothing can have reached the network.
 */
export class HttpFailure extends Error {
  constructor(
    readonly sent: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'HttpFailure';
  }
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  /** A JSON value, or raw bytes with their own content type in `headers`. */
  json?: unknown;
  bytes?: Uint8Array;
  /**
   * Bytes read as they are sent, never held whole (a video of up to 1 GB on a worker with 512 MB): `length` is
   * sent as the body's size, and the stream must hold exactly that many bytes.
   */
  stream?: { length: number; body: AsyncIterable<Uint8Array> };
  timeoutMs: number;
  /** The most bytes of answer to read. More is a failure, unless `cut` is set: then the answer stops there. */
  maxBytes?: number;
  cut?: boolean;
  signal?: AbortSignal;
}

/**
 * The one way a connector reaches a network. The engine supplies it, so "was
 * it sent" is decided in one place, and an address a person or a web page
 * named can never lead to a machine inside our own network.
 */
export interface Http {
  request(request: HttpRequest): Promise<HttpAnswer>;
}

export interface BaseContext {
  http: Http;
  /** DNS TXT records of a name, each record's pieces joined. Empty when there are none. */
  resolveTxt(name: string): Promise<string[]>;
  now(): Date;
}

/** The sign-in a connector keeps for one social account. Stored encrypted; its shape is the connector's own. */
export type Secrets = Record<string, string>;

/** A social account as a connector knows it. */
export interface NetworkAccount {
  /** The account's permanent id at the network. A handle can change; this cannot. */
  networkAccountId: string;
  handle: string;
  /** The name the person shows on the network. May be empty. */
  name: string;
  /** Where the account's data lives, when the network has such a thing. */
  serverUrl: string;
  /** The address of the picture the person shows on the network, when they have one. */
  avatarUrl?: string | null;
  /**
   * The name its posts show as sent by, when it is not the account's own (a Telegram group: the person's bot). Read
   * at connect. Null or absent: the account's name.
   */
  senderName?: string | null;
}

/**
 * Builtiz's own app on one server of a network where every server registers apps itself (Mastodon). Registered
 * the first time someone from that server connects, kept in `server_apps`, and handed to the connector by the engine.
 */
export interface ServerApp {
  serverUrl: string;
  clientId: string;
  clientSecret: string;
}

/** What the engine hands a connector besides the network's reach: Builtiz's app on the account's server, where there is one. */
export interface AppContext extends BaseContext {
  app?: ServerApp | undefined;
}

export interface CallContext extends AppContext {
  account: NetworkAccount;
  secrets: Secrets;
}

/**
 * What a check for a lost reply knows of the post. `postKey`: the key saved before sending. `text` and `sentAfter`:
 * for a network checked by its words (`check: 'words'`), the words sent and the post's time; nothing of ours is
 * sent before that time, so a post with the same words from before it is never taken as ours.
 * `sentAfter` is the database's time to the millisecond; a network whose times are coarser (whole seconds) or whose
 * clock runs behind allows a few seconds before it, said in its own `rules.ts`, never more than a minute.
 */
export interface PostLookup {
  postKey: string;
  text: string;
  sentAfter: Date;
  /**
   * When the last try went to the network, where Builtiz knows it. A network that waits a while for a sent post to
   * show reads that wait from the later of it and `sentAfter` (a post sent an hour late after a limit is still new).
   * Never a reason to look earlier than `sentAfter`.
   */
  triedAt?: Date;
  /**
   * How many images the post went out with, when it has any. A network checked by its words takes a post as ours
   * only when it also holds this many images, so the same words posted by hand with other images are never ours.
   */
  imageCount?: number;
  /** The post's own choices at the network (YouTube's video title), read by a network that matches by them. */
  networkDetails?: Record<string, unknown>;
  /** Where the post's file was being sent in parts, when `prepare` named such an address (`Content.uploadSession`). */
  uploadSession?: string;
  /** The size of the post's video in bytes, when it has one: asking an upload session names the whole size. */
  videoBytes?: number;
}

/** Why a network leaves an account out of a post before Schedule. Each has one sentence a person sees. */
export const SCHEDULE_PROBLEMS = [
  /** This month's allowance of a kind of post is used (X: posts with links). */
  'allowance_used',
  /** The account's posts for the day are used (X: 25 a day, 10 in its first week). */
  'daily_cap',
  /** The plan in force has no posts on this network (Free has no X). The engine says it before the connector is asked. */
  'needs_plan',
  /** The plan's posts on this network for that month are used (X's monthly posts; Free's 15 elsewhere). */
  'plan_used',
] as const;
export type ScheduleProblem = (typeof SCHEDULE_PROBLEMS)[number];

/** What an allowance counts. Each has one sentence a person sees. */
export const ALLOWANCE_KINDS = ['link_posts'] as const;
export type AllowanceKind = (typeof ALLOWANCE_KINDS)[number];

/**
 * A network's answer before Schedule. `fits`, with what it uses of an allowance when it uses one ("This is post 1
 * of your 25 X posts with links. The count starts again …", with `monthUntil`); or `left_out`, with why, and when it fits again where that is known.
 */
export type ScheduleCheck =
  | {
      kind: 'fits';
      /** `images`: the post is counted for its images alone (no link in its words), so its words can say why. */
      uses?: { kind: AllowanceKind; used: number; of: number; images?: boolean } | undefined;
      /** What the post uses of the plan's posts that month, when `ScheduleInput.plan` was given. */
      planUses?: { used: number; of: number } | undefined;
      /** With `uses` or `planUses`: when the month they count in ends (the person's own month), so their words can name it. */
      monthUntil?: Date | undefined;
    }
  | {
      kind: 'left_out';
      problem: ScheduleProblem;
      until: Date | null;
      /** For a monthly count (`plan_used`, `allowance_used`): when the full month started, so its words can name it. */
      from?: Date;
      /** A day full at a smaller count because the account is new to Builtiz (X: 10 a day for 7 days): that count. */
      firstWeekPerDay?: number;
      /** `allowance_used` counted by the person's plan (billing on), not by the account's own count: said as the plan's. */
      planCount?: boolean;
      /**
       * `allowance_used` for a post with images (X counts one as a post with a link): `alone` when its words hold no
       * link, so posting it without them fixes it; `and_link` when they do, so both must go.
       */
      images?: 'alone' | 'and_link';
    };

/** What a check before Schedule is given: the account, the words, and the account's posts from a time on. */
export interface ScheduleInput {
  account: NetworkAccount;
  /** When the account was connected to Builtiz (again, after a disconnect): a count may be smaller in its first days (X: 10 a day for 7 days). */
  connectedAt: Date;
  text: string;
  /** The images the post goes with there (none: left out). X counts a post with images as a post with a link. */
  imageCount?: number;
  /** When the post would go. */
  publishAt: Date;
  now: Date;
  /**
   * The account's live posts (scheduled, on their way, or posted) with a time from `since` on, the post being
   * checked not among them, each with its images. Read by the engine; the connector counts them its own way.
   */
  postsSince(since: Date): Promise<Array<{ text: string; publishAt: Date; imageCount?: number }>>;
  /**
   * The person's month that holds an instant, for every count by the month (X's posts with links, a plan's posts):
   * the plan's month, or without a plan the months from the person's sign-up (Register 11 Dec 2026, 8 and 12). The
   * engine says it; a connector never counts months itself.
   */
  month(at: Date): { start: Date; next: Date };
  /**
   * The person's plan, where billing counts this account's posts: its monthly counts replace the connector's own
   * defaults (X: 25 posts with links per account), and are counted across the plan, not the one account. Left out:
   * no plan counts here (billing off, or the account not in it), and the connector counts as before.
   */
  plan?: PlanCount | undefined;
}

/** A plan's monthly counts for one network, and the plan's posts there, read by the engine. */
export interface PlanCount {
  /** Posts a month on this network across the plan. */
  postsPerMonth: number;
  /** Of those, posts with a link (X). */
  linkPostsPerMonth: number;
  /** The plan's live posts on this network (every social account of the person) from `since` on, the post being checked not among them, each with its images. */
  postsSince(since: Date): Promise<Array<{ text: string; publishAt: Date; imageCount?: number }>>;
}

/**
 * One image of a post, in the post's order. It comes as its bytes, already checked against what was stored and made
 * to fit the network's `images.maxBytes`, or as `networkMediaId`: what the network called an earlier upload of it
 * that is still fresh (`images.keptSeconds`), to be used again without a new upload. Never both.
 */
export interface ContentMedia {
  /** Builtiz's id of the file: what `prepare` names when it answers an upload to save. */
  id: string;
  contentType: string;
  width: number;
  height: number;
  /** The image description (the network's "alt text"). May be empty. */
  description: string;
  bytes?: Uint8Array;
  networkMediaId?: string;
  /**
   * Where the network fetches the file from, for a network that takes images by address (`ImageRules.byAddress`,
   * Threads): Builtiz's own address for this post's image, answering only while the post is being sent. It holds a
   * mark that stands for a key: never put it in a detail, a log line or an answer.
   */
  url?: string;
  /** A video's length, in milliseconds (`media.duration_ms`). Left out for an image. */
  durationMs?: number;
}

/**
 * The video of a post, read from storage as it is sent, never held whole. `open(start)` reads the stored file from
 * byte `start` to its end (a resumed upload sends only what the network does not have yet).
 */
export interface ContentVideo {
  id: string;
  contentType: string;
  bytes: number;
  width: number;
  height: number;
  durationMs: number;
  open(start: number, signal?: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
}
export interface Content {
  text: string;
  /**
   * The person used Bold or Italic in these words (`formatted` on the post), so `**` and `*` are marks, not stars
   * (`marks.ts`). A network whose rules take marks as `entities` is sent the words without them; any other network
   * gets the words as typed. False or left out: every star is a star.
   */
  formatted?: boolean;
  /** The post's images, when it has any. Only a connector whose rules have `images` is given them. */
  media?: ContentMedia[];
  /** The post's video, when it has one. Only a connector whose rules have `video` is given it. */
  video?: ContentVideo;
  /** The network's own choices for the post (`posts.network_details`), in the network's own shape: YouTube's title; TikTok's who can see it, interactions and
   * disclosure. Each network reads its own shape and refuses one it cannot read. Left out: none were chosen. */
  networkDetails?: Record<string, unknown>;
  /**
   * Where an earlier try of this post began sending its file in parts (YouTube's upload session), as `prepare` named
   * it. A connector given one never opens a new one: the earlier one may still finish.
   */
  uploadSession?: string;
}

/** An upload `prepare` made that the network keeps for a while: saved before the create, and used again by a retry while fresh. */
export interface SavedUpload {
  id: string;
  networkMediaId: string;
}

/**
 * A renewal that also tells when the sign-in now ends, where a network renewed by Builtiz still has an end it does
 * not move (a private Threads profile's 90 days). `signInEndsAt` is written to the account, as at a connect, so the
 * person is reminded a week before; null: no end. A renewal that answers bare secrets leaves the date as it was.
 * The date is the network's own fixed end, the same instant at every renewal until the end really moves (never
 * "now plus a time"): a changed date sends its reminder again.
 */
export interface Renewal {
  secrets: Secrets;
  /** Left out: the date stays as it was. */
  signInEndsAt?: Date | null;
  /**
   * The account's name, handle and picture, read again with the renewal (YouTube, whose rules keep them only
   * `profileDays`): written to the account, with the time they were read. Left out: they stay as they were.
   */
  profile?: Pick<NetworkAccount, 'name' | 'handle' | 'avatarUrl'>;
}

/**
 * What a `refresh` answered, read one way. Secrets hold only strings, so an object under `secrets` is a `Renewal`.
 * A date that is missing or not a real date names nothing (`signInEndsAt` left out): the date stays as it was, and
 * the new secrets are still saved.
 */
export function renewalOf(answer: Secrets | Renewal): { secrets: Secrets; signInEndsAt?: Date | null; profile?: Renewal['profile'] } {
  const renewal = answer as Partial<Renewal>;
  if (typeof renewal.secrets !== 'object' || renewal.secrets === null) return { secrets: answer as Secrets };
  const profile = renewal.profile && typeof renewal.profile.name === 'string' && typeof renewal.profile.handle === 'string' ? { profile: renewal.profile } : {};
  const ends = renewal.signInEndsAt;
  if (ends === null) return { secrets: renewal.secrets, signInEndsAt: null, ...profile };
  if (ends instanceof Date && Number.isFinite(ends.getTime())) return { secrets: renewal.secrets, signInEndsAt: ends, ...profile };
  return { secrets: renewal.secrets, ...profile };
}

export type VerifiedCapability = 'publish' | 'read_profile' | 'read_posts' | 'upload_media';

/** Map only allowlisted provider scopes. Missing or unexpected scopes supply no evidence. */
export function capabilitiesFromScopes(
  scopes: readonly string[] | undefined,
  expected: Partial<Record<VerifiedCapability, readonly string[]>>,
): VerifiedCapability[] {
  return (Object.keys(expected) as VerifiedCapability[]).filter((capability) =>
    expected[capability]?.some((scope) => scopes?.includes(scope)),
  );
}

/** What a connect answers: the account, the sign-in to store, and when the network will stop accepting it. */
export interface Connection {
  /** Only capabilities explicitly confirmed by the provider during this connection. */
  verifiedCapabilities?: VerifiedCapability[];
  account: NetworkAccount;
  secrets: Secrets;
  /** The Discord server that contains the channel selected at sign-in. */
  discordGuildId?: string;
  /** When the sign-in ends unless the person signs in again. Null when Builtiz renews it (`renewal: 'builtiz'`), unless a renewal names an end (`Renewal`). */
  signInEndsAt: Date | null;
  /**
   * Where the network cannot tell at connect whether the sign-in ends (a Threads profile: only a private one's ends,
   * 90 days on): the end it has if it does. Builtiz writes it only when the account already had an end, found by a
   * renewal, so a reconnect of a private profile shows its new end at once.
   */
  possibleSignInEndsAt?: Date;
  /** The account's own text limit, where it differs from its network's (a Mastodon server's, X Premium's). */
  textMax?: number | null;
  /**
   * The id the person asked for, when the network had moved it to `account.networkAccountId` (a Telegram group that
   * became a supergroup). A Builtiz account kept under the old id is the same one: it is moved, never doubled.
   */
  movedFrom?: string;
}

/** What `prepare` built: everything `publish` needs, so the create is one call. */
export type Prepared = Record<string, unknown>;

/**
 * A post the network holds. `text`: the words it holds, when they are not the post's (a post that went out before the
 * person's edit reached it); Builtiz records them, so the screen says the earlier text was posted.
 */
export type Found = { externalId: string; url: string; text?: string };

/** A chat a bot was added to: its id, its name, and its @name when it is public. */
export interface FoundChat {
  id: string;
  title: string;
  username: string | null;
  kind: 'channel' | 'group';
}

export interface Connector {
  readonly network: Network;
  readonly rules: NetworkRules;
  /**
   * True for a network whose connector is not written yet: a folder the shared base made for a network's own pull
   * request to fill. It is never offered, whatever the environment holds.
   */
  readonly notBuilt?: boolean;
  /**
   * Connect with what the person typed (`signIn: 'app-password'`): checks it and signs in. Throws
   * `ConnectRefused`. Never keeps the password.
   */
  connect?(input: { handle: string; password: string }, ctx: BaseContext): Promise<Connection>;
  /**
   * The server of a person's address on the network (`signIn: 'network-page-by-address'`): `@name@server` answers
   * `https://server`, the bare origin in lower case (no path, no slash at the end): any other shape is refused as
   * `address_not_found`. Throws `ConnectRefused` (`address_shape`, `address_not_found`, `network_unreachable`).
   */
  findServer?(address: string, ctx: BaseContext): Promise<string>;
  /**
   * Registers Builtiz as an app on one server (`signIn: 'network-page-by-address'`), with `returnTo` as its return
   * address. Called once per server: the engine keeps what it answers in `server_apps`.
   */
  registerApp?(serverUrl: string, returnTo: string, ctx: BaseContext): Promise<{ clientId: string; clientSecret: string }>;
  /**
   * The scopes `registerApp` registers with. A server lets an app ask only for the scopes it was registered with, so
   * the engine registers again on a server whose app it registered with other ones.
   */
  readonly appScopes?: string;
  /**
   * The address of the network's own sign-in page. `state` comes back unchanged with the person; `returnTo` is
   * where the network sends them, and must be one the network has on its list. `codeChallenge`: the S256 challenge
   * of a verifier the engine keeps for the return (PKCE), for a network that takes one. `app`: Builtiz's app on the
   * person's server, and `address` what the person typed (`network-page-by-address`).
   */
  signInAddress?(input: { state: string; returnTo: string; codeChallenge: string; app?: ServerApp | undefined; address?: string | undefined }): string;
  /**
   * Finishes a connect when the network sent the person back with a code. Throws `ConnectRefused`. The code is
   * used once and never kept. `codeVerifier`: the verifier of the challenge sent with the person. `alreadyHere`: the
   * Builtiz account already has an account on this network, so the network's grant may be the one it posts with.
   * `accountsHere`: the network's ids of the accounts on this network the Builtiz account has connected (a disconnected
   * one is not here, so it can be picked again), and
   * `reconnecting` the one this connect was started for: a network that hands back several accounts at once picks by them.
   */
  finishConnect?(
    input: { code: string; returnTo: string; codeVerifier: string; app?: ServerApp | undefined; alreadyHere?: boolean; accountsHere?: string[]; reconnecting?: string | undefined },
    ctx: BaseContext,
  ): Promise<Connection>;
  /**
   * The chats a bot was added to lately, for the person to pick one (Telegram: from the bot's own updates, kept 24
   * hours). `secret` is what the person pasted (the bot's token); nothing is kept. Throws `ConnectRefused`.
   */
  findChats?(secret: string, ctx: BaseContext): Promise<FoundChat[]>;
  /**
   * Whether the account's sign-in may post in `networkAccountId`, the new id a send answered as `movedTo`. Reads only,
   * never posts. Throws when the network could not be asked.
   */
  canPostIn?(ctx: CallContext, networkAccountId: string): Promise<boolean>;
  /** True when the sign-in should be renewed before it is used at `now`. */
  needsRefresh(secrets: Secrets, now: Date): boolean;
  /**
   * Renews the sign-in. Throws `SignInEnded` when the network refuses it for good; any other error may be tried again.
   * Answers the new secrets, or a `Renewal` when the renewal also tells when the sign-in now ends.
   */
  refresh(account: NetworkAccount, secrets: Secrets, ctx: AppContext): Promise<Secrets | Renewal>;
  /**
   * The picture the account shows on the network now, read with its sign-in: an https address, or null when it shows
   * none. Read again when the saved address stopped loading in a person's browser: Meta's and TikTok's addresses are
   * signed and stop working within days, LinkedIn's within weeks, and Bluesky's and Mastodon's change when the person
   * changes their picture. Reads only. Throws when the network could not be asked or refused: the saved one then stays.
   */
  readPicture?(ctx: CallContext): Promise<string | null>;
  /** Confirms the stored account identity and nonempty username through a fresh read with its sign-in. */
  confirmProfile?(ctx: CallContext): Promise<boolean>;
  /** Ends the sign-in at the network, where the network allows. */
  signOut(account: NetworkAccount, secrets: Secrets, ctx: AppContext): Promise<void>;
  /**
   * Whether the account can take one more post (`checksBeforeSchedule`): an allowance or a daily cap. Asked by the
   * rail before the press and by Schedule itself, under a lock on the account so two drafts cannot both take the
   * last one. Never calls the network.
   */
  beforeSchedule?(input: ScheduleInput): Promise<ScheduleCheck>;
  /** A key for a new post, chosen before anything is sent, so the post can be found again by it. */
  newPostKey(): string;
  /**
   * Everything before the create: marks links, builds the link preview. It can run twice and never creates a
   * post. It answers an `Outcome` only to say the post cannot be sent. `postKey`: the network named the post
   * itself (Threads: the container's id); the engine saves it before `publish`, in place of its own key, and it is
   * what a check reads. `postKey` here is the key saved so far.
   *
   * Images: an upload that is separate from the create happens here, so nothing is uploaded after the post is armed.
   * An upload that fails answers `not_sent` (or `limited`, `auth`), never a post without its image. `signal` is the
   * clock of the extras (30 seconds between them); an upload runs on `uploadSignal`, the job's own, so slow extras
   * never cut an upload short. `uploads`: what the network called each new upload, where it keeps them
   * (`images.keptSeconds`); the engine saves them before the create. `uploadSession`: an address where the network
   * takes the post's file in parts (YouTube), opened here and saved by the engine, encrypted, before anything is sent
   * to it; given back as `Content.uploadSession` on every later try, so no second one is ever opened.
   */
  prepare(
    ctx: CallContext,
    content: Content,
    signal?: AbortSignal,
    postKey?: string,
    uploadSignal?: AbortSignal,
  ): Promise<{ prepared: Prepared; postKey?: string | undefined; uploads?: SavedUpload[] | undefined; uploadSession?: string | undefined } | Exclude<Outcome, { kind: 'posted' }>>;
  /**
   * A network that builds the post first and asks Builtiz to wait until it is ready (`publishWaitSeconds`, Threads'
   * container): the wait happens here, after `prepare` and before anything is armed, on a clock of its own, so
   * slow extras never shorten it and a long wait never lends the extras more time. `postKey` is the post's key as
   * saved (the network's own name for it, when `prepare` gave one). Answers an `Outcome` only to say the post cannot
   * be sent. Stops when `signal` aborts.
   */
  waitUntilReady?(ctx: CallContext, prepared: Prepared, postKey: string, signal: AbortSignal): Promise<void | Exclude<Outcome, { kind: 'posted' }>>;
  /** One create call. Never retries. */
  publish(ctx: CallContext, prepared: Prepared, postKey: string, signal?: AbortSignal): Promise<Outcome>;
  /**
   * Removes a post from the network: by its key where the network takes our key (Bluesky), else by the id the
   * network answered (LinkedIn). Used by the live check only: Builtiz does not delete a person's posts.
   */
  deletePost?(ctx: CallContext, keyOrId: string): Promise<void>;
  /**
   * Reads the post back: by its key (`check: 'exact'`), or by its words among the account's newest posts sent
   * after the post's time (`check: 'words'`). Throws on a read that failed, so the check is tried again.
   * `resume`: the post is not on the network yet, and its file was sent in part to an upload the network still holds
   * open (`uploadSession`): nothing else can make it appear, and only the same upload may finish it. The engine sends
   * it again, under a new claim, and the connector sends only the rest of the file to that same upload.
   */
  findPost(ctx: CallContext, lookup: PostLookup): Promise<Found | 'absent' | 'cannot_check' | 'resume'>;
  /**
   * A post that replaces one whose send may still land goes out under that earlier post's key, where the network
   * still holds what was made under it ready and unsent (Instagram's container, which its publish names): the new
   * send and a late one of the earlier post are then publishes of one container: one post, where the network publishes a container once (Meta's pages do not say). The engine gives
   * the new post that key before anything is made, and `prepare` uses what the key names or makes it anew.
   */
  sendsUnderEarlierKey?: true;
  /**
   * What became of an upload in parts that an earlier post opened, asked before the post that replaces it sends
   * anything (YouTube; "It's not there", then Schedule again). The post it made; `none` when it made none and no
   * longer can (it ended, was ended by this call, waits for bytes nobody will send, or answers a refusal before and after it was asked to end, taken as what it ended with); `may_finish`
   * when it holds every byte, could not be ended, and may still become a post. Throws when it could not be asked.
   */
  earlierUpload?(ctx: CallContext, upload: { uploadSession: string; videoBytes: number }): Promise<Found | 'none' | 'may_finish'>;
  /**
   * For a network whose create answers `processing`: reads the post the network is still finishing, by the key it
   * named. Used by the check in place of `findPost` (`CheckAnswer`). Throws on a read that failed, so it is tried again.
   */
  checkProcessing?(ctx: CallContext, lookup: PostLookup): Promise<CheckAnswer>;
  /**
   * For a network whose choices belong to the account (TikTok): what this account may choose now, read from the
   * network each time, for the network's tab and its Schedule dialog. Throws `PassExpired` when the network refuses
   * the pass, so the caller renews and reads again; throws on any other failure.
   */
  accountChoices?(ctx: CallContext): Promise<AccountChoices>;
  /**
   * On a network read by key (`check: 'exact'`), the read for a post that has no key: one restored from a backup made
   * before it was sent (docs/backup-and-restore.md). Looks for the post's exact words among the account's own posts
   * created at or after `sentAfter`. It answers `absent` only when it read every post back to `sentAfter`; when
   * there are more than it reads, `cannot_check`, and the person is asked. A network without it cannot say. Throws on a
   * read that failed.
   */
  findPostByWords?(ctx: CallContext, lookup: Pick<PostLookup, 'text' | 'sentAfter' | 'imageCount'>): Promise<Found | 'absent' | 'cannot_check'>;
}
