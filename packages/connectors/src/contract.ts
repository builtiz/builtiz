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
] as const;
export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

export class ConnectRefused extends Error {
  constructor(
    readonly problem: ConnectProblem,
    /** For the log and support. Never holds a password or a pass. */
    detail: string,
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
  ) {
    super(detail);
    this.name = 'SignInEnded';
  }
}

/** What one create call led to. `detail` is the network's own text, kept for support and never shown. */
export type Outcome =
  | { kind: 'posted'; externalId: string; url: string }
  /** Provably nothing left this machine, or the network answered before writing anything and trying again is safe. */
  | { kind: 'not_sent'; detail: string }
  /** A definite refusal: it will not work unchanged. */
  | { kind: 'rejected'; problem: Problem; detail: string }
  /** The sign-in was refused before anything was written. `expired`: a refresh may help. */
  | { kind: 'auth'; expired: boolean; problem: Extract<Problem, 'needs_reconnecting' | 'account_cannot_post'>; detail: string }
  /** The network refused before writing and said when to come back. */
  | { kind: 'limited'; retryAt: Date; detail: string }
  /** The request may have reached the network: never send again without a check. */
  | { kind: 'unknown'; detail: string };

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
}

export interface CallContext extends BaseContext {
  account: NetworkAccount;
  secrets: Secrets;
}

export interface Content {
  text: string;
}

/** What a connect answers: the account, the sign-in to store, and when the network will stop accepting it. */
export interface Connection {
  account: NetworkAccount;
  secrets: Secrets;
  /** When the sign-in ends unless the person signs in again. Null when Builtiz renews it (`renewal: 'builtiz'`). */
  signInEndsAt: Date | null;
}

/** What `prepare` built: everything `publish` needs, so the create is one call. */
export type Prepared = Record<string, unknown>;

export type Found = { externalId: string; url: string };

export interface Connector {
  readonly network: Network;
  readonly rules: NetworkRules;
  /**
   * Connect with what the person typed (`signIn: 'app-password'`): checks it and signs in. Throws
   * `ConnectRefused`. Never keeps the password.
   */
  connect?(input: { handle: string; password: string }, ctx: BaseContext): Promise<Connection>;
  /**
   * The address of the network's own sign-in page (`signIn: 'network-page'`). `state` comes back unchanged with
   * the person; `returnTo` is where the network sends them, and must be one the network has on its list.
   */
  signInAddress?(input: { state: string; returnTo: string }): string;
  /**
   * Finishes a connect when the network sent the person back with a code. Throws `ConnectRefused`. The code is
   * used once and never kept.
   */
  finishConnect?(input: { code: string; returnTo: string }, ctx: BaseContext): Promise<Connection>;
  /** True when the sign-in should be renewed before it is used at `now`. */
  needsRefresh(secrets: Secrets, now: Date): boolean;
  /** Renews the sign-in. Throws `SignInEnded` when the network refuses it for good; any other error may be tried again. */
  refresh(account: NetworkAccount, secrets: Secrets, ctx: BaseContext): Promise<Secrets>;
  /** Ends the sign-in at the network, where the network allows. */
  signOut(account: NetworkAccount, secrets: Secrets, ctx: BaseContext): Promise<void>;
  /** A key for a new post, chosen before anything is sent, so the post can be found again by it. */
  newPostKey(): string;
  /**
   * Everything before the create: marks links, builds the link preview. It can run twice and never
   * creates a post. It answers an `Outcome` only to say the post cannot be sent.
   */
  prepare(ctx: CallContext, content: Content, signal?: AbortSignal): Promise<{ prepared: Prepared } | Exclude<Outcome, { kind: 'posted' }>>;
  /** One create call. Never retries. */
  publish(ctx: CallContext, prepared: Prepared, postKey: string, signal?: AbortSignal): Promise<Outcome>;
  /**
   * Removes a post from the network: by its key where the network takes our key (Bluesky), else by the id the
   * network answered (LinkedIn). Used by the live check only: Builtiz does not delete a person's posts.
   */
  deletePost?(ctx: CallContext, keyOrId: string): Promise<void>;
  /** Reads the post back by its key. Throws on a read that failed, so the check is tried again. */
  findPost(ctx: BaseContext & { account: NetworkAccount }, postKey: string): Promise<Found | 'absent' | 'cannot_check'>;
}
