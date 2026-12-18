import { media, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * YouTube's details on a draft, through the API as the composer sends them: the title, who can watch, made for kids
 * and made with AI are saved with the draft, checked at Schedule with words a person reads, and copied onto the post.
 */

describe('YouTube details on a draft, and at Schedule', () => {
  let handle: DbHandle;
  let queue: Queue;
  let api: TestApp;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'secret', YOUTUBE_OFFERED: 'on' }) });
  });
  afterAll(async () => {
    await api.close();
    await queue.stop();
    await handle.pool.end();
  });

  async function channelAndVideo(person: TestPerson) {
    const [channel] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'youtube', networkAccountId: `UC${person.accountId.slice(0, 22)}`, handle: 'buildership' }).returning();
    const [video] = await handle.db
      .insert(media)
      .values({ accountId: person.accountId, kind: 'video', contentType: 'video/mp4', bytes: 1_000, width: 1920, height: 1080, durationMs: 30_000, etag: 'mark', storageKey: `videos/${person.accountId}.mp4`, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    return { channel: channel!, video: video! };
  }
  async function draftWithVideo(person: TestPerson, videoId: string, text = 'What shipped this week') {
    const created = await person.agent.post('/api/drafts').send({ title: '', text }).expect(201);
    const saved = await person.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, media: [{ id: videoId, description: '' }] }).expect(200);
    return saved.body as { id: string; revision: number };
  }
  const later = () => new Date(Date.now() + 3_600_000).toISOString();

  it('keeps the details with the draft, and a save with null removes them', async () => {
    const me = await api.person();
    const { video } = await channelAndVideo(me);
    const draft = await draftWithVideo(me, video.id);
    const saved = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: 'Week 12', visibility: 'unlisted', madeForKids: false } } }).expect(200);
    expect(saved.body.networkDetails).toEqual({ youtube: { videoTitle: 'Week 12', visibility: 'unlisted', madeForKids: false } });
    const read = await me.agent.get(`/api/drafts/${draft.id}`).expect(200);
    expect(read.body.networkDetails.youtube.videoTitle).toBe('Week 12');
    const cleared = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: saved.body.revision, networkDetails: { youtube: null } }).expect(200);
    expect(cleared.body.networkDetails).toEqual({});
  });

  it("another person can neither read nor change a draft's details", async () => {
    const me = await api.person();
    const other = await api.person();
    const { video } = await channelAndVideo(me);
    const draft = await draftWithVideo(me, video.id);
    const saved = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: 'Mine' } } }).expect(200);
    const read = await other.agent.get(`/api/drafts/${draft.id}`).expect(404);
    expect(JSON.stringify(read.body)).not.toContain('Mine');
    await other.agent.patch(`/api/drafts/${draft.id}`).send({ revision: saved.body.revision, networkDetails: { youtube: { videoTitle: 'Theirs' } } }).expect(404);
    expect((await me.agent.get(`/api/drafts/${draft.id}`).expect(200)).body.networkDetails).toEqual({ youtube: { videoTitle: 'Mine' } });
  });

  it('refuses details it cannot read, in words, and saves nothing', async () => {
    const me = await api.person();
    const { video } = await channelAndVideo(me);
    const draft = await draftWithVideo(me, video.id);
    const refused = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { visibility: 'everyone' } } }).expect(400);
    expect(refused.body.message).toContain("Builtiz couldn't read the network details.");
    expect(refused.body.message).toContain('Nothing was saved.');
  });

  it('refuses Schedule on YouTube until the title, who can watch and made for kids are chosen', async () => {
    const me = await api.person();
    const { channel, video } = await channelAndVideo(me);
    const draft = await draftWithVideo(me, video.id);
    const missing = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(400);
    expect(missing.body.message).toContain('YouTube needs a title for the video.');
    const titled = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: 'Week 12' } } }).expect(200);
    const noAnswer = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: titled.body.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(400);
    expect(noAnswer.body.message).toContain('Choose who can see the video on YouTube.');
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
  });

  it('refuses a YouTube post without a video, and words with < or >', async () => {
    const me = await api.person();
    const { channel, video } = await channelAndVideo(me);
    const bare = await me.agent.post('/api/drafts').send({ title: '', text: 'No video here' }).expect(201);
    const detailed = await me.agent.patch(`/api/drafts/${bare.body.id}`).send({ revision: bare.body.revision, networkDetails: { youtube: { videoTitle: 'Week 12', visibility: 'public', madeForKids: false } } }).expect(200);
    const noVideo = await me.agent.post(`/api/drafts/${bare.body.id}/schedule`).send({ revision: detailed.body.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(400);
    expect(noVideo.body.message).toContain('YouTube needs a video.');
    const draft = await draftWithVideo(me, video.id, 'Faster builds <3');
    const withDetails = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: 'Week 12', visibility: 'public', madeForKids: false } } }).expect(200);
    const arrows = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: withDetails.body.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(400);
    expect(arrows.body.message).toContain("YouTube doesn't take < in a description.");
  });

  it('copies the details onto the post at Schedule, with the video', async () => {
    const me = await api.person();
    const { channel, video } = await channelAndVideo(me);
    const draft = await draftWithVideo(me, video.id);
    const saved = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: '  Week 12  ', visibility: 'private', madeForKids: true, madeWithAi: true } } }).expect(200);
    const scheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.body.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, scheduled.body.posts[0].id));
    expect(post!.networkDetails).toEqual({ videoTitle: 'Week 12', visibility: 'private', madeForKids: true, madeWithAi: true });
    expect(post!.uploadSessionUrl).toBeNull();
  });

  /**
   * A post back in the queue partway through its upload (the check found the upload waiting for the rest) keeps the
   * upload's address. Changed words, details or video, or another channel, must never be sent into that upload: the
   * rest of one file after the start of another, or one channel's upload under another's sign-in.
   */
  describe('a post partway through its upload, then changed', () => {
    async function partwayPost(me: TestPerson) {
      const { channel, video } = await channelAndVideo(me);
      const draft = await draftWithVideo(me, video.id);
      const saved = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { youtube: { videoTitle: 'Week 12', visibility: 'public', madeForKids: false } } }).expect(200);
      const scheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: saved.body.revision, publishAt: later(), socialAccountIds: [channel.id] }).expect(201);
      const id = scheduled.body.posts[0].id as string;
      await handle.db.update(posts).set({ uploadSessionUrl: 'sealed-upload-address' }).where(eq(posts.id, id));
      const changed = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: saved.body.revision, networkDetails: { youtube: { videoTitle: 'Week 13', visibility: 'public', madeForKids: false } } }).expect(200);
      return { id, draftId: draft.id, revision: changed.body.revision as number, channel };
    }
    const session = async (id: string) => (await handle.db.select({ at: posts.uploadSessionUrl, details: posts.networkDetails }).from(posts).where(eq(posts.id, id)))[0]!;

    it('Update post forgets the upload and keeps the new title (youtube.test.ts sends the next try)', async () => {
      const me = await api.person();
      const { id, revision, channel } = await partwayPost(me);
      await me.agent.post(`/api/posts/${id}/update`).send({ reviewed: [{ postId: id, socialAccountId: channel.id }], revision }).expect(200);
      expect(await session(id)).toMatchObject({ at: null, details: { videoTitle: 'Week 13' } });
    });

    it('Update post for the whole post forgets it too', async () => {
      const me = await api.person();
      const { id, draftId, revision, channel } = await partwayPost(me);
      await me.agent.post(`/api/drafts/${draftId}/update`).send({ reviewed: [{ postId: id, socialAccountId: channel.id }], revision }).expect(200);
      expect(await session(id)).toMatchObject({ at: null, details: { videoTitle: 'Week 13' } });
    });

    it('moving it to another channel forgets it; keeping the same channel keeps it', async () => {
      const me = await api.person();
      const { id, channel } = await partwayPost(me);
      await me.agent.patch(`/api/posts/${id}`).send({ socialAccountId: channel.id }).expect(200);
      expect((await session(id)).at).toBe('sealed-upload-address');
      const [other] = await handle.db.insert(socialAccounts).values({ accountId: me.accountId, network: 'youtube', networkAccountId: `UCother${me.accountId.slice(0, 16)}`, handle: 'secondchannel' }).returning();
      await me.agent.patch(`/api/posts/${id}`).send({ socialAccountId: other!.id }).expect(200);
      expect((await session(id)).at).toBeNull();
    });
  });
});

