import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  classifyThreadsAnswer,
  ConnectRefused,
  countText,
  HttpFailure,
  overLimit,
  RenewalDeferred,
  renewalOf,
  RULES,
  SignInEnded,
  threadsConnector,
  threadsCount,
  threadsLinks,
  THREADS_DEFAULTS,
  type CallContext,
  type Connection,
  type Connector,
  type HttpAnswer,
  type HttpRequest,
} from '../src/index.js';
import { startThreadsStandIn, type ThreadsStandIn } from '../src/testing/index.js';

const answer = (status: number, json: unknown = {}): HttpAnswer => ({ status, headers: {}, body: Buffer.from(JSON.stringify(json)) });
const graph = (status: number, code: number, extra: Record<string, unknown> = {}) => answer(status, { error: { message: 'words', type: 'OAuthException', code, ...extra } });
const now = new Date('2026-11-27T15:30:00Z');
const DAY = 86_400_000;

describe('Threads rules', () => {
  it('takes 500 characters; an emoji counts as its UTF-8 bytes, everything else one per code point', () => {
    expect(RULES.threads).toMatchObject({ name: 'Threads', check: 'exact', signIn: 'network-page', renewal: 'builtiz', linkPreview: 'network', publishWaitSeconds: 60 });
    expect(countText('threads', 'hello')).toBe(5);
    expect(countText('threads', 'é')).toBe(1);
    expect(countText('threads', 'नमस्ते')).toBe(Array.from('नमस्ते').length);
    expect(countText('threads', '日本語')).toBe(3);
    // A simple emoji is 4 bytes; one shown as emoji by its selector, a flag, a keycap and a joined family more.
    expect(countText('threads', '😀')).toBe(4);
    expect(countText('threads', '❤️')).toBe(6);
    expect(countText('threads', '🇮🇳')).toBe(8);
    expect(countText('threads', '1️⃣')).toBe(7);
    expect(countText('threads', '👨‍👩‍👧‍👦')).toBe(25);
    expect(overLimit('threads', 'a'.repeat(500))).toBe(0);
    expect(overLimit('threads', 'a'.repeat(500) + '😀')).toBe(4);
    expect(overLimit('threads', 'a'.repeat(496) + '😀')).toBe(0);
  });

  it('never counts fewer than a person sees, so a post the composer takes is never refused for its length', () => {
    for (const text of ['plain', 'café', '👍🏽 ok', 'á', '🏳️‍🌈 pride', 'x'.repeat(40)]) {
      expect(countText('threads', text)).toBeGreaterThanOrEqual(Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)).length);
    }
  });

  it('never counts fewer without a grapheme splitter either (an old browser)', () => {
    for (const sample of ['👩‍👩‍👧‍👦', '👍🏽', '🇺🇸', '1️⃣', 'plain words, 😀 and ❤️']) expect(threadsCount(sample, null), sample).toBeGreaterThanOrEqual(threadsCount(sample));
  });

  it('counts different links the way Threads does: the same one twice is one', () => {
    expect(threadsLinks('no links')).toBe(0);
    expect(threadsLinks('https://a.dev and https://a.dev again')).toBe(1);
    expect(threadsLinks('see https://a.dev, then https://b.dev.')).toBe(2);
    expect(threadsLinks('see https://a.dev, https://a.dev?!) and "https://a.dev".')).toBe(1);
    expect(threadsLinks('1 https://a.dev 2 https://b.dev 3 https://c.dev 4 https://d.dev 5 https://e.dev 6 https://f.dev')).toBe(6);
  });

  it('tells marks inside a link from marks after it', () => {
    const started = performance.now();
    expect(threadsLinks(`https://a.dev/${'!'.repeat(60_000)}x https://a.dev/x${'!'.repeat(60_000)} https://a.dev/x`)).toBe(2);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('what each Threads answer means', () => {
  it('190 is a refused sign-in; 463 says it ran out, so a renewal may help', () => {
    expect(classifyThreadsAnswer(graph(400, 190, { error_subcode: 460 }), 'publish', now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(classifyThreadsAnswer(graph(400, 190, { error_subcode: 463 }), 'publish', now)).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
    expect(classifyThreadsAnswer(graph(400, 190), 'container', now)).toMatchObject({ kind: 'auth', expired: false });
  });

  it('a missing permission is a refused sign-in; 368 is a profile that cannot post', () => {
    expect(classifyThreadsAnswer(graph(403, 10), 'container', now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyThreadsAnswer(graph(400, 200), 'container', now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyThreadsAnswer(graph(400, 368), 'publish', now)).toMatchObject({ kind: 'auth', expired: false, problem: 'account_cannot_post' });
  });

  it('a limit waits an hour, whatever its code', () => {
    for (const reply of [graph(400, 4), graph(400, 17), graph(400, 32), graph(400, 613), answer(429)]) {
      const outcome = classifyThreadsAnswer(reply, 'publish', now);
      expect(outcome).toMatchObject({ kind: 'limited' });
      if (outcome.kind === 'limited') expect(outcome.retryAt.getTime()).toBe(now.getTime() + 3_600_000);
    }
  });

  it('a server error is not sent at the container step, and unclear at the publish', () => {
    expect(classifyThreadsAnswer(graph(500, 2), 'container', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyThreadsAnswer(graph(500, 2), 'publish', now)).toMatchObject({ kind: 'unknown' });
    // A 4xx with no Graph error (a proxy's 403 or 408): Threads never said no, so nothing is failed for good.
    expect(classifyThreadsAnswer(answer(403, '<html>Forbidden</html>'), 'container', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyThreadsAnswer(answer(408, ''), 'publish', now)).toMatchObject({ kind: 'unknown' });
    // Only those: a bare 400 or 404 stays a refusal.
    expect(classifyThreadsAnswer(answer(400, ''), 'container', now)).toMatchObject({ kind: 'rejected' });
    expect(classifyThreadsAnswer(answer(404, ''), 'publish', now)).toMatchObject({ kind: 'rejected' });
    expect(classifyThreadsAnswer(answer(503), 'publish', now)).toMatchObject({ kind: 'unknown' });
    expect(classifyThreadsAnswer(graph(400, 1, { is_transient: true }), 'publish', now)).toMatchObject({ kind: 'unknown' });
  });

  it('keeps the words of a refusal but not a token or an address', () => {
    const detail = (message: string) => classifyThreadsAnswer(graph(400, 100, { message }), 'container', now).detail;
    const started = performance.now();
    expect(detail('a'.repeat(60_000))).toHaveLength(500);
    expect(detail('TH-'.repeat(60_000))).toContain('TH-TH-');
    expect(detail(`${'TH-'.repeat(60_000)}a`)).toMatch(/ \[token\]/);
    expect(detail('THREADS_API__MEDIA_NOT_READY for THAAabcdefghijklmnop1 at post-images/1')).toContain('THREADS_API__MEDIA_NOT_READY for [token] at [address]');
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('a container that is not ready is not sent; anything else is refused', () => {
    expect(classifyThreadsAnswer(graph(400, 9007), 'publish', now)).toMatchObject({ kind: 'not_sent' });
    expect(classifyThreadsAnswer(graph(400, 100, { message: 'THREADS_API__LINK_LIMIT_EXCEEDED' }), 'container', now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(classifyThreadsAnswer(graph(400, 100), 'publish', now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });

  it('reads the token exchange\'s own shape too, and keeps no URL in its words', () => {
    const outcome = classifyThreadsAnswer(answer(400, { error_type: 'OAuthException', code: 400, error_message: 'Matching code was not found or was already used' }), 'container', now);
    expect(outcome).toMatchObject({ kind: 'rejected' });
    if (outcome.kind === 'rejected') {
      expect(outcome.detail).toContain('Matching code was not found');
      expect(outcome.detail).not.toContain('http');
    }
  });
});

describe('the Threads sign-in address', () => {
  it('asks for reading the profile and publishing, nothing more, on Threads\' own page', () => {
    const connector = threadsConnector({ appId: '42', appSecret: 's', ...THREADS_DEFAULTS });
    const url = new URL(connector.signInAddress!({ state: 'abc', returnTo: 'https://app.builtiz.com/api/social-accounts/threads/return', codeChallenge: 'x' }));
    expect(url.origin + url.pathname).toBe('https://threads.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '42',
      redirect_uri: 'https://app.builtiz.com/api/social-accounts/threads/return',
      scope: 'threads_basic,threads_content_publish',
      response_type: 'code',
      state: 'abc',
    });
  });
});

/** An Http for a stand-in on this machine, that records every address it called. */
function recordingHttp() {
  const calls: HttpRequest[] = [];
  return {
    calls,
    http: {
      async request(request: HttpRequest): Promise<HttpAnswer> {
        calls.push(request);
        try {
          const reply = await fetch(request.url, { method: request.method, headers: request.headers ?? {}, ...(request.bytes ? { body: Buffer.from(request.bytes) } : {}), ...(request.signal ? { signal: request.signal } : {}) });
          return { status: reply.status, headers: {}, body: Buffer.from(await reply.arrayBuffer()) };
        } catch (error) {
          // A cut connection after the request went out: it may have arrived.
          throw new HttpFailure(true, error instanceof Error ? error.message : String(error));
        }
      },
    },
  };
}

describe('the Threads connector, against a stand-in Threads', () => {
  let stand: ThreadsStandIn;
  let connector: Connector;
  let net: ReturnType<typeof recordingHttp>;
  let clock: number;
  const returnTo = 'https://app.builtiz.test/api/social-accounts/threads/return';
  const base = () => ({ http: net.http, resolveTxt: async () => [], now: () => new Date(clock) });
  const ctxOf = (connection: Connection): CallContext => ({ ...base(), account: connection.account, secrets: connection.secrets });
  async function connect(): Promise<Connection> {
    const page = await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const back = new URL(page.headers.get('location')!);
    // The browser drops Threads' `#_`; a code that kept it still works.
    return connector.finishConnect!({ code: `${back.searchParams.get('code')!}#_`, returnTo, codeVerifier: 'v' }, base());
  }
  async function send(connection: Connection, text: string) {
    const ctx = ctxOf(connection);
    const ready = await connector.prepare(ctx, { text }, undefined, connector.newPostKey());
    if ('kind' in ready) return { outcome: ready, key: undefined };
    const key = ready.postKey!;
    const waited = await connector.waitUntilReady!(ctx, ready.prepared, key, AbortSignal.timeout(10_000));
    if (waited) return { outcome: waited, key };
    return { outcome: await connector.publish(ctx, ready.prepared, key), key, prepared: ready.prepared };
  }

  beforeAll(async () => {
    stand = await startThreadsStandIn();
    stand.addPerson('17841400000000001', 'maya.builds', 'Maya Chen');
    stand.addPerson('17841400000000002', 'sam.ships', 'Sam Lee', { private: true });
  });
  beforeEach(() => {
    net = recordingHttp();
    clock = Date.now();
    stand.tokenAgeMs = 0;
    stand.debugTokenDown = false;
    stand.noGrantEnd = false;
    stand.nextRefresh = undefined;
    stand.statusDown = false;
    stand.publishableAfterMs = 0;
    stand.invalidDebug = false;
    stand.containerReadyMs = 0;
    stand.secondPublish = 'refuse';
    stand.signInAs('17841400000000001');
    connector = threadsConnector({ appId: stand.appId, appSecret: stand.appSecret, authUrl: stand.url, apiUrl: stand.url, publishAfterMs: 0 });
  });
  afterAll(() => stand.close());

  it('connects: the person\'s id as a string, their @name and picture, a 60-day token and the end of their permission', async () => {
    const connection = await connect();
    expect(connection.account).toEqual({ networkAccountId: '17841400000000001', handle: 'maya.builds', name: 'Maya Chen', serverUrl: '', avatarUrl: 'https://scontent.cdninstagram.example/17841400000000001.jpg' });
    expect(connection.signInEndsAt).toBeNull();
    expect(connection.secrets.userId).toBe('17841400000000001');
    expect(Number(connection.secrets.expiresAt) - clock).toBeGreaterThan(59 * DAY);
    expect(Number(connection.secrets.grantEndsAt) - clock).toBeGreaterThan(89 * DAY);
    // The short-lived token was exchanged: the stored one is the long one.
    expect(connection.secrets.accessToken).toMatch(/^TH/);
  });

  it('refuses a connect where the person unticked publishing, and a code used twice', async () => {
    stand.denyPublishingOnce();
    await expect(connect()).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    const page = await fetch(connector.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    await connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    const again = connector.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base());
    await expect(again).rejects.toBeInstanceOf(ConnectRefused);
    await expect(again).rejects.toMatchObject({ problem: 'took_too_long' });
  });

  it('a wrong app secret is Builtiz\'s problem, never the person being slow', async () => {
    const wrong = threadsConnector({ appId: stand.appId, appSecret: 'not-the-secret', authUrl: stand.url, apiUrl: stand.url });
    const page = await fetch(wrong.signInAddress!({ state: 'state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    await expect(wrong.finishConnect!({ code, returnTo, codeVerifier: 'v' }, base())).rejects.toMatchObject({ problem: 'network_unreachable' });
  });

  it('a key that looks like a container\'s but does not read as one is never taken as "nothing was made"', async () => {
    const ctx = ctxOf(await connect());
    await expect(connector.findPost(ctx, { postKey: '18000000000000001:', text: 'x', sentAfter: new Date() })).rejects.toThrow();
    expect(await connector.findPost(ctx, { postKey: connector.newPostKey(), text: 'x', sentAfter: new Date() })).toBe('absent');
  });

  it('the stand-in\'s refusal pages have a title and a language', async () => {
    const page = await (await fetch(`${stand.url}/oauth/authorize?client_id=nobody&redirect_uri=x`)).text();
    expect(page).toContain('<html lang="en">');
    expect(page).toMatch(/<title>[^<]+<\/title>/);
  });

  it('posts in two steps: a container, then its publish, with the container\'s id and its words\' mark as the key and the post\'s own address', async () => {
    const connection = await connect();
    const { outcome, key } = await send(connection, 'shipping day 😀');
    expect(outcome).toMatchObject({ kind: 'posted' });
    if (outcome.kind !== 'posted') return;
    expect(key).toMatch(/^\d+:[0-9a-f]{12}:[0-9a-f]{12}$/);
    expect(outcome.url).toMatch(/^https:\/\/www\.threads\.com\/@maya\.builds\/post\//);
    expect(stand.postsOf('17841400000000001', { containerId: key!.split(':')[0]! })).toBe(1);
    expect(stand.creates).toBeGreaterThan(0);
  });

  it('waits while Threads builds the container, then publishes', async () => {
    const connection = await connect();
    stand.containerReadyMs = 2_500;
    const reads = stand.statusReads;
    const { outcome } = await send(connection, 'a container that takes a moment');
    expect(outcome).toMatchObject({ kind: 'posted' });
    expect(stand.statusReads - reads).toBeGreaterThanOrEqual(2);
  });

  it('a container that fails is refused, and nothing is published', async () => {
    const connection = await connect();
    const before = stand.creates;
    stand.nextContainer('error');
    const { outcome } = await send(connection, 'this one breaks');
    expect(outcome).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(stand.creates).toBe(before);
  });

  it('refuses a post with more than 5 different links, or over 500, before calling Threads', async () => {
    const connection = await connect();
    const calls = net.calls.length;
    const links = Array.from({ length: 6 }, (_, i) => `https://site${i}.dev`).join(' ');
    expect((await send(connection, links)).outcome).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect((await send(connection, 'a'.repeat(497) + '😀')).outcome).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect(net.calls.length).toBe(calls);
  });

  it('publishes only once Threads\' wait after the container has passed, even when it reads FINISHED at once', async () => {
    // Real Threads, 29 Nov 2026: a text container read FINISHED in 114 ms, and a publish right then answered "The media
    // with id … cannot be found" (24, 4279009). Meta asks for about 30 seconds between the two.
    stand.publishableAfterMs = 400;
    const waiting = threadsConnector({ appId: stand.appId, appSecret: stand.appSecret, authUrl: stand.url, apiUrl: stand.url, publishAfterMs: 400 });
    const connection = await connect();
    const ctx = ctxOf(connection);
    const ready = await waiting.prepare(ctx, { text: 'after the wait' }, undefined, waiting.newPostKey());
    if ('kind' in ready) throw new Error('not prepared');
    const started = Date.now();
    expect(await waiting.waitUntilReady!(ctx, ready.prepared, ready.postKey!, AbortSignal.timeout(5_000))).toBeUndefined();
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(await waiting.publish(ctx, ready.prepared, ready.postKey!)).toMatchObject({ kind: 'posted' });
    expect(stand.postsOf('17841400000000001', { text: 'after the wait' })).toBe(1);
  });

  it('a publish Threads answers "cannot be found" (too soon) is not sent, never failed; the same container posts later', async () => {
    stand.publishableAfterMs = 400;
    const connection = await connect();
    const ctx = ctxOf(connection);
    const ready = await connector.prepare(ctx, { text: 'too soon' }, undefined, connector.newPostKey());
    if ('kind' in ready) throw new Error('not prepared');
    expect(await connector.waitUntilReady!(ctx, ready.prepared, ready.postKey!, AbortSignal.timeout(5_000))).toBeUndefined();
    expect(await connector.publish(ctx, ready.prepared, ready.postKey!)).toMatchObject({ kind: 'not_sent' });
    expect(stand.postsOf('17841400000000001', { text: 'too soon' })).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 450));
    const again = await connector.prepare(ctx, { text: 'too soon' }, undefined, ready.postKey);
    if ('kind' in again) throw new Error('not prepared');
    expect(again.postKey).toBe(ready.postKey);
    expect(await connector.publish(ctx, again.prepared, again.postKey!)).toMatchObject({ kind: 'posted' });
    expect(stand.postsOf('17841400000000001', { text: 'too soon' })).toBe(1);
  });

  it('uses the container of an earlier try again while it is good, never a second one', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await connector.prepare(ctx, { text: 'tried twice' }, undefined, connector.newPostKey());
    if ('kind' in first) throw new Error('not prepared');
    const containers = stand.containerCreates;
    const second = await connector.prepare(ctx, { text: 'tried twice' }, undefined, first.postKey);
    expect(second).toMatchObject({ postKey: first.postKey });
    expect(stand.containerCreates).toBe(containers);
    // A container that expired gets a new one.
    stand.containers.get(first.postKey!.split(':')[0]!)!.status = 'EXPIRED';
    const third = await connector.prepare(ctx, { text: 'tried twice' }, undefined, first.postKey);
    if ('kind' in third) throw new Error('not prepared');
    expect(third.postKey).not.toBe(first.postKey);
    expect(stand.containerCreates).toBe(containers + 1);
    // One already published is never sent again: the engine's check settles it.
    stand.containers.get(third.postKey!.split(':')[0]!)!.status = 'PUBLISHED';
    expect(await connector.prepare(ctx, { text: 'tried twice' }, undefined, third.postKey)).toMatchObject({ kind: 'unknown' });
  });

  it('reads a key written before the second mark (`<id>:<mark>`): a published container is never replaced, the same words reuse theirs', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await connector.prepare(ctx, { text: 'from before' }, undefined, connector.newPostKey());
    if ('kind' in first) throw new Error('not prepared');
    const [id, exact] = first.postKey!.split(':');
    const legacy = `${id}:${exact}`;
    const containers = stand.containerCreates;
    expect(await connector.prepare(ctx, { text: 'from before' }, undefined, legacy)).toMatchObject({ postKey: legacy });
    stand.containers.get(id!)!.status = 'PUBLISHED';
    expect(await connector.prepare(ctx, { text: 'from before, edited' }, undefined, legacy)).toMatchObject({ kind: 'unknown' });
    expect(stand.containerCreates).toBe(containers);
  });

  it('an edit of only line breaks or spaces still gets a container of its own: the layout is the person\'s', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await connector.prepare(ctx, { text: 'Line one\n\nLine two' }, undefined, connector.newPostKey());
    if ('kind' in first) throw new Error('not prepared');
    const containers = stand.containerCreates;
    const edited = await connector.prepare(ctx, { text: 'Line one Line two' }, undefined, first.postKey);
    if ('kind' in edited) throw new Error('not prepared');
    expect(edited.postKey).not.toBe(first.postKey);
    expect(stand.containerCreates).toBe(containers + 1);
  });

  it('a container made for words the person has since changed is never published: the new words get their own', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await connector.prepare(ctx, { text: 'the old words' }, undefined, connector.newPostKey());
    if ('kind' in first) throw new Error('not prepared');
    const containers = stand.containerCreates;
    const edited = await connector.prepare(ctx, { text: 'the new words' }, undefined, first.postKey);
    if ('kind' in edited) throw new Error('not prepared');
    expect(edited.postKey).not.toBe(first.postKey);
    expect(stand.containerCreates).toBe(containers + 1);
    expect(await connector.publish(ctx, edited.prepared, edited.postKey!)).toMatchObject({ kind: 'posted' });
    expect(stand.postsOf('17841400000000001', { text: 'the new words' })).toBe(1);
    expect(stand.postsOf('17841400000000001', { text: 'the old words' })).toBe(0);
    // The same words again use their container, as before.
    stand.containers.get(edited.postKey!.split(':')[0]!)!.status = 'FINISHED';
    expect(await connector.prepare(ctx, { text: 'the new words' }, undefined, edited.postKey)).toMatchObject({ postKey: edited.postKey });
  });

  it('a lost reply is settled by the container: published, it finds the post by its words; not published, absent', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    stand.next('lost_reply');
    const { outcome, key } = await send(connection, 'the reply was lost');
    expect(outcome).toMatchObject({ kind: 'unknown' });
    const found = await connector.findPost(ctx, { postKey: key!, text: 'the reply was lost', sentAfter });
    expect(found).toMatchObject({ externalId: stand.posts.at(-1)!.id, url: stand.posts.at(-1)!.permalink });
    stand.next('error_unsent');
    const unsent = await send(connection, 'nothing went out');
    expect(unsent.outcome).toMatchObject({ kind: 'unknown' });
    expect(await connector.findPost(ctx, { postKey: unsent.key!, text: 'nothing went out', sentAfter })).toBe('absent');
    // Builtiz's own key: no container was ever made under it.
    expect(await connector.findPost(ctx, { postKey: connector.newPostKey(), text: 'x', sentAfter })).toBe('absent');
  });

  it('a container Threads no longer has, or an answer that says nothing, is tried again later, never called absent', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const sentAfter = new Date(Date.now() - 1_000);
    // Subcode 33: no such object. Gone, so Threads cannot say whether it was published.
    await expect(connector.findPost(ctx, { postKey: '99999999999', text: 'x', sentAfter })).rejects.toThrow(/no longer at Threads/);
    // A bare 100 ("invalid parameter") says nothing about the container.
    const bare = { ...ctx, http: { request: async (): Promise<HttpAnswer> => answer(400, { error: { message: 'Invalid parameter', type: 'OAuthException', code: 100 } }) } };
    await expect(connector.findPost(bare, { postKey: '18000000000000001', text: 'x', sentAfter })).rejects.toThrow();
    expect(await connector.prepare(bare, { text: 'x' }, undefined, '18000000000000001')).toMatchObject({ kind: 'not_sent' });
    // A container that is gone gets a new one on the next try.
    const fresh = await connector.prepare(ctx, { text: 'after a gone container' }, undefined, '99999999999');
    expect(fresh).toMatchObject({ postKey: expect.stringMatching(/^\d+:[0-9a-f]{12}:[0-9a-f]{12}$/) });
    expect(fresh).not.toMatchObject({ postKey: '99999999999' });
  });

  it('a published container whose post is not listed yet is tried again later, never called absent', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const { key } = await send(connection, 'listed late');
    stand.posts.splice(stand.posts.findIndex((post) => post.containerId === key), 1);
    await expect(connector.findPost(ctx, { postKey: key!, text: 'listed late', sentAfter: new Date(Date.now() - 1_000) })).rejects.toThrow(/not in the list/);
  });

  it('a second publish of one container that Threads refuses is unclear, never failed', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const first = await send(connection, 'published once');
    expect(first.outcome).toMatchObject({ kind: 'posted' });
    expect(await connector.publish(ctx, first.prepared!, first.key!)).toMatchObject({ kind: 'unknown' });
    expect(stand.postsOf('17841400000000001', { text: 'published once' })).toBe(1);
  });

  it('a sign-in Threads refuses at the container step is answered by the publish, without calling Threads', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    stand.nextContainer('revoked');
    const ready = await connector.prepare(ctx, { text: 'refused early' }, undefined, connector.newPostKey());
    if ('kind' in ready) throw new Error('the refusal should travel to the publish');
    expect(await connector.waitUntilReady!(ctx, ready.prepared, 'key', AbortSignal.timeout(1_000))).toBeUndefined();
    const creates = stand.creates;
    expect(await connector.publish(ctx, ready.prepared, 'key')).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(stand.creates).toBe(creates);
    // Renewed in between: the post is simply tried again, and builds its container then.
    expect(await connector.publish({ ...ctx, secrets: { ...ctx.secrets, accessToken: 'THrenewed' } }, ready.prepared, 'key')).toMatchObject({ kind: 'not_sent' });
  });

  it('renews quietly: never a token under a day old, a run-out one ends the sign-in', async () => {
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    expect(connector.needsRefresh(connection.secrets, new Date(clock))).toBe(false);
    expect(connector.needsRefresh(connection.secrets, new Date(clock + 52 * DAY))).toBe(true);
    const refreshes = stand.refreshes;
    const answer = renewalOf(await connector.refresh(connection.account, connection.secrets, base()));
    const renewed = answer.secrets;
    expect(stand.refreshes).toBe(refreshes + 1);
    expect(renewed.accessToken).not.toBe(connection.secrets.accessToken);
    expect(Number(renewed.expiresAt) - clock).toBeGreaterThan(59 * DAY);
    // A public profile: the renewal moved the permission's end, so the sign-in has no end to remind of.
    expect(answer.signInEndsAt).toBeNull();
    // The new token is minutes old: asked again, it is kept as it is, Threads is not called, and the date is left alone.
    expect(await connector.refresh(connection.account, renewed, base())).toBe(renewed);
    expect(stand.refreshes).toBe(refreshes + 1);
    // A token past its 60 days cannot be renewed.
    await expect(connector.refresh(connection.account, { ...renewed, expiresAt: String(clock - 1) }, base())).rejects.toBeInstanceOf(SignInEnded);
    // A token Threads no longer knows: the person reconnects.
    await expect(connector.refresh(connection.account, { ...renewed, issuedAt: String(clock - 2 * DAY), accessToken: 'THunknown' }, base())).rejects.toBeInstanceOf(SignInEnded);
  });

  it('a private profile\'s permission ends 90 days after the person allowed it, even when its token was renewed', async () => {
    stand.signInAs('17841400000000002');
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    const answer = renewalOf(await connector.refresh(connection.account, connection.secrets, base()));
    const renewed = answer.secrets;
    // The renewal did not move the permission's end (a public profile's moves 90 days on): that end is the
    // sign-in's, so the person is reminded a week before, as on LinkedIn.
    expect(Number(renewed.grantEndsAt)).toBe(Number(connection.secrets.grantEndsAt));
    expect(answer.signInEndsAt).toEqual(new Date(Number(connection.secrets.grantEndsAt)));
    clock = Number(renewed.grantEndsAt) + 1;
    await expect(connector.refresh(connection.account, { ...renewed, issuedAt: String(clock - 2 * DAY) }, base())).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  });

  it('an end Builtiz stored is never enough to end the sign-in: Threads is asked first', async () => {
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    // A public profile whose stored end passed, because two reads of its facts failed: Threads renews it and moves it on.
    const stale = { ...connection.secrets, grantEndsAt: String(clock - 1_000) };
    const answer = renewalOf(await connector.refresh(connection.account, stale, base()));
    expect(answer.signInEndsAt).toBeNull();
    expect(Number(answer.secrets.grantEndsAt)).toBeGreaterThan(clock + 89 * DAY);
    // Facts unreadable once more: the renewed token is kept and the date left alone, never ended on the stored date.
    stand.debugTokenDown = true;
    const kept = renewalOf(await connector.refresh(connection.account, { ...stale, issuedAt: String(clock - 2 * DAY) }, base()));
    expect(kept.signInEndsAt).toBeUndefined();
    expect(kept.secrets.accessToken).not.toBe(connection.secrets.accessToken);
    expect(kept.secrets.grantEndsAt).toBe(stale.grantEndsAt);
  });

  it('a renewal put off by Threads (a limit, a server error, no answer) is "renew later"; any other refusal is not', async () => {
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    // Said as "renew later": the token Builtiz has still works until its own end, so a post goes with it.
    for (const [status, code] of [[400, 4], [429, 17], [500, 2], [503, 1]] as const) {
      stand.nextRefresh = { status, code };
      await expect(connector.refresh(connection.account, connection.secrets, base()), `${status} ${code}`).rejects.toBeInstanceOf(RenewalDeferred);
    }
    // A refusal that is neither a limit, a server error nor the sign-in's end: stops the post, to be tried again.
    stand.nextRefresh = { status: 400, code: 100 };
    const other = connector.refresh(connection.account, connection.secrets, base());
    await expect(other).rejects.toThrow();
    await expect(other).rejects.not.toBeInstanceOf(RenewalDeferred);
    await expect(other).rejects.not.toBeInstanceOf(SignInEnded);
    // No answer at all (a timeout): renew later too.
    const silent = { ...base(), http: { request: async () => { throw new HttpFailure(false, 'timed out'); } } };
    await expect(connector.refresh(connection.account, connection.secrets, silent)).rejects.toBeInstanceOf(RenewalDeferred);
    // A call Builtiz's own client refused to make (its setup) is not Threads asking to wait.
    const refused = { ...base(), http: { request: async () => { throw new HttpFailure(false, 'only https addresses are called'); } } };
    await expect(connector.refresh(connection.account, connection.secrets, refused)).rejects.not.toBeInstanceOf(RenewalDeferred);
  });

  it('a renewal whose facts do not read cleanly leaves the end date as it was', async () => {
    stand.signInAs('17841400000000002');
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    stand.invalidDebug = true;
    expect(renewalOf(await connector.refresh(connection.account, connection.secrets, base())).signInEndsAt).toBeUndefined();
  });

  it('a renewal whose facts name no end, where one was known, has no end', async () => {
    stand.signInAs('17841400000000002');
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    stand.noGrantEnd = true;
    expect(renewalOf(await connector.refresh(connection.account, connection.secrets, base())).signInEndsAt).toBeNull();
  });

  it('a renewal whose permission facts could not be read leaves the end date as it was', async () => {
    stand.signInAs('17841400000000002');
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    stand.debugTokenDown = true;
    const answer = await connector.refresh(connection.account, connection.secrets, base());
    // Bare secrets: neither "no end" nor a date, since Builtiz cannot tell whether the end moved.
    expect(renewalOf(answer).signInEndsAt).toBeUndefined();
    expect(renewalOf(answer).secrets.grantEndsAt).toBe(connection.secrets.grantEndsAt);
    expect(renewalOf(answer).secrets.accessToken).not.toBe(connection.secrets.accessToken);
  });

  it('a renewal with no earlier permission end to compare leaves the end date as it was', async () => {
    stand.signInAs('17841400000000002');
    stand.tokenAgeMs = 2 * DAY;
    clock = Date.now() - 2 * DAY;
    const connection = await connect();
    clock = Date.now();
    const { grantEndsAt: _unknown, ...withoutEnd } = connection.secrets;
    const answer = renewalOf(await connector.refresh(connection.account, withoutEnd, base()));
    expect(answer.signInEndsAt).toBeUndefined();
    // Kept for the next renewal to compare with.
    expect(Number(answer.secrets.grantEndsAt)).toBeGreaterThan(clock);
  });

  it('a published container whose post is still not listed 10 minutes on is taken as posted, with the profile', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const { key } = await send(connection, 'never listed');
    // As if Threads did not list it (deleted by hand, or its words changed there).
    stand.posts.splice(stand.posts.findIndex((post) => post.text === 'never listed'), 1);
    await expect(connector.findPost(ctx, { postKey: key!, text: 'never listed', sentAfter: new Date(Date.now() - 60_000) })).rejects.toThrow(/not in the list/);
    expect(await connector.findPost(ctx, { postKey: key!, text: 'never listed', sentAfter: new Date(Date.now() - 11 * 60_000) })).toMatchObject({ url: 'https://www.threads.com/@maya.builds' });
  });

  it('a published container whose words were changed afterwards is found under its own words, with its address', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const { key } = await send(connection, 'the words that went out');
    const found = await connector.findPost(ctx, { postKey: key!, text: 'the words after an edit', sentAfter: new Date(Date.now() - 60_000) });
    expect(found).toMatchObject({ text: 'the words that went out', url: expect.stringContaining('/post/') });
  });

  it('finds the earlier words though Threads kept them a little differently (a trailing line, a spacing)', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const { key } = await send(connection, 'sent  with spaces\n');
    stand.posts.find((post) => post.text === 'sent  with spaces\n')!.text = 'sent with spaces';
    expect(await connector.findPost(ctx, { postKey: key!, text: 'after an edit', sentAfter: new Date(Date.now() - 60_000) })).toMatchObject({ text: 'sent with spaces' });
  });

  it('waits 10 minutes from the last send, not from the post\'s time, before the profile stands in', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const { key } = await send(connection, 'sent late');
    stand.posts.splice(stand.posts.findIndex((post) => post.text === 'sent late'), 1);
    // Due an hour ago, sent a minute ago (after a limit): still waiting for the list.
    await expect(connector.findPost(ctx, { postKey: key!, text: 'sent late', sentAfter: new Date(Date.now() - 3_600_000), triedAt: new Date(Date.now() - 60_000) })).rejects.toThrow(/not in the list/);
  });

  it('a limit at the publish is a limit only when the container reads as not published; published or unreadable, it is unclear (audit, 13 Dec)', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const prepare = async (text: string) => {
      const ready = await connector.prepare(ctx, { text }, undefined, connector.newPostKey());
      if ('kind' in ready) throw new Error('not prepared');
      return ready;
    };
    // Threads stored the post and still answered a limit: never "limited", which would put the post back as unsent.
    const stored = await prepare('stored, then a limit');
    stand.next('stored_limited');
    expect(await connector.publish(ctx, stored.prepared, stored.postKey!)).toMatchObject({ kind: 'unknown' });
    expect(stand.postsOf('17841400000000001', { text: 'stored, then a limit' })).toBe(1);
    // A limit that stored nothing, and the container says so: a limit, tried again later.
    const waiting = await prepare('a limit, nothing stored');
    stand.next('limited');
    expect(await connector.publish(ctx, waiting.prepared, waiting.postKey!)).toMatchObject({ kind: 'limited' });
    expect(stand.postsOf('17841400000000001', { text: 'a limit, nothing stored' })).toBe(0);
    // The container cannot be read after the limit: Threads did not say, so it is unclear.
    const unread = await prepare('a limit, then unreadable');
    stand.next('limited');
    stand.statusDown = true;
    try {
      expect(await connector.publish(ctx, unread.prepared, unread.postKey!)).toMatchObject({ kind: 'unknown' });
    } finally {
      stand.statusDown = false;
    }
    // The read is answered with a limit too: still not Threads saying "not published", so unclear.
    const both = await prepare('a limit, and the read limited too');
    stand.next('limited');
    stand.statusLimited = true;
    try {
      expect(await connector.publish(ctx, both.prepared, both.postKey!)).toMatchObject({ kind: 'unknown' });
    } finally {
      stand.statusLimited = false;
    }
  });

  it('a publish answered "not ready" or with a refused sign-in is read too: a published container is unclear, never unsent (review, 13 Dec)', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const prepare = async (text: string) => {
      const ready = await connector.prepare(ctx, { text }, undefined, connector.newPostKey());
      if ('kind' in ready) throw new Error('not prepared');
      return ready;
    };
    // Threads stored the post and still answered as if it had not: never "not sent" or "sign in again", which
    // leave the post as unsent, where Move to drafts and Schedule again would send it a second time.
    for (const step of ['stored_unready', 'stored_expired', 'stored_takedown'] as const) {
      const stored = await prepare(`stored, then ${step}`);
      stand.next(step);
      expect(await connector.publish(ctx, stored.prepared, stored.postKey!), step).toMatchObject({ kind: 'unknown' });
      expect(stand.postsOf('17841400000000001', { text: `stored, then ${step}` })).toBe(1);
    }
    // Nothing stored, and the container says so: the answer stands, so a run-out token still waits for its renewal.
    const expired = await prepare('a run-out token, nothing stored');
    stand.next('expired');
    expect(await connector.publish(ctx, expired.prepared, expired.postKey!)).toMatchObject({ kind: 'auth', expired: true });
    // "Not ready", and the container cannot be read: Threads did not say, so it is unclear.
    const unread = await prepare('not ready, then unreadable');
    stand.next('stored_unready');
    stand.statusDown = true;
    try {
      expect(await connector.publish(ctx, unread.prepared, unread.postKey!)).toMatchObject({ kind: 'unknown' });
    } finally {
      stand.statusDown = false;
    }
    // A sign-in Threads ended refuses the read too: that is the same answer twice, so it stays a refused sign-in and
    // the post waits for the person to reconnect.
    const ended = await prepare('the sign-in ended');
    stand.next('revoked');
    expect(await connector.publish(ctx, ended.prepared, ended.postKey!)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(stand.postsOf('17841400000000001', { text: 'the sign-in ended' })).toBe(0);
  });

  it('a refused publish whose container cannot be read again is unclear, never failed', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const ready = await connector.prepare(ctx, { text: 'refused, then unreadable' }, undefined, connector.newPostKey());
    if ('kind' in ready) throw new Error('not prepared');
    stand.next('refused');
    stand.statusDown = true;
    expect(await connector.publish(ctx, ready.prepared, ready.postKey!)).toMatchObject({ kind: 'unknown' });
  });

  it('never puts a token, the app secret or a token Threads echoes into a detail', async () => {
    const connection = await connect();
    const ctx = ctxOf(connection);
    const echoed = { status: 400, headers: {}, body: Buffer.from(JSON.stringify({ error: { code: 190, message: `Malformed access token ${connection.secrets.accessToken}; app token TH|${stand.appId}|${stand.appSecret}; secret 0123456789abcdef0123456789abcdef` } })) } as unknown as HttpAnswer;
    const words = JSON.stringify(classifyThreadsAnswer(echoed, 'publish', new Date()));
    expect(words).not.toContain(connection.secrets.accessToken);
    expect(words).not.toContain(stand.appSecret);
    expect(words).not.toContain('0123456789abcdef0123456789abcdef');
    // Meta's own names for an error stay, for support.
    const named = { status: 400, headers: {}, body: Buffer.from(JSON.stringify({ error: { code: 100, message: 'THREADS_API__LINK_LIMIT_EXCEEDED' } })) } as unknown as HttpAnswer;
    expect(classifyThreadsAnswer(named, 'container', new Date()).detail).toContain('THREADS_API__LINK_LIMIT_EXCEEDED');
    void ctx;
  });

  it('never puts a token or the app secret where a log line could show it', async () => {
    const connection = await connect();
    stand.next('revoked');
    const { outcome } = await send(connection, 'refused');
    const words = JSON.stringify(outcome);
    expect(words).not.toContain(connection.secrets.accessToken);
    expect(words).not.toContain(stand.appSecret);
    expect(words).not.toContain('http');
    // The token travels in the form of a post, not its address.
    for (const call of net.calls.filter((c) => c.method === 'POST')) expect(new URL(call.url).searchParams.has('access_token')).toBe(false);
  });
});
