import { describe, expect, it } from 'vitest';
import { CHOOSE_TO_COUNT, chosenNetworks, counterLines, limitLine, limitWords, LINKEDIN_FOLD, markFrom, overNotice, previewOf, wordsTabs, counters, counterWords, ownWordsMark, sharedAgainWords, withoutVersion, withVersion, wordsFor, writeVersion, writeVersionLabel } from './network-words';

const words = (text: string, versions = {}) => ({ text, versions });

describe("each network's words", () => {
  it("are the network's own version, else the shared words", () => {
    const draft = words('shared', { bluesky: 'for Bluesky' });
    expect(wordsFor('bluesky', draft)).toBe('for Bluesky');
    expect(wordsFor('linkedin', draft)).toBe('shared');
    expect(wordsFor('test', draft)).toBe('shared');
  });

  it('an empty version is still the version: the person cleared those words on purpose', () => {
    expect(wordsFor('bluesky', words('shared', { bluesky: '' }))).toBe('');
  });
});

describe('the networks counted', () => {
  it('one per network, in the order first chosen, even with two accounts on one network', () => {
    expect(chosenNetworks([{ network: 'linkedin' }, { network: 'bluesky' }, { network: 'linkedin' }])).toEqual(['linkedin', 'bluesky']);
  });
});

describe('the counter of each chosen network', () => {
  it("counts that network's own words its own way", () => {
    // An emoji family is 1 on Bluesky (as people see it) and 7 on LinkedIn (code points).
    const family = '👨‍👩‍👧‍👦';
    expect(counters(['bluesky', 'linkedin'], words(family))).toEqual([
      { network: 'bluesky', used: 1, limit: 300, over: 0, own: false },
      { network: 'linkedin', used: 7, limit: 3000, over: 0, own: false },
    ]);
  });

  it('says how many are left or over, with thousands separators', () => {
    expect(counterWords({ network: 'linkedin', used: 212, limit: 3000, over: 0, own: false })).toBe('LinkedIn 2,788 left');
    expect(counterWords({ network: 'bluesky', used: 312, limit: 300, over: 12, own: false })).toBe('Bluesky 12 over');
    expect(counterWords({ network: 'linkedin', used: 4200, limit: 3000, over: 1200, own: true })).toBe('LinkedIn 1,200 over');
  });

  it("a network's words within its characters but over its bytes count as over", () => {
    const [bluesky] = counters(['bluesky'], words('👨‍👩‍👧‍👦'.repeat(200)));
    expect(bluesky).toMatchObject({ used: 200, over: 1 });
  });

  it('offers "Write a Bluesky version" on the line of a network that is over and has no words of its own', () => {
    const over = counters(['bluesky', 'linkedin'], words('x'.repeat(310)));
    expect(counterLines(over, 'shared')).toEqual([
      { network: 'bluesky', words: 'Bluesky 10 over', over: true, offer: 'Write a Bluesky version' },
      { network: 'linkedin', words: 'LinkedIn 2,690 left', over: false, offer: 'Write a LinkedIn version' },
    ]);
  });

  it('offers no version before there are words to differ from', () => {
    expect(counterLines(counters(['bluesky', 'linkedin'], words('')), 'shared').map((line) => line.offer)).toEqual([null, null]);
  });

  it('offers no version when one network posts the words: there is nothing to share them with, so the person cuts', () => {
    expect(counterLines(counters(['bluesky'], words('x'.repeat(310))), 'shared')).toEqual([{ network: 'bluesky', words: 'Bluesky 10 over', over: true, offer: null }]);
  });

  it("on the shared words, a network with its own words says so instead of a count of words not shown", () => {
    const own = counters(['bluesky', 'linkedin'], words('x'.repeat(310), { bluesky: 'y'.repeat(320) }));
    expect(counterLines(own, 'shared')).toEqual([
      { network: 'bluesky', words: 'Bluesky has its own words', over: false, offer: null },
      { network: 'linkedin', words: 'LinkedIn 2,690 left', over: false, offer: null },
    ]);
  });

  it("in a network's tab, only that network's counter shows: the words on screen are its own", () => {
    const own = counters(['bluesky', 'linkedin'], words('x'.repeat(310), { bluesky: 'y'.repeat(320) }));
    expect(counterLines(own, 'bluesky')).toEqual([{ network: 'bluesky', words: 'Bluesky 20 over', over: true, offer: null }]);
    expect(writeVersionLabel('linkedin')).toBe('Write a LinkedIn version');
    expect(ownWordsMark('linkedin')).toBe('LinkedIn has its own words');
  });
});

