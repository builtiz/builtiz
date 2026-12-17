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
  telegramConnector,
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
  says: (picture: unknown, identity?: string) => unknown;
  /** A successful-looking response with the expected identity but without profile details. */
  incomplete: unknown;
  /** What the request must carry: the address it goes to, and where the sign-in is. */
  asks: (request: HttpRequest) => void;
}

const cases: Case[] = [
  {
    network: 'Threads',
    connector: threadsConnector({ appId: '1', appSecret: 's', ...THREADS_DEFAULTS }),
    account: { networkAccountId: '17841400000000001', handle: 'maya', name: 'Maya', serverUrl: '' },
    secrets: { accessToken: 'the-token', userId: '17841400000000001' },
    says: (picture, identity = '17841400000000001') => ({ id: identity, username: 'maya', ...(picture === undefined ? {} : { threads_profile_picture_url: picture }) }),
    incomplete: { id: '17841400000000001' },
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
    says: (picture, identity = '17841400000000002') => ({ id: identity, username: 'maya', ...(picture === undefined ? {} : { profile_picture_url: picture }) }),
    incomplete: { id: '17841400000000002' },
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
    says: (picture, identity = 'abc') => ({ sub: identity, name: 'Maya', ...(picture === undefined ? {} : { picture }) }),
    incomplete: { sub: 'abc' },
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
    says: (picture, identity = 'maya') => ({ data: { creator_username: identity, creator_nickname: 'Maya', privacy_level_options: ['SELF_ONLY'], ...(picture === undefined ? {} : { creator_avatar_url: picture }) }, error: { code: 'ok' } }),
    incomplete: { data: { creator_username: 'maya' }, error: { code: 'ok' } },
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
    says: (picture, identity = 'did:plc:maya') => ({ did: identity, handle: 'maya.bsky.social', ...(picture === undefined ? {} : { avatar: picture }) }),
    incomplete: { did: 'did:plc:maya' },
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
    says: (picture, identity = '1') => ({ id: identity, username: 'maya', ...(picture === undefined ? {} : { avatar: picture }) }),
    incomplete: { id: '1' },
    asks: (request) => {
      expect(request.url).toBe('https://mastodon.example/api/v1/accounts/verify_credentials');
      expect(request.headers?.authorization).toBe('Bearer the-token');
    },
  },
];

describe.each(cases)('$network: the picture read again', ({ connector, account, secrets, says, incomplete, asks }) => {
  it('answers the address the network shows now, read with the stored sign-in, and only reads', async () => {
    const { ctx, asked } = serving(answer(200, says(NEW)), account, secrets);
    expect(await connector.readPicture?.(ctx)).toBe(NEW);
    expect(asked).toHaveLength(1);
    asks(asked[0]!);
  });

  it.each([undefined, null])('answers null for a confirmed profile with no picture (%s)', async (picture) => {
    const { ctx } = serving(answer(200, says(picture)), account, secrets);
    expect(await connector.readPicture?.(ctx)).toBeNull();
  });

  it('rejects malformed, incomplete and wrong-account success responses', async () => {
    const malformed = { ...answer(200), body: Buffer.from('<html>not an account</html>') };
    for (const reply of [malformed, answer(200, {}), answer(200, incomplete), answer(200, says(NEW, 'someone_else')), answer(200, says(null, 'someone_else'))]) {
      const { ctx } = serving(reply, account, secrets);
      await expect(connector.readPicture!(ctx)).rejects.toThrow();
    }
  });

  it('rejects unusable picture addresses so the saved picture stays', async () => {
    for (const bad of ['', {}, 'http://pictures.example/a.jpg', 'https://', 'https://private:secret@pictures.example/a.jpg', `https://pictures.example/${'a'.repeat(3000)}`]) {
      const { ctx } = serving(answer(200, says(bad)), account, secrets);
      await expect(connector.readPicture!(ctx)).rejects.toThrow();
    }
  });

  it('throws when the network refuses or fails, so the saved picture stays', async () => {
    for (const status of [401, 429, 500]) {
      const { ctx } = serving(answer(status, { error: { message: 'no', code: 190 } }), account, secrets);
      await expect(connector.readPicture!(ctx)).rejects.toThrow();
    }
  });
});

it('refreshes a renamed Bluesky account by DID', async () => {
  const { connector, account, secrets, says } = cases.find(({ network }) => network === 'Bluesky')!;
  const { ctx } = serving(answer(200, { ...(says(NEW) as object), handle: 'renamed.bsky.social' }), account, secrets);
  await expect(connector.readPicture!(ctx)).resolves.toBe(NEW);
});

