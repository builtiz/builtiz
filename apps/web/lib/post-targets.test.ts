import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialAccount } from '@builtiz/contracts';
import { chipPostWords, chipStates, createAccountChoice, dropChoice, keepOnePerPost, lockedChipWords, onePerPostWords, openStep, startingChoice, takenOffWords, toggled, type ChoiceDeps } from './post-targets';

const account = (id: string, more: Partial<SocialAccount> = {}): Pick<SocialAccount, 'id' | 'state'> => ({ id, state: 'connected', ...more });
const SKY = account('sky');
const LINKED = account('linked');
const WAITING = account('waiting', { state: 'needs_reconnecting' });
const GONE = account('gone', { state: 'disconnected' });
// Needing reconnecting, so never chosen for the person: a draft opened on them starts with nothing chosen.
const SKY_HELD = account('sky', { state: 'needs_reconnecting' });
const LINKED_HELD = account('linked', { state: 'needs_reconnecting' });

describe("where a draft starts: the accounts it is set to post on", () => {
  it("a saved draft shows its own set, oldest choice first, leaving out disconnected and unknown accounts", () => {
    expect(startingChoice({ saved: ['linked', 'gone', 'nobody', 'sky'], last: ['sky'], accounts: [SKY, LINKED, GONE] })).toEqual(['linked', 'sky']);
  });

  it('an account that needs reconnecting can be chosen: its post waits on hold', () => {
    expect(startingChoice({ saved: ['waiting'], last: [], accounts: [SKY, WAITING] })).toEqual(['waiting']);
  });

  it('a saved draft with no set (written before posts could go to several accounts, or every chip unticked) starts like a new one', () => {
    expect(startingChoice({ saved: [], last: ['sky'], accounts: [SKY, LINKED] })).toEqual(['sky']);
    expect(startingChoice({ saved: [], last: [], accounts: [SKY, LINKED] })).toEqual(['sky', 'linked']);
  });

  it('a new draft starts with the set chosen last, as it can still be chosen', () => {
    expect(startingChoice({ saved: null, last: ['linked', 'gone', 'sky'], accounts: [SKY, LINKED, GONE] })).toEqual(['linked', 'sky']);
  });

  it('a new draft with nothing chosen before is set to post on every connected account: writing once for all is the usual case', () => {
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, GONE] })).toEqual(['sky']);
    expect(startingChoice({ saved: null, last: ['gone'], accounts: [SKY, GONE] })).toEqual(['sky']);
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, LINKED] })).toEqual(['sky', 'linked']);
    // One that needs reconnecting is not chosen for the person: its post would wait on hold.
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, WAITING] })).toEqual(['sky']);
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

  it('a set the person did not choose (left-out networks un-chosen once posted) is sent but not remembered for the next draft', async () => {
    const { choice, sent, remembered } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky', 'linked'], last: [], accounts: [SKY, LINKED] });
    choice.set(['linked'], { remember: false });
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: ['linked'] }]);
    expect(remembered).toEqual([]);
  });

  it('sends nothing when the presses end where they began', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky'], last: [], accounts: [SKY, LINKED] });
    choice.toggle('linked');
    choice.toggle('linked');
    await settle(500);
    expect(sent).toEqual([]);
  });

  it('unticking every chip sends the empty set, but a new draft still starts where the person last chose something', async () => {
    const { choice, sent, remembered } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky', 'linked'], last: [], accounts: [SKY, LINKED] });
    choice.toggle('sky');
    choice.toggle('linked');
    expect(choice.chosen()).toEqual([]);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: [] }]);
    expect(remembered.at(-1)).toEqual(['linked']);
  });

  it('a send that fails is tried again by itself, and the chips keep the choice', async () => {
    const { choice, sent, failNextSend } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD] });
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
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD, LINKED_HELD] });
    choice.toggle('sky');
    await settle(500);
    choice.toggle('linked');
    await settle(500);
    expect(calls).toEqual([['sky']]);
    release();
    await settle(0);
    expect(calls).toEqual([['sky'], ['sky', 'linked']]);
  });

  it('a whole set at once (a network, All, None, Undo) shows at once and is sent once, without accounts that cannot be chosen', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: 'd1', saved: ['sky'], last: [], accounts: [SKY, LINKED, GONE] });
    choice.set(['linked', 'gone', 'sky', 'linked']);
    expect(choice.chosen()).toEqual(['linked', 'sky']);
    choice.set([]);
    choice.set(['sky']);
    await settle(500);
    // Back where it began: nothing to send.
    expect(sent).toEqual([]);
    choice.set([]);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: [] }]);
  });

  it('flush sends at once what waits, so Schedule never reads an older set', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD] });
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
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD] });
    choice.toggle('sky');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('the chips above the words', () => {
  const accounts = [
    { id: 'a', state: 'connected' as const },
    { id: 'b', state: 'needs_reconnecting' as const },
    { id: 'c', state: 'disconnected' as const },
  ];
  it('show every account that can be chosen, pressed when chosen', () => {
    expect(chipStates(accounts, ['b']).map((chip) => [chip.account.id, chip.pressed, chip.locked])).toEqual([
      ['a', false, false],
      ['b', true, false],
    ]);
  });
  it('keep an account with a waiting or posted post pressed and locked, but not one whose post failed', () => {
    const posts = [
      { state: 'scheduled', socialAccount: { id: 'a' } },
      { state: 'failed', socialAccount: { id: 'b' } },
    ];
    expect(chipStates(accounts, [], posts).map((chip) => [chip.account.id, chip.pressed, chip.locked])).toEqual([
      ['a', true, true],
      ['b', false, false],
    ]);
  });
  it('show a disconnected account only while it holds a live post', () => {
    expect(chipStates(accounts, [], [{ state: 'posted', socialAccount: { id: 'c' } }]).map((chip) => chip.account.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('where a dropped draft goes', () => {
  const accounts = [account('a'), account('b'), account('c', { state: 'disconnected' })];
  it('its own set, else the set chosen last', () => {
    expect(dropChoice(['b'], ['a'], accounts).map((one) => one.id)).toEqual(['b']);
    expect(dropChoice([], ['a', 'c'], accounts).map((one) => one.id)).toEqual(['a']);
    expect(dropChoice([], [], accounts).map((one) => one.id)).toEqual(['a', 'b']);
  });
});

describe('a chip whose account already has this post', () => {
  it('takes a waiting post off with Undo, and says what is true of one that started', () => {
    expect(takenOffWords('LinkedIn')).toBe('This post will not go to LinkedIn.');
    expect(lockedChipWords('LinkedIn', 'posted')).toBe('This post is already on LinkedIn.');
    expect(lockedChipWords('LinkedIn', 'posting')).toBe('LinkedIn is posting this now.');
    expect(chipPostWords('scheduled')).toBe('scheduled, press to take it off');
    expect(chipPostWords('posted')).toBe('posted');
  });

  it('carries the state of its post', () => {
    const chips = chipStates([account('a'), account('b')], ['b'], [{ state: 'scheduled', socialAccount: { id: 'a' } }]);
    expect(chips.map((chip) => [chip.account.id, chip.pressed, chip.locked, chip.postState])).toEqual([
      ['a', true, true, 'scheduled'],
      ['b', true, false, null],
    ]);
  });
});

describe('opening the chips on a draft', () => {
  const base = { opened: null, openedWith: null, startedNew: false, ready: true, exists: true, id: 'd1', saved: ['sky'], unsent: false };
  it('waits for the draft and the accounts', () => {
    expect(openStep({ ...base, ready: false })).toEqual({ kind: 'none' });
    expect(openStep({ ...base, saved: null })).toEqual({ kind: 'none' });
  });
  it('opens a saved draft on its set, and a new one on nothing saved', () => {
    expect(openStep(base)).toEqual({ kind: 'open', key: 'd1', draftId: 'd1', saved: ['sky'] });
    expect(openStep({ ...base, exists: false, id: null, saved: null })).toEqual({ kind: 'open', key: 'new', draftId: null, saved: null });
  });
  it('keeps the chips of a new post when its first save gives it an id, also when that save came before the accounts', () => {
    expect(openStep({ ...base, opened: 'new', saved: [] })).toEqual({ kind: 'saved', key: 'd1', draftId: 'd1', saved: [], openNewFirst: false });
    expect(openStep({ ...base, startedNew: true, saved: [] })).toEqual({ kind: 'saved', key: 'd1', draftId: 'd1', saved: [], openNewFirst: true });
  });
  it("shows the API's set when another tab changed it and nothing waits here; never over a press not sent yet", () => {
    const open = { ...base, opened: 'd1', openedWith: ['sky'] };
    expect(openStep(open)).toEqual({ kind: 'none' });
    expect(openStep({ ...open, saved: ['sky', 'linked'] })).toEqual({ kind: 'open', key: 'd1', draftId: 'd1', saved: ['sky', 'linked'], again: true });
    expect(openStep({ ...open, saved: ['sky', 'linked'], unsent: true })).toEqual({ kind: 'none' });
  });
  it("never reads this tab's own change coming back in a save as another tab's (the set this tab sent is what it knows)", () => {
    // Bluesky turned off here: the set [] was sent, so openedWith is [] when the next text save answers [].
    expect(openStep({ ...base, opened: 'd1', openedWith: [], saved: [] })).toEqual({ kind: 'none' });
    // Before the next text save the draft still says the set from before this tab's send: also not another tab's.
    expect(openStep({ ...base, opened: 'd1', openedWith: [], known: [['sky']], saved: ['sky'] })).toEqual({ kind: 'none' });
    // Another tab's set, never held here, still shows.
    expect(openStep({ ...base, opened: 'd1', openedWith: [], known: [['sky']], saved: ['linked'] })).toMatchObject({ kind: 'open', saved: ['linked'], again: true });
  });
});

describe('a draft opened again after another tab changed its set', () => {
  const accounts = [
    { id: 'b1', state: 'connected' as const },
    { id: 'b2', state: 'connected' as const },
  ];
  it('keeps an empty set empty ("None" chosen there), instead of the set chosen last', () => {
    expect(startingChoice({ saved: [], last: ['b1', 'b2'], accounts, again: true })).toEqual([]);
    expect(startingChoice({ saved: [], last: ['b1', 'b2'], accounts })).toEqual(['b1', 'b2']);
  });
});

describe('one account per post (X)', () => {
  const accounts = [
    { id: 'x1', state: 'connected' as const, network: 'x' as const },
    { id: 'x2', state: 'connected' as const, network: 'x' as const },
    { id: 'b1', state: 'connected' as const, network: 'bluesky' as const },
    { id: 'b2', state: 'connected' as const, network: 'bluesky' as const },
  ];

  it('keeps the X account just chosen and takes the other off; other networks keep every account', () => {
    expect(keepOnePerPost(['x1', 'b1', 'x2'], ['x1', 'b1'], accounts)).toEqual({ ids: ['b1', 'x2'], replaced: [{ network: 'x', kept: 'x2', off: ['x1'] }] });
    expect(keepOnePerPost(['b1', 'b2', 'x1'], ['b1'], accounts)).toEqual({ ids: ['b1', 'b2', 'x1'], replaced: [] });
    // A whole network at once (both X accounts new): the newest stays.
    expect(keepOnePerPost(['x1', 'x2'], [], accounts)).toEqual({ ids: ['x2'], replaced: [] });
  });

  it('the choice says so once, and sends one X account', () => {
    const told: string[] = [];
    const choice = createAccountChoice({ send: async () => undefined, remember: () => undefined, replaced: ({ network }) => void told.push(network) });
    choice.open({ draftId: null, saved: null, last: ['b1'], accounts });
    expect(choice.chosen()).toEqual(['b1']);
    choice.toggle('x1');
    choice.toggle('x2');
    expect(choice.chosen()).toEqual(['b1', 'x2']);
    expect(told).toEqual(['x']);
    // A new draft whose starting set holds both X accounts starts on one.
    choice.open({ draftId: null, saved: null, last: ['x1', 'x2'], accounts });
    expect(choice.chosen()).toEqual(['x2']);
    expect(onePerPostWords('x', '@maya_two', '@maya_builds')).toBe('X takes one account per post. This post now goes to @maya_two, not @maya_builds.');
  });
});
