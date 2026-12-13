import { describe, expect, it } from 'vitest';
import { SITE_PAGES } from './site-pages';
import { dayWords, exampleOf, hashOf, postCheck, LISTED_SERVERS_PATH, lookUpMastodon, lookupLine, MASTODON_LOOKUP_PATH, MASTODON_TOOL_HREF, MASTODON_TOOL_WORDS, readListedServers, serverInHash } from './site-tools';

/** A stand-in for the API: answers one call with a status and a body, and records what it was sent. */
function api(status: number, body: unknown) {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  const send = (async (url: string | URL, init?: RequestInit) => {
    sent.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { send, sent };
}

describe('the Mastodon lookup', () => {
  it('sends what was typed in the body, never in the address, and shows what the server said', async () => {
    const { send, sent } = api(200, { server: 'hachyderm.example', maxCharacters: 2263, stated: true });
    expect(await lookUpMastodon('  @ada@hachyderm.example ', send)).toEqual({ kind: 'found', limit: { server: 'hachyderm.example', maxCharacters: 2263, stated: true } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(MASTODON_LOOKUP_PATH);
    expect(sent[0]!.url).not.toContain('hachyderm');
    expect(sent[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(sent[0]!.init?.body))).toEqual({ server: '@ada@hachyderm.example' });
  });

  it('asks nothing for an empty field, and says so', async () => {
    const { send, sent } = api(200, {});
    expect(await lookUpMastodon('   ', send)).toEqual({ kind: 'empty' });
    expect(sent).toEqual([]);
    expect(lookupLine({ kind: 'empty' })).toEqual({ words: MASTODON_TOOL_WORDS.empty, problem: true });
  });

  it("shows the API's own sentence when it refuses, and its own words when the answer is odd or never comes", async () => {
    const sentence = "Builtiz couldn't read the limit of nobody.example. Nothing was saved. Check the address, or try again in 1 minute.";
    for (const status of [400, 422, 429]) {
      const state = await lookUpMastodon('nobody.example', api(status, { message: sentence }).send);
      expect(state).toEqual({ kind: 'refused', sentence });
      expect(lookupLine(state)).toEqual({ words: sentence, problem: true });
    }
    expect(await lookUpMastodon('x.example', api(500, { message: 'Internal server error' }).send)).toEqual({ kind: 'failed' });
    // An API without the route answers 404 with the framework's own words: never shown.
    expect(await lookUpMastodon('x.example', api(404, { message: 'Cannot POST /api/tools/mastodon-limit' }).send)).toEqual({ kind: 'failed' });
    expect(await lookUpMastodon('x.example', api(200, { limit: 500 }).send)).toEqual({ kind: 'failed' });
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await lookUpMastodon('x.example', offline)).toEqual({ kind: 'failed' });
    expect(lookupLine({ kind: 'failed' })).toEqual({ words: MASTODON_TOOL_WORDS.failed, problem: true });
  });

  it('keeps a shared lookup after the #, and reads back only a server name it can use', () => {
    expect(hashOf('infosec.exchange')).toBe('#server=infosec.exchange');
    expect(serverInHash(hashOf('infosec.exchange'))).toBe('infosec.exchange');
    expect(serverInHash(hashOf('@ada@hachyderm.example'))).toBe('@ada@hachyderm.example');
    for (const hash of ['', '#', '#server=', '#server=%E0%A4%A', '#other=x', `#server=${'a'.repeat(401)}`, '#server=a&b=c']) expect(serverInHash(hash), hash).toBeNull();
  });

  it('fills the page in with the listed server that has the longest limit, and says dates in words', () => {
    const servers = [
      { server: 'social.example', maxCharacters: 500, readAt: '2026-12-09T08:00:00.000Z' },
      { server: 'infosec.exchange', maxCharacters: 11000, readAt: '2026-12-09T08:00:00.000Z' },
      { server: 'hachyderm.example', maxCharacters: 2263, readAt: '2026-12-09T08:00:00.000Z' },
    ];
    expect(exampleOf(servers)?.server).toBe('infosec.exchange');
    expect(exampleOf([])).toBeNull();
    expect(dayWords('2026-12-09T23:59:00.000Z')).toBe('December 9, 2026');
    expect(dayWords('2026-12-09T23:59:00.000Z', true)).toBe('Dec 9, 2026');
  });
});

describe('checking a post against the limit', () => {
  const techhub = { server: 'techhub.social', maxCharacters: 3072 };

  it('says nothing for an empty box, and counts without a limit until one is shown', () => {
    expect(postCheck('', techhub)).toBeNull();
    expect(postCheck('  \n ', techhub)).toBeNull();
    expect(postCheck('Hello', null)).toEqual({ words: '5 characters. Look up a Mastodon server to see if it fits.', over: false });
    expect(postCheck('a', null)?.words).toMatch(/^1 character\./);
  });

  it('counts the way Mastodon does: each link as 23, a mention as its @name', () => {
    const link = `See https://example.com/${'x'.repeat(200)}`;
    expect(postCheck(link, techhub)).toEqual({ words: '27 of 3,072 characters. It fits on techhub.social.', over: false });
    expect(postCheck('Thanks @ada@hachyderm.example', techhub)?.words).toBe('11 of 3,072 characters. It fits on techhub.social.');
  });

  it('says how much to cut when the post is over, at exactly the limit and one past it', () => {
    expect(postCheck('a'.repeat(500), { server: 'mastodon.social', maxCharacters: 500 })).toEqual({ words: '500 of 500 characters. It fits on mastodon.social.', over: false });
    expect(postCheck('a'.repeat(501), { server: 'mastodon.social', maxCharacters: 500 })).toEqual({ words: '501 of 500 characters. Cut 1 character to post it on mastodon.social.', over: true });
    expect(postCheck('a'.repeat(3200), techhub)?.words).toBe('3,200 of 3,072 characters. Cut 128 characters to post it on techhub.social.');
  });
});

describe("the page's list of servers", () => {
  it('reads the list from the API with the proxy secret, and draws none when there is no API', async () => {
    const listed = { servers: [{ server: 'hachyderm.example', maxCharacters: 2263, readAt: '2026-12-09T08:00:00.000Z' }] };
    const { send, sent } = api(200, listed);
    expect(await readListedServers({ API_URL: 'http://api.test', SITE_HOST: 'builtiz.com', PROXY_SECRET: 'secret' }, send)).toEqual(listed.servers);
    expect(sent[0]!.url).toBe(`http://api.test${LISTED_SERVERS_PATH}`);
    expect((sent[0]!.init?.headers as Record<string, string>)['x-builtiz-proxy-secret']).toBe('secret');
    // A copy with no public pages never asks.
    expect(await readListedServers({}, send)).toEqual([]);
    expect(await readListedServers({ API_URL: 'http://api.test' }, send)).toEqual([]);
    expect(sent).toHaveLength(1);
    // In development, the local API, as the proxy does.
    await readListedServers({ NODE_ENV: 'development', SITE_HOST: 'site.localhost' }, send);
    expect(sent[1]!.url).toBe(`http://localhost:3000${LISTED_SERVERS_PATH}`);
    // An API with no limits read yet answers an empty list: the page has no list until a redraw.
    expect(await readListedServers({ API_URL: 'http://api.test', SITE_HOST: 'builtiz.com' }, api(200, { servers: [] }).send)).toEqual([]);
  });

  it('keeps the last page when the API answers badly on a redraw, and builds or runs locally with no list', async () => {
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const site = { API_URL: 'http://api.test', SITE_HOST: 'builtiz.com' };
    const building = { ...site, NEXT_PHASE: 'phase-production-build' };
    for (const send of [api(503, { message: 'down' }).send, api(200, { servers: [{ server: 'x' }] }).send, offline]) {
      await expect(readListedServers(site, send)).rejects.toThrow(/last page drawn stays/);
      expect(await readListedServers(building, send)).toEqual([]);
      // A local copy has no earlier page to keep either, so it draws the page without the list.
      expect(await readListedServers({ ...site, NODE_ENV: 'development' }, send)).toEqual([]);
    }
  });

  it('is a page the site lists, so the footer and the sitemap reach it', () => {
    expect(SITE_PAGES).toContainEqual({ href: MASTODON_TOOL_HREF, label: 'Mastodon character limit', group: 'tools' });
  });
});
