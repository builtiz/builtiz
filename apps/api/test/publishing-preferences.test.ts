import { randomUUID } from 'node:crypto';
import { isPublishingPreferences } from '@builtiz/contracts';
import { postTemplates, savedChoices, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  api = await testApp(handle, queue);
});
afterAll(async () => {
  await api?.close();
  await queue?.stop();
  await handle?.pool.end();
});

const path = '/api/publishing-preferences';
const empty = { revision: 0, slots: [], setups: [] };
const slot = { weekday: 0, time: '09:15' };

describe('personal posting times and setups', () => {
  it('serializes simultaneous saves, even on the first write', async () => {
    const user = await api.person();
    const answers = await Promise.all([0, 1].map(weekday => user.agent.put(path).send({ ...empty, slots: [{ ...slot, weekday }] })));
    expect(answers.map(a => a.status).sort()).toEqual([200, 409]);
    const answer = (await user.agent.get(path).expect(200)).body;
    expect(answer).toEqual(answers.find(a => a.status === 200)?.body);
    expect(answer.revision).toBe(1);
    expect(isPublishingPreferences(answer)).toBe(true);
  });

  it('keeps references scoped, rejects stale writes, and allows cleanup after deletion', async () => {
    const user = await api.person();
    const other = await api.person();
    const groupId = randomUUID();
    const templateId = randomUUID();
    await handle.db.insert(savedChoices).values({ id: groupId, accountId: user.accountId, name: 'Group', socialAccountIds: [] });
    await handle.db.insert(postTemplates).values({ id: templateId, accountId: user.accountId, name: 'Weekly', text: 'Our news' });
    const setup = { id: randomUUID(), name: 'Weekly news', groupId, templateId, slots: [slot] };
    const next = { ...empty, setups: [setup] };
    await other.agent.put(path).send(next).expect(409);
    await other.agent.put(path).set('x-builtiz-account', user.accountId).send(empty).expect(403);
    await user.agent.put(path).send(next).expect(200);
    await user.agent.put(path).send(empty).expect(409);
    expect((await user.agent.get(path)).body).toEqual({ ...next, revision: 1 });
    expect((await other.agent.get(path)).body).toEqual(empty);
    await user.agent.delete('/api/post-templates/' + templateId).expect(200);
    await user.agent.put(path).send({ ...next, revision: 1, slots: [slot] }).expect(200);
    await user.agent.put(path).send({ ...empty, revision: 2 }).expect(200);
    await user.agent.put(path).send({ ...next, revision: 3 }).expect(409);
  });

  it('rejects malformed slots, duplicate times and unexpected data', async () => {
    const user = await api.person();
    for (const slots of [[slot, slot], [{ ...slot, weekday: 7 }], [{ ...slot, time: '24:00' }], [{ ...slot, body: 'extra' }]]) {
      await user.agent.put(path).send({ ...empty, slots }).expect(400);
    }
    expect((await user.agent.get(path)).body).toEqual(empty);
  });

  it('imports versions into one unscheduled draft without overwriting later edits on retry', async () => {
    const user = await api.person();
    const id = randomUUID();
    const value = { id, title: '', text: 'Hello', versions: { bluesky: 'Short', linkedin: 'A longer story' } };
    const saved = (await user.agent.post('/api/drafts').send(value).expect(201)).body;
    expect(saved.versions).toEqual(value.versions);
    expect((await user.agent.post('/api/drafts').send({ ...value, versions: { bluesky: 'Changed' } }).expect(200)).body.versions).toEqual(value.versions);
    await user.agent.post('/api/drafts').send({ ...value, id: randomUUID(), versions: { unknown: 'No' } }).expect(400);
  });
});
