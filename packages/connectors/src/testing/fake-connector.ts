import { SignInEnded, type CheckAnswer, type Connector, type Content, type Found, type Outcome, type PostLookup, type SavedUpload, type ScheduleCheck, type ScheduleInput } from '../contract.js';
import type { ImageRules, NetworkRules } from '../rules-shape.js';

/** What the next create call on the fake network does. `held`: Builtiz's own account there cannot post (X out of credit). */
export type FakePrepare = 'held' | 'takedown' | 'choice_changed';
export type FakeCreate = 'processing' | 'processing_lost' | 'ok' | 'stale_media' | 'stored_limited' | 'lost_reply' | 'unknown_unsent' | 'not_sent' | 'expired' | 'limited' | 'refused' | 'takedown' | 'held' | 'choice_refused';

export interface FakeOptions {
  /** A network read by key (`exact`) that can also look for a post by its words (`findPostByWords`), as Bluesky can. */
  wordsRead?: boolean;
  /** The network names each post itself in `prepare` (Threads' container id), and that name is the post's key. */
  networkKey?: boolean;
  /** The network's refusals come before it writes (`refusesBeforeWriting`, as X). */
  refusesBeforeWriting?: boolean;
  /** How long `prepare` takes over the post's extras (mentions looked up, a link preview). */
  extrasMs?: number;
  /** How long `prepare` waits before the post is ready, as Threads does between its container and the publish. */
  prepareWaitMs?: number;
  /** Seconds the rules allow for that wait (`publishWaitSeconds`). */
  publishWaitSeconds?: number;
  /** One account per post (`onePerPost`). */
  onePerPost?: boolean;
  /** A check before Schedule: at most this many posts a day per account. */
  perDay?: number;
  /** The network takes images, uploaded apart from the create. With `keptSeconds` it keeps an upload for a retry. */
  images?: ImageRules;
  /** How long one upload takes. */
  uploadMs?: number;
  /**
   * The network finishes a post after its create (TikTok): a create scripted `processing` answers the network's own
   * name for it, and `checkProcessing` reads it by that name. A post under any other key cannot be read.
   */
  processing?: boolean;
}

/**
 * A connector for a network that does not exist, in memory. It stands in for any network's shape in the shared
 * tests: `check: 'exact'` reads a post back by its key, `words` by its words and time among the newest posts, and
 * `none` cannot read a post back at all.
 */
export class FakeConnector implements Connector {
  readonly network = 'bluesky' as const;
  readonly rules: NetworkRules;
  /** The keys of the posts the network holds. */
  readonly stored: string[] = [];
  /** Every post the network holds, with its words and when it arrived: what a check by words reads. */
  readonly posts: Array<{ key: string; text: string; at: Date; images?: string[] }> = [];
  /** Every image uploaded, in order: its id on the network and what arrived. */
  readonly uploads: Array<{ networkMediaId: string; mediaId: string; bytes: number; contentType: string; description: string }> = [];
  /** When set, the next upload fails as a network that could not be reached. */
  uploadFailsOnce = false;
  /** The signals the last `prepare` was given: the extras' and the uploads'. */
  lastSignals: { extras?: AbortSignal | undefined; uploads?: AbortSignal | undefined } = {};
  creates = 0;
  refreshes = 0;
  prepares = 0;
  signedIn = true;
  /** When set, a renewal also says when the sign-in now ends (null: no end), as Threads does for a private profile. */
  renewalEndsAt: Date | null | undefined = undefined;
  /** When set, the next renewal fails with this error, as a network that asks Builtiz to wait does. */
  refreshFailsOnce: Error | undefined = undefined;
  /** When set, a check finds the post under these words, as a network holding words the person changed afterwards. */
  foundAs: string | undefined = undefined;
  /** What the last check was asked. */
  lastLookup: PostLookup | undefined = undefined;
  /** Each connect gives a new pass, as a real network does. */
  connects = 0;
  /** What a post the network is finishing reads as, by its name (`processing`): set by a test as the network moves on. */
  readonly finishing = new Map<string, 'pending' | 'done' | 'done_unnamed' | Exclude<CheckAnswer, string | { externalId: string }>>();
  private readonly script: FakeCreate[] = [];
  /** What the next `prepare` answers instead of a prepared post: `held`, Builtiz's own account cannot post. */
  private readonly prepareScript: FakePrepare[] = [];
  private keys = 0;
  private readonly options: FakeOptions;

