import type { Post } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Snapshot } from './draft-saver';
import { ownedBy, NotThisAccount } from './owned-work';
import { aboutToPostLine, PLACE_NOT_SHOWN, PLACE_NOT_SHOWN_NOW, changeAccount, changeAccountOnScreen, LONGEST_TIMER_MS, nextTimerWait, postingSoonWords, postNow, pressesMainButton, POSTING_SOON, NOT_POSTED_IN_DRAFTS, leavingSentence, unappliedOnLeaving, updateAfterLeaving, alreadyScheduledSentence, moveToDrafts, moveToTime, paneActions, postPane, refuseText, scheduledSentence, rowActions, scheduleDraft, heldInsteadOfPosting, placeAtPress, placed, undoMoveToDrafts, updateFromDraft, type ActionApi, type ActionDeps, msUntilSoon, SOON_MS } from './schedule-actions';
import { TIME_PASSED, TIME_TOO_SOON } from './schedule-times';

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
  socialAccount: null,
  url: null,
  problem: null,
  changed: false,
  ...more,
});

/** A saver's snapshot, with the one post the per-post rules below are asked about. */
const snapshot = (more: Partial<Snapshot> & { post?: Post | null } = {}): Snapshot & { post: Post | null } => ({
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
  versions: {},
  posts: [],
  socialAccountIds: null,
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
      calls.push(`schedule ${draftId} ${input.revision} ${'now' in input ? 'now' : input.publishAt}`);
      return { posts: [post()], existed: false };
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
    changeSocialAccount: vi.fn(async (id, socialAccountId) => {
      calls.push(`account ${id} ${socialAccountId}`);
      return post({ network: 'bluesky', socialAccount: { id: socialAccountId, network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' } });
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
function saver(start: Partial<Snapshot> & { post?: Post | null }, afterFlush: Partial<Snapshot> = {}, onFlush?: () => void) {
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
    expect(result).toEqual({ ok: true, value: { post: post(), posts: [post()], existed: false } });
    expect(open.flushes).toHaveLength(1);
    expect(calls).toEqual([`schedule d1 4 2026-11-22T17:00:00.000Z`]);
  });

  it('answers that the draft already had a post, so no Undo is offered for it', async () => {
    const earlier = post({ publishAt: '2026-11-23T17:00:00.000Z' });
    const { deps } = setUp({ schedule: vi.fn(async () => ({ posts: [earlier], existed: true })) });
    expect(await scheduleDraft(deps, saver({}), LATER)).toEqual({ ok: true, value: { post: earlier, posts: [earlier], existed: true } });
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

  it('refuses a time that has passed, and one under 2 minutes away with its own sentence', async () => {
    const { deps, calls } = setUp();
    expect(await scheduleDraft(deps, saver({}), NOW + 60_000)).toEqual({ ok: false, message: TIME_TOO_SOON });
    expect(calls).toEqual([]);
  });

  it('asks about the time again after the save, which takes time', async () => {
    const { deps, calls, setNow } = setUp();
    const at = NOW + 3 * 60_000;
    const slow = saver({ saveState: 'unsaved' }, { saveState: 'saved' }, () => setNow(NOW + 2 * 60_000));
    expect(await scheduleDraft(deps, slow, at)).toEqual({ ok: false, message: TIME_TOO_SOON });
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

  it('is Schedule again for a failed post, and nothing once posting started', () => {
    expect(paneActions({ text: 'Hello', post: post({ state: 'failed' }) })).toEqual({ main: 'schedule_again', menu: ['move_to_drafts'], changed: false });
    for (const state of ['posting', 'checking', 'posted'] as const) expect(paneActions({ text: 'x', post: post({ state }) })).toEqual({ main: null, menu: [], changed: false });
    expect(rowActions('scheduled')).toEqual(['change_time', 'move_to_drafts']);
    expect(rowActions('failed')).toEqual(['schedule_again', 'move_to_drafts']);
    expect(rowActions('posting')).toEqual([]);
  });

  it('counts the limit by whole characters, as the API does', () => {
    expect(refuseText('😀'.repeat(280))).toBeNull();
    expect(refuseText('a'.repeat(281))).toBe('Cut 1 character to post this.');
  });
});

describe('the words after an action', () => {
  const LA = 'America/Los_Angeles';

  it('name the time with its city', () => {
    expect(scheduledSentence(post(), LA, NOW)).toBe('Scheduled for Sun, Nov 22, 9:00 AM (Los Angeles time).');
    // A post on a social account names its network.
    expect(scheduledSentence(post({ network: 'bluesky' }), LA, NOW)).toBe('Scheduled for Sun, Nov 22, 9:00 AM (Los Angeles time) on Bluesky.');
    // A post that went on hold at once never says "Scheduled".
    expect(scheduledSentence({ ...post(), state: 'on_hold', network: 'bluesky' }, LA, NOW)).toBe('On hold until you reconnect Bluesky. It then posts on Sun, Nov 22, 9:00 AM (Los Angeles time).');
    expect(scheduledSentence({ ...post(), state: 'on_hold', network: 'bluesky', problem: 'needs_reconnecting' }, LA, NOW)).toBe('On hold until you reconnect Bluesky. It then posts on Sun, Nov 22, 9:00 AM (Los Angeles time).');
  });

  it('never promise that a reconnect helps when the network blocks the account', () => {
    const blocked = { ...post(), state: 'on_hold' as const, network: 'bluesky' as const, problem: 'account_cannot_post' as const };
    expect(scheduledSentence(blocked, LA, NOW)).toBe("On hold. Bluesky says this account can't post right now.");
    expect(heldInsteadOfPosting(blocked)).toBe("On hold. Bluesky says this account can't post right now. Nothing was posted.");
    expect(heldInsteadOfPosting({ network: 'bluesky', problem: 'needs_reconnecting' })).toBe('On hold until you reconnect Bluesky. Nothing was posted.');
    expect(heldInsteadOfPosting({ network: 'bluesky' })).toBe('On hold until you reconnect Bluesky. Nothing was posted.');
  });

  it('say what was already true when Schedule found an earlier post, and that nothing was done', () => {
    expect(alreadyScheduledSentence(post(), LA, NOW)).toBe('This draft was already scheduled for Sun, Nov 22, 9:00 AM (Los Angeles time). Nothing was changed.');
    for (const state of ['posting', 'checking', 'posted'] as const) expect(alreadyScheduledSentence(post({ state }), LA, NOW)).toBe('This draft was already posted. Nothing was scheduled.');
  });
});

describe('what the pane shows for a post in each state', () => {
  it('is the draft, editable, with no post or a scheduled one', () => {
    expect(postPane({ text: 'Hi', post: null })).toEqual({ editable: true, text: 'Hi', unposted: null, copy: false });
    expect(postPane({ text: 'Hello again', post: post() })).toEqual({ editable: true, text: 'Hello again', unposted: null, copy: false });
  });

  it('a failed post never posted: its draft is edited and scheduled again', () => {
    expect(postPane({ text: 'Hello, edited', post: post({ state: 'failed' }) })).toEqual({ editable: true, text: 'Hello, edited', unposted: null, copy: false });
  });

  it('is the post\'s own words, read-only, once posting started', () => {
    for (const state of ['posting', 'checking', 'posted'] as const) {
      expect(postPane({ text: 'Hello', post: post({ state }) })).toEqual({ editable: false, text: 'Hello', unposted: null, copy: false });
    }
  });

  it('names newer draft words as not posted, in the outcome sentence of the state, and offers a copy', () => {
    const newer = (state: Post['state']) => postPane({ text: 'Hello, edited', post: post({ state }) });
    expect(newer('posted')).toEqual({ editable: false, text: 'Hello', unposted: 'The earlier version was posted. Your changes were not.', copy: true });
    expect(newer('posting').unposted).toBe('Builtiz is posting the earlier version. Your changes were not added.');
    expect(newer('checking').unposted).toBe('Builtiz is posting the earlier version. Your changes were not added.');
  });

  it('keeps the line when an edit raced the post: the change badge goes, the outcome stays', () => {
    // Typed while scheduled: the pane offers Update post.
    expect(paneActions({ text: 'Hello, edited', post: post() }).changed).toBe(true);
    // A save or a poll then shows the post left scheduled with the earlier words.
    expect(paneActions({ text: 'Hello, edited', post: post({ state: 'posted' }) }).changed).toBe(false);
    expect(postPane({ text: 'Hello, edited', post: post({ state: 'posted' }) }).unposted).toBe('The earlier version was posted. Your changes were not.');
  });
});

describe('leaving a scheduled post with something it does not have', () => {
  const OTHER = LATER + 3_600_000;

  it('offers Update post for the saved revision of new words', () => {
    expect(unappliedOnLeaving(snapshot({ text: 'New words', post: post(), revision: 7 }))).toEqual({ postId: 'p1', revision: 7, time: null });
  });

  it('offers a time chosen in the fields but not applied, from the time the post had', () => {
    expect(unappliedOnLeaving(snapshot({ post: post() }), OTHER, NOW)).toEqual({ postId: 'p1', revision: null, time: { at: OTHER, from: post().publishAt } });
    expect(unappliedOnLeaving(snapshot({ text: 'New words', post: post(), revision: 7 }), OTHER, NOW)).toEqual({ postId: 'p1', revision: 7, time: { at: OTHER, from: post().publishAt } });
    expect(leavingSentence({ postId: 'p1', revision: null, time: { at: OTHER, from: '' } })).toBe('The time was not changed. This post keeps the time it had.');
    expect(leavingSentence({ postId: 'p1', revision: 7, time: null })).toBe('Your edits are saved, but this post will still be posted with the old text.');
  });

  it('offers nothing when nothing waits, the post is no longer scheduled, the save has not landed, or the time has passed', () => {
    expect(unappliedOnLeaving(snapshot({ post: post() }))).toBeNull();
    expect(unappliedOnLeaving(snapshot({ post: post() }), LATER, NOW)).toBeNull();
    expect(unappliedOnLeaving(snapshot({ post: post() }), NOW - 1, NOW)).toBeNull();
    expect(unappliedOnLeaving(snapshot({ text: 'New words', post: null }))).toBeNull();
    expect(unappliedOnLeaving(snapshot({ text: 'New words', post: post({ state: 'posted' }) }), OTHER, NOW)).toBeNull();
    expect(unappliedOnLeaving(snapshot({ text: 'New words', post: post(), saveState: 'failed' }))).toBeNull();
  });

  it('sends the words once, then the time from the time it had, and shows the API sentence when refused', async () => {
    const { deps, calls } = setUp();
    const result = await updateAfterLeaving(deps, { postId: 'p1', revision: 7, time: { at: OTHER, from: post().publishAt } });
    expect(result.problem).toBeNull();
    expect(result.post?.publishAt).toBe(new Date(OTHER).toISOString());
    expect(calls).toEqual(['update p1 7', `change p1 ${new Date(OTHER).toISOString()}`]);
    expect(deps.api.changeTime).toHaveBeenCalledWith('p1', new Date(OTHER).toISOString(), post().publishAt);
    const refused = setUp({ update: async () => Promise.reject(new Refused('This draft was changed somewhere else. The post was not changed.')) });
    expect(await updateAfterLeaving(refused.deps, { postId: 'p1', revision: 7, time: { at: OTHER, from: '' } })).toEqual({ post: null, problem: 'This draft was changed somewhere else. The post was not changed.' });
    expect(refused.calls).toEqual([]);
    // The words went in, the time was refused: the post with the new words is answered, and the sentence.
    const late = setUp({ changeTime: async () => Promise.reject(new Refused("This post's time changed somewhere else. Nothing was changed.")) });
    expect(await updateAfterLeaving(late.deps, { postId: 'p1', revision: 7, time: { at: OTHER, from: '' } })).toEqual({ post: post(), problem: "This post's time changed somewhere else. Nothing was changed." });
  });
});

describe('scheduling again after a post failed', () => {
  it('schedules the draft of a failed post like any draft, from the saved revision', async () => {
    const { deps, calls } = setUp();
    const failed = saver({ post: post({ state: 'failed' }) });
    const result = await scheduleDraft(deps, failed, LATER);
    expect(result.ok).toBe(true);
    expect(calls).toEqual([`schedule d1 3 ${new Date(LATER).toISOString()}`]);
  });

  it('shows the API sentence as given while a late post could still arrive', async () => {
    const wait = 'Builtiz is still making sure this post was not posted. Nothing was scheduled. Try again in 15 minutes.';
    const { deps } = setUp({ schedule: async () => Promise.reject(new Refused(wait)) });
    expect(await scheduleDraft(deps, saver({ post: post({ state: 'failed' }) }), LATER)).toEqual({ ok: false, message: wait });
  });
});

describe('Post now', () => {
  it('sends the saved revision with no time: the API posts it a few seconds later', async () => {
    const { deps, calls } = setUp();
    const result = await postNow(deps, saver({}));
    expect(result.ok).toBe(true);
    expect(calls).toEqual(['schedule d1 3 now']);
    expect(deps.api.schedule).toHaveBeenCalledWith('d1', { revision: 3, now: true, socialAccountId: null });
    expect(POSTING_SOON).toBe('Posting in 15 seconds.');
    expect(postingSoonWords(post())).toBe('Posting in 15 seconds.');
    expect(postingSoonWords(post({ network: 'bluesky' }))).toBe('Posting on Bluesky in 15 seconds.');
  });

  it('keeps the draft checks: words that cannot be posted, or a save that did not land, post nothing', async () => {
    const { deps, calls } = setUp();
    expect(await postNow(deps, saver({ text: ' ' }))).toEqual({ ok: false, message: 'Write something first. Nothing was posted.' });
    expect(await postNow(deps, saver({ saveState: 'unsaved' }, { saveState: 'failed' }))).toEqual({ ok: false, message: "Builtiz couldn't save this draft, so nothing was posted. Try again." });
    expect(calls).toEqual([]);
  });

  it('Undo is Move to drafts, and says where the post is', async () => {
    const { deps, calls } = setUp();
    expect(await moveToDrafts(deps, 'p1')).toEqual({ ok: true, value: { draftId: 'd1' } });
    expect(calls).toEqual(['cancel p1']);
    expect(NOT_POSTED_IN_DRAFTS).toBe('Not posted. It is in your drafts.');
  });

  it('an Undo that comes too late shows the API sentence', async () => {
    const posting = 'Builtiz is posting this now. Nothing was changed.';
    const { deps } = setUp({ cancel: async () => Promise.reject(new Refused(posting)) });
    expect(await moveToDrafts(deps, 'p1')).toEqual({ ok: false, message: posting });
  });
});

describe('Command or Control with Enter', () => {
  const key = (more: object) => ({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
  it('presses the main button; Enter alone, or with another key held, does not', () => {
    expect(pressesMainButton(key({ metaKey: true }))).toBe(true);
    expect(pressesMainButton(key({ ctrlKey: true }))).toBe(true);
    expect(pressesMainButton(key({}))).toBe(false);
    expect(pressesMainButton(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(pressesMainButton(key({ metaKey: true, altKey: true }))).toBe(false);
    expect(pressesMainButton(key({ key: 'a', metaKey: true }))).toBe(false);
  });
});

describe('a post about to be posted', () => {
  const at = Date.parse('2026-11-23T17:00:00.000Z');
  const post = (state: 'scheduled' | 'posted') => ({ state, publishAt: new Date(at).toISOString() });

  it('is soon from 20 seconds before its time, and says how long until then', () => {
    expect(msUntilSoon(post('scheduled'), at - 10_000)).toBe(0);
    expect(msUntilSoon(post('scheduled'), at - SOON_MS)).toBe(0);
    expect(msUntilSoon(post('scheduled'), at - SOON_MS - 60_000)).toBe(60_000);
    // Past its time and still waiting: the worker is about to take it.
    expect(msUntilSoon(post('scheduled'), at + 5_000)).toBe(0);
    // A minute late, it is no longer "in a few seconds".
    expect(msUntilSoon(post('scheduled'), at + 61_000)).toBeNull();
  });

  it('is not asked of a post that is not waiting, or of no post', () => {
    expect(msUntilSoon(post('posted'), at)).toBeNull();
    expect(msUntilSoon(null, at)).toBeNull();
  });
});

const BLUESKY = { id: 'sa-1', network: 'bluesky' as const };
const account = (state: 'connected' | 'needs_reconnecting' | 'disconnected') => ({ id: 'sa-1', network: 'bluesky' as const, handle: 'demo.bsky.social', name: '', state });

describe('a new draft scheduled before its first save', () => {
  it('is saved by the press, and scheduled under the id that save gave it', async () => {
    const { deps, calls } = setUp();
    const fresh = saver({ id: null, exists: false, saveState: 'unsaved', revision: null }, { id: 'd-new', exists: true, saveState: 'saved', revision: 1 });
    expect(await scheduleDraft(deps, fresh, LATER)).toMatchObject({ ok: true });
    expect(calls).toEqual([`schedule d-new 1 ${new Date(LATER).toISOString()}`]);
    const again = saver({ id: null, exists: false, saveState: 'unsaved', revision: null }, { id: 'd-new', exists: true, saveState: 'saved', revision: 1 });
    expect(await postNow(deps, again)).toMatchObject({ ok: true });
    expect(calls.at(-1)).toBe('schedule d-new 1 now');
  });
});

describe('where a post goes', () => {
  it('Schedule and Post now always say where: the social account shown, or null for the test network, never left out', async () => {
    const { deps } = setUp();
    await scheduleDraft(deps, saver({}), LATER, BLUESKY);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: 'sa-1' });
    await postNow(deps, saver({}), BLUESKY);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, now: true, socialAccountId: 'sa-1' });
    // The test network is named too, as null: the API then never chooses an account connected meanwhile.
    await scheduleDraft(deps, saver({}), LATER);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: null });
    await scheduleDraft(deps, saver({}), LATER, null);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: null });
    await postNow(deps, saver({}));
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, now: true, socialAccountId: null });
    await postNow(deps, saver({}), null);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, now: true, socialAccountId: null });
    for (const [, input] of vi.mocked(deps.api.schedule).mock.calls) expect(Object.keys(input)).toContain('socialAccountId');
    expect(placed(null)).toEqual({ socialAccountId: null });
    expect(placed(BLUESKY)).toEqual({ socialAccountId: 'sa-1' });
  });

  it('Schedule again names the place the same way: null on the test network, the id otherwise', async () => {
    const { deps } = setUp();
    await scheduleDraft(deps, saver({ post: post({ state: 'failed' }) }), LATER, null);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: null });
    await scheduleDraft(deps, saver({ post: post({ state: 'failed', network: 'bluesky' }) }), LATER, BLUESKY);
    expect(deps.api.schedule).toHaveBeenLastCalledWith('d1', { revision: 3, publishAt: new Date(LATER).toISOString(), socialAccountId: 'sa-1' });
  });

  it('a refusal shows the API sentence and reads the social accounts again, so the chip corrects itself', async () => {
    const CHANGED = 'Your social accounts changed. Nothing was scheduled. Check where this post goes, then try again.';
    const { deps } = setUp({ schedule: vi.fn(async () => Promise.reject(new Refused(CHANGED))) });
    const reread = vi.fn();
    const watched = { ...deps, scheduleRefused: reread };
    expect(await scheduleDraft(watched, saver({}), LATER, null)).toEqual({ ok: false, message: CHANGED });
    expect(reread).toHaveBeenCalledTimes(1);
    expect(await postNow(watched, saver({}), null)).toEqual({ ok: false, message: CHANGED });
    expect(reread).toHaveBeenCalledTimes(2);
    // Nothing is read again when the call worked, or when nothing was sent.
    const fine = setUp();
    const quiet = vi.fn();
    await scheduleDraft({ ...fine.deps, scheduleRefused: quiet }, saver({}), LATER, null);
    await postNow({ ...fine.deps, scheduleRefused: quiet }, saver({ text: '' }), null);
    expect(quiet).not.toHaveBeenCalled();
  });

  it('counts the text by the rules of the network it goes to: 300 as people see them on Bluesky, 280 on the test network', async () => {
    expect(refuseText('a'.repeat(300), 'bluesky')).toBeNull();
    // On a social account the sentence names the network, as the API's does.
    expect(refuseText('a'.repeat(301), 'bluesky')).toBe('Cut 1 character to post this on Bluesky.');
    expect(refuseText('a'.repeat(312), 'bluesky')).toBe('Cut 12 characters to post this on Bluesky.');
    // A family emoji is 1 character as a person sees it, and several as the test network counts.
    expect(refuseText('👨‍👩‍👧'.repeat(301), 'bluesky')).toBe('Cut 1 character to post this on Bluesky.');
    expect(refuseText('👨‍👩‍👧'.repeat(100), 'bluesky')).toBeNull();
    expect(refuseText('a'.repeat(290), 'test')).toBe('Cut 10 characters to post this.');
    const { deps, calls } = setUp();
    expect(await scheduleDraft(deps, saver({ text: 'a'.repeat(290) }), LATER, BLUESKY)).toMatchObject({ ok: true });
    expect(await scheduleDraft(deps, saver({ text: 'a'.repeat(290) }), LATER)).toEqual({ ok: false, message: 'Cut 10 characters to post this. Nothing was scheduled.' });
    expect(await postNow(deps, saver({ text: 'a'.repeat(301) }), BLUESKY)).toEqual({ ok: false, message: 'Cut 1 character to post this on Bluesky. Nothing was posted.' });
    expect(await updateFromDraft(deps, saver({ text: 'a'.repeat(290) }), 'p1', 'bluesky')).toMatchObject({ ok: true });
    expect(calls.filter((call) => call.startsWith('schedule'))).toHaveLength(1);
  });

  it('changes a scheduled post to another social account, and shows the API sentence when it is too late', async () => {
    const { deps, calls } = setUp();
    expect(await changeAccount(deps, 'p1', 'sa-2')).toMatchObject({ ok: true, value: { network: 'bluesky', socialAccount: { id: 'sa-2' } } });
    expect(calls).toEqual(['account p1 sa-2']);
    const late = setUp({ changeSocialAccount: async () => Promise.reject(new Refused('Builtiz is posting this now. Nothing was changed.')) });
    expect(await changeAccount(late.deps, 'p1', 'sa-2')).toEqual({ ok: false, message: 'Builtiz is posting this now. Nothing was changed.' });
    const silent = setUp({ changeSocialAccount: async () => Promise.reject(new Error('offline')) });
    expect(await changeAccount(silent.deps, 'p1', 'sa-2')).toEqual({ ok: false, message: 'Builtiz did not answer. The post was not changed. Try again.' });
  });
});

