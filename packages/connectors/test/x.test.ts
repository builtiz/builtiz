import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { classifyXCreate, classifyXUpload, connectors, HttpFailure, matchesXText, countText, overLimit, RULES, SignInEnded, X_DEFAULTS, X_FIRST_WEEK, xLinks, xScheduleCheck, xWeightedLength, type Http, type HttpAnswer } from '../src/index.js';
import { startXStandIn } from '../src/testing/index.js';

/**
 * X's count, written by hand from X's published rules (docs.x.com "Counting characters" and twitter-text's
 * config v3, read 25 Nov 2026): 280, most scripts 1, everything else 2, an emoji 2, any link 23, after NFC.
 */
describe("X's weighted count", () => {
  it('counts Latin, Cyrillic, Arabic and Devanagari 1 a character, and 280 fits', () => {
    expect(xWeightedLength('hello')).toBe(5);
    expect(xWeightedLength('привет')).toBe(6);
    expect(xWeightedLength('مرحبا')).toBe(5);
    expect(xWeightedLength('नमस्ते')).toBe(6);
    expect(RULES.x.text.max).toBe(280);
    expect(overLimit('x', 'a'.repeat(280))).toBe(0);
    expect(overLimit('x', 'a'.repeat(281))).toBe(1);
    expect(countText('x', 'hello')).toBe(5);
  });

  it('counts Chinese, Japanese and Korean 2 a character: 140 of them fill a post', () => {
    expect(xWeightedLength('こんにちは')).toBe(10);
    expect(xWeightedLength('你好')).toBe(4);
    expect(xWeightedLength('안녕')).toBe(4);
    expect(overLimit('x', '你'.repeat(140))).toBe(0);
    expect(overLimit('x', '你'.repeat(141))).toBe(2);
  });

  it('counts any emoji 2, however many code points it joins', () => {
    expect(xWeightedLength('😀')).toBe(2);
    expect(xWeightedLength('👨‍👩‍👧‍👦')).toBe(2);
    expect(xWeightedLength('👍🏽')).toBe(2);
    expect(xWeightedLength('🇫🇷')).toBe(2);
    expect(xWeightedLength('1️⃣')).toBe(2);
    expect(xWeightedLength('❤️')).toBe(2);
    expect(xWeightedLength('Ship it 🚀')).toBe(10);
  });

  it('counts the typographic marks X weighs 1 as 1, and the rest 2', () => {
    // Em dash and curly quotes are in X's 8208–8223 range; the ellipsis is not.
    expect(xWeightedLength('—')).toBe(1);
    expect(xWeightedLength('“quoted”')).toBe(8);
    expect(xWeightedLength('…')).toBe(2);
    expect(xWeightedLength('′')).toBe(1);
  });

  it('counts after NFC: a letter and its accent typed apart count as one', () => {
    expect(xWeightedLength('é')).toBe(1);
    expect(xWeightedLength('café')).toBe(4);
  });

  it('counts any link 23, long or short, with or without https', () => {
    expect(xWeightedLength('https://example.com/a/very/long/path/that/goes/on?query=1&more=2')).toBe(23);
    expect(xWeightedLength('https://x.co')).toBe(23);
    expect(xWeightedLength('see example.com')).toBe(27);
    expect(xWeightedLength('Read https://builtiz.com.')).toBe(29);
    expect(xWeightedLength('two: builtiz.dev and http://a.io/x')).toBe(5 + 23 + 5 + 23);
    expect(xWeightedLength('www.builtiz.com/pricing')).toBe(23);
    expect(xWeightedLength('docs.x.ai')).toBe(23);
  });

  it('leaves words that only look like links: no known ending, an email, a mention', () => {
    expect(xWeightedLength('node.js')).toBe(7);
    expect(xWeightedLength('e.g. this')).toBe(9);
    expect(xWeightedLength('v1.2.3')).toBe(6);
    expect(xWeightedLength('@builtiz #ship')).toBe(14);
    expect(xLinks('mail me at maya@example.com')).toEqual([]);
  });

  it('says where its links are, in order, for the editor never to cut one', () => {
    expect(xWeightedLength.links!('see example.com, then https://builtiz.dev/x.')).toEqual([
      { start: 4, end: 15 },
      { start: 22, end: 43 },
    ]);
  });

  it('finds the links a post holds, the same way it counts them (for the allowance)', () => {
    expect(xLinks('no link here')).toEqual([]);
    expect(xLinks('see example.com, then https://builtiz.dev/x.')).toEqual(['example.com', 'https://builtiz.dev/x']);
    expect(xLinks('(https://builtiz.com)')).toEqual(['https://builtiz.com']);
  });

  it('never counts fewer than the characters a person sees, outside links', () => {
    for (const text of ['hello world', 'こんにちは', '👨‍👩‍👧‍👦 and 🇫🇷', 'نص عربي', 'Ünïcödé —']) {
      expect(xWeightedLength(text)).toBeGreaterThanOrEqual(countText('bluesky', text));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The connector
// ---------------------------------------------------------------------------------------------------------------

const answer = (status: number, json: unknown = {}, headers: Record<string, string> = {}): HttpAnswer => ({ status, headers, body: Buffer.from(JSON.stringify(json)) });
const now = new Date('2026-11-25T15:30:00Z');

/** A plain HTTP client for the stand-in: the API's guarded one lives in apps/api. */
const fetchHttp: Http = {
  async request(request) {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { ...(request.json !== undefined ? { 'content-type': 'application/json' } : {}), ...request.headers },
      ...(request.json !== undefined ? { body: JSON.stringify(request.json) } : request.bytes ? { body: Buffer.from(request.bytes).toString('utf8') } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(request.timeoutMs),
    });
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => void (headers[name] = value));
    return { status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) };
  },
};

describe("X's links, as twitter-text's conformance file finds them", () => {
  // Cases from twitter-text's conformance/extract.yml and validate.yml (Apache-2.0), the rules X's own count follows.
  // The whole file was run on 28 Nov 2026: 90 of 91 link cases, 22 of 22 weighted counts and every ending agree.
  it.each([
    ['詳細はhttps://example.com/fooをご覧ください', ['https://example.com/foo']],
    ['これは日本語です。example.com/path/index.html中国語example.com/path한국', ['example.com/path/index.html', 'example.com/path']],
    ['twitter.jp日本語it.so中国語foo.jp it.so foo.jp', ['twitter.jp', 'it.so', 'foo.jp', 'it.so', 'foo.jp']],
    ['fixed in main.rs and on bit.ly', ['main.rs', 'bit.ly']],
    ['Email me at name.al-lastname@foo.com or name.al+lastname@foo.com', []],
    ['Find my page at name.al-lastname.com', ['name.al-lastname.com']],
    ['#test.com @test.com #http://test.com @http://test.com #t.co/abcde @t.co/abcde', []],
    ['$http://twitter.com $twitter.com $t.co $TVI.CA', []],
    ["I really like http://t.co/pbY2NfTZ's website", ['http://t.co/pbY2NfTZ']],
    ['Check this site out http://t.co/FNkPfmii- it is great', ['http://t.co/FNkPfmii']],
    ['text http://domain.com-that-you-should-have-put-a-space-after', []],
    ['test http://twitter_underscore.com http://-twitter.com http://twitter-.com', []],
    ['test ELPAÍS.com', ['ELPAÍS.com']],
    ['https://twitter.한국 and https://twitter.भारत', ['https://twitter.한국', 'https://twitter.भारत']],
    ['john.doe.jp@mail.com', []],
    // X's own list of endings, decided 28 Nov 2026: a rarer ending without https:// is a link, as on X.
    ['ask acme.consulting or my.photography', ['acme.consulting', 'my.photography']],
    ['example.comてすとですtwitter.みんなです', ['example.com', 'twitter.みんな']],
    ['see https://en.wikipedia.org/wiki/X_(company).', ['https://en.wikipedia.org/wiki/X_(company)']],
  ])('%s', (text, links) => {
    expect(xLinks(text)).toEqual(links);
  });

  it('counts a host too long to be one as its characters', () => {
    const text = `Do not allow by virtue of long labels: http://${'あいうえおかきくけこ'.repeat(6)}あいう.com`;
    expect(xLinks(text)).toEqual([]);
  });

  it('counts each link 23 where it stands, even when an email holds the same domain first', () => {
    expect(xWeightedLength('maya@example.com example.com')).toBe('maya@example.com '.length + 23);
  });
});

describe("what each of X's answers to a create means", () => {
  const sent = (status: number, json: unknown = {}, headers: Record<string, string> = {}) => classifyXCreate(answer(status, json, headers), now, 'maya');

  it('201 is posted, with the address under the account name; 201 without an id is unknown', () => {
    expect(sent(201, { data: { id: '1860000000000000001', text: 'hi' } })).toEqual({ kind: 'posted', externalId: '1860000000000000001', url: 'https://x.com/maya/status/1860000000000000001' });
    expect(classifyXCreate(answer(201, { data: { id: '5' } }), now)).toMatchObject({ url: 'https://x.com/i/web/status/5' });
    expect(sent(201, {}).kind).toBe('unknown');
  });

  it("402 (no credit, or the spending limit) is Builtiz's own: held, never the person's", () => {
    expect(sent(402, { title: 'CreditsDepleted', detail: 'no credits', type: '' })).toMatchObject({ kind: 'held_by_builtiz', retryAt: new Date(now.getTime() + 3_600_000) });
  });

  it("429 waits until X's reset time; the app's own cap is held", () => {
    const reset = Math.floor(now.getTime() / 1000) + 600;
    expect(sent(429, { type: 'https://api.x.com/2/problems/rate-limit-exceeded' }, { 'x-rate-limit-reset': String(reset) })).toMatchObject({ kind: 'limited', retryAt: new Date(reset * 1000 + 1000) });
    expect(sent(429, {})).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 15 * 60_000) });
    expect(sent(429, { title: 'UsageCapExceeded', type: 'https://api.x.com/2/problems/usage-capped' }).kind).toBe('held_by_builtiz');
  });

  it('401 renews the sign-in once; a suspended account cannot post', () => {
    expect(sent(401, { title: 'Unauthorized' })).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
    expect(sent(403, { detail: 'Your account is suspended and is not permitted to access this feature.' })).toMatchObject({ kind: 'auth', expired: false, problem: 'account_cannot_post' });
  });

  it('a duplicate is looked for, never refused outright: it may be an earlier try of ours', () => {
    expect(sent(403, { detail: 'You are not allowed to create a Tweet with duplicate content.' })).toMatchObject({ kind: 'unknown', alreadyThere: { lookBackMs: 86_400_000 } });
  });

  it("anti-spam waits an hour; an @mention is refused; any other 403 is refused and never the account's sign-in", () => {
    expect(sent(403, { detail: 'You are not permitted to perform this action.' })).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 3_600_000) });
    expect(sent(403, { detail: 'Creating posts with @mentions is not allowed for your access package.' })).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(sent(403, { detail: 'Something new' })).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(sent(403, { type: 'https://api.x.com/2/problems/client-forbidden' }).kind).toBe('held_by_builtiz');
  });

  it('a server error or a timeout may come after the write: unknown; a 400 or 404 is refused', () => {
    for (const status of [500, 502, 503, 504, 408, 409]) expect(sent(status).kind).toBe('unknown');
    for (const status of [400, 404, 422]) expect(sent(status)).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });

  it("never shows X's own words: they go in `detail` only", () => {
    expect(sent(400, { title: 'Invalid Request', detail: 'One or more parameters to your request was invalid.' })).toMatchObject({ detail: 'answered 400 Invalid Request One or more parameters to your request was invalid.' });
  });
});

