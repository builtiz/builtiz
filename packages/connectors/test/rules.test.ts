import { describe, expect, it } from 'vitest';
import { blueskyConnector, classifyCreate, pictureAddress, countText, findMarks, isTid, newTid, overLimit, readHandle, readPage, RULES, SignInEnded } from '../src/index.js';

describe('the rules of each network', () => {
  it('Bluesky counts characters as a person sees them', () => {
    expect(countText('bluesky', 'hello')).toBe(5);
    // One family emoji is one character on Bluesky, and several in the database's count.
    expect(countText('bluesky', '👨‍👩‍👧‍👦')).toBe(1);
    expect(countText('test', '👨‍👩‍👧‍👦')).toBe(7);
    expect(countText('bluesky', 'नमस्ते')).toBe(3);
    expect(countText('bluesky', 'こんにちは')).toBe(5);
    expect(countText('bluesky', 'مرحبا')).toBe(5);
  });

  it('a text at the limit fits and one over does not', () => {
    expect(RULES.bluesky.text.max).toBe(300);
    expect(overLimit('bluesky', 'a'.repeat(300))).toBe(0);
    expect(overLimit('bluesky', 'a'.repeat(301))).toBe(1);
    expect(overLimit('bluesky', 'a'.repeat(310))).toBe(10);
    expect(overLimit('test', 'a'.repeat(280))).toBe(0);
    expect(overLimit('test', 'a'.repeat(281))).toBe(1);
  });

  it('a text within 300 characters but over 3,000 bytes does not fit Bluesky', () => {
    const text = '👨‍👩‍👧‍👦'.repeat(200);
    expect(countText('bluesky', text)).toBe(200);
    expect(Buffer.byteLength(text)).toBeGreaterThan(3000);
    expect(overLimit('bluesky', text)).toBeGreaterThan(0);
  });
});

describe('a Bluesky post key', () => {
  it('has the shape Bluesky asks for, and no two are the same', () => {
    const keys = new Set(Array.from({ length: 20_000 }, () => newTid()));
    expect(keys.size).toBe(20_000);
    for (const key of keys) expect(isTid(key)).toBe(true);
  });

  it('sorts by time', () => {
    expect(newTid(Date.now() + 1_000) < newTid(Date.now() + 100_000_000)).toBe(true);
  });
});

describe('what a person types as a handle', () => {
  it('is read with or without the @, the profile address, or capital letters', () => {
    expect(readHandle('@Name.bsky.social')).toBe('name.bsky.social');
    expect(readHandle('  builder.example ')).toBe('builder.example');
    expect(readHandle('https://bsky.app/profile/name.bsky.social')).toBe('name.bsky.social');
    expect(readHandle('name')).toBe('name.bsky.social');
  });

  it('is refused when it cannot be a handle', () => {
    for (const typed of ['', '@', 'has space.bsky.social', 'a@b.com', 'x..y', '-a.com', 'did:plc:abc', 'a.b/../../c']) {
      expect(() => readHandle(typed), typed).toThrow();
    }
  });
});

