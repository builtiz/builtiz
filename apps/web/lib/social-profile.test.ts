import type { ProfileCheck, SocialNetwork } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { canCheckProfile, checkedProfileHref, socialProfileHref, recentPostHref } from './social-profile';

const link = (network: SocialNetwork, handle: string, networkAccountId = '') => {
  const account = { network, handle, networkAccountId, state: 'connected' as const };
  return socialProfileHref(account);
};

describe('opening an account from Social accounts', () => {
  it('uses the network identity even when the handle changes', () => {
    const did = 'did:plc:abcdefghijklmnopqrstuvwx';
    expect(link('bluesky', 'old.example.org', did)).toBe('https://bsky.app/profile/' + did);
    expect(link('bluesky', 'other.example.org', 'did:web:other.example.org')).toBe('https://bsky.app/profile/did:web:other.example.org');
    expect(link('youtube', '', 'UCabcdefghijklmnopqrstuv')).toBe('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv');
  });

  it.each([
    ['mastodon', 'sam@example.org', '123@social.example.org', 'https://social.example.org/@sam'],
    ['threads', 'sam.art', '123', 'https://www.threads.com/@sam.art'],
    ['instagram', 'sam.art', '123', 'https://www.instagram.com/sam.art/'],
    ['tiktok', 'sam.art', '123', 'https://www.tiktok.com/@sam.art'],
    ['telegram', 'sam_art', '-1001234567890', 'https://t.me/sam_art'],
  ] as const)('checks %s before opening the profile', (network, handle, networkAccountId, address) => {
    const profile = { id: 'account', network, handle, networkAccountId };
    const account = { ...profile, state: 'connected' as const };
    expect(socialProfileHref(account)).toBeNull();
    expect(canCheckProfile(account)).toBe(true);
    expect(checkedProfileHref(account, profile)).toBe(address);
    for (const changed of [
      { id: 'other' }, { network: 'x' }, { handle: handle.toUpperCase() }, { networkAccountId: 'other' },
    ] as const) {
      expect(checkedProfileHref(account, { ...profile, ...changed })).toBeNull();
    }
    expect(checkedProfileHref(account, null)).toBeNull();
    expect(checkedProfileHref({ ...account, state: 'needs_reconnecting' }, profile)).toBeNull();
    expect(canCheckProfile({ ...account, networkAccountId: '' })).toBe(false);
  });

  it('leaves the saved X username as plain text', () => {
    const profile = { id: 'account', network: 'x', handle: 'sam_1', networkAccountId: '1' } as const;
    const account = { ...profile, state: 'connected' as const };
    expect(socialProfileHref(account)).toBeNull();
    expect(canCheckProfile(account)).toBe(false);
    expect(checkedProfileHref(account, profile)).toBeNull();
  });

  it('opens only a Discord channel on the connected account, never a message, invite or another channel', () => {
    const channel = '1290000000000000011';
    const account = { network: 'discord', networkAccountId: channel, handle: '', state: 'connected' } as const;
    const url = `https://discord.com/channels/1290000000000000022/${channel}`;
    expect(socialProfileHref({ ...account, channelUrl: url })).toBe(url);
    for (const channelUrl of [url + '/1290000000000000033', url + '?extra', url.replace(channel, '1290000000000000044'), url.replace('discord.com', 'discord.com.example'), 'https://discord.gg/example']) {
      expect(socialProfileHref({ ...account, channelUrl })).toBeNull();
    }
    expect(socialProfileHref({ ...account, network: 'linkedin', channelUrl: url })).toBeNull();
    expect(socialProfileHref({ ...account, state: 'needs_reconnecting', channelUrl: url })).toBeNull();
  });

  it('labels a private Telegram message separately from the public profile and rejects other destinations', () => {
    const account = { network: 'telegram', networkAccountId: '-1001234567890', handle: '', state: 'connected', recentPostUrl: 'https://t.me/c/1234567890/9' } as const;
    expect(socialProfileHref(account)).toBeNull();
    expect(recentPostHref(account)).toBe(account.recentPostUrl);
    for (const recentPostUrl of ['https://t.me/+example', 'https://t.me/c/1234567890/0', 'https://t.me/c/9876543210/9', 'https://t.me.example/c/1234567890/9', account.recentPostUrl + '?extra']) {
      expect(recentPostHref({ ...account, recentPostUrl })).toBeNull();
    }
    expect(recentPostHref({ ...account, state: 'disconnected' })).toBeNull();
    expect(recentPostHref({ ...account, network: 'linkedin' })).toBeNull();
    expect(recentPostHref({ ...account, handle: 'public' })).toBeNull();
  });

  it('opens a LinkedIn receipt only when a connected account and an exact post URL are present', () => {
    const account = { network: 'linkedin', networkAccountId: 'member_1', state: 'connected', handle: '' } as const;
    const share = 'https://www.linkedin.com/feed/update/urn:li:share:7300000000000000000/';
    const ugc = 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12/';
    for (const recentPostUrl of [share, ugc]) expect(recentPostHref({ ...account, recentPostUrl })).toBe(recentPostUrl);
    expect(recentPostHref(account)).toBeNull();
    expect(recentPostHref({ network: 'linkedin', state: 'connected', handle: '', recentPostUrl: share })).toBeNull();
    for (const state of ['disconnected', 'needs_reconnecting'] as const) {
      expect(recentPostHref({ ...account, state, recentPostUrl: share })).toBeNull();
    }
    for (const recentPostUrl of [share + '?extra', share.replace('.com', '.com.example'), ugc.replace('ugcPost', 'person'), ugc.replace('12/', '12/../'), 'https://www.linkedin.com/in/me/', 'https://www.linkedin.com/in/member_1/']) {
      expect(recentPostHref({ ...account, recentPostUrl })).toBeNull();
    }
    expect(recentPostHref({ ...account, network: 'discord', recentPostUrl: share })).toBeNull();
  });

  it('opens only a canonical X post receipt for a connected numeric account', () => {
    const account = { network: 'x', networkAccountId: '12345', state: 'connected', handle: 'old_handle' } as const;
    const recentPostUrl = 'https://x.com/i/web/status/12345678901234567890';
    expect(recentPostHref({ ...account, recentPostUrl })).toBe(recentPostUrl);
    for (const wrong of [recentPostUrl + '?extra', recentPostUrl + '0', recentPostUrl + '/', 'https://x.com/old_handle/status/12345', 'https://x.com/i/web/status/0', 'https://x.com.evil.example/i/web/status/1']) {
      expect(recentPostHref({ ...account, recentPostUrl: wrong })).toBeNull();
    }
    for (const networkAccountId of ['0', '-1', 'old_handle', '0123', '1'.repeat(21)]) {
      expect(recentPostHref({ ...account, networkAccountId, recentPostUrl })).toBeNull();
    }
    expect(recentPostHref({ ...account, state: 'needs_reconnecting', recentPostUrl })).toBeNull();
  });

  it('leaves ambiguous destinations and stale connections alone', () => {
    expect(link('linkedin', '', 'opaque')).toBeNull();
    expect(link('discord', '', '123456789123456789')).toBeNull();
    expect(link('telegram', '', '-1001234567890')).toBeNull();
    expect(link('youtube', 'alias', 'unknown')).toBeNull();
    expect(link('bluesky', 'old.example.org')).toBeNull();
    expect(link('mastodon', 'sam@example.org')).toBeNull();
    for (const state of ['disconnected', 'needs_reconnecting'] as const) {
      expect(socialProfileHref({ network: 'youtube', networkAccountId: 'UCabcdefghijklmnopqrstuv', state })).toBeNull();
    }
  });

  it('rejects unexpected paths, hosts and account IDs even with matching fields', () => {
    function reject(profile: NonNullable<ProfileCheck['profile']>) {
      const account = { ...profile, state: 'connected' as const };
      expect(canCheckProfile(account)).toBe(false);
      expect(checkedProfileHref(account, profile)).toBeNull();
    }
    for (const network of ['instagram', 'threads', 'tiktok', 'telegram'] as const) {
      for (const handle of ['', '..', 'sam/../a', 'sam?b', 'sam#b', '%2f', '@sam', 'sam\n']) {
        reject({ id: 'account', network, handle, networkAccountId: '123' });
      }
    }
    expect(link('bluesky', 'sam.example.org', 'did:web:evil.test/path')).toBeNull();
    reject({ id: 'account', network: 'mastodon', handle: 'sam@example.org', networkAccountId: '43@otherexample.org' });
    for (const host of ['127.0.0.1', 'localhost', 'social.test:8080', 'name@social.test', 'site.test/path', 'site..test']) {
      reject({ id: 'account', network: 'mastodon', handle: 'sam@' + host, networkAccountId: '42@' + host });
    }
  });
});
