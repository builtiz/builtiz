import type { Network } from '@builtiz/connectors/rules';

export type AccountKind = 'personal' | 'community' | 'professional' | 'video';
export type PostFormat = 'text' | 'photo' | 'video';

export type DirectoryCard = {
  slug: Network;
  href: string;
  name: string;
  destination: string;
  steps: string;
  account: AccountKind;
  formats: PostFormat[];
  plan: 'free' | 'paid';
  review?: string;
  formatLabel: string;
};

export type DirectoryFilters = {
  account: AccountKind | 'all';
  format: PostFormat | 'all';
  plan: DirectoryCard['plan'] | 'all';
};

export const DEFAULT_FILTERS: DirectoryFilters = { account: 'all', format: 'all', plan: 'all' };

export const ACCOUNT_KINDS: Record<Network, AccountKind> = {
  bluesky: 'personal',
  mastodon: 'personal',
  linkedin: 'personal',
  x: 'personal',
  threads: 'personal',
  telegram: 'community',
  discord: 'community',
  youtube: 'video',
  instagram: 'professional',
  tiktok: 'personal',
};

export function matchingNetworks(cards: DirectoryCard[], filters: DirectoryFilters): DirectoryCard[] {
  return cards.filter((card) =>
    !card.review
    && (filters.account === 'all' || card.account === filters.account)
    && (filters.format === 'all' || card.formats.includes(filters.format))
    && (filters.plan === 'all' || card.plan === filters.plan),
  );
}