describe.each(cases.filter(({ network }) => network === 'Instagram' || network === 'Threads'))('$network profile identity', ({ connector, account, secrets, says }) => {
  const read = (username: unknown, picture: unknown, handle = account.handle) => {
    const profile = { ...(says(picture) as object), username };
    const { ctx } = serving(answer(200, profile), { ...account, handle }, secrets);
    return connector.readPicture!(ctx);
  };

  it('refuses another account’s grant before asking for the photo', async () => {
    const { ctx, asked } = serving(answer(200, says(NEW)), account, { ...secrets, userId: '17841400000000003' });
    await expect(connector.readPicture!(ctx)).rejects.toThrow();
    expect(asked).toHaveLength(0);
  });

  it('checks the returned username even when a picture is present', async () => {
    for (const username of [undefined, null, 123, '', '..', 'maya/name', 'a'.repeat(31)]) {
      await expect(read(username, NEW, '')).rejects.toThrow();
    }
    await expect(read(undefined, NEW)).rejects.toThrow();
  });

  it('allows case-only differences and a confirmed account with no cached handle', async () => {
    await expect(read('Maya.Art_1', NEW, 'maya.art_1')).resolves.toBe(NEW);
    await expect(read('maya', NEW, '')).resolves.toBe(NEW);
  });
});

describe('Mastodon profile identity', () => {
  const mastodon = cases.find(({ network }) => network === 'Mastodon')!;

  it('matches internal punctuation and refuses incomplete account addresses', async () => {
    const profile = { id: '1', username: 'maya.-art', avatar: NEW };
    const read = (handle: string) => {
      const { ctx } = serving(answer(200, profile), { ...mastodon.account, handle }, mastodon.secrets);
      return mastodon.connector.readPicture!(ctx);
    };
    await expect(read('@Maya.-Art@alias.example')).resolves.toBe(NEW);
    for (const handle of ['maya.-art.@alias.example', 'maya.-art@', 'a'.repeat(100_000)]) {
      await expect(read(handle)).rejects.toThrow('did not confirm');
    }
  });

  it('accepts a matching username on a custom domain served at another host', async () => {
    const account = { ...mastodon.account, handle: 'Maya.Art-1@alias.example' };
    const { ctx } = serving(answer(200, { id: '1', username: 'maya.art-1', avatar: NEW }), account, mastodon.secrets);
    await expect(mastodon.connector.readPicture!(ctx)).resolves.toBe(NEW);
  });
});

describe('TikTok creator identity', () => {
  const tiktok = cases.find(({ network }) => network === 'TikTok')!;

  it('refuses an absent cached handle or a different open_id before asking TikTok', async () => {
    for (const [account, secrets] of [
      [{ ...tiktok.account, handle: '' }, tiktok.secrets],
      [tiktok.account, { ...tiktok.secrets, openId: 'another-id' }],
    ] as const) {
      const { ctx, asked } = serving(answer(200, tiktok.says(NEW)), account, secrets);
      await expect(tiktok.connector.readPicture!(ctx)).rejects.toThrow();
      expect(asked).toHaveLength(0);
    }
  });

  it('accepts a case-only spelling change and keeps the old photo on an unconfirmed rename', async () => {
    const matched = serving(answer(200, tiktok.says(NEW, 'Maya')), tiktok.account, tiktok.secrets);
    expect(await tiktok.connector.readPicture!(matched.ctx)).toBe(NEW);
    const renamed = serving(answer(200, tiktok.says(NEW, 'maya_renamed')), tiktok.account, tiktok.secrets);
    await expect(tiktok.connector.readPicture!(renamed.ctx)).rejects.toThrow();
  });
});


const confirms = async (connector: Connector, ctx: CallContext): Promise<boolean> => {
  expect(connector.confirmProfile).toBeTypeOf('function');
  return connector.confirmProfile!(ctx).catch(() => false);
};

