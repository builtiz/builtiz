import { describe, expect, it } from 'vitest';
import { classifyLinkedInCreate, classifyLinkedInUpload, connectors, countText, linkedinConnector, LINKEDIN_DEFAULTS, overLimit, postAddress, RULES, SignInEnded, toLittleText, type HttpAnswer } from '../src/index.js';

const answer = (status: number, json: unknown = {}, headers: Record<string, string> = {}): HttpAnswer => ({ status, headers, body: Buffer.from(JSON.stringify(json)) });
const now = new Date('2026-11-23T15:30:00Z');

describe('LinkedIn text', () => {
  it('writes every reserved character so it shows as itself', () => {
    expect(toLittleText('a|b{c}d@e[f]g(h)i<j>k\\l*m_n~o')).toBe('a\\|b\\{c\\}d\\@e\\[f\\]g\\(h\\)i\\<j\\>k\\\\l\\*m\\_n\\~o');
    expect(toLittleText('plain words, nothing else.')).toBe('plain words, nothing else.');
  });

  it('turns a hashtag into a LinkedIn hashtag, and leaves a # inside a link as text', () => {
    expect(toLittleText('#buildinpublic day 3')).toBe('{hashtag|\\#|buildinpublic} day 3');
    expect(toLittleText('day 3 #ship_it now')).toBe('day 3 {hashtag|\\#|ship\\_it} now');
    expect(toLittleText('see https://x.dev/a#b')).toBe('see https://x.dev/a\\#b');
    expect(toLittleText('price #1')).toBe('price {hashtag|\\#|1}');
    expect(toLittleText('#é')).toBe('{hashtag|\\#|é}');
  });

  it('a mention is plain text: a self-serve app cannot look people up', () => {
    expect(toLittleText('thanks @sam')).toBe('thanks \\@sam');
  });
});

describe('LinkedIn rules', () => {
  it('takes 3,000 characters, counted by code points', () => {
    expect(RULES.linkedin.text.max).toBe(3000);
    expect(overLimit('linkedin', 'a'.repeat(3000))).toBe(0);
    expect(overLimit('linkedin', 'a'.repeat(3001))).toBe(1);
    // Never fewer than a person sees: a family emoji counts as its parts.
    expect(countText('linkedin', '👨‍👩‍👧‍👦')).toBe(7);
  });

  it('signs in on its own page, cannot check, and leaves renewal to the person', () => {
    expect(RULES.linkedin).toMatchObject({ signIn: 'network-page', check: 'none', renewal: 'person', linkPreview: 'builtiz' });
    expect(RULES.bluesky.renewal).toBe('builtiz');
  });
});

describe('LinkedIn sign-in', () => {
  const connector = linkedinConnector({ clientId: 'app-id', clientSecret: 'app-secret', ...LINKEDIN_DEFAULTS });

  it('sends the person to LinkedIn with the same three scopes every time, and never the secret', () => {
    const url = new URL(connector.signInAddress!({ state: 'abc', returnTo: 'https://app.test/api/social-accounts/linkedin/return', codeChallenge: 'challenge' }));
    expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'app-id',
      redirect_uri: 'https://app.test/api/social-accounts/linkedin/return',
      state: 'abc',
      scope: 'openid profile w_member_social',
    });
    expect(url.toString()).not.toContain('app-secret');
  });

  it('never renews: a sign-in that ended means the person signs in again', async () => {
    expect(connector.needsRefresh({ accessToken: 'x' }, now)).toBe(false);
    await expect(connector.refresh({ networkAccountId: 'a', handle: '', name: '', serverUrl: '' }, {}, { http: { request: async () => answer(200) }, resolveTxt: async () => [], now: () => now })).rejects.toBeInstanceOf(SignInEnded);
  });

  it('cannot check a post', async () => {
    expect(await connector.findPost({ http: { request: async () => answer(200) }, resolveTxt: async () => [], now: () => now, account: { networkAccountId: 'a', handle: '', name: '', serverUrl: '' }, secrets: {} }, { postKey: 'key', text: 'hello', sentAfter: now })).toBe('cannot_check');
  });

  it('is in the registry', () => {
    expect(connectors().linkedin.network).toBe('linkedin');
  });
});

