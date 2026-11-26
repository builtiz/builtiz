import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { demoCountLine, demoNetworks, demoNote, demoSummary, overAdvice, SAMPLE_POST } from './site-demo';
import { HOSTED_NETWORKS } from './site-claims';

describe('demoNetworks', () => {
  it('shows every network in the registry, the ones open on the hosted copy first, the rest marked soon', () => {
    const shown = demoNetworks();
    expect(shown.map((one) => one.network).sort()).toEqual([...NETWORKS].sort());
    for (const one of shown) expect(one.soon).toBe(HOSTED_NETWORKS[one.network] !== 'live');
    const firstSoon = shown.findIndex((one) => one.soon);
    if (firstSoon >= 0) expect(shown.slice(firstSoon).every((one) => one.soon)).toBe(true);
    expect(shown.map((one) => one.name)).toEqual(shown.map((one) => RULES[one.network].name));
  });
});

describe('the sample post', () => {
  it('shows each kind of note: Bluesky cuts it, LinkedIn folds it', () => {
    expect(demoNote('bluesky', SAMPLE_POST)).toEqual({ words: 'Bluesky · 3 over', tone: 'over' });
    expect(demoNote('linkedin', SAMPLE_POST)).toEqual({ words: 'LinkedIn · folds after about 210', tone: 'folds' });
    expect(demoCountLine(SAMPLE_POST)).toBe('303 characters · 1 link');
  });
});

describe('demoNote', () => {
  it('says how much room is left while the words fit and do not fold', () => {
    expect(demoNote('bluesky', '')).toEqual({ words: 'Bluesky · 300 left', tone: 'fits' });
    expect(demoNote('bluesky', 'Shipped.')).toEqual({ words: 'Bluesky · 292 left', tone: 'fits' });
    expect(demoNote('linkedin', 'Shipped.')).toEqual({ words: 'LinkedIn · 2,992 left', tone: 'fits' });
  });

  it('counts each network its own way: an emoji is 1 on Bluesky and 3 on LinkedIn', () => {
    expect(demoNote('bluesky', '👩‍💻')).toEqual({ words: 'Bluesky · 299 left', tone: 'fits' });
    expect(demoNote('linkedin', '👩‍💻')).toEqual({ words: 'LinkedIn · 2,997 left', tone: 'fits' });
  });

  it('says how much is over, before it says anything about a fold', () => {
    expect(demoNote('linkedin', 'a '.repeat(1510))).toEqual({ words: 'LinkedIn · 20 over', tone: 'over' });
    expect(demoNote('bluesky', 'a'.repeat(1301))).toEqual({ words: 'Bluesky · 1,001 over', tone: 'over' });
  });
});

describe('words', () => {
  it('counts characters and links in a plural-safe line', () => {
    expect(demoCountLine('')).toBe('0 characters');
    expect(demoCountLine('a')).toBe('1 character');
    expect(demoCountLine('see https://a.example/x and https://b.example/y')).toBe('47 characters · 2 links');
  });

  it('offers own words for a network that is over', () => {
    expect(overAdvice('bluesky')).toBe('In Builtiz you can give Bluesky its own, shorter words.');
  });

  it('reads every note in one sentence for screen readers', () => {
    expect(demoSummary(SAMPLE_POST)).toBe(
      demoNetworks()
        .map((one) => demoNote(one.network, SAMPLE_POST).words.replace(' · ', ': '))
        .join('. ') + '.',
    );
    expect(demoSummary(SAMPLE_POST)).toContain('Bluesky: 3 over');
  });
});
