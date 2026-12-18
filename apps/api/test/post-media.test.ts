import { randomUUID } from 'node:crypto';
import * as contracts from '@builtiz/contracts';
import { draftMedia, drafts, media, postMedia, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { RULES } from '@builtiz/connectors/rules';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteMedia } from '../src/media/media.js';
import { schedule } from '../src/posts.js';
import { freshDb, queuedJobs, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

/**
 * Images are approved with the words: Schedule copies the draft's images for each network onto its post, by the
 * rules the composer shows, and later changes to the draft reach a post only with Update post.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let me: TestPerson;
const http = () => me.agent;
const later = () => new Date(Date.now() + 3_600_000).toISOString();

/** A ready image, straight in the table: the upload and its check have their own tests (media.test.ts). */
async function image(contentType = 'image/jpeg', accountId = me.accountId): Promise<string> {
  const [row] = await handle.db
    .insert(media)
    .values({ accountId, contentType, bytes: 1000, width: 64, height: 48, etag: 'e', storageKey: `images/${randomUUID()}.jpg`, receivedAt: sql`now()`, uploadedAt: sql`now()` })
    .returning();
  return row!.id;
}

async function account(network: contracts.SocialNetwork): Promise<string> {
  const [row] = await handle.db.insert(socialAccounts).values({ accountId: me.accountId, network, networkAccountId: `id:${randomUUID()}`, handle: `me-on-${network}` }).returning();
  return row!.id;
}

/** A draft with these images, saved through the API. */
async function draftWith(ids: string[], more: Record<string, unknown> = {}): Promise<contracts.Draft> {
  const draft = (await http().post('/api/drafts').send({ text: 'Shipped today.' }).expect(201)).body as contracts.Draft;
  return (await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: ids.map((id, at) => ({ id, description: `Image ${at + 1}` })), ...more }).expect(200)).body;
}

/** `null` names the test network. */
const scheduleOn = (draft: contracts.Draft, socialAccountIds: string[] | null) =>
  http().post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), ...(socialAccountIds ? { socialAccountIds } : { socialAccountId: null }) });
const idsOf = (post: contracts.Post) => (post.media ?? []).map((one) => one.id);

