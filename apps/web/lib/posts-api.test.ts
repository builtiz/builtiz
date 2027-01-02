import { readAccountWith } from './current-account';
import { listPosts, readEngagement } from './posts-api';
import { refusedForNotSignedIn } from './refused';
import type { Post } from '@builtiz/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { changePostTime, postAsPlanned, recoverMissedPost, schedulePost, updateAndMoveDraftPosts, updateDraftPosts } from './posts-api';

vi.mock('./refused', () => ({ refusedForNotSignedIn: vi.fn() }));

const input = {
  revision: 3, publishAt: '2026-12-19T12:00:00.000Z', socialAccountId: 'social',
  heldPostId: 'held', heldPublishAt: '2026-12-16T12:00:00.000Z', heldProblem: 'account_cannot_post',
} as const;
const replacement: Post = {
  id: 'new', draftId: 'draft', title: '', text: 'Release notes', state: 'scheduled', publishAt: input.publishAt,
  postedAt: null, network: 'bluesky', problem: null, changed: false, scheduledBy: null, url: null,
  socialAccount: { id: 'social', network: 'bluesky', handle: 'demo.bsky.social', name: '', state: 'connected' },
};
function reply(status: number, body: object) {
  const request = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', request);
  return request;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(refusedForNotSignedIn).mockClear();
  readAccountWith(() => null);
});