describe("what each of X's answers to an image's upload or alt text means: nothing was posted", () => {
  const up = (status: number, json: unknown = {}, headers: Record<string, string> = {}) => classifyXUpload(answer(status, json, headers), now, 2);
  it('names the image, renews a pass that ended, waits on a limit, and refuses a file X will not take', () => {
    expect(up(401)).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
    expect(up(429, {}, { 'x-rate-limit-reset': String(now.getTime() / 1000 + 60) })).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 61_000) });
    for (const status of [400, 413, 415, 422]) expect(up(status, { detail: 'too big' })).toMatchObject({ kind: 'rejected', problem: 'refused', detail: `image 2: answered ${status} too big` });
    expect(up(503)).toMatchObject({ kind: 'not_sent' });
  });

  it("Builtiz's app out of credit, capped or without access is Builtiz's, never each person's sign-in", () => {
    expect(up(402)).toMatchObject({ kind: 'held_by_builtiz' });
    expect(up(429, { title: 'UsageCapExceeded', type: 'https://api.twitter.com/2/problems/usage-capped' })).toMatchObject({ kind: 'held_by_builtiz' });
    expect(up(403, { type: 'https://api.twitter.com/2/problems/client-forbidden' })).toMatchObject({ kind: 'held_by_builtiz' });
    expect(up(403, { detail: 'This account is suspended.' })).toMatchObject({ kind: 'auth', expired: false, problem: 'account_cannot_post' });
    // X's anti-spam pause, as at the create: a wait.
    expect(up(403, { detail: 'You are not permitted to perform this action.' })).toMatchObject({ kind: 'limited' });
    // Any other 403 is refused as it is: it never asks every person to reconnect.
    expect(up(403, { detail: 'Forbidden' })).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });
});

