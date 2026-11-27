import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpFailure, type BaseContext, type CallContext, type Http, type HttpAnswer } from '../src/contract.js';
import { countMastodon, MASTODON_SCOPES, mastodonConnector, mastodonOutcome, overLimit, plainWords, RULES } from '../src/index.js';
import { mastodonContent, startMastodonStandIn, type MastodonStandIn } from '../src/testing/index.js';

/** A plain client over fetch: a connection that never opened is "not sent", anything else after it may have been. */
const http: Http = {
  async request(request) {
    let answer: Response;
    try {
      answer = await fetch(request.url, {
        method: request.method,
        headers: { ...(request.json !== undefined ? { 'content-type': 'application/json' } : {}), ...request.headers },
        ...(request.json !== undefined ? { body: JSON.stringify(request.json) } : {}),
        redirect: 'manual',
        signal: request.signal ?? AbortSignal.timeout(request.timeoutMs),
      });
    } catch (error) {
      throw new HttpFailure(!/ECONNREFUSED/.test(String((error as { cause?: unknown }).cause ?? error)), String(error));
    }
    const headers: Record<string, string> = {};
    answer.headers.forEach((value, name) => (headers[name] = value));
    return { status: answer.status, headers, body: Buffer.from(await answer.arrayBuffer()) };
  },
};
const base: BaseContext = { http, resolveTxt: async () => [], now: () => new Date() };
const answer = (status: number, value: unknown = {}, headers: Record<string, string> = {}): HttpAnswer => ({ status, headers, body: Buffer.from(JSON.stringify(value)) });
const returnTo = 'https://app.builtiz.test/api/social-accounts/mastodon/return';

describe('how Mastodon counts characters', () => {
  it('counts what a person sees, so one family emoji is one', () => {
    expect(countMastodon('hello')).toBe(5);
    expect(countMastodon('👨‍👩‍👧‍👦')).toBe(1);
    expect(countMastodon('café ☕ 日本語')).toBe(10);
  });

  it('counts every link as 23, however long', () => {
    expect(countMastodon(`see https://example.com/${'a'.repeat(200)}`)).toBe(4 + 23);
    expect(countMastodon('see http://a.co')).toBe(4 + 23);
    expect(countMastodon('https://one.example and https://two.example/path?q=1')).toBe(23 + 5 + 23);
  });

  it('keeps a closing mark after a link out of it, as Mastodon does, and counts it', () => {
    expect(countMastodon('see https://example.com/x.')).toBe(4 + 23 + 1);
    expect(countMastodon('(https://example.com/x)')).toBe(1 + 23 + 1);
  });

  it('does not take a name without http:// or https:// for a link', () => {
    expect(countMastodon('built with Node.js and example.com')).toBe('built with Node.js and example.com'.length);
  });

  it('counts a mention of someone on another server by its @name only', () => {
    expect(countMastodon('thanks @maya@mastodon.social!')).toBe('thanks @maya!'.length);
    expect(countMastodon('thanks @maya')).toBe('thanks @maya'.length);
    // An email address is not a mention.
    expect(countMastodon('mail me@example.com')).toBe('mail me@example.com'.length);
  });

  it('counts to the server\'s own limit', () => {
    expect(overLimit('mastodon', 'a'.repeat(501))).toBe(1);
    expect(overLimit('mastodon', `${'a'.repeat(477)}https://example.com/${'x'.repeat(300)}`)).toBe(0);
    expect(overLimit('mastodon', 'a'.repeat(1000), 1000)).toBe(0);
    expect(RULES.mastodon).toMatchObject({ check: 'words', signIn: 'network-page-by-address', renewal: 'builtiz', linkPreview: 'network' });
  });

  it('counts the same as the stand-in\'s server, which refuses one over', async () => {
    const stand = await startMastodonStandIn();
    try {
      stand.autoAllow = true;
      const { connector, ctx } = await signedIn(stand, 'maya@mastodon.social');
      const fits = `${'a'.repeat(477)}https://example.com/${'x'.repeat(300)}`;
      expect(await connector.publish(ctx, { text: fits }, 'k1')).toMatchObject({ kind: 'posted' });
      expect(await connector.publish(ctx, { text: `a${fits}` }, 'k2')).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    } finally {
      await stand.close();
    }
  });
});