describe('a version of its own', () => {
  it('starts as a copy of the shared words, and later edits to the shared words never change it', () => {
    const versions = writeVersion('bluesky', words('the shared words', { linkedin: 'l' }));
    expect(versions).toEqual({ linkedin: 'l', bluesky: 'the shared words' });
    expect(wordsFor('bluesky', { text: 'shared words, edited later', versions })).toBe('the shared words');
  });

  it('writing it again keeps the words already written', () => {
    expect(writeVersion('bluesky', words('shared', { bluesky: 'mine' }))).toEqual({ bluesky: 'mine' });
  });
});

describe('"Use the shared words again"', () => {
  it('takes the version away, and Undo puts back the exact words', () => {
    const { versions, removed } = withoutVersion('bluesky', { bluesky: '  exact words\n', linkedin: 'l' });
    expect(versions).toEqual({ linkedin: 'l' });
    expect(removed).toBe('  exact words\n');
    expect(withVersion('bluesky', versions, removed!)).toEqual({ linkedin: 'l', bluesky: '  exact words\n' });
    expect(sharedAgainWords('bluesky')).toBe('Bluesky uses the shared words again.');
  });

  it('with no version there is nothing to take away', () => {
    expect(withoutVersion('bluesky', { linkedin: 'l' })).toEqual({ versions: { linkedin: 'l' }, removed: null });
  });
});

describe('the preview, as each network shows the words', () => {
  it('shows short words whole', () => {
    expect(previewOf('bluesky', 'Hello')).toEqual({ shown: 'Hello', folded: false, cut: null });
    expect(previewOf('linkedin', 'Hello')).toEqual({ shown: 'Hello', folded: false, cut: null });
  });
  it('cuts Bluesky at 300 characters as people see them', () => {
    const words = `${'a'.repeat(298)}👍🏽👍🏽xyz`;
    const preview = previewOf('bluesky', words);
    expect(preview.shown).toBe(`${'a'.repeat(298)}👍🏽👍🏽`);
    expect(preview.cut).toBe('xyz');
  });
  it('folds LinkedIn after about 210 characters, at a space', () => {
    const words = `${'word '.repeat(60)}end`;
    const preview = previewOf('linkedin', words);
    expect(preview.folded).toBe(true);
    expect(preview.shown.length).toBeLessThanOrEqual(LINKEDIN_FOLD);
    expect(preview.shown.endsWith('word')).toBe(true);
    expect(preview.cut).toBeNull();
  });
  it('keeps LinkedIn words past 3,000 as cut', () => {
    expect(previewOf('linkedin', 'x'.repeat(3005)).cut).toBe('xxxxx');
  });
});

describe('the tabs over the words, and where the editor marks', () => {
  it('shows a tab for each chosen network with its own words', () => {
    expect(wordsTabs(['bluesky', 'linkedin'], words('Hi', { bluesky: 'Yo' }))).toEqual(['shared', 'bluesky']);
    expect(wordsTabs(['linkedin'], words('Hi', { bluesky: 'Yo' }))).toEqual(['shared']);
  });
  it('marks the shared words from the smallest limit of the networks that post them', () => {
    expect(markFrom('shared', ['bluesky', 'linkedin'], words('Hi'))).toBe(300);
    expect(markFrom('shared', ['bluesky', 'linkedin'], words('Hi', { bluesky: 'Yo' }))).toBe(3000);
    expect(markFrom('shared', [], words('Hi'))).toBe(280);
    expect(markFrom('bluesky', ['bluesky'], words('Hi', { bluesky: 'Yo' }))).toBe(300);
  });
});

describe('what screen readers are told at the limit', () => {
  it('names the networks the words are over, once', () => {
    expect(overNotice(counters(['bluesky', 'linkedin'], words('x'.repeat(301))))).toBe('The words are too long for Bluesky.');
    expect(overNotice(counters(['bluesky'], words('hi')))).toBeNull();
  });
});