describe('the place at the press', () => {
  const NONE = { last: null, drafts: {} };
  const CHANGED = 'Your social accounts changed. Nothing was scheduled. Check where this post goes, then try again.';
  const CHANGED_NOW = 'Your social accounts changed. Nothing was posted. Check where this post goes, then try again.';
  const row = (id: string, state: 'connected' | 'needs_reconnecting' | 'disconnected' = 'connected') => ({ id, state, network: 'bluesky' as const });
  const press = (shown: Parameters<typeof placeAtPress>[0]['shown'], accounts: ReturnType<typeof row>[], more: Partial<Parameters<typeof placeAtPress>[0]> = {}) =>
    placeAtPress({ shown, post: null, accounts, choices: NONE, draftId: 'd1', ...more });

  it('sends where the chip showed when the accounts just read give the same place', () => {
    expect(press({ id: null }, [])).toEqual({ ok: true, place: null });
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1')])).toEqual({ ok: true, place: row('sa-1') });
    expect(press({ id: 'sa-1' }, [row('sa-1')])).toEqual({ ok: true, place: row('sa-1') });
    // An account that needed reconnecting when the chip showed it still does: the post waits on hold, as the chip said.
    expect(press({ id: 'sa-1', state: 'needs_reconnecting' }, [row('sa-1', 'needs_reconnecting')])).toMatchObject({ ok: true });
    // The account picked in the chip is where it goes.
    expect(press({ id: 'sa-2', state: 'connected' }, [row('sa-1'), row('sa-2')], { picked: 'sa-2' })).toEqual({ ok: true, place: row('sa-2') });
  });

  it('sends nothing while the chip is not shown yet', () => {
    // Nothing changed: the accounts were only still being read, and the sentence says that.
    expect(press(null, [])).toEqual({ ok: false, place: null, message: PLACE_NOT_SHOWN });
    expect(press(null, [row('sa-1')])).toEqual({ ok: false, place: row('sa-1'), message: PLACE_NOT_SHOWN });
    expect(press(null, [row('sa-1')], { now: true })).toEqual({ ok: false, place: row('sa-1'), message: PLACE_NOT_SHOWN_NOW });
  });

  it('sends nothing when an account was connected meanwhile: the chip showed the test network', () => {
    expect(press({ id: null }, [row('sa-1')])).toEqual({ ok: false, place: row('sa-1'), message: CHANGED });
    expect(press({ id: null }, [row('sa-1')], { now: true })).toEqual({ ok: false, place: row('sa-1'), message: CHANGED_NOW });
  });

  it('sends nothing when the account shown was disconnected meanwhile', () => {
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1', 'disconnected')])).toEqual({ ok: false, place: null, message: CHANGED });
    expect(press({ id: 'sa-1', state: 'connected' }, [])).toEqual({ ok: false, place: null, message: CHANGED });
    // Another account takes its place: still not the one shown.
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1', 'disconnected'), row('sa-2')])).toEqual({ ok: false, place: row('sa-2'), message: CHANGED });
  });

  it('sends nothing when the account shown now needs reconnecting: the post would wait on hold, which the chip did not say', () => {
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1', 'needs_reconnecting')])).toEqual({ ok: false, place: row('sa-1', 'needs_reconnecting'), message: CHANGED });
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1', 'needs_reconnecting')], { now: true }).ok).toBe(false);
    // With another connected account the place itself moves there.
    expect(press({ id: 'sa-1', state: 'connected' }, [row('sa-1', 'needs_reconnecting'), row('sa-2')])).toEqual({ ok: false, place: row('sa-2'), message: CHANGED });
  });
});

