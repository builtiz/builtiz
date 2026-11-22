import { describe, expect, it, vi } from 'vitest';
import { NotThisAccount, ownedBy } from './owned-work';
import { offersUndo, undoTestPostsMove, type UndoMoveDeps } from './test-posts-undo';

const move = { accountId: 'sa-1', postIds: ['p1', 'p2', 'p3'] };

function setUp(more: Partial<UndoMoveDeps> = {}) {
  const deps = {
    undo: vi.fn(async (_accountId: string, postIds: readonly string[]) => ({ moved: postIds.length })),
    stillTheirs: vi.fn(() => true),
    putBack: vi.fn(),
    ...more,
  };
  return deps;
}

describe('whether the message after the move offers Undo', () => {
  it('offers it only when something was moved', () => {
    expect(offersUndo({ moved: 2, postIds: ['p1', 'p2'] })).toBe(true);
    expect(offersUndo({ moved: 0, postIds: [] })).toBe(false);
    expect(offersUndo({ moved: 2, postIds: [] })).toBe(false);
  });
});

describe('Undo of a move of posts to a social account', () => {
  it('names exactly the posts the move answered, then puts the screens right and says how many', async () => {
    const deps = setUp();
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'done', words: '3 posts have no social account again.' });
    expect(deps.undo).toHaveBeenCalledExactlyOnceWith('sa-1', ['p1', 'p2', 'p3']);
    expect(deps.putBack).toHaveBeenCalledTimes(1);
  });

  it('says it for 1 post', async () => {
    const deps = setUp();
    expect(await undoTestPostsMove(deps, { accountId: 'sa-1', postIds: ['p1'] })).toEqual({ kind: 'done', words: '1 post has no social account again.' });
  });

  it('says how many came back when some had already changed, and still reads the screens again', async () => {
    const deps = setUp({ undo: vi.fn(async () => ({ moved: 1 })) });
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'done', words: '1 of 3 posts was moved back. The others had already changed.' });
    expect(deps.putBack).toHaveBeenCalledTimes(1);
    const none = setUp({ undo: vi.fn(async () => ({ moved: 0 })) });
    expect(await undoTestPostsMove(none, move)).toEqual({ kind: 'done', words: 'No post was moved back. They had already changed.' });
  });

  it('says nothing was changed when the call fails, and touches no screen', async () => {
    const deps = setUp({ undo: vi.fn(async () => Promise.reject(new Error('offline'))) });
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'failed', words: 'Builtiz could not undo that. Nothing was changed. Try again in 1 minute.' });
    expect(deps.putBack).not.toHaveBeenCalled();
  });

  it('sends nothing once another account is signed in', async () => {
    const deps = setUp({ stillTheirs: vi.fn(() => false) });
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'not_theirs' });
    expect(deps.undo).not.toHaveBeenCalled();
    expect(deps.putBack).not.toHaveBeenCalled();
  });

  it('puts nothing on screen when another account signs in while the call is on its way', async () => {
    let signedIn = true;
    const deps = setUp({
      stillTheirs: vi.fn(() => signedIn),
      undo: vi.fn(async () => {
        signedIn = false;
        return { moved: 3 };
      }),
    });
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'not_theirs' });
    expect(deps.putBack).not.toHaveBeenCalled();
  });

  it('is bound to the account it was made for: the bound call refuses for another account, and nothing is said', async () => {
    let current: string | null = 'acc-1';
    const sent = vi.fn(async () => ({ moved: 3 }));
    const api = ownedBy('acc-1', () => current, { undo: sent as (accountId: string, postIds: readonly string[]) => Promise<{ moved: number }> });
    // The screen still believes the first account is there; the bound call knows better.
    const deps = setUp({ undo: api.undo });
    current = 'acc-2';
    expect(await undoTestPostsMove(deps, move)).toEqual({ kind: 'not_theirs' });
    expect(sent).not.toHaveBeenCalled();
    expect(deps.putBack).not.toHaveBeenCalled();
    await expect(api.undo('sa-1', ['p1'])).rejects.toBeInstanceOf(NotThisAccount);
  });
});