  /** Only on a network made with `wordsRead`: the read for a post that has no key. */
  findPostByWords?: (ctx: unknown, lookup: Pick<PostLookup, 'text' | 'sentAfter' | 'imageCount'>) => Promise<Found | 'absent' | 'cannot_check'>;

  constructor(check: 'exact' | 'words' | 'none' = 'exact', options: FakeOptions = {}) {
    this.options = options;
    if (options.wordsRead) {
      this.findPostByWords = async (_ctx, lookup) => {
        const match = this.posts.find((post) => post.text === lookup.text && post.at.getTime() >= lookup.sentAfter.getTime() && (post.images?.length ?? 0) === (lookup.imageCount ?? 0));
        return match ? { externalId: `fake:${match.key}`, url: `https://fake.example/${match.key}` } : 'absent';
      };
    }
    this.rules = {
      name: 'Fake',
      text: { max: 280, count: 'seen' },
      linkPreview: 'none',
      check,
      signIn: 'app-password',
      renewal: 'builtiz',
      color: null,
      readOn: '2026-11-22',
      ...(options.publishWaitSeconds !== undefined ? { publishWaitSeconds: options.publishWaitSeconds } : {}),
      ...(options.onePerPost ? { onePerPost: true } : {}),
      ...(options.refusesBeforeWriting ? { refusesBeforeWriting: true } : {}),
      ...(options.perDay !== undefined ? { checksBeforeSchedule: true } : {}),
      ...(options.images ? { images: options.images } : {}),
    };
  }

  next(...steps: FakeCreate[]): this {
    this.script.push(...steps);
    return this;
  }

  /** The next `prepare` calls answer these instead of a prepared post. */
  nextPrepare(...steps: FakePrepare[]): this {
    this.prepareScript.push(...steps);
    return this;
  }

  /** A post that is on the network without Builtiz having sent it: the person posted the same words by hand. */
  postedByHand(text: string, at: Date, images = 0): void {
    this.posts.push({ key: `by-hand-${this.posts.length}`, text, at, images: Array.from({ length: images }, (_, index) => `by-hand-image-${index}`) });
  }

  newPostKey(): string {
    this.keys += 1;
    return `fake-key-${Date.now()}-${this.keys}`;
  }

  async connect(input: { handle: string }) {
    return { account: { networkAccountId: `fake:${input.handle}`, handle: input.handle, name: '', serverUrl: '' }, secrets: { pass: `fake-pass-connect-${(this.connects += 1)}` }, signInEndsAt: null };
  }

  needsRefresh(secrets: Record<string, string>): boolean {
    return secrets.pass === 'ended';
  }

  async refresh() {
    this.refreshes += 1;
    if (this.refreshFailsOnce) {
      const error = this.refreshFailsOnce;
      this.refreshFailsOnce = undefined;
      throw error;
    }
    if (!this.signedIn) throw new SignInEnded('needs_reconnecting', 'fake refresh refused');
    const secrets = { pass: `fake-pass-${this.refreshes + 1}` };
    return this.renewalEndsAt === undefined ? secrets : { secrets, signInEndsAt: this.renewalEndsAt };
  }

  async signOut() {}

  async beforeSchedule({ publishAt, postsSince }: ScheduleInput): Promise<ScheduleCheck> {
    const perDay = this.options.perDay;
    if (perDay === undefined) return { kind: 'fits' };
    const day = new Date(Date.UTC(publishAt.getUTCFullYear(), publishAt.getUTCMonth(), publishAt.getUTCDate()));
    const next = new Date(day.getTime() + 86_400_000);
    const used = (await postsSince(day)).filter((post) => post.publishAt < next).length;
    return used >= perDay ? { kind: 'left_out', problem: 'daily_cap', until: next } : { kind: 'fits', uses: { kind: 'link_posts', used: used + 1, of: perDay } };
  }

