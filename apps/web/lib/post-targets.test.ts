import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialAccount } from '@builtiz/contracts';
import { chipPostWords, chipStates, createAccountChoice, dropChoice, heldAccounts, heldOnePerPostWords, keepOnePerPost, lockedChipWords, onePerPostWords, openStep, startingChoice, takenOffWords, toggled, type ChoiceDeps } from './post-targets';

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

  it('a saved draft with no accounts stays empty even with a previous choice or only one connected account', () => {
    expect(startingChoice({ saved: [], last: ['sky'], accounts: [SKY, LINKED] })).toEqual([]);
    expect(startingChoice({ saved: [], last: ['sky'], accounts: [SKY] })).toEqual([]);
    expect(startingChoice({ saved: [], last: [], accounts: [SKY, LINKED] })).toEqual([]);
  });

  it('a new draft starts with the set chosen last, as it can still be chosen', () => {
    expect(startingChoice({ saved: null, last: ['linked', 'gone', 'sky'], accounts: [SKY, LINKED, GONE] })).toEqual(['linked', 'sky']);
  });

  it('a new draft with nothing kept in this browser and exactly one connected account starts on it: there is one place to post (Register 16 Dec)', () => {
    expect(startingChoice({ saved: null, last: [], accounts: [SKY] })).toEqual(['sky']);
    // A disconnected account is not a place to post: one connected is still one.
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, GONE] })).toEqual(['sky']);
    // A kept set whose accounts are all gone says nothing: the one account is chosen.
    expect(startingChoice({ saved: null, last: ['gone'], accounts: [SKY, GONE] })).toEqual(['sky']);
    // Only a new draft: a saved draft the person left on no account stays on none when it opens again (review of #218).
    expect(startingChoice({ saved: [], last: [], accounts: [SKY] })).toEqual([]);
  });

  it('with two or more accounts, or none, a new draft with nothing kept starts on no account: nothing is posted anywhere the person did not pick (Register 15 Dec)', () => {
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, LINKED] })).toEqual([]);
    // One that needs reconnecting is still an account: two in all, so none is chosen.
    expect(startingChoice({ saved: null, last: [], accounts: [SKY, WAITING] })).toEqual([]);
    // The only account needs reconnecting: not chosen for the person, so its post never waits on hold unasked.
    expect(startingChoice({ saved: null, last: [], accounts: [WAITING] })).toEqual([]);
    // None connected: the test network, as today.
    expect(startingChoice({ saved: null, last: [], accounts: [] })).toEqual([]);
    expect(startingChoice({ saved: null, last: [], accounts: [GONE] })).toEqual([]);
  });

  it('a set kept in this browser wins over the one account', () => {
    expect(startingChoice({ saved: null, last: ['sky'], accounts: [SKY, GONE] })).toEqual(['sky']);
    expect(startingChoice({ saved: null, last: ['waiting'], accounts: [SKY, WAITING] })).toEqual(['waiting']);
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

describe('the first account connected while a draft is open', () => {
  it('is chosen, once, when the draft had nothing to choose from: the composer stays open while a form connects it', async () => {
    const { choice, sent, remembered } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [] });
    expect(choice.chosen()).toEqual([]);
    choice.accounts([SKY]);
    expect(choice.chosen()).toEqual(['sky']);
    await settle(500);
    expect(sent).toEqual([{ draftId: 'd1', ids: ['sky'] }]);
    // Chosen for the person, not by them: the next new draft still starts by the rule, not on a kept set.
    expect(remembered).toEqual([]);
    // Unticked, it stays unticked when the list is read again.
    choice.toggle('sky');
    choice.accounts([SKY]);
    expect(choice.chosen()).toEqual([]);
  });

  it('is not chosen when the draft already had an account to choose from, or a second one arrives, or it needs reconnecting', () => {
    const { choice } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [LINKED_HELD] });
    choice.accounts([LINKED_HELD, SKY]);
    expect(choice.chosen()).toEqual([]);
    choice.open({ draftId: 'd2', saved: [], last: [], accounts: [] });
    choice.accounts([SKY, LINKED]);
    expect(choice.chosen()).toEqual([]);
    choice.open({ draftId: 'd3', saved: [], last: [], accounts: [GONE] });
    choice.accounts([GONE, WAITING]);
    expect(choice.chosen()).toEqual([]);
  });

  it('a new draft not saved yet takes it too, and sends it once the draft has its id', async () => {
    const { choice, sent } = setUp();
    choice.open({ draftId: null, saved: null, last: [], accounts: [] });
    choice.accounts([SKY]);
    expect(choice.chosen()).toEqual(['sky']);
    choice.saved('d9', []);
    await settle(0);
    expect(sent).toEqual([{ draftId: 'd9', ids: ['sky'] }]);
  });
});

