import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialAccount } from '@builtiz/contracts';
import { createAccountChoice, startingChoice, toggled, type ChoiceDeps } from './post-targets';

const account = (id: string, more: Partial<SocialAccount> = {}): Pick<SocialAccount, 'id' | 'state'> => ({ id, state: 'connected', ...more });
const SKY = account('sky');
const LINKED = account('linked');
const WAITING = account('waiting', { state: 'needs_reconnecting' });
const GONE = account('gone', { state: 'disconnected' });

describe("where a draft starts: the accounts it is set to post on", () => {
  it("a saved draft shows its own set, oldest choice first, leaving out disconnected and unknown accounts", () => {
    expect(startingChoice({ saved: ['linked', 'gone', 'nobody', 'sky'], last: ['sky'], accounts: [SKY, LINKED, GONE] })).toEqual(['linked', 'sky']);
  });

  it('an account that needs reconnecting can be chosen: its post waits on hold', () => {
    expect(startingChoice({ saved: ['waiting'], last: [], accounts: [SKY, WAITING] })).toEqual(['waiting']);
  });

  it("a saved draft cleared by the person stays empty", () => {
    expect(startingChoice({ saved: [], last: ['sky'], accounts: [SKY] })).toEqual([]);
  });

  it('a new draft starts with the set chosen last, as it can still be chosen', () => {
    expect(startingChoice({ saved: null, last: ['linked', 'gone', 'sky'], accounts: [SKY, LINKED, GONE] })).toEqual(['linked', 'sky']);
  });

  it('a new draft with nothing chosen before, and one connected account, is set to post on it', () => {
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, GONE] })).toEqual(['sky']);
    expect(startingChoice({ saved: null, last: ['gone'], accounts: [SKY, GONE] })).toEqual(['sky']);
    // Two connected: the person chooses.
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, LINKED] })).toEqual([]);
    // None connected: the test network, as today.
    expect(startingChoice({ saved: null, last: [], accounts: [] })).toEqual([]);
  });
});

describe('a chip pressed', () => {
  it('adds its account at the end, or takes it away', () => {
    expect(toggled(['sky'], 'linked')).toEqual(['sky', 'linked']);
    expect(toggled(['sky', 'linked'], 'sky')).toEqual(['linked']);
  });
});

/** A stand-in for the API's PUT and the browser's memory of the set chosen last. */
function setUp(more: Partial<ChoiceDeps> = {}) {
  const sent: Array<{ draftId: string; ids: string[] }> = [];
  const remembered: string[][] = [];
  let failNext = false;
  const deps: ChoiceDeps = {
    send: vi.fn(async (draftId: string, ids: readonly string[]) => {
      sent.push({ draftId, ids: [...ids] });
      if (failNext) {
        failNext = false;
        throw new Error('offline');
      }
    }),
    remember: (ids) => void remembered.push([...ids]),
    sendAfterMs: 500,
    ...more,
  };
  return { choice: createAccountChoice(deps), sent, remembered, failNextSend: () => (failNext = true) };
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('choosing accounts for a saved draft', () => {
  it('shows each press at once, and sends the set once after the presses stop', async () => {
    const { choice, sent, remembered } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky'], last: [], accounts: [SKY, LINKED] });
    choice.toggle('linked');
    expect(choice.chosen()).toEqual(['sky', 'linked']);
    choice.toggle('sky');
    choice.toggle('sky');
    expect(choice.chosen()).toEqual(['linked', 'sky']);
    expect(sent).toEqual([]);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: ['linked', 'sky'] }]);
    expect(remembered.at(-1)).toEqual(['linked', 'sky']);
  });

  it('sends nothing when the presses end where they began', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky'], last: [], accounts: [SKY, LINKED] });
    choice.toggle('linked');
    choice.toggle('linked');
    await settle(500);
    expect(sent).toEqual([]);
  });

  it('Clear empties the choice and sends it', async () => {
    const { choice, sent, remembered } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky', 'linked'], last: [], accounts: [SKY, LINKED] });
    choice.clear();
    expect(choice.chosen()).toEqual([]);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: [] }]);
    expect(remembered.at(-1)).toEqual([]);
  });

  it('a send that fails is tried again by itself, and the chips keep the choice', async () => {
    const { choice, sent, failNextSend } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY] });
    failNextSend();
    choice.toggle('sky');
    await settle(500);
    expect(choice.chosen()).toEqual(['sky']);
    expect(choice.unsent()).toBe(true);
    await settle(5_000);
    expect(sent.map((call) => call.ids)).toEqual([['sky'], ['sky']]);
    expect(choice.unsent()).toBe(false);
  });

  it('one send at a time: presses during a send go in the next one', async () => {
    let release!: () => void;
    const calls: string[][] = [];
    const { choice } = setUp({
      send: vi.fn(async (_draftId: string, ids: readonly string[]) => {
        calls.push([...ids]);
        if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve));
      }),
    });
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY, LINKED] });
    choice.toggle('sky');
    await settle(500);
    choice.toggle('linked');
    await settle(500);
    expect(calls).toEqual([['sky']]);
    release();
    await settle(0);
    expect(calls).toEqual([['sky'], ['sky', 'linked']]);
  });

  it('flush sends at once what waits, so Schedule never reads an older set', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY] });
    choice.toggle('sky');
    await choice.flush();
    expect(sent).toEqual([{ draftId: 'd1', ids: ['sky'] }]);
  });
});

describe('choosing accounts for a new draft', () => {
  it('starts with the set chosen last and sends nothing while the draft has no id', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: null, saved: null, last: ['sky'], accounts: [SKY, LINKED] });
    expect(choice.chosen()).toEqual(['sky']);
    choice.toggle('linked');
    await settle(5_000);
    expect(sent).toEqual([]);
  });

  it('once the draft is saved, sends the set shown when it differs from what the API holds', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: null, saved: null, last: ['sky'], accounts: [SKY, LINKED] });
    choice.saved('d1', []);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: ['sky'] }]);
    // Told again by a later save: the API holds it now.
    choice.saved('d1', ['sky']);
    await settle(500);
    expect(sent).toHaveLength(1);
  });

  it('accounts read again (one disconnected meanwhile) drop out of the choice shown', () => {
    const { choice } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky', 'linked'], last: [], accounts: [SKY, LINKED] });
    choice.accounts([SKY, { ...LINKED, state: 'disconnected' }]);
    expect(choice.chosen()).toEqual(['sky']);
  });

  it('tells its listeners each time the choice changes', () => {
    const { choice } = setUp();
    const heard = vi.fn();
    choice.subscribe(heard);
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY] });
    choice.toggle('sky');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