describe('the one line under the words', () => {
  it('on the shared words: the room left on the shortest network that posts them', () => {
    expect(limitLine(counters(['bluesky', 'linkedin'], words('x'.repeat(267))), 'shared')).toEqual({ over: null, fit: '33 left · Bluesky is the shortest', quiet: null });
    expect(limitLine(counters(['linkedin'], words('hello')), 'shared')).toEqual({ over: null, fit: '2,995 left on LinkedIn', quiet: null });
  });

  it('a network over its limit comes first, named alone or counted', () => {
    expect(limitLine(counters(['bluesky', 'linkedin'], words('x'.repeat(312))), 'shared')).toEqual({ over: '12 over on Bluesky', fit: '2,688 left on LinkedIn', quiet: null });
    const both = counters(['bluesky', 'linkedin'], words('x'.repeat(3100)));
    expect(limitLine(both, 'shared')).toEqual({ over: 'Too long for 2 networks', fit: null, quiet: null });
  });

  it("a network with its own words is not the shortest of the shared words, but its own words over the limit are said", () => {
    const own = counters(['bluesky', 'linkedin'], words('hello', { bluesky: 'x'.repeat(310) }));
    expect(limitLine(own, 'shared')).toEqual({ over: '10 over on Bluesky', fit: '2,995 left on LinkedIn', quiet: null });
  });

  it("on a network's own tab, that network alone", () => {
    const own = counters(['bluesky', 'linkedin'], words('hello', { bluesky: 'x'.repeat(310) }));
    expect(limitLine(own, 'bluesky')).toEqual({ over: '10 over on Bluesky', fit: null, quiet: null });
    expect(limitLine(counters(['bluesky'], words('', { bluesky: 'hi' })), 'bluesky')).toEqual({ over: null, fit: '298 left on Bluesky', quiet: null });
  });

  it('with nothing chosen, says how to see it; read to screen readers as one sentence', () => {
    expect(limitLine([], 'shared')).toEqual({ over: null, fit: null, quiet: CHOOSE_TO_COUNT });
    expect(limitWords({ over: '12 over on Bluesky', fit: '2,688 left on LinkedIn', quiet: null })).toBe('12 over on Bluesky. 2,688 left on LinkedIn');
  });
});

describe('nothing chosen is said one way', () => {
  it('every ask for a choice starts with the main button\'s words', async () => {
    const words = await import('./network-words');
    for (const sentence of [words.CHOOSE_TO_COUNT, words.CHOOSE_TO_PREVIEW, words.CHOOSE_NOTHING_SCHEDULED, words.CHOOSE_NOTHING_POSTED]) {
      expect(sentence.startsWith(`${words.CHOOSE_WHERE} `) || sentence.startsWith(`${words.CHOOSE_WHERE}.`)).toBe(true);
    }
  });
});

describe('two servers with different limits', () => {
  it('the count line names the account whose limit is counted to', async () => {
    const { shortestNamed, limitLine, counters, limitsOf } = await import('./network-words');
    const accounts = [
      { network: 'mastodon' as const, textMax: 1000, handle: 'maya@big.example' },
      { network: 'mastodon' as const, textMax: 500, handle: 'sam@small.example' },
    ];
    const named = shortestNamed(accounts);
    expect(named).toEqual({ mastodon: '@sam@small.example' });
    const list = counters(['mastodon'], { text: 'x'.repeat(641), versions: {} }, limitsOf(accounts));
    expect(limitLine(list, 'shared', named).over).toBe('141 over for @sam@small.example');
    // One limit for all: said of the network, as before.
    expect(shortestNamed([accounts[0]!])).toEqual({});
    // Two accounts share the shortest limit: said of the network.
    expect(shortestNamed([...accounts, { network: 'mastodon' as const, textMax: 500, handle: 'lee@small.example' }])).toEqual({});
    // With another network chosen, "is the shortest" names the account too.
    const two = counters(['mastodon', 'linkedin'], { text: 'hi', versions: {} }, limitsOf(accounts));
    expect(limitLine(two, 'shared', named).fit).toBe('498 left · @sam@small.example is the shortest');
  });
});

describe('the article before a name', () => {
  it('is said as the name sounds', async () => {
    const { writeVersionLabel } = await import('./network-words');
    expect(writeVersionLabel('x')).toBe('Write an X version');
    expect(writeVersionLabel('linkedin')).toBe('Write a LinkedIn version');
    expect(writeVersionLabel('mastodon')).toBe('Write a Mastodon version');
  });
});
