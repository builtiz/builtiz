import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftSaver, forgetOpenedDrafts, type DraftData, type KeptText, type SaverDeps } from './draft-saver';

class Problem extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`);
  }
}

/** A stand-in for the drafts API that keeps drafts in memory and can be told to fail. */
function fakeApi() {
  const drafts = new Map<string, DraftData>();
  const calls: string[] = [];
  let failNext: number | null = null;
  let hold: Promise<void> | null = null;
  const maybeFail = () => {
    if (failNext !== null) {
      const status = failNext;
      failNext = null;
      throw new Problem(status);
    }
  };
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 10, 20, 12, 0, clock++)).toISOString();
  return {
    drafts,
    calls,
    failNextWith(status: number) {
      failNext = status;
    },
    /** The next call waits until the returned function is called. */
    holdNext() {
      let release!: () => void;
      hold = new Promise((resolve) => (release = resolve));
      return release;
    },
    put(draft: Partial<DraftData> & { id: string }) {
      const full = { title: '', text: '', revision: 1, updatedAt: stamp(), ...draft };
      drafts.set(full.id, full);
      return full;
    },
    api: {
      async read(id: string) {
        calls.push(`read ${id}`);
        maybeFail();
        const draft = drafts.get(id);
        if (!draft) throw new Problem(404);
        return { ...draft };
      },
      async create(input: { id: string; title: string; text: string }) {
        calls.push(`create ${input.id}`);
        if (hold) await hold.then(() => (hold = null));
        maybeFail();
        const existing = drafts.get(input.id);
        if (existing) return { draft: { ...existing }, existed: true };
        const draft = { ...input, revision: 1, updatedAt: stamp() };
        drafts.set(input.id, draft);
        return { draft: { ...draft }, existed: false };
      },
      async save(id: string, change: { title: string; text: string; revision: number }) {
        calls.push(`save ${id} r${change.revision}`);
        if (hold) await hold.then(() => (hold = null));
        maybeFail();
        const draft = drafts.get(id);
        if (!draft) throw new Problem(404);
        if (draft.revision !== change.revision) throw new Problem(409);
        const next = { ...draft, title: change.title, text: change.text, revision: draft.revision + 1, updatedAt: stamp() };
        drafts.set(id, next);
        return { ...next };
      },
      async remove(id: string) {
        calls.push(`remove ${id}`);
        maybeFail();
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
  const saved: DraftData[] = [];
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
    isStale: (problem) => problem instanceof Problem && problem.status === 409,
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
    expect(saver.snapshot().saveState).toBe('waiting');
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

    expect(saver.snapshot()).toMatchObject({ saveState: 'stale', text: 'old text', other: { text: 'rewritten later, much better' } });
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
    expect(saver.snapshot()).toMatchObject({ saveState: 'stale', text: 'older from this laptop', other: { text: 'newer from the phone' } });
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
    isStale: (problem) => problem instanceof Problem && problem.status === 409,
    storable: (text) => text,
    storedLength: (text) => text.length,
    textMax: 50,
  };
}

describe('a save the API refuses as stale', () => {
  async function staleDraft() {
    const made = setup();
    made.server.put({ id: 'a', text: 'v1' });
    await made.saver.open('a');
    made.server.put({ id: 'a', text: 'theirs', revision: 2 });
    made.saver.change({ text: 'mine' });
    await settle(800);
    return made;
  }

  it('stops saving, keeps both texts, and shows the other one', async () => {
    const { saver, server } = await staleDraft();
    expect(saver.snapshot()).toMatchObject({ saveState: 'stale', text: 'mine', other: { text: 'theirs' } });
    saver.change({ text: 'mine, still typing' });
    await settle(60_000);
    expect(server.drafts.get('a')?.text).toBe('theirs');
  });

  it('"mine" saves this text on top of the newer one', async () => {
    const { saver, server } = await staleDraft();
    await saver.settle('mine');
    expect(server.drafts.get('a')).toMatchObject({ text: 'mine', revision: 3 });
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', other: null });
  });

  it('"theirs" takes the other text and changes nothing in the API', async () => {
    const { saver, server, kept } = await staleDraft();
    const before = saver.snapshot().textVersion;
    await saver.settle('theirs');
    expect(saver.snapshot()).toMatchObject({ saveState: 'saved', text: 'theirs', other: null });
    expect(saver.snapshot().textVersion).toBeGreaterThan(before);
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
  it('stops saving and forgets every kept copy', async () => {
    const { saver, server, kept } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    saver.change({ text: 'v2, not saved yet' });
    expect(await saver.remove()).toBe(true);
    await settle(5_000);
    expect(server.drafts.has('a')).toBe(false);
    expect(kept.size).toBe(0);
    expect(server.calls.filter((call) => call.startsWith('save'))).toHaveLength(0);
  });

  it('carries on saving when the delete fails', async () => {
    const { saver, server } = setup();
    server.put({ id: 'a', text: 'v1' });
    await saver.open('a');
    saver.change({ text: 'v2' });
    server.failNextWith(500);
    expect(await saver.remove()).toBe(false);
    await settle(800);
    expect(server.drafts.get('a')).toMatchObject({ text: 'v2', revision: 2 });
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
