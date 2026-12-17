import type { SocialNetwork } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { socialProfileHref, recentPostHref } from './social-profile';

const link = (network: SocialNetwork, handle: string, networkAccountId = '') =>
  socialProfileHref({ network, handle, networkAccountId, state: 'connected' });

describe('opening an account from Social accounts', () => {
  it('uses the network identity even when the handle changes', () => {
    const did = 'did:plc:abcdefghijklmnopqrstuvwx';
    expect(link('bluesky', 'old.example.org', did)).toBe('https://bsky.app/profile/' + did);
    expect(link('bluesky', 'other.example.org', 'did:web:other.example.org')).toBe('https://bsky.app/profile/did:web:other.example.org');
    expect(link('youtube', '', 'UCabcdefghijklmnopqrstuv')).toBe('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv');
  });

  it('uses the Mastodon server that hosts the account, even on a custom domain', () => {
    expect(link('mastodon', 'sam@example.org', '123@social.example.org')).toBe('https://social.example.org/@sam');
    expect(link('mastodon', 'sam@example.org', '42@example.org')).toBe('https://example.org/@sam');
  });

  it('opens each handle on its own network', () => {
    expect(link('x', 'sam_1')).toBe('https://x.com/sam_1');
    expect(link('threads', 'sam.art')).toBe('https://www.threads.com/@sam.art');
    expect(link('instagram', 'sam.art')).toBe('https://www.instagram.com/sam.art/');
    expect(link('tiktok', 'sam.art')).toBe('https://www.tiktok.com/@sam.art');
    expect(link('telegram', 'sam_art')).toBe('https://t.me/sam_art');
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

  it('leaves ambiguous destinations and stale connections alone', () => {
    expect(link('linkedin', '', 'opaque')).toBeNull();
    expect(link('discord', '', '123456789123456789')).toBeNull();
    expect(link('telegram', '', '-1001234567890')).toBeNull();
    expect(link('youtube', 'alias', 'unknown')).toBeNull();
    expect(link('bluesky', 'old.example.org')).toBeNull();
    expect(link('mastodon', 'sam@example.org')).toBeNull();
    for (const state of ['disconnected', 'needs_reconnecting'] as const) {
      expect(socialProfileHref({ network: 'x', handle: 'sam', state })).toBeNull();
    }
  });

  it('rejects unexpected paths, hosts and account IDs', () => {
    for (const network of ['x', 'instagram', 'threads', 'tiktok', 'telegram'] as const) {
      for (const handle of ['', '..', 'sam/../a', 'sam?b', 'sam#b', '%2f', '@sam', 'sam\n']) {
        expect(link(network, handle)).toBeNull();
      }
    }
    expect(link('bluesky', 'sam.example.org', 'did:web:evil.test/path')).toBeNull();
    expect(link('mastodon', 'sam@example.org', '43@otherexample.org')).toBeNull();
    for (const host of ['127.0.0.1', 'localhost', 'social.test:8080', 'name@social.test', 'site.test/path', 'site..test']) {
      expect(link('mastodon', 'sam@' + host, '42@' + host)).toBeNull();
    }
  });
});
