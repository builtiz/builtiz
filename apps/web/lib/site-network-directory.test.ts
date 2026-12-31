import { describe, expect, it } from 'vitest';
import { networkPages } from './site-networks';
import { directoryCard } from '../app/(site)/site/networks/directory-data';
import { DEFAULT_FILTERS, matchingNetworks } from '../app/(site)/site/networks/directory-filters';

describe('network directory filters', () => {
  const cards = networkPages().map(directoryCard);
  const names = (matches: typeof cards) => matches.map(({ slug }) => slug);

  it('excludes preview accounts from every supported filter result', () => {
    expect(names(matchingNetworks(cards, DEFAULT_FILTERS))).toEqual(networkPages().filter(({ inReview }) => !inReview).map(({ slug }) => slug));
    expect(matchingNetworks(cards, { ...DEFAULT_FILTERS, format: 'video' })).toHaveLength(0);
  });

  it('combines group and photo requirements with the Free plan', () => {
    expect(names(matchingNetworks(cards, { account: 'community', format: 'photo', plan: 'free' })).sort()).toEqual(['discord', 'telegram']);
    expect(matchingNetworks(cards, { account: 'community', format: 'photo', plan: 'paid' })).toHaveLength(0);
  });

  it('keeps unconfirmed LinkedIn and X images out of the photo results', () => {
    expect(names(matchingNetworks(cards, { ...DEFAULT_FILTERS, format: 'photo' })).sort()).toEqual(['bluesky', 'discord', 'mastodon', 'telegram']);
  });

  it('separates text posting on X from Free plan support', () => {
    expect(names(matchingNetworks(cards, { account: 'personal', format: 'text', plan: 'paid' }))).toEqual(['x']);
  });
});
