import { randomUUID } from 'node:crypto';
import { DRAFT_TEXT_MAX, isPostTemplateDelete, isPostTemplateResponse, isPostTemplates, POST_TEMPLATES_MAX, POST_TEMPLATE_NAME_MAX } from '@builtiz/contracts';
import { postTemplates, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forgetEveryone, freshDb, TEST_PASSWORD, testApp, testDatabaseUrl, type TestApp, type TestPerson } from './helpers.js';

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

const path = '/api/post-templates';
const words = 'Join us for [event] on [date].\nBring a camera!  ';
const input = { name: 'Photo walk', text: words };

function put(person: TestPerson, id: string, body: unknown) {
  return person.agent.put(`${path}/${id}`).send(body as object);
}

describe('templates across devices', () => {
  it('saves exact words and the trimmed name, duplicates no rows on retry, and reads on a new device', async () => {
    const person = await api.person();
    const secondDevice = api.browser();
    await secondDevice.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const id = randomUUID();

    const saved = await put(person, id, { name: '  Photo walk  ', text: words }).expect(200);
    expect(isPostTemplateResponse(saved.body)).toBe(true);
    expect(saved.body).toEqual({ template: { id, ...input } });
    const repeated = await put(person, id, input).expect(200);
    expect(repeated.body).toEqual(saved.body);
    const list = await secondDevice.get(path).expect(200);
    expect(isPostTemplates(list.body)).toBe(true);
    expect(list.body).toEqual({ templates: [{ id, ...input }] });
    await put(person, id, { ...input, text: 'Other words' }).expect(409);
    expect((await secondDevice.get(path).expect(200)).body).toEqual(list.body);

    const deleted = await secondDevice.delete(`${path}/${id}`).expect(200);
    expect(isPostTemplateDelete(deleted.body)).toBe(true);
    expect((await person.agent.get(path).expect(200)).body).toEqual({ templates: [] });
    expect((await person.agent.delete(`${path}/${id}`).expect(200)).body).toEqual(deleted.body);
    await put(person, id, input).expect(409);
    const [row] = await handle.db.select().from(postTemplates).where(and(eq(postTemplates.accountId, person.accountId), eq(postTemplates.id, id)));
    expect(row).toMatchObject({ id, name: null, text: null, deletedAt: expect.any(Date) });
    // The user explicitly restores the words with a fresh id.
    const restored = randomUUID();
    await put(person, restored, input).expect(200);
    expect((await secondDevice.get(path).expect(200)).body).toEqual({ templates: [{ id: restored, ...input }] });
  });

  it('keeps a removal applied when an already saved template is retried concurrently', async () => {
    const person = await api.person();
    const id = randomUUID();
    await put(person, id, input).expect(200);
    const [saved, removed] = await Promise.all([
      put(person, id, input),
      person.agent.delete(`${path}/${id}`),
    ]);
    expect([200, 409]).toContain(saved.status);
    expect(removed.status).toBe(200);
    expect((await person.agent.get(path).expect(200)).body).toEqual({ templates: [] });
    await put(person, id, input).expect(409);
  });
});

describe('validation and account ownership', () => {
  it('checks sign-in and account scope including two accounts that use the same UUID', async () => {
    const person = await api.person();
    const other = await api.person();
    const stranger = api.browser();
    const id = randomUUID();
    await stranger.get(path).expect(401);
    await stranger.put(`${path}/${id}`).send(input).expect(401);
    await stranger.delete(`${path}/${id}`).expect(401);
    await put(person, id, input).expect(200);
    expect((await other.agent.get(path).expect(200)).body).toEqual({ templates: [] });
    await other.agent.delete(`${path}/${id}`).expect(200);
    await other.agent.put(`${path}/${id}`).set('x-builtiz-account', person.accountId).send(input).expect(403);
    await put(other, id, { name: 'Personal', text: 'My own words' }).expect(200);
    expect((await person.agent.get(path).expect(200)).body).toEqual({ templates: [{ id, ...input }] });
    expect((await other.agent.get(path).expect(200)).body).toEqual({ templates: [{ id, name: 'Personal', text: 'My own words' }] });
  });

  it('refuses invalid data and case-insensitive duplicate names without saving', async () => {
    const person = await api.person();
    for (const body of [
      [],
      {},
      { name: '', text: words },
      { name: '  ', text: words },
      { name: 'A'.repeat(POST_TEMPLATE_NAME_MAX + 1), text: words },
      { name: 'A\u0000', text: words },
      { name: 'A\ud800', text: words },
      { name: 'A', text: ' ' },
      { name: 'A', text: 'a'.repeat(DRAFT_TEXT_MAX + 1) },
      { name: 'A', text: 'a\u0000' },
      { name: 'A', text: 'a\ud800' },
    ]) {
      const refused = await put(person, randomUUID(), body).expect(400);
      expect(refused.body.message).toMatch(/Nothing was saved\./);
    }
    await put(person, 'not-a-uuid', input).expect(400);
    await person.agent.delete(`${path}/not-a-uuid`).expect(400);
    expect((await person.agent.get(path).expect(200)).body).toEqual({ templates: [] });

    await put(person, randomUUID(), { name: 'a'.repeat(POST_TEMPLATE_NAME_MAX - 1) + '🚀', text: 'a'.repeat(DRAFT_TEXT_MAX - 1) + '🚀' }).expect(200);
    await put(person, randomUUID(), input).expect(200);
    const duplicate = await put(person, randomUUID(), { ...input, name: ' PHOTO WALK ' }).expect(409);
    expect(duplicate.body.message).toContain('Another template already has this name.');
  });

  it('keeps the 30-template allowance across concurrent saves and frees a slot on removal', async () => {
    const person = await api.person();
    const ids = Array.from({ length: POST_TEMPLATES_MAX + 5 }, () => randomUUID());
    const answers = await Promise.all(ids.map((id, index) => put(person, id, { name: `Template ${index}`, text: words })));
    expect(answers.filter(answer => answer.status === 200)).toHaveLength(POST_TEMPLATES_MAX);
    expect(answers.filter(answer => answer.status === 409)).toHaveLength(5);
    const accepted = answers.find(answer => answer.status === 200)!.body.template;
    await put(person, accepted.id, { name: accepted.name, text: accepted.text }).expect(200);
    await person.agent.delete(`${path}/${accepted.id}`).expect(200);
    await put(person, randomUUID(), input).expect(200);
    expect((await person.agent.get(path).expect(200)).body.templates).toHaveLength(POST_TEMPLATES_MAX);
  });
});
