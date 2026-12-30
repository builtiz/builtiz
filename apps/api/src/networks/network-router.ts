import { PassExpired, SignInEnded, type AppContext, type CallContext, type CheckAnswer, type Connector, type ContentMedia, type ImageRules, type Outcome, type Prepared, type Secrets } from '@builtiz/connectors';
import { RULES } from '@builtiz/connectors/rules';
import { heldNetworks, inTransaction, postMedia, posts, publishAttempts, socialAccounts, type Database, type Post, type SocialAccountRow } from '@builtiz/db';
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { MEDIA_PULL_WINDOW_MS } from '../media/media-host.js';
import { reportError } from '../error-reports.js';
import { mayPublish } from '../deletion-hold.js';
import { SendError } from '../http-client.js';
import { countPostImages, forgetUploads, ImagesRefused, imagesToSend, readPostVideo, saveUploads, videoToSend } from '../media/send-media.js';
import type { NetworkAdapter } from '../publisher.js';
import { KeyNotInUse, KeysCannotRead } from './secrets.js';
import { KEY_NOT_IN_USE_JOB, recordRun, SWEEP_SECONDS, UNREAD_JOB } from '../job-runs.js';
import { sessionContext } from './upload-session.js';
import { networkFailureLine } from './private-log.js';
import { contextFor } from './server-apps.js';
import { isUniqueBreak } from '../unique-break.js';
import { nothingCanStillPost } from '../late-success.js';
import { asNetworkAccount, freshSecrets, markNeedsReconnecting, PLACE_MOVED, readForPosting, readStoredSecrets, UNREADABLE, type Networks } from './social-accounts.js';

/** What `prepare` hands to `publish` for one post. */
interface Ready {
  account: SocialAccountRow;
  connector: Connector;
  secrets: Secrets;
  /** The network's reach, with Builtiz's app on the account's server where the network has one. */
  base: AppContext;
  prepared: Prepared;
  postKey: string;
  /** How many images the post has: a look back for it by its words asks for as many. */
  imageCount: number;
  /** Set when an earlier try already reached the network: the post is there, so nothing is sent. */
  already?: { externalId: string; url: string; text?: string };
}

/** What `prepare` hands the test network for a post with images: the files as read and checked, in the post's order. */
export interface TestNetworkPrepared {
  media: ContentMedia[];
}

/** Tries of one post refused from in front of the network (an hour apart) before the network is held: a day. */
export const EDGE_TRIES = 24;
/** How long the extras of a post (mentions looked up, a link preview) may take before it is sent without them. */
export const PREPARE_MS = 30_000;
/**
 * The longest a network may ask Builtiz to wait before a post is ready (`publishWaitSeconds`). The job has 5 minutes
 * in all, and the sweeper takes back a try still preparing after its own time, so the wait stays well inside both.
 */
export const PUBLISH_WAIT_MAX_SECONDS = 120;
/**
 * How long a post's images may take in all: read from storage, made to fit, and uploaded, with the extras between.
 * With the longest wait after it (120 seconds) a try still ends inside the job's 5 minutes, and long before the
 * sweeper takes back a try still preparing (10 minutes). Past it nothing was sent, and the post is tried again.
 */
export const IMAGES_MS = 150_000;
/** The longest a post waits for the owner's email about a hold to go out. */
const OWNER_EMAIL_WAIT_MS = 10_000;

/**
 * Builtiz's own account at a network cannot post (X: out of credit): the network is held until `retryAt`. Its
 * answer stays with the private hold and owner alert, while the process log names only the network and time. The owner is told once per
 * hold (`onHeld`). The telling is claimed first, so two holds at once send one email; an email that did not go out
 * gives the claim back, and the next hold sends it. With no `onHeld` (no OWNER_EMAIL) the claim simply stays. A post
 * going out there again ends the hold.
 */
async function holdNetwork(db: Database, networks: Networks, network: SocialAccountRow['network'], retryAt: Date, detail: string): Promise<void> {
  const [held] = await db
    .insert(heldNetworks)
    .values({ network, retryAt, detail: detail.slice(0, 500) })
    .onConflictDoUpdate({ target: heldNetworks.network, set: { retryAt, detail: detail.slice(0, 500) } })
    .returning({ started: sql<boolean>`(xmax = 0)` });
  const [toTell] = await db
    .update(heldNetworks)
    .set({ ownerToldAt: sql`now()` })
    .where(and(eq(heldNetworks.network, network), isNull(heldNetworks.ownerToldAt)))
    .returning({ at: heldNetworks.ownerToldAt });
  if (held?.started || toTell) console.log(`[networks] ${network} is held until ${retryAt.toISOString()}`);
  if (!toTell?.at || !networks.onHeld) return;
  const onHeld = networks.onHeld;
  const toldAt = toTell.at;
  // Sent beside the post, never waited on: the post's outcome is recorded at once. A send that fails, or that is not
  // done after a few seconds (a mail server that hangs), gives the claim back, so the next hold tells the owner.
  const tell = (async () => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), OWNER_EMAIL_WAIT_MS);
    });
    const sent = await Promise.race([Promise.resolve().then(() => onHeld(network, detail)).catch(() => false), late]);
    clearTimeout(timer);
    if (!sent) await db.update(heldNetworks).set({ ownerToldAt: null }).where(and(eq(heldNetworks.network, network), eq(heldNetworks.ownerToldAt, toldAt)));
  })().catch(() => console.error(`[networks] telling the owner about ${network} failed; private details omitted`));
  telling.add(tell);
  void tell.finally(() => telling.delete(tell));
}

/** Emails to the owner still being sent: a test (or a shutdown) can wait for them with `ownerTold()`. */
const telling = new Set<Promise<void>>();
export async function ownerTold(): Promise<void> {
  await Promise.all([...telling]);
}

/**
 * Holds the network, never throwing: a hold that could not be written down (the database went away) is logged, and
 * the post still answers the hold, never an unclear send. Nothing was written at the network.
 */
async function holdQuietly(db: Database, networks: Networks, network: SocialAccountRow['network'], retryAt: Date, detail: string): Promise<void> {
  try {
    await holdNetwork(db, networks, network, retryAt, detail);
  } catch {
    console.error(`[networks] ${network} could not be marked held; private details omitted`);
  }
}

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Moves a social account to the new id its network answered for it (a Telegram group that became a supergroup), once
 * the network says it may post there. In one transaction, under the account's row lock, and only while the row still
 * has the id the send used: a reconnect or another send that moved it first wins. Answers whether the post may go
 * again: true when the account is now at the new id, false when another account here already has that id.
 */
