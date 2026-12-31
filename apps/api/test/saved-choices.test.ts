import { randomUUID } from 'node:crypto';
import { savedChoices, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

/**
 * Saved choices: the social accounts chosen in the composer, saved under a name, so one press chooses them again.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${savedChoices}, ${socialAccounts} cascade`);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

/** A social account straight in the table: these tests are about choosing accounts, not connecting them. */
async function socialAccount(person: TestPerson, handleName: string, status: 'connected' | 'needs_reconnecting' | 'disconnected' = 'connected'): Promise<string> {
  const [row] = await handle.db
    .insert(socialAccounts)
    .values({ accountId: person.accountId, network: 'bluesky', networkAccountId: `did:plc:${randomUUID()}`, handle: handleName, status })
    .returning({ id: socialAccounts.id });
  return row!.id;
}

const put = (person: TestPerson, id: string, body: unknown) => person.agent.put(`/api/saved-choices/${id}`).send(body as object);

describe('saving a choice', () => {
  it('saves the chosen accounts under a trimmed name, and lists it', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const b = await socialAccount(maya, 'maya2.test');
    const id = randomUUID();
    const saved = expectStatus(await put(maya, id, { name: '  Launch  ', socialAccountIds: [b, a] }), 200);
    expect(saved.body).toMatchObject({ id, name: 'Launch', socialAccountIds: [b, a], unavailableCount: 0 });
    expect(typeof saved.body.createdAt).toBe('string');
    const list = expectStatus(await maya.agent.get('/api/saved-choices'), 200);
    expect(list.body).toEqual({ savedChoices: [saved.body] });
  });

  it('is safe to send twice: the same request leaves one choice', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const id = randomUUID();
    const first = expectStatus(await put(maya, id, { name: 'Weekly', socialAccountIds: [a] }), 200);
    const again = expectStatus(await put(maya, id, { name: 'Weekly', socialAccountIds: [a] }), 200);
    expect(again.body).toMatchObject({ id, name: 'Weekly', socialAccountIds: [a], createdAt: first.body.createdAt });
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices).toHaveLength(1);
  });

  it('replaces the name and the accounts of a choice with the same id, and keeps when it was made', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const b = await socialAccount(maya, 'maya2.test');
    const id = randomUUID();
    const first = expectStatus(await put(maya, id, { name: 'Weekly', socialAccountIds: [a] }), 200);
    const renamed = expectStatus(await put(maya, id, { name: 'weekly', socialAccountIds: [a, b, a] }), 200);
    // A choice may take its own name again with other capitals, and an account chosen twice counts once.
    expect(renamed.body).toMatchObject({ id, name: 'weekly', socialAccountIds: [a, b], createdAt: first.body.createdAt });
  });

  it('lists choices in the order they were saved', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    for (const name of ['Zebra', 'Apple', 'Mango']) expectStatus(await put(maya, randomUUID(), { name, socialAccountIds: [a] }), 200);
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices.map((choice: { name: string }) => choice.name)).toEqual(['Zebra', 'Apple', 'Mango']);
  });

  it('refuses an empty name, a name over 40 characters, and a name another choice has, in sentences', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    for (const name of ['', '   ', undefined, 7]) {
      const refused = expectStatus(await put(maya, randomUUID(), { name, socialAccountIds: [a] }), 400);
      expect(refused.body.message).toMatch(/name.*Nothing was saved\./);
    }
    const long = expectStatus(await put(maya, randomUUID(), { name: 'x'.repeat(41), socialAccountIds: [a] }), 400);
    expect(long.body.message).toBe('A saved choice can have a name of at most 40 characters. Nothing was saved.');
    // 40 characters, one of them an emoji, fits.
    expectStatus(await put(maya, randomUUID(), { name: `${'x'.repeat(39)}🚀`, socialAccountIds: [a] }), 200);
    expectStatus(await put(maya, randomUUID(), { name: 'Launch', socialAccountIds: [a] }), 200);
    const taken = expectStatus(await put(maya, randomUUID(), { name: ' LAUNCH ', socialAccountIds: [a] }), 409);
    expect(taken.body.message).toBe('Another saved choice already has this name. Nothing was saved. Choose another name.');
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices).toHaveLength(2);
  });

  it('refuses a body it cannot read, no accounts, and an id that is not a UUID', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    for (const body of [[], { name: 'A' }, { name: 'A', socialAccountIds: 'x' }, { name: 'A', socialAccountIds: ['not-an-id'] }, { name: 'A\u0000', socialAccountIds: [a] }]) {
      const refused = expectStatus(await put(maya, randomUUID(), body), 400);
      expect(refused.body.message).toMatch(/Nothing was saved\.?/);
    }
    const none = expectStatus(await put(maya, randomUUID(), { name: 'Empty', socialAccountIds: [] }), 400);
    expect(none.body.message).toBe('Choose at least 1 social account to save a choice. Nothing was saved.');
    expectStatus(await put(maya, 'not-a-uuid', { name: 'A', socialAccountIds: [a] }), 404);
  });

  it("refuses another person's social account, and a disconnected one", async () => {
    const maya = await api.person();
    const sam = await api.person();
    const mine = await socialAccount(maya, 'maya.test');
    const samAccount = await socialAccount(sam, 'sam.test');
    const gone = await socialAccount(maya, 'old.test', 'disconnected');
    for (const ids of [[mine, samAccount], [gone], [randomUUID()]]) {
      const refused = expectStatus(await put(maya, randomUUID(), { name: 'Mixed', socialAccountIds: ids }), 400);
      expect(refused.body.message).toBe('One of those social accounts is not connected. Nothing was saved.');
    }
    // One that needs reconnecting is still the person's own, so it can be saved.
    const tired = await socialAccount(maya, 'tired.test', 'needs_reconnecting');
    expectStatus(await put(maya, randomUUID(), { name: 'Both', socialAccountIds: [mine, tired] }), 200);
  });

  it('keeps at most 20 choices, and says so; replacing one of them still works', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const ids = Array.from({ length: 20 }, () => randomUUID());
    for (const [index, id] of ids.entries()) expectStatus(await put(maya, id, { name: `Choice ${index + 1}`, socialAccountIds: [a] }), 200);
    const refused = expectStatus(await put(maya, randomUUID(), { name: 'One more', socialAccountIds: [a] }), 409);
    expect(refused.body.message).toBe('You have 20 saved choices, the most Builtiz keeps. Nothing was saved. Delete one to save another.');
    expectStatus(await put(maya, ids[3]!, { name: 'Renamed', socialAccountIds: [a] }), 200);
  });

  it('keeps the limit when many saves arrive at once', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const answers = await Promise.all(Array.from({ length: 25 }, (_, index) => put(maya, randomUUID(), { name: `Choice ${index}`, socialAccountIds: [a] })));
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(20);
    expect(answers.filter((answer) => answer.status === 409)).toHaveLength(5);
    const [row] = await handle.db.select({ count: sql<number>`count(*)::int` }).from(savedChoices).where(eq(savedChoices.accountId, maya.accountId));
    expect(row!.count).toBe(20);
  });
});

