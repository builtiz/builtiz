import type { ApprovalDraft, Post, ScheduledOne } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { approveItems, approveLabel, keptKey, moreWords, readKept, writeKept, NO_ACCOUNT, NO_TIME, nothingReady, postsBack, postsMade, resultWords, rowProblem, startingAt, undoneWords } from './approvals';

const NOW = Date.parse('2026-12-04T17:00:00Z');
const Z = 'America/New_York';
const NOW_ISO = '2026-12-05T17:00:00.000Z';
const draft = (id: string, more: Partial<ApprovalDraft> = {}): ApprovalDraft => ({
  id,
  title: '',
  excerpt: 'Shipped it',
  text: 'Shipped it',
  versions: {},
  revision: 2,
  socialAccountIds: ['s1'],
  proposedPublishAt: null,
  writtenBy: 'Claude',
  createdAt: '2026-12-04T16:00:00.000Z',
  ...more,
});

describe('the time a row starts with', () => {
  it('is the proposed time while it is far enough ahead, else none', () => {
    expect(startingAt(draft('a', { proposedPublishAt: '2026-12-05T09:00:00.000Z' }), NOW)).toBe(Date.parse('2026-12-05T09:00:00.000Z'));
    expect(startingAt(draft('a', { proposedPublishAt: '2026-12-04T16:59:00.000Z' }), NOW)).toBeNull();
    // Just inside the 2 minutes Builtiz needs: offered empty, not refused later.
    expect(startingAt(draft('a', { proposedPublishAt: new Date(NOW + 119_000).toISOString() }), NOW)).toBeNull();
    expect(startingAt(draft('a', { proposedPublishAt: new Date(NOW + 120_000).toISOString() }), NOW)).toBe(NOW + 120_000);
    expect(startingAt(draft('a'), NOW)).toBeNull();
  });
});

