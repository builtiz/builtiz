/**
 * The shared connector suite: the cases every network's connector passes before it posts for anyone.
 *
 * A network's test gives `describeConnector` a `Harness` (below): its connector, a way to sign in, and counts of what
 * the network itself stored.
 *
 * Images. A network whose rules have `images` also runs the shared image cases. Its test says so twice:
 *   1. `describeConnector(name, makeHarness, { images: true })`, and
 *   2. `images` on its harness (`ImageHarness`, four small functions: count the uploads, read a post's image
 *      descriptions back, fail the next upload, make the next create find an upload gone).
 * The suite brings the rest: image storage (a stand-in), the files, and the posts that carry them.
 * A network without `images` in its rules runs no image case and shows one skipped line that says so. A case that
 * always runs compares the option with the connector's rules, so a network that starts taking images cannot stay
 * green without its image cases, and one cannot ask for them before its rules take images.
 *
 * A network that takes no words alone (Instagram, TikTok, YouTube) says what every post must carry: `post` on its
 * harness (one image or one video, and the network's own choices). The suite stores the file and attaches it.
 *
 * A case that cannot run for a network is never left out quietly. Its test names it in `covered`, with either the
 * test of its own that proves the same thing (the suite then checks that a test of that name is still in that file)
 * or why the case cannot happen there (shown as a skipped line with the reason).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connectors as realConnectors, type Connection, type Connector, type Network } from '@builtiz/connectors';
import { FakeConnector, startBlueskyStandIn, startLinkedInStandIn, type FakeOptions } from '@builtiz/connectors/testing';
import { accounts, media, postMedia, posts, publishAttempts, socialAccountSecrets, socialAccounts, type DbHandle, type SocialAccountRow } from '@builtiz/db';
import { createQueue, PUBLISH_QUEUE, type Queue } from '@builtiz/queue';
import { asc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { postImage, postImageAddress } from '../src/media/post-images.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { networkRouter } from '../src/networks/network-router.js';
import { readTokenKeys } from '../src/networks/secrets.js';
import { disconnect, endLapsedSignIns, markNeedsReconnecting, renewQuietSignIns, saveConnection, type Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, sendClaimed, type PublishResult, type PublisherDeps } from '../src/publisher.js';
import { freshDb, queuedJobs, seedInFlight, seedPost, TEST_TOKEN_KEYS, testDatabaseUrl } from './helpers.js';

/** What a test asks the network to do with the next create call. */
export type Step = 'lost_reply' | 'unknown_unsent' | 'limited' | 'refused' | 'takedown';

/**
 * What the shared suite needs from a network under test: a connector, a way to connect an account on it,
 * and a ledger of what the network itself stored, so every case ends by counting the network's own records.
 */
export interface Harness {
  network: Network;
  connector: Connector;
  /** Signs in at the network the way a person would (typing an app password, or allowing on the network's page). */
  signIn(): Promise<Connection>;
  next(...steps: Step[]): void;
  /** The pass ends early; a renewal still works. */
  expirePass(): void;
  /** The network's limit is counted by the minute, so the wait is exactly a minute from the send (TikTok). */
  limitFromSend?: true;
  /** The network refuses every renewal: the person must reconnect. */
  endSignIn(): void;
  creates(): number;
  refreshes(): number;
  /** How many records the network holds for this post: by its key where the network takes one, else by its words. */
  records(post: { postKey: string | null; text: string }): number;
  /** The network names each post itself before it is published (Threads' container): a new try may get a new key. */
  networkKey?: boolean;
  /** Only on a network whose rules have `images`: what the shared image cases ask of it. */
  images?: ImageHarness;
  /**
   * What every post on this network must carry besides its words: one image or one video (a network that takes no
   * words alone), and the network's own choices (`posts.network_details`). The image cases bring their own images.
   */
  post?: { media?: 'image' | 'video'; networkDetails?: Record<string, unknown> };
  /** The network's clock, where a case needs time to have passed (Instagram reads a container again for 2 minutes). */
  now?: () => Date;
  /**
   * The network takes a post and finishes it afterwards (TikTok downloads and processes it): the post is Checking
   * until the network says it is up. This makes the network say so for the post it took under this key.
   */
  finishLater?(post: { postKey: string | null }): void | Promise<void>;
  /** What the engine needs set for this network besides its connector (TikTok: the address it fetches files from). */
  setUp?(networks: Networks, db: DbHandle['db']): void | Promise<void>;
  close(): Promise<void>;
}

/** Every case of the suite, by a short name: what `covered` is keyed by. */
export type Case =
  | 'race' | 'lostReply' | 'unclearNothingStored' | 'renewal' | 'renewalRace' | 'refusalAfterReconnect' | 'replacedSignIn'
  | 'unreadableSignIn' | 'signInRefused' | 'limited' | 'refused' | 'cannotPost' | 'disconnected' | 'disconnectRace' | 'secondTry'
  | 'endDate' | 'lapsedSweep' | 'lapsedSweepAfterReconnect' | 'oneKey' | 'imagesNotTaken' | 'imagesInOrder' | 'imageUploadFails'
  | 'imagesLostReply' | 'imagesSecondTry' | 'imagesUnclearNothingStored' | 'imageRefused' | 'imageUploadGone' | 'imagesAfterLimit'
  | 'imageChanged';

/**
 * Why a case does not run for a network: the test of the network's own that proves the same thing (`file` under
 * `apps/api/test` or, from the repo's root, `packages/...`; `test` is its title), or why it cannot happen there.
 */
export type Covered = { file: string; test: string } | { never: string };

