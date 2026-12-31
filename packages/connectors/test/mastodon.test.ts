import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpFailure, renewalOf, type BaseContext, type CallContext, type Http, type HttpAnswer } from '../src/contract.js';
import { classifyMastodonUpload, countMastodon, MASTODON_SCOPES, mastodonConnector, mastodonOutcome, overLimit, plainWords, RULES } from '../src/index.js';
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
    expect(countMastodon('thanks @maya@social.example!')).toBe('thanks @maya!'.length);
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
      const { connector, ctx } = await signedIn(stand, 'maya@social.example');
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
    for (const typed of ['@maya@social.example', 'maya@social.example', ' @Maya@Social.Example ', 'https://social.example/@maya']) {
      expect(await connector.findServer!(typed, base)).toBe(`${stand.url}/s/social.example`);
    }
  });

  it('talks to the server WebFinger names, where the address\'s domain differs', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    expect(await connector.findServer!('@maya@alias.example', base)).toBe(`${stand.url}/s/ap.alias.example`);
  });

  it('refuses what is not an address, and an address with no account', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    for (const typed of ['maya', '@maya', 'maya@', 'https://social.example/maya', 'maya@local host']) {
      await expect(connector.findServer!(typed, base)).rejects.toMatchObject({ problem: 'address_shape' });
    }
    await expect(connector.findServer!('@nobody@social.example', base)).rejects.toMatchObject({ problem: 'address_not_found' });
  });

  it('answers that the server cannot be reached when it does not answer', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const slow: BaseContext = { ...base, http: { request: (request) => http.request({ ...request, timeoutMs: 300 }) } };
    await expect(connector.findServer!('@maya@down.example', slow)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('a real server must be a plain https host', async () => {
    const connector = mastodonConnector({});
    const named = (href: string): BaseContext => ({ ...base, http: { request: async () => answer(200, { links: [{ rel: 'self', type: 'application/activity+json', href }] }) } });
    expect(await connector.findServer!('@maya@social.example', named('https://social.example/users/maya'))).toBe('https://social.example');
    expect(await connector.findServer!('@maya@example.com', named('https://Social.Example.com/users/maya'))).toBe('https://social.example.com');
    for (const href of ['http://social.example/users/maya', 'https://social.example:8443/users/maya', 'https://127.0.0.1/users/maya']) {
      await expect(connector.findServer!('@maya@social.example', named(href))).rejects.toMatchObject({ problem: 'address_not_found' });
    }
  });

  it('registers once with the scopes it signs in with, and sends PKCE', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const serverUrl = await connector.findServer!('@maya@social.example', base);
    const app = await connector.registerApp!(serverUrl, returnTo, base);
    expect(stand.registrations.get('social.example')).toBe(1);
    const address = new URL(connector.signInAddress!({ state: 's'.repeat(30), returnTo, codeChallenge: 'challenge', app: { serverUrl, ...app } }));
    expect(address.origin + address.pathname).toBe(`${serverUrl}/oauth/authorize`);
    expect(Object.fromEntries(address.searchParams)).toMatchObject({ response_type: 'code', client_id: app.clientId, redirect_uri: returnTo, scope: MASTODON_SCOPES, code_challenge: 'challenge', code_challenge_method: 'S256' });
  });

  it('answers "wait" when the server has had too many registrations from us', async () => {
    const connector = mastodonConnector({ standInUrl: stand.url });
    const serverUrl = await connector.findServer!('@maya@social.example', base);
    for (let i = 0; i < 5; i += 1) await connector.registerApp!(serverUrl, returnTo, base);
    await expect(connector.registerApp!(serverUrl, returnTo, base)).rejects.toMatchObject({ problem: 'limited' });
  });

  it('connects the person with their address on the server\'s own domain, a stable id per server, and the server\'s limit', async () => {
    const { ctx } = await signedIn(stand, '@maya@social.example');
    expect(ctx.account).toMatchObject({ handle: 'maya@social.example', name: 'Maya', serverUrl: `${stand.url}/s/social.example` });
    expect(ctx.account.networkAccountId).toMatch(/^\d+@social\.example$/);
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
    expect((await signedIn(stand, '@maya@social.example')).ctx).toBeTruthy();
    const connector = mastodonConnector({ standInUrl: stand.url });
    const limitOf = async (address: string) => {
      const { createHash } = await import('node:crypto');
      const serverUrl = await connector.findServer!(address, base);
      const app = { serverUrl, ...(await connector.registerApp!(serverUrl, returnTo, base)) };
      const page = await fetch(connector.signInAddress!({ state: 's'.repeat(30), returnTo, codeChallenge: createHash('sha256').update('w'.repeat(43)).digest('base64url'), app }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      return (await connector.finishConnect!({ code, returnTo, codeVerifier: 'w'.repeat(43), app }, base)).textMax;
    };
    expect(await limitOf('@maya@social.example')).toBeNull();
    expect(await limitOf('@maya@big.example')).toBe(1000);
    stand.setLimit('long.example', 5000);
    expect(await limitOf('@maya@long.example')).toBe(5000);
    // Builtiz keeps at most 100,000: a server's larger limit never stops a person connecting.
    stand.setLimit('huge.example', 500_000);
    expect(await limitOf('@maya@huge.example')).toBe(100_000);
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
    stand.signInAs('social.example', 'maya@phish.example');
    await expect(signedIn(stand, '@maya@social.example')).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('refuses an account waiting for approval', async () => {
    stand.pending('social.example', 'maya');
    await expect(signedIn(stand, '@maya@social.example')).rejects.toMatchObject({ problem: 'account_cannot_post' });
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
    ['422, an upload it names is gone: not sent, and uploaded again', answer(422, { error: 'Media 113 not found or already attached to another post' }), { kind: 'not_sent', staleMedia: true }],
    ['422, a GIF still processing: not sent, tried again', answer(422, { error: 'Cannot attach files that have not finished processing. Try again in a moment!' }), { kind: 'not_sent' }],
    ['422, more images than the server takes: refused', answer(422, { error: 'Cannot attach more than 4 files' }), { kind: 'rejected', problem: 'refused' }],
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

describe('what each answer to an image upload means', () => {
  const now = new Date('2026-11-27T12:00:00Z');
  it.each([
    ['401: checked once, then reconnect', answer(401, { error: 'The access token is invalid' }), { kind: 'auth', expired: true, problem: 'needs_reconnecting' }],
    ['403 outside the scopes (a sign-in from before write:media): reconnect', answer(403, { error: 'This action is outside the authorized scopes' }), { kind: 'auth', expired: false, problem: 'needs_reconnecting' }],
    ['403, login disabled', answer(403, { error: 'Your login is currently disabled' }), { kind: 'auth', expired: false, problem: 'account_cannot_post' }],
    ['422, a file it cannot read: refused', answer(422, { error: 'File type of uploaded media could not be verified' }), { kind: 'rejected', problem: 'refused' }],
    ['429: wait for its reset', answer(429, {}, { 'x-ratelimit-reset': '2026-11-27T12:10:00Z' }), { kind: 'limited', retryAt: new Date('2026-11-27T12:10:00Z') }],
    ['500, a thumbnail it could not make: not sent, tried again', answer(500, { error: 'Error processing thumbnail for uploaded media' }), { kind: 'not_sent' }],
    ['404 while asked about: not sent', answer(404, { error: 'Record not found' }), { kind: 'not_sent' }],
  ])('%s', (_name, given, expected) => {
    expect(classifyMastodonUpload(given, now, 2)).toMatchObject(expected);
  });

  it('names the image in what it keeps for support', () => {
    expect(classifyMastodonUpload(answer(422, { error: 'nope' }), now, 3).detail).toMatch(/^image 3: answered 422/);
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
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const first = await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    const again = await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    expect(again).toEqual(first);
    expect(stand.postsOf('social.example', 'maya', 'hello')).toBe(1);
    expect(stand.posts[0]!.key).toBe('post-key-1');
    expect(first).toMatchObject({ kind: 'posted', url: expect.stringMatching(/^https:\/\/social\.example\/@maya\/\d+$/) });
  });

  it('after the hour the key is forgotten: that is why a lost reply is read back before any second send', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    stand.advance(3_601_000);
    await connector.publish(ctx, { text: 'hello' }, 'post-key-1');
    expect(stand.postsOf('social.example', 'maya', 'hello')).toBe(2);
  });

  it('finds a post whose reply was lost by its words, from the post\'s time on', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const sentAfter = new Date();
    stand.next('lost_reply');
    const text = 'Shipped: dark mode. https://example.com/changelog\n\nThanks @sam@fosstodon.example and @Bob@social.example!';
    expect(await connector.publish(ctx, { text }, 'k')).toMatchObject({ kind: 'unknown' });
    const found = await connector.findPost(ctx, { postKey: 'k', text, sentAfter });
    expect(found).toMatchObject({ externalId: stand.posts[0]!.id, url: `https://social.example/@maya/${stand.posts[0]!.id}` });
  });

  it('never takes the same words posted before the post\'s time for it', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    await connector.publish(ctx, { text: 'same words' }, 'by-hand');
    stand.advance(120_000);
    const sentAfter = stand.now();
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'same words', sentAfter })).toBe('absent');
  });

  it('answers absent when the post is not there, after reading back to its time', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const sentAfter = new Date();
    stand.next('error_unsent');
    expect(await connector.publish(ctx, { text: 'not sent' }, 'k')).toMatchObject({ kind: 'unknown' });
    await connector.publish(ctx, { text: 'another post' }, 'k2');
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'not sent', sentAfter })).toBe('absent');
  });

  it('reads further pages, and never answers absent without having read back to the post\'s time', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const sentAfter = new Date();
    await connector.publish(ctx, { text: 'the one' }, 'k');
    for (let i = 0; i < 45; i += 1) await connector.publish(ctx, { text: `later ${i}` }, `k${i}`);
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'the one', sentAfter })).toMatchObject({ externalId: stand.posts[0]!.id });
    for (let i = 0; i < 200; i += 1) await connector.publish(ctx, { text: `more ${i}` }, `m${i}`);
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'missing', sentAfter })).rejects.toThrow(/read back far enough|too many/);
  });

  it('throws on a read that failed, so the check is tried again', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    stand.revokeAll();
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'x', sentAfter: new Date() })).rejects.toThrow(/401/);
  });

  it('reads a post\'s words from its HTML on a server too old to give its source', () => {
    const text = 'Shipped <b>v2</b> & more: https://example.com/a/very/long/path/that/is/cut/in/the/middle\nline two\n\nThanks @sam@fosstodon.example';
    expect(plainWords(mastodonContent(text))).toBe(text.replace('@sam@fosstodon.example', '@sam'));
  });

  it('checks a sign-in with the server, and says when it was removed', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const { secrets: checked } = renewalOf(await connector.refresh(ctx.account, ctx.secrets, ctx));
    expect(checked.token).toBe(ctx.secrets.token);
    expect(checked.checkedAt).toBeTruthy();
    stand.revokeAll();
    await expect(connector.refresh(ctx.account, ctx.secrets, ctx)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('ends the sign-in on the server at Disconnect', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    await connector.signOut(ctx.account, ctx.secrets, ctx);
    await expect(connector.refresh(ctx.account, ctx.secrets, ctx)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('deletes a post by its id (the live check only)', async () => {
    const { connector, ctx } = await signedIn(stand, '@maya@social.example');
    const posted = await connector.publish(ctx, { text: 'bye' }, 'k');
    await connector.deletePost!(ctx, (posted as { externalId: string }).externalId);
    expect(stand.postsOf('social.example', 'maya', 'bye')).toBe(0);
    await connector.deletePost!(ctx, (posted as { externalId: string }).externalId);
  });
});

describe('reading a server\'s answers safely', () => {
  it('a character entity that is no character stays as written', () => {
    expect(plainWords('<p>a &#99999999; b &#xD800; c &#65;</p>')).toBe('a &#99999999; b &#xD800; c A');
  });

  it('takes the domain of the addresses only from the host itself or a domain it belongs to that sends the person here', async () => {
    const connector = mastodonConnector({});
    const app = { serverUrl: 'https://social.example.com', clientId: 'id', clientSecret: 'secret' };
    const server = (domain: string): BaseContext => ({
      ...base,
      http: {
        request: async ({ url }) => {
          if (url.endsWith('/oauth/token')) return answer(200, { access_token: 't', scope: MASTODON_SCOPES });
          if (url.endsWith('/verify_credentials')) return answer(200, { id: '7', username: 'maya', display_name: 'Maya' });
          // The domain's own WebFinger sends maya to this server.
          if (url.includes('/.well-known/webfinger')) return answer(200, { links: [{ rel: 'self', type: 'application/activity+json', href: 'https://social.example.com/users/maya' }] });
          return answer(200, { domain, configuration: { statuses: { max_characters: 500 } } });
        },
      },
    });
    const handleWith = async (domain: string) => (await connector.finishConnect!({ code: 'c', returnTo, codeVerifier: 'v', app }, server(domain))).account.handle;
    expect(await handleWith('example.com')).toBe('maya@example.com');
    expect(await handleWith('social.example.com')).toBe('maya@social.example.com');
    expect(await handleWith('other.example')).toBe('maya@social.example.com');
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
    const text = 'Hello @sam@fosstodon.example, see https://example.com/a';
    expect(await connector.findPost(serving(mastodonContent(text)), { postKey: 'k', text, sentAfter })).toMatchObject({ externalId: '9' });
    // The same letters shown differently: it cannot say, so it throws and the check is tried again; never absent.
    await expect(connector.findPost(serving(mastodonContent('Hello @sam see https://example.com/a')), { postKey: 'k', text, sentAfter })).rejects.toThrow(/cannot be read/);
    expect(await connector.findPost(serving(mastodonContent('Something else entirely')), { postKey: 'k', text, sentAfter })).toBe('absent');
  });

  it('takes a post whose mention of someone on its own server it shows as `@Name`', async () => {
    const text = 'Thanks @bob@old.example!';
    expect(await mastodonConnector({}).findPost(serving(mastodonContent('Thanks @Bob!')), { postKey: 'k', text, sentAfter })).toMatchObject({ externalId: '9' });
  });
});

describe('reading a post back on any server', () => {
  const account = { networkAccountId: '7@social.example', handle: 'maya@social.example', name: '', serverUrl: 'https://social.example' };
  const sentAfter = new Date('2026-11-27T12:00:00Z');
  const status = (id: string, content: string, at = '2026-11-27T12:00:05Z') => ({ id, url: `https://social.example/@maya/${id}`, created_at: at, content });
  const serving = (pages: Array<HttpAnswer>, source: HttpAnswer): CallContext & { asked: string[] } => {
    const asked: string[] = [];
    return {
      ...base,
      account,
      secrets: { token: 't' },
      asked,
      http: {
        request: async ({ url }) => {
          asked.push(url);
          if (url.includes('/source')) return source;
          return pages.shift() ?? answer(200, []);
        },
      },
    };
  };

  it('finds a post whose mentions the server rewrote in its source, as Mastodon does', async () => {
    // Mastodon keeps a mention of someone on its own server as `@name`, in the case the account has.
    const text = 'Thanks @bob@social.example and @carol@social.example, and @sam@fosstodon.example!';
    const kept = 'Thanks @bob and @Carol, and @sam@fosstodon.example!';
    const ctx = serving([answer(200, [status('9', mastodonContent(kept))])], answer(200, { id: '9', text: kept, spoiler_text: '' }));
    expect(await mastodonConnector({}).findPost(ctx, { postKey: 'k', text, sentAfter })).toMatchObject({ externalId: '9' });
  });

  it('never answers absent from an answer that is not a list of posts, or a source with no words', async () => {
    const connector = mastodonConnector({});
    const html = { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<html>Down for maintenance</html>') };
    await expect(connector.findPost(serving([html], answer(404)), { postKey: 'k', text: 'hello', sentAfter })).rejects.toThrow(/not a list/);
    await expect(connector.findPost(serving([answer(200, {})], answer(404)), { postKey: 'k', text: 'hello', sentAfter })).rejects.toThrow(/not a list/);
    const noWords = serving([answer(200, [status('9', '<p>hello</p>')])], answer(200, { id: '9' }));
    await expect(connector.findPost(noWords, { postKey: 'k', text: 'hello', sentAfter })).rejects.toThrow(/source/);
  });

  it('reads on past a short page when the server says there are more', async () => {
    const more = { link: '<https://social.example/api/v1/accounts/7/statuses?max_id=8>; rel="next"' };
    const ctx = serving([answer(200, [status('8', '<p>later</p>')], more), answer(200, [status('5', '<p>hello</p>')])], answer(200, { id: '5', text: 'hello', spoiler_text: '' }));
    expect(await mastodonConnector({}).findPost(ctx, { postKey: 'k', text: 'hello', sentAfter })).toMatchObject({ externalId: '5' });
  });

  it('never answers absent from an empty page that names a next one', async () => {
    const more = { link: '<https://social.example/api/v1/accounts/7/statuses?max_id=8>; rel="next"' };
    await expect(mastodonConnector({}).findPost(serving([answer(200, [], more)], answer(404)), { postKey: 'k', text: 'hello', sentAfter })).rejects.toThrow(/next/);
  });

  it('allows a server\'s clock up to a minute behind ours', async () => {
    const ctx = serving([answer(200, [status('9', '<p>hello</p>', '2026-11-27T11:59:10Z')])], answer(200, { id: '9', text: 'hello', spoiler_text: '' }));
    expect(await mastodonConnector({}).findPost(ctx, { postKey: 'k', text: 'hello', sentAfter })).toMatchObject({ externalId: '9' });
  });
});

describe('a hostile server', () => {
  /** A server scripted per path: whatever a test puts in `answers` is what it says. Every call is kept. */
  const scripted = (answers: Record<string, (url: URL) => HttpAnswer>) => {
    const calls: string[] = [];
    const ctx: BaseContext = {
      resolveTxt: async () => [],
      now: () => new Date('2026-11-27T12:00:00Z'),
      http: {
        async request(request) {
          calls.push(request.url);
          const url = new URL(request.url);
          const key = Object.keys(answers).find((path) => `${url.host}${url.pathname}`.endsWith(path));
          return key ? answers[key]!(url) : answer(404, { error: 'Record not found' });
        },
      },
    };
    return { ctx, calls };
  };
  const app = { serverUrl: 'https://social.example', clientId: 'id', clientSecret: 'secret' };
  const person = { id: '7', username: 'maya', display_name: 'Maya', avatar: 'https://social.example/a.png' };
  const connecting = (overrides: Record<string, (url: URL) => HttpAnswer>) =>
    scripted({
      '/oauth/token': () => answer(200, { access_token: 'token', scope: MASTODON_SCOPES }),
      '/api/v1/accounts/verify_credentials': () => answer(200, person),
      '/api/v2/instance': () => answer(200, { domain: 'social.example' }),
      ...overrides,
    });
  const finish = (ctx: BaseContext) => mastodonConnector({}).finishConnect!({ code: 'code', returnTo, codeVerifier: 'v'.repeat(43), app }, ctx);
  const quickly = async (run: () => Promise<unknown>) => {
    const started = performance.now();
    await run().catch(() => undefined);
    return performance.now() - started;
  };

  it('never asks an address in numbers anything', async () => {
    const { ctx, calls } = scripted({});
    await expect(mastodonConnector({}).findServer!('@maya@1.2.3.4', ctx)).rejects.toMatchObject({ problem: 'address_not_found' });
    expect(calls).toEqual([]);
  });

  it('refuses a long username at once, without reading it', async () => {
    const { ctx } = connecting({ '/api/v1/accounts/verify_credentials': () => answer(200, { ...person, username: `${'a'.repeat(100_000)}!` }) });
    expect(await quickly(() => finish(ctx))).toBeLessThan(500);
    await expect(finish(ctx)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it.each([
    ['an account id holding an @', { id: '7@evil.example' }],
    ['an account id of 65 characters', { id: '1'.repeat(65) }],
    ['a username holding a /', { username: 'maya/evil' }],
    ['a username of 65 characters', { username: 'a'.repeat(65) }],
  ])('refuses %s', async (_name, change) => {
    const { ctx } = connecting({ '/api/v1/accounts/verify_credentials': () => answer(200, { ...person, ...change }) });
    await expect(finish(ctx)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('keeps a long username Mastodon allows, with dots and dashes inside', async () => {
    const { ctx } = connecting({ '/api/v1/accounts/verify_credentials': () => answer(200, { ...person, username: 'maya.k-r_2' }) });
    expect((await finish(ctx)).account.handle).toBe('maya.k-r_2@social.example');
  });

  it.each([
    ['a client id of 201 characters', { client_id: 'i'.repeat(201), client_secret: 's' }],
    ['a client secret of 501 characters', { client_id: 'i', client_secret: 's'.repeat(501) }],
    ['an empty client id', { client_id: '', client_secret: 's' }],
  ])('refuses an app with %s', async (_name, values) => {
    const { ctx } = scripted({ '/api/v1/apps': () => answer(200, values) });
    await expect(mastodonConnector({}).registerApp!('https://social.example', returnTo, ctx)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('refuses a sign-in of more than 2000 characters', async () => {
    const { ctx } = connecting({ '/oauth/token': () => answer(200, { access_token: 't'.repeat(2001), scope: MASTODON_SCOPES }) });
    await expect(finish(ctx)).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('keeps a display name short, without controls or marks that turn writing direction, and keeps emoji whole', async () => {
    const { ctx } = connecting({ '/api/v1/accounts/verify_credentials': () => answer(200, { ...person, display_name: `Ma‮ya\u0007 👨‍👩‍👧 ${'x'.repeat(300)}` }) });
    const { name } = (await finish(ctx)).account;
    expect(name.startsWith('Maya 👨‍👩‍👧 ')).toBe(true);
    expect(name).toHaveLength(200);
  });

  it.each([
    ['not https', 'http://social.example/a.png', null],
    ['with a name and password', 'https://me:pw@social.example/a.png', null],
    ['longer than 2048 characters', `https://social.example/${'a'.repeat(2048)}`, null],
    ['the server\'s empty picture', 'https://social.example/avatars/original/missing.png', null],
    ['a plain https address', 'https://files.example/a b.png', 'https://files.example/a%20b.png'],
  ])('keeps a picture %s as %s', async (_name, avatar, kept) => {
    const { ctx } = connecting({ '/api/v1/accounts/verify_credentials': () => answer(200, { ...person, avatar }) });
    expect((await finish(ctx)).account.avatarUrl).toBe(kept);
  });

  it('takes a domain above the server only when that domain\'s own WebFinger sends the person to this server', async () => {
    const webfinger = (host: string) => () => answer(200, { links: [{ rel: 'self', type: 'application/activity+json', href: `https://${host}/users/maya` }] });
    const server = { ...app, serverUrl: 'https://maya.pages.example' };
    const at = (domainFinger: () => HttpAnswer) => {
      const { ctx, calls } = scripted({
        'maya.pages.example/oauth/token': () => answer(200, { access_token: 'token', scope: MASTODON_SCOPES }),
        'maya.pages.example/api/v1/accounts/verify_credentials': () => answer(200, person),
        'maya.pages.example/api/v2/instance': () => answer(200, { domain: 'pages.example' }),
        'pages.example/.well-known/webfinger': domainFinger,
      });
      return { calls, run: () => mastodonConnector({}).finishConnect!({ code: 'code', returnTo, codeVerifier: 'v'.repeat(43), app: server }, ctx) };
    };
    // A shared host's own domain says nothing of this person, or names another server: the address stays on the host.
    expect((await at(() => answer(404)).run()).account.handle).toBe('maya@maya.pages.example');
    expect((await at(webfinger('other.pages.example')).run()).account.handle).toBe('maya@maya.pages.example');
    const proved = at(webfinger('maya.pages.example'));
    expect((await proved.run()).account.handle).toBe('maya@pages.example');
    expect(proved.calls).toContain('https://pages.example/.well-known/webfinger?resource=acct%3Amaya%40pages.example');
  });

  it('reads a post of a megabyte of < in one pass', () => {
    const started = performance.now();
    expect(plainWords('<'.repeat(1_000_000))).toHaveLength(1_000_000);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('counts a post of one 10,000-letter mention in one pass, and counts it right', () => {
    const started = performance.now();
    expect(countMastodon(`@${'a'.repeat(9998)}!`)).toBe(10_000);
    expect(countMastodon(`@a@${'b.'.repeat(4998)}c`)).toBe(2);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('counts marks inside a link and after it', () => {
    const started = performance.now();
    expect(countMastodon(`https://a.example/${'!'.repeat(60_000)}x`)).toBe(23);
    expect(countMastodon(`https://a.example/${'!?'.repeat(30_000)}`)).toBe(23 + 60_000);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('does not tell someone to retry when a saved post has an unusable id', () => {
    expect(mastodonOutcome(answer(200, { id: '1/../2', url: 'https://social.example/@maya/1' }), new Date(), { server: 'social.example' })).toMatchObject({ kind: 'unknown', needsConfirmation: true });
  });
});

describe('Mastodon creation receipts', () => {
  const account = { networkAccountId: '7@social.example', handle: 'maya@social.example', name: '', serverUrl: 'https://social.example' };
  const status = { id: '12', account: { id: '7' }, media_attachments: [{ id: '8' }, { id: '9' }] };
  const send = (change: object) => mastodonConnector({}).publish(
    { ...base, account, secrets: {}, http: { request: async () => answer(200, { ...status, ...change }) } },
    { text: 'Hello', mediaIds: ['8', '9'] }, 'k',
  );
  it('accepts the post on the correct account with both uploads', async () => {
    expect(await send({})).toMatchObject({ kind: 'posted', externalId: '12' });
  });
  it.each([
    { account: undefined }, { account: { id: '70' } }, { id: undefined },
    { media_attachments: undefined }, { media_attachments: [null, { id: '9' }] },
    { media_attachments: [{ id: '8' }] }, { media_attachments: [{ id: '9' }, { id: '8' }] },
    { media_attachments: [{ id: '8' }, { id: '8' }] },
  ])('requires a person to check a conflicting response (%j)', async (change) => {
    expect(await send(change)).toMatchObject({ kind: 'unknown', needsConfirmation: true });
  });
});