describe("YouTube's gate per account", () => {
  const values = { TOKEN_KEYS: TEST_TOKEN_KEYS, YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'secret' };
  const listed = '11111111-1111-4111-8111-111111111111';

  it('is off when unset, even with its Google values: nobody is offered Connect YouTube', () => {
    const built = createNetworks(values);
    expect(built.offered).not.toContain('youtube');
    expect(built.offeredOnlyTo?.youtube).toBeUndefined();
  });

  it('"accounts" offers it only to the listed accounts, "on" to every account, "off" to none', () => {
    const gated = createNetworks({ ...values, YOUTUBE_OFFERED: 'accounts', YOUTUBE_ACCOUNTS: ` ${listed.toUpperCase()} ` });
    expect(gated.offered).not.toContain('youtube');
    expect(gated.offeredOnlyTo?.youtube).toEqual([listed]);
    expect(createNetworks({ ...values, YOUTUBE_OFFERED: 'on' }).offered).toContain('youtube');
    expect(createNetworks({ ...values, YOUTUBE_OFFERED: 'off' }).offered).not.toContain('youtube');
    // Without its Google values the list offers nothing, and nobody can reconnect.
    const without = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, YOUTUBE_OFFERED: 'accounts', YOUTUBE_ACCOUNTS: listed });
    expect(without.offeredOnlyTo?.youtube).toBeUndefined();
    expect(without.reconnectable ?? []).not.toContain('youtube');
  });

  it('a mistyped switch or an empty list stops the start with a sentence', () => {
    expect(() => createNetworks({ ...values, YOUTUBE_OFFERED: 'yes' })).toThrow(/YOUTUBE_OFFERED is on, off or accounts/);
    expect(() => createNetworks({ ...values, YOUTUBE_OFFERED: 'accounts' })).toThrow(/YOUTUBE_ACCOUNTS is empty/);
  });
});
