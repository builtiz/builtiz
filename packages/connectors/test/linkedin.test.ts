import { describe, expect, it } from 'vitest';
import { classifyLinkedInCreate, connectors, countText, linkedinConnector, LINKEDIN_DEFAULTS, overLimit, postAddress, RULES, SignInEnded, toLittleText, type HttpAnswer } from '../src/index.js';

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
