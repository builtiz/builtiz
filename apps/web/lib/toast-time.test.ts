import { describe, expect, it } from 'vitest';
import { LONG_MS, sentencesIn, SHORT_MS, toastMs } from './toast-time';

describe('how long a message stays', () => {
  it('counts sentences, not the dots inside a handle or a time', () => {
    expect(sentencesIn('Connected @demo.bsky.social.')).toBe(1);
    expect(sentencesIn('Scheduled for Tue, Nov 25, 2:03 PM on Bluesky.')).toBe(1);
    expect(sentencesIn('Reconnected @demo.bsky.social. 2 posts are scheduled again.')).toBe(2);
    expect(sentencesIn('Disconnect @demo.bsky.social on Bluesky? You can\'t undo this.')).toBe(2);
    expect(sentencesIn('Moved to drafts')).toBe(0);
  });

  it('keeps a message of 2 or more sentences at least 10 seconds', () => {
    expect(toastMs('Draft deleted.')).toBe(SHORT_MS);
    expect(toastMs('Disconnected @demo.bsky.social. 1 post is on hold.')).toBe(LONG_MS);
    expect(toastMs('Post updated. Scheduled for Tue, Nov 25, 2:03 PM.', 4_000)).toBe(LONG_MS);
  });

  it('never shortens a time that was asked for', () => {
    expect(toastMs('Posting on Bluesky in 15 seconds.', 15_000)).toBe(15_000);
    expect(toastMs('Reconnected @demo.bsky.social. 1 post needs a new time.', 30_000)).toBe(30_000);
    expect(toastMs('Builtiz did not answer. Nothing was changed. Try again.', Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });
});
