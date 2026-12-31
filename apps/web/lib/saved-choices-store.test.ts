import type { PostPage, PostSummary, SavedChoice } from '@builtiz/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let signedIn: string | null = 'acc-1';
const listed: Array<{ account: string | null | undefined; answer: (list: SavedChoice[]) => void; fail: () => void }> = [];
const saved: Array<{ id: string; body: { name: string; socialAccountIds: string[] }; account: string | null | undefined }> = [];
const deleted: string[] = [];
let failNext = false;
let posted: PostSummary[] = [];

vi.mock('./current-account', () => ({ currentAccount: () => signedIn }));
vi.mock('./saved-choices-api', () => ({
  listSavedChoices: (account?: string | null) =>
    new Promise<SavedChoice[]>((resolve, reject) => listed.push({ account, answer: resolve, fail: () => reject(new Error('offline')) })),
  saveChoice: async (id: string, body: { name: string; socialAccountIds: string[] }, account?: string | null) => {
    if (failNext) throw new Error('offline');
    saved.push({ id, body, account });
    return { ...choice(id, body.name, body.socialAccountIds), unavailableCount: 0 };
  },
  deleteSavedChoice: async (id: string) => {
    if (failNext) throw new Error('offline');
    deleted.push(id);
  },
}));
vi.mock('./posts-api', () => ({ listPosts: async (): Promise<PostPage> => ({ posts: posted, total: posted.length, next: null }) }));

const store = await import('./saved-choices-store');
const { postsSeen } = await import('./posts-seen');

