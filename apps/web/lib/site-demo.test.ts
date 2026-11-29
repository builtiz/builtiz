import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
// The connectors' own source, read in the test only: the page itself never loads them.
import { connectors } from '../../../packages/connectors/src/index.ts';
import { BUILT_NOT_OPEN, DEMO_TEXT_MAX, demoCountLine, demoNetworks, demoNote, demoSummary, demoWords, overAdvice, SAMPLE_ACCOUNTS, SAMPLE_POST, SHOWN_PAST_LIMIT, typedEarly } from './site-demo';
import { HOSTED_NETWORKS } from './site-claims';

describe('demoNetworks', () => {
  it('shows the networks open on the hosted copy first, then the built ones marked soon, and never one not built', () => {
    const shown = demoNetworks();
    const expected = NETWORKS.filter((network) => HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network));
    expect(shown.map((one) => one.network).sort()).toEqual([...expected].sort());
    for (const one of shown) expect(one.soon).toBe(HOSTED_NETWORKS[one.network] !== 'live');
    const firstSoon = shown.findIndex((one) => one.soon);
    if (firstSoon >= 0) expect(shown.slice(firstSoon).every((one) => one.soon)).toBe(true);
    expect(shown.map((one) => one.name)).toEqual(shown.map((one) => RULES[one.network].name));
  });

  it('never shows a network whose connector is not built, whether it is claimed live or listed as built', () => {
    // The connectors themselves say which are stubs: the page can never call one built, whatever the claims say.
    const all = connectors();
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] === 'live' || BUILT_NOT_OPEN.has(network)) expect(all[network].notBuilt, network).toBeUndefined();
    }
    for (const one of demoNetworks()) expect(all[one.network].notBuilt, one.network).toBeUndefined();
  });

  it('never shows a network that is neither live nor built, so the page never calls a stub built', () => {
    // Named by no network: a network's own pull request only adds itself to BUILT_NOT_OPEN.
    const shown = demoNetworks().map((one) => one.network);
    for (const network of NETWORKS) {
      if (HOSTED_NETWORKS[network] !== 'live' && !BUILT_NOT_OPEN.has(network)) expect(shown, network).not.toContain(network);
    }
  });

  it('shows Mastodon, live since 28 Nov 2026, not marked soon', () => {
    expect(demoNetworks().find((one) => one.network === 'mastodon')).toEqual({ network: 'mastodon', name: 'Mastodon', soon: false });
  });

  it('shows X, live since 29 Nov 2026, not marked soon', () => {
    expect(demoNetworks().find((one) => one.network === 'x')).toEqual({ network: 'x', name: 'X', soon: false });
  });

  it('shows Threads as built, not open yet, counting an emoji as its bytes', () => {
    expect(demoNetworks().find((one) => one.network === 'threads')).toEqual({ network: 'threads', name: 'Threads', soon: true });
    expect(demoNote('threads', SAMPLE_POST)).toEqual({ words: 'Threads · 197 characters left', tone: 'fits' });
    // An emoji weighs more on Threads: the card says why its count drops faster.
    expect(demoNote('threads', 'नमस्ते').note).toBeUndefined();
    expect(demoNote('threads', '👩‍💻')).toEqual({ words: 'Threads · 489 characters left', tone: 'fits', note: 'On Threads, an emoji counts as more than 1 character.' });
  });

  it('has a sample account for every network it shows', () => {
    for (const one of demoNetworks()) expect(SAMPLE_ACCOUNTS[one.network], one.network).toBeTruthy();
  });
});

describe('the sample post', () => {
  it('shows each kind of note: Bluesky cuts it, LinkedIn folds it', () => {
    expect(demoNote('bluesky', SAMPLE_POST)).toEqual({ words: 'Bluesky · 3 characters over', tone: 'over' });
    expect(demoNote('linkedin', SAMPLE_POST)).toEqual({ words: 'LinkedIn · folds after about 210 characters', tone: 'folds' });
    expect(demoCountLine(SAMPLE_POST)).toBe('303 characters · 1 link');
  });
});

