import type { DraftSummary, PostPage, PostSummary, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { failureAction, nextDashboardAction, upcomingForAccount } from './dashboard-actions';

const now = Date.parse('2026-12-10T12:00:00Z');
const account: Pick<SocialAccount, 'id' | 'state' | 'signInEndsAt'> = { id: 'a1', state: 'connected', signInEndsAt: null };
const draft: DraftSummary = { id: 'd1', title: 'My update', excerpt: 'Words', updatedAt: '2026-12-10T11:00:00Z' };
const row = (more: Partial<PostSummary> = {}): PostSummary => ({
  id: 'p1', draftId: 'd1', title: 'My update', excerpt: '', network: 'bluesky',
  publishAt: '2026-12-11T12:00:00Z', postedAt: null, state: 'scheduled', problem: null,
  socialAccount: { id: 'a1', name: 'My account', handle: 'my.example', network: 'bluesky', state: 'connected' },
  url: null, changed: false, scheduledBy: null, ...more,
});

const page = (posts: PostSummary[], next: string | null = null): PostPage =>
  ({ posts, total: new Set(posts.map((post) => post.draftId)).size, next });

describe('dashboard actions', () => {
  it('links a single failed draft even if several destinations failed', () => {
    const failed = row({ state: 'failed' });
    expect(failureAction(page([failed, row({ id: 'p2', state: 'failed' })]))).toEqual({
      href: '/drafts/d1?view=failed', label: 'Review failed post', detail: 'My update · Bluesky',
    });
  });
  it('keeps the failed list when the exact draft is unknown', () => {
    expect(failureAction(null).href).toBe('/?view=failed');
    expect(failureAction(page([])).href).toBe('/?view=failed');
    expect(failureAction(page([row({ state: 'failed' }), row({ draftId: 'd2', state: 'failed' })]))).toEqual({
      href: '/?view=failed', label: 'Review failed posts',
    });
  });
  it('surfaces approvals first, then lets the person continue the last draft', () => {
    expect(nextDashboardAction({ waiting: [], approvals: 1, drafts: [draft] }, now)?.href).toBe('/approvals');
    expect(nextDashboardAction({ waiting: [], approvals: 0, drafts: [draft] }, now)).toEqual({
      kind: 'draft', href: '/drafts/d1', label: 'Continue writing', title: 'My update', at: draft.updatedAt,
    });
    expect(nextDashboardAction({ waiting: [], approvals: 0, drafts: [] }, now)).toBeNull();
  });
  it('puts delivery checks ahead of approvals without guessing that nothing went out', () => {
    const input = { waiting: [row({ state: 'checking', problem: 'unclear' })], drafts: [draft], approvals: 2 };
    const failedPost = page([row({ state: 'failed' })]);
    expect(nextDashboardAction({ ...input, failed: 1, failedPost }, now)).toMatchObject({ kind: 'delivery', href: '/drafts/d1?view=failed' });
    expect(nextDashboardAction({ ...input, failed: 3, failedPost }, now)?.href).toBe('/?view=failed');
    expect(nextDashboardAction(input, now)).toMatchObject({ kind: 'attention', href: '/drafts/d1?view=scheduled' });
    expect(nextDashboardAction({ ...input, waiting: [] }, now)).toMatchObject({ kind: 'review', title: '2 drafts are ready to review' });
  });
  it('offers a scheduled record only when it is the next known event', () => {
    const next = (post: PostSummary) => nextDashboardAction({ waiting: [post], drafts: [], approvals: 0 }, now);
    expect(next(row())).toMatchObject({ kind: 'upcoming', at: row().publishAt, href: '/drafts/d1?view=scheduled' });
    expect(next(row({ state: 'posting' }))).toBeNull();
    expect(next(row({ publishAt: '2026-12-10T10:00:00Z' }))).toBeNull();
  });
  it('counts only scheduled future posts for the named account', () => {
    const others = [row({ publishAt: '2026-12-10T11:00:00Z' }), row({ state: 'on_hold' }), row({ socialAccount: null })];
    expect(upcomingForAccount(account, page([row(), ...others]), now)).toEqual({
      label: '1 upcoming post', href: '/drafts/d1?view=scheduled',
    });
    expect(upcomingForAccount(account, page(others), now)).toEqual({ label: 'No upcoming posts' });
  });
  it('uses a lower bound for a partial page and never claims zero from an unknown list', () => {
    expect(upcomingForAccount(account, page([row()], 'next'), now)).toEqual({
      label: 'At least 1 upcoming post', href: '/?view=scheduled',
    });
    expect(upcomingForAccount(account, page([], 'next'), now)).toBeNull();
    expect(upcomingForAccount(account, null, now)).toBeNull();
  });
  it('identifies the affected post after an account sign-in ends', () => {
    const limited = { ...account, signInEndsAt: '2026-12-11T12:00:00Z' };
    expect(upcomingForAccount(limited, page([row()]), now)).toEqual({
      label: '1 upcoming post scheduled after sign-in ends', href: '/drafts/d1?view=scheduled',
    });
  });
});
