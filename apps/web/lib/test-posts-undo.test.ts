import { describe, expect, it, vi } from 'vitest';
import { NotThisAccount, ownedBy } from './owned-work';
import { SocialAccountsProblem } from './social-accounts-api';
import { offersUndo, undoForMove, type UndoMoveDeps } from './test-posts-undo';

const move = { accountId: 'sa-1', moved: 3, undo: 'sealed-1' };
const LATE = 'This Undo no longer works. Nothing was changed. Open each post to choose where it goes.';

function setUp(more: Partial<UndoMoveDeps> = {}) {
  const deps = {
    undo: vi.fn(async (_accountId: string, _undo: string) => ({ moved: 3 })),
    stillTheirs: vi.fn(() => true),
    putBack: vi.fn(),
    ...more,
  };
  return deps;
}

describe('whether the message after the move offers Undo', () => {
  it('offers it only when something was moved and the move answered a value to undo it with', () => {
    expect(offersUndo({ moved: 2, undo: 'sealed-1' })).toBe(true);
    expect(offersUndo({ moved: 0, undo: null })).toBe(false);
    // More than the API keeps an Undo for: no value, so no Undo.
    expect(offersUndo({ moved: 1500, undo: null })).toBe(false);
    expect(offersUndo({ moved: 0, undo: 'sealed-1' })).toBe(false);
  });
});

describe('Undo of a move of posts to a social account', () => {
  it('sends back the value the move answered, then puts the screens right and says how many', async () => {
    const deps = setUp();
    expect(await undoForMove(deps, move)()).toEqual({ kind: 'done', words: '3 posts have no social account again.' });
    expect(deps.undo).toHaveBeenCalledExactlyOnceWith('sa-1', 'sealed-1');
    expect(deps.putBack).toHaveBeenCalledTimes(1);
  });

  it('says it for 1 post', async () => {
    const deps = setUp({ undo: vi.fn(async () => ({ moved: 1 })) });
    expect(await undoForMove(deps, { ...move, moved: 1 })()).toEqual({ kind: 'done', words: '1 post has no social account again.' });
  });

  it('says how many came back when some had already changed, and still reads the screens again', async () => {
    const deps = setUp({ undo: vi.fn(async () => ({ moved: 1 })) });
    expect(await undoForMove(deps, move)()).toEqual({ kind: 'done', words: '1 of 3 posts was moved back. The others had already changed.' });
    expect(deps.putBack).toHaveBeenCalledTimes(1);
    const none = setUp({ undo: vi.fn(async () => ({ moved: 0 })) });
    expect(await undoForMove(none, move)()).toEqual({ kind: 'done', words: 'No post was moved back. They had already changed.' });
  });

  it('once it worked, a second press sends nothing and says nothing: one message, never two that disagree', async () => {
    const deps = setUp();
    const press = undoForMove(deps, move);
    expect(await press()).toMatchObject({ kind: 'done' });
    expect(await press()).toEqual({ kind: 'used' });
    expect(deps.undo).toHaveBeenCalledTimes(1);
    expect(deps.putBack).toHaveBeenCalledTimes(1);
  });

  it('a press while the first is on its way sends nothing', async () => {
    let answer: (value: { moved: number }) => void = () => {};
    const deps = setUp({ undo: vi.fn(() => new Promise<{ moved: number }>((resolve) => (answer = resolve))) });
    const press = undoForMove(deps, move);
    const first = press();
    expect(await press()).toEqual({ kind: 'busy' });
    answer({ moved: 3 });
    expect(await first).toMatchObject({ kind: 'done' });
    expect(await press()).toEqual({ kind: 'used' });
    expect(deps.undo).toHaveBeenCalledTimes(1);
  });

  it('shows the API’s sentence when this Undo no longer works, and is used up', async () => {
    const deps = setUp({ undo: vi.fn(async () => Promise.reject(new SocialAccountsProblem(409, LATE))) });
    const press = undoForMove(deps, move);
    expect(await press()).toEqual({ kind: 'refused', words: LATE });
    expect(deps.putBack).not.toHaveBeenCalled();
    expect(await press()).toEqual({ kind: 'used' });
    expect(deps.undo).toHaveBeenCalledTimes(1);
  });

  it('says nothing was changed when the call fails, touches no screen, and can be pressed again', async () => {
    const undo = vi.fn(async () => Promise.reject(new Error('offline')));
    const deps = setUp({ undo });
    const press = undoForMove(deps, move);
    expect(await press()).toEqual({ kind: 'failed', words: 'Builtiz could not undo that. Nothing was changed. Try again in 1 minute.' });
    expect(deps.putBack).not.toHaveBeenCalled();
    undo.mockImplementation(async () => ({ moved: 3 }) as never);
    expect(await press()).toMatchObject({ kind: 'done' });
  });

  it('sends nothing once another account is signed in', async () => {
    const deps = setUp({ stillTheirs: vi.fn(() => false) });
    expect(await undoForMove(deps, move)()).toEqual({ kind: 'not_theirs' });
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
    expect(await undoForMove(deps, move)()).toEqual({ kind: 'not_theirs' });
    expect(deps.putBack).not.toHaveBeenCalled();
  });

  it('is bound to the account it was made for: the bound call refuses for another account, and nothing is said', async () => {
    let current: string | null = 'acc-1';
    const sent = vi.fn(async () => ({ moved: 3 }));
    const api = ownedBy('acc-1', () => current, { undo: sent as (accountId: string, undo: string) => Promise<{ moved: number }> });
    // The screen still believes the first account is there; the bound call knows better.
    const deps = setUp({ undo: api.undo });
    current = 'acc-2';
    expect(await undoForMove(deps, move)()).toEqual({ kind: 'not_theirs' });
    expect(sent).not.toHaveBeenCalled();
    expect(deps.putBack).not.toHaveBeenCalled();
    await expect(api.undo('sa-1', 'sealed-1')).rejects.toBeInstanceOf(NotThisAccount);
  });
});