describe.each(cases.filter(({ network }) => ['Instagram', 'Threads', 'Mastodon'].includes(network)))(
  '$network confirms a current linked profile',
  ({ connector, account, secrets, says, asks }) => {
    it.each([NEW, null, undefined])('reads a renamed account’s photo by ID but refuses the old profile link (picture %s)', async (picture) => {
      const profile = { ...(says(picture) as object), username: 'maya_renamed' };
      const { ctx } = serving(answer(200, profile), account, secrets);
      await expect(connector.readPicture!(ctx)).resolves.toBe(picture ?? null);
      await expect(confirms(connector, ctx)).resolves.toBe(false);
    });

    it('refuses a different valid ID even if the username matches', async () => {
      const { ctx } = serving(answer(200, says(NEW, '17841400000000003')), account, secrets);
      await expect(connector.readPicture!(ctx)).rejects.toThrow();
      await expect(confirms(connector, ctx)).resolves.toBe(false);
    });

    it('accepts a matching provider ID and username in one authenticated read', async () => {
      const response = { ...(says(NEW) as object), username: 'MAYA' };
      const { ctx, asked } = serving(answer(200, response), account, secrets);
      await expect(connector.confirmProfile!(ctx)).resolves.toBe(true);
      expect(asked).toHaveLength(1);
      asks(asked[0]!);
    });

    it('fails closed on renamed, partial, wrong-ID or refused responses', async () => {
      const responses = [
        answer(200, { ...(says(NEW) as object), username: 'maya_new' }),
        answer(200, { ...(says(NEW) as object), username: undefined }),
        answer(200, says(NEW, 'wrong-id')),
        answer(200, { ...(says(NEW) as object), error: { message: 'refused' } }),
        answer(401, says(NEW)),
        answer(429, says(NEW)),
      ];
      for (const response of responses) {
        const { ctx } = serving(response, account, secrets);
        await expect(confirms(connector, ctx)).resolves.toBe(false);
      }
    });

    it('does not ask about an empty stored username or missing sign-in', async () => {
      const empty = serving(answer(200, says(NEW)), { ...account, handle: '' }, secrets);
      await expect(confirms(connector, empty.ctx)).resolves.toBe(false);
      const signedOut = serving(answer(200, says(NEW)), account, {});
      await expect(confirms(connector, signedOut.ctx)).resolves.toBe(false);
      expect([...empty.asked, ...signedOut.asked]).toHaveLength(0);
    });
  },
);

it('does not ask Mastodon to confirm a local ID against another server', async () => {
  const mastodon = cases.find(({ network }) => network === 'Mastodon')!;
  const account = { ...mastodon.account, serverUrl: 'https://other.example' };
  const { ctx, asked } = serving(answer(200, mastodon.says(NEW)), account, mastodon.secrets);
  await expect(mastodon.connector.readPicture!(ctx)).rejects.toThrow();
  await expect(confirms(mastodon.connector, ctx)).resolves.toBe(false);
  expect(asked).toHaveLength(0);
});

describe('TikTok confirms a current linked profile', () => {
  const tiktok = cases.find(({ network }) => network === 'TikTok')!;

  it('checks the stored grant and matching creator username with one authenticated read', async () => {
    const { ctx, asked } = serving(answer(200, tiktok.says(NEW, 'MAYA')), tiktok.account, tiktok.secrets);
    await expect(tiktok.connector.confirmProfile!(ctx)).resolves.toBe(true);
    expect(asked).toHaveLength(1);
    tiktok.asks(asked[0]!);
  });

  it('refuses a mismatched grant without a read and a renamed creator after a read', async () => {
    const unbound = serving(answer(200, tiktok.says(NEW)), tiktok.account, { ...tiktok.secrets, openId: 'other-id' });
    await expect(confirms(tiktok.connector, unbound.ctx)).resolves.toBe(false);
    expect(unbound.asked).toHaveLength(0);
    const renamed = serving(answer(200, tiktok.says(NEW, 'maya_new')), tiktok.account, tiktok.secrets);
    await expect(confirms(tiktok.connector, renamed.ctx)).resolves.toBe(false);
    expect(renamed.asked).toHaveLength(1);
  });
});

describe('Telegram confirms a current linked chat', () => {
  const connector = telegramConnector({ apiUrl: 'https://telegram.example' });
  const id = -1001234567890;
  const account = { networkAccountId: String(id), handle: 'maya_builds', name: 'Maya', serverUrl: 'https://telegram.example' };
  const secrets = { botToken: ['7000000001', 'A'.repeat(35)].join(':') };
  const chat = { id, type: 'channel', username: 'MAYA_BUILDS' };

  it('checks the exact numeric chat ID in one getChat call', async () => {
    const { ctx, asked } = serving(answer(200, { ok: true, result: chat }), account, secrets);
    await expect(connector.confirmProfile!(ctx)).resolves.toBe(true);
    expect(asked).toHaveLength(1);
    expect(new URL(asked[0]!.url).pathname.endsWith('/getChat')).toBe(true);
    expect(asked[0]!.json).toEqual({ chat_id: id });
  });

  it('refuses renamed, switched or migrated chats without following a migration', async () => {
    for (const response of [
      answer(200, { ok: true, result: { ...chat, username: 'maya_new' } }),
      answer(200, { ok: true, result: { ...chat, type: 'private' } }),
      answer(200, { ok: true, result: { ...chat, id: id - 1 } }),
      answer(400, { ok: false, parameters: { migrate_to_chat_id: id - 1 } }),
    ]) {
      const { ctx, asked } = serving(response, account, secrets);
      await expect(confirms(connector, ctx)).resolves.toBe(false);
      expect(asked).toHaveLength(1);
    }
    const unbound = serving(answer(200, { ok: true, result: chat }), { ...account, networkAccountId: '@maya_builds' }, secrets);
    await expect(confirms(connector, unbound.ctx)).resolves.toBe(false);
    expect(unbound.asked).toHaveLength(0);
  });
});
