import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { accounts, socialAccounts, socialAccountSecrets, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createNetworks } from '../src/networks/networks.js';
import { serverAppFor } from '../src/networks/server-apps.js';
import { freshSecrets, readStoredSecrets, renewQuietSignIns, saveConnection } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, testDatabaseUrl, TEST_TOKEN_KEYS } from './helpers.js';

// The scripts themselves, with real stored sign-ins and a loopback server that can answer
// HTTP 200 for a different user. Track requests even if the script later reports a failure.
const checks = {
  linkedin: () => import('../src/linkedin-live-check.js'),
  x: () => import('../src/x-live-check.js'),
  mastodon: () => import('../src/mastodon-live-check.js'),
  threads: () => import('../src/threads-live-check.js'),
  instagram: () => import('../src/instagram-live-check.js'),
  youtube: () => import('../src/youtube-live-check.js'),
  tiktok: () => import('../src/tiktok-live-check.js'),
};
type Network = keyof typeof checks;
let handle: DbHandle;
let queue: Queue;
let origin: string;
let person: string;
const calls: string[] = [];
const server = createServer((req, res) => {
  const path = new URL(req.url!, origin).pathname;
  calls.push(req.method + ' ' + path);
  const send = (body: object, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (path.endsWith('/api/v1/apps')) return send({ client_id: 'local', client_secret: 'test' });
  if (path.endsWith('/creator_info/query/')) return send({
    data: { creator_username: person === '22' ? 'other' : 'Maya', creator_nickname: 'Maya',
      privacy_level_options: ['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'],
      ...(person === 'conflicting-id' ? { open_id: '22' } : {}) }, error: { code: 'ok' },
  });
  if (path === '/token') return send({ access_token: 'renewed', expires_in: 3600 });
  if (path.endsWith('/oauth/token/')) return send({ open_id: '22', access_token: 'renewed', refresh_token: 'changed' });
  if (path.endsWith('/video/init/')) return send({ data: { publish_id: '123' }, error: { code: 'ok' } });
  if (path.endsWith('/status/fetch/')) return send({ data: { status: 'FAILED', fail_reason: 'video_pull_failed' }, error: { code: 'ok' } });
  if (path === '/refresh_access_token') {
    person = '22';
    return send({ access_token: 'renewed', expires_in: 5184000 });
  }
  if (req.method !== 'GET') return send({ error: 'unexpected request' }, 400);
  if (path.endsWith('/debug_token')) return send({ data: { is_valid: true, scopes: ['instagram_basic', 'instagram_content_publish'] } });
  if (path.endsWith('/tokeninfo')) return send({ scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly' });
  if (path.endsWith('/channels')) return send({ items: person === 'multiple' ? [{ id: '11' }, { id: '22' }] : [{ id: person }] });
  if (path.endsWith('/verify_credentials') && person === 'renamed') return send({ id: '11', username: 'other' });
  if (path.endsWith('/userinfo')) return send({ sub: person });
  if (path === '/2/users/me') return send({ data: { id: person } });
  return send({ id: person, username: 'maya' });
});
const argv = process.argv;
const interrupts = process.listeners('SIGINT');
beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const listener of process.listeners('SIGINT')) if (!interrupts.includes(listener)) process.off('SIGINT', listener);
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await queue.stop();
  await handle.pool.end();
});

async function connect(network: Network, overrides: Record<string, string> = {}) {
  const env = {
    DATABASE_URL: testDatabaseUrl(), TOKEN_KEYS: TEST_TOKEN_KEYS, [network.toUpperCase() + '_DEV_URL']: origin,
    TIKTOK_CLIENT_KEY: 'local', TIKTOK_CLIENT_SECRET: 'test', TIKTOK_AUDITED: 'off',
    X_POSTING_CLIENT_ID: 'local', X_POSTING_CLIENT_SECRET: 'test', THREADS_APP_ID: '', THREADS_APP_SECRET: '',
    INSTAGRAM_IMAGE_URL: origin + '/image.jpg', TIKTOK_VIDEO_URL: origin + '/video.mp4', VIDEO_FILE: fileURLToPath(import.meta.url),
  };
  const networks = createNetworks(env);
  const [owner] = await handle.db.insert(accounts).values({}).returning();
  const mastodon = network === 'mastodon';
  const serverUrl = mastodon ? origin + '/s/social.example' : '';
  if (mastodon) await serverAppFor(handle.db, networks, network, serverUrl, origin + '/return');
  const expires = Date.now() + 60 * 86_400_000;
  const saved = await saveConnection(handle.db, queue, networks, owner!.id, network, {
    account: { networkAccountId: mastodon ? '11@social.example' : '11', handle: mastodon ? 'maya@social.example' : 'maya', name: 'Maya', serverUrl },
    secrets: { accessToken: 'test', token: 'test', refreshToken: 'refresh', userId: '11', openId: '11', author: 'urn:li:person:11',
      expiresAt: network === 'x' ? new Date(expires).toISOString() : String(expires), ...overrides },
    signInEndsAt: null,
  });
  if (saved.kind !== 'connected') throw new Error(saved.kind);
  return { env, networks, saved };
}