describe('a send that never reached X, and one whose answer was lost', () => {
  const connector = connectors({ x: { clientId: 'cid', clientSecret: 'secret' } }).x;
  const account = { networkAccountId: '42', handle: 'maya', name: 'Maya', serverUrl: '' };
  const send = (failure: Error) =>
    connector.publish({ http: { request: async () => Promise.reject(failure) }, resolveTxt: async () => [], now: () => now, account, secrets: { accessToken: 'a' } }, { post: { text: 'hi' } }, 'k');

  it('a connection refused before anything left is not sent: tried again safely', async () => {
    expect(await send(new HttpFailure(false, 'connect ECONNREFUSED'))).toMatchObject({ kind: 'not_sent' });
  });

  it('a timeout or a cut connection after sending is unknown: looked for, never sent again', async () => {
    expect(await send(new HttpFailure(true, 'the answer took longer than 20 s'))).toMatchObject({ kind: 'unknown' });
    expect(await send(new Error('socket hang up'))).toMatchObject({ kind: 'unknown' });
  });
});

describe('X sign-in', () => {
  const connector = connectors({ x: { clientId: 'cid', clientSecret: 'secret' } }).x;
  const ctx = (respond: (url: string) => HttpAnswer) => ({ http: { request: async ({ url }: { url: string }) => respond(url) }, resolveTxt: async () => [], now: () => now });

  it("sends the person to X's page with its five scopes and a PKCE challenge", () => {
    const address = new URL(connector.signInAddress!({ state: 's'.repeat(43), returnTo: 'http://127.0.0.1:3551/api/social-accounts/x/return', codeChallenge: 'challenge' }));
    expect(address.origin + address.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(Object.fromEntries(address.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'cid',
      redirect_uri: 'http://127.0.0.1:3551/api/social-accounts/x/return',
      scope: 'tweet.read tweet.write users.read offline.access media.write',
      state: 's'.repeat(43),
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    });
    expect(RULES.x).toMatchObject({ signIn: 'network-page', renewal: 'builtiz', check: 'words', onePerPost: true, checksBeforeSchedule: true });
  });

  it('refuses a sign-in whose answer names no scopes, or lacks posting', async () => {
    const answers = (token: unknown) => ctx((url) => (url.includes('/oauth2/token') ? answer(200, token) : answer(200, { data: { id: '1', username: 'maya' } })));
    const finish = (token: unknown) => connector.finishConnect!({ code: 'c', returnTo: 'http://127.0.0.1:3551/r', codeVerifier: 'v' }, answers(token));
    await expect(finish({ access_token: 'a', refresh_token: 'r', expires_in: 7200 })).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    await expect(finish({ access_token: 'a', refresh_token: 'r', expires_in: 7200, scope: 'tweet.read users.read offline.access' })).rejects.toMatchObject({ problem: 'posting_not_allowed' });
    await expect(finish({ access_token: 'a', refresh_token: 'r', expires_in: 7200, scope: 'tweet.read tweet.write users.read offline.access' })).resolves.toMatchObject({ account: { networkAccountId: '1', handle: 'maya' } });
  });

  it('says why a connect failed in words true for X: a limit, a blocked account, a code that ran out', async () => {
    const finish = (respond: (url: string) => HttpAnswer) => connector.finishConnect!({ code: 'c', returnTo: 'http://127.0.0.1:3551/r', codeVerifier: 'v' }, ctx(respond));
    const token = answer(200, { access_token: 'a', refresh_token: 'r', expires_in: 7200, scope: 'tweet.read tweet.write users.read offline.access media.write' });
    await expect(finish(() => answer(429, {}))).rejects.toMatchObject({ problem: 'limited' });
    await expect(finish(() => answer(400, { error: 'invalid_request' }))).rejects.toMatchObject({ problem: 'took_too_long' });
    await expect(finish((url) => (url.includes('/oauth2/token') ? token : answer(403, { title: 'Forbidden', detail: 'Your account is suspended' })))).rejects.toMatchObject({ problem: 'account_cannot_post' });
    await expect(finish((url) => (url.includes('/oauth2/token') ? token : answer(401, { title: 'Unauthorized' })))).rejects.toMatchObject({ problem: 'network_unreachable' });
    await expect(finish((url) => (url.includes('/oauth2/token') ? token : answer(403, { errors: [{ code: 64, message: 'Your account is suspended and is not permitted to access this feature.' }] })))).rejects.toMatchObject({ problem: 'account_cannot_post' });
    await expect(finish((url) => (url.includes('/oauth2/token') ? token : answer(403, { title: 'Forbidden', detail: 'This app has been suspended' })))).rejects.toMatchObject({ problem: 'network_unreachable' });
    // A 403 about Builtiz's own app is never the person's account.
    await expect(finish((url) => (url.includes('/oauth2/token') ? token : answer(403, { title: 'Client Forbidden', reason: 'client-not-enrolled' })))).rejects.toMatchObject({ problem: 'network_unreachable' });
    // Builtiz asks X only for what it keeps: no paid plan, no other field.
    let asked = '';
    await finish((url) => (url.includes('/oauth2/token') ? token : ((asked = url), answer(200, { data: { id: '1', username: 'maya', name: 'Maya' } }))));
    expect(new URL(asked).searchParams.get('user.fields')).toBe('profile_image_url');
  });

  it('renews before the 2 hours run out, and only a refresh token X no longer takes ends the sign-in', async () => {
    expect(connector.needsRefresh({ expiresAt: new Date(now.getTime() + 60 * 60_000).toISOString() }, now)).toBe(false);
    expect(connector.needsRefresh({ expiresAt: new Date(now.getTime() + 4 * 60_000).toISOString() }, now)).toBe(true);
    expect(connector.needsRefresh({}, now)).toBe(true);
    const account = { networkAccountId: '1', handle: 'maya', name: '', serverUrl: '' };
    await expect(connector.refresh(account, { refreshToken: 'r' }, ctx(() => answer(400, { error: 'invalid_grant' })))).rejects.toBeInstanceOf(SignInEnded);
    // A wrong app secret, a limit or a server error never marks the person's account: tried again later.
    for (const [status, json] of [[401, { error: 'invalid_client' }], [400, { error: 'invalid_client' }], [429, {}], [503, {}]] as const) {
      const refused = connector.refresh(account, { refreshToken: 'r' }, ctx(() => answer(status, json)));
      await expect(refused).rejects.toThrow();
      await expect(refused).rejects.not.toBeInstanceOf(SignInEnded);
    }
    const renewed = await connector.refresh(account, { refreshToken: 'r' }, ctx(() => answer(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 7200 })));
    expect(renewed).toEqual({ accessToken: 'a2', refreshToken: 'r2', expiresAt: new Date(now.getTime() + 7_200_000).toISOString() });
  });
});

