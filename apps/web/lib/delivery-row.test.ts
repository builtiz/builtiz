import { describe, expect, it } from 'vitest';
import type { Post } from '@builtiz/contracts';
import { deliveryRowLine, sameDelivery } from './delivery-row';
import { postRows } from './post-rows';

const channelId = '1280000000000000022';
const channelUrl = `https://discord.com/channels/1270000000000000011/${channelId}`;
const discord = { id: 'discord-destination', network: 'discord', name: '#crew', handle: '', state: 'connected' } as const;
const connection = { ...discord, channelUrl, networkAccountId: channelId };

function post(change: Partial<Post> = {}): Post {
  return {
    id: 'post-one', draftId: 'draft-one', title: '', text: 'The photo walk is moving.',
    state: 'checking', problem: 'unclear', network: 'discord', socialAccount: discord,
    publishAt: '2026-12-23T23:40:00.000Z', postedAt: null, url: null, scheduledBy: null, changed: false,
    ...change,
  };
}

describe('delivery recovery in the composer', () => {
  it('links the current Discord destination while retaining the current recovery instructions', () => {
    for (const pending of [post(), post({ state: 'failed', problem: 'not_found_after_check' })]) {
      const [row] = postRows([pending]);
      const line = deliveryRowLine(pending, row!.line, [connection]);
      expect(line.words).toBe(row!.line.words);
      expect(line.link).toEqual({ label: 'Open Discord channel', href: channelUrl });
    }
  });

  it('does not link another account, a disconnected channel or an unvalidated destination', () => {
    const pending = post();
    const [row] = postRows([pending]);
    for (const account of [
      { ...connection, id: 'other-account' },
      { ...connection, state: 'disconnected' } as const,
      { ...connection, networkAccountId: '1280000000000000044' },
      { ...connection, channelUrl: 'https://discord.gg/invite' },
    ]) expect(deliveryRowLine(pending, row!.line, [account])).toEqual(row!.line);
    expect(deliveryRowLine(pending, row!.line, [])).toEqual(row!.line);
  });

  it('keeps automatic checking and confirmed delivery on their original paths', () => {
    for (const pending of [
      post({ problem: null }),
      post({ state: 'posted', problem: null, url: `${channelUrl}/1290000000000000033` }),
    ]) {
      const [row] = postRows([pending]);
      expect(deliveryRowLine(pending, row!.line, [connection])).toEqual(row!.line);
    }
  });

  it('rejects a stale retry when the destination, state, problem or time changed', () => {
    const failed = post({ state: 'failed', problem: 'not_found_after_check' });
    expect(sameDelivery(failed, { ...failed })).toBe(true);
    for (const current of [
      undefined,
      { ...failed, id: 'post-two' },
      { ...failed, draftId: 'draft-two' },
      { ...failed, state: 'posted', problem: null },
      { ...failed, state: 'checking', problem: 'unclear' },
      { ...failed, socialAccount: { ...discord, id: 'other-user' } },
      { ...failed, socialAccount: { ...discord, state: 'needs_reconnecting' } },
      { ...failed, publishAt: '2026-12-24T08:40:00.000Z' },
    ] as const) expect(sameDelivery(failed, current)).toBe(false);
  });
});
