import { randomUUID } from 'node:crypto';
import * as contracts from '@builtiz/contracts';
import { draftTexts, drafts, socialAccounts, DRAFT_TEXT_MAX, DRAFT_TITLE_MAX, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDraft, deleteDraft, PAGE_SIZE, listDrafts, readDraft, saveDraft } from '../src/drafts.js';
import { freshDb, testApp, testDatabaseUrl, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let app: INestApplication;

/** The signed-in person these tests act as, and a second person whose drafts must stay out of reach. */
let me: TestPerson;
let someoneElse: TestPerson;
/** Calls the API as the first person, with their cookie. */
const http = () => me.agent;

/** A draft that belongs to another account, written straight to the database. */
async function otherAccountsDraft(text = 'not yours'): Promise<string> {
  const [row] = await handle.db.insert(drafts).values({ accountId: someoneElse.accountId, title: 'Private' }).returning();
  await handle.db.insert(draftTexts).values({ draftId: row!.id, text });
  return row!.id;
}

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  const api = await testApp(handle, queue);
  app = api.app;
  me = await api.person();
  someoneElse = await api.person();
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${drafts} cascade`);
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await handle.pool.end();
});

describe('creating and reading a draft', () => {
  it('saves a title and a text and reads them back in its own shape', async () => {
    const created = await http().post('/api/drafts').send({ title: 'CSV import', text: 'Shipped CSV import today.' }).expect(201);
    expect(Object.keys(created.body).sort()).toEqual(['createdAt', 'formatted', 'formattedVersions', 'id', 'media', 'mediaChoices', 'networkDetails', 'posts', 'revision', 'socialAccountIds', 'text', 'title', 'updatedAt', 'versions']);
    expect(created.body).toMatchObject({ title: 'CSV import', text: 'Shipped CSV import today.', revision: 1, posts: [] });

    const read = await http().get(`/api/drafts/${created.body.id}`).expect(200);
    expect(read.body).toEqual(created.body);
  });

  it('belongs to the signed-in person and keeps its words as the text for the short network family', async () => {
    const created = await http().post('/api/drafts').send({ text: 'hello' }).expect(201);
    const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, created.body.id));
    expect(row?.accountId).toBe(me.accountId);
    const texts = await handle.db.select().from(draftTexts).where(eq(draftTexts.draftId, created.body.id));
    expect(texts.map((t) => [t.networkFamily, t.text])).toEqual([['short', 'hello']]);
  });

  it('saves versions and destinations atomically on the dedicated route and preserves later edits on retry', async () => {
    const [place] = await handle.db.insert(socialAccounts).values({
      accountId: me.accountId, network: 'bluesky', networkAccountId: `did:plc:${randomUUID()}`, handle: 'draft.example',
    }).returning();
    const input = { id: randomUUID(), text: 'Release', versions: { bluesky: 'New today' }, socialAccountIds: [place!.id] };
    const path = '/api/drafts/with-targets';
    const first = await http().post(path).send(input).expect(201);
    expect(first.body).toMatchObject({ ...input, posts: [] });
    await http().patch(`/api/drafts/${input.id}`).send({ revision: first.body.revision, text: 'Later edit' }).expect(200);
    const retry = await http().post(path).send(input).expect(200);
    expect(retry.body).toMatchObject({ ...input, text: 'Later edit', posts: [] });
    const rejected = { ...input, id: randomUUID(), socialAccountIds: [randomUUID()] };
    await http().post(path).send(rejected).expect(400);
    await http().get(`/api/drafts/${rejected.id}`).expect(404);
  });

  it('creates a fresh unscheduled draft with selected accounts and keeps the first choices on a retry', async () => {
    const [place] = await handle.db.insert(socialAccounts).values({
      accountId: me.accountId, network: 'bluesky', networkAccountId: `did:plc:${randomUUID()}`, handle: 'setup.example',
    }).returning();
    const id = randomUUID();
    const first = await http().post('/api/drafts').send({ id, text: 'Release', socialAccountIds: [place!.id] }).expect(201);
    expect(first.body).toMatchObject({ text: 'Release', socialAccountIds: [place!.id], posts: [] });
    await http().put(`/api/drafts/${id}/social-accounts`).send({ socialAccountIds: [] }).expect(200);
    const retry = await http().post('/api/drafts').send({ id, text: 'Another release', socialAccountIds: [place!.id] }).expect(200);
    expect(retry.body).toMatchObject({ text: 'Release', socialAccountIds: [], posts: [] });
  });

  it('leaves no draft behind when creation names another account or malformed destinations', async () => {
    const [place] = await handle.db.insert(socialAccounts).values({
      accountId: someoneElse.accountId, network: 'bluesky', networkAccountId: `did:plc:${randomUUID()}`, handle: 'else.example',
    }).returning();
    await http().post('/api/drafts').send({ id: randomUUID(), text: 'Private place', socialAccountIds: [place!.id] }).expect(400);
    await http().post('/api/drafts').send({ id: randomUUID(), text: 'Bad id', socialAccountIds: ['bad'] }).expect(400);
    const list = await http().get('/api/drafts').expect(200);
    expect(list.body.drafts).toHaveLength(0);
  });

  it('saves an empty draft', async () => {
    const created = await http().post('/api/drafts').send({}).expect(201);
    expect(created.body).toMatchObject({ title: '', text: '' });
  });

  it('creates once when the same `id` is sent twice, and keeps the first text', async () => {
    const id = randomUUID();
    const first = await http().post('/api/drafts').send({ id, text: 'first' }).expect(201);
    const second = await http().post('/api/drafts').send({ id, text: 'a repeat of the same request' }).expect(200);
    expect(second.body).toEqual(first.body);
    const list = await http().get('/api/drafts').expect(200);
    expect(list.body.drafts).toHaveLength(1);
  });

  it("refuses an `id` that another account's draft already uses, and changes nothing", async () => {
    const id = await otherAccountsDraft('not yours');
    const response = await http().post('/api/drafts').send({ id, text: 'mine now' }).expect(409);
    expect(response.body.message).toMatch(/Nothing was saved/);
    expect(response.body.message).not.toMatch(/not yours/);
    const [words] = await handle.db.select().from(draftTexts).where(eq(draftTexts.draftId, id));
    expect(words?.text).toBe('not yours');
  });

  it('answers "not found" for an id that is not a draft, in plain words', async () => {
    const missing = await http().get(`/api/drafts/${randomUUID()}`).expect(404);
    expect(missing.body.message).toBe("Builtiz couldn't find this draft. It may have been deleted.");
    await http().get('/api/drafts/not-an-id').expect(404);
    await http().patch('/api/drafts/not-an-id').send({ text: 'x', revision: 1 }).expect(404);
    await http().delete('/api/drafts/not-an-id').expect(404);
  });
});

describe('what a draft may hold', () => {
  it('refuses a text that is too long with a plain sentence, and saves nothing', async () => {
    const response = await http()
      .post('/api/drafts')
      .send({ text: 'a'.repeat(DRAFT_TEXT_MAX + 1) })
      .expect(400);
    expect(response.body.message).toBe('The draft text can have at most 10,000 characters. Nothing was saved.');
    expect((await http().get('/api/drafts')).body.drafts).toHaveLength(0);
  });

  it('accepts a text exactly at the limit', async () => {
    await http().post('/api/drafts').send({ text: 'a'.repeat(DRAFT_TEXT_MAX) }).expect(201);
  });

  it('refuses a too-long text on a save and keeps the earlier text', async () => {
    const created = await http().post('/api/drafts').send({ text: 'short' }).expect(201);
    await http()
      .patch(`/api/drafts/${created.body.id}`)
      .send({ text: 'a'.repeat(DRAFT_TEXT_MAX + 1), revision: 1 })
      .expect(400);
    const read = await http().get(`/api/drafts/${created.body.id}`).expect(200);
    expect(read.body).toMatchObject({ text: 'short', revision: 1 });
  });

  it('refuses a title that is too long', async () => {
    const response = await http()
      .post('/api/drafts')
      .send({ title: 't'.repeat(DRAFT_TITLE_MAX + 1) })
      .expect(400);
    expect(response.body.message).toBe('The title can have at most 120 characters. Nothing was saved.');
  });

  it('refuses a title or text that is not text, and a body that is not an object', async () => {
    await http().post('/api/drafts').send({ text: 42 }).expect(400);
    await http().post('/api/drafts').send({ title: ['a'] }).expect(400);
    await http().post('/api/drafts').send({ id: 'not-an-id' }).expect(400);
    await http().post('/api/drafts').send([]).expect(400);
  });

  it('refuses text the database cannot hold, in plain words, and saves nothing', async () => {
    const nul = await http().post('/api/drafts').send({ text: 'a\u0000b' }).expect(400);
    expect(nul.body.message).toMatch(/nothing was saved/);
    await http().post('/api/drafts').send({ title: 'half an emoji \ud83d' }).expect(400);
    const created = await http().post('/api/drafts').send({ text: 'fine' }).expect(201);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'a\u0000b', revision: 1 }).expect(400);
    await http()
      .patch(`/api/drafts/${created.body.id}`)
      .send({ title: 't'.repeat(DRAFT_TITLE_MAX + 1), revision: 1 })
      .expect(400);
    expect((await http().get(`/api/drafts/${created.body.id}`)).body).toMatchObject({ text: 'fine', title: '', revision: 1 });
  });

  it('counts an emoji as the database does, so a text of 10,000 emoji is saved', async () => {
    const created = await http().post('/api/drafts').send({ text: '\u{1F44B}'.repeat(DRAFT_TEXT_MAX) }).expect(201);
    expect(Array.from(created.body.text as string)).toHaveLength(DRAFT_TEXT_MAX);
    await http().post('/api/drafts').send({ text: '\u{1F44B}'.repeat(DRAFT_TEXT_MAX + 1) }).expect(400);
  });

  it('answers a body it cannot read, or one that is too large, in plain words', async () => {
    const broken = await http().post('/api/drafts').set('content-type', 'application/json').send('{"text": oops').expect(400);
    expect(broken.body.message).toBe("Builtiz couldn't read the request, so nothing was changed. Send the body as JSON.");
    const huge = await http()
      .post('/api/drafts')
      .send({ text: 'a'.repeat(150_000) })
      .expect(413);
    expect(huge.body.message).toBe('The request is too large, so nothing was changed. Send less than 100 KB.');
    expect((await http().get('/api/drafts')).body.drafts).toHaveLength(0);
  });

  it('the database itself refuses a text over the limit, whatever wrote it', async () => {
    const [row] = await handle.db.insert(drafts).values({ accountId: me.accountId }).returning();
    await expect(
      handle.db.insert(draftTexts).values({ draftId: row!.id, text: 'a'.repeat(DRAFT_TEXT_MAX + 1) }),
    ).rejects.toThrow();
    await expect(handle.db.insert(drafts).values({ accountId: me.accountId, title: 't'.repeat(DRAFT_TITLE_MAX + 1) })).rejects.toThrow();
  });

  it('the database holds one text for each network family of a draft', async () => {
    const [row] = await handle.db.insert(drafts).values({ accountId: me.accountId }).returning();
    await handle.db.insert(draftTexts).values({ draftId: row!.id, text: 'one' });
    await expect(handle.db.insert(draftTexts).values({ draftId: row!.id, text: 'two' })).rejects.toThrow();
  });
});

describe('saving changes', () => {
  it('changes the title and the text, and counts the save', async () => {
    const created = await http().post('/api/drafts').send({ title: 'Old', text: 'old text' }).expect(201);
    const saved = await http()
      .patch(`/api/drafts/${created.body.id}`)
      .send({ title: 'New', text: 'new text', revision: 1 })
      .expect(200);
    expect(saved.body).toMatchObject({ id: created.body.id, title: 'New', text: 'new text', revision: 2 });
    expect(Date.parse(saved.body.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.body.updatedAt));
    expect((await http().get(`/api/drafts/${created.body.id}`)).body).toEqual(saved.body);
  });

  it('changes only what was sent', async () => {
    const created = await http().post('/api/drafts').send({ title: 'Keep me', text: 'keep me too' }).expect(201);
    const titleOnly = await http().patch(`/api/drafts/${created.body.id}`).send({ title: 'Changed', revision: 1 }).expect(200);
    expect(titleOnly.body).toMatchObject({ title: 'Changed', text: 'keep me too', revision: 2 });
    const textOnly = await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'changed', revision: 2 }).expect(200);
    expect(textOnly.body).toMatchObject({ title: 'Changed', text: 'changed', revision: 3 });
  });

  it('needs the number of the save it changes', async () => {
    const created = await http().post('/api/drafts').send({ text: 'x' }).expect(201);
    const response = await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y' }).expect(400);
    expect(response.body.message).toMatch(/nothing was saved/i);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y', revision: '1' }).expect(400);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y', revision: 1.5 }).expect(400);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y', revision: 0 }).expect(400);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y', revision: -1 }).expect(400);
    await http().patch(`/api/drafts/${created.body.id}`).send({ text: 'y', revision: 2 ** 40 }).expect(400);
    expect((await http().get(`/api/drafts/${created.body.id}`)).body).toMatchObject({ text: 'x', revision: 1 });
  });

  it('refuses a save made from an older copy, says so, and keeps the newer text', async () => {
    const created = await http().post('/api/drafts').send({ text: 'v1' }).expect(201);
    const id: string = created.body.id;
    await http().patch(`/api/drafts/${id}`).send({ text: 'v2, from the phone', revision: 1 }).expect(200);

    const refused = await http().patch(`/api/drafts/${id}`).send({ text: 'v2, from the laptop', revision: 1 }).expect(409);
    expect(refused.body.message).toBe(
      'This draft was changed somewhere else after you opened it. Your changes were not saved. Read the draft again, then save.',
    );
    expect((await http().get(`/api/drafts/${id}`)).body).toMatchObject({ text: 'v2, from the phone', revision: 2 });
  });

  it('lets exactly one of several saves made at the same moment win, and tells the others', async () => {
    const created = await http().post('/api/drafts').send({ text: 'start' }).expect(201);
    const id: string = created.body.id;
    const texts = Array.from({ length: 8 }, (_, i) => `racing save ${i}`);
    const answers = await Promise.all(texts.map((text) => http().patch(`/api/drafts/${id}`).send({ text, revision: 1 })));

    const won = answers.filter((a) => a.status === 200);
    expect(won).toHaveLength(1);
    expect(answers.filter((a) => a.status === 409)).toHaveLength(texts.length - 1);

    const read = await http().get(`/api/drafts/${id}`).expect(200);
    expect(read.body).toMatchObject({ text: won[0]!.body.text, revision: 2 });
  });
});

describe('the list of drafts', () => {
  it('is empty at first', async () => {
    const list = await http().get('/api/drafts').expect(200);
    expect(list.body).toEqual({ drafts: [], total: 0, next: null, approvals: 0 });
  });

  it('shows each draft with a short piece of its text, the newest edit first', async () => {
    const first = await http().post('/api/drafts').send({ title: 'First', text: 'one' }).expect(201);
    const second = await http().post('/api/drafts').send({ title: 'Second', text: `${'word '.repeat(60)}end` }).expect(201);
    await http().patch(`/api/drafts/${first.body.id}`).send({ text: 'one, edited', revision: 1 }).expect(200);

    const list = await http().get('/api/drafts').expect(200);
    expect(list.body.drafts.map((d: { title: string }) => d.title)).toEqual(['First', 'Second']);
    expect(Object.keys(list.body.drafts[0]).sort()).toEqual(['excerpt', 'id', 'title', 'updatedAt']);
    expect(list.body.drafts[0]).toMatchObject({ id: first.body.id, excerpt: 'one, edited' });
    const long: string = list.body.drafts[1].excerpt;
    expect(long.length).toBeLessThanOrEqual(141);
    expect(long.endsWith('…')).toBe(true);
    expect(second.body.text.startsWith(long.slice(0, -1))).toBe(true);
  });
});

describe('the list in pages', () => {
  /** Many drafts written straight to the database, each edited one millisecond after the one before. */
  async function seed(count: number, accountId = me.accountId): Promise<void> {
    const start = Date.UTC(2026, 10, 1);
    const rows = await handle.db
      .insert(drafts)
      .values(Array.from({ length: count }, (_, i) => ({ accountId, title: `Draft ${i + 1}`, updatedAt: new Date(start + i) })))
      .returning({ id: drafts.id });
    await handle.db.insert(draftTexts).values(rows.map((row) => ({ draftId: row.id, text: 'text' })));
  }

  it('gives every draft exactly once across the pages, newest edit first', async () => {
    await seed(PAGE_SIZE * 2 + 5);
    const titles: string[] = [];
    let after: string | null = null;
    let pages = 0;
    do {
      const page: contracts.DraftPage = (await http().get('/api/drafts').query(after ? { after } : {}).expect(200)).body;
      expect(page.total).toBe(PAGE_SIZE * 2 + 5);
      expect(page.drafts.length).toBeLessThanOrEqual(PAGE_SIZE);
      titles.push(...page.drafts.map((d) => d.title));
      after = page.next;
      pages += 1;
    } while (after && pages < 10);

    expect(pages).toBe(3);
    expect(titles).toEqual(Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => `Draft ${PAGE_SIZE * 2 + 5 - i}`));
  });

  it('stores the edit time to the millisecond, the unit the API answers and pages in', async () => {
    await handle.db.execute(sql`insert into drafts (account_id, title, updated_at) values (${me.accountId}, 'precise', '2026-11-02 10:00:00.123456+00')`);
    const [row] = await handle.db.select().from(drafts).where(eq(drafts.title, 'precise'));
    expect(row?.updatedAt.toISOString()).toBe('2026-11-02T10:00:00.123Z');
    const list = await http().get('/api/drafts').expect(200);
    expect(list.body.drafts[0].updatedAt).toBe('2026-11-02T10:00:00.123Z');
  });

  it('answers odd search words and page marks in plain words, never with a failure', async () => {
    await seed(2);
    const nul = await http().get('/api/drafts').query({ q: 'Dra\u0000ft' }).expect(200);
    expect(nul.body.drafts).toHaveLength(2);
    const mark = (text: string) => Buffer.from(text).toString('base64url');
    const id = '00000000-0000-4000-8000-000000000000';
    for (const after of [mark(`-000001-01-01T00:00:00.000Z|${id}`), mark(`2026-11-02|${id}`), mark('2026-11-02T10:00:00.000Z|not-an-id'), mark(`2026-13-45T10:00:00.000Z|${id}`)]) {
      const bad = await http().get('/api/drafts').query({ after }).expect(400);
      expect(bad.body.message).toMatch(/couldn't read where the last page ended/);
    }
  });

  it('keeps the pages exact when many drafts were edited in the same instant', async () => {
    const same = new Date(Date.UTC(2026, 10, 2));
    const rows = await handle.db
      .insert(drafts)
      .values(Array.from({ length: 7 }, (_, i) => ({ accountId: me.accountId, title: `Same ${i}`, updatedAt: same })))
      .returning({ id: drafts.id });
    const first = await listDrafts(handle.db, me.accountId, { limit: 3 });
    const second = await http().get('/api/drafts').query({ after: first.next }).expect(200);
    const seen = [...first.drafts.map((d) => d.id), ...second.body.drafts.map((d: { id: string }) => d.id)];
    expect(new Set(seen).size).toBe(7);
    expect(seen.sort()).toEqual(rows.map((row) => row.id).sort());
    expect(second.body.next).toBeNull();
  });

  it('pages a search too, and says there is no next page on the last one', async () => {
    await seed(PAGE_SIZE + 2);
    const first = await http().get('/api/drafts').query({ q: 'draft' }).expect(200);
    expect(first.body.drafts).toHaveLength(PAGE_SIZE);
    const last = await http().get('/api/drafts').query({ q: 'draft', after: first.body.next }).expect(200);
    expect(last.body.drafts).toHaveLength(2);
    expect(last.body.next).toBeNull();
  });

  it("never pages into another account's drafts, and refuses a page mark it did not make", async () => {
    await seed(3, someoneElse.accountId);
    await seed(2);
    const theirs = await listDrafts(handle.db, someoneElse.accountId, { limit: 1 });
    const mine = await http().get('/api/drafts').query({ after: theirs.next }).expect(200);
    expect(mine.body.drafts.every((d: { title: string }) => ['Draft 1', 'Draft 2'].includes(d.title))).toBe(true);
    expect(mine.body.total).toBe(2);

    const bad = await http().get('/api/drafts').query({ after: 'not-a-page-mark' }).expect(400);
    expect(bad.body.message).toMatch(/couldn't read where the last page ended/);
  });
});

describe('what the API and the web app share', () => {
  it('holds the same limits as the database, and every answer has the shared shape', async () => {
    expect(contracts.DRAFT_TEXT_MAX).toBe(DRAFT_TEXT_MAX);
    expect(contracts.DRAFT_TITLE_MAX).toBe(DRAFT_TITLE_MAX);
    const created = await http().post('/api/drafts').send({ title: 'T', text: 'x' }).expect(201);
    expect(contracts.isDraft(created.body)).toBe(true);
    expect(contracts.isDraftPage((await http().get('/api/drafts')).body)).toBe(true);
    expect(contracts.isDraft({ ...created.body, revision: '1' })).toBe(false);
    expect(contracts.isDraftPage({ drafts: [{}], total: 1, next: null })).toBe(false);
  });
});

describe('searching the drafts', () => {
  it('finds drafts by words in the title or anywhere in the text, whatever the letter case', async () => {
    await http().post('/api/drafts').send({ title: 'CSV import launch', text: 'Shipped today.' }).expect(201);
    await http().post('/api/drafts').send({ title: 'Pricing', text: `${'filler '.repeat(60)}and a csv export at the very end` }).expect(201);
    await http().post('/api/drafts').send({ title: 'Hiring', text: 'Nothing about files.' }).expect(201);

    const found = await http().get('/api/drafts').query({ q: 'CSV' }).expect(200);
    expect(found.body.drafts.map((d: { title: string }) => d.title).sort()).toEqual(['CSV import launch', 'Pricing']);
    expect((await http().get('/api/drafts').query({ q: '  hiring ' })).body.drafts).toHaveLength(1);
    expect((await http().get('/api/drafts').query({ q: 'no such words' })).body).toEqual({ drafts: [], total: 3, next: null, approvals: 0 });
    expect(found.body.total).toBe(3);
    expect((await http().get('/api/drafts').query({ q: '   ' })).body.drafts).toHaveLength(3);
  });

  it('reads %, _ and \\ as plain characters, not as wildcards', async () => {
    await http().post('/api/drafts').send({ title: 'Up 50% this week' }).expect(201);
    await http().post('/api/drafts').send({ title: 'snake_case names' }).expect(201);
    await http().post('/api/drafts').send({ title: 'Plain title' }).expect(201);

    expect((await http().get('/api/drafts').query({ q: '%' })).body.drafts.map((d: { title: string }) => d.title)).toEqual(['Up 50% this week']);
    expect((await http().get('/api/drafts').query({ q: '_' })).body.drafts.map((d: { title: string }) => d.title)).toEqual(['snake_case names']);
    expect((await http().get('/api/drafts').query({ q: '\\' })).body.drafts).toEqual([]);
  });

  it("never finds a deleted draft or another account's draft", async () => {
    await otherAccountsDraft('secret csv plans');
    const gone = await http().post('/api/drafts').send({ text: 'csv, deleted' }).expect(201);
    await http().delete(`/api/drafts/${gone.body.id}`).expect(204);
    expect((await http().get('/api/drafts').query({ q: 'csv' })).body).toEqual({ drafts: [], total: 0, next: null, approvals: 0 });
    expect((await listDrafts(handle.db, someoneElse.accountId, { search: 'csv' })).drafts.map((d) => d.excerpt)).toEqual(['secret csv plans']);
  });
});

describe('the short piece of text in the list', () => {
  it('is one line, and never cuts an emoji in half', async () => {
    await http().post('/api/drafts').send({ text: '  first line\n\n  second\tline  ' }).expect(201);
    await http().post('/api/drafts').send({ text: `${'a'.repeat(139)}\u{1F44B}\u{1F44B}` }).expect(201);
    const list = await http().get('/api/drafts').expect(200);
    const excerpts: string[] = list.body.drafts.map((d: { excerpt: string }) => d.excerpt);
    expect(excerpts).toContain('first line second line');
    expect(excerpts).toContain(`${'a'.repeat(139)}\u{1F44B}…`);
  });
});

describe('deleting a draft', () => {
  it('hides the draft from reading, saving and the list, and keeps its row', async () => {
    const kept = await http().post('/api/drafts').send({ title: 'Kept' }).expect(201);
    const gone = await http().post('/api/drafts').send({ title: 'Gone', text: 'bye' }).expect(201);
    await http().delete(`/api/drafts/${gone.body.id}`).expect(204);

    await http().get(`/api/drafts/${gone.body.id}`).expect(404);
    await http().patch(`/api/drafts/${gone.body.id}`).send({ text: 'back?', revision: 1 }).expect(404);
    await http().delete(`/api/drafts/${gone.body.id}`).expect(404);
    const list = await http().get('/api/drafts').expect(200);
    expect(list.body.drafts.map((d: { id: string }) => d.id)).toEqual([kept.body.id]);

    const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, gone.body.id));
    expect(row?.deletedAt).toBeInstanceOf(Date);
    const [words] = await handle.db.select().from(draftTexts).where(eq(draftTexts.draftId, gone.body.id));
    expect(words?.text).toBe('bye');
  });

  it('can be undone: the draft comes back as it was, for its own account only', async () => {
    const created = await http().post('/api/drafts').send({ title: 'Back again', text: 'still here' }).expect(201);
    const id: string = created.body.id;
    await http().post(`/api/drafts/${id}/restore`).expect(404);
    await http().delete(`/api/drafts/${id}`).expect(204);

    const restored = await http().post(`/api/drafts/${id}/restore`).expect(200);
    expect(restored.body).toEqual(created.body);
    expect((await http().get('/api/drafts')).body.drafts.map((d: { id: string }) => d.id)).toEqual([id]);
    await http().post(`/api/drafts/${id}/restore`).expect(404);
    await http().post('/api/drafts/not-an-id/restore').expect(404);

    const theirs = await otherAccountsDraft();
    await handle.db.update(drafts).set({ deletedAt: new Date() }).where(eq(drafts.id, theirs));
    await http().post(`/api/drafts/${theirs}/restore`).expect(404);
    const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, theirs));
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });

  it('does not let a deleted draft come back through a repeated create', async () => {
    const id = randomUUID();
    await http().post('/api/drafts').send({ id, text: 'x' }).expect(201);
    await http().delete(`/api/drafts/${id}`).expect(204);
    await http().post('/api/drafts').send({ id, text: 'x' }).expect(409);
    await http().get(`/api/drafts/${id}`).expect(404);
  });
});

describe("another account's draft", () => {
  it('cannot be read, changed, deleted or listed over HTTP, and stays as it was', async () => {
    const id = await otherAccountsDraft('not yours');

    const read = await http().get(`/api/drafts/${id}`).expect(404);
    expect(read.body.message).toBe("Builtiz couldn't find this draft. It may have been deleted.");
    await http().patch(`/api/drafts/${id}`).send({ text: 'mine now', revision: 1 }).expect(404);
    await http().delete(`/api/drafts/${id}`).expect(404);
    expect((await http().get('/api/drafts')).body.drafts).toEqual([]);

    const [row] = await handle.db.select().from(drafts).where(eq(drafts.id, id));
    expect(row).toMatchObject({ title: 'Private', revision: 1, deletedAt: null });
    const [words] = await handle.db.select().from(draftTexts).where(eq(draftTexts.draftId, id));
    expect(words?.text).toBe('not yours');
  });

  it('is kept apart in both directions by every draft function', async () => {
    const mine = await createDraft(handle.db, me.accountId, { title: 'A', text: 'from a' });
    const theirs = await createDraft(handle.db, someoneElse.accountId, { title: 'B', text: 'from b' });
    if (mine.kind !== 'created' || theirs.kind !== 'created') throw new Error('expected two new drafts');

    expect(await readDraft(handle.db, someoneElse.accountId, mine.draft.id)).toBeUndefined();
    expect(await readDraft(handle.db, me.accountId, theirs.draft.id)).toBeUndefined();
    expect((await saveDraft(handle.db, someoneElse.accountId, mine.draft.id, { text: 'taken', revision: 1 })).kind).toBe('not_found');
    expect(await deleteDraft(handle.db, someoneElse.accountId, mine.draft.id)).toBe('not_found');
    expect((await listDrafts(handle.db, me.accountId)).drafts.map((d) => d.id)).toEqual([mine.draft.id]);
    expect((await listDrafts(handle.db, someoneElse.accountId)).drafts.map((d) => d.id)).toEqual([theirs.draft.id]);

    expect(await readDraft(handle.db, me.accountId, mine.draft.id)).toMatchObject({ text: 'from a', revision: 1 });
  });
});

describe('a second signed-in person', () => {
  it("cannot read, change, delete, restore, list or page into the first person's drafts", async () => {
    const mine = await http().post('/api/drafts').send({ title: 'Mine', text: 'only for me' }).expect(201);
    const id = mine.body.id as string;
    const them = someoneElse.agent;

    const refusals = await Promise.all([
      them.get(`/api/drafts/${id}`),
      them.patch(`/api/drafts/${id}`).send({ text: 'taken', revision: 1 }),
      them.delete(`/api/drafts/${id}`),
      them.post(`/api/drafts/${id}/restore`).send({}),
    ]);
    expect(refusals.map((answer) => answer.status)).toEqual([404, 404, 404, 404]);
    for (const answer of refusals) expect(JSON.stringify(answer.body)).not.toMatch(/only for me|Mine/);

    const list = await them.get('/api/drafts').expect(200);
    expect(list.body).toMatchObject({ drafts: [], total: 0, next: null });
    expect((await them.get('/api/drafts?q=only').expect(200)).body.drafts).toEqual([]);
    // A page mark made from the first person's list reads nothing of theirs.
    for (const title of ['One', 'Two', 'Three']) await http().post('/api/drafts').send({ title }).expect(201);
    const firstPage = await listDrafts(handle.db, me.accountId, { limit: 1 });
    const paged = await them.get(`/api/drafts?after=${encodeURIComponent(firstPage.next!)}`).expect(200);
    expect(paged.body.drafts).toEqual([]);

    // A deleted draft of the first person cannot be brought back by the second.
    await http().delete(`/api/drafts/${id}`).expect(204);
    await them.post(`/api/drafts/${id}/restore`).send({}).expect(404);
    // And the first person's draft is as they left it.
    await http().post(`/api/drafts/${id}/restore`).send({}).expect(200);
    expect((await http().get(`/api/drafts/${id}`).expect(200)).body).toMatchObject({ title: 'Mine', text: 'only for me', revision: 1 });
  });

  it("a call meant for the first person's account is refused when the second person's cookie carries it", async () => {
    // What a tab left open by the first person would send after the second person signed in on the same browser.
    const stale = (call: ReturnType<typeof someoneElse.agent.post>) => call.set('x-builtiz-account', me.accountId);
    const planted = await stale(someoneElse.agent.post('/api/drafts')).send({ id: randomUUID(), title: "the first person's unsaved words" });
    expect(planted.status).toBe(403);
    expect(planted.body.message).toBe('This was meant for another account than the one signed in now, so nothing was changed.');
    expect((await stale(someoneElse.agent.get('/api/drafts')).send()).status).toBe(403);
    expect((await stale(someoneElse.agent.delete(`/api/drafts/${randomUUID()}`)).send()).status).toBe(403);
    expect((await someoneElse.agent.get('/api/drafts').expect(200)).body.drafts).toEqual([]);
    // Named rightly, the same call works; and naming no account is as before.
    await someoneElse.agent.post('/api/drafts').set('x-builtiz-account', someoneElse.accountId).send({ title: 'mine' }).expect(201);
  });

  it('cannot take an id the first person already uses', async () => {
    const id = randomUUID();
    await http().post('/api/drafts').send({ id, text: 'first' }).expect(201);
    const answer = await someoneElse.agent.post('/api/drafts').send({ id, text: 'second' });
    expect(answer.status).toBe(409);
    expect(JSON.stringify(answer.body)).not.toMatch(/first/);
  });

  it('a draft saved with no account fails loudly, in the database itself', async () => {
    await expect(handle.db.execute(sql`insert into drafts (title) values ('nobody')`)).rejects.toThrow();
    await expect(handle.db.execute(sql`insert into drafts (account_id, title) values (${randomUUID()}, 'no such account')`)).rejects.toThrow();
  });
});

describe('request bodies', () => {
  it('does not read a form body: the route sees no post in it', async () => {
    const response = await http()
      .post('/api/drafts')
      .type('form')
      .send({ title: 'from a form' })
      .expect(400);
    expect(response.body.message).toMatch(/had no draft in it/);
  });
});