  async prepare(
    _ctx: unknown,
    content: Content,
    signal?: AbortSignal,
    _postKey?: string,
    uploadSignal?: AbortSignal,
  ): Promise<{ prepared: Record<string, unknown>; postKey?: string; uploads?: SavedUpload[] } | Exclude<Outcome, { kind: 'posted' }>> {
    this.prepares += 1;
    this.lastSignals = { extras: signal, uploads: uploadSignal };
    const scripted = this.prepareScript.shift();
    if (scripted === 'held') return { kind: 'held_by_builtiz', retryAt: new Date(Date.now() + 3_600_000), detail: 'answered 402 CreditsDepleted' };
    // The network refuses the sign-in at an upload, before any post is made.
    if (scripted === 'takedown') return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: 'upload answered 401 AccountTakedown' };
    // The person's choice for the network is no longer allowed there: nothing is sent, the post waits for them.
    if (scripted === 'choice_changed') return { kind: 'held', problem: 'network_choice_changed', detail: 'the chosen visibility is no longer offered' };
    await sleep(this.options.extrasMs ?? 0, signal);
    const images: string[] = [];
    const uploads: SavedUpload[] = [];
    for (const image of content.media ?? []) {
      if (image.networkMediaId) {
        images.push(image.networkMediaId);
        continue;
      }
      try {
        await sleep(this.options.uploadMs ?? 0, uploadSignal);
      } catch {
        return { kind: 'not_sent', detail: 'the upload was stopped' };
      }
      if (uploadSignal?.aborted) return { kind: 'not_sent', detail: 'the upload was stopped' };
      if (this.uploadFailsOnce) {
        this.uploadFailsOnce = false;
        return { kind: 'not_sent', detail: 'upload: connect ECONNREFUSED' };
      }
      const networkMediaId = `fake-media-${this.uploads.length + 1}`;
      this.uploads.push({ networkMediaId, mediaId: image.id, bytes: image.bytes?.length ?? 0, contentType: image.contentType, description: image.description });
      images.push(networkMediaId);
      uploads.push({ id: image.id, networkMediaId });
    }
    return { prepared: { text: content.text, images }, ...(this.options.networkKey ? { postKey: `container-${this.prepares}` } : {}), ...(uploads.length > 0 ? { uploads } : {}) };
  }

  async waitUntilReady(_ctx: unknown, _prepared: Record<string, unknown>, _postKey: string, signal: AbortSignal): Promise<void> {
    await sleep(this.options.prepareWaitMs ?? 0, signal);
  }

  async publish(_ctx: unknown, prepared: Record<string, unknown>, postKey: string): Promise<Outcome> {
    this.creates += 1;
    const found = { externalId: `fake:${postKey}`, url: `https://fake.example/${postKey}` };
    const store = () => {
      this.stored.push(postKey);
      this.posts.push({ key: postKey, text: String(prepared.text ?? ''), at: new Date(), images: (prepared.images as string[] | undefined) ?? [] });
    };
    switch (this.script.shift() ?? 'ok') {
      case 'processing': {
        // Taken, and still being finished: it becomes a post only once the network says so.
        const name = `net-${this.creates}`;
        this.finishing.set(name, 'pending');
        this.posts.push({ key: name, text: String(prepared.text ?? ''), at: new Date() });
        return { kind: 'processing', postKey: name, detail: 'answered 200 with a publish id' };
      }
      case 'processing_lost':
        // Taken, and the answer that named it was lost: Builtiz never learns its name.
        this.finishing.set(`net-${this.creates}`, 'pending');
        return { kind: 'unknown', detail: 'socket hang up' };
      case 'stale_media':
        // The network forgot the uploads it was given, and says so before writing anything.
        return { kind: 'not_sent', detail: 'answered 400: unknown media id', staleMedia: true };
      case 'ok':
        store();
        return { kind: 'posted', ...found };
      case 'lost_reply':
        store();
        return { kind: 'unknown', detail: 'socket hang up' };
      case 'unknown_unsent':
        return { kind: 'unknown', detail: 'answered 503' };
      case 'not_sent':
        return { kind: 'not_sent', detail: 'connect ECONNREFUSED' };
      case 'expired':
        return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: 'pass ended' };
      case 'stored_limited':
        // Posted after all, though the network answered a limit (a publish that went through late).
        store();
        return { kind: 'limited', retryAt: new Date(Date.now() + 600_000), detail: 'answered 429' };
      case 'limited':
        return { kind: 'limited', retryAt: new Date(Date.now() + 600_000), detail: 'answered 429' };
      case 'refused':
        return { kind: 'rejected', problem: 'refused', detail: 'answered 400' };
      case 'takedown':
        return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: 'answered 401 AccountTakedown' };
      case 'held':
        return { kind: 'held_by_builtiz', retryAt: new Date(Date.now() + 3_600_000), detail: 'answered 402 CreditsDepleted' };
      // The create itself refuses a choice before writing (TikTok's privacy_level_option_mismatch).
      case 'choice_refused':
        return { kind: 'held', problem: 'network_choice_changed', detail: 'answered 400 privacy_level_option_mismatch' };
    }
  }

  /** Only on a network made with `processing`. */
  get checkProcessing(): ((ctx: unknown, lookup: PostLookup) => Promise<CheckAnswer>) | undefined {
    if (!this.options.processing) return undefined;
    return async (_ctx, lookup) => {
      this.lastLookup = lookup;
      const state = this.finishing.get(lookup.postKey);
      // Builtiz's own key: the network never named this post, and lists none of its posts to look in.
      if (state === undefined) return 'cannot_check';
      if (state === 'pending') return 'pending';
      if (state === 'done') return { externalId: `fake:${lookup.postKey}`, url: `https://fake.example/${lookup.postKey}` };
      // Up, with no address to link (TikTok, for an account whose name it never gave).
      if (state === 'done_unnamed') return { externalId: `fake:${lookup.postKey}`, url: '' };
      return state;
    };
  }

  /** How many posts the network made public: those it finished. */
  get finished(): number {
    return [...this.finishing.values()].filter((state) => state === 'done' || state === 'done_unnamed').length;
  }

  async findPost(_ctx: unknown, lookup: PostLookup): Promise<Found | 'absent' | 'cannot_check'> {
    if (this.options.processing) {
      const state = this.finishing.get(lookup.postKey);
      if (state === undefined) return 'cannot_check';
      if (state === 'done') return { externalId: `fake:${lookup.postKey}`, url: `https://fake.example/${lookup.postKey}` };
      // Up, with no address to link (TikTok, for an account whose name it never gave).
      if (state === 'done_unnamed') return { externalId: `fake:${lookup.postKey}`, url: '' };
      if (state === 'pending') throw new Error('still being finished');
      return 'absent';
    }
    this.lastLookup = lookup;
    if (this.rules.check === 'none') return 'cannot_check';
    if (this.foundAs !== undefined && this.stored.includes(lookup.postKey)) return { externalId: `fake:${lookup.postKey}`, url: `https://fake.example/${lookup.postKey}`, text: this.foundAs };
    if (this.rules.check === 'words') {
      const match = this.posts.find((post) => post.text === lookup.text && post.at.getTime() >= lookup.sentAfter.getTime() && (post.images?.length ?? 0) === (lookup.imageCount ?? 0));
      return match ? { externalId: `fake:${match.key}`, url: `https://fake.example/${match.key}` } : 'absent';
    }
    return this.stored.includes(lookup.postKey) ? { externalId: `fake:${lookup.postKey}`, url: `https://fake.example/${lookup.postKey}` } : 'absent';
  }
}

/** Waits `ms`, or rejects when `signal` aborts first. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    });
  });
}
