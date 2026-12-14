import { describe, expect, it } from 'vitest';
import { marksOffered, marksShown, mentionNetworks, nameAccounts, strayMarks, strayMarksWords, withoutMarks, withoutMarksLabel } from './rich-words';
import { whatFits, type TargetAccount } from './schedule-actions';

describe('where Bold and Italic are offered', () => {
  it('in a Telegram or Discord tab with its own words, never one showing the shared words', () => {
    expect(marksOffered('telegram', ['telegram', 'x'], { telegram: 'own' })).toBe(true);
    expect(marksOffered('discord', ['discord', 'x'], { discord: '' })).toBe(true);
    expect(marksOffered('telegram', ['telegram', 'x'], {})).toBe(false);
    expect(marksOffered('x', ['x'], { x: 'own' })).toBe(false);
  });

  it('in the shared words when they go only to Telegram and Discord, a one-network post included', () => {
    expect(marksOffered('shared', ['telegram'], {})).toBe(true);
    expect(marksOffered('shared', ['telegram', 'discord'], {})).toBe(true);
    expect(marksOffered('shared', ['telegram', 'bluesky'], {})).toBe(false);
    // Bluesky has words of its own: the shared words go to Telegram alone.
    expect(marksOffered('shared', ['telegram', 'bluesky'], { bluesky: 'own' })).toBe(true);
    expect(marksOffered('shared', [], {})).toBe(false);
  });
});

describe('where the marks are shown as bold and italic', () => {
  it('in formatted words, and in words that go only to Discord, which reads them itself', () => {
    expect(marksShown('shared', ['telegram'], {}, ['shared'])).toBe(true);
    expect(marksShown('shared', ['telegram'], {}, [])).toBe(false);
    expect(marksShown('shared', ['discord'], {}, [])).toBe(true);
    expect(marksShown('discord', ['discord', 'x'], { discord: 'a' }, [])).toBe(true);
    expect(marksShown('telegram', ['telegram'], { telegram: 'a' }, ['telegram'])).toBe(true);
    expect(marksShown('shared', ['discord', 'x'], {}, [])).toBe(false);
  });
});

describe('a network that would show the marks as stars', () => {
  it('is named, with a fix that writes its own words without the marks', () => {
    const words = { text: 'Big **news**', versions: {}, formattedWords: ['shared'] as const };
    expect(strayMarks(['telegram', 'x', 'linkedin'], words)).toEqual(['x', 'linkedin']);
    expect(strayMarks(['telegram', 'x'], { ...words, versions: { x: 'own' } })).toEqual([]);
    expect(strayMarks(['telegram', 'x'], { ...words, formattedWords: [] })).toEqual([]);
    expect(strayMarks(['telegram', 'x'], { ...words, text: 'no marks *here' })).toEqual([]);
    expect(strayMarksWords('x')).toBe('X would show the stars around your bold or italic words.');
    expect(withoutMarksLabel('x')).toBe('Write an X version');
    expect(withoutMarksLabel('linkedin')).toBe('Write a LinkedIn version');
    expect(withoutMarks('Big **news** \\*')).toBe('Big news *');
  });
});

describe('@names', () => {
  it('are marked and searched by the networks the open words go to', () => {
    expect(mentionNetworks('shared', ['bluesky', 'x'], {})).toEqual(['bluesky', 'x']);
    expect(mentionNetworks('mastodon', ['bluesky', 'mastodon'], { mastodon: 'a' })).toEqual(['mastodon']);
    const chosen = [
      { id: 'b', network: 'bluesky' as const },
      { id: 'm', network: 'mastodon' as const },
      { id: 't', network: 'telegram' as const },
    ];
    expect(nameAccounts('shared', chosen, {}).map((one) => one.id)).toEqual(['b', 'm']);
    expect(nameAccounts('shared', chosen, { mastodon: 'own' }).map((one) => one.id)).toEqual(['b']);
    expect(nameAccounts('mastodon', chosen, { mastodon: 'own' }).map((one) => one.id)).toEqual(['m']);
  });

  it('never from an account that needs reconnecting: Builtiz can\'t search there (seen by hand, 13 Dec)', () => {
    const chosen = [
      { id: 'b', network: 'bluesky' as const, state: 'needs_reconnecting' as const },
      { id: 'm', network: 'mastodon' as const, state: 'connected' as const },
    ];
    expect(nameAccounts('shared', chosen, {}).map((one) => one.id)).toEqual(['m']);
  });
});

describe('Telegram words that fit once the marks are taken out (review, 13 Dec)', () => {
  const telegram: TargetAccount = { id: 't', network: 'telegram', handle: 'release_notes', name: 'Release notes', state: 'connected' };
  // 4,096 letters, bold: 4,100 with the marks, 4,096 as Telegram counts them.
  const bold = `**${'a'.repeat(4096)}**`;
  it('are scheduled there, as the counter and the API say', () => {
    expect(whatFits([telegram], { text: bold, versions: {}, formattedWords: ['shared'] }).left).toEqual([]);
  });
  it('still count every star where the person never used Bold or Italic', () => {
    expect(whatFits([telegram], { text: bold, versions: {} }).left).toHaveLength(1);
  });
});
