import type { Post } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Snapshot } from './draft-saver';
import { ownedBy, NotThisAccount } from './owned-work';
import { moveToDrafts, moveToTime, paneActions, refuseText, rowActions, scheduleDraft, undoMoveToDrafts, updateFromDraft, type ActionApi, type ActionDeps } from './schedule-actions';
import { TIME_PASSED } from './schedule-times';

const NOW = Date.parse('2026-11-21T23:02:00Z');
const LATER = Date.parse('2026-11-22T17:00:00Z');

const post = (more: Partial<Post> = {}): Post => ({
  id: 'p1',
  draftId: 'd1',
  title: '',
  text: 'Hello',
  state: 'scheduled',
  publishAt: new Date(LATER).toISOString(),
  postedAt: null,
  network: 'test',
  changed: false,
  ...more,
});

const snapshot = (more: Partial<Snapshot> = {}): Snapshot => ({
  phase: 'ready',
  saveState: 'saved',
  id: 'd1',
  title: '',
  text: 'Hello',
  exists: true,
  keptText: false,
  other: null,
  settleFailed: false,
  textReplacements: 0,
  revision: 3,
  post: null,
  ...more,
});

class Refused extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
  }
}

function setUp(api: Partial<ActionApi> = {}) {
  const calls: string[] = [];
  const full: ActionApi = {
    schedule: vi.fn(async (draftId, input) => {
      calls.push(`schedule ${draftId} ${input.revision} ${input.publishAt}`);
      return { post: post(), existed: false };
    }),
    update: vi.fn(async (id, revision) => {
      calls.push(`update ${id} ${revision}`);
      return post();
    }),
    changeTime: vi.fn(async (id, at) => {
      calls.push(`change ${id} ${at}`);
      return post({ publishAt: at });
    }),
    cancel: vi.fn(async (id) => {
      calls.push(`cancel ${id}`);
      return { draftId: 'd1' };
    }),
    restore: vi.fn(async (id) => {
      calls.push(`restore ${id}`);
      return post();
    }),
    ...api,
  };
  let now = NOW;
  const deps: ActionDeps = {
    api: full,
    now: () => now,
    sentenceOf: (problem, otherwise) => (problem instanceof Refused ? problem.sentence : otherwise),
  };
  return { deps, calls, setNow: (value: number) => (now = value) };
}

/** A saver whose flush lands (or not), and that can be typed in while it saves. */
function saver(start: Partial<Snapshot>, afterFlush: Partial<Snapshot> = {}, onFlush?: () => void) {
  let shown = snapshot(start);
  const flushes: number[] = [];
  return {
    snapshot: () => shown,
    flush: async () => {
      flushes.push(1);
      onFlush?.();
      shown = { ...shown, ...afterFlush };
    },
    flushes,
  };
}

describe('Schedule', () => {
  it('sends what was typed first, then schedules the saved revision at the chosen time', async () => {
    const { deps, calls } = setUp();
    const open = saver({ saveState: 'unsaved', revision: 3, text: 'Hello there' }, { saveState: 'saved', revision: 4 });
    const result = await scheduleDraft(deps, open, LATER);
    expect(result.ok).toBe(true);
    expect(open.flushes).toHaveLength(1);
    expect(calls).toEqual([`schedule d1 4 2026-11-22T17:00:00.000Z`]);
  });

  it('schedules nothing when the save did not land', async () => {
    const { deps, calls } = setUp();
    for (const state of ['failed', 'changed_elsewhere', 'gone', 'too_long', 'unsaved'] as const) {
      const result = await scheduleDraft(deps, saver({ saveState: 'unsaved' }, { saveState: state }), LATER);
      expect(result).toEqual({ ok: false, message: "Builtiz couldn't save this draft, so nothing was scheduled. Try again." });
    }
    expect(calls).toEqual([]);
  });

  it('refuses empty text and text over the limit in the API’s words, before any call', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleDraft(deps, saver({ text: '   ' }), LATER)).toEqual({ ok: false, message: 'Write something first. Nothing was scheduled.' });
    expect(await scheduleDraft(deps, saver({ text: 'a'.repeat(292) }), LATER)).toEqual({ ok: false, message: 'Cut 12 characters to post this. Nothing was scheduled.' });
    expect(calls).toEqual([]);
  });

  it('refuses a time that has passed or is under 2 minutes away', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleDraft(deps, saver({}), NOW + 60_000)).toEqual({ ok: false, message: TIME_PASSED });
    expect(calls).toEqual([]);
  });

  it('asks about the time again after the save, which takes time', async () => {
    const { deps, calls, setNow } = setUp();
    const at = NOW + 3 * 60_000;
    const slow = saver({ saveState: 'unsaved' }, { saveState: 'saved' }, () => setNow(NOW + 2 * 60_000));
    expect(await scheduleDraft(deps, slow, at)).toEqual({ ok: false, message: TIME_PASSED });
    expect(calls).toEqual([]);
  });

  it('shows the API’s own sentence when it refuses, and a plain one when it does not answer', async () => {
    const elsewhere = 'This draft changed somewhere else after you opened it. Nothing was scheduled. Read the draft again, then schedule it.';
    const refusing = setUp({ schedule: async () => Promise.reject(new Refused(elsewhere)) });
    expect(await scheduleDraft(refusing.deps, saver({}), LATER)).toEqual({ ok: false, message: elsewhere });
    const silent = setUp({ schedule: async () => Promise.reject(new Error('offline')) });
    expect(await scheduleDraft(silent.deps, saver({}), LATER)).toEqual({ ok: false, message: 'Builtiz did not answer. Nothing was scheduled. Try again.' });
  });

  it('sends nothing for a draft opened by another account than the one signed in now', async () => {
    let signedIn = 'account-a';
    const { deps } = setUp();
    const bound: ActionDeps = { ...deps, api: ownedBy('account-a', () => signedIn, deps.api as unknown as Record<string, (...args: never[]) => Promise<unknown>>) as unknown as ActionApi };
    signedIn = 'account-b';
    const result = await scheduleDraft({ ...bound, sentenceOf: (problem, otherwise) => (problem instanceof NotThisAccount ? 'not yours' : otherwise) }, saver({}), LATER);
    expect(result).toEqual({ ok: false, message: 'not yours' });
    expect(deps.api.schedule).not.toHaveBeenCalled();
  });
});