/**
 * What the shared image cases need from a network that takes images, besides the `Harness` itself. Two kinds:
 * - a network with an upload of its own before the create (Bluesky): `failNextUpload` and `forgetUploads`;
 * - a network that takes the files inside the create itself (Telegram, Discord: `inCreate`), where nothing is
 *   uploaded before the arm and nothing is kept for a retry: `refuseNextImage` instead;
 * - a network that fetches each file from an address while the post is sent (Threads: `byAddress`).
 */
export type ImageHarness = {
  /** How many images the network took in so far: uploads, or images inside creates it stored. */
  uploads(): number;
  /**
   * The image descriptions the network holds for this post, in the post's order; undefined when it holds no such
   * post. A network that shows no descriptions (`descriptionMax: null`) answers an empty one for each image it holds.
   */
  descriptions(post: { postKey: string | null; text: string }): string[] | undefined;
} & (
  | {
      inCreate?: false;
      /** The next upload fails, and the network keeps nothing of it. */
      failNextUpload(): void;
      /**
       * The next create is refused because the network no longer has an upload it was given; it writes nothing. Left
       * out where the network's answer for a gone upload is the same as for a file it refuses (X: "Your media IDs are
       * invalid."): there the post fails rather than upload again every try, tested in the network's own file.
       */
      forgetUploads?(): void;
    }
  | {
      inCreate: true;
      /** The next create is refused for its image's size, and the network writes nothing. */
      refuseNextImage(): void;
    }
  | {
      /**
       * The network fetches each image from Builtiz's address while the post is sent (Threads, `byAddress` in its
       * rules): `uploads` counts its fetches. The suite serves the address itself, with the API's own code.
       */
      inCreate?: false;
      byAddress: true;
    }
);

export async function blueskyHarness(): Promise<Harness> {
  const stand = await startBlueskyStandIn();
  const account = stand.addAccount('builder.test', 'abcd-efgh-ijkl-mnop', 'A builder');
  const connector = realConnectors({ bluesky: { handleLookupUrl: stand.url, plcUrl: `${stand.url}/plc` } }).bluesky;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  return {
    network: 'bluesky',
    connector,
    signIn: () => connector.connect!({ handle: account.handle, password: account.appPassword }, base),
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step))),
    expirePass: () => stand.expirePasses(),
    endSignIn: () => stand.endSignIns(),
    creates: () => stand.creates,
    refreshes: () => stand.refreshes,
    records: ({ postKey }) => (postKey ? stand.recordsOf(account.did, postKey) : 0),
    images: {
      uploads: () => stand.uploads,
      // The record's own embed (app.bsky.embed.images): each image's `alt`, in the record's order.
      descriptions: ({ postKey }) => {
        const record = stand.records.find((one) => one.did === account.did && one.rkey === postKey)?.record;
        return record ? ((record.embed as { images?: Array<{ alt: string }> } | undefined)?.images ?? []).map((image) => image.alt) : undefined;
      },
      failNextUpload: () => stand.failUploads(1, 502),
      // Bluesky deletes an upload no post uses within minutes: the create answers `BlobNotFound`.
      forgetUploads: () => stand.next('blob_gone'),
    },
    close: () => stand.close(),
  };
}