// Every live network takes images now; X stands in for one that does not, in this file only, so that rule keeps its tests.
const xRules = RULES.x as { images?: unknown };
const xImages = xRules.images;
beforeAll(async () => {
  xRules.images = undefined;
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
  me = await api.person();
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${drafts}, ${media}, ${socialAccounts} cascade`);
});
afterAll(async () => {
  xRules.images = xImages;
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

describe('Schedule copies the images onto the post', () => {
  it('in the draft\'s order, with each description, and the post answers them', async () => {
    const [a, b] = [await image(), await image()];
    const draft = await draftWith([b, a]);
    const answer = await scheduleOn(draft, null).expect(201);
    expect(contracts.isScheduled(answer.body)).toBe(true);
    const [post] = answer.body.posts as contracts.Post[];
    expect(post!.media).toEqual([
      { id: b, kind: 'image', url: `/api/media/${b}/file`, smallUrl: `/api/media/${b}/small`, description: 'Image 1', contentType: 'image/jpeg', width: 64, height: 48, bytes: 1000 },
      { id: a, kind: 'image', url: `/api/media/${a}/file`, smallUrl: `/api/media/${a}/small`, description: 'Image 2', contentType: 'image/jpeg', width: 64, height: 48, bytes: 1000 },
    ]);
    expect(post!.changed).toBe(false);
    expect(idsOf((await http().get(`/api/posts/${post!.id}`).expect(200)).body)).toEqual([b, a]);
    const listed = (await http().get('/api/posts?view=scheduled').expect(200)).body.posts[0];
    expect(listed.media.map((one: contracts.AttachedMedia) => one.id)).toEqual([b, a]);
    expect(listed.changed).toBe(false);
  });

  it('a post with no images answers none, and nothing changes for a draft without images', async () => {
    const draft = (await http().post('/api/drafts').send({ text: 'Words only.' }).expect(201)).body as contracts.Draft;
    const [post] = (await scheduleOn(draft, null).expect(201)).body.posts as contracts.Post[];
    expect(post!.media).toEqual([]);
    expect(post!.changed).toBe(false);
    expect(await handle.db.select().from(postMedia)).toHaveLength(0);
  });

  it('sends a network that takes fewer its first images, or the ones chosen for it, or none', async () => {
    const all = [await image(), await image(), await image(), await image(), await image(), await image()];
    // The test network takes 4.
    const first = await draftWith(all);
    expect(idsOf((await scheduleOn(first, null).expect(201)).body.posts[0])).toEqual(all.slice(0, 4));

    const x = await account('x');
    const threads = await account('threads');
    // X's images are not built, and with no choice for it the press is refused whole.
    const refused = await scheduleOn(await draftWith(all), [x, threads]).expect(400);
    expect(refused.body.message).toBe("Builtiz can't post images on X yet. Nothing was scheduled. Post the words alone on X, or leave it out.");
    // X posts the words alone; Threads takes all six.
    const draft = await draftWith(all, { mediaChoices: { x: { mode: 'none' } } });
    const made = (await scheduleOn(draft, [x, threads]).expect(201)).body.posts as contracts.Post[];
    const onX = made.find((one) => one.network === 'x')!;
    expect(onX.media).toEqual([]);
    expect(onX.changed).toBe(false);
    expect(idsOf(made.find((one) => one.network === 'threads')!)).toEqual(all);
  });

  it('refuses in words what the network\'s image rules refuse: a description too long, too many words with images, a GIF beside photos', async () => {
    const [a, gif] = [await image(), await image('image/gif')];
    // The test network: descriptions up to 100 characters, 200 characters of words with images, 1 GIF on its own.
    const long = (await http().post('/api/drafts').send({ text: 'Short.' }).expect(201)).body as contracts.Draft;
    const described = (await http().patch(`/api/drafts/${long.id}`).send({ revision: long.revision, media: [{ id: a, description: 'd'.repeat(140) }] }).expect(200)).body as contracts.Draft;
    expect((await scheduleOn(described, null).expect(400)).body.message).toBe("Image 1's description is 40 characters over for Test network. Nothing was scheduled. Shorten it.");

    const wordy = (await http().post('/api/drafts').send({ text: 'w'.repeat(205) }).expect(201)).body as contracts.Draft;
    const pictured = (await http().patch(`/api/drafts/${wordy.id}`).send({ revision: wordy.revision, media: [{ id: a, description: '' }] }).expect(200)).body as contracts.Draft;
    expect((await scheduleOn(pictured, null).expect(400)).body.message).toBe('Cut 5 characters to post this with images on Test network. Nothing was scheduled. Test network takes 200 characters with images.');

    const mixed = await draftWith([a, gif]);
    expect((await scheduleOn(mixed, null).expect(400)).body.message).toBe('On Test network, a GIF must be the only image. Nothing was scheduled. Choose the images for Test network.');
    expect(await handle.db.select().from(posts)).toHaveLength(0);
  });
});

describe('a change to the draft\'s images after Schedule', () => {
  it('shows as changed and reaches the post only with Update post', async () => {
    const [a, b, c] = [await image(), await image(), await image()];
    const draft = await draftWith([a, b]);
    const [post] = (await scheduleOn(draft, null).expect(201)).body.posts as contracts.Post[];
    // Another order, another image, another description: each is a change not in the post yet.
    for (const change of [[{ id: b, description: 'Image 2' }, { id: a, description: 'Image 1' }], [{ id: a, description: 'Image 1' }, { id: c, description: '' }], [{ id: a, description: 'Other words' }, { id: b, description: 'Image 2' }], []]) {
      const now = (await http().get(`/api/drafts/${draft.id}`).expect(200)).body as contracts.Draft;
      const saved = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: now.revision, media: change }).expect(200)).body as contracts.Draft;
      expect(saved.posts[0]!.changed).toBe(true);
      expect(idsOf(saved.posts[0]!)).toEqual([a, b]);
      expect((await http().get('/api/posts?view=scheduled').expect(200)).body.posts[0].changed).toBe(true);
    }
    // Back as approved: no change to show.
    const now = (await http().get(`/api/drafts/${draft.id}`).expect(200)).body as contracts.Draft;
    const back = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: now.revision, media: [{ id: a, description: 'Image 1' }, { id: b, description: 'Image 2' }] }).expect(200)).body as contracts.Draft;
    expect(back.posts[0]!.changed).toBe(false);

    const edited = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: back.revision, media: [{ id: c, description: 'New' }, { id: a, description: 'Image 1' }] }).expect(200)).body as contracts.Draft;
    // Update post names the revision the person saw.
    await http().post(`/api/posts/${post!.id}/update`).send({ reviewed: [{ postId: post!.id, socialAccountId: null }], revision: back.revision }).expect(409);
    const updated = (await http().post(`/api/posts/${post!.id}/update`).send({ reviewed: [{ postId: post!.id, socialAccountId: null }], revision: edited.revision }).expect(200)).body as contracts.Post;
    expect(updated.media!.map((one) => [one.id, one.description])).toEqual([[c, 'New'], [a, 'Image 1']]);
    expect(updated.changed).toBe(false);
  });

  it('Update post for the whole post copies each network\'s images, or refuses whole and changes none', async () => {
    const [a, b] = [await image(), await image()];
    const draft = (await http().post('/api/drafts').send({ text: 'Shipped today.' }).expect(201)).body as contracts.Draft;
    // The test network is offered only while no social account is connected, so its post is scheduled first.
    await scheduleOn(draft, null).expect(201);
    const x = await account('x');
    await scheduleOn(draft, [x]).expect(201);
    // Images added afterwards: X cannot take them, so nothing is updated until X is told to post the words alone.
    const pictured = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [{ id: a, description: '' }, { id: b, description: '' }] }).expect(200)).body as contracts.Draft;
    expect(pictured.posts.map((post) => post.changed)).toEqual([true, true]);
    const reviewed = pictured.posts.map((item) => ({ postId: item.id, socialAccountId: item.socialAccount?.id ?? null }));
    const refused = await http().post(`/api/drafts/${draft.id}/update`).send({ reviewed, revision: pictured.revision }).expect(400);
    expect(refused.body.message).toBe("Builtiz can't post images on X yet. The post was not changed. Post the words alone on X, or leave it out.");
    expect(await handle.db.select().from(postMedia)).toHaveLength(0);
    const alone = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: pictured.revision, mediaChoices: { x: { mode: 'none' } } }).expect(200)).body as contracts.Draft;
    expect(alone.posts.map((post) => [post.network, post.changed])).toEqual([['test', true], ['x', false]]);
    const updated = (await http().post(`/api/drafts/${draft.id}/update`).send({ reviewed, revision: alone.revision }).expect(200)).body as contracts.UpdatedPosts;
    expect(updated.updated.map((post) => [post.network, idsOf(post), post.changed])).toEqual([['test', [a, b], false], ['x', [], false]]);
  });

  it('a post moved to another account must fit that network\'s image rules, and its saved network copies are cleared', async () => {
    const a = await image();
    const second = await draftWith([a]);
    const [pictured] = (await scheduleOn(second, null).expect(201)).body.posts as contracts.Post[];
    const [x, mastodon] = [await account('x'), await account('mastodon')];
    const draft = await draftWith([a], { mediaChoices: { x: { mode: 'none' } } });
    const [words] = (await scheduleOn(draft, [x]).expect(201)).body.posts as contracts.Post[];
    // A post with no images moves freely.
    await http().patch(`/api/posts/${words!.id}`).send({ socialAccountId: mastodon }).expect(200);
    // A post with an image cannot move to a network that takes none.
    await handle.db.update(postMedia).set({ networkMediaId: 'kept-by-the-network', networkMediaSavedAt: sql`now()` }).where(eq(postMedia.postId, pictured!.id));
    const refused = await http().patch(`/api/posts/${pictured!.id}`).send({ socialAccountId: x }).expect(400);
    expect(refused.body.message).toBe("Builtiz can't post images on X yet. Nothing was changed. Post the words alone on X, or leave it out.");
    expect((await handle.db.select().from(postMedia).where(eq(postMedia.postId, pictured!.id)))[0]!.networkMediaId).toBe('kept-by-the-network');
  });

  it.each([
    { network: 'bluesky', withStill: false, reason: "Bluesky doesn't take GIFs." },
    { network: 'threads', withStill: false, reason: "Threads doesn't take GIFs." },
    { network: 'instagram', withStill: false, reason: "Instagram doesn't take GIFs." },
    { network: 'linkedin', withStill: true, reason: 'On LinkedIn, a GIF must be the only image.' },
    { network: 'x', withStill: true, reason: 'On X, a GIF must be the only image.' },
    { network: 'telegram', withStill: true, reason: 'On Telegram, a GIF must be the only image.' },
    { network: 'tiktok', withStill: true, reason: "TikTok doesn't take GIFs." },
    { network: 'youtube', withStill: true, reason: 'YouTube needs a video.' },
  ] as const)('leaves the approved attachments in order when a move to $network is refused', async ({ network, withStill, reason }) => {
    const source = await account('discord');
    const destination = await account(network);
    const gif = await image('image/gif');
    const approved = withStill ? [await image(), gif] : [gif];
    const draft = await draftWith(approved);
    const [post] = (await scheduleOn(draft, [source]).expect(201)).body.posts as contracts.Post[];
    expect(idsOf(post!)).toEqual(approved);
    const id = post!.id;
    // Draft edits do not change what the scheduled post was approved to send.
    await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, text: 'New draft wording.', media: [] }).expect(200);
    await handle.db.update(postMedia).set({
      networkMediaId: sql`'discord-file-' || ${postMedia.position}`,
      networkMediaSavedAt: sql`now()`,
    }).where(eq(postMedia.postId, id));
    const attachments = () => handle.db.select().from(postMedia).where(eq(postMedia.postId, id)).orderBy(postMedia.position);
    const postRow = () => handle.db.select().from(posts).where(eq(posts.id, id));
    const before = await postRow();
    const mediaBefore = await attachments();
    expect(mediaBefore.map((one) => one.mediaId)).toEqual(approved);
    const jobsBefore = await queuedJobs(handle, 'publish-post', id);
    expect(jobsBefore.map((job) => job.lane)).toEqual([source]);

    // The older tests in this file disable X's images. The move must exercise its actual GIF rule.
    xRules.images = xImages;
    try {
      const refused = await http().patch(`/api/posts/${id}`).send({ socialAccountId: destination }).expect(400);
      expect(refused.body.message).toContain(`${reason} Nothing was changed.`);
    } finally {
      xRules.images = undefined;
    }

    expect(await postRow()).toEqual(before);
    expect(await attachments()).toEqual(mediaBefore);
    expect(await queuedJobs(handle, 'publish-post', id)).toEqual(jobsBefore);
    const view = (await http().get(`/api/posts/${id}`).expect(200)).body as contracts.Post;
    expect(view).toMatchObject({ network: 'discord', text: 'Shipped today.', socialAccount: { id: source } });
    expect(idsOf(view)).toEqual(approved);
  });
});

describe('a file a post still needs', () => {
  it('cannot be deleted while its post has not posted yet, and can once it has', async () => {
    const a = await image();
    const draft = await draftWith([a]);
    const [post] = (await scheduleOn(draft, null).expect(201)).body.posts as contracts.Post[];
    // Off the draft, but the scheduled post still sends it.
    await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [] }).expect(200);
    for (const status of ['scheduled', 'on_hold', 'publishing', 'unconfirmed', 'failed'] as const) {
      await handle.db.update(posts).set({ status }).where(eq(posts.id, post!.id));
      expect(await deleteMedia(handle.db, me.accountId, a), status).toBe('in_use');
    }
    await handle.db.update(posts).set({ status: 'posted' }).where(eq(posts.id, post!.id));
    expect(await deleteMedia(handle.db, me.accountId, a)).toBe('deleted');
    // The posted post answers without the file that is gone.
    expect((await http().get(`/api/posts/${post!.id}`).expect(200)).body.media).toEqual([]);
  });

  it('raced against Schedule, a delete never leaves a post with a deleted file', async () => {
    for (let round = 0; round < 10; round += 1) {
      const a = await image();
      const draft = await draftWith([a]);
      // The image leaves the draft and is deleted, while Schedule is pressed from the copy that still had it.
      const [scheduled, , deleted] = await Promise.all([
        schedule(handle.db, queue, me.accountId, draft.id, { revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000), socialAccountIds: null }),
        http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, media: [] }),
        (async () => {
          for (;;) {
            const result = await deleteMedia(handle.db, me.accountId, a);
            if (result !== 'in_use') return result;
            const onDraft = (await http().get(`/api/drafts/${draft.id}`)).body as contracts.Draft;
            if (onDraft.posts.length > 0 || (onDraft.media ?? []).length > 0) return result;
          }
        })(),
      ]);
      const [row] = await handle.db.select().from(media).where(eq(media.id, a));
      const onPost = await handle.db.select().from(postMedia).where(eq(postMedia.mediaId, a));
      if (onPost.length > 0) {
        expect(scheduled.kind).toBe('created');
        expect(row!.deletedAt).toBeNull();
      }
      if (row!.deletedAt !== null) expect(onPost).toHaveLength(0);
      expect(deleted === 'deleted' ? onPost.length : 0).toBe(0);
    }
  });
});

describe('images and no words', () => {
  it('is a post: scheduled with its images and empty words', async () => {
    const a = await image();
    const empty = (await http().post('/api/drafts').send({ text: '' }).expect(201)).body as contracts.Draft;
    const draft = (await http().patch(`/api/drafts/${empty.id}`).send({ revision: empty.revision, media: [{ id: a, description: 'A chart' }] }).expect(200)).body as contracts.Draft;
    const [post] = (await scheduleOn(draft, null).expect(201)).body.posts as contracts.Post[];
    expect(post!.text).toBe('');
    expect(idsOf(post!)).toEqual([a]);
  });

  it('is still refused where the network gets none of the images: no words and no images is nothing to post', async () => {
    const a = await image();
    const x = await account('x');
    const empty = (await http().post('/api/drafts').send({ text: '' }).expect(201)).body as contracts.Draft;
    const none = (await http().patch(`/api/drafts/${empty.id}`).send({ revision: empty.revision, media: [{ id: a, description: '' }], mediaChoices: { x: { mode: 'none' } } }).expect(200)).body as contracts.Draft;
    expect((await scheduleOn(none, [x]).expect(400)).body.message).toBe('Write something first. Nothing was scheduled.');
    expect(await handle.db.select().from(posts)).toHaveLength(0);
  });

  it('Update post takes the words away from a post that keeps an image, and refuses when the image goes too', async () => {
    const a = await image();
    const draft = await draftWith([a]);
    const [post] = (await scheduleOn(draft, null).expect(201)).body.posts as contracts.Post[];
    const wordless = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, text: '' }).expect(200)).body as contracts.Draft;
    const updated = (await http().post(`/api/posts/${post!.id}/update`).send({ reviewed: [{ postId: post!.id, socialAccountId: null }], revision: wordless.revision }).expect(200)).body as contracts.Post;
    expect(updated.text).toBe('');
    const bare = (await http().patch(`/api/drafts/${draft.id}`).send({ revision: wordless.revision, media: [] }).expect(200)).body as contracts.Draft;
    expect((await http().post(`/api/posts/${post!.id}/update`).send({ reviewed: [{ postId: post!.id, socialAccountId: null }], revision: bare.revision }).expect(400)).body.message).toContain('Write something first.');
  });
});

describe('a file that is not ready never reaches a post', () => {
  // The API puts only a checked file on a draft (media.test.ts), so a draft cannot name one still uploading. This
  // forces that state into the tables, to hold what Schedule does if it ever appears: no post, with or without it.
  it('Schedule and Post now refuse a draft whose file is still uploading or being checked, and make no post', async () => {
    for (const state of [{}, { receivedAt: sql`now()` }]) {
      const draft = await draftWith([await image()]);
      const [unready] = await handle.db.insert(media).values({ accountId: me.accountId, ...state }).returning();
      await handle.db.insert(draftMedia).values({ draftId: draft.id, mediaId: unready!.id, position: 1, description: '' });
      const scheduled = await scheduleOn(draft, null);
      expect(scheduled.status).toBe(400);
      expect(scheduled.body.message).toBe("One of this post's files isn't ready yet. Nothing was scheduled. Wait a few seconds, then try again.");
      const now = await http().post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, now: true, socialAccountId: null });
      expect(now.status).toBe(400);
      expect(now.body.message).toBe("One of this post's files isn't ready yet. Nothing was posted. Wait a few seconds, then try again.");
      expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toEqual([]);
    }
  });
});
