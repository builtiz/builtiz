import type { Draft, Post, PostSummary } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { movePost, readDroppedDraft, scheduleDropped } from './calendar-moves';
import type { ActionApi, ActionDeps } from './schedule-actions';
import { TIME_PASSED } from './schedule-times';

const NOW = Date.parse('2026-11-23T17:00:00Z');
const OLD = Date.parse('2026-11-24T17:00:00Z');
const NEW = Date.parse('2026-11-25T17:00:00Z');

const row: PostSummary = { id: 'p1', draftId: 'd1', title: '', excerpt: 'Hi', state: 'scheduled', publishAt: new Date(OLD).toISOString(), postedAt: null, network: 'test', changed: false };
const post = (more: Partial<Post> = {}): Post => ({ id: 'p1', draftId: 'd1', title: '', text: 'Hi', state: 'scheduled', publishAt: new Date(NEW).toISOString(), postedAt: null, network: 'test', changed: false, ...more });
const draft = (more: Partial<Draft> = {}): Draft => ({ id: 'd2', title: 'T', text: 'Words', revision: 4, createdAt: '', updatedAt: '', post: null, ...more });

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

function deps(api: Partial<ActionApi> = {}): ActionDeps {
  return {
    api: {
      schedule: vi.fn(async () => ({ post: post(), existed: false })),
      update: vi.fn(),
      changeTime: vi.fn(async (_id: string, at: string) => post({ publishAt: at })),
      cancel: vi.fn(),
      restore: vi.fn(),
      ...api,
    } as ActionApi,
    now: () => NOW,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
  };
}

describe('moving a post on the Calendar', () => {
  it('shows it at the new time at once, then sends Change time once', async () => {
    const shown: string[] = [];
    const d = deps();
    const result = await movePost(d, (r) => shown.push(r.publishAt), row, NEW);
    expect(shown).toEqual([new Date(NEW).toISOString()]);
    expect(d.api.changeTime).toHaveBeenCalledTimes(1);
    expect(d.api.changeTime).toHaveBeenCalledWith('p1', new Date(NEW).toISOString());
    expect(result).toEqual({ ok: true, value: post() });
  });

  it('puts the post back and says why when the API refuses (posting already started)', async () => {
    const shown: string[] = [];
    const d = deps({ changeTime: vi.fn(async () => Promise.reject(new Refused('Builtiz is posting this now. Nothing was changed.'))) });
    const result = await movePost(d, (r) => shown.push(r.publishAt), row, NEW);
    expect(shown).toEqual([new Date(NEW).toISOString(), row.publishAt]);
    expect(result).toEqual({ ok: false, message: 'Builtiz is posting this now. Nothing was changed.' });
  });

  it('a lost connection puts it back with a plain sentence', async () => {
    const shown: string[] = [];
    const result = await movePost(deps({ changeTime: vi.fn(async () => Promise.reject(new Error('offline'))) }), (r) => shown.push(r.publishAt), row, NEW);
    expect(shown.at(-1)).toBe(row.publishAt);
    expect(result).toEqual({ ok: false, message: 'Builtiz did not answer. Nothing was changed. Try again.' });
  });

  it('refuses a time that has passed before anything moves or is sent', async () => {
    const show = vi.fn();
    const d = deps();
    expect(await movePost(d, show, row, NOW - 1)).toEqual({ ok: false, message: TIME_PASSED });
    expect(show).not.toHaveBeenCalled();
    expect(d.api.changeTime).not.toHaveBeenCalled();
  });
});

describe('a draft dropped on the Calendar', () => {
  it('sends what was typed first, then reads it, so the press approves the save the dialog shows', async () => {
    const order: string[] = [];
    const result = await readDroppedDraft(
      async (id) => (order.push(`read ${id}`), draft()),
      async (id) => void order.push(`flush ${id}`),
      'd2',
    );
    expect(order).toEqual(['flush d2', 'read d2']);
    expect(result).toEqual({ ok: true, value: { id: 'd2', title: 'T', text: 'Words', revision: 4 } });
  });

  it('refuses words that cannot be posted, and a draft already scheduled', async () => {
    const flush = async () => undefined;
    expect(await readDroppedDraft(async () => draft({ text: '  ' }), flush, 'd2')).toEqual({ ok: false, message: 'Write something first. Nothing was scheduled.' });
    expect(await readDroppedDraft(async () => draft({ post: post() }), flush, 'd2')).toEqual({ ok: false, message: 'This draft is already scheduled. Nothing was changed.' });
    expect(await readDroppedDraft(async () => Promise.reject(new Error('offline')), flush, 'd2')).toEqual({ ok: false, message: "Builtiz couldn't open this draft. Nothing was scheduled. Try again." });
  });

  it('schedules the revision the dialog showed, and shows the API sentence when it changed elsewhere', async () => {
    const d = deps();
    const shown = { id: 'd2', title: 'T', text: 'Words', revision: 4 };
    await scheduleDropped(d, shown, NEW);
    expect(d.api.schedule).toHaveBeenCalledWith('d2', { revision: 4, publishAt: new Date(NEW).toISOString() });
    const changed = deps({ schedule: vi.fn(async () => Promise.reject(new Refused('This draft was changed somewhere else. Nothing was scheduled.'))) });
    expect(await scheduleDropped(changed, shown, NEW)).toEqual({ ok: false, message: 'This draft was changed somewhere else. Nothing was scheduled.' });
    expect(await scheduleDropped(d, shown, NOW)).toEqual({ ok: false, message: TIME_PASSED });
  });
});