describe('a lost reply, looked for by its words', () => {
  it("matches X's own text for ours: t.co links, escaped marks, spacing", () => {
    expect(matchesXText('Ship & tell https://builtiz.com/launch <3', 'Ship &amp; tell https://t.co/abc12 &lt;3')).toBe(true);
    expect(matchesXText('a b', 'a  b\n')).toBe(true);
    expect(matchesXText('Ship & tell', 'Ship &amp; yell')).toBe(false);
  });

  // Written as X answers them, not through the stand-in: the stand-in finds links with Builtiz's own finder, so a
  // link one side sees and the other does not could never fail a test there.
  it('matches whatever X made a link, without asking which words Builtiz counts as one', () => {
    // A literal escape in the person's words: X escapes the & again.
    expect(matchesXText('Write &amp; in HTML, not &lt;b&gt;', 'Write &amp;amp; in HTML, not &amp;lt;b&amp;gt;')).toBe(true);
    // Japanese glued to a link.
    expect(matchesXText('詳細はhttps://example.com/fooをご覧ください', '詳細はhttps://t.co/Ab12Cd34Efをご覧ください')).toBe(true);
    // An ending Builtiz's list does not hold, and a file name X may or may not link: either way it matches.
    expect(matchesXText('see my.photography now', 'see https://t.co/Zx9 now')).toBe(true);
    expect(matchesXText('see my.photography now', 'see my.photography now')).toBe(true);
    expect(xWeightedLength('ask acme.consulting')).toBe(4 + 23);
    expect(matchesXText('fixed in main.rs', 'fixed in https://t.co/Q1')).toBe(true);
    // An email, then the same domain: X links only the second.
    expect(matchesXText('mail maya@example.com or see example.com', 'mail maya@example.com or see https://t.co/Q2')).toBe(true);
    // A t.co stands for one run without spaces that holds a dot, never for several words or a plain word.
    expect(matchesXText('see my new site', 'see https://t.co/Q3 site')).toBe(false);
    expect(matchesXText('see foo site', 'see https://t.co/Q3 site')).toBe(false);
    // Many links and a long text that does not match end at once, not after trying every split.
    const long = `${'a.b '.repeat(60)}end`;
    const theirs = `${'https://t.co/Q '.repeat(60)}nope`;
    const started = performance.now();
    expect(matchesXText(long, theirs)).toBe(false);
    // One long link run of 10,000 characters against eleven t.co links: every split would take seconds.
    expect(matchesXText(`https://a.com/${'a.'.repeat(5000)}a`, `${Array.from({ length: 11 }, () => 'https://t.co/Q').join('.')}!`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
    expect(matchesXText('Launch https://a.example https://b.example', 'Launch https://t.co/Q4 https://t.co/Q5')).toBe(true);
    expect(matchesXText('Launch https://a.example', 'Launch https://t.co/Q4 https://t.co/Q5')).toBe(false);
    // Letters around stay exact.
    expect(matchesXText('Ship today', 'Ship today!')).toBe(false);
    expect(matchesXText('Café', 'Cafe\u0301')).toBe(true);
  });

  it("refuses to call a post absent from an answer that is not X's list of posts", async () => {
    const connector = connectors({ x: { clientId: 'cid', clientSecret: 'secret' } }).x;
    const account = { networkAccountId: '42', handle: 'maya', name: 'Maya', serverUrl: '' };
    const read = (reply: HttpAnswer) =>
      connector.findPost({ http: { request: async () => reply }, resolveTxt: async () => [], now: () => now, account, secrets: { accessToken: 'a' } }, { postKey: 'k', text: 'Ship & tell', sentAfter: now });
    const raw = (status: number, text: string): HttpAnswer => ({ status, headers: {}, body: Buffer.from(text) });
    await expect(read(answer(200, { errors: [{ title: 'Service Unavailable' }] }))).rejects.toThrow();
    await expect(read(raw(200, '<html>Over capacity</html>'))).rejects.toThrow();
    await expect(read(raw(200, ''))).rejects.toThrow();
    await expect(read(answer(200, { meta: { result_count: 2 } }))).rejects.toThrow();
    await expect(read(answer(200, { data: [], errors: [{ title: 'Partial' }], meta: { result_count: 0 } }))).rejects.toThrow();
    // A list shorter than X's own count, or a post without its words, proves nothing.
    await expect(read(answer(200, { data: [{ id: '1', text: 'other' }], meta: { result_count: 2 } }))).rejects.toThrow();
    await expect(read(answer(200, { data: [{ id: '9' }], meta: { result_count: 1 } }))).rejects.toThrow();
    // An empty list is an answer: nothing since the post's time.
    expect(await read(answer(200, { meta: { result_count: 0 } }))).toBe('absent');
    expect(await read(answer(200, { data: [{ id: '7', text: 'Ship &amp; tell' }], meta: { result_count: 1 } }))).toEqual({ externalId: '7', url: 'https://x.com/maya/status/7' });
    // A page answered in part still finds a post it lists, and never says absent.
    expect(await read(answer(200, { data: [{ id: '8', text: 'Ship &amp; tell' }], errors: [{ title: 'Partial' }], meta: { result_count: 1 } }))).toMatchObject({ externalId: '8' });
    await expect(read(answer(200, { data: [{ id: '9', text: 'other' }], errors: [{ title: 'Partial' }], meta: { result_count: 1 } }))).rejects.toThrow();
    // A sign-in X no longer takes is tried again: before a retry, "cannot check" would let the engine send again.
    await expect(read(answer(401, { title: 'Unauthorized' }))).rejects.toThrow();
  });

  async function standIn() {
    const stand = await startXStandIn();
    stand.addPerson('42', 'maya', 'Maya');
    const connector = connectors({ x: { clientId: stand.clientId, clientSecret: stand.clientSecret, authUrl: stand.url, apiUrl: stand.url } }).x;
    const base = { http: fetchHttp, resolveTxt: async () => [], now: () => new Date() };
    const page = await fetch(connector.signInAddress!({ state: 'state', returnTo: 'http://127.0.0.1:3551/return', codeChallenge: createHash('sha256').update('verifier').digest('base64url') }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const connection = await connector.finishConnect!({ code, returnTo: 'http://127.0.0.1:3551/return', codeVerifier: 'verifier' }, base);
    const ctx = { ...base, account: connection.account, secrets: connection.secrets };
    return { stand, connector, connection, ctx };
  }

  it('connects through the stand-in: the account, its @name and a renewable sign-in', async () => {
    const { stand, connection } = await standIn();
    expect(connection.account).toMatchObject({ networkAccountId: '42', handle: 'maya', name: 'Maya' });
    expect(Object.keys(connection.secrets).sort()).toEqual(['accessToken', 'expiresAt', 'refreshToken']);
    expect(connection.signInEndsAt).toBeNull();
    await stand.close();
  });

  it('finds our post among the newest by its words, with its link written as t.co', async () => {
    const { stand, connector, ctx } = await standIn();
    const at = new Date(Date.now() - 5_000);
    stand.postByHand('42', 'Launch day & more https://builtiz.com/launch', new Date(at.getTime() + 1000));
    const found = await connector.findPost(ctx, { postKey: 'k', text: 'Launch day & more https://builtiz.com/launch', sentAfter: at });
    expect(found).toEqual({ externalId: stand.posts[0]!.id, url: `https://x.com/maya/status/${stand.posts[0]!.id}` });
    await stand.close();
  });

  it('never takes the same words posted by hand before the post\'s time', async () => {
    const { stand, connector, ctx } = await standIn();
    const at = new Date();
    stand.postByHand('42', 'Same words', new Date(at.getTime() - 60_000));
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'Same words', sentAfter: at })).toBe('absent');
    await stand.close();
  });

  it('reads every post since the time before saying absent, and past its budget says it cannot tell', async () => {
    const { stand, connector, ctx } = await standIn();
    const at = new Date(Date.now() - 600_000);
    for (let i = 0; i < 25; i += 1) stand.postByHand('42', `post ${i}`, new Date(at.getTime() + 1000 + i));
    stand.postByHand('42', 'the oldest one', new Date(at.getTime() + 500));
    // 26 posts: ours is the oldest, on the third page.
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'the oldest one', sentAfter: at })).toMatchObject({ externalId: expect.any(String) });
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'not there', sentAfter: at })).toBe('absent');
    for (let i = 0; i < 10; i += 1) stand.postByHand('42', `more ${i}`, new Date(at.getTime() + 2000 + i));
    // 36 posts: more than three pages of 10, so not reading them all cannot prove it absent.
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'not there', sentAfter: at })).toBe('cannot_check');
    await stand.close();
  });

  it('a read that fails throws, so the check is tried again', async () => {
    const { stand, connector, ctx } = await standIn();
    stand.revokeAll();
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'x', sentAfter: new Date() })).rejects.toThrow();
    await stand.close();
  });

  it('a post that is not in the list yet reads as absent: the check runs a minute after the send', async () => {
    const { stand, connector, ctx } = await standIn();
    stand.listLagMs = 60_000;
    const at = new Date(Date.now() - 2_000);
    stand.postByHand('42', 'just now', new Date(at.getTime() + 10));
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'just now', sentAfter: at })).toBe('absent');
    stand.listLagMs = 0;
    expect(await connector.findPost(ctx, { postKey: 'k', text: 'just now', sentAfter: at })).not.toBe('absent');
    await stand.close();
  });

  it('Disconnect ends the sign-in at X too, and only that person\'s', async () => {
    const { stand, connector, connection, ctx } = await standIn();
    stand.addPerson('43', 'sam', 'Sam');
    stand.signInAs('43');
    const page = await fetch(connector.signInAddress!({ state: 'state2', returnTo: 'http://127.0.0.1:3551/return', codeChallenge: createHash('sha256').update('verifier').digest('base64url') }), { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const sam = await connector.finishConnect!({ code, returnTo: 'http://127.0.0.1:3551/return', codeVerifier: 'verifier' }, { http: fetchHttp, resolveTxt: async () => [], now: () => new Date() });
    await connector.signOut!(connection.account, connection.secrets, ctx);
    await expect(connector.refresh(connection.account, connection.secrets, ctx)).rejects.toBeInstanceOf(SignInEnded);
    await expect(connector.findPost(ctx, { postKey: 'k', text: 'x', sentAfter: new Date() })).rejects.toThrow();
    // Sam's sign-in to the same app still works.
    await expect(connector.refresh(sam.account, sam.secrets, ctx)).resolves.toMatchObject({ accessToken: expect.any(String) });
    // Signing out with nothing to revoke does nothing.
    await expect(connector.signOut!(connection.account, {}, ctx)).resolves.toBeUndefined();
    await stand.close();
  });

  it('deletes a post, and a post already gone is not an error', async () => {
    const { stand, connector, ctx } = await standIn();
    const prepared = await connector.prepare(ctx, { text: 'delete me' });
    const sent = await connector.publish(ctx, (prepared as { prepared: Record<string, unknown> }).prepared, 'k');
    expect(sent).toMatchObject({ kind: 'posted' });
    await connector.deletePost!(ctx, (sent as { externalId: string }).externalId);
    expect(stand.postsOf('42', 'delete me')).toBe(0);
    await expect(connector.deletePost!(ctx, (sent as { externalId: string }).externalId)).resolves.toBeUndefined();
    await stand.close();
  });

  it('bills X\'s prices: $0.015 a post, $0.20 with a link, $0.005 a post read', async () => {
    const { stand, connector, ctx } = await standIn();
    const prepared = await connector.prepare(ctx, { text: 'plain' });
    expect(await connector.publish(ctx, (prepared as { prepared: Record<string, unknown> }).prepared, 'k')).toMatchObject({ kind: 'posted' });
    const linked = await connector.prepare(ctx, { text: 'see builtiz.com' });
    expect(await connector.publish(ctx, (linked as { prepared: Record<string, unknown> }).prepared, 'k2')).toMatchObject({ kind: 'posted' });
    expect(stand.billed()).toBe(0.215);
    await connector.findPost(ctx, { postKey: 'k', text: 'nothing', sentAfter: new Date(Date.now() - 60_000) });
    expect(stand.billed()).toBe(0.225);
    await stand.close();
  });
});

