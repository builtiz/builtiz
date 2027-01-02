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

  it('uses the connected stable identity, even when a public handle has moved', () => {
    const account = { ...discord, network: 'bluesky', handle: 'paper.example.test', networkAccountId: 'did:plc:abcdefghijklmnopqrstuvwx' } as const;
    for (const pending of [
      post({ network: 'bluesky', socialAccount: account }),
      post({ network: 'bluesky', socialAccount: account, state: 'on_hold', problem: 'posting_paused' }),
    ]) {
      const [row] = postRows([pending]);
      expect(deliveryRowLine(pending, row!.line, [account]).link?.href).toBe('https://bsky.app/profile/' + account.networkAccountId);
    }
  });

  it('links the saved YouTube channel without treating a public listing as conclusive', () => {
    const account = { ...discord, network: 'youtube', networkAccountId: 'UCabcdefghijklmnopqrstuv' } as const;
    const pending = post({ network: 'youtube', socialAccount: account });
    const [row] = postRows([pending]);
    const line = deliveryRowLine(pending, row!.line, [account]);
    expect(line.link?.href).toBe('https://www.youtube.com/channel/' + account.networkAccountId);
    expect(line.words).toContain('check YouTube Studio too');
    expect(line.settle).toEqual(row!.line.settle);
  });

  it.each(['threads', 'tiktok', 'instagram', 'mastodon', 'telegram'] as const)('requires a fresh check for %s on only the matching row', (network) => {
    const account = { ...discord, network, handle: network === 'mastodon' ? 'studio@example.test' : 'studio', networkAccountId: network === 'mastodon' ? '123@example.test' : '123' };
    const pending = post({ network, socialAccount: account });
    const [row] = postRows([pending]);
    const line = row!.line;
    for (const problem of ['unclear', 'not_on_network', 'not_found_after_check'] as const) {
      const target = post({ ...pending, state: problem === 'unclear' ? 'checking' : 'failed', problem });
      const result = deliveryRowLine(target, line, [{ ...account, id: 'different' }, account]);
      expect(result.link).toBeNull();
      expect(result.checkProfile).toBe(account);
    }
    for (const stale of [
      { ...account, state: 'needs_reconnecting' as const }, { ...account, id: 'other' },
      { ...account, network: 'x' as const }, { ...account, handle: 'renamed' },
      { ...account, networkAccountId: '' },
    ]) expect(deliveryRowLine(pending, line, [stale])).toEqual(line);
    for (const change of [
      { socialAccount: null }, { socialAccount: { ...account, state: 'disconnected' as const } },
      { socialAccount: { ...account, network: 'x' as const } },
      { problem: null }, { state: 'failed' as const, problem: 'refused' as const },
      { state: 'posted' as const, problem: null },
    ]) expect(deliveryRowLine({ ...pending, ...change }, line, [account])).toEqual(line);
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
