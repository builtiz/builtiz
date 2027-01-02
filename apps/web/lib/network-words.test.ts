import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { afterEach, describe, expect, it } from 'vitest';
import { fittingLength, textCount } from './social-accounts';
import { CHOOSE_TO_COUNT, chosenNetworks, counterLines, limitLine, limitWords, LINKEDIN_FOLD, markFrom, overNotice, previewOf, previewForWords, wordsTabs, counters, counterWords, ownWordsMark, sharedAgainWords, withoutVersion, withVersion, wordsFor, writeVersion, writeVersionLabel } from './network-words';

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
    expect(markFrom('shared', [], words('x'.repeat(400)))).toBe(Number.MAX_SAFE_INTEGER);
    expect(markFrom('shared', ['test'], words('x'.repeat(400)))).toBe(280);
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
  it('says why when a network counts what people see as one character as more (an emoji on Threads)', () => {
    const line = limitLine(counters(['threads'], words('ship it 🚀')), 'shared');
    expect(line).toMatchObject({ fit: '488 left on Threads', note: 'On Threads, an emoji counts as more than 1 character.' });
    expect(limitWords(line)).toBe('488 left on Threads. On Threads, an emoji counts as more than 1 character.');
    // No emoji, nothing to explain; Bluesky counts as people see.
    expect(limitLine(counters(['threads'], words('ship it')), 'shared').note).toBeUndefined();
    expect(limitLine(counters(['bluesky'], words('ship it 🚀')), 'shared').note).toBeUndefined();
    // Threads counts these as more too, but they hold no emoji: the note would give the wrong reason.
    for (const text of ['नमस्ते', 'ไทย ที่', 'cafe\u0301', 'line\r\nbreak', 'Builtiz™ ships ©']) expect(limitLine(counters(['threads'], words(text)), 'shared').note, text).toBeUndefined();
    // Only under a count that is Threads': on the shared words with Bluesky the shortest, the line is Bluesky's.
    expect(limitLine(counters(['bluesky', 'threads'], words('x'.repeat(260) + ' 🚀')), 'shared')).toMatchObject({ fit: expect.stringContaining('Bluesky is the shortest') });
    expect(limitLine(counters(['bluesky', 'threads'], words('x'.repeat(260) + ' 🚀')), 'shared').note).toBeUndefined();
    // Bluesky alone over, the room left named on Threads: the note is about that count, so it shows.
    expect(limitLine(counters(['bluesky', 'threads'], words('x'.repeat(320) + ' 🚀')), 'shared')).toMatchObject({ over: expect.stringContaining('Bluesky'), fit: expect.stringContaining('on Threads'), note: 'On Threads, an emoji counts as more than 1 character.' });
  });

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

