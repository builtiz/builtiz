import { describe, expect, it } from 'vitest';
import { findMention, markedMentions, searchesNames } from '../src/index.js';

/** Which @names a network makes a real mention, so the editor marks only those (Register 13 Dec, 51). */
describe('@names that are real mentions', () => {
  it('Bluesky: a handle, which always has a dot', () => {
    expect(findMention(['bluesky'], 'hi @jo.bsky.social!')).toEqual({ start: 3, end: 18 });
    expect(findMention(['bluesky'], 'hi @jo')).toBeNull();
    expect(findMention(['bluesky'], 'thanks @jo.dev.')).toEqual({ start: 7, end: 14 });
  });

  it('Mastodon: @name, and @name@server', () => {
    expect(findMention(['mastodon'], 'hi @jo')).toEqual({ start: 3, end: 6 });
    expect(findMention(['mastodon'], 'hi @jo@mastodon.social.')).toEqual({ start: 3, end: 22 });
  });

  it('Telegram: @username of 5 to 32 letters, digits or _', () => {
    expect(findMention(['telegram'], 'by @builtiz_news today')).toEqual({ start: 3, end: 16 });
    expect(findMention(['telegram'], 'by @jo')).toBeNull();
  });

  it('never an email address, nor a network that makes no mentions', () => {
    expect(findMention(['bluesky', 'mastodon', 'telegram'], 'mail jo@example.com')).toBeNull();
    expect(findMention(['linkedin', 'discord', 'x', 'threads'], 'hi @jo.bsky.social and @jo')).toBeNull();
  });

  it('in shared words, an @name is marked when any chosen network makes it a mention', () => {
    expect(findMention(['bluesky', 'linkedin'], 'hi @jo')).toBeNull();
    expect(findMention(['bluesky', 'mastodon'], 'hi @jo')).toEqual({ start: 3, end: 6 });
    // The longest match from one start wins.
    expect(findMention(['mastodon', 'bluesky'], '@jo.bsky.social')).toEqual({ start: 0, end: 15 });
  });

  it('says which networks mark names, and which offer to search for people', () => {
    expect(markedMentions(['bluesky', 'linkedin', 'x', 'discord'])).toBe(true);
    expect(markedMentions(['linkedin', 'x', 'discord'])).toBe(false);
    expect(searchesNames('bluesky')).toBe(true);
    expect(searchesNames('mastodon')).toBe(true);
    expect(searchesNames('telegram')).toBe(false);
    expect(searchesNames('x')).toBe(false);
  });
});
