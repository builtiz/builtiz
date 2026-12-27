import { randomUUID } from 'node:crypto';
import { ASSISTANT_POSTS_PER_DAY } from '@builtiz/contracts';
import { assistantActions, assistants, assistantSocialAccounts, authOauthClients, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});

beforeEach(async () => {
  await forgetEveryone(handle);
  const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
  let checked = 0;
  networks.connectors.bluesky.beforeSchedule = ({ account }) => Promise.resolve(account.handle === 'at-limit.test' && ++checked >= 4
    ? { kind: 'left_out', problem: 'daily_cap', until: null }
    : { kind: 'fits' });
  api = await testApp(handle, queue, { networks });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await api?.close();
});

afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

async function draftForReview() {
  const person = await api.person();
  const clientId = randomUUID();
  await handle.db.insert(authOauthClients).values({ clientId, redirectUris: ['https://example.test/return'] });
  const [assistant] = await handle.db.insert(assistants).values({
    clientId, accountId: person.accountId, userId: person.userId, clientAddress: 'example.test', name: 'Assistant',
    canPost: true, connectedAt: new Date(),
  }).returning();
  const [destination] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network: 'bluesky', networkAccountId: 'server-id', handle: 'handle.test',
  }).returning();
  await handle.db.insert(assistantSocialAccounts).values({ assistantId: assistant!.id, socialAccountId: destination!.id });
  const made = await person.agent.post('/api/drafts').send({ text: 'Shared words' }).expect(201);
  const edited = await person.agent.patch('/api/drafts/' + String(made.body.id))
    .send({ revision: made.body.revision, versions: { bluesky: 'Words for Bluesky' } }).expect(200);
  const input = {
    draftId: made.body.id as string,
    revision: edited.body.revision as number,
    assistant: assistant!.id,
    socialAccountIds: [destination!.id],
    mode: 'now',
  };
  return { person, input };
}

it('requires the signed-in browser to review, and only schedules the approved version once', async () => {
  const { person, input } = await draftForReview();
  await request(api.app.getHttpServer()).post('/api/assistants/review').set('origin', api.config.appUrl).send(input).expect(401);
  const another = await api.person();
  await another.agent.post('/api/assistants/review').send(input).expect(404);
  const review = await person.agent.post('/api/assistants/review').send(input).expect(200);
  expect(review.body).toMatchObject({ ready: true, destinations: [{ text: 'Words for Bluesky' }], confirmation: expect.any(String) });
  expect(await handle.db.select().from(posts)).toHaveLength(0);

  // The URL's digest names the proposal. Only a grant from a signed-in browser can confirm it.
  await person.agent.post('/api/assistants/confirm-review').send({ ...input, snapshot: review.body.snapshot }).expect(409);
  await another.agent.post('/api/assistants/confirm-review').send({ ...input, snapshot: review.body.confirmation }).expect(409);
  const confirm = { ...input, snapshot: review.body.confirmation };
  const result = await person.agent.post('/api/assistants/confirm-review').send(confirm).expect(200);
  expect(result.body.sentence).toContain('Nothing is posted yet.');
  await person.agent.post('/api/assistants/confirm-review').send(confirm).expect(409);
  const published = await handle.db.select().from(posts).where(eq(posts.draftId, input.draftId));
  expect(published).toMatchObject([{ status: 'scheduled', text: 'Words for Bluesky', socialAccountId: input.socialAccountIds[0] }]);
  expect(published).toHaveLength(1);
});

it('shows the account-wide assistant limit and stops offering confirmation', async () => {
  const { person, input } = await draftForReview();
  const initial = await person.agent.post('/api/assistants/review').send(input).expect(200);
  expect(initial.body.confirmation).toEqual(expect.any(String));
  await handle.db.insert(assistantActions).values(Array.from({ length: ASSISTANT_POSTS_PER_DAY }, (_, index) => ({
    accountId: person.accountId, assistantId: input.assistant, tool: 'schedule_post' as const,
    requestHash: `quota-${index}`, outcome: 'scheduled' as const, answer: {}, createdAt: sql`now()`,
  })));

  const capped = await person.agent.post('/api/assistants/review').send(input).expect(200);
  expect(capped.body).toMatchObject({ ready: false, blockers: [`Your AI assistants reached the daily limit of ${ASSISTANT_POSTS_PER_DAY} scheduling or posting requests. Schedule in Write or try again tomorrow.`] });
  expect(capped.body.confirmation).toBeUndefined();
  await person.agent.post('/api/assistants/confirm-review').send({ ...input, snapshot: initial.body.confirmation }).expect(409);
  expect(await handle.db.select().from(posts)).toHaveLength(0);
});

it('invalidates the grant when the network account or expiry changes without a draft edit', async () => {
  const { person, input } = await draftForReview();
  const review = await person.agent.post('/api/assistants/review').send(input).expect(200);
  await handle.db.update(socialAccounts).set({ handle: 'changed.test' }).where(eq(socialAccounts.id, input.socialAccountIds[0]!));
  await person.agent.post('/api/assistants/confirm-review').send({ ...input, snapshot: review.body.confirmation }).expect(409);
  const fresh = await person.agent.post('/api/assistants/review').send(input).expect(200);
  const expired = Number(fresh.body.confirmation.split('.')[0]);
  vi.spyOn(Date, 'now').mockReturnValue(expired);
  await person.agent.post('/api/assistants/confirm-review').send({ ...input, snapshot: fresh.body.confirmation }).expect(409);
  expect(await handle.db.select().from(posts)).toHaveLength(0);
});

it('rolls back every destination when the publishing check leaves one out', async () => {
  const { person, input } = await draftForReview();
  const [second] = await handle.db.insert(socialAccounts).values({
    accountId: person.accountId, network: 'bluesky', networkAccountId: 'second-server-id', handle: 'at-limit.test',
  }).returning();
  await handle.db.insert(assistantSocialAccounts).values({ assistantId: input.assistant, socialAccountId: second!.id });
  const both = { ...input, socialAccountIds: [...input.socialAccountIds, second!.id] };
  const review = await person.agent.post('/api/assistants/review').send(both).expect(200);
  expect(review.body.ready).toBe(true);
  const refused = await person.agent.post('/api/assistants/confirm-review').send({ ...both, snapshot: review.body.confirmation }).expect(409);
  expect(refused.body.message).toContain('no posts left today');
  expect(await handle.db.select().from(posts)).toHaveLength(0);
});
