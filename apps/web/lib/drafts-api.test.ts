import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { ACCOUNT_HEADER, chooseSocialAccounts, createDraft, deleteDraft, listDrafts, restoreDraft, saveDraft } from './drafts-api';

const draft = { id: 'd1', title: '', text: '', versions: {}, socialAccountIds: [], revision: 1, createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z', posts: [] };

/** Every call made, with the account it named. */
function watchCalls() {
  const calls: Array<{ method: string; path: string; account: string | null; body: unknown }> = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', path, account: new Headers(init?.headers).get(ACCOUNT_HEADER), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const list = path.startsWith('/api/drafts?') || path === '/api/drafts';
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response(JSON.stringify(list && !init?.method ? { drafts: [], total: 0, next: null } : draft), { status: 200 });
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  readAccountWith(() => null);
});

describe('every drafts call names the account it is meant for', () => {
  it('the list, a delete from the list and Undo name the account this tab believes is signed in', async () => {
    const calls = watchCalls();
    readAccountWith(() => 'acct-sam');
    await listDrafts();
    await listDrafts('words', 'mark');
    await deleteDraft('d1');
    await restoreDraft('d1');
    expect(calls.map((call) => call.account)).toEqual(['acct-sam', 'acct-sam', 'acct-sam', 'acct-sam']);
  });

  it("a draft's own calls name the account the draft was opened for, whoever the tab believes is signed in now", async () => {
    const calls = watchCalls();
    readAccountWith(() => 'acct-kim');
    await createDraft({ id: 'd1', title: '', text: 'x' }, 'acct-sam');
    await saveDraft('d1', { title: '', text: 'y', revision: 1 }, 'acct-sam');
    await deleteDraft('d1', 'acct-sam');
    expect(calls.map((call) => call.account)).toEqual(['acct-sam', 'acct-sam', 'acct-sam']);
  });

  it('with nobody signed in, names no account', async () => {
    const calls = watchCalls();
    await listDrafts();
    expect(calls[0]?.account).toBeNull();
  });
});

describe("a draft's versions and social accounts", () => {
  it('a save sends versions only when it is given them, a cleared one as null', async () => {
    const calls = watchCalls();
    await saveDraft('d1', { title: '', text: 'y', revision: 1 }, 'acct-sam');
    await saveDraft('d1', { title: '', text: 'y', versions: { bluesky: 'b', linkedin: null }, revision: 2 }, 'acct-sam');
    expect(calls.map((call) => call.body)).toEqual([
      { title: '', text: 'y', revision: 1 },
      { title: '', text: 'y', versions: { bluesky: 'b', linkedin: null }, revision: 2 },
    ]);
  });

  it('choosing social accounts replaces the whole set with one PUT, and answers the draft', async () => {
    const calls = watchCalls();
    const answer = await chooseSocialAccounts('d1', ['s1', 's2'], 'acct-sam');
    expect(calls).toEqual([{ method: 'PUT', path: '/api/drafts/d1/social-accounts', account: 'acct-sam', body: { socialAccountIds: ['s1', 's2'] } }]);
    expect(answer.id).toBe('d1');
  });
});

describe('draft creation during a rolling API update', () => {
  it('requires the version-aware endpoint for any explicit versions or destinations', async () => {
    const calls = watchCalls();
    const words = { id: 'd1', title: '', text: 'Release' };
    const inputs = [words, { ...words, versions: { bluesky: 'Hello' } }, { ...words, socialAccountIds: ['sky'] }, { ...words, socialAccountIds: [] }];
    for (const input of inputs) await createDraft(input, 'account');
    expect(calls).toEqual(inputs.map((body, index) => ({
      method: 'POST', path: index ? '/api/drafts/with-targets' : '/api/drafts', account: 'account', body,
    })));
  });

  it.each([404, 405, 501])('keeps a missing route (%i) retryable without falling back', async status => {
    const request = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', request);
    await expect(createDraft({ id: 'd1', title: '', text: 'News', socialAccountIds: ['sky'] }, 'account')).rejects.toMatchObject({ status: 503 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/api/drafts/with-targets', expect.objectContaining({ method: 'POST' }));
  });
});