/** A month the engine would pass in: here the UTC calendar month, so the cases below read plainly. The connector counts whatever month it is given. */
const utcMonth = (at: Date) => ({ start: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)), next: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)) });

describe('X before Schedule: the link allowance and the daily cap', () => {
  const limits = { linkPostsPerMonth: 25, postsPerDay: 25, postsPerDayFirstWeek: 10 };
  const account = { networkAccountId: '42', handle: 'maya', name: '', serverUrl: '' };
  // Connected long ago unless a test says otherwise: the day takes 25.
  const check = (text: string, publishAt: Date, posts: Array<{ text: string; publishAt: Date }>, connectedAt = new Date('2026-01-01T00:00:00Z')) =>
    xScheduleCheck(limits, { account, connectedAt, text, publishAt, now, month: utcMonth, postsSince: async (since) => posts.filter((post) => post.publishAt >= since) });
  const many = (count: number, text: string, at: Date) => Array.from({ length: count }, (_, i) => ({ text: `${text} ${i}`, publishAt: new Date(at.getTime() + i * 60_000) }));

  it('a post without a link uses nothing; one with a link says which of the 25 it is', async () => {
    expect(await check('plain words', now, [])).toEqual({ kind: 'fits' });
    expect(await check('see builtiz.com', now, many(3, 'with builtiz.dev', new Date('2026-11-02T10:00:00Z')))).toEqual({ kind: 'fits', uses: { kind: 'link_posts', used: 4, of: 25 }, monthUntil: new Date('2026-12-01T00:00:00Z') });
  });

  it('the 26th post with a link in a month is left out until the next month; one without a link still fits', async () => {
    const used = many(25, 'link https://builtiz.com', new Date('2026-11-01T00:00:00Z'));
    expect(await check('again https://builtiz.com', new Date('2026-11-30T23:59:00Z'), used)).toEqual({ kind: 'left_out', problem: 'allowance_used', from: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-12-01T00:00:00Z') });
    // A minute later is December's first.
    expect(await check('again https://builtiz.com', new Date('2026-12-01T00:00:00Z'), used)).toMatchObject({ kind: 'fits', uses: { used: 1 } });
    expect(await check('no link', new Date('2026-11-30T23:59:00Z'), used.slice(0, 0))).toEqual({ kind: 'fits' });
  });

  it('a post with images counts as a post with a link, until X\'s price for one is read: in the count and as the post checked', async () => {
    const asked = (text: string, imageCount: number, posts: Array<{ text: string; publishAt: Date; imageCount?: number }>) =>
      xScheduleCheck(limits, { account, connectedAt: new Date('2026-01-01T00:00:00Z'), text, imageCount, publishAt: now, now, month: utcMonth, postsSince: async (since) => posts.filter((post) => post.publishAt >= since) });
    const pictured = many(3, 'a photo', new Date('2026-11-02T10:00:00Z')).map((post) => ({ ...post, imageCount: 2 }));
    // Three earlier posts with images and no link are three of the 25.
    expect(await asked('see builtiz.com', 0, pictured)).toMatchObject({ kind: 'fits', uses: { kind: 'link_posts', used: 4, of: 25 } });
    expect(await asked('a photo', 1, pictured)).toMatchObject({ kind: 'fits', uses: { kind: 'link_posts', used: 4, of: 25 } });
    // Words alone, beside them, use nothing.
    expect(await asked('plain words', 0, pictured)).toEqual({ kind: 'fits' });
    const used = many(25, 'a photo', new Date('2026-11-01T00:00:00Z')).map((post) => ({ ...post, imageCount: 1 }));
    // A post with both a link and an image takes only the last remaining shared slot.
    expect(await asked('a photo and builtiz.com', 1, used.slice(0, -1))).toMatchObject({ kind: 'fits', uses: { used: 25, of: 25 } });
    // Left out for its images alone: said, so the fix offered is posting it without them.
    expect(await asked('a photo', 1, used)).toMatchObject({ kind: 'left_out', problem: 'allowance_used', images: 'alone' });
    // A link beside the images: both must go, so the answer says so.
    expect(await asked('a photo and builtiz.com', 1, used)).toMatchObject({ kind: 'left_out', images: 'and_link' });
    expect(await asked('builtiz.com', 0, used)).not.toHaveProperty('images');
    expect(await asked('words alone', 0, used)).toEqual({ kind: 'fits' });
  });

  it('the 26th post of a day is left out until the next day; just before midnight UTC is still that day', async () => {
    const day = many(25, 'post', new Date('2026-11-25T00:00:00Z'));
    expect(await check('one more', new Date('2026-11-25T23:59:00Z'), day)).toEqual({ kind: 'left_out', problem: 'daily_cap', until: new Date('2026-11-26T00:00:00Z') });
    expect(await check('one more', new Date('2026-11-26T00:00:00Z'), day)).toEqual({ kind: 'fits' });
    expect(await check('one more', new Date('2026-11-25T23:59:00Z'), day.slice(1))).toEqual({ kind: 'fits' });
  });

  it("in the account's first week the day takes 10", async () => {
    const day = many(10, 'post', new Date('2026-11-25T08:00:00Z'));
    const connected = new Date('2026-11-24T12:00:00Z');
    expect(await check('one more', new Date('2026-11-25T20:00:00Z'), day, connected)).toMatchObject({ kind: 'left_out', problem: 'daily_cap', firstWeekPerDay: 10 });
    // Eight days after connecting, the day takes 25 again.
    const later = many(10, 'post', new Date('2026-12-02T08:00:00Z'));
    expect(await check('one more', new Date('2026-12-02T20:00:00Z'), later, connected)).toEqual({ kind: 'fits' });
  });

  it('with the caps on (the hosted copy), the connector answers the same through beforeSchedule, with the decided numbers', async () => {
    const connector = connectors({ x: { clientId: 'cid', clientSecret: 'secret', caps: true } }).x;
    expect(await connector.beforeSchedule!({ account, connectedAt: new Date('2026-01-01T00:00:00Z'), text: 'see builtiz.com', publishAt: now, now, month: utcMonth, postsSince: async () => [] })).toEqual({ kind: 'fits', uses: { kind: 'link_posts', used: 1, of: 25 }, monthUntil: new Date('2026-12-01T00:00:00Z') });
  });

  it("counts only in the month it is given (the person's own, from the engine), never a calendar month of its own", async () => {
    // Signed up on 14 Nov at 15:32: the engine passes months from then (Register 11 Dec 2026, 12).
    const month = (at: Date) => (at < new Date('2026-12-14T15:32:00Z') ? { start: new Date('2026-11-14T15:32:00Z'), next: new Date('2026-12-14T15:32:00Z') } : { start: new Date('2026-12-14T15:32:00Z'), next: new Date('2027-01-14T15:32:00Z') });
    const used = many(25, 'link https://builtiz.com', new Date('2026-11-20T00:00:00Z'));
    const asked = (publishAt: Date) => xScheduleCheck(limits, { account, connectedAt: new Date('2026-01-01T00:00:00Z'), text: 'again https://builtiz.com', publishAt, now, month, postsSince: async (since) => used.filter((post) => post.publishAt >= since) });
    // 13 Dec is still the month from 14 Nov; 1 Dec is not a new month.
    expect(await asked(new Date('2026-12-13T12:00:00Z'))).toEqual({ kind: 'left_out', problem: 'allowance_used', from: new Date('2026-11-14T15:32:00Z'), until: new Date('2026-12-14T15:32:00Z') });
    expect(await asked(new Date('2026-12-14T15:31:59.999Z'))).toMatchObject({ kind: 'left_out' });
    expect(await asked(new Date('2026-12-14T15:32:00Z'))).toMatchObject({ kind: 'fits', uses: { used: 1 } });
  });

  it('with the caps off (a self-hosted copy, the default), there is no check before Schedule', () => {
    expect(connectors().x.beforeSchedule).toBeUndefined();
  });
});

describe("X before Schedule with a plan: the plan's monthly counts, across its X accounts", () => {
  const limits = { linkPostsPerMonth: 25, postsPerDay: 25, postsPerDayFirstWeek: 10 };
  const account = { networkAccountId: '42', handle: 'maya', name: '', serverUrl: '' };
  const connectedAt = new Date('2026-01-01T00:00:00Z');
  const many = (count: number, text: string, at: Date) => Array.from({ length: count }, (_, i) => ({ text: `${text} ${i}`, publishAt: new Date(at.getTime() + i * 3_600_000) }));
  /** `own`: this X account's posts (the daily cap); `onPlan`: every X account's posts on the plan (the month). */
  const check = (text: string, publishAt: Date, own: Array<{ text: string; publishAt: Date }>, onPlan: Array<{ text: string; publishAt: Date }>, plan = { postsPerMonth: 150, linkPostsPerMonth: 25 }) =>
    xScheduleCheck(limits, {
      account,
      connectedAt,
      text,
      publishAt,
      now: publishAt,
      month: utcMonth,
      postsSince: async (since) => own.filter((post) => post.publishAt >= since),
      plan: { ...plan, postsSince: async (since) => onPlan.filter((post) => post.publishAt >= since) },
    });

  it("says which of the plan's posts it is, and of its posts with links", async () => {
    const plan = many(10, 'other account https://builtiz.com', new Date('2026-11-02T00:00:00Z'));
    expect(await check('plain', new Date('2026-11-20T12:00:00Z'), [], plan)).toEqual({ kind: 'fits', planUses: { used: 11, of: 150 }, monthUntil: new Date('2026-12-01T00:00:00Z') });
    expect(await check('see builtiz.com', new Date('2026-11-20T12:00:00Z'), [], plan)).toEqual({ kind: 'fits', uses: { kind: 'link_posts', used: 11, of: 25 }, planUses: { used: 11, of: 150 }, monthUntil: new Date('2026-12-01T00:00:00Z') });
  });

  it("the plan's 151st X post of a UTC month is left out until the next; a minute past midnight UTC fits", async () => {
    const plan = many(150, 'post', new Date('2026-11-01T00:00:00Z')).map((post, i) => ({ ...post, publishAt: new Date(Date.UTC(2026, 10, 1) + i * 4 * 3_600_000) }));
    expect(await check('one more', new Date('2026-11-30T23:59:59Z'), [], plan)).toEqual({ kind: 'left_out', problem: 'plan_used', from: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-12-01T00:00:00Z') });
    expect(await check('one more', new Date('2026-12-01T00:01:00Z'), [], plan)).toEqual({ kind: 'fits', planUses: { used: 1, of: 150 }, monthUntil: new Date('2027-01-01T00:00:00Z') });
  });

  it("the plan's posts with links replace the 25 per account: Pro's 60th fits, its 61st does not", async () => {
    const pro = { postsPerMonth: 300, linkPostsPerMonth: 60 };
    const links = many(59, 'link https://builtiz.com', new Date('2026-11-02T00:00:00Z'));
    expect(await check('again https://builtiz.com', new Date('2026-11-28T00:00:00Z'), [], links, pro)).toMatchObject({ kind: 'fits', uses: { used: 60, of: 60 } });
    expect(await check('again https://builtiz.com', new Date('2026-11-28T00:00:00Z'), [], [...links, { text: 'x https://builtiz.com', publishAt: new Date('2026-11-03T00:00:00Z') }], pro)).toMatchObject({ kind: 'left_out', problem: 'allowance_used' });
  });

  it('a plan has no 25 a day: past the first week, the 26th post of a day fits (decided 11 Dec 2026)', async () => {
    // The plan's month already bounds what X bills Builtiz, so the day's count protects nothing more.
    const day = many(25, 'post', new Date('2026-11-25T00:00:00Z')).map((post, i) => ({ ...post, publishAt: new Date(Date.UTC(2026, 10, 25) + i * 60_000) }));
    expect(await check('one more', new Date('2026-11-25T23:00:00Z'), day, day)).toEqual({ kind: 'fits', planUses: { used: 26, of: 150 }, monthUntil: new Date('2026-12-01T00:00:00Z') });
    // The month is still the plan's limit on such a day.
    const month = many(150, 'post', new Date('2026-11-25T00:00:00Z')).map((post, i) => ({ ...post, publishAt: new Date(Date.UTC(2026, 10, 25) + i * 60_000) }));
    expect(await check('one more', new Date('2026-11-25T23:00:00Z'), month, month)).toMatchObject({ kind: 'left_out', problem: 'plan_used' });
  });

  it("a plan keeps the first week: an X account's 11th post of a day in its first 7 days is left out, per account", async () => {
    const young = new Date('2026-11-24T00:00:00Z');
    const day = many(10, 'post', new Date('2026-11-25T00:00:00Z')).map((post, i) => ({ ...post, publishAt: new Date(Date.UTC(2026, 10, 25) + i * 60_000) }));
    const inFirstWeek = (own: typeof day, at: Date) =>
      xScheduleCheck(limits, {
        account,
        connectedAt: young,
        text: 'one more',
        publishAt: at,
        now: at,
        month: utcMonth,
        postsSince: async (since) => own.filter((post) => post.publishAt >= since),
        plan: { postsPerMonth: 150, linkPostsPerMonth: 25, postsSince: async (since) => day.filter((post) => post.publishAt >= since) },
      });
    expect(await inFirstWeek(day, new Date('2026-11-25T23:00:00Z'))).toEqual({ kind: 'left_out', problem: 'daily_cap', until: new Date('2026-11-26T00:00:00Z'), firstWeekPerDay: 10 });
    // Another X account's 10 that day do not fill this one's day.
    expect(await inFirstWeek([], new Date('2026-11-25T23:00:00Z'))).toMatchObject({ kind: 'fits', planUses: { used: 11 } });
    // The day the first week ends, the count is gone: 7 days after connecting, to the millisecond.
    const after = many(10, 'post', new Date('2026-12-01T00:00:00Z')).map((post, i) => ({ ...post, publishAt: new Date(Date.UTC(2026, 11, 1) + i * 60_000) }));
    expect(await inFirstWeek(after, new Date('2026-12-01T00:00:00Z'))).toMatchObject({ kind: 'fits' });
  });

  it('the first week is one number, read by the check and by the pricing page', () => {
    expect(X_FIRST_WEEK).toEqual({ days: 7, postsPerDay: 10 });
    expect(X_DEFAULTS.postsPerDayFirstWeek).toBe(X_FIRST_WEEK.postsPerDay);
  });
});
