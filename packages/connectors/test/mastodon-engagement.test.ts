import { expect, it, vi } from 'vitest';
import { readMastodonEngagement, type Http, type HttpAnswer } from '../src/index.js';

const server = 'https://social.example';
const statusId = '123456789012345678';
const accountId = '42@social.example';
const status = {
  id: statusId,
  account: { id: '42', acct: 'alice' },
  uri: `${server}/users/alice/statuses/${statusId}`,
  url: `${server}/@alice/${statusId}`,
  visibility: 'public',
  reblog: null,
  favourites_count: 0,
  replies_count: 1,
  reblogs_count: 2,
  quotes_count: 3,
};

function serving(data: unknown, code = 200) {
  const answer: HttpAnswer = { status: code, headers: { location: 'https://elsewhere.example' }, body: Buffer.from(JSON.stringify(data)) };
  return { request: vi.fn<Http['request']>().mockResolvedValue(answer) };
}

it('reads public counts with one bounded, unauthenticated GET on the stored server', async () => {
  const http = serving(status);
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({
    kind: 'available', favourites: 0, replies: 1, boosts: 2, acceptedQuotes: 3,
  });
  expect(http.request).toHaveBeenCalledExactlyOnceWith({
    method: 'GET',
    url: `${server}/api/v1/statuses/${statusId}`,
    timeoutMs: 5_000,
    maxBytes: 1_000_000,
    headers: { accept: 'application/json' },
  });
});

it('preserves zero and marks absent or invalid counts as null', async () => {
  const http = serving({ ...status, favourites_count: '1', replies_count: -1, reblogs_count: 0, quotes_count: undefined });
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({
    kind: 'available', favourites: null, replies: null, boosts: 0, acceptedQuotes: null,
  });
});

it.each([
  'http://social.example', 'https://Social.example', `${server}/`, `${server}/.`, `${server}/api`,
  `${server}?`, `${server}#`, `${server}:443`, `${server}:8443`, `${server}\n`, ` ${server}`,
  'https://@social.example', 'https://person:secret@social.example', 'https://social%2eexample',
  'https://social.example.', 'https://social..example', 'https://-social.example',
  'https://localhost', 'https://sub.localhost', 'https://127.0.0.1', 'https://[::1]',
])('rejects a noncanonical server (%j) before calling HTTP', async (url) => {
  const http = serving(status);
  await expect(readMastodonEngagement(http, url, statusId, `42@${url.slice('https://'.length)}`)).resolves.toEqual({ kind: 'missing' });
  expect(http.request).not.toHaveBeenCalled();
});

it.each([
  ['', accountId],
  ['../2', accountId],
  ['2?x=y', accountId],
  ['2\n', accountId],
  ['a'.repeat(65), accountId],
  [statusId, '42@elsewhere.example'],
  [statusId, '@social.example'],
  [statusId, '42@social.example@elsewhere.example'],
  [statusId, '42\n@social.example'],
])('rejects invalid stored status or account identity (%j, %j)', async (id, account) => {
  const http = serving(status);
  await expect(readMastodonEngagement(http, server, id, account)).resolves.toEqual({ kind: 'missing' });
  expect(http.request).not.toHaveBeenCalled();
});

it.each([
  { id: '123' },
  { id: Number(statusId) },
  { visibility: 'unlisted' },
  { visibility: 'private' },
  { visibility: 'direct' },
  { reblog: status },
  { reblog: undefined },
  { account: { id: '43', acct: 'alice' } },
  { account: { id: 42, acct: 'alice' } },
  { account: { id: '42', acct: 'alice@elsewhere.example' } },
  { uri: 'https://elsewhere.example/post' },
  { uri: 'https://sub.social.example/post' },
  { uri: 'https://social.example@elsewhere.example/post' },
  { uri: 'https://user@social.example/post' },
  { uri: undefined },
  { url: 'https://elsewhere.example/post' },
  { favourites_count: -1, replies_count: 1.5, reblogs_count: Number.MAX_SAFE_INTEGER + 1, quotes_count: null },
])('rejects statuses without usable public data (%j)', async (patch) => {
  const http = serving({ ...status, ...patch });
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({ kind: 'missing' });
  expect(http.request).toHaveBeenCalledOnce();
});

it.each([301, 302, 401, 403, 404, 410])('reports HTTP %i as missing without following redirects', async (code) => {
  const http = serving(status, code);
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({ kind: 'missing' });
  expect(http.request).toHaveBeenCalledOnce();
});

it.each([408, 429, 500, 503])('reports HTTP %i as temporarily unavailable', async (code) => {
  const http = serving(status, code);
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({ kind: 'unavailable' });
  expect(http.request).toHaveBeenCalledOnce();
});

it('reports invalid JSON and transport failures as unavailable', async () => {
  const http = serving(status);
  http.request
    .mockResolvedValueOnce({ status: 200, headers: {}, body: Buffer.from('<html>') })
    .mockRejectedValueOnce(new Error('connection timed out'));
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({ kind: 'unavailable' });
  await expect(readMastodonEngagement(http, server, statusId, accountId)).resolves.toEqual({ kind: 'unavailable' });
});

it('accepts verified address links without sending the lookup to the address domain', async () => {
  const http = serving(status);
  const home = 'https://ap.social.example';
  const account = '42@ap.social.example';
  expect((await readMastodonEngagement(http, home, statusId, account, 'alice@social.example')).kind).toBe('available');
  expect((await readMastodonEngagement(http, home, statusId, account, 'alice@ap.social.example')).kind).toBe('missing');
  expect((await readMastodonEngagement(http, home, statusId, account, null)).kind).toBe('missing');
  expect(http.request.mock.calls.map(([input]) => input.url)).toEqual(Array(3).fill(`${home}/api/v1/statuses/${statusId}`));
});
