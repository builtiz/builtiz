import { describe, expect, it } from 'vitest';
import { countText, RULES } from '@builtiz/connectors/rules';
import { CHECK_NETWORKS, EMPTY_CHECK, checkText, editVersion, exampleCheck, hasCheckWork, restoreVersion, selectNetwork, undoRestore, versionText } from './post-checker';
import { scenarios } from './publishing-scenarios';

describe('social post checker', () => {
  it.each(CHECK_NETWORKS)('uses the composer rules for %s', (network) => {
    const text = 'New update 👨‍👩‍👧‍👦 https://example.com/a-very-long-link Café 日本語';
    const result = checkText(network, text);
    expect(result.used).toBe(countText(network, text));
    expect(result.limit).toBe(RULES[network].text.max);
    expect(result.difference).toBe(result.limit - result.used);
    expect(result.over).toBe(false);
    expect(checkText(network, 'a'.repeat(result.limit)).over).toBe(false);
    expect(checkText(network, 'a'.repeat(result.limit + 1)).over).toBe(true);
  });

  it('counts a link on X as 23 characters, regardless of length', () => {
    const result = checkText('x', 'https://example.com/a-very-long-link');
    expect(result.used).toBe(23);
    expect(result.note).toMatch(/23 characters/);
  });

  it('rejects text over the Bluesky byte limit even when the character count fits', () => {
    const joined = '👨‍👩‍👧‍👦'.repeat(300);
    const result = checkText('bluesky', joined);
    expect(result.used).toBe(300);
    expect(result.byteOver).toBe(true);
    expect(result.over).toBe(true);
  });

  it('keeps independent edits, even if a version is intentionally left empty or hidden', () => {
    let state = { ...EMPTY_CHECK, source: 'Original text' };
    state = editVersion(state, 'bluesky', 'Short edit');
    state = editVersion(state, 'linkedin', '');
    state = selectNetwork(state, 0, 'discord');
    expect(versionText(state, 'discord')).toBe('Original text');
    state = { ...state, source: 'New original' };
    state = selectNetwork(state, 0, 'bluesky');
    expect(versionText(state, 'bluesky')).toBe('Short edit');
    expect(versionText(state, 'linkedin')).toBe('');
    expect(versionText(state, 'discord')).toBe('New original');
    expect(selectNetwork(state, 0, 'linkedin')).toBe(state);
  });

  it('restores a version to the original and allows undoing the restore', () => {
    let state = { ...EMPTY_CHECK, source: 'Original' };
    state = editVersion(state, 'bluesky', 'Short version');
    state = restoreVersion(state, 'bluesky');
    expect(versionText(state, 'bluesky')).toBe('Original');
    state = { ...state, source: 'New original' };
    expect(versionText(state, 'bluesky')).toBe('New original');
    state = undoRestore(state, 'bluesky');
    expect(versionText(state, 'bluesky')).toBe('Short version');
    expect(versionText(state, 'linkedin')).toBe('New original');
  });

  it.each(scenarios)('loads the $id example with two distinct versions', (example) => {
    const state = exampleCheck(EMPTY_CHECK, example);
    expect(state.selected).toEqual([example.first.network, example.second.network]);
    expect(versionText(state, state.selected[0])).toBe(example.first.text);
    expect(versionText(state, state.selected[1])).toBe(example.second.text);
    expect(hasCheckWork(state)).toBe(true);
  });

  it.each(scenarios.filter(({ id }) => id === 'community' || id === 'disruption'))('keeps the $id team instructions out of new and restored public posts', (example) => {
    const state = exampleCheck(EMPTY_CHECK, example);
    const publicPost = example.first.network === 'discord' ? example.second : example.first;
    expect(state.source).toBe(publicPost.text);
    const switched = selectNetwork(state, 0, 'bluesky');
    expect(versionText(switched, 'bluesky')).toBe(publicPost.text);
    const network = state.selected[0] === 'discord' ? state.selected[1] : state.selected[0];
    const restored = restoreVersion(editVersion(state, network, 'Updated invitation'), network);
    expect(versionText(restored, network)).toBe(publicPost.text);
    expect(versionText(restored, 'discord')).not.toBe(publicPost.text);
  });

  it('does not overwrite work when an example opens', () => {
    const source = { ...EMPTY_CHECK, source: 'Already typed' };
    const edited = editVersion(EMPTY_CHECK, 'bluesky', 'Existing version');
    expect(exampleCheck(source, scenarios[0])).toBe(source);
    expect(exampleCheck(edited, scenarios[0])).toBe(edited);
  });
});