describe('demoNote', () => {
  it('says how much room is left while the words fit and do not fold', () => {
    expect(demoNote('bluesky', '')).toEqual({ words: 'Bluesky · 300 characters left', tone: 'fits' });
    expect(demoNote('bluesky', 'Shipped.')).toEqual({ words: 'Bluesky · 292 characters left', tone: 'fits' });
    expect(demoNote('linkedin', 'Shipped.')).toEqual({ words: 'LinkedIn · 2,992 characters left', tone: 'fits' });
  });

  it('counts each network its own way: an emoji is 1 on Bluesky and 3 on LinkedIn', () => {
    expect(demoNote('bluesky', '👩‍💻')).toEqual({ words: 'Bluesky · 299 characters left', tone: 'fits' });
    expect(demoNote('linkedin', '👩‍💻')).toEqual({ words: 'LinkedIn · 2,997 characters left', tone: 'fits' });
  });

  it('says how much is over, before it says anything about a fold', () => {
    expect(demoNote('linkedin', 'a '.repeat(1510))).toEqual({ words: 'LinkedIn · 20 characters over', tone: 'over' });
    expect(demoNote('bluesky', 'a'.repeat(1301))).toEqual({ words: 'Bluesky · 1,001 characters over', tone: 'over' });
  });
});

describe('words', () => {
  it('counts characters and links in a plural-safe line', () => {
    expect(demoCountLine('')).toBe('0 characters');
    expect(demoCountLine('a')).toBe('1 character');
    expect(demoCountLine('see https://a.example/x and https://b.example/y')).toBe('47 characters · 2 links');
    // A link written without https:// is a link too, as X counts it (23), so the box and X's card agree.
    expect(demoCountLine('notes on paperkite.app today')).toBe('28 characters · 1 link');
  });

  it('offers own words for a network that is over', () => {
    expect(overAdvice('bluesky')).toBe('In Builtiz you can give Bluesky its own, shorter words.');
    // X's count differs from the box's because of its links: its count note says why, on its card.
    expect(demoNote('x', 'see https://paperkite.example/notes/2-4').note).toBe('On X, a link counts as 23 characters.');
    expect(demoNote('x', 'no link').note).toBeUndefined();
  });

  it('reads every note in one sentence for screen readers', () => {
    // Each note, then why a count runs ahead of the typing (the sample has a link, so X's note).
    expect(demoSummary(SAMPLE_POST)).toBe(
      demoNetworks()
        .map((one) => demoNote(one.network, SAMPLE_POST).words.replace(' · ', ': '))
        .join('. ') + '. On X, a link counts as 23 characters.',
    );
    expect(demoSummary(SAMPLE_POST)).toContain('Bluesky: 3 characters over');
  });
});

describe('demoWords', () => {
  it('draws every word while near the limit, and stops a little past it with "…"', () => {
    expect(demoWords('bluesky', SAMPLE_POST)).toBe(SAMPLE_POST);
    const long = 'a'.repeat(300 + SHOWN_PAST_LIMIT + 50);
    expect(demoWords('bluesky', long)).toBe(`${'a'.repeat(300 + SHOWN_PAST_LIMIT)}…`);
    expect(demoWords('linkedin', long)).toBe(long);
  });

  it('stops a little past the limit as the network counts: on Threads an emoji weighs 4, so fewer are drawn', () => {
    // 500 + 120 counted the Threads way is 155 emoji, not 620.
    expect(demoWords('threads', '😀'.repeat(400))).toBe(`${'😀'.repeat(155)}…`);
  });

  it('never splits what people see as one character', () => {
    const shown = demoWords('bluesky', '👩‍💻'.repeat(500));
    expect(shown.endsWith('👩‍💻…')).toBe(true);
  });
});

describe('typedEarly', () => {
  it('keeps what the visitor typed before the code loaded, and nothing else', () => {
    expect(typedEarly('Hello', SAMPLE_POST)).toBe('Hello');
    expect(typedEarly('', SAMPLE_POST)).toBe('');
    expect(typedEarly(SAMPLE_POST, SAMPLE_POST)).toBeNull();
    expect(typedEarly(null, SAMPLE_POST)).toBeNull();
    expect(typedEarly(undefined, SAMPLE_POST)).toBeNull();
  });
});

describe('demoCountLine at the limit', () => {
  it('says why typing stops', () => {
    expect(demoCountLine('a'.repeat(DEMO_TEXT_MAX))).toBe('3,500 characters, the most this demo takes');
  });
});