describe('what each LinkedIn answer to a create means', () => {
  it('201 with its id: posted, with the post\'s address', () => {
    expect(classifyLinkedInCreate(answer(201, {}, { 'x-restli-id': 'urn:li:share:7300000000000000000' }), now)).toEqual({
      kind: 'posted',
      externalId: 'urn:li:share:7300000000000000000',
      url: 'https://www.linkedin.com/feed/update/urn:li:share:7300000000000000000/',
    });
    expect(classifyLinkedInCreate(answer(201, {}, { 'x-restli-id': 'urn:li:ugcPost:12' }), now)).toMatchObject({ kind: 'posted', externalId: 'urn:li:ugcPost:12' });
  });

  it('201 without an id: unclear, never sent again', () => {
    expect(classifyLinkedInCreate(answer(201), now).kind).toBe('unknown');
  });

  it('401 and 403: the sign-in is refused, and cannot be renewed', () => {
    expect(classifyLinkedInCreate(answer(401, { status: 401, serviceErrorCode: 65601, message: 'The token used in the request has been revoked by the user' }), now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(classifyLinkedInCreate(answer(403, { status: 403, code: 'ACCESS_DENIED' }), now)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
  });

  it('429: waits until 00:01 UTC the next day', () => {
    const outcome = classifyLinkedInCreate(answer(429, { message: 'Resource level throttle limit for calls to this resource is reached' }), now);
    expect(outcome).toMatchObject({ kind: 'limited' });
    if (outcome.kind === 'limited') expect(outcome.retryAt.toISOString()).toBe('2026-11-24T00:01:00.000Z');
  });

  it('400, 413, 422 and 426: refused, nothing written', () => {
    for (const status of [400, 413, 422, 426]) expect(classifyLinkedInCreate(answer(status, { status, code: 'X' }), now)).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });

  it('408, 409 and every 5xx: unclear', () => {
    for (const status of [408, 409, 500, 502, 503, 504]) expect(classifyLinkedInCreate(answer(status), now).kind).toBe('unknown');
  });

  it("keeps LinkedIn's own words only in detail", () => {
    const outcome = classifyLinkedInCreate(answer(422, { status: 422, code: 'UNPROCESSABLE_ENTITY', message: 'Content is a duplicate of urn:li:share:1' }), now);
    expect(outcome.kind === 'rejected' && outcome.detail).toContain('duplicate');
  });

  it('builds a post address that LinkedIn opens', () => {
    expect(postAddress('urn:li:share:1')).toBe('https://www.linkedin.com/feed/update/urn:li:share:1/');
  });
});

describe('images on LinkedIn', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const image = { id: 'm1', contentType: 'image/jpeg', width: 40, height: 40, description: 'A cat', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]) };

  it('uses the reviewed Marketing version on Images and Posts, separate from Rest.li and the binary upload', async () => {
    // Update the expectation only after reviewing the provider migration table and testing these paths.
    const connector = connectors().linkedin;
    const calls: Array<[string, string, string | undefined, string | undefined]> = [];
    const http = {
      request: async ({ method, url, headers }: { method: string; url: string; headers?: Record<string, string> }) => {
        const path = new URL(url).pathname;
        calls.push([method, path, headers?.['linkedin-version'], headers?.['x-restli-protocol-version']]);
        if (path === '/rest/images') return answer(200, { value: { uploadUrl: 'https://upload.example.test/binary', image: 'urn:li:image:1' } });
        if (method === 'PUT') return answer(201);
        if (method === 'GET') return answer(200, { status: 'AVAILABLE' });
        if (method === 'DELETE') return answer(204);
        return answer(201, {}, { 'x-restli-id': 'urn:li:share:1' });
      },
    };
    const ctx = { http, now: () => now, account: { networkAccountId: 'a' }, secrets: { author: 'urn:li:person:a' } };
    const result = await connector.prepare!(ctx as never, { text: 'Fixture', media: [image] } as never, undefined, 'key');
    if (!('prepared' in result)) throw new Error('Expected a prepared image');
    expect(await connector.waitUntilReady!(ctx as never, result.prepared, 'key', new AbortController().signal)).toBeUndefined();
    expect(await connector.publish(ctx as never, result.prepared, 'key')).toMatchObject({ kind: 'posted' });
    await connector.deletePost!(ctx as never, 'urn:li:share:1');
    expect(calls).toEqual([
      ['POST', '/rest/images', '202611', '2.0.0'],
      ['PUT', '/binary', undefined, undefined],
      ['GET', '/rest/images/urn%3Ali%3Aimage%3A1', '202611', '2.0.0'],
      ['POST', '/rest/posts', '202611', '2.0.0'],
      ['DELETE', '/rest/posts/urn%3Ali%3Ashare%3A1', '202611', '2.0.0'],
    ]);
  });

  /** Runs `prepare` with one image, LinkedIn answering this upload address; answers the PUT's headers. */
  async function putHeaders(uploadUrl: string) {
    const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
    const connector = linkedinConnector({ ...LINKEDIN_DEFAULTS, clientId: 'c', clientSecret: 's' });
    const http = {
      request: async (call: { method: string; url: string; headers?: Record<string, string> }) => {
        calls.push({ method: call.method, url: call.url, headers: call.headers ?? {} });
        if (call.method === 'POST') return answer(200, { value: { uploadUrl, image: 'urn:li:image:C4E1' } });
        return answer(201);
      },
    };
    const ctx = { http, resolveTxt: async () => [], now: () => now, account: { networkAccountId: 'a', handle: '', name: '', serverUrl: '' }, secrets: { accessToken: 'the-token', author: 'urn:li:person:a' } };
    const prepared = await connector.prepare!(ctx as never, { text: 'Hi', media: [image] } as never, undefined, 'key');
    expect('prepared' in prepared && (prepared.prepared.post as { content: unknown }).content).toEqual({ media: { id: 'urn:li:image:C4E1', altText: 'A cat' } });
    return calls.find((call) => call.method === 'PUT')!.headers;
  }

  it("sends the person's token with an image's bytes only to LinkedIn itself", async () => {
    expect((await putHeaders('https://www.linkedin.com/dms-uploads/abc')).authorization).toBe('Bearer the-token');
    expect((await putHeaders('https://elsewhere.example/dms-uploads/abc')).authorization).toBeUndefined();
    expect((await putHeaders('http://www.linkedin.com/dms-uploads/abc')).authorization).toBeUndefined();
    expect((await putHeaders('https://linkedin.com.elsewhere.example/up')).authorization).toBeUndefined();
  });

  it('what each answer to an upload means: nothing is posted, and the detail names the image', () => {
    expect(classifyLinkedInUpload(answer(401), now, 2)).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    expect(classifyLinkedInUpload(answer(403), now, 2)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
    expect(classifyLinkedInUpload(answer(429), now, 2)).toMatchObject({ kind: 'limited', retryAt: new Date('2026-12-15T00:01:00Z') });
    for (const status of [400, 413, 415, 422]) expect(classifyLinkedInUpload(answer(status), now, 2)).toMatchObject({ kind: 'rejected', problem: 'refused' });
    for (const status of [500, 502, 503]) expect(classifyLinkedInUpload(answer(status), now, 2).kind).toBe('not_sent');
    expect(classifyLinkedInUpload(answer(413), now, 2).detail).toMatch(/^image 2: /);
  });
  /** `waitUntilReady` for prepared media, LinkedIn answering each read with the next of these. */
  async function waitPrepared(prepared: Record<string, unknown>, ...answers: HttpAnswer[]) {
    const connector = linkedinConnector({ ...LINKEDIN_DEFAULTS, clientId: 'c', clientSecret: 's' });
    const http = { request: async () => answers.shift() ?? answer(200, { status: 'AVAILABLE' }) };
    const ctx = { http, resolveTxt: async () => [], now: () => now, account: { networkAccountId: 'a', handle: '', name: '', serverUrl: '' }, secrets: { accessToken: 't', author: 'urn:li:person:a' } };
    return connector.waitUntilReady!(ctx as never, prepared, 'key', new AbortController().signal);
  }
  const waitWith = (...answers: HttpAnswer[]) => waitPrepared({ imageUrns: ['urn:li:image:C4E1'] }, ...answers);

  it('reading an image\'s state: a limit waits for the next day, a missing image is not sent, a failure is refused', async () => {
    expect(await waitWith(answer(200, { status: 'PROCESSING' }), answer(200, { status: 'AVAILABLE' }))).toBeUndefined();
    expect(await waitWith(answer(429))).toMatchObject({ kind: 'limited', retryAt: new Date('2026-12-15T00:01:00Z') });
    expect(await waitWith(answer(404))).toMatchObject({ kind: 'not_sent', staleMedia: true });
    expect(await waitWith(answer(200, { status: 'PROCESSING_FAILED' }))).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(await waitWith(answer(401))).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
  });

  it('waits for a link card picture, but drops only that optional picture when processing fails or it disappears', async () => {
    const ready = { post: { content: { article: { title: 'A page', thumbnail: 'urn:li:image:CARD' } } }, thumbnailUrn: 'urn:li:image:CARD' };
    expect(await waitPrepared(ready, answer(200, { status: 'PROCESSING' }), answer(200, { status: 'AVAILABLE' }))).toBeUndefined();
    expect(ready).toHaveProperty('post.content.article.thumbnail', 'urn:li:image:CARD');

    for (const failed of [answer(200, { status: 'PROCESSING_FAILED' }), answer(404)]) {
      const prepared = { post: { content: { article: { title: 'A page', description: 'Words', thumbnail: 'urn:li:image:CARD' } } }, thumbnailUrn: 'urn:li:image:CARD' };
      expect(await waitPrepared(prepared, failed)).toBeUndefined();
      expect(prepared).toEqual({ post: { content: { article: { title: 'A page', description: 'Words' } } } });
    }
  });

  it('keeps link card readiness authentication and limits instead of hiding them', async () => {
    const prepared = { post: { content: { article: { title: 'A page', thumbnail: 'urn:li:image:CARD' } } }, thumbnailUrn: 'urn:li:image:CARD' };
    expect(await waitPrepared(prepared, answer(429))).toMatchObject({ kind: 'limited', retryAt: new Date('2026-12-15T00:01:00Z') });
    expect(prepared).toHaveProperty('post.content.article.thumbnail', 'urn:li:image:CARD');
    expect(await waitPrepared(prepared, answer(401))).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
  });

  it('a create refused for an image of this try is not sent; any other refusal of an image post stays refused', async () => {
    const connector = linkedinConnector({ ...LINKEDIN_DEFAULTS, clientId: 'c', clientSecret: 's' });
    const publish = (reply: HttpAnswer | HttpAnswer[], prepared: Record<string, unknown> = { post: { commentary: 'x' }, imageUrns: ['urn:li:image:C4E1'] }) => {
      const replies = Array.isArray(reply) ? [...reply] : [reply];
      const ctx = { http: { request: async () => replies.shift()! }, resolveTxt: async () => [], now: () => now, account: { networkAccountId: 'a', handle: '', name: '', serverUrl: '' }, secrets: { accessToken: 't', author: 'urn:li:person:a' } };
      return connector.publish(ctx as never, prepared, 'key');
    };
    expect(await publish(answer(400, { code: 'INVALID_URN_ID', message: 'bad' }))).toMatchObject({ kind: 'not_sent', staleMedia: true });
    expect(await publish(answer(422, { message: 'urn:li:image:C4E1 is not available' }))).toMatchObject({ kind: 'not_sent', staleMedia: true });
    const card = { post: { commentary: 'x', content: { article: { title: 'A page', thumbnail: 'urn:li:image:CARD' } } }, thumbnailUrn: 'urn:li:image:CARD' };
    expect(
      await publish(
        [answer(422, { message: 'urn:li:image:CARD is not available' }), answer(201, {}, { 'x-restli-id': 'urn:li:share:1' })],
        card,
      ),
    ).toMatchObject({ kind: 'posted', externalId: 'urn:li:share:1' });
    expect(card).toEqual({ post: { commentary: 'x', content: { article: { title: 'A page' } } } });
    const genericCard = { post: { commentary: 'x', content: { article: { title: 'A page', description: 'Words', thumbnail: 'urn:li:image:CARD2' } } }, thumbnailUrn: 'urn:li:image:CARD2' };
    expect(
      await publish(
        [answer(400, { code: 'INVALID_URN_ID', message: 'bad' }), answer(201, {}, { 'x-restli-id': 'urn:li:share:2' })],
        genericCard,
      ),
    ).toMatchObject({ kind: 'posted', externalId: 'urn:li:share:2' });
    expect(genericCard).toEqual({ post: { commentary: 'x', content: { article: { title: 'A page', description: 'Words' } } } });
    expect(await publish(answer(404, { code: 'NOT_FOUND', message: 'author not found' }))).toMatchObject({ kind: 'rejected', problem: 'refused' });
    expect(await publish(answer(422, { message: 'Content is a duplicate' }))).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });
});