describe('choosing accounts for a saved draft', () => {
  it('leaving and reopening a draft after None never puts the remembered accounts back', async () => {
    const accounts = [SKY, LINKED];
    const first = setUp();
    first.choice.open({ draftId: 'd1', saved: ['sky'], last: [], accounts });
    first.choice.toggle('linked');
    first.choice.set([]);
    await first.choice.flush();
    expect(first.sent).toEqual([{ draftId: 'd1', ids: [] }]);
    const last = first.remembered.at(-1)!;
    expect(last).toEqual(['sky', 'linked']);

    const reopened = setUp();
    reopened.choice.open({ draftId: 'd1', saved: first.sent[0]!.ids, last, accounts });
    await reopened.choice.flush();
    expect(reopened.sent).toEqual([]);
    expect(reopened.choice.chosen()).toEqual([]);
    expect(reopened.remembered).toEqual([]);
    expect(startingChoice({ saved: null, last, accounts })).toEqual(last);
  });

  it('opening an assistant draft without destinations never selects or saves the only remembered account', async () => {
    const { choice, sent, remembered } = setUp();
    const step = openStep({
      opened: null, openedWith: null, startedNew: false, ready: true, exists: true,
      id: 'assistant-draft', saved: [], unsent: false,
    });
    if (step.kind !== 'open') throw new Error('Expected a saved draft');
    choice.open({ draftId: step.draftId, saved: step.saved, last: ['sky'], accounts: [SKY] });
    choice.accounts([SKY]);
    await choice.flush();
    expect(sent).toEqual([]);
    expect(choice.chosen()).toEqual([]);
    expect(remembered).toEqual([]);

    choice.toggle('sky');
    await choice.flush();
    expect(sent).toEqual([{ draftId: 'assistant-draft', ids: ['sky'] }]);
  });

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

  it('returning to Approvals waits for the deselection of an account still saving', async () => {
    let release!: () => void;
    const calls: string[][] = [];
    const { choice } = setUp({
      send: async (_draftId: string, ids: readonly string[]) => {
        calls.push([...ids]);
        if (calls.length === 1) await new Promise<void>(resolve => { release = resolve; });
      },
    });
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD] });
    choice.toggle('sky');
    await settle(500);
    choice.toggle('sky');
    expect(choice.unsent()).toBe(false);
    let returned = false;
    const back = choice.flush().then(() => { returned = true; });
    await settle(0);
    expect(returned).toBe(false);
    release();
    await back;
    expect(calls).toEqual([['sky'], []]);
    expect(choice.chosen()).toEqual([]);
    expect(choice.unsent()).toBe(false);
  });

  it('confirms an empty choice if the previous selection may have reached the server', async () => {
    const { choice, sent, failNextSend } = setUp();
    choice.open({ draftId: 'd1', saved: [], last: [], accounts: [SKY_HELD] });
    failNextSend();
    choice.toggle('sky');
    await choice.flush();
    choice.toggle('sky');
    expect(choice.unsent()).toBe(true);
    await choice.flush();
    expect(sent.map(call => call.ids)).toEqual([['sky'], []]);
    expect(choice.unsent()).toBe(false);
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
  it('its own set, else the set chosen last, else nowhere: the dialog then says to choose where it posts, and offers the draft to open', () => {
    expect(dropChoice(['b'], ['a'], accounts).map((one) => one.id)).toEqual(['b']);
    expect(dropChoice([], ['a', 'c'], accounts).map((one) => one.id)).toEqual(['a']);
    expect(dropChoice([], [], accounts).map((one) => one.id)).toEqual([]);
  });
  it('a draft with no set dropped while exactly one account is connected goes there, as a new draft starts', () => {
    const one = [account('a'), account('c', { state: 'disconnected' })];
    expect(dropChoice([], [], one).map((it) => it.id)).toEqual(['a']);
    expect(dropChoice([], [], [account('a', { state: 'needs_reconnecting' })]).map((it) => it.id)).toEqual([]);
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
    expect(openStep({ ...open, saved: ['sky', 'linked'] })).toEqual({ kind: 'open', key: 'd1', draftId: 'd1', saved: ['sky', 'linked'] });
    expect(openStep({ ...open, saved: ['sky', 'linked'], unsent: true })).toEqual({ kind: 'none' });
  });
  it("never reads this tab's own change coming back in a save as another tab's (the set this tab sent is what it knows)", () => {
    // Bluesky turned off here: the set [] was sent, so openedWith is [] when the next text save answers [].
    expect(openStep({ ...base, opened: 'd1', openedWith: [], saved: [] })).toEqual({ kind: 'none' });
    // Before the next text save the draft still says the set from before this tab's send: also not another tab's.
    expect(openStep({ ...base, opened: 'd1', openedWith: [], known: [['sky']], saved: ['sky'] })).toEqual({ kind: 'none' });
    // Another tab's set, never held here, still shows.
    expect(openStep({ ...base, opened: 'd1', openedWith: [], known: [['sky']], saved: ['linked'] })).toMatchObject({ kind: 'open', saved: ['linked'] });
  });
});

