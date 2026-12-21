import type { Post } from '@builtiz/contracts';
import { describe, expect, it, vi } from 'vitest';
import { LONGEST_TIMER_MS, nextTimerWait, postingSoonWords, pressesMainButton, POSTING_SOON, NOT_POSTED_IN_DRAFTS, moveToDrafts, refuseText, scheduledSentence, scheduledAllSentence, alsoHeldSentence, movedSentence, planHoldSentence, rowActions, heldInsteadOfPosting, undoMoveToDrafts, type ActionApi, type ActionDeps, msUntilSoon, SOON_MS, planRoomNote } from './schedule-actions';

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
  scheduledBy: null,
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

describe('Change time, Move to drafts and Undo', () => {
  it('show the API’s sentence when posting already started', async () => {
    const posting = 'Builtiz is posting this now. Nothing was changed.';
    const { deps } = setUp({ cancel: async () => Promise.reject(new Refused(posting)), changeTime: async () => Promise.reject(new Refused(posting)) });
    expect(await moveToDrafts(deps, 'p1')).toEqual({ ok: false, message: posting });
  });

  it('asks the person to check when a Move to drafts reply is missing', async () => {
    const { deps } = setUp({ cancel: async () => Promise.reject(new Error('offline')) });
    expect(await moveToDrafts(deps, 'p1')).toEqual({
      ok: false, uncertain: true, message: "Builtiz couldn't confirm the move to drafts. Open the post to check its status.",
    });
  });

  it('asks the person to check after an uncertain Undo of Move to drafts', async () => {
    const { deps } = setUp({ restore: async () => Promise.reject(new Error('offline')) });
    expect(await undoMoveToDrafts(deps, 'p1')).toEqual({
      ok: false, uncertain: true, message: "Builtiz couldn't confirm the undo. Open the post to check its status.",
    });
  });

  it('returns the confirmed restored post or the API’s refusal', async () => {
    const { deps, calls } = setUp();
    expect(await undoMoveToDrafts(deps, 'p1')).toEqual({ ok: true, value: post() });
    expect(calls).toEqual(['restore p1']);
    const message = 'The post was not scheduled again.';
    const { deps: refused } = setUp({ restore: async () => Promise.reject(new Refused(message)) });
    expect(await undoMoveToDrafts(refused, 'p1')).toEqual({ ok: false, message });
  });
});

