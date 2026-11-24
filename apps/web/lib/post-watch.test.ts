import { describe, expect, it } from 'vitest';
import { nextSettleCheck, SETTLE_EVERY_MS, SETTLE_TRIES } from './post-watch';

const NOW = Date.parse('2026-11-22T20:00:00Z');
const post = (state: 'scheduled' | 'posting' | 'checking' | 'posted' | 'failed' | 'on_hold', secondsAhead = 15) => ({ state, publishAt: new Date(NOW + secondsAhead * 1000).toISOString() });

describe('reading one post after Post now', () => {
  it('first just after its time, then every few seconds while it is posting or checked', () => {
    expect(nextSettleCheck(post('scheduled'), NOW, 0)).toBe(16_500);
    // Its time has come but it is still waiting to be taken: soon again, never at once.
    expect(nextSettleCheck(post('scheduled', -5), NOW, 1)).toBe(1_000);
    expect(nextSettleCheck(post('posting'), NOW, 1)).toBe(SETTLE_EVERY_MS);
    expect(nextSettleCheck(post('checking'), NOW, 2)).toBe(SETTLE_EVERY_MS);
  });

  it('stops once it is posted or failed, when it is gone (Undo), and after a few tries', () => {
    expect(nextSettleCheck(post('posted'), NOW, 1)).toBeNull();
    expect(nextSettleCheck(post('failed'), NOW, 1)).toBeNull();
    // On hold: it waits for the person to reconnect, not for the clock.
    expect(nextSettleCheck(post('on_hold'), NOW, 1)).toBeNull();
    expect(nextSettleCheck(null, NOW, 0)).toBeNull();
    expect(nextSettleCheck(post('posting'), NOW, SETTLE_TRIES)).toBeNull();
  });
});

describe('a post only the person can settle', () => {
  it('is not read again by itself', async () => {
    const { needsWatching, nextSettleCheck } = await import('./post-watch');
    const now = Date.parse('2026-11-23T18:00:00Z');
    const post = { state: 'checking' as const, publishAt: new Date(now).toISOString(), problem: 'unclear' as const };
    expect(needsWatching([post], now)).toBe(false);
    expect(nextSettleCheck(post, now, 0)).toBeNull();
    expect(needsWatching([{ ...post, problem: null }], now)).toBe(true);
  });
});
