import { media, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * TikTok's choices on a draft, through the API as the composer sends them, and the one door that schedules a TikTok
 * post: Builtiz's own Schedule dialog, which shows TikTok's declaration and sends `consent: ['tiktok']`. Every other
 * way in (Approve all, the Calendar, an assistant, Update post, a move to TikTok) is refused with words, so TikTok's
 * choices are always the person's own, made in Builtiz just before the press (TikTok's Content Sharing Guidelines,
 * docs/research/2026-12-14-yt-tiktok-ig/tiktok.md, section 2).
 */

/** Choices a person could make in TikTok's tab before TikTok's audit: Only you, nothing turned on. */
const ONLY_YOU = { visibility: 'SELF_ONLY', allowComments: false, allowDuet: false, allowStitch: false, discloseYourBrand: false, discloseBranded: false, madeWithAi: false, photoTitle: 'Launch day', nicknameSeen: 'Maya' } as const;

describe("TikTok's choices on a draft, and the one door that schedules it", () => {
  let handle: DbHandle;
  let queue: Queue;
  let api: TestApp;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    api = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, TIKTOK_CLIENT_KEY: 'key', TIKTOK_CLIENT_SECRET: 'secret', TIKTOK_OFFERED: 'on' }) });
  });
  afterAll(async () => {
    await api.close();
    await queue.stop();
    await handle.pool.end();
  });

  async function tiktokAccount(person: TestPerson, open = 'a') {
    const [account] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'tiktok', networkAccountId: `open-${open}-${person.accountId}`, handle: `maya.${open}` }).returning();
    return account!;
  }
  async function draftWithPhoto(person: TestPerson, text = 'What shipped this week') {
    const [photo] = await handle.db
      .insert(media)
      .values({ accountId: person.accountId, kind: 'image', contentType: 'image/jpeg', bytes: 1_000, width: 1080, height: 1080, etag: 'mark', storageKey: `images/${person.accountId}-${Math.random()}.jpg`, receivedAt: sql`now()`, uploadedAt: sql`now()` })
      .returning();
    const created = await person.agent.post('/api/drafts').send({ title: '', text }).expect(201);
    const saved = await person.agent.patch(`/api/drafts/${created.body.id}`).send({ revision: created.body.revision, media: [{ id: photo!.id, description: '' }] }).expect(200);
    return saved.body as { id: string; revision: number };
  }
  /** Choices saved as the tab saves them: with the TikTok accounts it read them for (`seenFor`). */
  async function chosen(person: TestPerson, draft: { id: string; revision: number }, details: object = ONLY_YOU, seenFor: string[] = []) {
    const saved = await person.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { tiktok: { ...details, seenFor } } }).expect(200);
    return { id: draft.id, revision: saved.body.revision as number };
  }
  const later = () => new Date(Date.now() + 3_600_000).toISOString();

  it("keeps TikTok's choices with the draft, beside YouTube's, and a save with null removes only TikTok's", async () => {
    const me = await api.person();
    const draft = await draftWithPhoto(me);
    const saved = await me.agent
      .patch(`/api/drafts/${draft.id}`)
      .send({ revision: draft.revision, networkDetails: { tiktok: { ...ONLY_YOU, unknown: 'kept nowhere' }, youtube: { videoTitle: 'Week 12' } } })
      .expect(200);
    expect(saved.body.networkDetails).toEqual({ tiktok: ONLY_YOU, youtube: { videoTitle: 'Week 12' } });
    const cleared = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: saved.body.revision, networkDetails: { tiktok: null } }).expect(200);
    expect(cleared.body.networkDetails).toEqual({ youtube: { videoTitle: 'Week 12' } });
  });

  it('refuses choices it cannot read, in words, and saves nothing', async () => {
    const me = await api.person();
    const draft = await draftWithPhoto(me);
    for (const bad of [{ visibility: 'EVERYONE' }, { allowComments: 'yes' }, { photoTitle: 7 }, 'SELF_ONLY']) {
      const refused = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { tiktok: bad } }).expect(400);
      expect(refused.body.message).toContain("Builtiz couldn't read the network details.");
      expect(refused.body.message).toContain('Nothing was saved.');
    }
    expect((await me.agent.get(`/api/drafts/${draft.id}`).expect(200)).body.networkDetails).toEqual({});
  });

  it('refuses Schedule on TikTok until who can see it is chosen, then until the press comes from the Schedule dialog', async () => {
    const me = await api.person();
    const account = await tiktokAccount(me);
    const draft = await draftWithPhoto(me);
    const none = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [account.id], consent: ['tiktok'] }).expect(400);
    expect(none.body.message).toContain('Choose who can see it on TikTok.');
    const ready = await chosen(me, draft, ONLY_YOU, [account.id]);
    const elsewhere = await me.agent.post(`/api/drafts/${ready.id}/schedule`).send({ revision: ready.revision, publishAt: later(), socialAccountIds: [account.id] }).expect(400);
    expect(elsewhere.body.message).toContain("Builtiz schedules a TikTok post only from the post itself, where TikTok's choices and its declaration are shown.");
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
  });

  it("schedules with the dialog's consent, and copies TikTok's choices onto the post in the connector's names", async () => {
    const me = await api.person();
    const account = await tiktokAccount(me);
    const draft = await chosen(me, await draftWithPhoto(me), { ...ONLY_YOU, allowComments: true }, [account.id]);
    const scheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [account.id], consent: ['tiktok'] }).expect(201);
    const [post] = await handle.db.select().from(posts).where(eq(posts.id, scheduled.body.posts[0].id));
    expect(post!.networkDetails).toEqual({ visibility: 'SELF_ONLY', allow_comments: true, allow_duet: false, allow_stitch: false, disclose_your_brand: false, disclose_branded: false, made_with_ai: false, photo_title: 'Launch day', nickname_seen: 'Maya' });
  });

  it('refuses consent it cannot read, and Branded content that only the person can see', async () => {
    const me = await api.person();
    const account = await tiktokAccount(me);
    const draft = await chosen(me, await draftWithPhoto(me), ONLY_YOU, [account.id]);
    const unread = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [account.id], consent: 'tiktok' }).expect(400);
    expect(unread.body.message).toContain('consent');
    const branded = await chosen(me, draft, { ...ONLY_YOU, discloseBranded: true }, [account.id]);
    const refused = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: branded.revision, publishAt: later(), socialAccountIds: [account.id], consent: ['tiktok'] }).expect(400);
    expect(refused.body.message).toContain("TikTok doesn't allow branded content that only you can see.");
  });

  it('refuses Disclose this post switched on with neither box ticked (review, 14 Dec)', async () => {
    const me = await api.person();
    const account = await tiktokAccount(me);
    const draft = await chosen(me, await draftWithPhoto(me), { ...ONLY_YOU, disclose: true }, [account.id]);
    const refused = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [account.id], consent: ['tiktok'] }).expect(400);
    expect(refused.body.message).toContain('Tick Your brand or Branded content to disclose this post.');
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
  });

  it("refuses a TikTok account the tab did not read the choices for: they were made for another (review, 14 Dec)", async () => {
    const me = await api.person();
    const first = await tiktokAccount(me);
    const second = await tiktokAccount(me, 'b');
    const draft = await chosen(me, await draftWithPhoto(me), ONLY_YOU, [first.id]);
    const refused = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [second.id], consent: ['tiktok'] }).expect(400);
    expect(refused.body.message).toContain("TikTok's choices were made for another TikTok account.");
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
    // A seenFor that is not a list of social account ids is not read.
    const bad = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, networkDetails: { tiktok: { ...ONLY_YOU, seenFor: ['not-an-id'] } } }).expect(400);
    expect(bad.body.message).toContain("Builtiz couldn't read the network details.");
  });

  it('Approve all leaves a TikTok post unscheduled, with words, and schedules nothing for it', async () => {
    const me = await api.person();
    const account = await tiktokAccount(me);
    const draft = await chosen(me, await draftWithPhoto(me));
    const many = await me.agent.post('/api/drafts/schedule-many').send({ items: [{ id: draft.id, revision: draft.revision, publishAt: later(), socialAccountIds: [account.id] }] }).expect(200);
    expect(JSON.stringify(many.body)).toContain("Builtiz schedules a TikTok post only from the post itself");
    expect(await handle.db.select().from(posts).where(eq(posts.draftId, draft.id))).toHaveLength(0);
  });

  describe('a TikTok post already scheduled', () => {
    async function scheduledPost(me: TestPerson) {
      const account = await tiktokAccount(me);
      const draft = await chosen(me, await draftWithPhoto(me), ONLY_YOU, [account.id]);
      const scheduled = await me.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: later(), socialAccountIds: [account.id], consent: ['tiktok'] }).expect(201);
      const changed = await me.agent.patch(`/api/drafts/${draft.id}`).send({ revision: draft.revision, text: 'New words after the press' }).expect(200);
      return { id: scheduled.body.posts[0].id as string, draftId: draft.id, revision: changed.body.revision as number, account };
    }
    const wordsOf = async (id: string) => (await handle.db.select({ text: posts.text }).from(posts).where(eq(posts.id, id)))[0]!.text;

    it('Update post refuses it, for the one post and for the whole post, and keeps what was agreed', async () => {
      const me = await api.person();
      const { id, draftId, revision, account } = await scheduledPost(me);
      const one = await me.agent.post(`/api/posts/${id}/update`).send({ reviewed: [{ postId: id, socialAccountId: account.id }], revision }).expect(400);
      expect(one.body.message).toContain('Unschedule it, change it, then schedule it again.');
      const all = await me.agent.post(`/api/drafts/${draftId}/update`).send({ reviewed: [{ postId: id, socialAccountId: account.id }], revision }).expect(400);
      expect(all.body.message).toContain('Unschedule it, change it, then schedule it again.');
      expect(await wordsOf(id)).toBe('What shipped this week');
    });

    it("moving it to another TikTok account is refused: TikTok's choices belong to the account they were made for", async () => {
      const me = await api.person();
      const { id } = await scheduledPost(me);
      const other = await tiktokAccount(me, 'b');
      const moved = await me.agent.patch(`/api/posts/${id}`).send({ socialAccountId: other.id });
      expect(moved.status).toBe(400);
      expect(moved.body.message).toContain('Unschedule it, change it, then schedule it again.');
    });

    it("moving it off TikTok is refused too: the post would carry TikTok's choices (review, 14 Dec)", async () => {
      const me = await api.person();
      const { id } = await scheduledPost(me);
      const [bluesky] = await handle.db.insert(socialAccounts).values({ accountId: me.accountId, network: 'bluesky', networkAccountId: `did:plc:${me.accountId}`, handle: 'maya.bsky.social' }).returning();
      const moved = await me.agent.patch(`/api/posts/${id}`).send({ socialAccountId: bluesky!.id });
      expect(moved.status).toBe(400);
      expect(moved.body.message).toContain('Unschedule it, change it, then schedule it again.');
      expect((await handle.db.select({ network: posts.network }).from(posts).where(eq(posts.id, id)))[0]!.network).toBe('tiktok');
    });
  });
});