describe('what a row offers', () => {

  it('is Change time while scheduled, Schedule again for a failed post, and nothing once posting started', () => {
    expect(rowActions({ state: 'scheduled' })).toEqual(['change_time', 'move_to_drafts']);
    expect(rowActions({ state: 'failed' })).toEqual(['schedule_again', 'move_to_drafts']);
    expect(rowActions({ state: 'posting' })).toEqual([]);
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

  it('say the plan, never a reconnect, for a post a move or an Undo left waiting for the plan', () => {
    const held = { ...post({ network: 'x' }), state: 'on_hold' as const, problem: 'needs_plan' as const, planUntil: '2026-12-14T17:30:00.000Z' };
    const why = 'Your plan does not cover this X post in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.';
    expect(scheduledSentence(held, LA, NOW)).toBe(`On hold. ${why}`);
    expect(movedSentence(held, LA, NOW)).toBe(`Moved to Sun, Nov 22, 9:00 AM (Los Angeles time), and on hold. ${why}`);
    expect(planHoldSentence(held, LA, NOW)).toBe(`On hold. ${why}`);
    // The same on another network than X, by its name: no count is named, since which one held it is not known here.
    expect(scheduledSentence({ ...held, network: 'bluesky' }, LA, NOW)).toBe(`On hold. ${why.replace('this X post', 'this Bluesky post')}`);
    // No month from the API (a plan with no X): no promise that moving a post helps.
    const { planUntil: _none, ...bare } = held;
    expect(scheduledSentence(bare, LA, NOW)).toBe('On hold. Your plan does not cover this X post. Nothing was posted. Review Plan & billing or move it to drafts.');
    // The Undo of Move to drafts has no time zone to say the day in.
    expect(planHoldSentence(held, null, NOW)).toBe('On hold. Your plan does not cover this X post in its month. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.');
    // Among several posts, it names itself.
    expect(scheduledAllSentence([post({ network: 'bluesky' }), held], LA, NOW)).toBe(`Scheduled for Sun, Nov 22, 9:00 AM (Los Angeles time) on Bluesky. The X post is on hold. ${why}`);
    // A post that waits or is held for another reason has no such sentence.
    expect(planHoldSentence(post({ network: 'x' }), LA, NOW)).toBeNull();
  });

  it('never promise that a reconnect helps when the network blocks the account', () => {
    const blocked = { ...post(), state: 'on_hold' as const, network: 'bluesky' as const, problem: 'account_cannot_post' as const };
    expect(scheduledSentence(blocked, LA, NOW)).toBe("On hold. Bluesky says this account can't post right now.");
    expect(heldInsteadOfPosting(blocked)).toBe("On hold. Bluesky says this account can't post right now. Nothing was posted.");
    expect(heldInsteadOfPosting({ network: 'bluesky', problem: 'needs_reconnecting' })).toBe('On hold until you reconnect Bluesky. Nothing was posted.');
    expect(heldInsteadOfPosting({ network: 'bluesky' })).toBe('On hold until you reconnect Bluesky. Nothing was posted.');
  });
});

describe('Post now', () => {
  it('says how long until the post goes out', () => {
    expect(POSTING_SOON).toBe('Posting in 15 seconds.');
    expect(postingSoonWords(post())).toBe('Posting in 15 seconds.');
    expect(postingSoonWords(post({ network: 'bluesky' }))).toBe('Posting on Bluesky in 15 seconds.');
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

describe('where a post goes', () => {
  it('counts the text by the rules of the network it goes to: 300 as people see them on Bluesky, 280 on the test network', async () => {
    expect(refuseText('a'.repeat(300), 'bluesky')).toBeNull();
    // On a social account the sentence names the network, as the API's does.
    expect(refuseText('a'.repeat(301), 'bluesky')).toBe('Cut 1 character to post this on Bluesky.');
    expect(refuseText('a'.repeat(312), 'bluesky')).toBe('Cut 12 characters to post this on Bluesky.');
    expect(refuseText('https://a0.example https://a1.example https://a2.example https://a3.example https://a4.example https://a5.example', 'threads')).toBe('Remove 1 link to post this on Threads.');
    expect(refuseText('https://a0.example https://a1.example https://a2.example https://a3.example https://a4.example https://a5.example https://a6.example', 'threads')).toBe('Remove 2 links to post this on Threads.');
    // A family emoji is 1 character as a person sees it, and several as the test network counts.
    expect(refuseText('👨‍👩‍👧'.repeat(301), 'bluesky')).toBe('Cut 1 character to post this on Bluesky.');
    expect(refuseText('👨‍👩‍👧'.repeat(100), 'bluesky')).toBeNull();
    expect(refuseText('a'.repeat(290), 'test')).toBe('Cut 10 characters to post this.');
  });
});

describe('a post on hold', () => {
  const LA = 'America/Los_Angeles';
  it('offers Move to drafts in a row, never Change time: it has no time to change until it is scheduled again', () => {
    expect(rowActions({ state: 'on_hold', problem: 'needs_reconnecting', publishAt: new Date(NOW + 3_600_000).toISOString() }, NOW)).toEqual(['move_to_drafts']);
    expect(rowActions({ state: 'on_hold', problem: 'posting_paused', publishAt: new Date(NOW + 3_600_000).toISOString() }, NOW)).toEqual(['move_to_drafts']);
    expect(rowActions({ state: 'on_hold', problem: 'account_cannot_post', publishAt: new Date(NOW + 3_600_000).toISOString() }, NOW)).toEqual(['move_to_drafts']);
  });

  it('waiting for the plan ahead of its time also offers Change time (a time with room posts it); past its time, Move to drafts only', () => {
    expect(rowActions({ state: 'on_hold', problem: 'needs_plan', publishAt: new Date(NOW + 1_000).toISOString(), planUntil: '2027-01-14T17:30:00.000Z' }, NOW)).toEqual(['change_time', 'move_to_drafts']);
    // No month's end from the API (an X post on a plan with no X): no new time would post it.
    expect(rowActions({ state: 'on_hold', problem: 'needs_plan', publishAt: new Date(NOW + 1_000).toISOString() }, NOW)).toEqual(['move_to_drafts']);
    expect(rowActions({ state: 'on_hold', problem: 'needs_plan', publishAt: new Date(NOW).toISOString() }, NOW)).toEqual(['move_to_drafts']);
    expect(rowActions({ state: 'on_hold', problem: 'needs_plan', publishAt: new Date(NOW - 1_000).toISOString() }, NOW)).toEqual(['move_to_drafts']);
  });

  it('a change that left other posts waiting for the plan says which: one by its network and time, several by their count; none for posts sent back to waiting', () => {
    const held = { state: 'on_hold' as const, problem: 'needs_plan' as const, network: 'x' as const, publishAt: '2026-11-22T17:00:00.000Z', planUntil: '2026-12-14T17:30:00.000Z' };
    expect(alsoHeldSentence([held], LA, NOW)).toBe('Your X post for Sun, Nov 22, 9:00 AM (Los Angeles time) is now on hold. Your plan does not cover it in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.');
    // With no month from the API (a plan with no X), nothing is promised.
    expect(alsoHeldSentence([{ ...held, planUntil: undefined }], LA, NOW)).toBe('Your X post for Sun, Nov 22, 9:00 AM (Los Angeles time) is now on hold. Your plan does not cover it. Nothing was posted. Move it to drafts.');
    // Two posts; one post on two accounts is one post.
    expect(alsoHeldSentence([{ ...held, draftId: 'd1' }, { ...held, draftId: 'd2', network: 'bluesky' as const }], LA, NOW)).toBe('2 other posts are now on hold. Your plan does not cover them in their month. Builtiz posts each at its time if your plan covers it by then. You can change their times, or move them to drafts.');
    // One can take a new time and one cannot: neither is told its only step is a move to drafts.
    expect(alsoHeldSentence([{ ...held, draftId: 'd1' }, { ...held, draftId: 'd2', planUntil: undefined }], LA, NOW)).toBe('2 other posts are now on hold. Your plan does not cover them. Nothing was posted. You can change the time of some, or move them to drafts.');
    // None can: a plan with no X.
    expect(alsoHeldSentence([{ ...held, draftId: 'd1', planUntil: undefined }, { ...held, draftId: 'd2', planUntil: undefined }], LA, NOW)).toBe('2 other posts are now on hold. Your plan does not cover them. Nothing was posted. Move them to drafts.');
    expect(alsoHeldSentence([{ ...held, draftId: 'd1' }, { ...held, draftId: 'd1', network: 'bluesky' as const }], LA, NOW)).toBe('Another post for Sun, Nov 22, 9:00 AM (Los Angeles time) is now on hold. Your plan does not cover it in the month ending Mon, Dec 14, 9:30 AM. Builtiz posts it at its time if your plan covers it by then. You can change its time, or move it to drafts.');
    // Change time says from which day the plan covers a time; nothing for a post that is not held for the plan.
    expect(planRoomNote([held], LA, NOW)).toBe('Your plan does not cover more posts in the month ending Mon, Dec 14, 9:30 AM. Choose a time after that.');
    expect(planRoomNote([held, { ...held, network: 'bluesky' as const, planUntil: '2026-12-20T17:30:00.000Z' }], LA, NOW)).toBe('Your plan does not cover more posts in the month ending Sun, Dec 20, 9:30 AM. Choose a time after that.');
    expect(planRoomNote([{ ...held, state: 'scheduled' as const, problem: null }], LA, NOW)).toBeNull();
    expect(alsoHeldSentence([{ ...held, state: 'scheduled' as const, problem: null }], LA, NOW)).toBeNull();
    expect(alsoHeldSentence([{ ...held, problem: 'needs_reconnecting' as const }], LA, NOW)).toBeNull();
    expect(alsoHeldSentence([], LA, NOW)).toBeNull();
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