describe('a post on hold', () => {
  const held = (state: 'connected' | 'needs_reconnecting' | 'disconnected') => post({ state: 'on_hold', network: 'bluesky', socialAccount: account(state), problem: state === 'disconnected' ? 'disconnected' : 'needs_reconnecting' });

  it('waits for its social account: no main button, Move to drafts in the menu, and its words are read-only', () => {
    for (const state of ['needs_reconnecting', 'disconnected'] as const) {
      expect(paneActions(snapshot({ post: held(state) }))).toEqual({ main: null, menu: ['move_to_drafts'], changed: false });
      expect(postPane(snapshot({ post: held(state) }))).toEqual({ editable: false, text: 'Hello', unposted: null, copy: false });
    }
  });

  it('is scheduled again like a failed post once its social account is connected again: its time passed while it waited', () => {
    expect(paneActions(snapshot({ post: held('connected') }))).toEqual({ main: 'schedule_again', menu: ['move_to_drafts'], changed: false });
    expect(postPane(snapshot({ post: held('connected'), text: 'Newer' }))).toEqual({ editable: true, text: 'Newer', unposted: null, copy: false });
  });

  it('set to another connected account in its chip, it is scheduled again for that one, with the words on screen', () => {
    expect(paneActions(snapshot({ post: held('needs_reconnecting') }), true)).toEqual({ main: 'schedule_again', menu: ['move_to_drafts'], changed: false });
    expect(postPane(snapshot({ post: held('needs_reconnecting'), text: 'Newer' }), true)).toEqual({ editable: true, text: 'Newer', unposted: null, copy: false });
    expect(paneActions(snapshot({ post: held('disconnected') }), true).main).toBe('schedule_again');
    // Only a post on hold: a scheduled or a posted one is not changed by it.
    expect(paneActions(snapshot({ post: post() }), true).main).toBe('change_time');
    expect(postPane(snapshot({ post: post({ state: 'posted' }) }), true).editable).toBe(false);
  });

  it('Schedule again and Post now send the account it was set to', async () => {
    const { deps } = setUp();
    await scheduleDraft(deps, saver({ post: held('needs_reconnecting') }), LATER, { id: 'sa-2', network: 'bluesky' });
    expect(vi.mocked(deps.api.schedule).mock.calls[0]![1]).toMatchObject({ socialAccountId: 'sa-2' });
    await postNow(deps, saver({ post: held('needs_reconnecting') }), { id: 'sa-2', network: 'bluesky' });
    expect(vi.mocked(deps.api.schedule).mock.calls[1]![1]).toEqual({ revision: 3, now: true, socialAccountId: 'sa-2' });
  });

  it('names draft words it does not have, and offers a copy, while it waits', () => {
    expect(postPane(snapshot({ post: held('needs_reconnecting'), text: 'Newer' }))).toEqual({
      editable: false,
      text: 'Hello',
      unposted: 'This post is on hold with its earlier text. Your changes are not in it.',
      copy: true,
    });
  });

  it('offers Move to drafts in a row, never Change time: it has no time to change until it is scheduled again', () => {
    expect(rowActions('on_hold')).toEqual(['move_to_drafts']);
  });

  it('has nothing to offer on leaving: only a scheduled post takes an Update', () => {
    expect(unappliedOnLeaving(snapshot({ post: held('needs_reconnecting'), text: 'Newer' }), LATER, NOW)).toBeNull();
  });
});