describe('Update post', () => {
  it('saves first, then names the saved revision', async () => {
    const { deps, calls } = setUp();
    const open = saver({ saveState: 'unsaved', revision: 4 }, { saveState: 'saved', revision: 5 });
    expect((await updateFromDraft(deps, open, 'p1')).ok).toBe(true);
    expect(calls).toEqual(['update p1 5']);
  });

  it('changes nothing when the save failed, or the text cannot be posted', async () => {
    const { deps, calls } = setUp();
    expect(await updateFromDraft(deps, saver({ saveState: 'unsaved' }, { saveState: 'failed' }), 'p1')).toEqual({
      ok: false,
      message: "Builtiz couldn't save this draft, so the post was not changed. Try again.",
    });
    expect(await updateFromDraft(deps, saver({ text: '' }), 'p1')).toEqual({ ok: false, message: 'Write something first. The post was not changed.' });
    expect(calls).toEqual([]);
  });

  it('shows the outcome sentence when the post was posted first', async () => {
    const late = 'The earlier version was posted. Your changes were not.';
    const { deps } = setUp({ update: async () => Promise.reject(new Refused(late)) });
    expect(await updateFromDraft(deps, saver({}), 'p1')).toEqual({ ok: false, message: late });
  });
});

describe('Change time, Move to drafts and Undo', () => {
  it('change the time only to a time still ahead', async () => {
    const { deps, calls } = setUp();
    expect(await moveToTime(deps, 'p1', NOW)).toEqual({ ok: false, message: TIME_PASSED });
    expect((await moveToTime(deps, 'p1', LATER)).ok).toBe(true);
    expect(calls).toEqual(['change p1 2026-11-22T17:00:00.000Z']);
  });

  it('show the API’s sentence when posting already started', async () => {
    const posting = 'Builtiz is posting this now. Nothing was changed.';
    const { deps } = setUp({ cancel: async () => Promise.reject(new Refused(posting)), changeTime: async () => Promise.reject(new Refused(posting)) });
    expect(await moveToDrafts(deps, 'p1')).toEqual({ ok: false, message: posting });
    expect(await moveToTime(deps, 'p1', LATER)).toEqual({ ok: false, message: posting });
  });

  it('say plainly that Undo did not work when there was no answer', async () => {
    const { deps } = setUp({ restore: async () => Promise.reject(new Error('offline')) });
    expect(await undoMoveToDrafts(deps, 'p1')).toEqual({ ok: false, message: "Builtiz couldn't undo this. The post is in your drafts. Open it and schedule it again." });
  });
});

describe('what the open draft offers', () => {
  it('is Schedule for a draft with no post', () => {
    expect(paneActions({ text: 'Hi', post: null })).toEqual({ main: 'schedule', menu: [], changed: false });
  });

  it('is Change time for a scheduled post with the same words, and Update post once they differ', () => {
    expect(paneActions({ text: 'Hello', post: post() })).toEqual({ main: 'change_time', menu: ['move_to_drafts'], changed: false });
    expect(paneActions({ text: 'Hello again', post: post() })).toEqual({ main: 'update', menu: ['change_time', 'move_to_drafts'], changed: true });
  });

  it('is only Move to drafts for a failed post, and nothing once posting started', () => {
    expect(paneActions({ text: 'Hello', post: post({ state: 'failed' }) }).menu).toEqual(['move_to_drafts']);
    for (const state of ['posting', 'checking', 'posted'] as const) expect(paneActions({ text: 'x', post: post({ state }) })).toEqual({ main: null, menu: [], changed: false });
    expect(rowActions('scheduled')).toEqual(['change_time', 'move_to_drafts']);
    expect(rowActions('failed')).toEqual(['move_to_drafts']);
    expect(rowActions('posting')).toEqual([]);
  });

  it('counts the limit by whole characters, as the API does', () => {
    expect(refuseText('😀'.repeat(280))).toBeNull();
    expect(refuseText('a'.repeat(281))).toBe('Cut 1 character to post this.');
  });
});