describe('Approve all', () => {
  it('sends each row that can go, in order, and leaves out skipped rows and rows that need the person', () => {
    const rows = [draft('a'), draft('b'), draft('c', { socialAccountIds: [] }), draft('d')];
    const at = NOW + 3_600_000;
    const times = new Map<string, number | null>([['a', at], ['b', at], ['c', at], ['d', null]]);
    expect(approveItems(rows, times, new Set(['b']), NOW)).toEqual([{ id: 'a', revision: 2, publishAt: new Date(at).toISOString(), socialAccountIds: ['s1'] }]);
    expect(rowProblem(rows[2]!, at, NOW)).toBe(NO_ACCOUNT);
    expect(rowProblem(rows[3]!, null, NOW)).toBe(NO_TIME);
    expect(rowProblem(rows[0]!, NOW - 1, NOW)).toMatch(/passed/);
  });

  it('leaves out a row refused at the last press, and keeps the choices for the tab, for its own account only', () => {
    const at = NOW + 3_600_000;
    expect(approveItems([draft('a')], new Map([['a', at]]), new Set(), NOW, new Set(['a']))).toEqual([]);
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    writeKept(storage, 'acc-1', { times: [['a', at], ['b', null]], skipped: ['c'] });
    expect(readKept(storage, 'acc-1')).toEqual({ times: [['a', at], ['b', null]], skipped: ['c'] });
    expect(readKept(storage, 'acc-2')).toEqual({ times: [], skipped: [] });
    kept.set(keptKey('acc-3'), '{"times":[["a","x"]],"skipped":[1]}');
    expect(readKept(storage, 'acc-3')).toEqual({ times: [], skipped: [] });
    expect(readKept(null, 'acc-1')).toEqual({ times: [], skipped: [] });
  });

  it('names its button and says why a press did nothing', () => {
    expect(approveLabel(1, 1)).toBe('Approve 1');
    expect(approveLabel(30, 30)).toBe('Approve all 30');
    expect(approveLabel(2, 5)).toBe('Approve 2');
    expect(approveLabel(0, 5)).toBe('Approve all');
    expect(moreWords(1)).toBe('1 more waits. They appear here after you approve these.');
    expect(nothingReady(2, 2)).toBe('You skipped every draft. Nothing was scheduled.');
    expect(nothingReady(2, 0)).toBe('Choose a time and where each post goes first. Nothing was scheduled.');
    expect(nothingReady(2, 1, 1)).toBe('Each draft left needs a change first. Its reason is under it. Nothing was scheduled.');
  });

  it('says how many were scheduled and how many need the person', () => {
    const post = (id: string, state: Post['state'] = 'scheduled') => ({ id, state }) as Post;
    const done: ScheduledOne = { id: 'a', outcome: 'scheduled', posts: [post('p1'), post('p2', 'posted')], leftOut: [] };
    const refused: ScheduledOne = { id: 'b', outcome: 'refused', reason: 'No.' };
    expect(resultWords([done], Z, NOW)).toBe('Scheduled 1 post.');
    expect(resultWords([done, done, refused], Z, NOW)).toBe('Scheduled 2 posts. 1 post needs you.');
    expect(resultWords([refused, refused], Z, NOW)).toBe('Nothing was scheduled. 2 posts need you.');
    expect(postsMade([done, refused])).toEqual([{ id: 'p1', draftId: 'a', keepsOthers: false }]);
    expect(undoneWords(3, 0)).toBe('Moved 3 posts back. They wait here again.');
    expect(undoneWords(1, 1)).toBe('Moved 1 post back. 1 post was already posting or posted, so it was not moved.');
    expect(undoneWords(0, 2)).toBe('Nothing was moved back. 2 posts were already posting or posted, so they were not moved.');
    const held: ScheduledOne = { id: 'c', outcome: 'scheduled', posts: [post('p4', 'on_hold')], leftOut: [] };
    const left: ScheduledOne = { id: 'd', outcome: 'scheduled', posts: [post('p5')], leftOut: [{ socialAccountId: 's', problem: 'day_full', until: null, reason: 'This X account has no posts left for that day. Choose another day.' } as ScheduledOne extends { leftOut: Array<infer L> } ? L : never] };
    expect(resultWords([held, left], Z, NOW)).toBe('Scheduled 2 posts. 1 post is on hold until you reconnect its social account. This X account has no posts left for that day. Choose another day.');
  });

  it('says a draft scheduled before the press (another tab, an assistant) as its post stands, and keeps it out of the Undo', () => {
    const post = (id: string) => ({ id, state: 'scheduled' }) as Post;
    const done: ScheduledOne = { id: 'a', outcome: 'scheduled', posts: [post('p1')], leftOut: [] };
    const already = (state: Post['state'], publishAt: string | null = null): ScheduledOne => ({ id: 'b', outcome: 'already', state, publishAt, leftOut: [] });
    expect(resultWords([already('scheduled', '2026-12-09T15:00:00.000Z')], Z, NOW)).toBe('1 post was already scheduled for Wed, Dec 9, 10:00 AM, so nothing was changed.');
    // On hold: its time may have passed, so none is said.
    expect(resultWords([already('on_hold')], Z, NOW)).toBe('1 post was already scheduled and is on hold until you reconnect its social account, so nothing was changed.');
    expect(resultWords([already('posting')], Z, NOW)).toBe('1 post was already posting, so nothing was changed.');
    expect(resultWords([already('checking')], Z, NOW)).toBe('1 post was already posting, so nothing was changed.');
    expect(resultWords([already('posted')], Z, NOW)).toBe('1 post was already posted, so nothing was changed.');
    expect(resultWords([done, already('posted'), already('scheduled', NOW_ISO)], Z, NOW)).toBe('Scheduled 1 post. 2 posts were already scheduled or posted, so nothing was changed for them. Open Scheduled to see them.');
    expect(postsMade([done, already('scheduled')])).toEqual([{ id: 'p1', draftId: 'a', keepsOthers: false }]);
    expect(postsMade([already('scheduled')])).toEqual([]);
  });

  it('counts the Undo as a person counts posts: one draft on two accounts is one post', () => {
    const made = [
      { id: 'p1', draftId: 'a', keepsOthers: false },
      { id: 'p2', draftId: 'a', keepsOthers: false },
      { id: 'p3', draftId: 'b', keepsOthers: false },
    ];
    expect(postsBack(made, { canceled: ['p1', 'p2', 'p3'], kept: [] })).toEqual({ canceled: 2, kept: 0, stillScheduled: 0 });
    expect(postsBack(made, { canceled: ['p1', 'p3'], kept: [{ id: 'p2', reason: 'x' }] })).toEqual({ canceled: 1, kept: 1, stillScheduled: 0 });
  });

  it("says a post that keeps another's posts stays in Scheduled after the Undo, never that it waits here again", () => {
    const made = [
      { id: 'p1', draftId: 'a', keepsOthers: true },
      { id: 'p2', draftId: 'b', keepsOthers: false },
    ];
    const back = postsBack(made, { canceled: ['p1', 'p2'], kept: [] });
    expect(back).toEqual({ canceled: 1, kept: 0, stillScheduled: 1 });
    expect(undoneWords(back.canceled, back.kept, back.stillScheduled)).toBe('Moved 1 post back. It waits here again. Moved 1 post back from the social accounts you approved. It stays in Scheduled on the ones it had before.');
    expect(undoneWords(0, 1, 2)).toBe('Moved 2 posts back from the social accounts you approved. They stay in Scheduled on the ones they had before. 1 post was already posting or posted, so it was not moved.');
    const { keepsOthers } = postsMade([{ id: 'a', outcome: 'scheduled', posts: [{ id: 'p1', state: 'scheduled' } as Post], leftOut: [], keepsOthers: true }])[0]!;
    expect(keepsOthers).toBe(true);
  });
});