async function run(network: Network, id: string, args: string[], overrides: Record<string, string> = {}) {
  const { env, saved } = await connect(network, overrides);
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubEnv('SOCIAL_ACCOUNT_ID', saved.row.id);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  class Exit extends Error { constructor(readonly code: number) { super(); } }
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Exit(code ?? 0); }) as never);
  process.argv = ['node', network + '-live-check', ...args];
  vi.resetModules();
  person = id;
  calls.length = 0;
  try {
    await checks[network]();
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    process.exitCode = error.code;
  }
  return { code: Number(process.exitCode ?? 0), output: output.mock.calls.flat().join('\n') };
}

it.each(Object.keys(checks) as Network[])('%s stops before sending if the network names a different account', async (network) => {
  const result = await run(network, '22', ['--post']);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.filter((call) => !call.startsWith('GET ') && !call.endsWith('/creator_info/query/'))).toEqual([]);
  expect(calls.some((call) => call.includes('playlistItems'))).toBe(false);
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain('selected');
  if (network === 'tiktok') expect(calls).toHaveLength(1);
});

it.each([
  ['linkedin', 'author', 'urn:li:person:22'], ['instagram', 'userId', '22'], ['tiktok', 'openId', '22'], ['threads', 'userId', '22'],
] as const)('%s refuses a different stored account before using its token', async (network, key, wrong) => {
  const result = await run(network, '11', ['--post'], { [key]: wrong });
  expect(result.code, result.output).toBe(1);
  expect(calls).toEqual([]);
});

it.each([0, 2])('Threads creates %i limit probes and never publishes without --post', async (count) => {
  const result = await run('threads', '11', count ? ['--limits'] : []);
  expect(result.code, result.output).toBe(0);
  expect(calls.filter((call) => !call.startsWith('GET '))).toEqual(Array(count).fill('POST /v1.0/11/threads'));
});

it.each([
  ['youtube', 'multiple'], ['mastodon', 'renamed'], ['tiktok', 'conflicting-id'],
] as const)('%s stops when only part of the identity matches', async (network, identity) => {
  const result = await run(network, identity, ['--post']);
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain('selected');
  expect(calls.filter((call) => call.startsWith('POST ') && !call.endsWith('/creator_info/query/'))).toEqual([]);
});

it.each(['threads', 'tiktok'] as const)('%s does not use a renewed sign-in naming another account', async (network) => {
  const result = await run(network, '11', ['--renew', '--post']);
  expect(result.code, result.output).toBe(1);
  expect(calls).toEqual(network === 'threads' ? ['GET /v1.0/me', 'GET /refresh_access_token', 'GET /v1.0/debug_token', 'GET /v1.0/me'] : ['POST /v2/oauth/token/']);
});

it('TikTok does not repeat a failed post even with --second-init', async () => {
  const result = await run('tiktok', '11', ['--post', '--second-init']);
  expect(result.code, result.output).toBe(1);
  expect(calls.filter((path) => path.endsWith('/video/init/'))).toHaveLength(1);
  expect(calls.at(-1)).toBe('POST /v2/post/publish/status/fetch/');
});

it.each([
  ['linkedin', '/rest/posts'], ['x', '/2/tweets'], ['mastodon', '/api/v1/statuses'], ['threads', '/11/threads'],
] as const)('%s can still try the selected account when it matches', async (network, path) => {
  // The test server refuses the actual send. Reaching it proves the check did not block a match.
  const result = await run(network, '11', ['--post']);
  expect(calls.some((call) => call.startsWith('POST ') && call.endsWith(path)), result.output).toBe(true);
});

it.each(['tiktok', 'youtube'] as const)('%s never saves a replacement sign-in for a different account', async (network) => {
  const { networks, saved } = await connect(network, { expiresAt: String(Date.now() - 1_000) });
  const id = saved.row.id;
  const before = await readStoredSecrets(handle.db, networks, id);
  person = '22';
  calls.length = 0;
  await expect(freshSecrets(handle.db, networks, saved.row)).rejects.toMatchObject({ problem: 'needs_reconnecting' });
  expect(await readStoredSecrets(handle.db, networks, id)).toEqual(before);

  await handle.db.update(socialAccountSecrets).set({ renewedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(socialAccountSecrets.socialAccountId, id));
  expect(await renewQuietSignIns(handle.db, networks)).toEqual({ renewed: 0, ended: 1, unread: 0 });
  expect(await readStoredSecrets(handle.db, networks, id)).toEqual(before);
  const [account] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
  expect(account?.status).toBe('needs_reconnecting');
  expect(calls.filter((call) => call.startsWith('POST '))).toEqual(Array(2).fill(network === 'youtube' ? 'POST /token' : 'POST /v2/oauth/token/'));
});