export async function moveSocialAccount(db: Database, account: Pick<SocialAccountRow, 'id' | 'networkAccountId'>, to: string): Promise<boolean> {
  return inTransaction(db, async ({ db: tx }) => {
    const [row] = await tx.select().from(socialAccounts).where(eq(socialAccounts.id, account.id)).for('update');
    if (!row) return false;
    if (row.networkAccountId === to) return true;
    // Changed meanwhile to something else (reconnected elsewhere): the next try reads it as it is now.
    if (row.networkAccountId !== account.networkAccountId) return true;
    const [taken] = await tx
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.accountId, row.accountId), eq(socialAccounts.network, row.network), eq(socialAccounts.networkAccountId, to)));
    if (taken) return false;
    await tx.update(socialAccounts).set({ networkAccountId: to }).where(and(eq(socialAccounts.id, row.id), eq(socialAccounts.networkAccountId, account.networkAccountId)));
    return true;
  });
}

/**
 * Hands each post to its network. A post with a social account goes through
 * that network's connector; a post with none goes to Builtiz's test network
 * (`fallback`), exactly as before a social account could be connected.
 *
 * The publisher's claim and its outcomes are untouched: this is the publisher's
 * one network, and it answers in the publisher's own terms. It names no network.
 */
/**
 * Written on a try the moment the network says the words are already there, before anything else is read: if the
 * worker stops before the outcome is recorded, the sweeper hands that post to the person instead of the usual check,
 * whose window would miss an older post and call words that are up "absent". Internal, never shown.
 */
export const ALREADY_THERE = 'The network said these words are already on the account.';

/** Seams for tests: a database fault where no real one can be made on demand. */
export interface RouterSeams {
  heldElsewhere?: (post: Post, externalId: string) => Promise<boolean>;
}

/**
 * Where a network that fetches a post's files is told to fetch them: the media host for one that fetches after taking
 * the post (TikTok), for the pull's whole window; #172's image address for one that fetches while it is sent (Threads).
 */
export function fileAddress(rules: ImageRules, networks: Pick<Networks, 'imageAddress' | 'mediaAddress'>): ((postId: string, fileId: string) => string) | undefined {
  if (!rules.fetchedAfterTake) return networks.imageAddress;
  const mediaAddress = networks.mediaAddress;
  return mediaAddress ? (post, file) => mediaAddress(post, file, new Date(Date.now() + MEDIA_PULL_WINDOW_MS)) : undefined;
}