/** LinkedIn, against a stand-in LinkedIn: the person allows Builtiz on its sign-in page, and it cannot check. */
export async function linkedinHarness(): Promise<Harness> {
  const stand = await startLinkedInStandIn();
  stand.addPerson('aBc123', 'A builder');
  const connector = realConnectors({ linkedin: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url } }).linkedin;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const returnTo = 'https://app.builtiz.test/api/social-accounts/linkedin/return';
  return {
    network: 'linkedin',
    connector,
    async signIn() {
      // The sign-in page answers at once with a code, as when the person presses Allow.
      const page = await fetch(connector.signInAddress!({ state: 'suite-state-0123456789', returnTo, codeChallenge: 'suite-challenge' }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return connector.finishConnect!({ code, returnTo, codeVerifier: 'suite-verifier' }, base);
    },
    next: (...steps) => stand.next(...steps.map((step) => (step === 'unknown_unsent' ? 'error_unsent' : step === 'takedown' ? 'forbidden' : step))),
    // LinkedIn has no pass that ends early and can be renewed: its sign-in lasts until its date.
    expirePass: () => undefined,
    endSignIn: () => stand.revokeAll(),
    creates: () => stand.creates,
    refreshes: () => 0,
    records: ({ text }) => stand.postsOf('urn:li:person:aBc123', text),
    images: {
      // Upload starts for the post's images; a post's link card would count too, and these posts have none.
      uploads: () => stand.uploads,
      // The post's own content: `media` (one image) or `multiImage` (2 to 20), each image's `altText`, in order.
      descriptions: ({ text }) => {
        const post = stand.posts.find((one) => one.author === 'urn:li:person:aBc123' && one.commentary === text);
        return post ? (post.images ?? []).map((image) => image.altText ?? '') : undefined;
      },
      failNextUpload: () => stand.failUploads(1, 502),
      forgetUploads: () => stand.next('image_gone'),
    },
    close: () => stand.close(),
  };
}

export async function fakeHarness(check: 'exact' | 'words' | 'none', options: FakeOptions = {}): Promise<Harness> {
  const fake = new FakeConnector(check, options);
  /** The fake network's post for one of ours: by the key, or by the words where it is read by them. */
  const held = ({ postKey, text }: { postKey: string | null; text: string }) => fake.posts.find((post) => (check === 'words' ? post.text === text : post.key === postKey));
  const images: ImageHarness = {
    uploads: () => fake.uploads.length,
    descriptions: (post) => held(post)?.images?.map((id) => fake.uploads.find((upload) => upload.networkMediaId === id)?.description ?? `no upload ${id}`),
    failNextUpload: () => void (fake.uploadFailsOnce = true),
    forgetUploads: () => void fake.next('stale_media'),
  };
  return {
    network: 'bluesky',
    ...(options.networkKey ? { networkKey: true } : {}),
    ...(options.images ? { images } : {}),
    connector: fake,
    signIn: () => fake.connect({ handle: 'fake.test' }),
    next: (...steps) => void fake.next(...steps),
    expirePass: () => void fake.next('expired'),
    endSignIn: () => {
      fake.signedIn = false;
      fake.next('expired');
    },
    creates: () => fake.creates,
    refreshes: () => fake.refreshes,
    // By the key where Builtiz's key is the network's; by the words where the network is read by them.
    records: ({ postKey, text }) => (check === 'words' ? fake.posts.filter((post) => post.text === text).length : fake.stored.filter((key) => key === postKey).length),
    close: async () => undefined,
  };
}

/**
 * The cases every network's connector must pass, run through the real publisher against real Postgres.
 * A new network passes this suite before it posts for anyone.
 */
export function describeConnector(name: string, makeHarness: () => Promise<Harness>, options: { images?: boolean; covered?: Partial<Record<Case, Covered>> } = {}): void {
  describe(`connector suite: ${name}`, () => {
    /**
     * One case of the suite. Where the network's test says the case is covered elsewhere, the case does not run: a
     * test checks that the named test still exists, so a renamed or deleted one fails here. Where it says the case
     * cannot happen, a skipped line says why.
     */
    const kase = (key: Case, title: string, run: (test: { skip: () => void }) => Promise<void>): void => {
      const where = options.covered?.[key];
      if (!where) return void it(title, run as Parameters<typeof it>[1]);
      if ('never' in where) return void it.skip(`${title}: cannot happen on ${name}, ${where.never}`, () => undefined);
      it(`${title}: proven for ${name} by "${where.test}" (${where.file})`, () => {
        const path = where.file.startsWith('packages/') ? new URL(`../../../${where.file}`, import.meta.url) : new URL(`./${where.file}`, import.meta.url);
        const titles = Array.from(readFileSync(path, 'utf8').matchAll(/\bit\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g), (found) => found[2]!.replace(/\\(.)/g, '$1'));
        expect(titles, `${where.file} no longer has a test called "${where.test}"`).toContain(where.test);
      });
    };
    let handle: DbHandle;
    let queue: Queue;
    let files: StorageStandIn;
    let storage: Storage;
    let harness: Harness;
    let networks: Networks;
    let deps: PublisherDeps;
    let fallback: FakeNetwork;
    let addresses: Server;

    beforeAll(async () => {
      handle = await freshDb();
      queue = await createQueue(testDatabaseUrl(), { role: 'api' });
      files = await startStorageStandIn();
      storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
      // A network that fetches images by address gets one served by the API's own code (media/post-images.ts).
      addresses = createServer((req, res) => {
        const [postId = '', mediaId = '', mark = ''] = (req.url ?? '').replace(/^\/api\/post-images\//, '').split('/');
        void postImage(handle.db, storage, readTokenKeys(TEST_TOKEN_KEYS), postId, mediaId, mark).then((image) => {
          if (!image) return res.writeHead(404, { 'cache-control': 'no-store' }).end();
          res.writeHead(200, { 'content-type': image.contentType, 'content-length': image.bytes.length, 'cache-control': 'no-store' }).end(image.bytes);
        }, () => res.writeHead(500).end());
      });
      await new Promise<void>((resolve) => addresses.listen(0, '127.0.0.1', resolve));
    });
    afterAll(async () => {
      await queue.stop();
      await files.stop();
      await new Promise((resolve) => addresses.close(resolve));
      await handle.pool.end();
    });

    /** A fresh network, a fresh Builtiz account, and one connected social account on it. */
    async function start(): Promise<SocialAccountRow> {
      await harness?.close();
      harness = await makeHarness();
      const real = realConnectors();
      networks = {
        keys: readTokenKeys(TEST_TOKEN_KEYS),
        offered: [harness.network],
        connectors: { ...real, [harness.network]: harness.connector },
        base: { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => harness.now?.() ?? new Date() },
        storage,
        imageAddress: postImageAddress(`http://127.0.0.1:${(addresses.address() as AddressInfo).port}`, readTokenKeys(TEST_TOKEN_KEYS)!),
      };
      await harness.setUp?.(networks, handle.db);
      fallback = new FakeNetwork();
      deps = { db: handle.db, network: networkRouter(handle.db, networks, fallback), queue };
      const [account] = await handle.db.insert(accounts).values({}).returning();
      const result = await reconnect(account!.id);
      if (result.kind !== 'connected') throw new Error(`connect answered ${result.kind}`);
      return result.row;
    }
    /** The person connects (again): a new sign-in from the network, saved. */
    const reconnect = async (accountId: string) => saveConnection(handle.db, queue, networks, accountId, harness.network, await harness.signIn());
    let texts = 0;
    afterAll(async () => harness?.close());

    /** A post with its words and the network's own choices, and no file yet. */
    const barePost = async (social: SocialAccountRow, publishAt: Date) =>
      (await seedPost(handle, { text: `hello from the suite ${(texts += 1)}`, publishAt, accountId: social.accountId, socialAccountId: social.id, network: social.network, ...(harness.post?.networkDetails ? { networkDetails: harness.post.networkDetails } : {}) })).id;
    /** A post as the network takes one: with the one image or video it must carry, where it takes no words alone. */
    const newPost = async (social: SocialAccountRow, publishAt = new Date(Date.now() - 1_000)) => {
      const id = await barePost(social, publishAt);
      const carries = harness.post?.media;
      if (carries) await handle.db.insert(postMedia).values({ postId: id, mediaId: (carries === 'video' ? await storedVideo(social.accountId) : await storedImage(social.accountId, 64)).id, position: 0, ...(carries === 'image' ? { description: 'The one image' } : {}) });
      return id;
    };
    const row = async (id: string) => (await handle.db.select().from(posts).where(eq(posts.id, id)))[0]!;
    const social = async (id: string) => (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!;
    /**
     * Sends the post now, to the end. A network that finishes a post afterwards takes it (the post is Checking), then
     * says it is up, and the check settles it: the answer is the check's.
     */
    const finishSend = async (id: string, result: PublishResult) => {
      if (result !== 'unconfirmed' || !harness.finishLater) return result;
      await harness.finishLater(await row(id));
      return checkPost(deps, id);
    };
    const send = async (id: string) => finishSend(id, await publishPost(deps, id));
    /** The network can say whether a post is there: exactly by its key, or by its words. */
    const exact = () => harness.connector.rules.check !== 'none';
    const renewsQuietly = () => harness.connector.rules.renewal === 'builtiz';

    kase('race', 'lets one of ten racing deliveries post, once', async () => {
      const account = await start();
      const id = await newPost(account);
      const results = await Promise.all(Array.from({ length: 10 }, () => publishPost(deps, id)));
      expect(results.filter((r) => r === (harness.finishLater ? 'unconfirmed' : 'posted'))).toHaveLength(1);
      expect(results.filter((r) => r === 'skipped')).toHaveLength(9);
      expect(harness.creates()).toBe(1);
      if (harness.finishLater) {
        await harness.finishLater(await row(id));
        expect(await checkPost(deps, id)).toBe('posted');
        expect(harness.creates()).toBe(1);
      }
      const post = await row(id);
      expect(post).toMatchObject({ status: 'posted', problem: null });
      expect(post.url).toMatch(/^https:\/\//);
      expect(post.externalId).toBeTruthy();
      expect(harness.records(post)).toBe(1);
      // Nothing went to the test network.
      expect(fallback.calls).toBe(0);
    });

    kase('lostReply', 'settles a lost reply by reading the post back, never by sending again', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('lost_reply');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      // Where the network cannot be asked, the person is asked at once; elsewhere the check settles it.
      expect((await row(id)).problem).toBe(exact() ? null : 'unclear');
      expect(await publishPost(deps, id)).toBe('skipped');
      const checked = await checkPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(checked).toBe('posted');
        expect(post.status).toBe('posted');
        expect(post.url).toMatch(/^https:\/\//);
      } else {
        // A network that cannot check leaves the post Checking; it is never called failed or sent again. The
        // person is asked at once whether it is there.
        expect(checked).toBe('skipped');
        expect(post).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      }
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(1);
    });

    kase('unclearNothingStored', 'fails a post whose send was unclear and that the network does not have', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('unknown_unsent');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      const checked = await checkPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(checked).toBe('failed');
        expect(post).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
      } else {
        expect(post.status).toBe('unconfirmed');
      }
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
    });

    kase('renewal', 'renews a pass that ended and posts once, saving the new pass before it is used', async () => {
      const account = await start();
      if (!renewsQuietly()) return;
      const [before] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const id = await newPost(account);
      harness.expirePass();
      expect(await send(id)).toBe('posted');
      expect(harness.refreshes()).toBe(1);
      const post = await row(id);
      expect(harness.records(post)).toBe(1);
      const [after] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      expect(after!.secrets).not.toBe(before!.secrets);
      // The next post uses the saved pass and needs no renewal.
      const next = await newPost(account);
      expect(await send(next)).toBe('posted');
      expect(harness.refreshes()).toBe(1);
    });

    kase('renewalRace', 'renews once when several posts find the pass ended at the same moment', async () => {
      const account = await start();
      if (!renewsQuietly()) return;
      const ids = await Promise.all(Array.from({ length: 5 }, () => newPost(account)));
      const attempts = await Promise.all(ids.map(id => seedInFlight(handle, id)));
      harness.expirePass();
      const results = await Promise.all(attempts.map(async attempt => finishSend(attempt.post.id, await sendClaimed(deps, attempt))));
      expect(results).toEqual(Array(5).fill('posted'));
      // One renewal, taken in turn under the row lock: a second one would use a pass the network already replaced.
      expect(harness.refreshes()).toBe(1);
      for (const id of ids) expect(harness.records(await row(id))).toBe(1);
    });

    kase('refusalAfterReconnect', 'a refusal that arrives after the person reconnected marks nothing and holds nothing', async () => {
      const account = await start();
      const waiting = await newPost(account, new Date(Date.now() + 3_600_000));
      const [before] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const old = JSON.parse(networks.keys!.decrypt(before!.secrets, `social_account_secrets:${account.id}:secrets`)) as Record<string, string>;
      // The person connects again: a new sign-in is stored.
      await reconnect(account.accountId);
      const [after] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
      const fresh = JSON.parse(networks.keys!.decrypt(after!.secrets, `social_account_secrets:${account.id}:secrets`)) as Record<string, string>;
      // A send that was refused with the old sign-in reports it now.
      expect(await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', { secrets: { ...old, stale: 'yes' }, keys: networks.keys! })).toBe(false);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect((await row(waiting)).status).toBe('scheduled');
      // The same report about the sign-in that is stored does mark it.
      expect(await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', { secrets: fresh, keys: networks.keys! })).toBe(true);
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting' });
      expect((await row(waiting)).status).toBe('on_hold');
    });

    kase('replacedSignIn', 'a send refused with a sign-in the person has since replaced is tried again, and marks nothing', async () => {
      const account = await start();
      const id = await newPost(account);
      const publish = harness.connector.publish.bind(harness.connector);
      let first = true;
      // The first send is refused; while it was on its way, the person reconnected.
      harness.connector.publish = async (...args) => {
        if (!first) return publish(...args);
        first = false;
        await reconnect(account.accountId);
        return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: 'refused with the old sign-in' };
      };
      expect(await publishPost(deps, id)).toBe('not_sent');
      expect((await queuedJobs(handle, PUBLISH_QUEUE, id)).at(-1)!.lane).toBe(account.id);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      const post = await row(id);
      expect(post.status).toBe('scheduled');
      // It waits its usual minute, then posts with the new sign-in.
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
      expect(await send(id)).toBe('posted');
      expect(harness.records(await row(id))).toBe(1);
    });

    kase('unreadableSignIn', 'a stored sign-in the keys cannot read sends nothing and marks nothing: the post waits for the right keys', async () => {
      const account = await start();
      const id = await newPost(account);
      // The key it was stored under is not in TOKEN_KEYS: a wrong setting, not a sign-in the network ended.
      const other = { ...networks, keys: readTokenKeys(`other:${Buffer.alloc(32, 9).toString('base64')}`) };
      const lost: PublisherDeps = { ...deps, network: networkRouter(handle.db, other, fallback) };
      const lines: string[] = [];
      const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      try {
        expect(await publishPost(lost, id)).toBe('not_sent');
      } finally {
        said.mockRestore();
      }
      expect(lines).toContain(`[publish] a ${harness.network} sign-in could not be read; private details omitted`);
      expect(lines.join(' ')).not.toContain(account.id);
      expect(await row(id)).toMatchObject({ status: 'scheduled' });
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect(harness.creates()).toBe(0);
    });

    kase('signInRefused', 'puts the post on hold when the network refuses the sign-in for good, with every other scheduled post of the account', async () => {
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      const id = await newPost(account);
      harness.endSignIn();
      expect(await publishPost(deps, id)).toBe('on_hold');
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem: 'needs_reconnecting' });
      expect(harness.records(await row(id))).toBe(0);
      const tries = await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, id));
      expect(tries).toHaveLength(1);
      expect(tries[0]).toMatchObject({ phase: 'done', outcome: 'auth' });
      // A post that comes due while the account needs reconnecting calls nobody.
      const creates = harness.creates();
      const due = await newPost(account);
      expect(await publishPost(deps, due)).toBe('on_hold');
      expect(harness.creates()).toBe(creates);
    });

    kase('limited', 'waits until the time the network named when it is limited, and sends nothing before it', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('limited');
      const sentAt = Date.now();
      expect(await publishPost(deps, id)).toBe('limited');
      const post = await row(id);
      expect(post).toMatchObject({ status: 'scheduled', problem: 'limited' });
      // Never sooner than a minute after the send: Bluesky names its own time (10 minutes in the stand-in), TikTok's
      // limit is counted by the minute, LinkedIn names none and its limit resets at 00:01 UTC, which near midnight is
      // only a minute or two away (a run at 23:56 UTC failed on 5).
      // Counted from after the send, except where the network's wait is exactly a minute from it (`limitFromSend`).
      const earliest = harness.limitFromSend ? sentAt + 60_000 - 1 : Date.now() + 60_000;
      expect(post.notBefore!.getTime()).toBeGreaterThan(earliest);
      // The claim refuses it until then: no second create.
      expect(await publishPost(deps, id)).toBe('skipped');
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
      const jobs = await queuedJobs(handle, PUBLISH_QUEUE, id);
      expect(jobs.at(-1)!.startAfter.getTime()).toBeGreaterThan(earliest);
      // In the social account's own lane.
      expect(jobs.at(-1)!.lane).toBe(account.id);
    });

    kase('refused', 'fails a post the network refuses, with our own reason, and does not try again', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('refused');
      expect(await publishPost(deps, id)).toBe('failed');
      const post = await row(id);
      expect(post).toMatchObject({ status: 'failed', problem: 'refused' });
      expect(await publishPost(deps, id)).toBe('skipped');
      expect(harness.creates()).toBe(1);
      expect(harness.records(post)).toBe(0);
    });

    kase('cannotPost', 'puts the post on hold when the network says the account cannot post', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('takedown');
      expect(await publishPost(deps, id)).toBe('on_hold');
      // LinkedIn and Telegram answer one refusal for both (403; on Telegram, the bot removed from the channel):
      // signing in again is the way out either way.
      const problem = harness.network === 'linkedin' || harness.network === 'telegram' ? 'needs_reconnecting' : 'account_cannot_post';
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem });
    });

    kase('disconnected', 'sends nothing for a disconnected account: its posts are on hold, and reconnecting schedules the ones still ahead', async () => {
      const account = await start();
      const ahead = await newPost(account, new Date(Date.now() + 3_600_000));
      const passed = await newPost(account, new Date(Date.now() + 1_500));
      expect(await disconnect(handle.db, networks, account.accountId, account.id)).toMatchObject({ kind: 'done', onHold: 2 });
      expect(await row(ahead)).toMatchObject({ status: 'on_hold', problem: 'disconnected' });
      expect(await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id))).toHaveLength(0);
      // A job that was already on its way finds nothing to claim.
      expect(await publishPost(deps, ahead)).toBe('skipped');
      await new Promise((resolve) => setTimeout(resolve, 1_600));
      const again = await reconnect(account.accountId);
      // This count offers a batch action. TikTok's missed post stays on hold below,
      // but only the composer can ask the person for the consent needed to reschedule it.
      expect(again).toMatchObject({ kind: 'connected', scheduledAgain: 1, stillOnHold: harness.network === 'tiktok' ? 0 : 1 });
      if (again.kind !== 'connected') return;
      // The same row, not a second one.
      expect(again.row.id).toBe(account.id);
      expect(await row(ahead)).toMatchObject({ status: 'scheduled', problem: null });
      // Its time passed while the account was disconnected: it waits for the person, and is never posted late unasked.
      expect(await row(passed)).toMatchObject({ status: 'on_hold' });
      expect(await publishPost(deps, passed)).toBe('skipped');
      expect((await queuedJobs(handle, PUBLISH_QUEUE, ahead)).length).toBeGreaterThan(0);
      expect(harness.creates()).toBe(0);
    });

    kase('disconnectRace', 'a disconnect and a claim never both win: the post is posted once or on hold, never both', async () => {
      for (let round = 0; round < 5; round += 1) {
        const account = await start();
        const id = await newPost(account);
        // On a network that finishes a post afterwards, a post it took is Checking: it went out, as a posted one did.
        const [, result] = await Promise.all([disconnect(handle.db, networks, account.accountId, account.id), publishPost(deps, id)]);
        const post = await row(id);
        const took = harness.finishLater ? 'unconfirmed' : 'posted';
        expect([took, 'on_hold']).toContain(post.status);
        expect(result === took ? post.status : 'on_hold').toBe(post.status);
        expect(harness.records(post)).toBe(post.status === took ? 1 : 0);
      }
    });

    kase('secondTry', 'never sends a post again that an earlier try already posted', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('lost_reply');
      expect(await publishPost(deps, id)).toBe('unconfirmed');
      // Something puts the post back to scheduled without a check (it should never happen; if it does, no second post).
      await handle.db.update(posts).set({ status: 'scheduled' }).where(eq(posts.id, id));
      const result = await publishPost(deps, id);
      const post = await row(id);
      if (exact()) {
        expect(result).toBe('posted');
        expect(harness.creates()).toBe(1);
        expect(harness.records(post)).toBe(1);
      }
      // A network that cannot check has no way to know: such a post is never put back to scheduled by Builtiz
      // itself (it stays Checking for the person), so this made-up case proves nothing for it.
      // Every try used one key.
      expect(post.postKey).toBeTruthy();
    });

    kase('endDate', 'a sign-in past its end date sends nothing: the account needs reconnecting and its posts wait', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      expect(account.signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      const id = await newPost(account);
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      expect(await publishPost(deps, id)).toBe('on_hold');
      expect(await row(id)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold', problem: 'needs_reconnecting' });
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting' });
      expect(harness.creates()).toBe(0);
      // Signing in again sets a new end date, and the post still ahead is scheduled.
      const again = await reconnect(account.accountId);
      expect(again).toMatchObject({ kind: 'connected', scheduledAgain: 1 });
      expect((await social(account.id)).signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
      expect(await row(later)).toMatchObject({ status: 'scheduled' });
    });

    kase('lapsedSweep', 'the worker ends a lapsed sign-in before its posts come due, and never tries to renew it', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      // Not renewed for 40 days: a network Builtiz renews would be renewed now. This one is left alone.
      await handle.db.update(socialAccountSecrets).set({ renewedAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(socialAccountSecrets.socialAccountId, account.id));
      expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 0, unread: 0 });
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect(await endLapsedSignIns(handle.db, networks)).toBe(0);
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      expect(await endLapsedSignIns(handle.db, networks)).toBe(1);
      expect(await social(account.id)).toMatchObject({ status: 'needs_reconnecting', problem: 'needs_reconnecting' });
      expect(await row(later)).toMatchObject({ status: 'on_hold' });
      expect(await endLapsedSignIns(handle.db, networks)).toBe(0);
      expect(harness.creates()).toBe(0);
    });

    kase('lapsedSweepAfterReconnect', 'a sweep that read a lapsed sign-in leaves alone a reconnect that came first', async () => {
      if (renewsQuietly()) return;
      const account = await start();
      const later = await newPost(account, new Date(Date.now() + 3_600_000));
      // The sweep read the account as lapsed; then the person reconnected, with a new end date; then the sweep acts.
      await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1_000) }).where(eq(socialAccounts.id, account.id));
      await reconnect(account.accountId);
      await markNeedsReconnecting(handle.db, account.id, 'needs_reconnecting', undefined, undefined, true);
      expect(await social(account.id)).toMatchObject({ status: 'connected' });
      expect(await row(later)).toMatchObject({ status: 'scheduled' });
    });

    kase('oneKey', 'keeps one key for a post across tries', async () => {
      const account = await start();
      const id = await newPost(account);
      harness.next('limited');
      await publishPost(deps, id);
      const first = (await row(id)).postKey;
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
      expect(await send(id)).toBe('posted');
      // A network that names each post itself gives the second try a key of its own, once it said the first is
      // not there; every other network keeps Builtiz's one key.
      if (harness.networkKey) expect((await row(id)).postKey).not.toBe(first);
      else expect((await row(id)).postKey).toBe(first);
      expect(harness.records(await row(id))).toBe(1);
    });

    // The image cases (the comment at the top of this file says how a network asks for them).

    /** A checked image of the account, stored as the convert job leaves it. */
    async function storedImage(accountId: string, side: number) {
      const bytes = await sharp({ create: { width: side, height: side, channels: 3, background: { r: 200, g: 30, b: side % 255 } } }).jpeg().toBuffer();
      const storageKey = `images/${randomUUID()}.jpg`;
      const etag = await storage.put(storageKey, bytes, 'image/jpeg');
      const [file] = await handle.db.insert(media).values({ accountId, contentType: 'image/jpeg', bytes: bytes.length, width: side, height: side, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
      return file!;
    }
    /** A checked video of the account, stored as the convert job leaves it. */
    async function storedVideo(accountId: string) {
      const bytes = randomBytes(20_000);
      const storageKey = `videos/${randomUUID()}.mp4`;
      const etag = await storage.put(storageKey, bytes, 'video/mp4');
      const [file] = await handle.db.insert(media).values({ accountId, kind: 'video', contentType: 'video/mp4', bytes: bytes.length, width: 1080, height: 1920, durationMs: 12_000, etag, storageKey, receivedAt: sql`now()`, uploadedAt: sql`now()` }).returning();
      return file!;
    }
    /** A post due now with this many images on it, described "Image 1", "Image 2" and so on. */
    async function newImagePost(social: SocialAccountRow, count: number) {
      const id = await barePost(social, new Date(Date.now() - 1_000));
      const stored = [];
      for (let position = 0; position < count; position += 1) {
        const file = await storedImage(social.accountId, 40 + position);
        await handle.db.insert(postMedia).values({ postId: id, mediaId: file.id, position, description: `Image ${position + 1}` });
        stored.push(file);
      }
      // What the network holds: the descriptions, or an empty one per image where the network shows none.
      const noneShown = harness.connector.rules.images?.descriptionMax === null;
      return { id, files: stored, descriptions: stored.map((_, at) => (noneShown ? '' : `Image ${at + 1}`)) };
    }
    const savedUploads = (id: string) => handle.db.select().from(postMedia).where(eq(postMedia.postId, id)).orderBy(asc(postMedia.position));
    /** The next try, now: what the queue does when the wait is over. */
    const again = async (id: string) => {
      await handle.db.update(posts).set({ notBefore: null }).where(eq(posts.id, id));
      return send(id);
    };
    const imagesOf = () => {
      if (!harness.images) throw new Error(`${name}: the image cases need \`images\` on the harness (connector-suite.ts, at the top).`);
      return harness.images;
    };
    /** The harness of a network with an upload of its own before the create. */
    const uploadsFirst = () => {
      const images = imagesOf();
      if (images.inCreate || 'byAddress' in images) throw new Error(`${name} takes no upload of its own: this case is for a network that uploads first.`);
      return images;
    };
    /** True for a network that takes the files inside the create (Telegram, Discord). */
    const inCreate = () => imagesOf().inCreate === true;
    /** True for a network that fetches each file from Builtiz's address (Threads). */
    const byAddress = () => 'byAddress' in imagesOf();

    it('says whether it takes images as its rules do, so the image cases run exactly where Builtiz sends images', async () => {
      await start();
      const takes = Boolean(harness.connector.rules.images);
      expect(Boolean(options.images), takes ? `${name}'s rules take images: pass { images: true } to describeConnector, and give its harness \`images\`.` : `${name}'s rules take no images: leave { images: true } out.`).toBe(takes);
      expect(Boolean(harness.images), takes ? `${name}'s rules take images: its harness needs \`images\`.` : `${name}'s rules take no images: leave \`images\` off its harness.`).toBe(takes);
    });

    if (!options.images) {
      it.skip(`images: no image case runs, since Builtiz sends no images to ${name}`, () => undefined);

      kase('imagesNotTaken', 'a post with images is failed before the network is called, never sent without them', async () => {
        const account = await start();
        const post = await newImagePost(account, 1);
        // Counted from here: a network that sends a video has read files in the cases before this one.
        const reads = files.calls.filter((line) => line.startsWith('GET ')).length;
        expect(await publishPost(deps, post.id)).toBe('failed');
        expect(await row(post.id)).toMatchObject({ status: 'failed', problem: 'images_not_taken' });
        expect(harness.creates()).toBe(0);
        expect(files.calls.filter((line) => line.startsWith('GET '))).toHaveLength(reads);
      });
      return;
    }

    kase('imagesInOrder', 'images: uploads each image, then creates the post once, with its images in order and their descriptions', async () => {
      const account = await start();
      const post = await newImagePost(account, 3);
      expect(await send(post.id)).toBe('posted');
      expect(await publishPost(deps, post.id)).toBe('skipped');
      expect([imagesOf().uploads(), harness.creates()]).toEqual([3, 1]);
      const sent = await row(post.id);
      expect(harness.records(sent)).toBe(1);
      expect(imagesOf().descriptions(sent)).toEqual(post.descriptions);
      expect(fallback.calls).toBe(0);
    });

    kase('imageUploadFails', 'images: an upload that fails sends nothing, the try is never armed, and the next try posts once', async (test) => {
      const account = await start();
      // Files inside the create, or fetched by the network: nothing is uploaded before the arm (a fetch that fails is
      // in the network's own tests).
      if (inCreate() || byAddress()) return test.skip();
      const post = await newImagePost(account, 2);
      uploadsFirst().failNextUpload();
      expect(await publishPost(deps, post.id)).toBe('not_sent');
      expect(harness.creates()).toBe(0);
      expect(harness.records(await row(post.id))).toBe(0);
      expect((await handle.db.select().from(publishAttempts).where(eq(publishAttempts.postId, post.id))).map((one) => one.armedAt)).toEqual([null]);
      expect(await again(post.id)).toBe('posted');
      const sent = await row(post.id);
      expect([harness.creates(), harness.records(sent)]).toEqual([1, 1]);
      expect(imagesOf().descriptions(sent)).toEqual(post.descriptions);
    });

    kase('imagesLostReply', 'images: a create whose answer was lost is never sent again, and the post is there once with its images', async () => {
      const account = await start();
      const post = await newImagePost(account, 2);
      harness.next('lost_reply');
      expect(await publishPost(deps, post.id)).toBe('unconfirmed');
      expect(await publishPost(deps, post.id)).toBe('skipped');
      const checked = await checkPost(deps, post.id);
      if (exact()) {
        expect(checked).toBe('posted');
        expect((await row(post.id)).status).toBe('posted');
      } else {
        // A network that cannot be asked: the person is, and nothing is sent again.
        expect(checked).toBe('skipped');
        expect(await row(post.id)).toMatchObject({ status: 'unconfirmed', problem: 'unclear' });
      }
      const sent = await row(post.id);
      expect([harness.creates(), imagesOf().uploads(), harness.records(sent)]).toEqual([1, 2, 1]);
      expect(imagesOf().descriptions(sent)).toEqual(post.descriptions);
    });

    kase('imagesSecondTry', 'images: a post an earlier try already put on the network reads no file, uploads nothing and is not sent again', async () => {
      const account = await start();
      const post = await newImagePost(account, 2);
      harness.next('lost_reply');
      expect(await publishPost(deps, post.id)).toBe('unconfirmed');
      const reads = files.calls.filter((line) => line.startsWith('GET ')).length;
      // Put back to be sent again, as a try that was taken back is (it should never happen after a send; if it does, no second post).
      await handle.db.update(posts).set({ status: 'scheduled', notBefore: null }).where(eq(posts.id, post.id));
      const result = await publishPost(deps, post.id);
      const sent = await row(post.id);
      if (exact()) {
        expect(result).toBe('posted');
        expect([harness.creates(), imagesOf().uploads(), files.calls.filter((line) => line.startsWith('GET ')).length]).toEqual([1, 2, reads]);
        expect(harness.records(sent)).toBe(1);
      }
      // A network that cannot check has no way to know (as in the case without images): Builtiz never puts such a
      // post back itself. Every try used one key.
      expect(sent.postKey).toBeTruthy();
    });

    kase('imagesUnclearNothingStored', 'images: a send whose outcome was unclear and that the network does not have is failed, with nothing sent again', async () => {
      const account = await start();
      const post = await newImagePost(account, 1);
      harness.next('unknown_unsent');
      expect(await publishPost(deps, post.id)).toBe('unconfirmed');
      const checked = await checkPost(deps, post.id);
      const after = await row(post.id);
      if (exact()) {
        expect(checked).toBe('failed');
        expect(after).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
      } else {
        expect(after.status).toBe('unconfirmed');
      }
      expect([harness.creates(), harness.records(after)]).toEqual([1, 0]);
    });

    kase('imageRefused', 'images: a create refused for an image it will not take fails the post saying so, and nothing is sent again', async (test) => {
      const account = await start();
      const images = imagesOf();
      if (!images.inCreate) return test.skip();
      const post = await newImagePost(account, 2);
      images.refuseNextImage();
      expect(await publishPost(deps, post.id)).toBe('failed');
      const after = await row(post.id);
      expect(after).toMatchObject({ status: 'failed', problem: 'image_too_large' });
      expect([harness.creates(), images.uploads(), harness.records(after)]).toEqual([1, 0, 0]);
      expect(await publishPost(deps, post.id)).toBe('skipped');
      expect(harness.creates()).toBe(1);
    });

    kase('imageUploadGone', 'images: a create refused for an upload the network no longer has sends nothing; the next try uploads again and posts once', async (test) => {
      const account = await start();
      // Files inside the create, or fetched by the network: no upload is kept, so none can be forgotten. A network
      // that cannot say an upload is gone (X) has no such case.
      if (inCreate() || byAddress()) return test.skip();
      const forget = uploadsFirst().forgetUploads;
      if (!forget) return test.skip();
      const post = await newImagePost(account, 2);
      forget();
      expect(await publishPost(deps, post.id)).toBe('not_sent');
      expect(await row(post.id)).toMatchObject({ status: 'scheduled' });
      expect(harness.records(await row(post.id))).toBe(0);
      // Whatever was saved of the forgotten uploads is gone, so none is named again.
      expect((await savedUploads(post.id)).map((one) => [one.networkMediaId, one.networkMediaSavedAt])).toEqual([
        [null, null],
        [null, null],
      ]);
      expect(await again(post.id)).toBe('posted');
      const sent = await row(post.id);
      expect([imagesOf().uploads(), harness.records(sent)]).toEqual([4, 1]);
      expect(imagesOf().descriptions(sent)).toEqual(post.descriptions);
    });

    kase('imagesAfterLimit', 'images: a try after one the network made wait uploads again only what the network no longer keeps', async () => {
      const account = await start();
      const post = await newImagePost(account, 2);
      harness.next('limited');
      expect(await publishPost(deps, post.id)).toBe('limited');
      // Files inside the create, or fetched only once the network took the post (TikTok): the network that made
      // Builtiz wait stored none of them.
      expect(imagesOf().uploads()).toBe(inCreate() || harness.connector.rules.images?.fetchedAfterTake ? 0 : 2);
      const keeps = Boolean(harness.connector.rules.images?.keptSeconds);
      // Where the network keeps an upload for a time, what it called each is saved before the create; where it
      // states no time (Bluesky), nothing is saved.
      expect((await savedUploads(post.id)).map((one) => one.networkMediaId !== null && one.networkMediaSavedAt !== null)).toEqual([keeps, keeps]);
      expect(await again(post.id)).toBe('posted');
      const sent = await row(post.id);
      // Fetched by the network: the same container is used again, so nothing is fetched twice.
      expect(imagesOf().uploads()).toBe(keeps || inCreate() || byAddress() ? 2 : 4);
      expect([harness.creates(), harness.records(sent)]).toEqual([2, 1]);
      expect(imagesOf().descriptions(sent)).toEqual(post.descriptions);
    });

    kase('imageChanged', 'images: a file that changed in storage fails the post in words before any call to the network', async () => {
      const account = await start();
      const post = await newImagePost(account, 2);
      files.bucket('files').set(post.files[1]!.storageKey!, { body: Buffer.from('another file'), contentType: 'image/jpeg', etag: 'another-mark' });
      expect(await publishPost(deps, post.id)).toBe('failed');
      expect(await row(post.id)).toMatchObject({ status: 'failed', problem: 'image_changed' });
      expect([imagesOf().uploads(), harness.creates()]).toEqual([0, 0]);
    });
  });
}
