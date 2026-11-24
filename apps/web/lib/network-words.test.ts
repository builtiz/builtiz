import { describe, expect, it } from 'vitest';
import { chosenNetworks, counterLine, counters, counterWords, ownWordsMark, sharedAgainWords, useSharedQuestion, withoutVersion, withVersion, wordsFor, writeVersion, writeVersionLabel } from './network-words';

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
    expect(over.map(counterLine)).toEqual([
      { words: 'Bluesky 10 over', offer: 'Write a Bluesky version', mark: null },
      { words: 'LinkedIn 2,690 left', offer: null, mark: null },
    ]);
    const own = counters(['bluesky'], words('x'.repeat(310), { bluesky: 'y'.repeat(320) }));
    expect(own.map(counterLine)).toEqual([{ words: 'Bluesky 20 over', offer: null, mark: 'Bluesky has its own words' }]);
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
  it('asks first, naming the network and what is lost', () => {
    expect(useSharedQuestion('bluesky')).toEqual({
      title: 'Use the shared words on Bluesky?',
      body: 'The words you wrote for Bluesky will be lost.',
      confirm: 'Use the shared words',
      keep: "Keep Bluesky's words",
    });
  });

  it('takes the version away, and Undo puts back the exact words', () => {
    const { versions, removed } = withoutVersion('bluesky', { bluesky: '  exact words\n', linkedin: 'l' });
    expect(versions).toEqual({ linkedin: 'l' });
    expect(removed).toBe('  exact words\n');
    expect(withVersion('bluesky', versions, removed!)).toEqual({ linkedin: 'l', bluesky: '  exact words\n' });
    expect(sharedAgainWords('bluesky')).toBe('Bluesky posts the shared words again.');
  });

  it('with no version there is nothing to take away', () => {
    expect(withoutVersion('bluesky', { linkedin: 'l' })).toEqual({ versions: { linkedin: 'l' }, removed: null });
  });
});
