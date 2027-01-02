import { randomUUID } from 'node:crypto';
import { assistantActions, assistants, assistantSocialAccounts, authOauthClients, draftSocialAccounts, drafts, draftTexts, inTransaction, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { xAccountLabel } from '../src/assistant-account-label.js';
import { deliveryLink, getDelivery, undoDelivery } from '../src/assistant-delivery.js';
import { scheduleForAssistant } from '../src/assistant-posting.js';
import type { LiveAssistant } from '../src/assistants.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

let handle: DbHandle;
let api: TestApp;
let queue: Queue;
beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
beforeEach(async () => forgetEveryone(handle));
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

async function submission() {
  const { accountId, userId } = await api.person();
  const clientId = randomUUID();
  await handle.db.insert(authOauthClients).values({ clientId, redirectUris: ['https://example.test/callback'] });
  const [owner] = await handle.db.insert(assistants).values({
    clientId, accountId, userId, name: 'Claude', clientAddress: 'example.test', canPost: true, connectedAt: new Date(),
  }).returning();
  const assistant: LiveAssistant = { id: owner!.id, accountId, userId, name: 'Claude', canPost: true, connected: true };
  const destinations = await handle.db.insert(socialAccounts).values([
    { accountId, network: 'bluesky', networkAccountId: 'first', handle: 'example.test' },
    { accountId, network: 'discord', networkAccountId: '2', discordGuildId: '1', handle: '', name: 'Team' },
    { accountId, network: 'instagram', networkAccountId: 'third', handle: 'example' },
  ]).returning();
  await handle.db.insert(assistantSocialAccounts).values(destinations.map(({ id }) => ({ assistantId: assistant.id, socialAccountId: id })));
  const approve = new Date();
  const publishAt = new Date(approve.getTime() + 300_000);
  const first = await seedPost(handle, {
    accountId, assistantId: assistant.id, socialAccountId: destinations[0]!.id, network: 'bluesky', text: 'First',
    approvedAt: approve, publishAt,
  });
  const [, , profile] = await handle.db.insert(posts).values([
    { accountId, assistantId: assistant.id, draftId: first.draftId, socialAccountId: destinations[1]!.id, network: 'discord', text: 'Second',
      approvedAt: approve, publishAt, status: 'posted', postedAt: approve, externalId: '3', url: 'https://discord.com/channels/1/2/3' },
    { accountId, draftId: first.draftId, socialAccountId: destinations[0]!.id, network: 'bluesky', text: 'Older', publishAt, status: 'canceled' },
    { accountId, assistantId: assistant.id, draftId: first.draftId, socialAccountId: destinations[2]!.id, network: 'instagram', text: 'Third',
      approvedAt: approve, publishAt, status: 'posted', postedAt: approve, url: 'https://www.instagram.com/example/' },
  ]).returning();
  const [second] = await handle.db.select().from(posts).where(eq(posts.socialAccountId, destinations[1]!.id));
  const records = [first, second!, profile!];
  const versions = await handle.db.select({ id: posts.id, version: sql<string>`${posts}.xmin::text` }).from(posts).where(inArray(posts.id, records.map(({ id }) => id)));
  const [action] = await handle.db.insert(assistantActions).values({
    assistantId: assistant.id, accountId, draftId: first.draftId, tool: 'post_now', outcome: 'posting_soon', requestHash: 'sample', createdAt: approve,
    answer: {
      data: {
        posts: records.map((post) => ({ id: post.id, publishAt: publishAt.toISOString() })),
        leftOut: [],
      },
      undoVersions: Object.fromEntries(versions.map(({ id, version }) => [id, version])),
      destinations: Object.fromEntries(records.map((post) => [post.id, post.socialAccountId])),
    },
  }).returning();
  return { assistant, records, submissionId: action!.id };
}

const appUrl = 'https://app.example.test';
describe('assistant delivery receipts', () => {
  it('returns the same receipt for a repeated schedule and keeps a grouped undo canceled', async () => {
    const { assistant, records } = await submission();
    const [draft] = await handle.db.insert(drafts).values({ accountId: assistant.accountId }).returning();
    await handle.db.insert(draftTexts).values({ draftId: draft!.id, text: 'A new draft' });
    const socialAccountId = records[0]!.socialAccountId!;
    await handle.db.insert(draftSocialAccounts).values({ draftId: draft!.id, socialAccountId });
    const deps = { db: handle.db, appUrl, mailer: api.mailer, queue };
    const args = { draftId: draft!.id, revision: draft!.revision, socialAccountIds: [socialAccountId], publishAt: new Date(Date.now() + 7_200_000).toISOString() };
    const schedule = () => scheduleForAssistant(deps, assistant, args, false);
    const first = await schedule();
    expect(first, first.sentence).toMatchObject({ data: { submissionId: expect.any(String) } });
    const submissionId = first.data!.submissionId as string;
    expect(await schedule()).toMatchObject({ data: { submissionId } });
    expect(await getDelivery(handle.db, appUrl, assistant, { submissionId })).toMatchObject({ data: { posts: [{ state: 'scheduled' }] } });
    expect(await undoDelivery(deps, assistant, { submissionId })).toMatchObject({ data: { posts: [{ state: 'unscheduled' }] } });
    expect(await schedule()).toMatchObject({ refused: true });
  });

  it('groups only the submission’s destinations and labels sign-in and profile links', async () => {
    const { assistant, records, submissionId } = await submission();
    const receipt = await getDelivery(handle.db, appUrl, assistant, { submissionId });
    expect(receipt.data).toMatchObject({
      submissionId,
      posts: [
        { id: records[0]!.id, state: 'scheduled', canUndo: true, linkKind: 'unavailable' },
        { id: records[1]!.id, state: 'posted', canUndo: false, linkKind: 'members_only' },
        { id: records[2]!.id, state: 'posted', canUndo: false, linkKind: 'profile' },
      ],
    });
    const { accountId } = await api.person();
    for (const who of [{ ...assistant, id: randomUUID() }, { ...assistant, accountId }]) {
      expect(await getDelivery(handle.db, appUrl, who, { submissionId })).toMatchObject({ refused: true });
    }
  });

  it('keeps an unavailable result when a receipt post row is missing', async () => {
    const { assistant, records, submissionId } = await submission();
    await handle.db.delete(posts).where(eq(posts.id, records[1]!.id));
    expect(await getDelivery(handle.db, appUrl, assistant, { submissionId })).toMatchObject({
      data: { posts: [{}, {
        id: records[1]!.id,
        socialAccountId: records[1]!.socialAccountId,
        publishAt: records[1]!.publishAt.toISOString(),
        state: 'unavailable',
        canUndo: false,
        url: null,
        linkKind: 'unavailable',
      }, {}] },
    });
  });

  it('undoes a waiting destination once and leaves a posted or updated delivery alone', async () => {
    const { assistant, records, submissionId } = await submission();
    await handle.db.update(posts).set({ status: 'scheduled', approvedAt: new Date(Date.now() + 1000) }).where(eq(posts.id, records[2]!.id));
    const changed = vi.fn();
    const undo = () => undoDelivery({ db: handle.db, appUrl, changed }, assistant, { submissionId });
    const answers = await Promise.all([undo(), undo()]);
    expect(answers.flatMap((answer) => answer.data?.undone ?? [])).toEqual([records[0]!.id]);
    expect(changed).toHaveBeenCalledTimes(1);
    const receipt = await getDelivery(handle.db, appUrl, assistant, { submissionId });
    expect(receipt.data).toMatchObject({ posts: [{ state: 'unscheduled' }, { state: 'posted' }, {
      id: records[2]!.id,
      socialAccountId: records[2]!.socialAccountId,
      publishAt: records[2]!.publishAt.toISOString(),
      state: 'changed',
      canUndo: false,
    }] });
    // The Builtiz Restore button keeps the original approval time. This old receipt must still lose permission to undo it.
    await handle.db.update(posts).set({ status: 'scheduled', canceledAt: null }).where(eq(posts.id, records[0]!.id));
    const restoredPost = {
      id: records[0]!.id,
      socialAccountId: records[0]!.socialAccountId,
      publishAt: records[0]!.publishAt.toISOString(),
      state: 'scheduled',
      canUndo: false,
    };
    expect((await getDelivery(handle.db, appUrl, assistant, { submissionId })).data).toMatchObject({ posts: [restoredPost, {}, {}] });
    expect((await undo()).data).toMatchObject({ undone: [], posts: [restoredPost, {}, {}] });
  });

  it('waits for a worker claim and leaves the started delivery alone', async () => {
    const { assistant, records, submissionId } = await submission();
    let acknowledgeClaim!: () => void;
    let letWorkerCommit!: () => void;
    const claimed = new Promise<void>((resolve) => { acknowledgeClaim = resolve; });
    const commit = new Promise<void>((resolve) => { letWorkerCommit = resolve; });
    const worker = inTransaction(handle.db, async ({ db }) => {
      await db.update(posts).set({ status: 'publishing', attempts: 1 }).where(eq(posts.id, records[0]!.id));
      acknowledgeClaim();
      await commit;
    });
    await claimed;
    const undo = undoDelivery({ db: handle.db, appUrl }, assistant, { submissionId });
    letWorkerCommit();
    await worker;
    expect((await undo).data).toMatchObject({ undone: [], posts: [{ state: 'posting', canUndo: false }, {}, {}] });
  });

  it('respects changed permissions and preserves a send whose earlier attempt may still finish', async () => {
    const { assistant, records, submissionId } = await submission();
    const target = records[0]!;
    await handle.db.update(posts).set({ attempts: 1 }).where(eq(posts.id, target.id));
    const undo = () => undoDelivery({ db: handle.db, appUrl }, assistant, { submissionId });
    expect((await undo()).data).toMatchObject({ undone: [], posts: [{ state: 'scheduled', canUndo: false }, {}, {}] });
    const allowed = await submission();
    await handle.db.delete(assistantSocialAccounts).where(eq(assistantSocialAccounts.socialAccountId, allowed.records[0]!.socialAccountId!));
    expect((await undoDelivery({ db: handle.db, appUrl }, allowed.assistant, allowed)).data)
      .toMatchObject({ undone: [], posts: [{ state: 'scheduled', canUndo: false }, {}, {}] });
  });
});

it('exposes only links bound to the connected account and stored provider post', () => {
  const account = (values: Partial<NonNullable<Parameters<typeof deliveryLink>[2]>>) => ({
    handle: '', networkAccountId: '', discordGuildId: null, serverUrl: '', externalId: '', ...values,
  });
  const valid = [
    ['bluesky', 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/post/3kabcdefghijk', 'post',
      account({ networkAccountId: 'did:plc:abcdefghijklmnopqrstuvwx', externalId: 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3kabcdefghijk' })],
    ['discord', 'https://discord.com/channels/1/2/3', 'members_only', account({ discordGuildId: '1', networkAccountId: '2', externalId: '3' })],
    ['instagram', 'https://www.instagram.com/example/', 'profile', account({ handle: 'example', networkAccountId: 'ig-1', externalId: 'media-1' })],
    ['linkedin', 'https://www.linkedin.com/feed/update/urn:li:share:123/', 'post', account({ externalId: 'urn:li:share:123' })],
    ['telegram', 'https://t.me/c/1234/5678', 'members_only', account({ networkAccountId: '-1001234', externalId: '-1001234:5678' })],
    ['telegram', 'https://t.me/updates/5678', 'post', account({ handle: 'updates', networkAccountId: '-1001234', externalId: '-1001234:5678' })],
    ['threads', 'https://www.threads.com/@example', 'profile', account({ handle: 'example', externalId: 'threads-1' })],
    ['tiktok', 'https://www.tiktok.com/@example/video/1234', 'post', account({ handle: 'example', externalId: '1234' })],
    ['tiktok', 'https://www.tiktok.com/@example', 'profile', account({ handle: 'example', externalId: 'publish-1' })],
    ['youtube', 'https://www.youtube.com/watch?v=ABC123', 'post', account({ networkAccountId: 'channel-1', externalId: 'ABC123' })],
    ['mastodon', 'https://social.example/@example/1234', 'post',
      account({ handle: 'example@social.example', serverUrl: 'https://social.example', externalId: '1234' })],
  ] as const;
  for (const [network, url, linkKind, expected] of valid) {
    expect(deliveryLink(network, url, expected), `${network}: ${url}`).toEqual({ url, linkKind });
  }

  const unavailable = { url: null, linkKind: 'unavailable' };
  const expected = {
    bluesky: account({ networkAccountId: 'did:plc:abcdefghijklmnopqrstuvwx', externalId: 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3kabcdefghijk' }),
    discord: account({ discordGuildId: '1', networkAccountId: '2', externalId: '3' }),
    instagram: account({ handle: 'example', networkAccountId: 'ig-1', externalId: 'media-1' }),
    linkedin: account({ externalId: 'urn:li:share:123' }),
    telegram: account({ handle: 'updates', networkAccountId: '-1001234', externalId: '-1001234:5678' }),
    threads: account({ handle: 'example', externalId: 'threads-1' }),
    tiktok: account({ handle: 'example', externalId: '1234' }),
    x: account({ handle: 'example', externalId: '1234' }),
    youtube: account({ networkAccountId: 'channel-1', externalId: 'ABC123' }),
    mastodon: account({ handle: 'example@social.example', serverUrl: 'https://social.example', externalId: '1234' }),
  } as const;
  for (const [network, url] of [
    ['bluesky', 'https://bsky.app/profile/did:plc:zyxwvutsrqponmlkjihgfedc/post/3kabcdefghijk'],
    ['bluesky', 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/post/3kabcdefghijl'],
    ['discord', 'https://discord.com/channels/9/2/3'],
    ['discord', 'https://discord.com/channels/1/9/3'],
    ['discord', 'https://discord.com/channels/1/2/4'],
    ['instagram', 'https://www.instagram.com/p/ABC123'],
    ['instagram', 'https://www.instagram.com/other'],
    ['linkedin', 'https://www.linkedin.com/feed/update/urn:li:share:456'],
    ['telegram', 'https://t.me/c/9876/5678'],
    ['telegram', 'https://t.me/other/5678'],
    ['threads', 'https://www.threads.com/@other/post/ABC123'],
    ['threads', 'https://www.threads.com/@example/post/DIFFERENT'],
    ['tiktok', 'https://www.tiktok.com/@other/video/1234'],
    ['tiktok', 'https://www.tiktok.com/@example/video/5678'],
    ['x', 'https://x.com/example/status/1234'],
    ['x', 'https://x.com/i/web/status/1234'],
    ['x', 'https://x.com/other/status/1234'],
    ['x', 'https://x.com/example/status/5678'],
    ['youtube', 'https://www.youtube.com/watch?v=OTHER'],
    ['mastodon', 'https://attacker.example/@example/1234'],
    ['mastodon', 'https://social.example/@example/5678'],
  ] as const) {
    expect(deliveryLink(network, url, expected[network]), `${network}: ${url}`).toEqual(unavailable);
  }
  for (const [network, url] of [
    ['instagram', 'https://evil.example/p/ABC123'],
    ['telegram', 'https://t.me.evil.example/updates/5678'],
    ['x', 'https://x.com/example/status/1234#https://evil.example'],
    ['x', '\thttps://x.com/example/status/1234\n'],
    ['x', 'https://x.com/a\u202eb/status/1234'],
    ['x', `https://x.com/${'a'.repeat(2050)}/status/1234`],
    ['mastodon', 'https://person:secret@social.example/@example/1234'],
  ] as const) {
    expect(deliveryLink(network, url, expected[network]), `${network}: ${url}`).toEqual(unavailable);
  }
});

it('keeps an invalid stored provider link out of a delivery receipt', async () => {
  const { assistant, records, submissionId } = await submission();
  await handle.db.update(posts).set({ url: 'https://evil.example/channels/1/2/3' }).where(eq(posts.id, records[1]!.id));
  expect(await getDelivery(handle.db, appUrl, assistant, { submissionId })).toMatchObject({
    data: { posts: [{}, { state: 'posted', url: null, linkKind: 'unavailable' }, {}] },
  });
});

it('keeps X metadata out of live, canceled and missing historical receipt rows', async () => {
  const { assistant } = await submission();
  const [waiting, delivered] = await handle.db.insert(socialAccounts).values([
    { accountId: assistant.accountId, network: 'x', networkAccountId: '671001', handle: 'private_waiting', name: 'Private Waiting' },
    { accountId: assistant.accountId, network: 'x', networkAccountId: '671002', handle: 'private_delivered', name: 'Private Delivered' },
  ]).returning();
  await handle.db.insert(assistantSocialAccounts).values(
    [waiting!, delivered!].map(({ id }) => ({ assistantId: assistant.id, socialAccountId: id })),
  );
  const approvedAt = new Date();
  const publishAt = new Date(approvedAt.getTime() + 3_600_000);
  const first = await seedPost(handle, {
    accountId: assistant.accountId, assistantId: assistant.id, socialAccountId: waiting!.id, network: 'x',
    text: 'First', approvedAt, publishAt,
  });
  const [second] = await handle.db.insert(posts).values({
    accountId: assistant.accountId, assistantId: assistant.id, draftId: first.draftId, socialAccountId: delivered!.id,
    network: 'x', text: 'Second', approvedAt, publishAt, status: 'posted', postedAt: approvedAt,
    externalId: '671003', url: 'https://x.com/private_delivered/status/671003',
  }).returning();
  const versions = await handle.db.select({ id: posts.id, version: sql<string>`${posts}.xmin::text` })
    .from(posts).where(inArray(posts.id, [first.id, second!.id]));
  const [action] = await handle.db.insert(assistantActions).values({
    assistantId: assistant.id, accountId: assistant.accountId, draftId: first.draftId, tool: 'schedule_post',
    outcome: 'scheduled', requestHash: 'legacy-x', createdAt: approvedAt,
    answer: {
      data: {
        posts: [
          { id: first.id, publishAt: publishAt.toISOString(), network: 'X', handle: waiting!.handle, accountName: waiting!.name },
          { id: second!.id, publishAt: publishAt.toISOString(), network: 'X', handle: delivered!.handle, accountName: delivered!.name },
        ],
        leftOut: [],
      },
      destinations: { [first.id]: waiting!.id, [second!.id]: delivered!.id },
      undoVersions: Object.fromEntries(versions.map(({ id, version }) => [id, version])),
    },
  }).returning();
  const args = { submissionId: action!.id };
  const expected = (id: string, socialAccountId: string) => ({
    id, socialAccountId, network: 'X', accountName: xAccountLabel(socialAccountId),
    handle: null, url: null, linkKind: 'unavailable',
  });
  const firstExpected = expected(first.id, waiting!.id);
  const secondExpected = expected(second!.id, delivered!.id);
  const initial = await getDelivery(handle.db, appUrl, assistant, args);
  expect(initial.data).toMatchObject({ posts: [
    { ...firstExpected, state: 'scheduled', canUndo: true }, { ...secondExpected, state: 'posted', canUndo: false },
  ] });
  const undone = await undoDelivery({ db: handle.db, appUrl }, assistant, args);
  expect(undone.data).toMatchObject({ undone: [first.id], posts: [
    { ...firstExpected, state: 'unscheduled' }, { ...secondExpected, state: 'posted' },
  ] });
  await handle.db.delete(posts).where(eq(posts.id, second!.id));
  const missing = await getDelivery(handle.db, appUrl, assistant, args);
  expect(missing.data).toMatchObject({ posts: [firstExpected, { ...secondExpected, state: 'unavailable' }] });
  for (const reply of [initial, undone, missing]) {
    expect(JSON.stringify(reply)).not.toMatch(/private_waiting|private_delivered|Private Waiting|Private Delivered|671001|671002|671003|https:\/\/x\.com/);
  }
});
