import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedMedia, Draft, DraftVersions, MediaChoice, MediaChoices, Post, SocialNetwork } from '@builtiz/contracts';
import { keepScheduledReview, reviewScheduled, updateWholePost, wholeLeavingOffer, wholePane, type WholePostDeps } from './post-rows';
import { choiceChange, choicesFor, chosenAccountsSaved, createDraftSaver, forgetOpenedDrafts, formattedChange, sameChoices, sameMedia, type KeptText, type SaverDeps } from './draft-saver';

/** A checked image, as the API answers one on a draft. */
const image = (id: string, description = ''): AttachedMedia => ({ id, kind: 'image', url: `/api/media/${id}/file`, description, contentType: 'image/jpeg', width: 40, height: 30, bytes: 1000 });

class Problem extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`);
  }
}

/** A stand-in for the drafts API that keeps drafts in memory and can be told to fail. */
function fakeApi() {
  const drafts = new Map<string, Draft>();
  const calls: string[] = [];
  /** What each save sent. */
  const sent: Array<{ title: string; text: string; versions?: Partial<Record<'bluesky' | 'linkedin', string | null>>; media?: Array<{ id: string; description: string }>; mediaChoices?: Partial<Record<SocialNetwork, MediaChoice | null>>; networkDetails?: Record<string, unknown>; revision: number }> = [];
  let failNext: { status: number; call?: string } | null = null;
  let hold: Promise<void> | null = null;
  let loseAnswer = false;
  const maybeFail = (call: string) => {
    if (failNext !== null && (failNext.call === undefined || failNext.call === call)) {
      const { status } = failNext;
      failNext = null;
      throw new Problem(status);
    }
  };
  const maybeHold = async () => {
    const mine = hold;
    if (!mine) return;
    // Taken by this call: the next call is not held unless the test asks again.
    hold = null;
    await mine;
  };
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 10, 20, 12, 0, clock++)).toISOString();
  return {
    drafts,
    calls,
    sent,
    /** The next call fails. With `call`, the next call of that kind (read, create, save, delete). */
    failNextWith(status: number, call?: string) {
      failNext = { status, ...(call ? { call } : {}) };
    },
    /** The next create reaches the API, but its answer never arrives. */
    loseNextCreateAnswer() {
      loseAnswer = true;
    },
    /** The next call waits until the returned function is called. */
    holdNext() {
      let release!: () => void;
      hold = new Promise((resolve) => (release = resolve));
      return release;
    },
    put(draft: Partial<Draft> & { id: string }) {
      const now = stamp();
      const full: Draft = { title: '', text: '', versions: {}, socialAccountIds: [], revision: 1, createdAt: now, updatedAt: now, posts: [], ...draft };
      drafts.set(full.id, full);
      return full;
    },
    api: {
      async read(id: string) {
        calls.push(`read ${id}`);
        await maybeHold();
        maybeFail('read');
        const draft = drafts.get(id);
        if (!draft) throw new Problem(404);
        return { ...draft };
      },
      async create(input: { id: string; title: string; text: string }) {
        calls.push(`create ${input.id}`);
        await maybeHold();
        maybeFail('create');
        const existing = drafts.get(input.id);
        if (existing) return { draft: { ...existing }, existed: true };
        const now = stamp();
        const draft: Draft = { ...input, versions: {}, socialAccountIds: [], revision: 1, createdAt: now, updatedAt: now, posts: [] };
        drafts.set(input.id, draft);
        if (loseAnswer) {
          loseAnswer = false;
          throw new Problem(502);
        }
        return { draft: { ...draft }, existed: false };
      },
      async save(id: string, change: { title: string; text: string; versions?: Partial<Record<'bluesky' | 'linkedin', string | null>>; media?: Array<{ id: string; description: string }>; mediaChoices?: Partial<Record<SocialNetwork, MediaChoice | null>>; networkDetails?: Record<string, Record<string, unknown> | null>; formatted?: true; formattedVersions?: SocialNetwork[]; revision: number }) {
        calls.push(`save ${id} r${change.revision}`);
        sent.push(change);
        await maybeHold();
        maybeFail('save');
        const draft = drafts.get(id);
        if (!draft) throw new Problem(404);
        if (draft.revision !== change.revision) throw new Problem(409);
        const versions: DraftVersions = { ...draft.versions };
        for (const [network, words] of Object.entries(change.versions ?? {}) as Array<['bluesky' | 'linkedin', string | null]>) {
          if (words === null) delete versions[network];
          else versions[network] = words;
        }
        const media = change.media ? change.media.map((one) => image(one.id, one.description)) : draft.media ?? [];
        const mediaChoices: MediaChoices = { ...(draft.mediaChoices ?? {}) };
        for (const [network, choice] of Object.entries(change.mediaChoices ?? {}) as Array<[SocialNetwork, MediaChoice | null]>) {
          if (choice === null) delete mediaChoices[network];
          else mediaChoices[network] = choice;
        }
        const networkDetails: Record<string, unknown> = { ...(draft.networkDetails ?? {}) };
        for (const [network, details] of Object.entries(change.networkDetails ?? {})) {
          if (details === null) delete networkDetails[network];
          else networkDetails[network] = details;
        }
        // As the API: a flag is only ever added, and a network's goes with its own words.
        const formattedVersions = [...new Set([...(draft.formattedVersions ?? []), ...(change.formattedVersions ?? [])])].filter((network) => typeof versions[network] === 'string');
        const next = { ...draft, title: change.title, text: change.text, versions, media, mediaChoices, networkDetails, formatted: draft.formatted === true || change.formatted === true, formattedVersions, revision: draft.revision + 1, updatedAt: stamp() };
        drafts.set(id, next);
        return { ...next };
      },
      async delete(id: string) {
        calls.push(`delete ${id}`);
        maybeFail('delete');
        if (!drafts.delete(id)) throw new Problem(404);
      },
    },
  };
}

function setup(overrides: Partial<SaverDeps> = {}) {
  const server = fakeApi();
  const kept = new Map<string, KeptText>();
  const key = (k: string | null) => k ?? 'new';
  let nextId = 1;
  const saved: Draft[] = [];
  const createdIds: string[] = [];
  const deps: SaverDeps = {
    api: server.api,
    kept: {
      read: (k) => kept.get(key(k)) ?? null,
      write: (k, value) => void kept.set(key(k), value),
      clear: (k) => void kept.delete(key(k)),
    },
    newId: () => `id-${nextId++}`,
    isNotFound: (problem) => problem instanceof Problem && problem.status === 404,
    isConflict: (problem) => problem instanceof Problem && problem.status === 409,
    storable: (text) => text.replaceAll('\u0000', ''),
    storedLength: (text) => text.length,
    textMax: 50,
    onSaved: (draft) => saved.push(draft),
    onCreated: (id) => createdIds.push(id),
    ...overrides,
  };
  return { saver: createDraftSaver(deps), server, kept, saved, createdIds };
}

/** Lets timers and the promises behind them run. */
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  forgetOpenedDrafts();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a new draft', () => {
  it('is saved after typing stops, once, under an id chosen here', async () => {
    const { saver, server, createdIds } = setup();
    await saver.open(null);
    saver.change({ text: 'Hel' });
    saver.change({ text: 'Hello' });
    expect(saver.snapshot().saveState).toBe('unsaved');
    expect(server.calls).toEqual([]);

    await settle(800);
    expect(server.calls).toEqual(['create id-1']);
    expect(server.drafts.get('id-1')?.text).toBe('Hello');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', exists: true, id: 'id-1' });
    expect(createdIds).toEqual(['id-1']);
  });

  it('is not created while it is empty', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    saver.change({ text: 'x' });
    saver.change({ text: '' });
    await settle(800);
    expect(server.calls).toEqual([]);
    expect(saver.snapshot().saveState).toBe('idle');
  });

  it('sends text typed during a save right after it, and never two saves at once', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    const release = server.holdNext();
    saver.change({ text: 'first' });
    await settle(800);
    saver.change({ text: 'first and second' });
    await settle(800);
    expect(server.calls).toEqual(['create id-1']);

    release();
    await settle();
    expect(server.calls).toEqual(['create id-1', 'save id-1 r1']);
    expect(server.drafts.get('id-1')).toMatchObject({ text: 'first and second', revision: 2 });
    expect(saver.snapshot().saveState).toBe('saved');
  });

  it('keeps the text in the browser until the API has it', async () => {
    const { saver, kept } = setup();
    await saver.open(null);
    saver.change({ text: 'keep me' });
    expect(kept.get('new')).toMatchObject({ text: 'keep me' });
    await settle(800);
    expect(kept.size).toBe(0);
  });

  it('chooses another id when the first one is taken', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    server.failNextWith(409);
    saver.change({ text: 'hi' });
    await settle(800);
    expect(server.calls).toEqual(['create id-1', 'create id-2']);
    expect(saver.snapshot()).toMatchObject({ id: 'id-2', saveState: 'saved' });
  });
});

describe('a first save whose answer never arrived', () => {
  it('is sent again with the same id, so there is still one draft', async () => {
    const { saver, server, kept } = setup();
    kept.set('new', { id: 'lost-1', title: '', text: 'typed before the tab closed', revision: null });
    await saver.open(null);
    expect(saver.snapshot().text).toBe('typed before the tab closed');
    expect(server.calls).toEqual(['create lost-1']);
    expect(server.drafts.size).toBe(1);
  });

  it('never replaces the draft if it was changed since: the person is asked', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'lost-1', text: 'rewritten later, much better', revision: 5 });
    kept.set('new', { id: 'lost-1', title: '', text: 'old text', revision: null });
    await saver.open(null);

    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'old text', other: { text: 'rewritten later, much better' } });
    expect(server.drafts.get('lost-1')).toMatchObject({ text: 'rewritten later, much better', revision: 5 });
    saver.change({ text: 'old text, more' });
    await settle(5_000);
    expect(server.drafts.get('lost-1')?.text).toBe('rewritten later, much better');
  });
});

describe('opening a draft', () => {
  it('shows what the API holds', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', title: 'T', text: 'body' });
    await saver.open('a');
    expect(saver.snapshot()).toMatchObject({ phase: 'ready', title: 'T', text: 'body', saveState: 'saved', exists: true });
  });

  it('says so when the draft does not exist, or could not be read', async () => {
    const missing = setup();
    await missing.saver.open('nope');
    expect(missing.saver.snapshot().phase).toBe('missing');

    const broken = setup();
    broken.server.put({ id: 'a' });
    broken.server.failNextWith(500);
    await broken.saver.open('a');
    expect(broken.saver.snapshot().phase).toBe('load_failed');
  });

  it('brings back text that was never saved, and saves it', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'saved text' });
    kept.set('a', { id: 'a', title: '', text: 'saved text plus more', revision: 1 });
    await saver.open('a');
    expect(server.drafts.get('a')).toMatchObject({ text: 'saved text plus more', revision: 2 });
    expect(kept.size).toBe(0);
  });

  it('asks the person when kept text meets a draft that moved on', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'newer from the phone', revision: 3 });
    kept.set('a', { id: 'a', title: '', text: 'older from this laptop', revision: 1 });
    await saver.open('a');
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'older from this laptop', other: { text: 'newer from the phone' } });
    expect(server.drafts.get('a')?.text).toBe('newer from the phone');
  });

  it('shows kept text when its draft is gone, and can save it as a new draft', async () => {
    const { saver, server, kept } = setup();
    kept.set('gone-1', { id: 'gone-1', title: 'T', text: 'still mine', revision: 2 });
    await saver.open('gone-1');
    expect(saver.snapshot()).toMatchObject({ phase: 'ready', saveState: 'gone', text: 'still mine' });

    await saver.saveAsNew();
    expect(server.drafts.get('id-1')).toMatchObject({ title: 'T', text: 'still mine' });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', id: 'id-1' });
    expect(kept.size).toBe(0);
  });

  it('shows a draft opened before at once, then the fresh copy', async () => {
    const first = setup();
    first.server.put({ id: 'a', text: 'v1' });
    await first.saver.open('a');

    const again = createDraftSaver({ ...setupDepsFrom(first), api: first.server.api });
    first.server.put({ id: 'a', text: 'v2', revision: 2 });
    const opening = again.open('a');
    expect(again.snapshot()).toMatchObject({ phase: 'ready', text: 'v1' });
    await opening;
    expect(again.snapshot()).toMatchObject({ phase: 'ready', text: 'v2', saveState: 'saved' });
  });
});

/** The same collaborators as an earlier setup, for a second saver in the same browser. */
function setupDepsFrom(earlier: ReturnType<typeof setup>): SaverDeps {
  const key = (k: string | null) => k ?? 'new';
  return {
    api: earlier.server.api,
    kept: {
      read: (k) => earlier.kept.get(key(k)) ?? null,
      write: (k, value) => void earlier.kept.set(key(k), value),
      clear: (k) => void earlier.kept.delete(key(k)),
    },
    newId: () => 'id-x',
    isNotFound: (problem) => problem instanceof Problem && problem.status === 404,
    isConflict: (problem) => problem instanceof Problem && problem.status === 409,
    storable: (text) => text,
    storedLength: (text) => text.length,
    textMax: 50,
  };
}

describe('a save refused because the draft was changed elsewhere', () => {
  async function changedElsewhere() {
    const made = setup();
    made.server.put({ id: 'a', text: 'v1' });
    await made.saver.open('a');
    made.server.put({ id: 'a', text: 'theirs', revision: 2 });
    made.saver.change({ text: 'mine' });
    await settle(800);
    return made;
  }

  it('stops saving, keeps both texts, and shows the other one', async () => {
    const { saver, server } = await changedElsewhere();
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'mine', other: { text: 'theirs' } });
    saver.change({ text: 'mine, still typing' });
    await settle(60_000);
    expect(server.drafts.get('a')?.text).toBe('theirs');
  });

  it('"mine" saves this text on top of the newer one', async () => {
    const { saver, server } = await changedElsewhere();
    await saver.settle('mine');
    expect(server.drafts.get('a')).toMatchObject({ text: 'mine', revision: 3 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', other: null });
  });

  it('"theirs" takes the other text and changes nothing in the API', async () => {
    const { saver, server, kept } = await changedElsewhere();
    const before = saver.snapshot().textReplacements;
    await saver.settle('theirs');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', text: 'theirs', other: null });
    expect(saver.snapshot().textReplacements).toBeGreaterThan(before);
    expect(server.drafts.get('a')).toMatchObject({ text: 'theirs', revision: 2 });
    expect(kept.size).toBe(0);
  });
});

describe('a save that fails', () => {
  it('keeps the text, says so, and tries again by itself', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.failNextWith(500);
    saver.change({ text: 'v2' });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('failed');
    expect(kept.get('a')).toMatchObject({ text: 'v2' });

    await settle(2_000);
    expect(server.drafts.get('a')).toMatchObject({ text: 'v2', revision: 2 });
    expect(saver.snapshot().saveState).toBe('saved');
    expect(kept.size).toBe(0);
  });

  it('leaving the composer during a reconnect waits for the new revision without saving twice', async () => {
    const { saver, server } = setup({ retryAfterMs: [2_000] });
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.failNextWith(500);
    saver.change({ text: 'v2' });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('failed');

    const release = server.holdNext();
    const reconnect = saver.flush();
    // The offer on leaving reads the revision after its own flush, even if the save is already under way.
    const leaving = saver.flush().then(() => saver.snapshot());
    await settle();
    expect(saver.snapshot().saveState).toBe('saving');
    release();
    await reconnect;
    expect(await leaving).toMatchObject({ saveState: 'saved', revision: 2, text: 'v2' });
    await settle(2_000);
    expect(server.sent).toHaveLength(2); // The failed save and its one retry.
  });

  it('stops trying after a few times and waits for the person', async () => {
    const { saver, server } = setup({ retryAfterMs: [100, 100] });
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    const realSave = server.api.save;
    let tries = 0;
    server.api.save = async () => {
      tries += 1;
      throw new Problem(500);
    };
    saver.change({ text: 'v2' });
    await settle(800 + 100 + 100 + 10_000);
    expect(tries).toBe(3);
    expect(saver.snapshot().saveState).toBe('failed');

    server.api.save = realSave;
    await saver.flush();
    expect(saver.snapshot().saveState).toBe('saved');
    expect(server.drafts.get('a')?.text).toBe('v2');
  });

  it('shows the draft as gone when it was deleted somewhere else, and keeps the text', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.drafts.delete('a');
    saver.change({ text: 'v2' });
    await settle(800);
    expect(saver.snapshot()).toMatchObject({ saveState: 'gone', text: 'v2' });
    expect(kept.get('a')).toMatchObject({ text: 'v2' });
  });
});

describe('limits and odd characters', () => {
  it('does not send a text over the limit, and saves again once it fits', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    saver.change({ text: 'x'.repeat(51) });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('too_long');
    expect(server.drafts.get('a')?.text).toBe('v1');

    saver.change({ text: 'x'.repeat(50) });
    await settle(800);
    expect(server.drafts.get('a')?.text).toBe('x'.repeat(50));
  });

  it('does not save twice when the API holds a repaired copy of the text', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    saver.change({ text: 'a\u0000b' });
    await settle(800);
    await settle(5_000);
    expect(server.calls.filter((call) => call.startsWith('save'))).toHaveLength(1);
    expect(server.drafts.get('a')?.text).toBe('ab');
    expect(saver.snapshot().saveState).toBe('saved');
  });
});

describe('deleting', () => {
  it('sends what was typed first, so Undo brings back the newest text, then forgets every kept copy', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    saver.change({ text: 'v2, typed a moment before delete' });
    expect(await saver.delete()).toBe(true);
    expect(server.calls.slice(-2)).toEqual(['save a r1', 'delete a']);
    expect(kept.size).toBe(0);

    await settle(5_000);
    expect(server.calls.filter((call) => call.startsWith('save'))).toHaveLength(1);
  });

  it('waits for a save that is running before it deletes', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    const release = server.holdNext();
    saver.change({ text: 'v2' });
    await settle(800);
    const deleting = saver.delete();
    await settle();
    expect(server.calls).not.toContain('delete a');
    release();
    expect(await deleting).toBe(true);
    expect(server.calls.slice(-2)).toEqual(['save a r1', 'delete a']);
  });

  it('forgets the kept copy of a first save, too', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    kept.set('new', { id: 'a', title: '', text: 'v1', revision: null });
    await saver.open('a');
    kept.set('new', { id: 'a', title: '', text: 'left behind', revision: null });
    expect(await saver.delete()).toBe(true);
    expect(kept.size).toBe(0);
  });

  it('carries on saving when the delete fails', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.failNextWith(500, 'delete');
    expect(await saver.delete()).toBe(false);
    saver.change({ text: 'v2' });
    await settle(800);
    expect(server.drafts.get('a')).toMatchObject({ text: 'v2', revision: 2 });
  });
});

describe('answers that arrive late or not at all', () => {
  it('a first save whose answer is lost is not mistaken for a change made somewhere else', async () => {
    const { saver, server, kept } = setup();
    await saver.open(null);
    server.loseNextCreateAnswer();
    saver.change({ text: 'first words' });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('failed');
    // The id is kept with the text, so a reload would send the same request again.
    expect(kept.get('new')).toMatchObject({ id: 'id-1', text: 'first words' });

    saver.change({ text: 'first words, and more' });
    await settle(800);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', other: null });
    expect(server.drafts.size).toBe(1);
    expect(server.drafts.get('id-1')).toMatchObject({ text: 'first words, and more', revision: 2 });
  });

  it('keeps the newest text in the browser while an older save is still running', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    const release = server.holdNext();
    saver.change({ text: 'v2' });
    await settle(800);
    saver.change({ text: 'v3, typed during the save' });
    release();
    // The first save is done, the second has not answered: v3 must still be kept.
    const second = server.holdNext();
    await settle();
    expect(kept.get('a')).toMatchObject({ text: 'v3, typed during the save' });
    second();
    await settle();
    expect(kept.size).toBe(0);
    expect(server.drafts.get('a')?.text).toBe('v3, typed during the save');
  });

  it('a slow fresh copy never replaces text typed and saved meanwhile', async () => {
    const first = setup();
    first.server.put({ id: 'a', text: 'v1' });
    await first.saver.open('a');

    const again = createDraftSaver({ ...setupDepsFrom(first), saveAfterMs: 10 });
    const releaseRead = first.server.holdNext();
    const opening = again.open('a');
    expect(again.snapshot().text).toBe('v1');
    again.change({ text: 'v1 and a new sentence' });
    await settle(10);
    // The save could not start: the held read came first. Let the read finish, then the save.
    releaseRead();
    await opening;
    await settle(10);

    expect(again.snapshot()).toMatchObject({ text: 'v1 and a new sentence', saveState: 'saved' });
    expect(first.server.drafts.get('a')).toMatchObject({ text: 'v1 and a new sentence', revision: 2 });
  });

  it('opening the same draft twice in a row (as React does in development) still reads it once and shows it', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    const first = saver.open('a');
    const second = saver.open('a');
    await Promise.all([first, second]);
    expect(saver.snapshot()).toMatchObject({ phase: 'ready', text: 'v1' });
    expect(server.calls.filter((call) => call === 'read a')).toHaveLength(1);
  });

  it('typing again after failed tries starts the tries over', async () => {
    const { saver, server } = setup({ retryAfterMs: [100] });
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    const realSave = server.api.save;
    let tries = 0;
    server.api.save = async () => {
      tries += 1;
      throw new Problem(500);
    };
    saver.change({ text: 'v2' });
    await settle(800 + 100 + 5_000);
    expect(tries).toBe(2);
    saver.change({ text: 'v3' });
    await settle(800 + 100 + 5_000);
    expect(tries).toBe(4);
    server.api.save = realSave;
  });

  it('says so when the newer text cannot be read for the stale choice, and the choice works later', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.put({ id: 'a', text: 'theirs', revision: 2 });
    saver.change({ text: 'mine' });
    await settle(800);
    server.failNextWith(500, 'read');
    await saver.settle('mine');
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', settleFailed: true });
    await saver.settle('mine');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', settleFailed: false });
    expect(server.drafts.get('a')?.text).toBe('mine');
  });

  it('gives up choosing new ids after a few are taken', async () => {
    const { saver, server } = setup({ retryAfterMs: [] });
    await saver.open(null);
    server.api.create = async (input) => {
      server.calls.push(`create ${input.id}`);
      throw new Problem(409);
    };
    saver.change({ text: 'hi' });
    await settle(800);
    expect(server.calls).toEqual(['create id-1', 'create id-2', 'create id-3']);
  });

  it('a new draft emptied again leaves nothing kept', async () => {
    const { saver, kept } = setup();
    await saver.open(null);
    saver.change({ text: 'x' });
    saver.change({ text: '' });
    expect(kept.size).toBe(0);
  });
});

describe('kept text at the edges', () => {
  it('asks nothing when the API already holds exactly the text being saved', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    // The same text got there first: from a screen just left, or a save whose answer was lost.
    server.put({ id: 'a', text: 'the same words', revision: 2 });
    saver.change({ text: 'the same words' });
    await settle(800);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', other: null });
    expect(kept.size).toBe(0);

    saver.change({ text: 'the same words, and more' });
    await settle(800);
    expect(server.drafts.get('a')).toMatchObject({ text: 'the same words, and more', revision: 3 });
  });

  it('keeps the save a kept text was typed on, also when its draft is gone for now', async () => {
    const { saver, server, kept } = setup();
    kept.set('a', { id: 'a', title: '', text: 'typed on top of save 2', revision: 2 });
    await saver.open('a');
    expect(saver.snapshot().saveState).toBe('gone');
    expect(kept.get('a')).toMatchObject({ revision: 2 });

    // The draft comes back (an Undo somewhere else) and has moved on. The kept text must not replace it silently.
    server.put({ id: 'a', text: 'edited after it came back', revision: 4 });
    const later = createDraftSaver(setupDepsFrom({ server, kept } as ReturnType<typeof setup>));
    await later.open('a');
    expect(later.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'typed on top of save 2' });
    expect(server.drafts.get('a')?.text).toBe('edited after it came back');
  });

  it('asks the person when nothing says which save a kept text was typed on', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'what the API holds', revision: 3 });
    kept.set('a', { id: 'a', title: '', text: 'kept, origin not known', revision: null });
    await saver.open('a');
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'kept, origin not known', other: { text: 'what the API holds' } });
    await settle(5_000);
    expect(server.drafts.get('a')?.text).toBe('what the API holds');
  });

  it('a delete keeps text the API never took, so Undo and opening the draft bring it back', async () => {
    const { saver, server, kept } = setup({ retryAfterMs: [] });
    const original = server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    const realSave = server.api.save;
    server.api.save = async () => {
      throw new Problem(500);
    };
    saver.change({ text: 'v2, never reached the API' });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('failed');

    expect(await saver.delete()).toBe(true);
    expect(server.drafts.has('a')).toBe(false);
    expect(kept.get('a')).toMatchObject({ text: 'v2, never reached the API', revision: 1 });

    // Undo, then open the draft again.
    server.api.save = realSave;
    server.put(original);
    forgetOpenedDrafts();
    const later = createDraftSaver(setupDepsFrom({ server, kept } as ReturnType<typeof setup>));
    await later.open('a');
    expect(server.drafts.get('a')).toMatchObject({ text: 'v2, never reached the API', revision: 2 });
    expect(kept.size).toBe(0);
  });
});

describe('what a saver shows before anything is read', () => {
  it('an existing draft starts as loading, never as a blank draft', () => {
    const made = setup();
    const saver = createDraftSaver(setupDepsFrom(made), 'a');
    expect(saver.snapshot()).toMatchObject({ phase: 'loading', id: 'a', exists: true, text: '' });
  });

  it('a draft opened before starts with its text, and a new draft starts blank and ready', async () => {
    const made = setup();
    made.server.put({ id: 'a', title: 'T', text: 'seen before' });
    await made.saver.open('a');
    const again = createDraftSaver(setupDepsFrom(made), 'a');
    expect(again.snapshot()).toMatchObject({ phase: 'ready', title: 'T', text: 'seen before', saveState: 'saved' });
    expect(createDraftSaver(setupDepsFrom(made)).snapshot()).toMatchObject({ phase: 'ready', text: '', exists: false });
  });

  it('a draft with kept text starts as loading even if it was opened before', async () => {
    const made = setup();
    made.server.put({ id: 'a', text: 'seen before' });
    await made.saver.open('a');
    made.kept.set('a', { id: 'a', title: '', text: 'typed, not saved', revision: 1 });
    expect(createDraftSaver(setupDepsFrom(made), 'a').snapshot().phase).toBe('loading');
  });
});

describe('a first save picked up again after a reload', () => {
  it('carries on from a draft that is still at its first save, with no notice', async () => {
    const { saver, server, kept } = setup();
    // Before the reload: "Hello" reached the API, its answer was lost, and " world" was typed.
    server.put({ id: 'lost-1', text: 'Hello', revision: 1 });
    kept.set('new', { id: 'lost-1', title: '', text: 'Hello world', revision: null });
    await saver.open(null);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', text: 'Hello world', other: null });
    expect(server.drafts.get('lost-1')).toMatchObject({ text: 'Hello world', revision: 2 });
    expect(server.drafts.size).toBe(1);
  });

  it('still asks when that draft was saved again since', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'lost-1', text: 'Hello, edited on the phone', revision: 2 });
    kept.set('new', { id: 'lost-1', title: '', text: 'Hello world', revision: null });
    await saver.open(null);
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', text: 'Hello world' });
    expect(server.drafts.get('lost-1')?.text).toBe('Hello, edited on the phone');
  });
});

describe('what lists are told', () => {
  it('each save reports the saved draft once', async () => {
    const { saver, saved } = setup();
    await saver.open(null);
    saver.change({ title: 'T', text: 'one' });
    await settle(800);
    saver.change({ text: 'two' });
    await settle(800);
    expect(saved.map((draft) => [draft.id, draft.text, draft.revision])).toEqual([
      ['id-1', 'one', 1],
      ['id-1', 'two', 2],
    ]);
  });
});

describe("a network's own words (a version) are the person's words", () => {
  it('a version typed is saved after the pause, with the same revision as the shared words', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    saver.change({ versions: { bluesky: 'short for Bluesky' } });
    expect(saver.snapshot()).toMatchObject({ saveState: 'unsaved', versions: { bluesky: 'short for Bluesky' } });
    expect(kept.get('a')).toMatchObject({ versions: { bluesky: 'short for Bluesky' }, revision: 1 });
    expect(server.calls).toEqual(['read a']);

    await settle(800);
    expect(server.sent).toEqual([{ title: '', text: 'shared', versions: { bluesky: 'short for Bluesky' }, revision: 1 }]);
    expect(server.drafts.get('a')).toMatchObject({ versions: { bluesky: 'short for Bluesky' }, revision: 2 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', revision: 2 });
    expect(kept.size).toBe(0);
  });

  it('a save that changes no version sends no versions', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', versions: { bluesky: 'b' } });
    await saver.open('a');
    saver.change({ text: 'shared, more' });
    await settle(800);
    expect(server.sent).toEqual([{ title: '', text: 'shared, more', revision: 1 }]);
    expect(server.drafts.get('a')?.versions).toEqual({ bluesky: 'b' });
  });

  it('Undo of "Use the shared words again" sends the version back, after the removal was saved or before', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', versions: { bluesky: 'mine' } });
    await saver.open('a');
    saver.change({ versions: {} });
    await settle(800);
    expect(server.drafts.get('a')?.versions).toEqual({});
    saver.change({ versions: { bluesky: 'mine' } });
    await settle(800);
    expect(server.drafts.get('a')?.versions).toEqual({ bluesky: 'mine' });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', versions: { bluesky: 'mine' } });

    // Undo before the removal's save went out: nothing to send, the version was never taken away at the API.
    saver.change({ versions: {} });
    saver.change({ versions: { bluesky: 'mine' } });
    await settle(800);
    expect(server.drafts.get('a')?.versions).toEqual({ bluesky: 'mine' });
  });

  it('a version taken away is sent once as null, so the network posts the shared words again', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', versions: { bluesky: 'b', linkedin: 'l' } });
    await saver.open('a');
    saver.change({ versions: { linkedin: 'l' } });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', versions: { bluesky: null }, revision: 1 });
    expect(server.drafts.get('a')?.versions).toEqual({ linkedin: 'l' });

    saver.change({ text: 'shared again' });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared again', revision: 2 });
  });

  it('a new draft with a version is made with its shared words, then its version is saved', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    saver.change({ text: 'hello', versions: { linkedin: 'hello, LinkedIn' } });
    await settle(800);
    expect(server.calls).toEqual(['create id-1', 'save id-1 r1']);
    expect(server.drafts.get('id-1')).toMatchObject({ text: 'hello', versions: { linkedin: 'hello, LinkedIn' }, revision: 2 });
    expect(saver.snapshot().saveState).toBe('saved');
  });

  it('a version over what Builtiz stores is not sent', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    saver.change({ versions: { bluesky: 'x'.repeat(51) } });
    expect(saver.snapshot().saveState).toBe('too_long');
    await settle(5_000);
    expect(server.sent).toEqual([]);
  });

  it('opening a draft shows its versions, and a draft opened before shows them at once', async () => {
    const made = setup();
    made.server.put({ id: 'a', text: 'shared', versions: { bluesky: 'b' } });
    await made.saver.open('a');
    expect(made.saver.snapshot().versions).toEqual({ bluesky: 'b' });
    expect(createDraftSaver(setupDepsFrom(made), 'a').snapshot().versions).toEqual({ bluesky: 'b' });
  });

  it('kept text with a version is brought back and saved; kept text from before versions reads as none', async () => {
    const withVersion = setup();
    withVersion.server.put({ id: 'a', text: 'shared' });
    withVersion.kept.set('a', { id: 'a', title: '', text: 'shared', versions: { bluesky: 'typed, never saved' }, revision: 1 });
    await withVersion.saver.open('a');
    expect(withVersion.server.drafts.get('a')).toMatchObject({ versions: { bluesky: 'typed, never saved' }, revision: 2 });

    const older = setup();
    older.server.put({ id: 'b', text: 'shared', versions: { bluesky: 'saved version' } });
    older.kept.set('b', { id: 'b', title: '', text: 'shared, typed', revision: 1 });
    await older.saver.open('b');
    // Kept before versions existed: it says nothing about them, so the saved version stays.
    expect(older.server.drafts.get('b')).toMatchObject({ text: 'shared, typed', versions: { bluesky: 'saved version' } });
  });

  it('the choice after a save refused shows the other side’s versions, and "theirs" takes them', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.put({ id: 'a', text: 'v1', versions: { bluesky: 'theirs on Bluesky' }, revision: 2 });
    saver.change({ versions: { bluesky: 'mine on Bluesky' } });
    await settle(800);
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', versions: { bluesky: 'mine on Bluesky' }, other: { text: 'v1', versions: { bluesky: 'theirs on Bluesky' } } });

    await saver.settle('theirs');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', versions: { bluesky: 'theirs on Bluesky' }, other: null });
  });

  it('"mine" keeps this side’s versions with its words', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1', versions: { linkedin: 'old' } });
    await saver.open('a');
    server.put({ id: 'a', text: 'theirs', versions: { linkedin: 'old', bluesky: 'theirs' }, revision: 2 });
    saver.change({ versions: {} });
    await settle(800);
    await saver.settle('mine');
    expect(server.drafts.get('a')).toMatchObject({ text: 'v1', versions: {}, revision: 3 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', versions: {} });
  });

  it('asks the person when the API holds the same words but other versions', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    server.put({ id: 'a', text: 'same words', versions: { bluesky: 'theirs' }, revision: 2 });
    saver.change({ text: 'same words' });
    await settle(800);
    expect(saver.snapshot()).toMatchObject({ saveState: 'changed_elsewhere', other: { versions: { bluesky: 'theirs' } } });

    // With the same versions too, nothing differs and nothing is asked.
    const quiet = setup();
    quiet.server.put({ id: 'b', text: 'v1' });
    await quiet.saver.open('b');
    quiet.server.put({ id: 'b', text: 'same', versions: { bluesky: 'same b' }, revision: 2 });
    quiet.saver.change({ text: 'same', versions: { bluesky: 'same b' } });
    await settle(800);
    expect(quiet.saver.snapshot()).toMatchObject({ saveState: 'saved', other: null });
  });
});

/** A post of a draft, on a social account (or the test network with `account: null`). */
function postOf(id: string, account: string | null, more: Partial<Post> = {}): Post {
  return {
    id,
    draftId: 'a',
    title: '',
    text: 'words',
    state: 'scheduled',
    publishAt: '2026-11-25T10:00:00.000Z',
    postedAt: null,
    network: account ? 'bluesky' : 'test',
    socialAccount: account ? { id: account, network: 'bluesky', handle: `${account}.bsky.social`, name: '', state: 'connected' } : null,
    url: null,
    problem: null,
    changed: false,
    scheduledBy: null,
    ...more,
  };
}

describe("a draft's posts, kept by id", () => {
  it('recovers a lost save without approving a move that arrived with the recovered revision', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('p1', 'first')] });
    await saver.open('a');
    saver.change({ text: 'Only for the first account' });
    const save = server.api.save;
    server.api.save = async (...args) => {
      await save(...args);
      throw new Problem(502);
    };
    await saver.flush();
    server.api.save = save;
    expect(saver.snapshot().saveState).toBe('failed');
    const saved = server.drafts.get('a')!;
    server.put({ ...saved, revision: saved.revision + 1, posts: [postOf('p1', 'second')] });
    const shown = reviewScheduled('a', saver.snapshot().posts);
    const review = keepScheduledReview(null, shown, true);
    const updateDraft = vi.fn();
    const deps: WholePostDeps = {
      api: { updateDraft, updateAndMoveDraft: vi.fn(), cancelDraft: vi.fn(), restore: vi.fn(), changeTime: vi.fn() },
      now: Date.now,
      sentenceOf: (_, fallback) => fallback,
    };
    expect(await updateWholePost(deps, saver, review)).toMatchObject({ ok: false });
    expect(saver.snapshot()).toMatchObject({ revision: 3, saveState: 'saved', text: 'Only for the first account', posts: [postOf('p1', 'second')] });
    const refreshed = reviewScheduled('a', saver.snapshot().posts);
    const stillShown = keepScheduledReview(review, refreshed, true);
    expect(await updateWholePost(deps, saver, stillShown)).toMatchObject({ ok: false });
    expect(wholeLeavingOffer(saver.snapshot(), null, Date.now(), stillShown)).toEqual(expect.stringContaining('accounts'));
    expect(updateDraft).not.toHaveBeenCalled();
    expect(keepScheduledReview(null, refreshed, true)).toBe(refreshed);
    expect(keepScheduledReview(review, refreshed, false)).toBe(refreshed);
    const otherDraft = reviewScheduled('b', saver.snapshot().posts);
    expect(keepScheduledReview(review, otherDraft, true)).toBe(otherDraft);
  });

  it('requires review when another tab schedules a draft that was open without any scheduled copies', async () => {
    const { saver, server } = setup();
    const draft = server.put({ id: 'a', text: 'words' });
    await saver.open(draft.id);
    const shown = reviewScheduled(draft.id, saver.snapshot().posts);
    saver.change({ text: 'Words edited before reviewing the account' });

    // Scheduling copies the earlier words without changing the draft revision.
    const scheduled = postOf('p1', 'other');
    server.put({ ...draft, posts: [scheduled] });
    await saver.flush();
    const saved = saver.snapshot();
    expect(saved).toMatchObject({ revision: 2, saveState: 'saved', posts: [scheduled] });
    const refreshed = reviewScheduled(saved.id, saved.posts);
    const review = keepScheduledReview(shown, refreshed, wholePane(saved).changed);
    const updateDraft = vi.fn().mockResolvedValue({ updated: [scheduled], kept: [] });
    const deps: WholePostDeps = {
      api: { updateDraft, updateAndMoveDraft: vi.fn(), cancelDraft: vi.fn(), restore: vi.fn(), changeTime: vi.fn() },
      now: Date.now,
      sentenceOf: (_, fallback) => fallback,
    };

    expect(await updateWholePost(deps, saver, review)).toMatchObject({ ok: false, message: expect.stringContaining('accounts') });
    expect(wholeLeavingOffer(saved, null, Date.now(), review)).toEqual(expect.stringContaining('accounts'));
    expect(updateDraft).not.toHaveBeenCalled();
  });

  it('shows every live post the API answers, oldest first', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('p1', 'sky'), postOf('p2', 'other')] });
    await saver.open('a');
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['p1', 'p2']);
  });

  it('a post that changed replaces the one with its id, and no other', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('p1', 'sky'), postOf('p2', 'other')] });
    await saver.open('a');
    saver.upsertPost(postOf('p2', 'other', { state: 'posted' }));
    expect(saver.snapshot().posts.map((post) => [post.id, post.state])).toEqual([
      ['p1', 'scheduled'],
      ['p2', 'posted'],
    ]);
  });

  it('a new post on the same account replaces the one it took over from; on another account it is added', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('p1', 'sky', { state: 'failed' })] });
    await saver.open('a');
    saver.upsertPost(postOf('p3', 'sky'));
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['p3']);
    saver.upsertPost(postOf('p4', 'other'));
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['p3', 'p4']);
    // Two posts on the test network take the same place.
    saver.setPosts([postOf('t1', null)]);
    saver.upsertPost(postOf('t2', null));
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['t2']);
  });

  it('a late answer about post A never replaces post B on another account', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('A', 'sky'), postOf('B', 'other')] });
    await saver.open('a');
    saver.upsertPost(postOf('A', 'sky', { state: 'posted' }));
    expect(saver.snapshot().posts.map((post) => [post.id, post.state])).toEqual([
      ['A', 'posted'],
      ['B', 'scheduled'],
    ]);
  });

  it('a draft moved to drafts and scheduled again never shows the earlier post as its post, also when opened again', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('A', 'sky')] });
    await saver.open('a');
    // Moved to drafts, then scheduled again on the same account: a new post, B.
    saver.removePosts(['A']);
    expect(saver.snapshot().posts).toEqual([]);
    saver.setPosts([postOf('B', 'sky')]);
    // A watcher's answer about A arrives late: A is older than B, so it is not shown.
    saver.upsertPost(postOf('A', 'sky', { state: 'scheduled' }));
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['B']);

    // Opened again (from the copy kept in this tab), before and after the fresh read.
    server.put({ id: 'a', text: 'words', posts: [postOf('B', 'sky')] });
    const again = createDraftSaver(setupDepsFrom({ server, kept: new Map() } as unknown as ReturnType<typeof setup>), 'a');
    expect(again.snapshot().posts.map((post) => post.id)).toEqual(['B']);
    await again.open('a');
    expect(again.snapshot().posts.map((post) => post.id)).toEqual(['B']);
    again.upsertPost(postOf('A', 'sky'));
    expect(again.snapshot().posts.map((post) => post.id)).toEqual(['B']);
  });

  it("Undo of Move to drafts brings the same post back", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words', posts: [postOf('A', 'sky')] });
    await saver.open('a');
    saver.removePosts(['A']);
    server.put({ id: 'a', text: 'words' });
    saver.change({ text: 'words, edited' });
    await settle(800);
    saver.upsertPost(postOf('A', 'sky'));
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['A']);
  });

  it("a save's answer brings the draft's posts as the API holds them", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'words' });
    await saver.open('a');
    server.put({ id: 'a', text: 'words', posts: [postOf('p1', 'sky')] });
    saver.change({ text: 'words!' });
    await settle(800);
    expect(saver.snapshot().posts.map((post) => post.id)).toEqual(['p1']);
  });
});

describe("a draft's chosen social accounts", () => {
  it('are null for a new draft, then what the API holds once it has it', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    expect(saver.snapshot().socialAccountIds).toBeNull();
    server.put({ id: 'd2', text: 'Hi', socialAccountIds: ['a', 'b'] });
    await saver.open('d2');
    expect(saver.snapshot().socialAccountIds).toEqual(['a', 'b']);
  });

  it('come with the first save of a new draft', async () => {
    const { saver } = setup();
    await saver.open(null);
    saver.change({ text: 'Hello' });
    await settle(800);
    expect(saver.snapshot().socialAccountIds).toEqual([]);
  });
});

describe('a draft opened again from what this tab remembers', () => {
  it('starts with the set of social accounts saved since it was read', async () => {
    const first = setup();
    first.server.put({ id: 'd3', text: 'Hi', socialAccountIds: [] });
    await first.saver.open('d3');
    chosenAccountsSaved('d3', ['a', 'b']);
    const again = createDraftSaver({ api: first.server.api, kept: { read: () => null, write: () => undefined, clear: () => undefined }, newId: () => 'x', isNotFound: () => false, isConflict: () => false, storable: (t) => t, storedLength: (t) => t.length, textMax: 50 }, 'd3');
    expect(again.snapshot().socialAccountIds).toEqual(['a', 'b']);
  });
});

describe("a draft's images are part of what posts", () => {
  it('an image added is kept in the browser, saved after the pause as the whole list, and judged saved', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    saver.change({ media: [image('m1')] });
    expect(saver.snapshot()).toMatchObject({ saveState: 'unsaved', media: [{ id: 'm1' }] });
    expect(kept.get('a')).toMatchObject({ media: [{ id: 'm1' }], revision: 1 });
    await settle(800);
    expect(server.sent).toEqual([{ title: '', text: 'shared', media: [{ id: 'm1', description: '' }], revision: 1 }]);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', revision: 2, media: [{ id: 'm1' }] });
    expect(kept.size).toBe(0);
  });

  it('a save that changes no image sends no images, and a description or a new order sends them all', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1'), image('m2')] });
    await saver.open('a');
    saver.change({ text: 'shared, more' });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared, more', revision: 1 });
    saver.change({ media: [image('m1', 'A chart'), image('m2')] });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared, more', media: [{ id: 'm1', description: 'A chart' }, { id: 'm2', description: '' }], revision: 2 });
    saver.change({ media: [image('m2'), image('m1', 'A chart')] });
    await settle(800);
    expect(server.sent.at(-1)?.media?.map((one) => one.id)).toEqual(['m2', 'm1']);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', revision: 4 });
  });

  it('a new draft with an image and no words is made first, then takes its image', async () => {
    const { saver, server } = setup();
    saver.change({ media: [image('m1')] });
    await settle(800);
    expect(server.calls).toEqual(['create id-1', 'save id-1 r1']);
    expect(server.drafts.get('id-1')).toMatchObject({ text: '', media: [{ id: 'm1' }], revision: 2 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', exists: true });
  });

  it("a network's choice is sent alone when it changes, and as null when it goes back to the first images", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1'), image('m2')] });
    await saver.open('a');
    saver.change({ mediaChoices: { x: { mode: 'none' }, bluesky: { mode: 'chosen', mediaIds: ['m2'] } } });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', mediaChoices: { x: { mode: 'none' }, bluesky: { mode: 'chosen', mediaIds: ['m2'] } }, revision: 1 });
    saver.change({ mediaChoices: { bluesky: { mode: 'chosen', mediaIds: ['m2'] } } });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', mediaChoices: { x: null }, revision: 2 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', mediaChoices: { bluesky: { mode: 'chosen', mediaIds: ['m2'] } } });
  });

  it("YouTube's details alone are a change: a title typed is saved, and only the details are sent", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    saver.change({ networkDetails: { youtube: { videoTitle: 'Week 12' } } });
    expect(saver.snapshot().saveState).not.toBe('saved');
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', networkDetails: { youtube: { videoTitle: 'Week 12' } }, revision: 1 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', networkDetails: { youtube: { videoTitle: 'Week 12' } } });
    saver.change({ networkDetails: {} });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', networkDetails: { youtube: null }, revision: 2 });
  });

  it('a YouTube title is sent as the API stores it, so a pasted NUL never stops the words from saving', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    saver.change({ networkDetails: { youtube: { videoTitle: 'Week\u000012' } } });
    await settle(800);
    expect(server.sent.at(-1)).toMatchObject({ networkDetails: { youtube: { videoTitle: 'Week12' } } });
    saver.change({ text: 'shared, changed' });
    await settle(800);
    expect(server.drafts.get('a')!.text).toBe('shared, changed');
    expect(saver.snapshot().saveState).toBe('saved');
  });

  it("a new draft with only YouTube's details is unsaved, and is created", async () => {
    const { saver, server } = setup();
    await saver.open(null);
    saver.change({ networkDetails: { youtube: { madeForKids: false } } });
    expect(saver.snapshot().saveState).toBe('unsaved');
    await settle(800);
    // Made with its words first, then its details, as with images and versions.
    expect(server.calls).toEqual(['create id-1', 'save id-1 r1']);
    expect(server.drafts.get('id-1')!.networkDetails).toEqual({ youtube: { madeForKids: false } });
  });

  it("a save's answer arriving while the YouTube title is typed keeps what was typed", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared' });
    await saver.open('a');
    const release = server.holdNext();
    saver.change({ networkDetails: { youtube: { videoTitle: 'Week' } } });
    await settle(800);
    saver.change({ networkDetails: { youtube: { videoTitle: 'Week 12' } } });
    release();
    await settle(800);
    expect(saver.snapshot().networkDetails).toEqual({ youtube: { videoTitle: 'Week 12' } });
    expect(server.drafts.get('a')!.networkDetails).toEqual({ youtube: { videoTitle: 'Week 12' } });
    expect(saver.snapshot().saveState).toBe('saved');
  });

  it('removing an image unticks it, and a network with no tick left takes the first images again', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1'), image('m2')], mediaChoices: { bluesky: { mode: 'chosen', mediaIds: ['m2'] }, x: { mode: 'none' } } });
    await saver.open('a');
    saver.change({ media: [image('m1')] });
    expect(saver.snapshot().mediaChoices).toEqual({ x: { mode: 'none' } });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', media: [{ id: 'm1', description: '' }], mediaChoices: { bluesky: null }, revision: 1 });
    expect(saver.snapshot().saveState).toBe('saved');
  });

  it('images typed on top of an older save are judged by the API, and kept images differ from the draft read', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1')], revision: 3 });
    kept.set('a', { id: 'a', title: '', text: 'shared', versions: {}, media: [image('m1', 'Described offline')], mediaChoices: {}, revision: 3 });
    await saver.open('a');
    expect(server.sent).toEqual([{ title: '', text: 'shared', media: [{ id: 'm1', description: 'Described offline' }], revision: 3 }]);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', media: [{ description: 'Described offline' }] });
  });

  it('text kept before images existed says nothing about them: the saved images stay', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1')], revision: 3 });
    kept.set('a', { id: 'a', title: '', text: 'typed offline', revision: 3 });
    await saver.open('a');
    expect(server.sent).toEqual([{ title: '', text: 'typed offline', revision: 3 }]);
    expect(saver.snapshot().media.map((one) => one.id)).toEqual(['m1']);
  });

  it('a draft saved elsewhere with other images is not replaced silently', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', media: [image('m1')] });
    await saver.open('a');
    server.put({ id: 'a', text: 'shared', media: [image('m9')], revision: 2 });
    saver.change({ media: [image('m1'), image('m2')] });
    await settle(800);
    expect(saver.snapshot().saveState).toBe('changed_elsewhere');
    expect(saver.snapshot().media.map((one) => one.id)).toEqual(['m1', 'm2']);
    await saver.settle('theirs');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', media: [{ id: 'm9' }] });
  });
});

describe('comparing images and choices', () => {
  it('sameMedia reads order and descriptions; sameChoices reads no choice and `first` as one, and ticks in any order', () => {
    expect(sameMedia([image('a'), image('b')], [image('a'), image('b')])).toBe(true);
    expect(sameMedia([image('a'), image('b')], [image('b'), image('a')])).toBe(false);
    expect(sameMedia([image('a', 'x')], [image('a')])).toBe(false);
    expect(sameChoices({}, { x: { mode: 'first' } })).toBe(true);
    expect(sameChoices({ x: { mode: 'chosen', mediaIds: ['a', 'b'] } }, { x: { mode: 'chosen', mediaIds: ['b', 'a'] } })).toBe(true);
    expect(sameChoices({ x: { mode: 'none' } }, {})).toBe(false);
  });

  it('choiceChange names only what changed; choicesFor drops ticks of images that are gone', () => {
    expect(choiceChange({ x: { mode: 'none' } }, { x: { mode: 'none' } })).toBeNull();
    expect(choiceChange({ x: { mode: 'none' } }, { bluesky: { mode: 'chosen', mediaIds: ['a'] } })).toEqual({ x: null, bluesky: { mode: 'chosen', mediaIds: ['a'] } });
    expect(choicesFor({ bluesky: { mode: 'chosen', mediaIds: ['a', 'gone'] }, x: { mode: 'chosen', mediaIds: ['gone'] }, mastodon: { mode: 'none' } }, [image('a')])).toEqual({ bluesky: { mode: 'chosen', mediaIds: ['a'] }, mastodon: { mode: 'none' } });
  });
});

describe('words the person used Bold or Italic in (Register 13 Dec, 51)', () => {
  it('sends the flag once, with the next save after the draft exists, and never again', async () => {
    const { saver, server } = setup();
    await saver.open(null);
    saver.change({ text: '**Big** news', formattedWords: ['shared'] });
    await settle(800);
    // The first save makes the draft from its words; the flag follows in the next save.
    await settle(800);
    expect(server.sent).toEqual([{ title: '', text: '**Big** news', formatted: true, revision: 1 }]);
    expect(server.drafts.get('id-1')?.formatted).toBe(true);
    saver.change({ text: '**Big** news today' });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: '**Big** news today', revision: 2 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', formattedWords: ['shared'] });
  });

  it("names a network's own words, and its flag goes when its words go", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', revision: 3 });
    await saver.open('a');
    saver.change({ versions: { telegram: 'own **words**' }, formattedWords: ['telegram'] });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', versions: { telegram: 'own **words**' }, formattedVersions: ['telegram'], revision: 3 });
    saver.change({ versions: {} });
    await settle(800);
    expect(server.drafts.get('a')?.formattedVersions).toEqual([]);
    expect(saver.snapshot().saveState).toBe('saved');
    // Its words written again start without the flag: the next press sets it again.
    saver.change({ versions: { telegram: 'plain *star' } });
    await settle(800);
    expect(server.sent.at(-1)).toEqual({ title: '', text: 'shared', versions: { telegram: 'plain *star' }, revision: 5 });
  });

  it("a network's formatted words taken away are saved at once, so words written again there are never read as formatted (review, 13 Dec)", async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'shared', versions: { telegram: '**b**' }, formattedVersions: ['telegram'], revision: 3 });
    await saver.open('a');
    // Taken away and written again faster than a save would wait.
    saver.change({ versions: {} });
    await settle(0);
    saver.change({ versions: { telegram: 'plain *star' } });
    await settle(800);
    expect(server.drafts.get('a')?.versions).toEqual({ telegram: 'plain *star' });
    expect(server.drafts.get('a')?.formattedVersions).toEqual([]);
    // Undo of "Use the shared words again" puts formatted words back with their flag.
    saver.change({ versions: {} });
    await settle(0);
    saver.change({ versions: { telegram: '**b**' }, formattedWords: ['telegram'] });
    await settle(800);
    expect(server.drafts.get('a')?.formattedVersions).toEqual(['telegram']);
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', formattedWords: ['telegram'] });
  });

  it('keeps the flag in the browser with unsaved words, and sends it after a reload', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'shared', revision: 3 });
    kept.set('a', { id: 'a', title: '', text: '*typed* offline', versions: {}, formattedWords: ['shared'], revision: 3 });
    await saver.open('a');
    expect(server.sent).toEqual([{ title: '', text: '*typed* offline', formatted: true, revision: 3 }]);
  });

  it('opens a draft with its flags as the API answers them', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: '*a*', versions: { telegram: '**b**', discord: 'c' }, formatted: true, formattedVersions: ['telegram'], revision: 2 });
    await saver.open('a');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', formattedWords: ['shared', 'telegram'] });
    expect(server.sent).toEqual([]);
  });

  it('formattedChange adds only what the API lacks, and only for words that exist', () => {
    expect(formattedChange({ formattedWords: [], versions: {} }, { formattedWords: ['shared'], versions: {} })).toEqual({ formatted: true });
    expect(formattedChange({ formattedWords: ['shared'], versions: {} }, { formattedWords: ['shared'], versions: {} })).toBeNull();
    expect(formattedChange({ formattedWords: [], versions: {} }, { formattedWords: ['telegram'], versions: {} })).toBeNull();
    expect(formattedChange({ formattedWords: ['telegram'], versions: {} }, { formattedWords: ['telegram'], versions: { telegram: 'x' } })).toEqual({ formattedVersions: ['telegram'] });
  });
});

describe('a deleted draft says so', () => {
  it('answers deleted only once the API deleted it, so a file still uploading is not put on it', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    expect(saver.deleted()).toBe(false);
    expect(await saver.delete()).toBe(true);
    expect(saver.deleted()).toBe(true);
  });
});