describe('a timer for a post far ahead', () => {
  it('is never set for longer than a browser keeps, so it does not fire at once', () => {
    const DAY = 24 * 3_600_000;
    expect(LONGEST_TIMER_MS).toBe(2_147_483_647);
    expect(nextTimerWait(40 * DAY)).toBe(LONGEST_TIMER_MS);
    expect(nextTimerWait(LONGEST_TIMER_MS + 1)).toBe(LONGEST_TIMER_MS);
    expect(nextTimerWait(20 * DAY)).toBe(20 * DAY);
    expect(nextTimerWait(0)).toBe(0);
    expect(nextTimerWait(-5)).toBe(0);
  });

  it('a post 40 days ahead is not "about to be posted": the wait is set again each time it fires, until its time is near', () => {
    const DAY = 24 * 3_600_000;
    const at = NOW + 40 * DAY;
    const far = { state: 'scheduled' as const, publishAt: new Date(at).toISOString() };
    let now = NOW;
    let fired = 0;
    for (;;) {
      const wait = msUntilSoon(far, now);
      if (wait === 0) break;
      expect(wait).toBeGreaterThan(0);
      now += nextTimerWait(wait!);
      fired += 1;
      expect(fired).toBeLessThan(5);
    }
    // 40 days is more than one timer keeps: it took 2, and "soon" is true only 20 seconds before the time.
    expect(fired).toBe(2);
    expect(now).toBe(at - SOON_MS);
  });
});