describe('links, mentions and hashtags in a post', () => {
  const marks = (text: string) => findMarks(text).map((mark) => ({ ...mark, shown: Buffer.from(text).subarray(mark.byteStart, mark.byteEnd).toString() }));

  it('finds a link and gives its place in bytes, after an emoji too', () => {
    const [mark] = marks('🚀 Read https://builtiz.com/blog?x=1.');
    expect(mark).toMatchObject({ kind: 'link', uri: 'https://builtiz.com/blog?x=1', shown: 'https://builtiz.com/blog?x=1' });
    expect(mark!.byteStart).toBe(Buffer.byteLength('🚀 Read '));
  });

  it('finds a bare address with a known ending, and leaves file names alone', () => {
    expect(marks('see builtiz.com today')).toMatchObject([{ kind: 'link', uri: 'https://builtiz.com/', shown: 'builtiz.com' }]);
    expect(marks('I love node.js and main.ts')).toEqual([]);
  });

  it('keeps a bracket that belongs to the address and drops one that does not', () => {
    expect(marks('(see https://a.com/x)')[0]).toMatchObject({ shown: 'https://a.com/x' });
    expect(marks('https://en.wikipedia.org/wiki/A_(b)')[0]).toMatchObject({ shown: 'https://en.wikipedia.org/wiki/A_(b)' });
  });

  it('finds mentions and hashtags, and not an email address or a number', () => {
    const found = marks('thanks @friend.example! #buildinpublic #2026 mail me@example.com #日本語');
    expect(found.map((mark) => [mark.kind, mark.shown])).toEqual([
      ['mention', '@friend.example'],
      ['tag', '#buildinpublic'],
      ['tag', '#日本語'],
    ]);
    expect(found[1]).toMatchObject({ tag: 'buildinpublic' });
  });

  it('never gives two marks the same bytes', () => {
    const found = findMarks('@a.com https://b.com/#x #tag a.com');
    for (let i = 1; i < found.length; i += 1) expect(found[i]!.byteStart).toBeGreaterThanOrEqual(found[i - 1]!.byteEnd);
  });

  it.each([
    ['a link', `https://a.com/${'!'.repeat(60_000)}x`, 'link'],
    ['a link in brackets', `https://a.com/${'!'.repeat(60_000)}x)`, 'link'],
    ['a mention', `@a.com${'-'.repeat(60_000)}x`, 'mention'],
  ])('reads %s with marks inside it', (_what, text, kind) => {
    const started = performance.now();
    expect(marks(text)).toMatchObject([{ kind, shown: text.replace(')', '') }]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('leaves a hashtag that is too long alone', () => {
    const started = performance.now();
    expect(marks(`#a${'!'.repeat(60_000)}x`)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('what a page says about itself', () => {
  it('reads the title, description and image from the head only', () => {
    const page = readPage(
      '<html><head><title> Plain </title><meta property="og:title" content="Card &amp; title"><meta name="description" content="About it"><meta property="og:image" content="/i.png"></head><body><meta property="og:title" content="no"></body></html>',
    );
    expect(page).toEqual({ title: 'Card & title', description: 'About it', image: '/i.png' });
  });

  it('falls back to the page title, and survives a page that is not a page', () => {
    expect(readPage('<title>Only a title</title>').title).toBe('Only a title');
    expect(readPage('\u0000\u0001<<<>>>').title).toBe('');
  });
});

describe('what each answer to a Bluesky create means', () => {
  const account = { networkAccountId: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', handle: 'a.test', name: '', serverUrl: 'https://pds.test' };
  const now = new Date('2026-11-22T12:00:00Z');
  const answer = (status: number, error?: string, headers: Record<string, string> = {}) => ({
    status,
    headers,
    body: Buffer.from(JSON.stringify(error ? { error, message: 'words from Bluesky' } : {
      uri: `at://${account.networkAccountId}/app.bsky.feed.post/3kabcdefghijk`,
      cid: 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a',
    })),
  });
  const kind = (status: number, error?: string, headers?: Record<string, string>) => classifyCreate(answer(status, error, headers), account, '3kabcdefghijk', now);

  // Each row: the answer, and what it means for the post. Read from Bluesky's documentation and server code on 22 Nov 2026.
  it.each([
    [200, undefined, 'posted'],
    [400, 'ExpiredToken', 'auth'],
    [400, 'InvalidToken', 'auth'],
    [401, 'AuthMissing', 'auth'],
    [401, 'AuthenticationRequired', 'auth'],
    [401, 'AccountTakedown', 'auth'],
    [401, 'AccountDeactivated', 'auth'],
    [403, 'AccountNotFound', 'auth'],
    [400, 'InvalidRequest', 'rejected'],
    [400, 'InvalidMimeType', 'rejected'],
    [413, 'PayloadTooLarge', 'rejected'],
    [429, 'RateLimitExceeded', 'limited'],
    [500, 'InternalServerError', 'unknown'],
    [502, 'UpstreamFailure', 'unknown'],
    [503, undefined, 'unknown'],
    [504, 'UpstreamTimeout', 'unknown'],
  ])('%i %s is %s', (status, error, expected) => {
    expect(kind(status, error).kind).toBe(expected);
  });

  it('only a pass that ended may be renewed and sent once more', () => {
    expect(kind(400, 'ExpiredToken')).toMatchObject({ expired: true, problem: 'needs_reconnecting' });
    expect(kind(401, 'AuthenticationRequired')).toMatchObject({ expired: false, problem: 'needs_reconnecting' });
    expect(kind(401, 'AccountTakedown')).toMatchObject({ expired: false, problem: 'account_cannot_post' });
  });

  it('a limit names when to come back: from the header, at least 1 minute and at most a day away', () => {
    const at = (headers: Record<string, string>) => (kind(429, 'RateLimitExceeded', headers) as { retryAt: Date }).retryAt.toISOString();
    expect(at({ 'ratelimit-reset': String(now.getTime() / 1000 + 600) })).toBe('2026-11-22T12:10:00.000Z');
    expect(at({ 'retry-after': '120' })).toBe('2026-11-22T12:02:00.000Z');
    expect(at({})).toBe('2026-11-22T12:01:00.000Z');
    expect(at({ 'ratelimit-reset': String(now.getTime() / 1000 + 10 * 86_400) })).toBe('2026-11-23T12:00:00.000Z');
  });

  it('a posted post links to the account by its permanent id', () => {
    expect(kind(200)).toMatchObject({ url: 'https://bsky.app/profile/did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/post/3kabcdefghijk' });
  });
});

describe('renewing a Bluesky sign-in', () => {
  const connector = blueskyConnector();
  const account = { networkAccountId: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', handle: 'a.test', name: '', serverUrl: 'https://pds.test' };
  const answering = (status: number, body: unknown) => ({
    http: { request: async () => ({ status, headers: {}, body: Buffer.from(JSON.stringify(body)) }) },
    resolveTxt: async () => [],
    now: () => new Date(),
  });
  const refresh = (status: number, body: unknown) => connector.refresh(account, { accessJwt: 'a', refreshJwt: 'r' }, answering(status, body));

  it.each([
    [400, 'ExpiredToken'],
    [400, 'InvalidToken'],
    [401, 'AuthenticationRequired'],
    // An account Bluesky no longer knows: trying again will never work.
    [400, 'InvalidRequest'],
    [403, 'AccountNotFound'],
  ])('%i %s ends the sign-in: the person connects again', async (status, error) => {
    await expect(refresh(status, { error, message: 'Could not find user info' })).rejects.toBeInstanceOf(SignInEnded);
  });

  it.each([429, 500, 502, 503])('%i may be tried again, and ends nothing', async (status) => {
    const failed = await refresh(status, { error: 'X' }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).not.toBeInstanceOf(SignInEnded);
  });

  it('keeps the network\'s words on one line, so they cannot start a log line of their own', async () => {
    const failed = (await refresh(500, { error: 'X', message: 'first\n[worker] forged line' }).catch((error: unknown) => error)) as Error;
    expect(failed.message).not.toContain('\n');
  });
});

describe('a picture address from the person\'s server', () => {
  it('is kept only when it is a plain https address', () => {
    expect(pictureAddress('https://cdn.bsky.app/img/avatar/plain/did:plc:x/abc@jpeg')).toBe('https://cdn.bsky.app/img/avatar/plain/did:plc:x/abc@jpeg');
    for (const bad of ['http://cdn.test/a.png', 'https://a.test/x\u0000y', 'https://a.test/x"onerror="', 'https://user:pass@a.test/a.png', 'javascript:alert(1)', 'https://', `https://a.test/${'x'.repeat(1000)}`, 42, null]) {
      expect(pictureAddress(bad), String(bad)).toBeUndefined();
    }
  });
});
