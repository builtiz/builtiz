import type { ApprovalDraft, Post, ScheduledOne } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { approveItems, approveLabel, NO_ACCOUNT, NO_TIME, nothingReady, postsBack, postsMade, resultWords, rowProblem, startingAt, undoneWords } from './approvals';

const NOW = Date.parse('2026-12-04T17:00:00Z');
const draft = (id: string, more: Partial<ApprovalDraft> = {}): ApprovalDraft => ({
  id,
  title: '',
  excerpt: 'Shipped it',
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

  it('names its button and says why a press did nothing', () => {
    expect(approveLabel(1)).toBe('Approve 1');
    expect(approveLabel(30)).toBe('Approve all 30');
    expect(nothingReady(2, 2)).toBe('You skipped every draft. Nothing was scheduled.');
    expect(nothingReady(2, 0)).toBe('Choose a time and where each post goes first. Nothing was scheduled.');
  });

  it('says how many were scheduled and how many need the person', () => {
    const post = (id: string, state: Post['state'] = 'scheduled') => ({ id, state }) as Post;
    const done: ScheduledOne = { id: 'a', outcome: 'scheduled', posts: [post('p1'), post('p2', 'posted')], leftOut: [] };
    const refused: ScheduledOne = { id: 'b', outcome: 'refused', reason: 'No.' };
    expect(resultWords([done])).toBe('Scheduled 1 post.');
    expect(resultWords([done, done, refused])).toBe('Scheduled 2 posts. 1 post needs you.');
    expect(resultWords([refused, refused])).toBe('Nothing was scheduled. 2 posts need you.');
    expect(postsMade([done, refused])).toEqual([{ id: 'p1', draftId: 'a' }]);
    expect(undoneWords(3, 0)).toBe('Moved 3 posts back. They wait here again.');
    expect(undoneWords(1, 1)).toBe('Moved 1 post back. Builtiz is already posting 1 post, so it stays.');
  });

  it('counts the Undo as a person counts posts: one draft on two accounts is one post', () => {
    const made = [
      { id: 'p1', draftId: 'a' },
      { id: 'p2', draftId: 'a' },
      { id: 'p3', draftId: 'b' },
    ];
    expect(postsBack(made, { canceled: ['p1', 'p2', 'p3'], kept: [] })).toEqual({ canceled: 2, kept: 0 });
    expect(postsBack(made, { canceled: ['p1', 'p3'], kept: [{ id: 'p2', reason: 'x' }] })).toEqual({ canceled: 1, kept: 1 });
  });
});
