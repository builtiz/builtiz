import type { PostSummary } from '@builtiz/contracts';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiRefusal } from './posts-api';
import { giveNewTimesNow } from './social-post-actions';

const m = vi.hoisted(() => ({
  owner: 'owner', list: vi.fn(), schedule: vi.fn(), counts: vi.fn(), placed: vi.fn(),
  lists: vi.fn(), calendar: vi.fn(), accounts: vi.fn(), say: vi.fn(), failure: vi.fn(),
}));
vi.mock('./session-store', () => ({ theSession: () => ({ stillSignedInAs: (owner: string) => owner === m.owner }) }));
vi.mock('./drafts-api', async original => ({ ...await original<object>(), readDraft: async () => ({ revision: 1 }) }));
vi.mock('./posts-api', async original => ({
  ...await original<object>(), listPosts: m.list, listPostRange: async () => ({ posts: [] }), schedulePost: m.schedule,
}));
vi.mock('./posts-store', () => ({ loadCounts: m.counts, postScheduledAgain: m.placed, refreshPostLists: m.lists }));
vi.mock('./calendar-store', () => ({ refreshCalendar: m.calendar }));
vi.mock('./social-accounts-store', () => ({ loadSocialAccounts: m.accounts }));
vi.mock('./use-draft-saver', () => ({ setOpenDraftPost: vi.fn() }));
vi.mock('./toasts', () => ({ say: m.say, failureToast: m.failure }));

const held = (id: string): PostSummary => ({
  id, draftId: id, title: '', excerpt: '', state: 'on_hold', publishAt: '2026-01-01T12:00:00Z',
  postedAt: null, network: 'bluesky', problem: 'needs_reconnecting', changed: false, scheduledBy: null, url: null,
  socialAccount: { id: 'sa', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' },
});

beforeEach(() => {
  vi.resetAllMocks();
  m.owner = 'owner';
});

it.each(['notice', 'reconnect'])('refreshes once after a lost reply from the %s, without retrying', async source => {
  const posts = [held('a'), held('b')];
  m.list.mockResolvedValue({ posts, next: null });
  if (source === 'reconnect') m.schedule.mockResolvedValueOnce({ posts: [{ ...posts[0], state: 'scheduled' }] });
  m.schedule.mockRejectedValue(new ApiRefusal(0, null));
  await giveNewTimesNow('owner', 'UTC', source === 'notice' ? { posts } : { accountId: 'sa' });
  expect(m.schedule).toHaveBeenCalledTimes(source === 'notice' ? 1 : 2);
  expect(m.placed).toHaveBeenCalledTimes(source === 'notice' ? 0 : 1);
  for (const refresh of [m.lists, m.calendar, m.accounts]) expect(refresh).toHaveBeenCalledOnce();
  expect(m.counts).not.toHaveBeenCalled(); // refreshPostLists handles counts.
  expect(m.say).not.toHaveBeenCalled();
  expect(m.failure).toHaveBeenCalledExactlyOnceWith(source === 'notice'
    ? "Builtiz didn't confirm your request. Reload Calendar to check before trying again."
    : "1 of 2 posts is scheduled again. Builtiz didn't confirm the next request. Check Calendar before scheduling any more.");
});

it('leaves another signed-in account alone after losing the reply', async () => {
  m.schedule.mockImplementationOnce(async () => {
    m.owner = 'other';
    throw new ApiRefusal(0, null);
  });
  await giveNewTimesNow('owner', 'UTC', { posts: [held('a')] });
  expect(m.schedule).toHaveBeenCalledOnce();
  for (const action of [m.placed, m.counts, m.lists, m.calendar, m.accounts, m.say, m.failure]) expect(action).not.toHaveBeenCalled();
});

it.each([
  ['posted', null, 'connected', 'was already published'],
  ['on_hold', 'needs_plan', 'needs_reconnecting', 'is on hold'],
])('refreshes an existing %s row without claiming it needs reconnecting', async (state, problem, accountState, status) => {
  const post = held('a');
  m.schedule.mockResolvedValueOnce({ existed: true, posts: [{ ...post, state, problem, socialAccount: { ...post.socialAccount, state: accountState } }] });
  await giveNewTimesNow('owner', 'UTC', { posts: [post, held('b')] });
  expect(m.schedule).toHaveBeenCalledOnce();
  expect(m.placed).toHaveBeenCalledOnce();
  for (const refresh of [m.lists, m.calendar, m.accounts]) expect(refresh).toHaveBeenCalledOnce();
  expect(m.say).not.toHaveBeenCalled();
  expect(m.failure).toHaveBeenCalledExactlyOnceWith(`Your Bluesky post ${status}. Check Calendar for details. We left the rest unchanged.`);
});

it('does not mention remaining posts after the last result', async () => {
  const post = held('a');
  m.schedule.mockResolvedValueOnce({ existed: true, posts: [{ ...post, state: 'posted', problem: null }] });
  await giveNewTimesNow('owner', 'UTC', { posts: [post] });
  expect(m.failure).toHaveBeenCalledExactlyOnceWith('Your Bluesky post was already published. Check Calendar for details.');
});
