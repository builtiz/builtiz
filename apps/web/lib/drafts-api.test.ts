import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAccountWith } from './current-account';
import { ACCOUNT_HEADER, createDraft, deleteDraft, listDrafts, restoreDraft, saveDraft } from './drafts-api';

const draft = { id: 'd1', title: '', text: '', revision: 1, createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z', post: null };

/** Every call made, with the account it named. */
function watchCalls() {
  const calls: Array<{ method: string; path: string; account: string | null }> = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', path, account: new Headers(init?.headers).get(ACCOUNT_HEADER) });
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