describe('an answer that arrives after another account signed in', () => {
  const second = { id: 'sa-2', network: 'bluesky' as const, handle: 'second.bsky.social', name: '', state: 'connected' as const };
  const onScreen = (theirs: () => boolean) => {
    const shown: Array<string | null> = [];
    return { shown, show: (p: Post) => void shown.push(p.socialAccount?.id ?? null), stillTheirs: theirs };
  };

  it('a changed social account shows at once, then as the API answered', async () => {
    const { deps } = setUp();
    const screen = onScreen(() => true);
    expect(await changeAccountOnScreen(deps, screen, post(), second)).toBeNull();
    expect(screen.shown).toEqual(['sa-2', 'sa-2']);
  });

  it('a refused change puts the post back as it was, with the API sentence', async () => {
    const { deps } = setUp({ changeSocialAccount: async () => Promise.reject(new Refused('Builtiz is posting this now. Nothing was changed.')) });
    const screen = onScreen(() => true);
    expect(await changeAccountOnScreen(deps, screen, post(), second)).toBe('Builtiz is posting this now. Nothing was changed.');
    expect(screen.shown).toEqual(['sa-2', null]);
  });

  it('touches no list: neither the answer nor the put-back is shown once the account changed', async () => {
    let signedIn = 'acc-1';
    const theirs = () => signedIn === 'acc-1';
    // The answer arrives after the account changed.
    let answer: (p: Post) => void = () => undefined;
    const slow = setUp({ changeSocialAccount: () => new Promise<Post>((resolve) => void (answer = resolve)) });
    const screen = onScreen(theirs);
    const waiting = changeAccountOnScreen(slow.deps, screen, post(), second);
    expect(screen.shown).toEqual(['sa-2']);
    signedIn = 'acc-2';
    answer(post({ network: 'bluesky', socialAccount: second }));
    await waiting;
    expect(screen.shown).toEqual(['sa-2']);
    // The same for a refusal: the first account's post is not put back into the second account's lists.
    signedIn = 'acc-1';
    let refuse: (problem: Error) => void = () => undefined;
    const refused = setUp({ changeSocialAccount: () => new Promise<Post>((_resolve, reject) => void (refuse = reject)) });
    const other = onScreen(theirs);
    const late = changeAccountOnScreen(refused.deps, other, post(), second);
    signedIn = 'acc-2';
    refuse(new Refused('Builtiz is posting this now. Nothing was changed.'));
    expect(await late).toBe('Builtiz is posting this now. Nothing was changed.');
    expect(other.shown).toEqual(['sa-2']);
  });

  it('sends and shows nothing when the account already changed before the press', async () => {
    const { deps, calls } = setUp();
    const screen = onScreen(() => false);
    expect(await changeAccountOnScreen(deps, screen, post(), second)).toBe('Builtiz did not answer. The post was not changed. Try again.');
    expect(screen.shown).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('the line of a post that is about to be posted', () => {
  it('is quiet while the Post now message offers Undo, and keeps its own button otherwise', () => {
    expect(aboutToPostLine({ network: 'bluesky' }, true)).toEqual({ words: 'Posting on Bluesky in a few seconds.', stop: false });
    expect(aboutToPostLine({ network: 'bluesky' }, false)).toEqual({ words: 'Posting on Bluesky in a few seconds.', stop: true });
    expect(aboutToPostLine({ network: 'test' }, true)).toEqual({ words: 'This will be posted in a few seconds.', stop: false });
  });
});
