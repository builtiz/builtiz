import { describe, expect, it } from 'vitest';
import { leadOf, LONG_MS, messageMs, readsAtOnce, replacedIds, sentencesIn, SHORT_MS, spokenWords, toneOf } from './toast-time';

describe('how long a message stays', () => {
  it('counts sentences, not the dots inside a handle or a time', () => {
    expect(sentencesIn('Connected @demo.bsky.social.')).toBe(1);
    expect(sentencesIn('Scheduled for Tue, Nov 25, 2:03 PM on Bluesky.')).toBe(1);
    expect(sentencesIn('Reconnected @demo.bsky.social. 2 posts are scheduled again.')).toBe(2);
    expect(sentencesIn('Moved to drafts')).toBe(0);
  });

  it('keeps done 10 seconds with Undo and 5 without', () => {
    expect(messageMs('Draft deleted.', 'done', { button: true })).toBe(LONG_MS);
    expect(messageMs('Draft deleted.', 'done')).toBe(SHORT_MS);
  });

  it('keeps worked and news 5 seconds, 10 for 2 sentences or with a button', () => {
    expect(messageMs('Bluesky connected.', 'worked')).toBe(SHORT_MS);
    expect(messageMs('Password saved. Your other devices are signed out.', 'worked')).toBe(LONG_MS);
    expect(messageMs('Saved as Mine.', 'worked', { button: true })).toBe(LONG_MS);
    expect(messageMs('A post carries up to 4 photos.', 'news')).toBe(SHORT_MS);
  });

  it('keeps "do this first" 10 seconds and a failure until it is closed', () => {
    expect(messageMs('Write something first.', 'first')).toBe(LONG_MS);
    expect(messageMs('Builtiz did not answer.', 'failed')).toBe(Number.POSITIVE_INFINITY);
  });

  it("never shortens a time that was asked for, so a post's Undo keeps its 30 seconds", () => {
    expect(messageMs('Moved to drafts.', 'done', { button: true, asked: 30_000 })).toBe(30_000);
    expect(messageMs('Draft deleted.', 'done', { asked: 2_000 })).toBe(SHORT_MS);
  });
});

describe('which messages are read at once', () => {
  it('reads "do this first" and failures at once, the rest when free', () => {
    expect(readsAtOnce('first')).toBe(true);
    expect(readsAtOnce('failed')).toBe(true);
    expect(readsAtOnce('done')).toBe(false);
    expect(readsAtOnce('worked')).toBe(false);
    expect(readsAtOnce('news')).toBe(false);
  });

  it('says that Undo is there', () => {
    expect(spokenWords('Draft deleted.', true)).toBe('Draft deleted. You can undo this.');
    expect(spokenWords('Draft deleted.', false)).toBe('Draft deleted.');
  });

  it('calls a change with Undo done and anything else news, unless a tone is named', () => {
    expect(toneOf(undefined, true)).toBe('done');
    expect(toneOf(undefined, false)).toBe('news');
    expect(toneOf('failed', false)).toBe('failed');
  });
});

describe('the bold first sentence of a notice', () => {
  it('splits at the first sentence, not at a dot in a handle', () => {
    expect(leadOf('Saved. Builtiz has your newest text.')).toEqual({ lead: 'Saved.', rest: ' Builtiz has your newest text.' });
    expect(leadOf("Builtiz couldn't reach @a.bsky.social. Try again.")).toEqual({ lead: "Builtiz couldn't reach @a.bsky.social.", rest: ' Try again.' });
    expect(leadOf('No end')).toEqual({ lead: 'No end', rest: '' });
  });
});

describe('which messages a new one replaces', () => {
  const failed = { id: 'f', ms: Number.POSITIVE_INFINITY };
  const done = { id: 'd', ms: 6000 };
  it('replaces a timed message but never one that stays until it is closed', () => {
    expect(replacedIds([failed, done], 'new')).toEqual(['d']);
  });
  it('says a message with the same id again in its own place', () => {
    expect(replacedIds([failed, done], 'f')).toEqual(['d']);
    expect(replacedIds([done], 'd')).toEqual([]);
  });
});
