import { accounts, draftMedia, draftTexts, drafts, media, postMedia, posts, type DbHandle } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachDraftMedia, listDraftMedia } from '../src/assistant-media.js';
import { saveDraft } from '../src/drafts.js';
import { freshDb } from './helpers.js';

let handle: DbHandle;
beforeAll(async () => { handle = await freshDb(); });
afterAll(async () => { await handle.pool.end(); });

const appUrl = 'https://app.builtiz.test';

async function seedDraft(accountId: string) {
  const [draft] = await handle.db.insert(drafts).values({ accountId }).returning();
  await handle.db.insert(draftTexts).values({ draftId: draft!.id, text: 'Keep these words.' });
  return draft!;
}

async function account() {
  const [row] = await handle.db.insert(accounts).values({}).returning();
  return row!.id;
}

async function attachTo(accountId: string, draftId: string, description: string, ready = true) {
  const [file] = await handle.db.insert(media).values({ accountId, uploadedAt: ready ? new Date() : null, storageKey: 'private-file-key', width: 400, height: 400 }).returning();
  await handle.db.insert(draftMedia).values({ draftId, mediaId: file!.id, position: 0, description });
  return file!.id;
}

describe('assistant draft media', () => {
  it('lists only ready owned files with an authenticated editor link and metadata', async () => {
    const own = await account();
    const draft = await seedDraft(own);
    const image = await attachTo(own, draft.id, 'A photo');
    await attachTo(own, draft.id, 'Still processing', false);
    const result = await listDraftMedia(handle.db, appUrl, own, draft.id);
    expect(result.structuredContent).toEqual({
      draftId: draft.id, revision: draft.revision, link: appUrl + '/drafts/' + draft.id,
      media: [{ id: image, kind: 'image', alt: 'A photo', width: 400, height: 400, durationMs: null }],
    });
    expect(JSON.stringify(result)).not.toContain('private-file-key');
    expect(JSON.stringify(result)).not.toContain('Still processing');
    expect(await listDraftMedia(handle.db, appUrl, await account(), draft.id)).toMatchObject({ isError: true });
  });

  it('reuses ready retained post-only assets and prefers current draft descriptions for duplicates', async () => {
    const own = await account();
    const other = await account();
    const draft = await seedDraft(own);
    const source = await seedDraft(own);
    const current = await attachTo(own, source.id, 'Current description');
    const file = async (accountId: string) => (await handle.db.insert(media).values({ accountId, uploadedAt: new Date(), width: 400, height: 400 }).returning())[0]!.id;
    const retained = await file(own);
    const privateFile = await file(other);
    const canceledOnly = await file(own);
    const [delivered, canceled] = await handle.db.insert(posts).values([
      { draftId: source.id, accountId: own, network: 'bluesky', text: 'Posted', publishAt: new Date(), status: 'posted' },
      { draftId: source.id, accountId: own, network: 'bluesky', text: 'Canceled', publishAt: new Date(), status: 'canceled' },
    ]).returning();
    await handle.db.insert(postMedia).values([
      { postId: delivered!.id, mediaId: current, position: 0, description: 'Old description' },
      { postId: delivered!.id, mediaId: retained, position: 1, description: 'From last post' },
      { postId: delivered!.id, mediaId: privateFile, position: 2, description: 'Other account file' },
      { postId: canceled!.id, mediaId: canceledOnly, position: 0, description: 'Canceled file' },
    ]);
    expect((await listDraftMedia(handle.db, appUrl, own, source.id)).structuredContent).toMatchObject({ media: [
      { id: current, alt: 'Current description' },
      { id: retained, alt: 'From last post' },
    ] });
    const args = { draftId: draft.id, revision: draft.revision, sourceDraftId: source.id, mediaIds: [retained] };
    expect(await attachDraftMedia(handle.db, appUrl, own, { ...args, mediaIds: [privateFile] })).toMatchObject({ isError: true });
    expect(await attachDraftMedia(handle.db, appUrl, own, { ...args, mediaIds: [canceledOnly] })).toMatchObject({ isError: true });
    const result = await attachDraftMedia(handle.db, appUrl, own, args);
    expect(result.structuredContent).toMatchObject({ revision: draft.revision + 1, media: [{ id: retained, alt: 'From last post' }] });
    expect((await listDraftMedia(handle.db, appUrl, own, source.id)).structuredContent).toMatchObject({ media: [
      { id: current }, { id: retained },
    ] });
  });

  it('appends the selected files with their descriptions and rejects an old revision', async () => {
    const own = await account();
    const draft = await seedDraft(own);
    const source = await seedDraft(own);
    const before = await attachTo(own, draft.id, 'First photo');
    const image = await attachTo(own, source.id, 'Second photo');
    const args = { draftId: draft.id, revision: draft.revision, sourceDraftId: source.id, mediaIds: [image] };
    const result = await attachDraftMedia(handle.db, appUrl, own, args);
    expect(result.structuredContent).toMatchObject({ revision: draft.revision + 1, media: [{ id: before, alt: 'First photo' }, { id: image, alt: 'Second photo' }] });
    expect(await attachDraftMedia(handle.db, appUrl, own, args)).toMatchObject({ isError: true });
    expect(await saveDraft(handle.db, own, source.id, {
      revision: source.revision, media: [{ id: image, description: 'Edited on the source' }],
    })).toMatchObject({ kind: 'saved' });
    expect((await listDraftMedia(handle.db, appUrl, own, draft.id)).structuredContent).toMatchObject({ media: [{ id: before }, { id: image, alt: 'Second photo' }] });
    expect(await saveDraft(handle.db, own, source.id, { revision: source.revision + 1, media: [] })).toMatchObject({ kind: 'saved' });
    expect((await listDraftMedia(handle.db, appUrl, own, source.id)).structuredContent).toMatchObject({ media: [] });
    expect((await listDraftMedia(handle.db, appUrl, own, draft.id)).structuredContent).toMatchObject({ media: [{ id: before }, { id: image, alt: 'Second photo' }] });
    const [words] = await handle.db.select({ text: draftTexts.text }).from(draftTexts).where(eq(draftTexts.draftId, draft.id));
    expect(words?.text).toBe('Keep these words.');
  });

  it('rejects a different account, unselected files and a target with a post', async () => {
    const own = await account();
    const other = await account();
    const draft = await seedDraft(own);
    const foreign = await seedDraft(other);
    const source = await seedDraft(own);
    const unrelated = await seedDraft(own);
    const foreignImage = await attachTo(other, foreign.id, 'Private');
    const notOnSource = await attachTo(own, unrelated.id, 'A photo');
    const goodImage = await attachTo(own, source.id, 'Owned');
    const args = { draftId: draft.id, revision: draft.revision, sourceDraftId: source.id, mediaIds: [goodImage] };
    expect(await attachDraftMedia(handle.db, appUrl, own, { ...args, sourceDraftId: foreign.id, mediaIds: [foreignImage] })).toMatchObject({ isError: true });
    expect(await attachDraftMedia(handle.db, appUrl, own, { ...args, mediaIds: [notOnSource] })).toMatchObject({ isError: true });
    await handle.db.insert(posts).values({ draftId: draft.id, accountId: own, network: 'bluesky', text: 'Already scheduled', publishAt: new Date(), status: 'scheduled' });
    expect(await attachDraftMedia(handle.db, appUrl, own, args)).toMatchObject({ isError: true });
    expect((await listDraftMedia(handle.db, appUrl, own, draft.id)).structuredContent).toMatchObject({ revision: draft.revision, media: [] });
  });
});