function choice(id: string, name: string, socialAccountIds: string[]): SavedChoice {
  return { id, name, socialAccountIds, createdAt: '2026-11-25T10:00:00Z', updatedAt: '2026-11-25T10:00:00Z' };
}
const acc = (id: string, network: 'bluesky' | 'linkedin', state: 'connected' | 'needs_reconnecting' | 'disconnected' = 'connected') => ({ id, network, state });
const ACCOUNTS = [acc('sky', 'bluesky'), acc('sky2', 'bluesky'), acc('li', 'linkedin')];
const row = (draftId: string, accountId: string, at: string, state: PostSummary['state'] = 'posted'): PostSummary => ({
  id: `${draftId}-${accountId}`,
  draftId,
  title: '',
  excerpt: '',
  state,
  publishAt: at,
  postedAt: state === 'posted' ? at : null,
  network: 'bluesky',
  socialAccount: { id: accountId, network: 'bluesky', handle: accountId, name: '', state: 'connected' },
  url: null,
  problem: null,
  changed: false,
  scheduledBy: null,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('which chip is the current choice', () => {
  const shown = store.shownChoices([choice('a', 'Launch', ['sky', 'li']), choice('b', 'Mine', ['sky'])], ACCOUNTS);

  it('is the saved choice with exactly the chosen accounts, in any order', () => {
    expect(store.currentChoice(shown, ['li', 'sky'])?.name).toBe('Launch');
    expect(store.currentChoice(shown, ['sky'])?.name).toBe('Mine');
    expect(store.currentChoice(shown, ['sky', 'sky2'])).toBeNull();
    expect(store.currentChoice(shown, [])).toBeNull();
  });

  it('"Save this choice" is offered for two accounts or more that no saved choice holds', () => {
    expect(store.canSaveChoice(['sky', 'sky2'], shown)).toBe(true);
    expect(store.canSaveChoice(['sky', 'li'], shown)).toBe(false);
    expect(store.canSaveChoice(['sky2'], shown)).toBe(false);
  });
});

describe('a saved choice whose accounts were disconnected', () => {
  it('explains what Undo can bring back for a partial group', () => {
    expect(store.deletedWords({ name: 'Launch', unavailableCount: 1 })).toContain('Undo restores only the available accounts.');
    expect(store.deletedWords({ name: 'Launch', unavailableCount: 0 })).toBe('Deleted the account group Launch.');
  });

  it('counts accounts omitted by the API as well as accounts disconnected since the read', () => {
    const partial = { ...choice('a', 'Launch', ['sky', 'li']), unavailableCount: 1 };
    expect(store.missingSavedAccounts(partial, ['sky', 'li'])).toBe(1);
    expect(store.missingSavedAccounts(partial, ['sky'])).toBe(2);
    expect(store.missingSavedAccounts(choice('b', 'Older API', ['sky', 'li']), ['sky'])).toBe(1);
  });

  it('chooses only the accounts it can still choose, and is hidden when none is left', () => {
    const accounts = [acc('sky', 'bluesky', 'disconnected'), acc('li', 'linkedin', 'needs_reconnecting')];
    const shown = store.shownChoices([choice('a', 'Launch', ['sky', 'li']), choice('b', 'Gone', ['sky', 'old'])], accounts);
    expect(shown).toEqual([{ id: 'a', name: 'Launch', ids: ['li'] }]);
  });
});

describe('Last post', () => {
  it('is every account the newest post that went out went to', () => {
    const last = store.lastPostOf([row('d1', 'sky', '2026-11-20T10:00:00Z'), row('d2', 'sky', '2026-11-24T10:00:00Z'), row('d2', 'li', '2026-11-24T10:00:02Z'), row('d3', 'sky2', '2026-11-26T10:00:00Z', 'scheduled')]);
    expect(last).toMatchObject({ draftId: 'd2', ids: ['sky', 'li'] });
    expect(store.lastPostOf([row('d3', 'sky2', '2026-11-26T10:00:00Z', 'scheduled')])).toBeNull();
  });

  it('a newer post seen replaces it; more of the same post joins it; an older one changes nothing', () => {
    const known = store.lastPostOf([row('d2', 'sky', '2026-11-24T10:00:00Z')]);
    expect(store.newerLastPost(known, store.lastPostOf([row('d1', 'li', '2026-11-20T10:00:00Z')]))).toBe(known);
    expect(store.newerLastPost(known, store.lastPostOf([row('d2', 'li', '2026-11-24T10:00:01Z')]))?.ids).toEqual(['sky', 'li']);
    expect(store.newerLastPost(known, store.lastPostOf([row('d4', 'li', '2026-11-25T10:00:00Z')]))?.draftId).toBe('d4');
    expect(store.newerLastPost(known, store.lastPostOf([row('d2', 'sky', '2026-11-24T10:00:00Z')]))).toBe(known);
  });

  it('chooses only accounts still here, and is not shown when a saved choice says the same', () => {
    const last = store.lastPostOf([row('d2', 'sky', '2026-11-24T10:00:00Z'), row('d2', 'gone', '2026-11-24T10:00:00Z')]);
    const ids = store.lastPostIds(last, ACCOUNTS);
    expect(ids).toEqual(['sky']);
    expect(store.showsLastPost(ids, [])).toBe(true);
    expect(store.showsLastPost(ids, [{ id: 'a', name: 'Mine', ids: ['sky'] }])).toBe(false);
    expect(store.showsLastPost([], [])).toBe(false);
  });
});

describe('the words', () => {
  it('a name is trimmed and at most 24 characters; an empty one is refused', () => {
    expect(store.choiceName('  Launch ')).toEqual({ name: 'Launch' });
    expect(store.choiceName('x'.repeat(30))).toEqual({ name: 'x'.repeat(24) });
    expect(store.choiceName('   ')).toEqual({ problem: 'Type a name first.' });
  });

  it('a chip says what it chooses', () => {
    expect(store.choiceSummary(['sky', 'li'], ACCOUNTS)).toBe('2 accounts on 2 networks');
    expect(store.choiceSummary(['sky', 'sky2'], ACCOUNTS)).toBe('2 accounts on Bluesky');
    expect(store.savedAsWords('Mine')).toBe('Saved as Mine. One press chooses these accounts again.');
  });
});

describe('the list in memory', () => {
  beforeEach(() => {
    signedIn = 'acc-1';
    listed.length = 0;
    saved.length = 0;
    deleted.length = 0;
    failNext = false;
    posted = [];
    store.resetSavedChoicesStore();
  });

  it('is read once for the account, with Last post', async () => {
    posted = [row('d2', 'sky', '2026-11-24T10:00:00Z')];
    const stop = store.subscribeForTest(() => undefined);
    store.subscribeForTest(() => undefined)();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.account).toBe('acc-1');
    listed[0]!.answer([choice('a', 'Launch', ['sky', 'li'])]);
    await settle();
    expect(store.readForTest()).toMatchObject({ status: 'ready', owner: 'acc-1', last: { draftId: 'd2' } });
    stop();
  });

  it('a save, a delete and its Undo change one row each, with no reading of the list again', async () => {
    store.subscribeForTest(() => undefined);
    listed[0]!.answer([choice('a', 'Launch', ['sky', 'li']), choice('b', 'Mine', ['sky'])]);
    await settle();
    const made = await store.addSavedChoice('Both', ['sky', 'sky2']);
    expect(saved[0]).toMatchObject({ body: { name: 'Both', socialAccountIds: ['sky', 'sky2'] }, account: 'acc-1' });
    expect(store.readForTest().choices.map((one) => one.name)).toEqual(['Launch', 'Mine', 'Both']);
    const launch = store.readForTest().choices[0]!;
    await store.removeSavedChoice(launch);
    expect(deleted).toEqual(['a']);
    expect(store.readForTest().choices.map((one) => one.name)).toEqual(['Mine', 'Both']);
    await store.restoreSavedChoice(launch, 0);
    expect(saved[1]).toMatchObject({ id: 'a', body: { name: 'Launch' } });
    expect(store.readForTest().choices.map((one) => one.name)).toEqual(['Launch', 'Mine', 'Both']);
    expect(made.id).toBeTruthy();
    expect(listed).toHaveLength(1);
  });

  it('uses the API count after undo, since the saved response describes the restored group', async () => {
    store.subscribeForTest(() => undefined);
    const partial = { ...choice('a', 'Launch', ['sky']), unavailableCount: 1 };
    listed[0]!.answer([partial]);
    await settle();
    await store.removeSavedChoice(partial);
    await store.restoreSavedChoice(partial, 0);
    expect(store.readForTest().choices[0]).toMatchObject({ id: partial.id, socialAccountIds: ['sky'], unavailableCount: 0 });
  });

  it('a delete that fails puts the chip back in its place', async () => {
    store.subscribeForTest(() => undefined);
    listed[0]!.answer([choice('a', 'Launch', ['sky', 'li']), choice('b', 'Mine', ['sky'])]);
    await settle();
    failNext = true;
    await expect(store.removeSavedChoice(store.readForTest().choices[0]!)).rejects.toThrow();
    expect(store.readForTest().choices.map((one) => one.name)).toEqual(['Launch', 'Mine']);
  });

  it('belongs to its account: an answer for another account is dropped, and nothing is saved for one no longer signed in', async () => {
    store.subscribeForTest(() => undefined);
    signedIn = 'acc-2';
    listed[0]!.answer([choice('a', 'Launch', ['sky'])]);
    await settle();
    expect(store.readForTest().status).toBe('loading');
    signedIn = 'acc-1';
    store.resetSavedChoicesStore();
    store.subscribeForTest(() => undefined);
    listed[1]!.answer([]);
    await settle();
    signedIn = 'acc-2';
    await expect(store.addSavedChoice('Both', ['sky', 'li'])).rejects.toThrow();
    expect(saved).toHaveLength(0);
  });

  it('a post seen going out moves Last post to it', async () => {
    posted = [row('d2', 'sky', '2026-11-24T10:00:00Z')];
    store.subscribeForTest(() => undefined);
    listed[0]!.answer([]);
    await settle();
    postsSeen([row('d9', 'li', '2026-11-25T12:00:00Z')]);
    expect(store.readForTest().last).toMatchObject({ draftId: 'd9', ids: ['li'] });
  });
});