describe('a shorter limit with images', () => {
  it('counts Telegram to its caption limit once the post has an image there, and to its message limit without', async () => {
    const { counters, limitLine, limitsOf, markFrom } = await import('./network-words');
    const accounts = [{ network: 'telegram' as const }, { network: 'bluesky' as const }];
    const image = { id: 'a', kind: 'image' as const, url: '/api/media/a/file', description: '', contentType: 'image/jpeg', width: 40, height: 30, bytes: 1000 };
    const words = { text: 'x'.repeat(1025), versions: {} };
    expect(limitsOf(accounts, { ...words, media: [] }).telegram).toBe(4096);
    const pictured = { ...words, media: [image] };
    expect(limitsOf(accounts, pictured)).toEqual({ telegram: 1024, bluesky: 300 });
    const telegram = counters(['telegram'], pictured, limitsOf(accounts, pictured));
    expect(limitLine(telegram, 'telegram').over).toBe('1 over on Telegram');
    expect(markFrom('telegram', ['telegram'], pictured, limitsOf(accounts, pictured))).toBe(1024);
    // Telegram posts its words alone (no images ticked for it): its message limit again.
    expect(limitsOf(accounts, { ...pictured, mediaChoices: { telegram: { mode: 'none' } } }).telegram).toBe(4096);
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

describe('a network that counts with a function of its own: the mark and the cut', () => {
  // The test network borrows each count, so no real network is named and none of their pull requests edits this.
  const original = { ...RULES.test.text };
  afterEach(() => void (RULES.test.text = { ...original }));
  const segments = (text: string) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
  /** Like X: Chinese, Japanese and Korean 2, an emoji 2, a link with a dot 23, the rest 1. It says where its links are. */
  const LINK = /https?:\/\/[^\s()]+\.[^\s()]+/g;
  const weighted = Object.assign(
    (text: string) => {
      let total = 0;
      const rest = text.replace(LINK, () => {
        total += 23;
        return '';
      });
      for (const char of segments(rest)) total += /[　-鿿가-힯]|\p{Extended_Pictographic}/u.test(char) ? 2 : 1;
      return total;
    },
    { links: (text: string) => Array.from(text.matchAll(LINK), (match) => ({ start: match.index, end: match.index + match[0].length })) },
  );
  /** Like Threads: what people see, an emoji 2. */
  const emojiTwo = (text: string) => segments(text).reduce((sum, char) => sum + (/\p{Extended_Pictographic}/u.test(char) ? 2 : 1), 0);
  const use = (count: (text: string) => number, max: number) => void (RULES.test.text = { max, count });

  it('marks and cuts Chinese where the count passes the limit, not after as many characters', () => {
    use(weighted, 280);
    const text = '你'.repeat(145);
    expect(textCount('test', text)).toMatchObject({ used: 290, over: 10, markFrom: 140 });
    expect(previewOf('test', text)).toEqual({ shown: '你'.repeat(140), folded: false, cut: '你'.repeat(5) });
  });

  it('an emoji that takes the post past the limit is marked and cut whole', () => {
    use(emojiTwo, 500);
    const text = `${'a'.repeat(497)}😀`;
    expect(textCount('test', text)).toMatchObject({ used: 499, over: 0 });
    const over = `${'a'.repeat(499)}😀`;
    expect(textCount('test', over)).toMatchObject({ used: 501, over: 1, markFrom: 499 });
    expect(previewOf('test', over)).toEqual({ shown: 'a'.repeat(499), folded: false, cut: '😀' });
  });

  it('a long link counts as itself whole: a start that cuts it in half is not taken for the fit', () => {
    use(weighted, 280);
    // 250 + space + a link of 60 characters counted 23 = 274: it fits, though the link is long.
    const fits = `${'a'.repeat(250)} https://builtiz.com/${'x'.repeat(40)}`;
    expect(textCount('test', fits)).toMatchObject({ used: 274, over: 0 });
    expect(previewOf('test', fits).cut).toBeNull();
    // Over by 4 after the link: the cut takes the words after it, never part of the link.
    const over = `${fits} more words`;
    expect(textCount('test', over).over).toBeGreaterThan(0);
    const preview = previewOf('test', over);
    expect(preview.shown.startsWith(fits)).toBe(true);
    expect(over.slice(0, textCount('test', over).markFrom).startsWith(fits)).toBe(true);
  });

  it('never cuts inside a link: a link that takes the words past the limit is cut whole', () => {
    use(weighted, 280);
    const text = `${'a'.repeat(270)} https://builtiz.com/${'x'.repeat(30)}`;
    expect(textCount('test', text)).toMatchObject({ used: 294, markFrom: 271 });
    expect(previewOf('test', text)).toMatchObject({ shown: `${'a'.repeat(270)} `, cut: `https://builtiz.com/${'x'.repeat(30)}` });
    // A long word that is not a link is cut where the count passes the limit, as the network does.
    expect(textCount('test', 'a'.repeat(300)).markFrom).toBe(280);
  });

  it('a link later in the same word, or a short link, is never cut, and the words before it still show', () => {
    use(weighted, 280);
    expect(textCount('test', `${'a'.repeat(270)}(https://builtiz.com/abc)`).markFrom).toBe(271);
    expect(previewOf('test', `${'こ'.repeat(141)}https://builtiz.com/${'x'.repeat(40)}`).shown).toBe('こ'.repeat(140));
    expect(textCount('test', `${'a'.repeat(275)} https://builtiz.com`).markFrom).toBe(276);
  });

  it('stays quick on long words and long limits: a few dozen counts, not one per character', () => {
    let calls = 0;
    const counted = Object.assign(
      (text: string) => {
        calls += 1;
        return weighted(text);
      },
      { links: weighted.links },
    );
    use(counted, 280);
    textCount('test', `${'你好 '.repeat(2000)}`);
    expect(calls).toBeLessThan(40);
    calls = 0;
    textCount('test', 'a'.repeat(6000));
    expect(calls).toBeLessThan(40);
    calls = 0;
    use(counted, 25_000);
    textCount('test', 'a'.repeat(30_000));
    expect(calls).toBeLessThan(40);
    calls = 0;
    textCount('test', 'word '.repeat(5200));
    expect(calls).toBeLessThan(40);
  });

  it('finds the same place as trying every start, on 2,000 random posts', () => {
    const pieces = ['a', 'bb ', ' ', 'こ', '😀', 'https://builtiz.com/x', '(https://b.io)', 'word.', 'https://nodot'];
    let seed = 7;
    const random = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
    for (let run = 0; run < 2000; run += 1) {
      const max = 5 + Math.floor(random() * 60);
      let text = '';
      while (text.length < max * 2) text += pieces[Math.floor(random() * pieces.length)];
      const links = weighted.links(text);
      const ends = [0, ...Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.index + part.segment.length)].filter((at) => !links.some((link) => at > link.start && at < link.end));
      const brute = Math.max(...ends.filter((at) => weighted(text.slice(0, at)) <= max));
      expect(fittingLength(text, max, weighted), JSON.stringify({ text, max })).toBe(brute);
    }
  });

  it('a count falls only where a link appears, which is why the fit never stops inside one', () => {
    use(weighted, 280);
    const growing = 'https://builtiz';
    expect(weighted(growing)).toBe(15);
    expect(weighted(`${growing}.com`)).toBe(23);
    const long = 'https://averyveryverylongnamewithoutanydot';
    expect(weighted(`${long}.com`)).toBeLessThan(weighted(long));
  });
});

describe("every network's own count, as the editor relies on it", () => {
  // Names no network: a network whose count becomes a function is checked here by its own rules.
  const samples = ['hello world', 'こんにちは 世界', '😀 ship it 🚀', 'see https://builtiz.com/notes and builtiz.dev', 'done.Sometimes done.So sam.com@x', `${'😀'.repeat(60)} https://builtiz.com/x`, '(https://example.com/a_(b)) end.'];
  const segment = (text: string) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.index + part.segment.length);
  for (const network of NETWORKS) {
    const count = RULES[network].text.count;
    if (typeof count !== 'function') continue;
    it(`${network}: links in order and in bounds; the mark never past the limit, never inside a link, at most a word early`, () => {
      for (const text of samples) {
        const links = count.links?.(text) ?? [];
        let last = 0;
        for (const link of links) {
          expect(link.start, text).toBeGreaterThanOrEqual(last);
          expect(link.end, text).toBeGreaterThan(link.start);
          expect(link.end, text).toBeLessThanOrEqual(text.length);
          last = link.end;
        }
        const allowed = [0, ...segment(text)].filter((at) => !links.some((link) => at > link.start && at < link.end));
        for (const max of [3, 8, 15, 30, 60]) {
          const fit = fittingLength(text, max, count);
          expect(count(text.slice(0, fit)), `${text} at ${max}`).toBeLessThanOrEqual(max);
          expect(allowed, `${text} at ${max}`).toContain(fit);
          const best = Math.max(...allowed.filter((at) => count(text.slice(0, at)) <= max));
          expect(best - fit, `${text} at ${max}`).toBeLessThanOrEqual(25);
        }
      }
    });
  }
  it('runs for each network that counts with a function of its own (none yet on this branch is fine)', () => {
    expect(NETWORKS.length).toBeGreaterThan(0);
  });
});

describe('counting formatted words (Register 13 Dec, 51)', () => {
  it('counts Telegram without the marks where the words are formatted, Discord with them', () => {
    const words = { text: `**${'a'.repeat(4096)}**`, versions: {}, formattedWords: ['shared'] };
    const [telegram, discord] = counters(['telegram', 'discord'], words);
    expect(telegram).toMatchObject({ used: 4096, over: 0 });
    expect(discord).toMatchObject({ used: 4100 });
    expect(counters(['telegram'], { ...words, formattedWords: [] })[0]).toMatchObject({ used: 4100, over: 4 });
  });

  it('marks Telegram\'s overflow from the place the words without marks pass 4,096', () => {
    const text = `**${'a'.repeat(4096)}**b`;
    expect(markFrom('shared', ['telegram'], { text, versions: {}, formattedWords: ['shared'] })).toBe(4100);
    expect(markFrom('shared', ['telegram'], { text, versions: {} })).toBe(4096);
  });
});

describe('preview follows the words being edited', () => {
  const draft = words('Public walk at 10', { discord: 'Crew at 9:30' });
  it('opens the selected version instead of the first destination', () => {
    expect(previewForWords('discord', ['linkedin', 'discord'], draft)).toBe('discord');
  });
  it('skips tailored networks for shared words, including deliberately empty versions', () => {
    expect(previewForWords('shared', ['discord', 'linkedin'], draft)).toBe('linkedin');
    expect(previewForWords('shared', ['discord', 'linkedin'], words('Public', { discord: '' }))).toBe('linkedin');
  });
  it('shows the versions when no account gets the shared text and ignores removed destinations', () => {
    expect(previewForWords('shared', ['discord'], draft)).toBe('all');
    expect(previewForWords('discord', ['linkedin'], draft)).toBeNull();
    expect(previewForWords('shared', [], draft)).toBeNull();
  });
});