describe('choices whose every social account is disconnected', () => {
  it('no longer count toward the 20 or hold their name: the next save deletes them', async () => {
    const maya = await api.person();
    const old = await socialAccount(maya, 'old.test');
    const kept = await socialAccount(maya, 'kept.test');
    const mixed = randomUUID();
    expectStatus(await put(maya, mixed, { name: 'Mixed', socialAccountIds: [old, kept] }), 200);
    for (let index = 1; index < 20; index++) expectStatus(await put(maya, randomUUID(), { name: `Old ${index}`, socialAccountIds: [old] }), 200);
    expectStatus(await put(maya, randomUUID(), { name: 'One more', socialAccountIds: [kept] }), 409);
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, old));
    // The composer cannot show these 19 any more, so they cannot be deleted there: they must not block a save.
    const fresh = await socialAccount(maya, 'fresh.test');
    expectStatus(await put(maya, randomUUID(), { name: 'Old 1', socialAccountIds: [fresh] }), 200);
    const list = (await maya.agent.get('/api/saved-choices')).body.savedChoices;
    expect(list.map((choice: { name: string }) => choice.name)).toEqual(['Mixed', 'Old 1']);
    // A choice with one account still connected is kept, with that account only.
    expect(list[0]).toMatchObject({ id: mixed, socialAccountIds: [kept], unavailableCount: 1 });
  });
});

