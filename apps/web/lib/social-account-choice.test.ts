import { describe, expect, it } from 'vitest';
import { KEPT_DRAFTS, readChoices, readLastSet, rememberChoice, rememberLastSet, withChoice } from './social-account-choice';

const SA = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const DRAFT = 'aaaaaaaa-2222-4333-8444-555555555555';
const DRAFT_2 = 'bbbbbbbb-2222-4333-8444-555555555555';
const draftNo = (n: number) => `${String(n).padStart(8, '0')}-2222-4333-8444-555555555555`;

function storage() {
  const kept = new Map<string, string>();
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
}

describe('the social accounts remembered for posts', () => {
  it('keeps the last choice and each draft’s own, under the Builtiz account they were chosen for, as ids only', () => {
    const store = storage();
    rememberChoice(store, 'acc-1', SA, DRAFT);
    rememberChoice(store, 'acc-1', OTHER, DRAFT_2);
    expect([...store.kept.keys()]).toEqual(['builtiz:social-account:acc-1']);
    expect(JSON.parse(store.kept.get('builtiz:social-account:acc-1')!)).toEqual({ last: OTHER, drafts: { [DRAFT]: SA, [DRAFT_2]: OTHER } });
    expect(readChoices(store, 'acc-1')).toEqual({ last: OTHER, drafts: { [DRAFT]: SA, [DRAFT_2]: OTHER } });
  });

  it('a choice in a new draft is the last one only, until the draft has an id', () => {
    const store = storage();
    expect(rememberChoice(store, 'acc-1', SA, null)).toEqual({ last: SA, drafts: {} });
    expect(rememberChoice(store, 'acc-1', SA, DRAFT)).toEqual({ last: SA, drafts: { [DRAFT]: SA } });
  });

  it('is read only for its own account', () => {
    const store = storage();
    rememberChoice(store, 'acc-1', SA, DRAFT);
    rememberChoice(store, 'acc-2', OTHER, null);
    expect(readChoices(store, 'acc-1').last).toBe(SA);
    expect(readChoices(store, 'acc-2')).toEqual({ last: OTHER, drafts: {} });
    expect(readChoices(store, 'acc-3')).toEqual({ last: null, drafts: {} });
    expect(readChoices(store, null)).toEqual({ last: null, drafts: {} });
  });

  it('reads the plain id kept before as the last choice', () => {
    const store = storage();
    store.kept.set('builtiz:social-account:acc-1', SA);
    expect(readChoices(store, 'acc-1')).toEqual({ last: SA, drafts: {} });
    expect(rememberChoice(store, 'acc-1', OTHER, DRAFT)).toEqual({ last: OTHER, drafts: { [DRAFT]: OTHER } });
  });

  it('keeps the 200 drafts chosen for most recently', () => {
    let choices = { last: null as string | null, drafts: {} as Record<string, string> };
    for (let n = 0; n < KEPT_DRAFTS + 5; n += 1) choices = withChoice(choices, SA, draftNo(n));
    expect(Object.keys(choices.drafts)).toHaveLength(KEPT_DRAFTS);
    expect(choices.drafts[draftNo(0)]).toBeUndefined();
    expect(choices.drafts[draftNo(5)]).toBe(SA);
    // Choosing again for an old draft makes it the most recent one: it is the last to be dropped.
    choices = withChoice(choices, OTHER, draftNo(5));
    for (let n = 300; n < 300 + KEPT_DRAFTS - 1; n += 1) choices = withChoice(choices, SA, draftNo(n));
    expect(choices.drafts[draftNo(5)]).toBe(OTHER);
    expect(choices.drafts[draftNo(6)]).toBeUndefined();
  });

  it('never keeps or answers anything that is not an id', () => {
    const store = storage();
    rememberChoice(store, 'acc-1', 'abcd-efgh-ijkl-mnop', DRAFT);
    expect(store.kept.size).toBe(0);
    rememberChoice(store, 'acc-1', SA, 'my secret draft title');
    expect(store.kept.get('builtiz:social-account:acc-1')).toBe(JSON.stringify({ last: SA, drafts: {} }));
    store.kept.set('builtiz:social-account:acc-1', '<script>');
    expect(readChoices(store, 'acc-1')).toEqual({ last: null, drafts: {} });
    store.kept.set('builtiz:social-account:acc-1', JSON.stringify({ last: 'x', drafts: { [DRAFT]: 'y', nope: SA, [DRAFT_2]: OTHER }, more: 'words' }));
    expect(readChoices(store, 'acc-1')).toEqual({ last: null, drafts: { [DRAFT_2]: OTHER } });
    store.kept.set('builtiz:social-account:acc-1', '[1,2]');
    expect(readChoices(store, 'acc-1')).toEqual({ last: null, drafts: {} });
  });

  it('lasts for this screen only when the browser blocks its storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readChoices(blocked, 'acc-1')).toEqual({ last: null, drafts: {} });
    const first = rememberChoice(blocked, 'acc-1', SA, DRAFT);
    expect(first).toEqual({ last: SA, drafts: { [DRAFT]: SA } });
    expect(rememberChoice(blocked, 'acc-1', OTHER, DRAFT_2, first)).toEqual({ last: OTHER, drafts: { [DRAFT]: SA, [DRAFT_2]: OTHER } });
    expect(rememberChoice(null, 'acc-1', SA, DRAFT)).toEqual({ last: SA, drafts: { [DRAFT]: SA } });
  });
});

describe('the set of social accounts chosen last (a post can go to several)', () => {
  it('keeps the list, oldest choice first, beside the choices kept before', () => {
    const store = storage();
    rememberChoice(store, 'acc-1', SA, DRAFT);
    expect(rememberLastSet(store, 'acc-1', [OTHER, SA])).toEqual([OTHER, SA]);
    expect(readLastSet(store, 'acc-1')).toEqual([OTHER, SA]);
    // The choices kept before stay as they were, and a later single choice keeps the list.
    expect(readChoices(store, 'acc-1')).toEqual({ last: SA, drafts: { [DRAFT]: SA } });
    rememberChoice(store, 'acc-1', OTHER, DRAFT_2);
    expect(readLastSet(store, 'acc-1')).toEqual([OTHER, SA]);
  });

  it('reads the single id kept before as a list of one, in both old forms', () => {
    const plain = storage();
    plain.setItem('builtiz:social-account:acc-1', SA);
    expect(readLastSet(plain, 'acc-1')).toEqual([SA]);
    const older = storage();
    older.setItem('builtiz:social-account:acc-1', JSON.stringify({ last: OTHER, drafts: {} }));
    expect(readLastSet(older, 'acc-1')).toEqual([OTHER]);
  });

  it('an empty list is kept as a choice too (Clear), and anything that is not an id is dropped', () => {
    const store = storage();
    rememberChoice(store, 'acc-1', SA, null);
    rememberLastSet(store, 'acc-1', []);
    expect(readLastSet(store, 'acc-1')).toEqual([]);
    store.setItem('builtiz:social-account:acc-1', JSON.stringify({ last: SA, drafts: {}, chosen: [OTHER, 'nope', 3, OTHER] }));
    expect(readLastSet(store, 'acc-1')).toEqual([OTHER]);
  });

  it('with nobody signed in or a blocked store, nothing is read and the list still answers', () => {
    expect(readLastSet(null, 'acc-1')).toEqual([]);
    expect(readLastSet(storage(), null)).toEqual([]);
    const blocked = { getItem: () => null, setItem: () => { throw new Error('full'); } };
    expect(rememberLastSet(blocked, 'acc-1', [SA])).toEqual([SA]);
  });
});