/** Connects through the stand-in the way the engine does: find the server, register, sign in, finish. */
async function signedIn(stand: MastodonStandIn, address: string): Promise<{ connector: ReturnType<typeof mastodonConnector>; ctx: CallContext; serverUrl: string }> {
  const connector = mastodonConnector({ standInUrl: stand.url });
  const serverUrl = await connector.findServer!(address, base);
  const app = { serverUrl, ...(await connector.registerApp!(serverUrl, returnTo, base)) };
  const verifier = 'v'.repeat(43);
  const { createHash } = await import('node:crypto');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const page = await fetch(connector.signInAddress!({ state: 'state-0123456789abcdefghij', returnTo, codeChallenge: challenge, app }), { redirect: 'manual' });
  const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
  const connection = await connector.finishConnect!({ code, returnTo, codeVerifier: verifier, app }, base);
  return { connector, serverUrl, ctx: { ...base, app, account: connection.account, secrets: connection.secrets } };
}

describe('connecting a Mastodon account', () => {
  let stand: MastodonStandIn;
  beforeEach(async () => {
    stand = await startMastodonStandIn();
    stand.autoAllow = true;
  });
  afterEach(async () => stand.close());

  it('finds the server from an address in any of the shapes people paste', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    for (const typed of ['@maya@mastodon.social', 'maya@mastodon.social', ' @Maya@Mastodon.Social ', 'https://mastodon.social/@maya']) {
      expect(await connector.findServer!(typed, base)).toBe(`${stand.url}/s/mastodon.social`);
    }
  });

  it('talks to the server WebFinger names, where the address\'s domain differs', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    expect(await connector.findServer!('@maya@alias.example', base)).toBe(`${stand.url}/s/ap.alias.example`);
  });

  it('refuses what is not an address, and an address with no account', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    for (const typed of ['maya', '@maya', 'maya@', 'https://mastodon.social/maya', 'maya@local host']) {
      await expect(connector.findServer!(typed, base)).rejects.toMatchObject({ problem: 'address_shape' });
    }
    await expect(connector.findServer!('@nobody@mastodon.social', base)).rejects.toMatchObject({ problem: 'address_not_found' });
  });

  it('answers that the server cannot be reached when it does not answer', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const slow: BaseContext = { ...base, http: { request: (request) => http.request({ ...request, timeoutMs: 300 }) } };
    await expect(connector.findServer!('@maya@down.example', slow)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('a real server must be a plain https host', async () => {
    const connector = mastodonConnector({});
    const named = (href: string): BaseContext => ({ ...base, http: { request: async () => answer(200, { links: [{ rel: 'self', type: 'application/activity+json', href }] }) } });
    expect(await connector.findServer!('@maya@mastodon.social', named('https://mastodon.social/users/maya'))).toBe('https://mastodon.social');
    expect(await connector.findServer!('@maya@example.com', named('https://Social.Example.com/users/maya'))).toBe('https://social.example.com');
    for (const href of ['http://mastodon.social/users/maya', 'https://mastodon.social:8443/users/maya', 'https://127.0.0.1/users/maya']) {
      await expect(connector.findServer!('@maya@mastodon.social', named(href))).rejects.toMatchObject({ problem: 'address_not_found' });
    }
  });

  it('registers once with the scopes it signs in with, and sends PKCE', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const serverUrl = await connector.findServer!('@maya@mastodon.social', base);
    const app = await connector.registerApp!(serverUrl, returnTo, base);
    expect(stand.registrations.get('mastodon.social')).toBe(1);
    const address = new URL(connector.signInAddress!({ state: 's'.repeat(30), returnTo, codeChallenge: 'challenge', app: { serverUrl, ...app } }));
    expect(address.origin + address.pathname).toBe(`${serverUrl}/oauth/authorize`);
    expect(Object.fromEntries(address.searchParams)).toMatchObject({ response_type: 'code', client_id: app.clientId, redirect_uri: returnTo, scope: MASTODON_SCOPES, code_challenge: 'challenge', code_challenge_method: 'S256' });
  });

  it('answers "wait" when the server has had too many registrations from us', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const serverUrl = await connector.findServer!('@maya@mastodon.social', base);
    for (let i = 0; i < 5; i += 1) await connector.registerApp!(serverUrl, returnTo, base);
    await expect(connector.registerApp!(serverUrl, returnTo, base)).rejects.toMatchObject({ problem: 'limited' });
  });

  it('connects the person with their address on the server\'s own domain, a stable id per server, and the server\'s limit', async () => {
    const { ctx } = await signedIn(stand, '@maya@mastodon.social');
    expect(ctx.account).toMatchObject({ handle: 'maya@mastodon.social', name: 'Maya', serverUrl: `${stand.url}/s/mastodon.social` });
    expect(ctx.account.networkAccountId).toMatch(/^\d+@mastodon\.social$/);
    expect(Object.keys(ctx.secrets)).toEqual(['token']);
    stand.setLimit('big.example', 1000);
    const big = await signedIn(stand, '@maya@big.example');
    expect(big.ctx.account.networkAccountId).not.toBe(ctx.account.networkAccountId);
    const finish = await (async () => {
      const connector = mastodonConnector({ standInUrl: stand.url });
      const serverUrl = await connector.findServer!('@sam@big.example', base);
      const app = { serverUrl, ...(await connector.registerApp!(serverUrl, returnTo, base)) };
      const page = await fetch(connector.signInAddress!({ state: 's'.repeat(30), returnTo, codeChallenge: 'x', app }) + '&username=sam', { redirect: 'manual' });
      return { connector, app, code: new URL(page.headers.get('location')!).searchParams.get('code')! };
    })();
    // A wrong PKCE verifier is refused on 4.3 and later.
    await expect(finish.connector.finishConnect!({ code: finish.code, returnTo, codeVerifier: 'wrong', app: finish.app }, base)).rejects.toMatchObject({ problem: 'took_too_long' });
  });

  it('reads the server\'s own limit, and leaves the default empty', async () => {
    expect((await signedIn(stand, '@maya@mastodon.social')).ctx).toBeTruthy();
    const connector = mastodonConnector({ standInUrl: stand.url });
    const limitOf = async (address: string) => {
      const { createHash } = await import('node:crypto');
      const serverUrl = await connector.findServer!(address, base);
      const app = { serverUrl, ...(await connector.registerApp!(serverUrl, returnTo, base)) };
      const page = await fetch(connector.signInAddress!({ state: 's'.repeat(30), returnTo, codeChallenge: createHash('sha256').update('w'.repeat(43)).digest('base64url'), app }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return (await connector.finishConnect!({ code, returnTo, codeVerifier: 'w'.repeat(43), app }, base)).textMax;
    };
    expect(await limitOf('@maya@mastodon.social')).toBeNull();
    expect(await limitOf('@maya@big.example')).toBe(1000);
    stand.setLimit('long.example', 5000);
    expect(await limitOf('@maya@long.example')).toBe(5000);
  });

  it('connects on a server older than 4.3, which takes no PKCE', async () => {
    const { ctx } = await signedIn(stand, '@maya@old.example');
    expect(ctx.account.handle).toBe('maya@old.example');
  });

  it('names the address by the server\'s domain when the server lives on another host', async () => {
    const { ctx } = await signedIn(stand, '@maya@alias.example');
    expect(ctx.account.handle).toBe('maya@alias.example');
    expect(ctx.account.networkAccountId).toMatch(/@ap\.alias\.example$/);
  });

  it('refuses a username Mastodon does not allow, so an address never names another domain', async () => {
    stand.signInAs('mastodon.social', 'maya@phish.example');
    await expect(signedIn(stand, '@maya@mastodon.social')).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('refuses an account waiting for approval', async () => {
    stand.pending('mastodon.social', 'maya');
    await expect(signedIn(stand, '@maya@mastodon.social')).rejects.toMatchObject({ problem: 'account_cannot_post' });
  });
});

describe('what each answer to a post means', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  it.each([
    ['200 with a post', answer(200, { id: '1', url: 'https://m.example/@a/1' }), { kind: 'posted', externalId: '1', url: 'https://m.example/@a/1' }],
    ['401, the sign-in is not accepted: checked once, then reconnect', answer(401, { error: 'The access token is invalid' }), { kind: 'auth', expired: true, problem: 'needs_reconnecting' }],
    ['403 outside the scopes: reconnect', answer(403, { error: 'This action is outside the authorized scopes' }), { kind: 'auth', expired: false, problem: 'needs_reconnecting' }],
    ['403, login disabled', answer(403, { error: 'Your login is currently disabled' }), { kind: 'auth', expired: false, problem: 'account_cannot_post' }],
    ['403, pending approval', answer(403, { error: 'Your login is currently pending approval' }), { kind: 'auth', expired: false, problem: 'account_cannot_post' }],
    ['422 over the limit', answer(422, { error: 'Validation failed: Text character limit of 500 exceeded' }), { kind: 'rejected', problem: 'too_long' }],
    ['422 for anything else', answer(422, { error: 'Validation failed: Text can\'t be blank' }), { kind: 'rejected', problem: 'refused' }],
    ['429 with its reset time', answer(429, { error: 'Too many requests' }, { 'x-ratelimit-reset': '2026-11-27T12:10:00.804Z' }), { kind: 'limited', retryAt: new Date('2026-11-27T12:10:00.804Z') }],
    ['429 with a reset already past: at least a minute', answer(429, {}, { 'x-ratelimit-reset': '2026-11-27T11:00:00Z' }), { kind: 'limited', retryAt: new Date('2026-11-27T12:01:00Z') }],
    ['429 without a reset: five minutes', answer(429, {}), { kind: 'limited', retryAt: new Date('2026-11-27T12:05:00Z') }],
    ['404, not a Mastodon server here', answer(404, { error: 'Record not found' }), { kind: 'rejected', problem: 'refused' }],
    ['500, may have been stored', answer(500, {}), { kind: 'unknown' }],
    ['502, may have been stored', answer(502, {}), { kind: 'unknown' }],
    ['503, may have been stored', answer(503, {}), { kind: 'unknown' }],
    ['200 that is not a post', answer(200, { nothing: true }), { kind: 'unknown' }],
    ['200 whose link is not https: kept as no link', answer(200, { id: '2', url: 'javascript:alert(1)', uri: 'http://m.example/2' }), { kind: 'posted', externalId: '2', url: '' }],
    ['200 whose link is on another site: kept as no link', answer(200, { id: '3', url: 'https://phish.example/@a/3', uri: 'https://m.example.phish.example/3' }), { kind: 'posted', externalId: '3', url: '' }],
    ['200 whose link is on a domain above the server: kept as no link', answer(200, { id: '4', url: 'https://example/@a/4' }), { kind: 'posted', url: '' }],
    ['200 with only its uri on the server: the uri', answer(200, { id: '5', url: null, uri: 'https://m.example/users/a/statuses/5' }), { kind: 'posted', url: 'https://m.example/users/a/statuses/5' }],
  ])('%s', (_name, given, expected) => {
    expect(mastodonOutcome(given, now, { server: 'm.example', domain: 'm.example' })).toMatchObject(expected);
  });

  it('keeps a link on the domain of the address, as alias.example for ap.alias.example, and no other domain above it', () => {
    const own = { server: 'ap.alias.example', domain: 'alias.example' };
    expect(mastodonOutcome(answer(200, { id: '6', url: 'https://alias.example/@a/6' }), now, own)).toMatchObject({ kind: 'posted', url: 'https://alias.example/@a/6' });
    expect(mastodonOutcome(answer(200, { id: '7', url: 'https://example/@a/7' }), now, own)).toMatchObject({ kind: 'posted', url: '' });
    expect(mastodonOutcome(answer(200, { id: '8', url: 'https://alias.example/@a/8' }), now, { server: 'ap.alias.example' })).toMatchObject({ kind: 'posted', url: '' });
  });

  it('a connection that never opened sent nothing; one cut after sending may have', async () => {
    const connector = mastodonConnector({});
    const account = { networkAccountId: '1@m.example', handle: 'a@m.example', name: '', serverUrl: 'https://m.example' };
    const failing = (sent: boolean): CallContext => ({ ...base, account, secrets: { token: 't' }, http: { request: async () => { throw new HttpFailure(sent, 'cut'); } } });
    expect(await connector.publish(failing(false), { text: 'hi' }, 'key')).toMatchObject({ kind: 'not_sent' });
    expect(await connector.publish(failing(true), { text: 'hi' }, 'key')).toMatchObject({ kind: 'unknown' });
  });
});

describe('posting once', () => {
  let stand: MastodonStandIn;
  beforeEach(async () => {
    stand = await startMastodonStandIn();
    stand.autoAllow = true;
  });
  afterEach(async () => stand.close());

  it('sends the post\'s key, so a send repeated within the hour gives back the first post', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const first = await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    const again = await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    expect(again).toEqual(first);
    expect(stand.postsOf('mastodon.social', 'maya', 'hello')).toBe(1);
    expect(stand.posts[0]!.key).toBe('post-key-1');
    expect(first).toMatchObject({ kind: 'posted', url: expect.stringMatching(/^https:\/\/mastodon\.social\/@maya\/\d+$/) });
  });

  it('after the hour the key is forgotten: that is why a lost reply is read back before any second send', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    stand.advance(3_601_000);
    await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    expect(stand.postsOf('mastodon.social', 'maya', 'hello')).toBe(2);
  });

  it('finds a post whose reply was lost by its words, from the post\'s time on', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const sentAfter = new Date();
    stand.next('lost_reply');
    const text = 'Shipped: dark mode. https://example.com/changelog\n\nThanks @sam@fosstodon.org!';
    expect(await connector.publish(ctx, { text }, 'k')).toMatchObject({ kind: 'unknown' });
    const found = await connector.findPost(ctx, { postKey: 'k', text, sentAfter });
    expect(found).toMatchObject({ externalId: stand.posts[0]!.id, url: `https://mastodon.social/@maya/${stand.posts[0]!.id}` });
  });

  it('never takes the same words posted before the post\'s time for it', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    await connector.publish(ctx, { text: 'same words' }, 'by-hand');
    stand.advance(120_000);
    const sentAfter = stand.now();
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'same words', sentAfter })).toBe('absent');
  });

  it('answers absent when the post is not there, after reading back to its time', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const sentAfter = new Date();
    stand.next('error_unsent');
    expect(await connector.publish(ctx, { text: 'not sent' }, 'k')).toMatchObject({ kind: 'unknown' });
    await connector.publish(ctx, { text: 'another post' }, 'k2');
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'not sent', sentAfter })).toBe('absent');
  });

  it('reads further pages, and never answers absent without having read back to the post\'s time', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const sentAfter = new Date();
    await connector.publish(ctx, { text: 'the one' }, 'k');
    for (let i = 0; i < 45; i += 1) await connector.publish(ctx, { text: `later ${i}` }, `k${i}`);
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'the one', sentAfter })).toMatchObject({ externalId: stand.posts[0]!.id });
    for (let i = 0; i < 200; i += 1) await connector.publish(ctx, { text: `more ${i}` }, `m${i}`);
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'missing', sentAfter })).rejects.toThrow(/read back far enough|too many/);
  });

  it('throws on a read that failed, so the check is tried again', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    stand.revokeAll();
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'x', sentAfter: new Date() })).rejects.toThrow(/401/);
  });

  it('reads a post\'s words from its HTML on a server too old to give its source', () => {
    const text = 'Shipped <b>v2</b> & more: https://example.com/a/very/long/path/that/is/cut/in/the/middle\nline two\n\nThanks @sam@fosstodon.org';
    expect(plainWords(mastodonContent(text))).toBe(text.replace('@sam@fosstodon.org', '@sam'));
  });

  it('checks a sign-in with the server, and says when it was removed', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const checked = await connector.refresh(ctx.account, ctx.secrets, ctx);
    expect(checked.token).toBe(ctx.secrets.token);
    expect(checked.checkedAt).toBeTruthy();
    stand.revokeAll();
    await expect(connector.refresh(ctx.account, ctx.secrets, ctx)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('ends the sign-in on the server at Disconnect', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    await connector.signOut(ctx.account, ctx.secrets, ctx);
    await expect(connector.refresh(ctx.account, ctx.secrets, ctx)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('deletes a post by its id (the live check only)', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@mastodon.social');
    const posted = await connector.publish(ctx, { text: 'bye' }, 'k');
    await connector.deletePost!(ctx, (posted as { externalId: string }).externalId);
    expect(stand.postsOf('mastodon.social', 'maya', 'bye')).toBe(0);
    await connector.deletePost!(ctx, (posted as { externalId: string }).externalId);
  });
});

describe('reading a server\'s answers safely', () => {
  it('a character entity that is no character stays as written', () => {
    expect(plainWords('<p>a &#99999999; b &#xD800; c &#65;</p>')).toBe('a &#99999999; b &#xD800; c A');
  });

  it('takes the domain of the addresses only from the host itself or a domain it belongs to', async () => {
    const connector = mastodonConnector({});
    const app = { serverUrl: 'https://social.example.com', clientId: 'id', clientSecret: 'secret' };
    const server = (domain: string): BaseContext => ({
      ...base,
      http: {
        request: async ({ url }) => {
          if (url.endsWith('/oauth/token')) return answer(200, { access_token: 't', scope: MASTODON_SCOPES });
          if (url.endsWith('/verify_credentials')) return answer(200, { id: '7', username: 'maya', display_name: 'Maya' });
          return answer(200, { domain, configuration: { statuses: { max_characters: 500 } } });
        },
      },
    });
    const handleWith = async (domain: string) => (await connector.finishConnect!({ code: 'c', returnTo, codeVerifier: 'v', app }, server(domain))).account.handle;
    expect(await handleWith('example.com')).toBe('maya@example.com');
    expect(await handleWith('social.example.com')).toBe('maya@social.example.com');
    expect(await handleWith('mastodon.social')).toBe('maya@social.example.com');
    expect(await handleWith('ample.com')).toBe('maya@social.example.com');
  });
});

describe('a server too old to give a post\'s source', () => {
  const account = { networkAccountId: '7@old.example', handle: 'maya@old.example', name: '', serverUrl: 'https://old.example' };
  const sentAfter = new Date('2026-11-27T12:00:00Z');
  const serving = (content: string): CallContext => ({
    ...base,
    account,
    secrets: { token: 't' },
    http: {
      request: async ({ url }) =>
        url.includes('/source') ? answer(404, { error: 'Record not found' }) : answer(200, [{ id: '9', url: 'https://old.example/@maya/9', created_at: '2026-11-27T12:00:05Z', content }]),
    },
  });
  it('takes the post when its shown words match space for space, and never answers absent for the same letters', async () => {
    const connector = mastodonConnector({});
    const text = 'Hello @sam@fosstodon.org, see https://example.com/a';
    expect(await connector.findPost(serving(mastodonContent(text)), { postKey: 'k', text, sentAfter })).toMatchObject({ externalId: '9' });
    // The same letters shown differently: it cannot say, so it throws and the check is tried again; never absent.
    await expect(connector.findPost(serving(mastodonContent('Hello @sam see https://example.com/a')), { postKey: 'k', text, sentAfter })).rejects.toThrow(/cannot be read/);
    expect(await connector.findPost(serving(mastodonContent('Something else entirely')), { postKey: 'k', text, sentAfter })).toBe('absent');
  });
});
