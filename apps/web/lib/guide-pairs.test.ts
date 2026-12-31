import { expect, it } from 'vitest';
import { companion, guidePair, guidePairs, guideStory } from './guide-pairs';
import { EMPTY_CHECK, exampleCheck, versionText } from './post-checker';
import { networkPages } from './site-networks';
import { countText, RULES } from '@builtiz/connectors/rules';

it('keeps the paired text intact and private channels out of the shared original', () => {
  for (const pair of guidePairs()) {
    const loaded = exampleCheck(EMPTY_CHECK, pair);
    expect(loaded).not.toBe(EMPTY_CHECK);
    expect(['discord', 'telegram']).not.toContain(pair[pair.sharedVersion].network);
    for (const version of [pair.first, pair.second]) {
      expect(versionText(loaded, version.network)).toBe(version.text);
    }
    expect(exampleCheck(loaded, pair)).toBe(loaded);
  }
});

it.each(networkPages())('keeps the $name checker and walkthrough in sync with availability', (page) => {
  const partner = companion(page);
  expect(partner?.inReview).toBe(false);
  expect(Boolean(guidePair(page))).toBe(!page.inReview);
  expect(guidePair(page, { ...partner!, inReview: true })).toBeUndefined();
  expect(companion(page, [])).toBeUndefined();
});

it('keeps each guide’s public example distinct and within the selected network’s limits', () => {
  const pairs = guidePairs();
  expect(new Set(pairs.map(({ brand }) => brand)).size).toBe(pairs.length);
  expect(new Set(pairs.map(({ storyTitle }) => storyTitle)).size).toBe(pairs.length);
  for (const page of networkPages()) {
    const story = guideStory(page.slug);
    const partner = companion(page);
    expect(story, page.slug).toBeDefined();
    expect(partner, page.slug).toBeDefined();
    if (!story || !partner) continue;
    expect(story.counterpart, page.slug).not.toBe(partner.example.text);
    expect(page.example.text, page.slug).not.toBe(story.counterpart);
    expect(countText(partner.slug, story.counterpart), page.slug).toBeLessThanOrEqual(RULES[partner.slug].text.max);
    if (page.slug !== 'linkedin') {
      expect(page.example.text, page.slug).not.toMatch(/photo walk/i);
      expect(story.brief, page.slug).not.toMatch(/photo walk/i);
    }
  }
});
