import { expect, it, vi } from 'vitest';
import { BLUESKY_ENGAGEMENT_BATCH_SIZE, readBlueskyEngagement, type Http, type HttpAnswer } from '../src/index.js';

const first = 'at://did:plc:aaaaaaaaaaaaaaaaaaaaaaaa/app.bsky.feed.post/3k44deefqdk2g';
const second = 'at://did:web:sample.example/app.bsky.feed.post/3k44deefqdk2g';
const missing = 'at://did:plc:cccccccccccccccccccccccc/app.bsky.feed.post/3k44deefqdk2g';
const unexpected = 'at://did:plc:dddddddddddddddddddddddd/app.bsky.feed.post/3k44deefqdk2g';
const removed = 'at://did:plc:eeeeeeeeeeeeeeeeeeeeeeee/app.bsky.feed.post/3k44deefqdk2g';

function reply(json: unknown, status = 200): HttpAnswer {
  return { status, headers: {}, body: Buffer.from(JSON.stringify(json)) };
}

function serving(answer: HttpAnswer) {
  return { request: vi.fn<Http['request']>().mockResolvedValue(answer) };
}

it('reads only requested URIs and distinguishes zero from missing counts and posts', async () => {
  const http = serving(reply({
    posts: [
      { uri: unexpected, likeCount: 500, replyCount: 500 },
      { uri: second, $type: 'app.bsky.feed.defs#postView', likeCount: 0, replyCount: 1, repostCount: 2, quoteCount: 3, viewCount: 10 },
      { uri: removed, $type: 'app.bsky.feed.defs#notFoundPost', notFound: true, likeCount: 0 },
      { uri: first, likeCount: 4, repostCount: 0, quoteCount: 2 },
      { uri: second, likeCount: 6 },
    ],
  }));

  await expect(readBlueskyEngagement(http, [first, second, removed, missing, first])).resolves.toEqual({
    kind: 'read',
    posts: new Map([
      [first, { likes: 4, replies: null, reposts: 0, quotes: 2 }],
      [second, { likes: 0, replies: 1, reposts: 2, quotes: 3 }],
      [removed, null],
      [missing, null],
    ]),
  });
  const request = http.request.mock.calls[0]![0];
  expect(http.request).toHaveBeenCalledOnce();
  const url = new URL(request.url);
  expect(url.origin + url.pathname).toBe('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts');
  expect(Array.from(url.searchParams.keys())).toEqual(['uris', 'uris', 'uris', 'uris']);
  expect(url.searchParams.getAll('uris')).toEqual([first, second, removed, missing]);
  expect(request.method).toBe('GET');
  expect(request.headers).toBeUndefined();
  expect(request.timeoutMs).toBe(5_000);
  expect(request.maxBytes).toBe(1_000_000);
});

it('caps a call at 25 distinct valid record URIs, omitting invalid IDs and later valid ones', async () => {
  const uris = [...'abcdefghijklmnopqrstuvwxyz'].map(letter => first.slice(0, -1) + letter);
  const invalid = [
    null, '', 'https://example.invalid', 'at://sample.example/app.bsky.feed.post/3k44deefqdk2g',
    first.replace('/app.bsky.feed.post/', '/app.bsky.actor.profile/'),
    first.replace('did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', 'did:web:..'),
    first + '?param=value', first + '#fragment', first + '/extra', first + '\n',
  ];
  const http = serving(reply({ posts: [] }));
  const input = [...invalid, uris[0]!, ...uris];
  const expected = uris.slice(0, BLUESKY_ENGAGEMENT_BATCH_SIZE);

  await expect(readBlueskyEngagement(http, input)).resolves.toEqual({
    kind: 'read', posts: new Map(expected.map(uri => [uri, null])),
  });
  expect(http.request).toHaveBeenCalledOnce();
  expect(new URL(http.request.mock.calls[0]![0].url).searchParams.getAll('uris')).toEqual(expected);
});

it('avoids sending anything when there is no usable stored ID', async () => {
  const http = serving(reply({ posts: [] }));
  await expect(readBlueskyEngagement(http, [null, 'missing-id'])).resolves.toEqual({ kind: 'read', posts: new Map() });
  expect(http.request).not.toHaveBeenCalled();
});

it('treats malformed, negative, fractional, and unsafe count values as absent', async () => {
  const http = serving(reply({
    posts: [{ uri: first, likeCount: '4', replyCount: -1, repostCount: 2.5, quoteCount: Number.MAX_SAFE_INTEGER + 1 }],
  }));
  await expect(readBlueskyEngagement(http, [first])).resolves.toEqual({
    kind: 'read', posts: new Map([[first, { likes: null, replies: null, reposts: null, quotes: null }]]),
  });
});

it.each([301, 401, 403, 404, 429, 503])('treats a batch HTTP %i as unavailable with no second request', async (status) => {
  const http = serving({
    ...reply({ posts: [{ uri: first, likeCount: 99 }] }, status),
    headers: { location: 'https://example.invalid' },
  });
  await expect(readBlueskyEngagement(http, [first])).resolves.toEqual({ kind: 'unavailable', reason: 'http', status });
  expect(http.request).toHaveBeenCalledOnce();
});

it.each(['{', '{"posts": {}}', 'null'])('treats a malformed successful response as a batch error (%s)', async (json) => {
  const http = serving({ status: 200, headers: {}, body: Buffer.from(json) });
  await expect(readBlueskyEngagement(http, [first])).resolves.toEqual({ kind: 'unavailable', reason: 'invalid_response' });
});

it('forwards cancellation to the guarded transport and treats transport failures as unavailable', async () => {
  const { signal } = new AbortController();
  const http = { request: vi.fn<Http['request']>().mockRejectedValue(new Error('network timeout')) };
  await expect(readBlueskyEngagement(http, [first], signal)).resolves.toEqual({ kind: 'unavailable', reason: 'request_failed' });
  expect(http.request).toHaveBeenCalledOnce();
  expect(http.request.mock.calls[0]![0].signal).toBe(signal);
});
