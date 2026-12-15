import { describe, expect, it } from 'vitest';
import {
  BLUESKY_DEFAULTS,
  blueskyConnector,
  INSTAGRAM_DEFAULTS,
  instagramConnector,
  LINKEDIN_DEFAULTS,
  linkedinConnector,
  MASTODON_DEFAULTS,
  mastodonConnector,
  THREADS_DEFAULTS,
  threadsConnector,
  TIKTOK_DEFAULTS,
  tiktokConnector,
  type CallContext,
  type Connector,
  type HttpAnswer,
  type HttpRequest,
  type NetworkAccount,
  type Secrets,
} from '../src/index.js';

/**
 * Reading a social account's picture again, for each network whose saved address stops loading: Meta's and TikTok's
 * are signed and end within days, LinkedIn's within weeks, Bluesky's and Mastodon's change with the picture.
 */
const answer = (status: number, json: unknown = {}): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(json)) });

function serving(reply: HttpAnswer, account: NetworkAccount, secrets: Secrets): { ctx: CallContext; asked: HttpRequest[] } {
  const asked: HttpRequest[] = [];
  const ctx: CallContext = {
    http: {
      request: async (request) => {
        asked.push(request);
        return reply;
      },
    },
    resolveTxt: async () => [],
    now: () => new Date('2026-12-15T12:00:00Z'),
    account,
    secrets,
  };
  return { ctx, asked };
}

const NEW = 'https://pictures.example/new.jpg';

interface Case {
  network: string;
  connector: Connector;
  account: NetworkAccount;
  secrets: Secrets;
  /** The network's answer naming `picture`, or naming none when it is undefined. */
  says: (picture: string | undefined) => unknown;
  /** What the request must carry: the address it goes to, and where the sign-in is. */
  asks: (request: HttpRequest) => void;
}

const cases: Case[] = [
  {
    network: 'Threads',
    connector: threadsConnector({ appId: '1', appSecret: 's', ...THREADS_DEFAULTS }),
    account: { networkAccountId: '17841400000000001', handle: 'maya', name: 'Maya', serverUrl: '' },
    secrets: { accessToken: 'the-token', userId: '17841400000000001' },
    says: (picture) => ({ id: '17841400000000001', username: 'maya', ...(picture ? { threads_profile_picture_url: picture } : {}) }),
    asks: (request) => {
      const url = new URL(request.url);
      expect(url.pathname).toBe('/v1.0/me');
      expect(url.searchParams.get('fields')).toContain('threads_profile_picture_url');
      expect(url.searchParams.get('access_token')).toBe('the-token');
    },
  },
  {
    network: 'Instagram',
    connector: instagramConnector({ appId: '1', appSecret: 's', configId: '9', ...INSTAGRAM_DEFAULTS }),
    account: { networkAccountId: '17841400000000002', handle: 'maya', name: 'Maya', serverUrl: '' },
    secrets: { accessToken: 'the-token', userId: '17841400000000002' },
    says: (picture) => ({ id: '17841400000000002', ...(picture ? { profile_picture_url: picture } : {}) }),
    asks: (request) => {
      const url = new URL(request.url);
      expect(url.pathname.endsWith('/17841400000000002')).toBe(true);
      expect(url.searchParams.get('fields')).toContain('profile_picture_url');
      expect(url.searchParams.get('access_token')).toBe('the-token');
    },
  },
  {
    network: 'LinkedIn',
    connector: linkedinConnector({ clientId: 'c', clientSecret: 's', ...LINKEDIN_DEFAULTS }),
    account: { networkAccountId: 'abc', handle: '', name: 'Maya', serverUrl: '' },
    secrets: { accessToken: 'the-token', author: 'urn:li:person:abc' },
    says: (picture) => ({ sub: 'abc', name: 'Maya', ...(picture ? { picture } : {}) }),
    asks: (request) => {
      expect(new URL(request.url).pathname).toBe('/v2/userinfo');
      expect(request.headers?.authorization).toBe('Bearer the-token');
    },
  },
  {
    network: 'TikTok',
    connector: tiktokConnector({ clientKey: 'k', clientSecret: 's', ...TIKTOK_DEFAULTS, audited: false }),
    account: { networkAccountId: 'open-id', handle: 'maya', name: 'Maya', serverUrl: '' },
    secrets: { accessToken: 'the-token', openId: 'open-id' },
    says: (picture) => ({ data: { creator_username: 'maya', creator_nickname: 'Maya', privacy_level_options: ['SELF_ONLY'], ...(picture ? { creator_avatar_url: picture } : {}) }, error: { code: 'ok' } }),
    asks: (request) => {
      expect(new URL(request.url).pathname).toBe('/v2/post/publish/creator_info/query/');
      expect(request.headers?.authorization).toBe('Bearer the-token');
    },
  },
  {
    network: 'Bluesky',
    connector: blueskyConnector(BLUESKY_DEFAULTS),
    account: { networkAccountId: 'did:plc:maya', handle: 'maya.bsky.social', name: 'Maya', serverUrl: 'https://pds.example' },
    secrets: { accessJwt: 'the-pass', refreshJwt: 'the-renewing-pass' },
    says: (picture) => ({ did: 'did:plc:maya', handle: 'maya.bsky.social', ...(picture ? { avatar: picture } : {}) }),
    asks: (request) => {
      const url = new URL(request.url);
      expect(url.origin + url.pathname).toBe('https://pds.example/xrpc/app.bsky.actor.getProfile');
      expect(url.searchParams.get('actor')).toBe('did:plc:maya');
      expect(request.headers?.authorization).toBe('Bearer the-pass');
    },
  },
  {
    network: 'Mastodon',
    connector: mastodonConnector(MASTODON_DEFAULTS),
    account: { networkAccountId: '1@mastodon.example', handle: 'maya@mastodon.example', name: 'Maya', serverUrl: 'https://mastodon.example' },
    secrets: { token: 'the-token' },
    says: (picture) => ({ id: '1', username: 'maya', ...(picture ? { avatar: picture } : {}) }),
    asks: (request) => {
      expect(request.url).toBe('https://mastodon.example/api/v1/accounts/verify_credentials');
      expect(request.headers?.authorization).toBe('Bearer the-token');
    },
  },
];

describe.each(cases)('$network: the picture read again', ({ connector, account, secrets, says, asks }) => {
  it('answers the address the network shows now, read with the stored sign-in, and only reads', async () => {
    const { ctx, asked } = serving(answer(200, says(NEW)), account, secrets);
    expect(await connector.readPicture?.(ctx)).toBe(NEW);
    expect(asked).toHaveLength(1);
    asks(asked[0]!);
  });

  it('answers null when the account shows no picture, so the network mark stands and nothing is read again and again', async () => {
    const { ctx } = serving(answer(200, says(undefined)), account, secrets);
    expect(await connector.readPicture?.(ctx)).toBeNull();
  });

  it('never answers an address that is not https', async () => {
    for (const bad of ['http://pictures.example/a.jpg', 'javascript:alert(1)', `https://pictures.example/${'a'.repeat(3000)}`]) {
      const { ctx } = serving(answer(200, says(bad)), account, secrets);
      expect(await connector.readPicture?.(ctx)).toBeNull();
    }
  });

  it('throws when the network refuses or fails, so the saved picture stays', async () => {
    for (const status of [401, 429, 500]) {
      const { ctx } = serving(answer(status, { error: { message: 'no', code: 190 } }), account, secrets);
      await expect(connector.readPicture!(ctx)).rejects.toThrow();
    }
  });
});