describe('reading choices', () => {
  it('leaves out a social account disconnected since, and brings it back when it is connected again', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const b = await socialAccount(maya, 'maya2.test');
    const id = randomUUID();
    expectStatus(await put(maya, id, { name: 'Both', socialAccountIds: [a, b] }), 200);
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, b));
    const partial = (await maya.agent.get('/api/saved-choices')).body.savedChoices[0];
    expect(partial).toMatchObject({ socialAccountIds: [a], unavailableCount: 1 });
    expect(JSON.stringify(partial)).not.toContain(b);
    await handle.db.update(socialAccounts).set({ status: 'connected' }).where(eq(socialAccounts.id, b));
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices[0]).toMatchObject({ socialAccountIds: [a, b], unavailableCount: 0 });
    // A social account removed for good is left out too.
    await handle.db.delete(socialAccounts).where(eq(socialAccounts.id, a));
    const removed = (await maya.agent.get('/api/saved-choices')).body.savedChoices[0];
    expect(removed).toMatchObject({ socialAccountIds: [b], unavailableCount: 1 });
    expect(JSON.stringify(removed)).not.toContain(a);
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, b));
    const empty = (await maya.agent.get('/api/saved-choices')).body.savedChoices[0];
    expect(empty).toMatchObject({ socialAccountIds: [], unavailableCount: 2 });
    expect(JSON.stringify(empty)).not.toContain(a);
    expect(JSON.stringify(empty)).not.toContain(b);
  });
});

describe("another person's choices", () => {
  it('cannot be read, changed or deleted', async () => {
    const maya = await api.person();
    const sam = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const s = await socialAccount(sam, 'sam.test');
    const id = randomUUID();
    expectStatus(await put(maya, id, { name: 'Mine', socialAccountIds: [a] }), 200);
    expect((await sam.agent.get('/api/saved-choices')).body).toEqual({ savedChoices: [] });
    // Another account's id answers like a missing one: nothing says it exists.
    const taken = expectStatus(await put(sam, id, { name: 'Taken over', socialAccountIds: [s] }), 404);
    expect(taken.body.message).toBe("Builtiz couldn't find this saved choice. It may have been deleted.");
    expectStatus(await sam.agent.delete(`/api/saved-choices/${id}`), 404);
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices).toMatchObject([{ id, name: 'Mine', socialAccountIds: [a] }]);
    // The same name in another account is fine.
    expectStatus(await put(sam, randomUUID(), { name: 'Mine', socialAccountIds: [s] }), 200);
  });

  it('nothing answers without a signed-in person', async () => {
    const stranger = api.browser();
    expectStatus(await stranger.get('/api/saved-choices'), 401);
    expectStatus(await stranger.put(`/api/saved-choices/${randomUUID()}`).send({ name: 'A', socialAccountIds: [] }), 401);
    expectStatus(await stranger.delete(`/api/saved-choices/${randomUUID()}`), 401);
  });
});

describe('deleting a choice', () => {
  it('deletes it once, and putting it back with its id works (the Undo)', async () => {
    const maya = await api.person();
    const a = await socialAccount(maya, 'maya.test');
    const id = randomUUID();
    expectStatus(await put(maya, id, { name: 'Gone soon', socialAccountIds: [a] }), 200);
    expectStatus(await maya.agent.delete(`/api/saved-choices/${id}`), 204);
    const again = expectStatus(await maya.agent.delete(`/api/saved-choices/${id}`), 404);
    expect(again.body.message).toBe("Builtiz couldn't find this saved choice. It may have been deleted.");
    expectStatus(await maya.agent.delete('/api/saved-choices/not-a-uuid'), 404);
    expectStatus(await put(maya, id, { name: 'Gone soon', socialAccountIds: [a] }), 200);
    expect((await maya.agent.get('/api/saved-choices')).body.savedChoices).toHaveLength(1);
  });
});