it('sends the restore review with Post as planned on the selected account', async () => {
  const request = reply(200, replacement);
  await expect(postAsPlanned('new', 'shown-review', 'owner')).resolves.toEqual(replacement);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/posts/new/post-as-planned', {
    method: 'POST', cache: 'no-store', body: JSON.stringify({ restoreReview: 'shown-review' }),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it('refuses a missing review without requesting a release', async () => {
  const request = reply(200, replacement);
  await expect(postAsPlanned('new', '', 'owner')).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ['posted history', () => listPosts('posted', null, 'owner')],
  ['engagement', () => readEngagement('post', 'owner')],
] as const)('keeps a late %s refusal from ending the next account’s session', async (_label, read) => {
  let account = 'owner';
  readAccountWith(() => account);
  reply(401, { message: 'Sign in to use Builtiz.' });

  const pending = read();
  account = 'next-owner';

  await expect(pending).rejects.toMatchObject({ status: 401 });
  expect(refusedForNotSignedIn).not.toHaveBeenCalled();
});

it('reports an engagement refusal when the same account is still signed in', async () => {
  readAccountWith(() => 'owner');
  reply(401, { message: 'Sign in to use Builtiz.' });

  await expect(readEngagement('post', 'owner')).rejects.toMatchObject({ status: 401 });
  expect(refusedForNotSignedIn).toHaveBeenCalledOnce();
});

it('uses only the reviewed retry route for a reviewed delivery, even if the server is older', async () => {
  const retry = {
    revision: 3, now: true as const, socialAccountIds: ['social'],
    retryReview: { postId: 'old', socialAccountId: 'social', network: 'bluesky' as const,
      state: 'failed' as const, problem: 'not_on_network' as const, publishAt: input.heldPublishAt },
  };
  const request = reply(404, { message: 'Not found.' });
  await expect(schedulePost('draft', retry, 'owner')).rejects.toMatchObject({ status: 404 });
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/retry-reviewed', {
    method: 'POST', cache: 'no-store', body: JSON.stringify(retry),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it('uses the reviewed schedule route for failed destinations without falling back to general scheduling', async () => {
  const reviewed = {
    revision: 3, now: true as const, socialAccountIds: ['social', 'fresh'],
    failedReviews: [{ postId: 'old', socialAccountId: 'social', network: 'bluesky' as const,
      state: 'failed' as const, problem: 'not_on_network' as const, publishAt: input.heldPublishAt }],
  };
  const request = reply(404, { message: 'Not found.' });
  await expect(schedulePost('draft', reviewed, 'owner')).rejects.toMatchObject({ status: 404 });
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/schedule-reviewed', {
    method: 'POST', cache: 'no-store', body: JSON.stringify(reviewed),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it('sends the original hold and the proposed time only to guarded recovery for this account', async () => {
  const answer = { posts: [replacement] };
  const request = reply(201, answer);
  await expect(recoverMissedPost('draft', input, 'owner')).resolves.toEqual(answer);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/recover-missed', {
    method: 'POST', cache: 'no-store', body: JSON.stringify(input),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it.each([404, 409])('keeps the %i refusal for review without a fallback request', async status => {
  const body = status === 409 ? { code: 'missed_post_changed', message: 'Post changed.' } : { message: 'Not found.' };
  const request = reply(status, body);
  await expect(recoverMissedPost('draft', input, 'owner')).rejects.toMatchObject({ status, sentence: body.message, code: body.code });
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  [200, [replacement]],
  [201, []],
  [201, [replacement, replacement]],
  [201, [{ ...replacement, draftId: 'other' }]],
  [201, [{ ...replacement, socialAccount: { ...replacement.socialAccount, id: 'other' } }]],
  [201, [{ ...replacement, id: input.heldPostId }]],
  [201, [{ ...replacement, publishAt: input.heldPublishAt }]],
] as const)('treats an ambiguous %i answer as unconfirmed', async (status, posts) => {
  const request = reply(status, { posts });
  await expect(recoverMissedPost('draft', input, 'owner')).rejects.toMatchObject({ status: 502, sentence: null });
  expect(request).toHaveBeenCalledOnce();
});

it('binds the saved revision to the reviewed posts and accounts, including the test network', async () => {
  const reviewed = [{ postId: 'new', socialAccountId: 'social' }, { postId: 'test', socialAccountId: null }];
  const answer = { updated: [replacement], kept: [] };
  const request = reply(200, answer);
  await expect(updateDraftPosts('draft', 3, reviewed, 'owner')).resolves.toEqual(answer);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/update-reviewed', {
    method: 'POST', cache: 'no-store', body: JSON.stringify({ revision: 3, reviewed }),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it.each([
  { updated: [], kept: [] },
  { updated: [replacement, replacement], kept: [] },
  { updated: [{ ...replacement, draftId: 'other' }], kept: [] },
  { updated: [{ ...replacement, id: 'other' }], kept: [] },
  { updated: [{ ...replacement, socialAccount: { ...replacement.socialAccount, id: 'other' } }], kept: [] },
  { updated: [replacement], kept: [{ ...replacement, id: 'kept', draftId: 'other' }] },
])('refuses an unconfirmed scheduled edit receipt without resending it (case %#)', async (answer) => {
  const request = reply(200, answer);
  await expect(updateDraftPosts('draft', 3, [{ postId: 'new', socialAccountId: 'social' }], 'owner')).rejects.toMatchObject({ status: 502 });
  expect(request).toHaveBeenCalledOnce();
});

it('does not retry an update after the revision or destinations changed', async () => {
  const request = reply(409, { message: 'Review the post again.' });
  await expect(updateDraftPosts('draft', 3, [{ postId: 'old', socialAccountId: 'social' }], 'owner')).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledOnce();
});

it.each([404, 405])('stops at the reviewed routes when the server responds %i', async (status) => {
  const request = reply(status, {});
  await expect(updateDraftPosts('draft', 3, [{ postId: 'new', socialAccountId: 'social' }], 'owner')).rejects.toMatchObject({ status });
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/update-reviewed', expect.anything());
  request.mockClear();

  await expect(changePostTime('new', input.publishAt, { network: 'bluesky', ifPublishAt: input.heldPublishAt, ifSocialAccountId: 'social' }, 'owner')).rejects.toMatchObject({ status });
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/posts/new/move-reviewed', expect.anything());
});

it.each(['social', null])('changes time only on the reviewed account %s at its previous time', async (ifSocialAccountId) => {
  const network = ifSocialAccountId ? 'bluesky' : 'test';
  const result = ifSocialAccountId ? replacement : { ...replacement, network, socialAccount: null };
  const request = reply(200, result);
  const ifPublishAt = '2026-12-19T10:00:00.000Z';
  await expect(changePostTime('new', input.publishAt, { network, ifPublishAt, ifSocialAccountId }, 'owner')).resolves.toEqual(result);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/posts/new/move-reviewed', {
    method: 'PATCH', cache: 'no-store', body: JSON.stringify({ publishAt: input.publishAt, ifPublishAt, ifSocialAccountId }),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it('does not treat an unknown real destination as a test post', async () => {
  const request = reply(200, replacement);
  await expect(changePostTime('new', input.publishAt, { network: 'bluesky', ifPublishAt: input.publishAt, ifSocialAccountId: null }, 'owner')).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});

it('does not offer Undo for an answer that names a different account', async () => {
  const request = reply(200, replacement);
  await expect(changePostTime('new', input.publishAt, { network: 'bluesky', ifPublishAt: input.publishAt, ifSocialAccountId: 'first' }, 'owner')).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledOnce();
});

it('does not offer Undo for a newer time read after the move committed', async () => {
  const request = reply(200, { ...replacement, publishAt: '2026-12-19T13:00:00.000Z' });
  await expect(changePostTime('new', input.publishAt, { network: 'bluesky', ifPublishAt: input.heldPublishAt, ifSocialAccountId: 'social' }, 'owner')).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledOnce();
});

it('accepts an equivalent instant returned with a different offset', async () => {
  const answer = { ...replacement, publishAt: '2026-12-19T04:00:00-08:00' };
  reply(200, answer);
  await expect(changePostTime('new', input.publishAt, { network: 'bluesky', ifPublishAt: input.heldPublishAt, ifSocialAccountId: 'social' }, 'owner')).resolves.toEqual(answer);
});

it('posts both changes and the reviewed time in the same request', async () => {
  const reviewed = [{ postId: 'new', socialAccountId: 'social', ifPublishAt: '2026-12-18T12:00:00.000Z' }];
  const answer = { updated: [replacement], kept: [] };
  const request = reply(200, answer);
  await expect(updateAndMoveDraftPosts('draft', 3, input.publishAt, reviewed, 'owner')).resolves.toEqual(answer);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/drafts/draft/update-and-move', {
    method: 'POST', cache: 'no-store',
    body: JSON.stringify({ revision: 3, publishAt: input.publishAt, reviewed }),
    headers: { 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'owner' },
  });
});

it.each([
  { updated: [] },
  { updated: [replacement, replacement] },
  { updated: [{ ...replacement, id: 'different' }] },
  { updated: [{ ...replacement, draftId: 'other' }] },
  { updated: [{ ...replacement, socialAccount: { ...replacement.socialAccount, id: 'other' } }] },
  { updated: [{ ...replacement, publishAt: input.heldPublishAt }] },
])('never offers Undo on an unconfirmed combined update %#', async ({ updated }) => {
  const reviewed = [{ postId: 'new', socialAccountId: 'social', ifPublishAt: input.heldPublishAt }];
  const request = reply(200, { updated, kept: [] });
  await expect(updateAndMoveDraftPosts('draft', 3, input.publishAt, reviewed, 'owner')).rejects.toMatchObject({ status: 502 });
  expect(request).toHaveBeenCalledOnce();
});
