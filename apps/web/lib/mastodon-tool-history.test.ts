import { MASTODON_LOOKUP_MAX } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import {
  mastodonToolFromHistory,
  mastodonToolHistoryState,
  type MastodonToolHistory,
} from './mastodon-tool-history';
import { POST_CHECK_MAX } from './site-tools';

const limit = { server: 'mastodon.example', maxCharacters: 503, stated: true };
const value: MastodonToolHistory = {
  server: 'mastodon.example',
  post: 'آخر حرف يهم',
  blueskyPost: 'A separate Bluesky version',
  comparing: true,
  shown: { limit, own: true },
  lastRead: limit,
};

describe('Mastodon tool navigation history', () => {
  it('round-trips validated work and preserves the router history fields', () => {
    const state = mastodonToolHistoryState({ __NA: true, tree: ['route'] }, value);
    expect(state).toMatchObject({ __NA: true, tree: ['route'] });
    expect(mastodonToolFromHistory(state)).toStrictEqual(value);
  });

  it('accepts the empty optional result state used before a lookup', () => {
    const empty = { ...value, blueskyPost: null, comparing: false, shown: null, lastRead: null };
    expect(mastodonToolFromHistory(mastodonToolHistoryState(null, empty))).toStrictEqual(empty);
  });

  it('rejects missing, non-object and unrecognized history entries', () => {
    for (const state of [null, true, [], {}, { builtizMastodonTool: null }, { builtizMastodonTool: [] }]) {
      expect(mastodonToolFromHistory(state)).toBeNull();
    }
  });

  it('rejects oversized text and invalid comparison flags', () => {
    const state = mastodonToolHistoryState({}, value);
    const saved = state.builtizMastodonTool as Record<string, unknown>;
    for (const changes of [
      { server: 'a'.repeat(MASTODON_LOOKUP_MAX + 1) },
      { post: 'a'.repeat(POST_CHECK_MAX + 1) },
      { blueskyPost: 'a'.repeat(POST_CHECK_MAX + 1) },
      { blueskyPost: false },
      { comparing: 'yes' },
    ]) {
      expect(mastodonToolFromHistory({ ...state, builtizMastodonTool: { ...saved, ...changes } })).toBeNull();
    }
  });

  it('rejects unnormalized and impossible measured limits', () => {
    const state = mastodonToolHistoryState({}, value);
    const saved = state.builtizMastodonTool as Record<string, unknown>;
    for (const badLimit of [
      { ...limit, server: 'MASTODON.EXAMPLE' },
      { ...limit, server: 'https://mastodon.example' },
      { ...limit, maxCharacters: 0 },
      { ...limit, maxCharacters: 1.5 },
      { ...limit, maxCharacters: 1_000_001 },
      { ...limit, stated: 'yes' },
    ]) {
      expect(mastodonToolFromHistory({ ...state, builtizMastodonTool: { ...saved, lastRead: badLimit } })).toBeNull();
      expect(mastodonToolFromHistory({
        ...state,
        builtizMastodonTool: { ...saved, shown: { limit: badLimit, own: true } },
      })).toBeNull();
    }
  });

  it('rejects invalid shown metadata without coercion', () => {
    const state = mastodonToolHistoryState({}, value);
    const saved = state.builtizMastodonTool as Record<string, unknown>;
    for (const shown of [
      {},
      { limit, own: 'yes' },
      { limit, own: true, readOn: false },
      { limit, own: true, readOn: 'a'.repeat(101) },
    ]) {
      expect(mastodonToolFromHistory({ ...state, builtizMastodonTool: { ...saved, shown } })).toBeNull();
    }
  });
});