describe('a draft opened again after another tab changed its set', () => {
  const accounts = [
    { id: 'b1', state: 'connected' as const },
    { id: 'b2', state: 'connected' as const },
  ];
  it('keeps an empty set empty ("None" chosen there), instead of the set chosen last', () => {
    const step = openStep({
      opened: 'd1', openedWith: ['b1'], startedNew: false, ready: true, exists: true,
      id: 'd1', saved: [], unsent: false,
    });
    if (step.kind !== 'open') throw new Error('Expected the other tab’s selection');
    expect(startingChoice({ saved: step.saved, last: ['b1', 'b2'], accounts })).toEqual([]);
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
    expect(keepOnePerPost(['x1', 'b1', 'x2'], ['x1', 'b1'], accounts)).toEqual({ ids: ['b1', 'x2'], replaced: [{ network: 'x', kept: 'x2', off: ['x1'] }], refused: [] });
    expect(keepOnePerPost(['b1', 'b2', 'x1'], ['b1'], accounts)).toEqual({ ids: ['b1', 'b2', 'x1'], replaced: [], refused: [] });
    // A whole network at once (both X accounts new): the newest stays.
    expect(keepOnePerPost(['x1', 'x2'], [], accounts)).toEqual({ ids: ['x2'], replaced: [], refused: [] });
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

  // An X account holding a post of this draft (waiting, on hold, posting or posted) is never swapped away: its post
  // stays, so the other X account is not chosen, and the screen says why.
  it('keeps an X account that holds a post, chosen or not, and refuses the other one', () => {
    expect(keepOnePerPost(['x1', 'b1', 'x2'], ['x1', 'b1'], accounts, ['x1'])).toEqual({ ids: ['x1', 'b1'], replaced: [], refused: [{ network: 'x', held: 'x1', asked: ['x2'] }] });
    // Held through its post only, not in the set.
    expect(keepOnePerPost(['b1', 'x2'], ['b1'], accounts, ['x1'])).toEqual({ ids: ['b1'], replaced: [], refused: [{ network: 'x', held: 'x1', asked: ['x2'] }] });
    // The held account itself, and other networks, are untouched.
    expect(keepOnePerPost(['x1', 'b1', 'b2'], ['b1'], accounts, ['x1'])).toEqual({ ids: ['x1', 'b1', 'b2'], replaced: [], refused: [] });
    // Nothing asked: the set as it was, said nothing.
    expect(keepOnePerPost(['b1', 'x2'], ['b1', 'x2'], accounts, ['x1']).refused).toEqual([]);
  });

  it('the choice never sends a second X account while the first holds a post: press, set, Undo and a new opening', async () => {
    const sent: string[][] = [];
    const refused: string[] = [];
    let held: string[] = ['x1'];
    const choice = createAccountChoice({
      send: async (_id, ids) => void sent.push([...ids]),
      remember: () => undefined,
      sendAfterMs: 0,
      held: () => held,
      refused: ({ network, held: by, asked }) => void refused.push(`${network}:${by}:${asked.join(',')}`),
    });
    choice.open({ draftId: 'd1', saved: ['x1', 'b1'], last: [], accounts });
    choice.toggle('x2');
    expect(choice.chosen()).toEqual(['x1', 'b1']);
    expect(refused).toEqual(['x:x1:x2']);
    // A saved choice, a mark, All or an Undo: a whole set at once.
    choice.set(['b1', 'x2']);
    expect(choice.chosen()).toEqual(['b1']);
    expect(refused).toEqual(['x:x1:x2', 'x:x1:x2']);
    await choice.flush();
    expect(sent.every((ids) => !ids.includes('x2'))).toBe(true);
    // Opened again with both in the set chosen last: the held one stays.
    choice.open({ draftId: null, saved: null, last: ['x2', 'x1'], accounts });
    expect(choice.chosen()).toEqual(['x1']);
    // Once its post is taken off, the other X account can be chosen, and replaces it as before.
    held = [];
    choice.toggle('x2');
    expect(choice.chosen()).toEqual(['x2']);
  });

  it('says why the other X account was not chosen, by the state of the post that holds X', () => {
    expect(heldOnePerPostWords('x', '@maya_two', '@maya_builds', 'scheduled')).toBe('X takes one account per post. To post as @maya_two, first take this post off @maya_builds.');
    expect(heldOnePerPostWords('x', '@maya_two', '@maya_builds', 'on_hold')).toBe('X takes one account per post. To post as @maya_two, first take this post off @maya_builds.');
    expect(heldOnePerPostWords('x', '@maya_two', '@maya_builds', 'posted')).toBe('X takes one account per post. This post is already on X as @maya_builds.');
    expect(heldOnePerPostWords('x', '@maya_two', '@maya_builds', 'posting')).toBe('X takes one account per post. @maya_builds is posting this now.');
  });

  it('an X account whose post is on hold is locked, so a press takes that post off; other networks keep on hold unlocked', () => {
    const posts = [
      { state: 'on_hold', socialAccount: { id: 'x1' } },
      { state: 'on_hold', socialAccount: { id: 'b1' } },
    ];
    const chips = chipStates(accounts, [], posts);
    expect(chips.find((chip) => chip.account.id === 'x1')).toMatchObject({ pressed: true, locked: true, postState: 'on_hold' });
    expect(chips.find((chip) => chip.account.id === 'b1')).toMatchObject({ pressed: false, locked: false, postState: null });
    // A disconnected X account whose post waits on hold keeps its chip, so the post never hides.
    const gone = chipStates([{ ...accounts[0]!, state: 'disconnected' as const }], [], posts);
    expect(gone.map((chip) => chip.account.id)).toEqual(['x1']);
  });

  it('a set the API refuses is not sent again: the set shown goes back to the one the API holds', async () => {
    let sends = 0;
    const choice = createAccountChoice({
      send: async () => {
        sends += 1;
        throw Object.assign(new Error('refused'), { status: 400 });
      },
      remember: () => undefined,
      sendAfterMs: 0,
      retryAfterMs: [0, 0, 0],
    });
    choice.open({ draftId: 'd1', saved: ['b1'], last: [], accounts });
    choice.toggle('b2');
    await choice.flush();
    await vi.runAllTimersAsync();
    expect(sends).toBe(1);
    expect(choice.chosen()).toEqual(['b1']);
    expect(choice.unsent()).toBe(false);
  });

  it('an account holds X while its post is not failed or canceled, as Schedule counts it', () => {
    const posts = [
      { state: 'scheduled', socialAccount: { id: 'a' } },
      { state: 'on_hold', socialAccount: { id: 'b' } },
      { state: 'posted', socialAccount: { id: 'c' } },
      { state: 'failed', socialAccount: { id: 'd' } },
      { state: 'canceled', socialAccount: { id: 'e' } },
      { state: 'posting', socialAccount: null },
    ];
    expect(heldAccounts(posts)).toEqual(['a', 'b', 'c']);
  });
});