export function networkRouter(db: Database, networks: Networks, fallback: NetworkAdapter, seams: RouterSeams = {}): NetworkAdapter {
  const fail = (outcome: Exclude<Outcome, { kind: 'posted' }>): SendError => {
    switch (outcome.kind) {
      case 'not_sent':
        return new SendError('not_sent', outcome.detail);
      case 'unknown':
        return new SendError('unknown', outcome.detail);
      case 'rejected':
        return new SendError('rejected', outcome.detail, undefined, { problem: outcome.problem });
      case 'auth':
        return new SendError('auth', outcome.detail, undefined, { problem: outcome.problem });
      case 'limited':
        return new SendError('limited', outcome.detail, undefined, { problem: 'limited', retryAt: outcome.retryAt });
      case 'held_by_builtiz':
        return new SendError('held_by_builtiz', outcome.detail, undefined, { problem: 'held_by_builtiz', retryAt: outcome.retryAt });
      // Taken, not yet posted: Checking under the network's own name for it, which the check reads.
      case 'processing':
        return new SendError('unknown', outcome.detail, undefined, { postKey: outcome.postKey });
      // A choice only the person can change: on hold, as a refused sign-in is, without touching the sign-in.
      case 'held':
        return new SendError('auth', outcome.detail, undefined, { problem: outcome.problem });
    }
  };

  /**
   * A post the network refused before anything was sent: a hold answered this early holds the network too, and a
   * sign-in refused this early (at an upload, the first signed-in call of a post with images) marks the account as
   * one refused at the create does, so the person is told to reconnect and is not left with a post on hold on an
   * account that looks connected. `used`: the sign-in the network refused; marked only while it is still the stored one.
   */
  async function refusedEarly(account: SocialAccountRow, outcome: Exclude<Outcome, { kind: 'posted' }>, used?: Secrets): Promise<SendError> {
    if (outcome.kind === 'held_by_builtiz') await holdQuietly(db, networks, account.network, outcome.retryAt, outcome.detail);
    if (outcome.kind === 'auth' && used && networks.keys) {
      const marked = await markNeedsReconnecting(db, account.id, outcome.problem, { secrets: used, keys: networks.keys }, networks.onNeedsReconnecting);
      if (!marked) return new SendError('not_sent', 'the sign-in was replaced while this post was being prepared');
    }
    return fail(outcome);
  }

  /**
   * A post's images as its network takes them (`imagesToSend`), with what went wrong said in the publisher's terms:
   * a file that changed, is gone or cannot fit fails the post; anything else sent nothing, and the post is tried again.
   */
  async function readImages(postId: string, rules: ImageRules, count: number, signal?: AbortSignal): Promise<ContentMedia[]> {
    if (!networks.storage) throw new SendError('not_sent', 'the post has images and no image storage is set up here');
    try {
      return await imagesToSend(db, networks.storage, postId, rules, count, signal, fileAddress(rules, networks));
    } catch (error) {
      if (error instanceof ImagesRefused) throw new SendError('rejected', error.message, undefined, { problem: error.problem });
      throw new SendError('not_sent', `an image could not be read: ${text(error)}`);
    }
  }

  /** The upload in parts an earlier try of this post opened (`posts.upload_session_url`), read back, or undefined. */
  function savedSession(post: Post): string | undefined {
    if (!post.uploadSessionUrl) return undefined;
    if (!networks.keys) throw new SendError('not_sent', "the post's upload cannot be read without the sign-in keys");
    return networks.keys.decrypt(post.uploadSessionUrl, sessionContext(post.id));
  }

  /** The account's sign-in, renewed when due. A refusal for good marks the account and puts the post on hold. */
  async function signIn(account: SocialAccountRow, after?: Secrets): Promise<Secrets> {
    let secrets: Secrets | undefined;
    try {
      secrets = await freshSecrets(db, networks, account, after);
    } catch (error) {
      if (error instanceof SignInEnded) {
        // With the pass the network refused, only while it is still the stored one: a reconnect meanwhile is left alone.
        const marked = await markNeedsReconnecting(db, account.id, error.problem, after && networks.keys ? { secrets: after, keys: networks.keys } : undefined, networks.onNeedsReconnecting, false, error.moved ? PLACE_MOVED : undefined);
        // The person reconnected meanwhile: nothing was sent, and the new sign-in is tried later.
        if (!marked) throw new SendError('not_sent', 'the sign-in was replaced while it was being renewed');
        throw new SendError('auth', error.message, undefined, { problem: error.problem });
      }
      // The keys cannot read the stored sign-in (a wrong TOKEN_KEYS, most likely): the post waits and is tried again,
      // its account is left as it is, and a person is told through the log and the error reports.
      if (error instanceof KeysCannotRead) {
        console.error(networkFailureLine({ kind: 'publish_sign_in_unreadable', network: account.network }));
        reportError(error, { where: 'worker', route: 'token-keys', network: account.network });
        // The status check says so, with the way out, while this is fresh (status.ts). Never in the way of the post's
        // own answer. A key this worker may not store with is its own setting, said in its own sentence there.
        const notInUse = error instanceof KeyNotInUse;
        await recordRun(db, notInUse ? KEY_NOT_IN_USE_JOB : UNREAD_JOB, SWEEP_SECONDS).catch(() => undefined);
        throw new SendError('not_sent', notInUse ? 'the sign-in could not be renewed: this worker may not store with its newest key in TOKEN_KEYS' : 'the stored sign-in could not be read with the keys in TOKEN_KEYS');
      }
      // A renewal that failed for another reason sent no post: try again later.
      throw new SendError('not_sent', `the sign-in could not be renewed: ${text(error)}`);
    }
    if (!secrets) throw new SendError('auth', 'no sign-in is stored for this social account', undefined, { problem: 'needs_reconnecting' });
    return secrets;
  }

  /**
   * Whether an earlier try of this post may have reached the network: armed, and with no answer or a lost one.
   * `excludeLatest`: the try being answered now is not counted.
   */
  async function mayHavePosted(postId: string, excludeLatest = false): Promise<boolean> {
    const tries = await db
      .select({ id: publishAttempts.id, outcome: publishAttempts.outcome, phase: publishAttempts.phase })
      .from(publishAttempts)
      .where(and(eq(publishAttempts.postId, postId), isNotNull(publishAttempts.armedAt)));
    const earlier = excludeLatest ? tries.filter((one) => one.phase !== 'sending') : tries;
    return earlier.some((one) => one.outcome === null || one.outcome === 'unknown');
  }

  /** Whether another post here already holds this post on the network: then the network's post is that one's. */
  async function heldElsewhere(post: Post, externalId: string): Promise<boolean> {
    if (seams.heldElsewhere) return seams.heldElsewhere(post, externalId);
    if (!post.socialAccountId) return false;
    const [held] = await db.select({ id: posts.id }).from(posts).where(and(eq(posts.socialAccountId, post.socialAccountId), eq(posts.externalId, externalId), ne(posts.id, post.id))).limit(1);
    return Boolean(held);
  }

  /**
   * Whether an earlier post of the same draft on this account may have posted (failed after a check that missed it, or
   * set aside, with a try armed and no answer or a lost one): the same words found on the network can be its.
   */
  async function siblingMayHavePosted(post: Post): Promise<boolean> {
    if (!post.socialAccountId) return false;
    const siblings = await db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.draftId, post.draftId), eq(posts.socialAccountId, post.socialAccountId), ne(posts.id, post.id), inArray(posts.status, ['failed', 'canceled'])));
    for (const sibling of siblings) if (await mayHavePosted(sibling.id)) return true;
    return false;
  }

  /**
   * The posts an image post replaces: earlier posts of the same draft on this account that failed or were set aside
   * (Schedule again, or Move to drafts and then Schedule) after a try that may have reached the network, newest
   * first. "May have reached" is what it is for a post's own earlier tries (`prepare`): any armed try, or, on a
   * network that refuses before it writes (X), an armed try with no answer or a lost one. One with no key was never
   * prepared for this account, so nothing of it was sent. A post the person said is not on the network
   * (`not_on_network`, "It's not there") is settled by their answer and not read for.
   */
  async function replacedPosts(post: Post, connector: Connector): Promise<Array<Pick<Post, 'id' | 'postKey' | 'text' | 'formatted' | 'publishAt'>>> {
    if (!post.socialAccountId) return [];
    const siblings = await db
      .select({ id: posts.id, postKey: posts.postKey, text: posts.text, formatted: posts.formatted, publishAt: posts.publishAt })
      .from(posts)
      .where(and(eq(posts.draftId, post.draftId), eq(posts.socialAccountId, post.socialAccountId), ne(posts.id, post.id), inArray(posts.status, ['failed', 'canceled']), isNotNull(posts.postKey), isNull(posts.foundAbsentAt), or(isNull(posts.problem), ne(posts.problem, 'not_on_network'))))
      .orderBy(desc(posts.createdAt));
    const reached = [];
    for (const sibling of siblings) {
      if (connector.rules.refusesBeforeWriting ? await mayHavePosted(sibling.id) : Boolean(await lastArmed(db, sibling.id))) reached.push(sibling);
    }
    return reached;
  }

  /**
   * Uploads in parts that earlier posts of this draft on this account opened and still hold (YouTube), newest first:
   * a post that failed or was set aside, whatever the person answered about it, since its upload may finish later.
   */
  async function replacedUploads(post: Post): Promise<Array<Pick<Post, 'id' | 'postKey' | 'text' | 'formatted' | 'networkDetails'> & { uploadSession: string; videoBytes: number }>> {
    if (!post.socialAccountId || !networks.keys) return [];
    const siblings = await db
      .select()
      .from(posts)
      .where(and(eq(posts.draftId, post.draftId), eq(posts.socialAccountId, post.socialAccountId), ne(posts.id, post.id), inArray(posts.status, ['failed', 'canceled']), isNotNull(posts.uploadSessionUrl)))
      .orderBy(desc(posts.createdAt));
    const open = [];
    for (const sibling of siblings) {
      const uploadSession = savedSession(sibling);
      const video = await readPostVideo(db, sibling.id);
      // An upload that cannot be asked (its file's size is gone) may still become a video: nothing is sent beside it.
      if (uploadSession && video?.bytes == null) throw new SendError('unknown', 'the upload of the post this one replaces cannot be asked', undefined, { problem: 'unclear' });
      if (uploadSession && video?.bytes != null) open.push({ id: sibling.id, postKey: sibling.postKey, text: sibling.text, formatted: sibling.formatted, networkDetails: sibling.networkDetails, uploadSession, videoBytes: video.bytes });
    }
    return open;
  }

  /**
   * The post a new one replaces is on the network after all: the new post takes that post's key, words and images,
   * in one transaction, only while it is still being sent with the key it had (a second run finds the earlier key
   * already there). The earlier post is left as it was. Answers false when the post changed meanwhile.
   */
  async function takeEarlier(postId: string, ownKey: string, earlier: Pick<Post, 'id' | 'postKey' | 'text' | 'formatted'>, upload?: Pick<Post, 'uploadSessionUrl' | 'networkDetails'>): Promise<boolean> {
    return inTransaction(db, async ({ db: tx }) => {
      const [taken] = await tx
        .update(posts)
        .set({ postKey: earlier.postKey, text: earlier.text, formatted: earlier.formatted, ...(upload ?? {}) })
        .where(and(eq(posts.id, postId), eq(posts.postKey, ownKey), eq(posts.status, 'publishing')))
        .returning({ id: posts.id });
      if (!taken) return false;
      // The earlier post's upload is this post's now (YouTube): one upload, held by one post.
      if (upload) await tx.update(posts).set({ uploadSessionUrl: null }).where(eq(posts.id, earlier.id));
      await tx.delete(postMedia).where(eq(postMedia.postId, postId));
      await tx.execute(sql`
        insert into post_media (post_id, media_id, position, description)
        select ${postId}, media_id, position, description from post_media where post_id = ${earlier.id}`);
      return true;
    });
  }

  /** A read with the sign-in given; a pass the network refused as ended is renewed once, under the row lock, and read again. */
  async function readOnce(account: SocialAccountRow, connector: Connector, ctx: CallContext, ask: Parameters<Connector['findPost']>[1]) {
    try {
      return await connector.findPost(ctx, ask);
    } catch (error) {
      if (!(error instanceof PassExpired)) throw error;
      const renewed = await signIn(account, ctx.secrets);
      try {
        return await connector.findPost({ ...ctx, secrets: renewed }, ask);
      } catch (again) {
        // Refused twice: not a pass that ran out. Tried again later, without spending another refresh.
        throw again instanceof PassExpired ? new Error(again.message) : again;
      }
    }
  }

  return {
    name: 'networks',

    async prepare(post: Post, signal?: AbortSignal): Promise<unknown> {
      if (!post.socialAccountId) {
        // The test network takes images by its own rules (`RULES.test`): each file is read and compared with what
        // was checked, as for a real network, before the try is armed. A post with none goes as it always did.
        const count = await countPostImages(db, post.id);
        if (count === 0 || !RULES.test.images) return fallback.prepare?.(post, signal);
        const clock = AbortSignal.timeout(networks.imagesMs ?? IMAGES_MS);
        const media = await readImages(post.id, RULES.test.images, count, signal ? AbortSignal.any([signal, clock]) : clock);
        return { ...((await fallback.prepare?.(post, signal)) as object | undefined), media } satisfies TestNetworkPrepared;
      }
      const account = await readForPosting(db, post.socialAccountId);
      if (!account || account.status !== 'connected') {
        const problem = account?.status === 'needs_reconnecting' && account.problem === 'account_cannot_post' ? 'account_cannot_post' : account?.status === 'disconnected' || !account ? 'disconnected' : 'needs_reconnecting';
        throw new SendError('auth', `the social account is ${account?.status ?? 'gone'}`, undefined, { problem });
      }
      const connector = networks.connectors[account.network];
      // A sign-in the network stops accepting on a known date (LinkedIn's) is not sent into a refusal: past that
      // date the account needs reconnecting now, and its posts go on hold, before anything leaves this machine.
      if (account.signInEndsAt && account.signInEndsAt.getTime() <= networks.base.now().getTime()) {
        await markNeedsReconnecting(db, account.id, 'needs_reconnecting', undefined, networks.onNeedsReconnecting, true);
        throw new SendError('auth', 'the sign-in reached its end date', undefined, { problem: 'needs_reconnecting' });
      }
      const secrets = await signIn(account);
      // The key is chosen once and saved before anything is sent. Every later try uses the same key.
      const [keyed] = await db
        .update(posts)
        .set({ postKey: sql`coalesce(${posts.postKey}, ${connector.newPostKey()})` })
        .where(eq(posts.id, post.id))
        .returning({ postKey: posts.postKey });
      let postKey = keyed?.postKey;
      if (!postKey) throw new SendError('not_sent', 'the post is gone');
      const ownKey = postKey;
      const base = await contextFor(db, networks, account);
      const ctx = { ...base, account: asNetworkAccount(account), secrets };
      // A post with images goes only where Builtiz sends images. Scheduling already refuses the others; this holds
      // even if a row got past it, so a post never goes out without the images the person approved.
      const imageCount = await countPostImages(db, post.id);
      if (imageCount > 0 && !connector.rules.images) throw new SendError('rejected', 'the post has images and Builtiz sends none to this network', undefined, { problem: 'images_not_taken' });
      const withImages = imageCount > 0 ? { imageCount } : {};
      // A post with a video goes only where Builtiz sends videos (YouTube); Scheduling refuses the others.
      const videoRow = await readPostVideo(db, post.id);
      if (videoRow && !connector.rules.video) throw new SendError('rejected', 'the post has a video and Builtiz sends none to this network', undefined, { problem: 'images_not_taken' });
      // Where an earlier try began sending the file in parts (YouTube's session): every later try and check asks it.
      const uploadSession = savedSession(post);
      const aboutUpload = { ...(uploadSession ? { uploadSession } : {}), ...(videoRow?.bytes != null ? { videoBytes: videoRow.bytes } : {}), ...(post.networkDetails ? { networkDetails: post.networkDetails } : {}) };
      const unprepared: Ready = { account, connector, secrets, base, prepared: {}, postKey, imageCount };
      // An earlier try may have reached the network (a send that was put back after a limit, a run that was
      // lost). Where the network can say, by the key or by the words, ask before sending: a post that is already
      // there is never sent again.
      // On a network that refuses before writing (X), only a try that may have reached it is read for: armed, with no
      // answer or a lost one. A refused try wrote nothing there, so a read (paid on X) learns nothing (decided 28 Nov
      // 2026). Elsewhere any armed try is read for: Threads can store a post and still answer with a limit.
      const armedBefore =
        post.attempts > 1 && connector.rules.check !== 'none'
          ? connector.rules.refusesBeforeWriting
            ? await mayHavePosted(post.id)
            : Boolean(await lastArmed(db, post.id))
          : false;
      if (armedBefore) {
        const triedAt = await lastArmed(db, post.id);
        let found;
        try {
          found = await readOnce(account, connector, ctx, { postKey, text: post.text, sentAfter: post.publishAt, ...(triedAt ? { triedAt } : {}), ...withImages, ...aboutUpload });
        } catch (error) {
          // The sign-in ended (the account is marked): the post goes on hold, as for any refused sign-in.
          if (error instanceof SendError) throw error;
          throw new SendError('not_sent', `could not check for an earlier send: ${text(error)}`);
        }
        // The network cannot say (more posts since than it reads): an earlier try may be up there, so nothing is sent
        // and the person is asked to look, as for a lost reply.
        // Found but held by another post here: as "cannot say".
        if (typeof found === 'object' && (await heldElsewhere(post, found.externalId))) found = 'cannot_check';
        if (found === 'cannot_check') throw new SendError('unknown', 'an earlier try may have posted, and the network cannot say', undefined, { problem: 'unclear' });
        if (typeof found === 'object') return { ...unprepared, already: found } satisfies Ready;
        // `resume`: the earlier try's upload waits for the rest of its file. The connector is handed that same upload
        // below and sends only the rest: never a new one.
      }
      // "Schedule again": the post that failed (or was moved to drafts) was set aside and this one written in its
      // place, with a key of its own and no try, so the look above finds nothing to ask about. Before it goes out, the
      // network is read once for each post it replaces whose try may have reached it, by that post's own key, time
      // and number of images. One that is there after all (a create that landed after the check called it absent, a
      // post stored and still answered with a limit) is this post: nothing is sent again. Only until this post has an
      // armed try of its own; from then on the look above asks about its own key. A read that fails sends nothing,
      // and the next try reads again.
      // Only on a network read by key, which answers for exactly that post. A network read by words is read when the
      // person presses Schedule again instead, so a "cannot say" there never comes back at every try.
      // The same for an upload in parts an earlier post of this draft opened here (YouTube): it may hold every byte
      // and finish after the check gave up on it, even after the person answered "It's not there". Before this post
      // opens an upload of its own, each such upload is asked: a video it made is this post; one that can make none
      // is forgotten; one that may still finish sends nothing, and the person is asked.
      if (connector.earlierUpload && !uploadSession && !(await lastArmed(db, post.id))) {
        const earlierUploads = await replacedUploads(post).catch((error: unknown) => {
          if (error instanceof SendError) throw error;
          throw new SendError('not_sent', `could not read the upload of the post this one replaces: ${text(error)}`);
        });
        for (const earlier of earlierUploads) {
          let became;
          try {
            became = await connector.earlierUpload(ctx, { uploadSession: earlier.uploadSession, videoBytes: earlier.videoBytes });
          } catch (error) {
            throw new SendError('not_sent', `could not ask the upload of the post this one replaces: ${text(error)}`);
          }
          if (typeof became === 'object' && (await heldElsewhere(post, became.externalId))) became = 'may_finish';
          if (became === 'may_finish') throw new SendError('unknown', 'the upload of the post this one replaces may still become a video', undefined, { problem: 'unclear' });
          if (typeof became !== 'object') {
            await db.update(posts).set({ uploadSessionUrl: null }).where(eq(posts.id, earlier.id));
            continue;
          }
          // The video is this post. In one step the post takes the earlier post's words, file and details (what the
          // video was uploaded with) and its upload, which the earlier post lets go of: if this run stops before the
          // post is marked posted, the next try asks that same upload, now its own, and finds the video again.
          const moved = { uploadSessionUrl: networks.keys!.encrypt(earlier.uploadSession, sessionContext(post.id)), networkDetails: earlier.networkDetails };
          if (!(await takeEarlier(post.id, postKey, { ...earlier, postKey: earlier.postKey ?? postKey }, moved))) throw new SendError('not_sent', 'the post changed while it was being prepared');
          return { ...unprepared, postKey: earlier.postKey ?? postKey, already: became } satisfies Ready;
        }
      }
      if (connector.rules.check === 'exact' && !(await lastArmed(db, post.id))) {
        let earlierKey: string | undefined;
        for (const earlier of await replacedPosts(post, connector)) {
          const earlierImages = await countPostImages(db, earlier.id);
          const triedAt = await lastArmed(db, earlier.id);
          let found;
          try {
            found = await readOnce(account, connector, ctx, { postKey: earlier.postKey!, text: earlier.text, sentAfter: earlier.publishAt, ...(triedAt ? { triedAt } : {}), ...(earlierImages > 0 ? { imageCount: earlierImages } : {}) });
          } catch (error) {
            if (error instanceof SendError) throw error;
            throw new SendError('not_sent', `could not check for a send of the post this one replaces: ${text(error)}`);
          }
          // Found but held by another post here, or the network cannot say: the earlier post may be up, so nothing is
          // sent and the person is asked to look, as for a lost reply.
          if (typeof found === 'object' && (await heldElsewhere(post, found.externalId))) found = 'cannot_check';
          if (found === 'cannot_check') throw new SendError('unknown', 'the post this one replaces may have posted, and the network cannot say', undefined, { problem: 'unclear' });
          // Not there now, but the earlier send may still land (a publish whose answer was lost). Where the network
          // holds what that send made ready under its key, this post goes out under the newest such key: the
          // connector then sends that same thing, or makes a new one if it is used up or was made for other words.
          // Saved at once, before anything is made or armed, only while this post still has its own key, and before
          // the earlier post is marked below: a run that stops in between reads that post again and takes its key.
          if (found === 'absent' && connector.sendsUnderEarlierKey && !earlierKey) {
            earlierKey = earlier.postKey!;
            const [taken] = await db.update(posts).set({ postKey: earlierKey }).where(and(eq(posts.id, post.id), eq(posts.postKey, ownKey), eq(posts.status, 'publishing'))).returning({ id: posts.id });
            if (!taken) throw new SendError('not_sent', 'the post changed while it was being prepared');
          }
          // Absent, once nothing of it can still land: it never will, so no later post reads for it again.
          if (found === 'absent') await db.update(posts).set({ foundAbsentAt: sql`now()` }).where(and(eq(posts.id, earlier.id), nothingCanStillPost));
          // The post on the network is the earlier one: this post takes its key, words and images, so it shows what
          // went out, never words or images the person changed since and that were not sent. Saved before anything
          // is armed, in one step and only while this post still has its own key: if this run stops after arming, the
          // check reads by the earlier key and finds it; if it stops before, the next try finds it again here.
          if (typeof found === 'object') {
            if (!(await takeEarlier(post.id, earlierKey ?? postKey, earlier))) throw new SendError('not_sent', 'the post changed while it was being prepared');
            return { ...unprepared, postKey: earlier.postKey!, already: found } satisfies Ready;
          }
        }
        if (earlierKey) {
          postKey = earlierKey;
          unprepared.postKey = earlierKey;
        }
      }
      // Preparing reads other sites (a mentioned handle, a linked page). They get 30 seconds between them. After
      // that the connector stops asking and the post is sent without what was not found in time: a mention
      // stays plain text, a link has no preview. A slow site never holds a post back.
      // The images come after the look for an earlier send, so a post that is already there reads and uploads
      // nothing. Each file is read from storage and compared with what was checked at its upload; one that changed
      // or is gone fails the post here, before any call to the network.
      let images: Awaited<ReturnType<typeof imagesToSend>> = [];
      // One clock over everything the images need, the job's own beside it: the uploads stop on either.
      const imagesClock = imageCount > 0 ? AbortSignal.timeout(networks.imagesMs ?? IMAGES_MS) : undefined;
      const uploadSignal = imagesClock ? (signal ? AbortSignal.any([signal, imagesClock]) : imagesClock) : signal;
      if (imageCount > 0 && connector.rules.images) images = await readImages(post.id, connector.rules.images, imageCount, uploadSignal);
      const extras = AbortSignal.timeout(networks.prepareMs ?? PREPARE_MS);
      // The extras get 30 seconds; an upload of an image runs on the job's own clock, never on theirs.
      // `formatted`: the person used Bold or Italic, so a network sent marks as entities (Telegram) reads them.
      let video;
      if (videoRow) {
        if (!networks.storage) throw new SendError('not_sent', 'the post has a video and no storage is set up here');
        try {
          video = videoToSend(networks.storage, videoRow);
        } catch (error) {
          if (error instanceof ImagesRefused) throw new SendError('rejected', error.message, undefined, { problem: error.problem });
          throw error;
        }
      }
      const content = {
        text: post.text,
        formatted: post.formatted,
        ...(images.length > 0 ? { media: images } : {}),
        ...(video ? { video } : {}),
        ...(post.networkDetails ? { networkDetails: post.networkDetails } : {}),
        ...(uploadSession ? { uploadSession } : {}),
      };
      let result = await connector.prepare(ctx, content, signal ? AbortSignal.any([signal, extras]) : extras, postKey, uploadSignal);
      // The pass ended between the renewal check and an upload. Nothing was posted (preparing never posts), so it is
      // renewed once, under the row lock, and the post prepared again with it; a second refusal is the account's.
      if ('kind' in result && result.kind === 'auth' && result.expired) {
        const renewed = await signIn(account, secrets);
        unprepared.secrets = renewed;
        ctx.secrets = renewed;
        result = await connector.prepare(ctx, content, signal ? AbortSignal.any([signal, extras]) : extras, postKey, uploadSignal);
      }
      if ('kind' in result) throw await refusedEarly(account, result, ctx.secrets);
      // The images took longer than they may: nothing was sent, and nothing is armed this late.
      if (imagesClock?.aborted) throw new SendError('not_sent', 'the images took too long to send');
      const prepared = result;
      // A new upload in parts (YouTube's session) is saved, encrypted, before a byte goes to it: from then on every try
      // and check asks it, and no second one is opened. Only while the post is still this try's, with none saved.
      if (prepared.uploadSession && prepared.uploadSession !== uploadSession) {
        if (uploadSession || !networks.keys) throw new SendError('not_sent', 'the network opened a second upload for a post that has one');
        const [saved] = await db
          .update(posts)
          .set({ uploadSessionUrl: networks.keys.encrypt(prepared.uploadSession, sessionContext(post.id)) })
          .where(and(eq(posts.id, post.id), eq(posts.status, 'publishing'), isNull(posts.uploadSessionUrl)))
          .returning({ id: posts.id });
        if (!saved) throw new SendError('not_sent', 'the upload could not be saved before sending');
      }
      // What the network called each new upload is saved before the create, as the post's key is: a retry within
      // the time the network keeps an upload uses it again and uploads nothing twice.
      if (prepared.uploads?.length && connector.rules.images?.keptSeconds) {
        try {
          await saveUploads(db, post.id, prepared.uploads);
        } catch (error) {
          throw new SendError('not_sent', `the uploads could not be saved: ${text(error)}`);
        }
      }
      const ready = async (key: string) => {
        // A network that builds the post first and asks Builtiz to wait (Threads) gets that wait on its own clock,
        // after the extras and before anything is armed: a crash while waiting means nothing was published.
        // No `publishWaitSeconds` in its rules: no time to wait, so the post is not sent and is tried again later.
        if (!connector.waitUntilReady) return;
        const waited = AbortSignal.timeout(Math.min(connector.rules.publishWaitSeconds ?? 0, PUBLISH_WAIT_MAX_SECONDS) * 1000);
        let answer: Awaited<ReturnType<NonNullable<Connector['waitUntilReady']>>>;
        try {
          answer = await connector.waitUntilReady(ctx, prepared.prepared, key, signal ? AbortSignal.any([signal, waited]) : waited);
        } catch (error) {
          // The wait's own clock ended (the job's did not): nothing was published, and it is no bug to report.
          if (waited.aborted && !signal?.aborted) throw new SendError('not_sent', 'the network took too long to get the post ready');
          throw error;
        }
        if (answer) throw await refusedEarly(account, answer);
      };
      // The network named the post itself (Threads' container): that name is its key from now on, saved before
      // the create, so a lost reply is checked by it. Only this try's own key is replaced: the check above found
      // no earlier send under the key saved before.
      if (prepared.postKey && prepared.postKey !== postKey) {
        const [saved] = await db
          .update(posts)
          .set({ postKey: prepared.postKey })
          .where(and(eq(posts.id, post.id), eq(posts.postKey, postKey), eq(posts.status, 'publishing')))
          .returning({ postKey: posts.postKey });
        if (!saved) throw new SendError('not_sent', 'the post changed while it was being prepared');
        await ready(prepared.postKey);
        return { ...unprepared, postKey: prepared.postKey, prepared: prepared.prepared } satisfies Ready;
      }
      await ready(postKey);
      return { ...unprepared, prepared: prepared.prepared } satisfies Ready;
    },

    async publish(post: Post, signal?: AbortSignal, prepared?: unknown): Promise<{ externalId: string; url?: string; text?: string }> {
      if (!post.socialAccountId) return fallback.publish(post, signal, prepared);
      const ready = prepared as Ready;
      if (ready.already) return ready.already;
      const ctx = { ...ready.base, account: asNetworkAccount(ready.account), secrets: ready.secrets };
      let used = ready.secrets;
      let outcome = await ready.connector.publish(ctx, ready.prepared, ready.postKey, signal);
      // The pass ended between the renewal check and the send. The network says so before it writes anything,
      // so renewing and sending once more cannot post twice (decided 19 Nov, case 1).
      if (outcome.kind === 'auth' && outcome.expired) {
        // The network has proven the first create sent nothing. A renewed create would be a new send, so
        // use the same account-lock boundary as arming. Check again after the renewal, which may take a while.
        const canRetry = () => inTransaction(db, ({ db: tx }) => mayPublish(tx, post.accountId));
        if (!(await canRetry())) throw new SendError('not_sent', 'Account deletion was requested.');
        used = await signIn(ready.account, ready.secrets);
        if (!(await canRetry())) throw new SendError('not_sent', 'Account deletion was requested.');
        outcome = await ready.connector.publish({ ...ctx, secrets: used }, ready.prepared, ready.postKey, signal);
        if (outcome.kind === 'auth' && outcome.expired) outcome = { ...outcome, expired: false };
      }
      // The network no longer knows an upload saved by an earlier try, and wrote nothing: the saved uploads are
      // forgotten, so the next try uploads again. Not forgotten (the database went away): the next try is refused
      // the same way and forgets them then.
      if (outcome.kind === 'not_sent' && outcome.staleMedia) {
        await forgetUploads(db, post.id).catch(() => console.error(`[publish] ${post.id}: the saved uploads were not forgotten; private details omitted`));
        await db.update(posts).set({ uploadSessionUrl: null }).where(and(eq(posts.id, post.id), isNotNull(posts.uploadSessionUrl))).catch(() => console.error(`[publish] ${post.id}: the ended upload was not forgotten; private details omitted`));
      }
      if (outcome.kind === 'unknown' && outcome.alreadyThere) {
        await db
          .update(publishAttempts)
          .set({ error: ALREADY_THERE })
          .where(and(eq(publishAttempts.postId, post.id), eq(publishAttempts.phase, 'sending')))
          .catch(() => undefined);
        // The network says these words are already on the account. Ours can be there only if a try of this post (a
        // backstop) or of another post of the same draft on this account may have posted (armed, no or a lost answer).
        // Otherwise this try was refused and nothing of ours is up: failed as a duplicate, with no read.
        // Any doubt from here on goes to the person: the usual check reads only from this post's own time, so it would
        // miss a sibling's older post and call words that are up "absent".
        const ask = () => new SendError('unknown', outcome.kind === 'unknown' ? outcome.detail : 'already there', undefined, { problem: 'unclear' });
        // Each fault that hands the post to the person is logged, so it leaves a trace (no sign-in or words in it).
        const askAfter = (step: string, error: unknown) => {
          console.warn(`[publish] ${post.id} asked the person after a duplicate: ${step} failed`);
          return ask();
        };
        let earlierTry: boolean;
        try {
          earlierTry = (await mayHavePosted(post.id, true)) || (await siblingMayHavePosted(post));
        } catch (error) {
          throw askAfter('reading earlier tries', error);
        }
        if (!earlierTry) throw new SendError('rejected', outcome.detail, undefined, { problem: 'duplicate' });
        // Looked for at once, as far back as the network refuses the same words.
        let found: Awaited<ReturnType<Connector['findPost']>>;
        try {
          found = await readOnce(ready.account, ready.connector, { ...ctx, secrets: used }, { postKey: ready.postKey, text: post.text, sentAfter: new Date(post.publishAt.getTime() - outcome.alreadyThere.lookBackMs), ...(ready.imageCount > 0 ? { imageCount: ready.imageCount } : {}) });
        } catch (error) {
          throw askAfter('the look-back read', error);
        }
        // Not found, or found but held by another post here: the person is asked, since ours may be up.
        if (found === 'cannot_check' || found === 'absent' || found === 'resume') throw ask();
        let held: boolean;
        try {
          held = await heldElsewhere(post, found.externalId);
        } catch (error) {
          throw askAfter('finding which post holds it', error);
        }
        if (held) throw ask();
        outcome = { kind: 'posted', externalId: found.externalId, url: found.url };
      }
      // The network took a post (posted, or taken to finish later: TikTok): whatever held the network is fixed.
      if (outcome.kind === 'posted' || outcome.kind === 'processing') {
        await db.delete(heldNetworks).where(eq(heldNetworks.network, ready.account.network)).catch(() => undefined);
        // Its upload is finished: the address that could send bytes into it is kept no longer.
        await db.update(posts).set({ uploadSessionUrl: null }).where(and(eq(posts.id, post.id), isNotNull(posts.uploadSessionUrl))).catch(() => undefined);
      }
      // A moved webhook must stop receiving posts even if the message or its attachments need confirmation.
      if ((outcome.kind === 'posted' || outcome.kind === 'unknown') && outcome.thenReconnect && networks.keys) {
        await markNeedsReconnecting(db, ready.account.id, 'needs_reconnecting', { secrets: used, keys: networks.keys }, networks.onNeedsReconnecting, false, PLACE_MOVED).catch(() =>
          console.error(`[publish] ${post.id}: the account that posted elsewhere was not marked; private details omitted`),
        );
      }
      if (outcome.kind === 'posted') {
        return { externalId: outcome.externalId, url: outcome.url };
      }
      // Refused from in front of the network (no code of its own) a day of tries in a row: Builtiz's to fix, not the
      // person's. The network is held and the owner told once, as when Builtiz's own account cannot post, and the
      // post says Builtiz can't post there right now. It keeps being tried at the same pace.
      if (outcome.kind === 'limited' && outcome.fromEdge && post.attempts >= EDGE_TRIES) {
        outcome = { kind: 'held_by_builtiz', retryAt: outcome.retryAt, detail: `refused from in front of the network ${post.attempts} times: ${outcome.detail}` };
      }
      if (outcome.kind === 'held_by_builtiz') await holdQuietly(db, networks, ready.account.network, outcome.retryAt, outcome.detail);
      if (outcome.kind === 'auth' && outcome.movedTo !== undefined && ready.connector.canPostIn) {
        // The account moved to a new id at the network (a group that became a supergroup), before anything was
        // written. Followed once, only where the sign-in may post: the post goes again at its next try, to the new id.
        let mayPost: boolean;
        try {
          mayPost = await ready.connector.canPostIn({ ...ctx, secrets: used }, outcome.movedTo);
        } catch (error) {
          throw new SendError('not_sent', `the account moved at the network and could not be checked there: ${text(error)}`);
        }
        let moved = false;
        try {
          moved = mayPost && (await moveSocialAccount(db, ready.account, outcome.movedTo));
        } catch (error) {
          // A connect of the new id took it first: nothing was posted, and the next try finds it taken.
          if (!isUniqueBreak(error, 'social_accounts_account_network_idx')) throw new SendError('not_sent', `the account could not be moved: ${text(error)}`);
          throw new SendError('not_sent', 'the new id was connected meanwhile');
        }
        if (moved) {
          console.log('[publish] social account moved at the network; private details omitted');
          throw new SendError('not_sent', 'the account moved to a new id at the network; the post goes again there');
        }
      }
      if (outcome.kind === 'auth') {
        // Only while the refused sign-in is still the stored one. If the person reconnected meanwhile, nothing
        // is marked and the post is tried again with the new sign-in: the refusal came before any write.
        const marked = networks.keys ? await markNeedsReconnecting(db, ready.account.id, outcome.problem, { secrets: used, keys: networks.keys }, networks.onNeedsReconnecting) : true;
        if (!marked) throw new SendError('not_sent', 'the sign-in was replaced while this post was being sent');
      }
      // Ask the person if a lookup is unavailable or cannot resolve conflicting delivery evidence.
      if (outcome.kind === 'unknown' && (outcome.needsConfirmation || ready.connector.rules.check === 'none')) throw new SendError('unknown', outcome.detail, undefined, { problem: 'unclear' });
      throw fail(outcome);
    },

    async findPost(post: Post) {
      if (!post.socialAccountId) return fallback.findPost ? fallback.findPost(post) : 'cannot_check';
      // No key means nothing was ever sent for this post. Not so for a post the settle step of a restore marked
      // (`restored_at`): the backup may be older than its send, so it is looked for by its words, below.
      const keyless = !post.postKey;
      if (keyless && !post.restoredAt) return 'absent';
      const account = await readForPosting(db, post.socialAccountId);
      if (!account) return 'cannot_check';
      const rules = networks.connectors[account.network].rules;
      // A network read by key, asked about a post with no key: only its read by words can say, where it has one.
      const wordsRead = keyless && rules.check === 'exact' ? networks.connectors[account.network].findPostByWords : undefined;
      if (keyless && rules.check === 'exact' && !wordsRead) return 'cannot_check';
      // Reading back by words reads the account's own posts with its sign-in (X, Mastodon); by key, a network reads
      // the post itself (Bluesky). Without a sign-in, a words network cannot read: the person is asked, instead of a
      // check tried every hour for ever.
      const needsSignIn = rules.check === 'words';
      // Unreadable for want of a sign-in, not because the network cannot say: marked, so a reconnect reads it again.
      const unreadable = async () => {
        await db.update(posts).set({ lastError: UNREADABLE }).where(and(eq(posts.id, post.id), eq(posts.status, 'unconfirmed')));
        return 'cannot_check' as const;
      };
      const ended = async (error: SignInEnded, refused?: Secrets) => {
        const marked = await markNeedsReconnecting(db, account.id, error.problem, refused && networks.keys ? { secrets: refused, keys: networks.keys } : undefined, networks.onNeedsReconnecting, false, error.moved ? PLACE_MOVED : undefined);
        // Reconnected meanwhile: read again later with the new sign-in.
        if (!marked) throw new Error('the sign-in was replaced while it was being renewed');
        return unreadable();
      };
      let secrets: Secrets | undefined;
      if (needsSignIn && account.status === 'connected' && rules.renewal === 'builtiz') {
        // Renewed when due under the same row lock as a send, so a check and a send never spend one single-use
        // refresh token twice (X's pass lasts 2 hours, and a check can outlive it).
        try {
          secrets = await freshSecrets(db, networks, account);
        } catch (error) {
          if (!(error instanceof SignInEnded)) throw error;
          return ended(error);
        }
      } else if (needsSignIn) {
        return unreadable();
      }
      // The stored sign-in as it is where none was renewed: a network read by key works even for an account that needs
      // reconnecting.
      secrets ??= (await readStoredSecrets(db, networks, account.id)) ?? {};
      const base = await contextFor(db, networks, account);
      const triedAt = await lastArmed(db, post.id);
      const imageCount = await countPostImages(db, post.id);
      const withImages = imageCount > 0 ? { imageCount } : {};
      const videoRow = post.uploadSessionUrl ? await readPostVideo(db, post.id) : null;
      const uploadSession = savedSession(post);
      const aboutUpload = { ...(uploadSession ? { uploadSession } : {}), ...(videoRow?.bytes != null ? { videoBytes: videoRow.bytes } : {}), ...(post.networkDetails ? { networkDetails: post.networkDetails } : {}) };
      const read = (with_: Secrets) =>
        wordsRead
          ? wordsRead({ ...base, account: asNetworkAccount(account), secrets: with_ }, { text: post.text, sentAfter: post.publishAt, ...withImages })
          : (networks.connectors[account.network].checkProcessing ?? networks.connectors[account.network].findPost).call(networks.connectors[account.network], { ...base, account: asNetworkAccount(account), secrets: with_ }, { postKey: post.postKey ?? '', text: post.text, sentAfter: post.publishAt, ...(triedAt ? { triedAt } : {}), ...withImages, ...aboutUpload });
      let found: CheckAnswer;
      try {
        found = await read(secrets);
      } catch (error) {
        // The pass ran out before Builtiz knew: renewed once, under the row lock, and read again.
        if (!(error instanceof PassExpired) || account.status !== 'connected') throw error;
        let renewed: Secrets | undefined;
        try {
          renewed = await freshSecrets(db, networks, account, secrets);
        } catch (refusal) {
          if (!(refusal instanceof SignInEnded)) throw refusal;
          return ended(refusal, secrets);
        }
        if (!renewed) return unreadable();
        try {
          found = await read(renewed);
        } catch (again) {
          // Refused twice: not a pass that ran out. Tried again later, without spending another refresh.
          throw again instanceof PassExpired ? new Error(again.message) : again;
        }
      }
      // Words found that another post here already holds are that post's; this one may be further down the list, so
      // the network cannot say, and the person is asked. Never "absent": that would fail a post that may be up.
      if ((needsSignIn || wordsRead) && typeof found === 'object' && 'externalId' in found && (await heldElsewhere(post, found.externalId))) return 'cannot_check';
      return found;
    },
  };
}


/** When the last try of a post went to the network (it was armed), or null when none did. */
async function lastArmed(db: Database, postId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | null>`max(${publishAttempts.armedAt})` })
    .from(publishAttempts)
    .where(and(eq(publishAttempts.postId, postId), isNotNull(publishAttempts.armedAt)));
  return row?.at ? new Date(row.at) : null;
}
