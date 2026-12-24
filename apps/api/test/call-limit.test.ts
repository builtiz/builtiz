import type { DbHandle } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressKey, callLimits } from '../src/call-limit.js';
import { TOO_MANY_REQUESTS } from '../src/request-limit.js';
import { HealthController, keptFor, READY_KEPT_MS, readyReader } from '../src/health.controller.js';
import { createQueue } from '@builtiz/queue';
import { HttpFailure } from '@builtiz/connectors';
import request from 'supertest';
import { createNetworks } from '../src/networks/networks.js';
import { TOO_MANY_FREE_CALLS } from '../src/mcp-server.js';
import { LOOKUPS_PER_MINUTE } from '../src/tools.controller.js';
import { freshDb, forgetEveryone, TEST_APP_URL, TEST_PASSWORD, TEST_TOKEN_KEYS, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp | undefined;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table call_limits`);
});
afterAll(async () => {
  await api?.close();
  await queue.stop();
  await handle.pool.end();
});

const rows = async () => (await handle.db.execute<{ key: string; calls: number }>(sql`select key, calls from call_limits order by key`)).rows;

describe('The count of calls, in Postgres', () => {
  it('lets the limit through and refuses the next, with the seconds until the window ends', async () => {
    const limits = callLimits(handle.db);
    for (let call = 0; call < 3; call += 1) expect(await limits.take('k', 3, 60)).toEqual({ allowed: true });
    const refused = await limits.take('k', 3, 60);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.retryAfterSeconds).toBeGreaterThan(55);
      expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
    // Another key is another count.
    expect(await limits.take('other', 3, 60)).toEqual({ allowed: true });
  });

  it('counts calls made at the same moment exactly: of 30 at once, the limit of 10 pass', async () => {
    const limits = Array.from({ length: 3 }, () => callLimits(handle.db));
    const answers = await Promise.all(Array.from({ length: 30 }, (_, at) => limits[at % 3]!.take('k', 10, 60)));
    expect(answers.filter((answer) => answer.allowed)).toHaveLength(10);
  });

  it('a second copy of the API, or the same one after a restart, shares the count', async () => {
    const first = callLimits(handle.db);
    await first.take('k', 2, 60);
    await first.take('k', 2, 60);
    // Nothing remembered: the count is the database's.
    const second = callLimits(handle.db);
    expect((await second.take('k', 2, 60)).allowed).toBe(false);
  });

  it('a refused caller costs the database nothing more: the row stops growing', async () => {
    const limits = callLimits(handle.db);
    for (let call = 0; call < 4; call += 1) await limits.take('k', 2, 60);
    expect(await rows()).toEqual([{ key: 'k', calls: 3 }]);
    expect(limits.refused('k')?.allowed).toBe(false);
    expect(limits.refused('other')).toBeUndefined();
    for (let call = 0; call < 50; call += 1) expect((await limits.take('k', 2, 60)).allowed).toBe(false);
    expect(await rows()).toEqual([{ key: 'k', calls: 3 }]);
  });

  it('starts again when the window has passed, by the database clock, and not a second before', async () => {
    await callLimits(handle.db).take('k', 1, 60);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '58 seconds'`);
    const before = await callLimits(handle.db).take('k', 1, 60);
    expect(before).toMatchObject({ allowed: false });
    // 2 seconds are left, said as 2 or 3: the stored time is kept to the millisecond, and a part of a second is rounded up.
    if (!before.allowed) expect(before.retryAfterSeconds).toBeLessThanOrEqual(3);
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 seconds'`);
    expect(await callLimits(handle.db).take('k', 1, 60)).toEqual({ allowed: true });
    expect(await rows()).toEqual([{ key: 'k', calls: 1 }]);
  });

  it('counts each message of a batch, and refuses a batch larger than the limit', async () => {
    const limits = callLimits(handle.db);
    expect(await limits.take('k', 5, 60, 3)).toEqual({ allowed: true });
    expect((await limits.take('k', 5, 60, 3)).allowed).toBe(false);
    expect((await callLimits(handle.db).take('big', 5, 60, 6)).allowed).toBe(false);
  });

  it('deletes rows untouched for two days, and keeps the rest', async () => {
    await handle.db.execute(sql`insert into call_limits (key, window_started_at, calls) values ('old', now() - interval '49 hours', 9), ('day', now() - interval '23 hours', 9)`);
    await callLimits(handle.db).take('k', 5, 60);
    await expect.poll(async () => (await rows()).map((row) => row.key)).toEqual(['day', 'k']);
  });

  it('keeps a failed cleanup free of private database detail and continues counting', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example/app?post=private-words';
    let calls = 0;
    const database = new Proxy(handle.db, {
      get(target, name) {
        if (name === 'execute') {
          return (...args: Parameters<typeof target.execute>) => {
            calls += 1;
            if (calls === 1) return Promise.reject(new Error(privateDetail));
            return target.execute(...args);
          };
        }
        const value = Reflect.get(target, name, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const lines: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      expect(await callLimits(database).take('cleanup-failure', 5, 60)).toEqual({ allowed: true });
      await expect.poll(() => lines).toEqual(['[limits] old counts were not deleted; it will try again later']);
      expect(lines.join('\n')).not.toContain(privateDetail);
      expect(await rows()).toContainEqual({ key: 'cleanup-failure', calls: 1 });
    } finally {
      error.mockRestore();
    }
  });

  it('keeps an address as a keyed hash, an IPv6 caller by its /64', () => {
    expect(addressKey('203.0.113.7', 's')).toMatch(/^address:[0-9a-f]{64}$/);
    expect(addressKey('2001:db8:1:2:aaaa::1', 's')).toBe(addressKey('2001:db8:1:2:bbbb::9', 's'));
    expect(addressKey('203.0.113.7', 's')).not.toBe(addressKey('203.0.113.7', 'another'));
  });
});

describe('Calls a minute to the API', () => {
  it('refuses a signed-in person past the limit with 429, a sentence and retry-after, and leaves another account alone', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 5, address: 100 } });
    const ada = await api.person();
    const bea = await api.person();
    // `person()` read /api/me once.
    for (let call = 0; call < 4; call += 1) await ada.agent.get('/api/drafts').expect(200);
    const refused = await ada.agent.post('/api/drafts').send({ title: '', text: 'one more' }).expect(429);
    expect(refused.body).toEqual({ message: TOO_MANY_REQUESTS });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(60);
    // Nothing was changed, and the other account is not slowed.
    const drafts = await bea.agent.get('/api/drafts').expect(200);
    expect(JSON.stringify(drafts.body)).not.toContain('one more');
    expect((await handle.db.execute(sql`select 1 from drafts where account_id = ${ada.accountId}`)).rows).toHaveLength(0);
    // The stored key holds no address.
    expect((await rows()).map((row) => row.key).sort()).toEqual([`account:${ada.accountId}`, `account:${bea.accountId}`].sort());
    await api.close();
    api = undefined;
  });

  it('a flood from one account: every refused call is answered from memory, with no count and no read of the sign-in', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 5, address: 100 } });
    const ada = await api.person();
    const bea = await api.person();
    const flood = await Promise.all(Array.from({ length: 200 }, () => ada.agent.get('/api/drafts')));
    expect(flood.filter((answer) => answer.status === 200).length).toBeLessThanOrEqual(4);
    expect(flood.every((answer) => answer.status === 200 || answer.status === 429)).toBe(true);
    const counted = (await rows()).find((row) => row.key === `account:${ada.accountId}`)!.calls;
    await Promise.all(Array.from({ length: 200 }, () => ada.agent.get('/api/drafts').expect(429)));
    expect((await rows()).find((row) => row.key === `account:${ada.accountId}`)!.calls).toBe(counted);
    await bea.agent.get('/api/drafts').expect(200);
    // The sign-in is not read again either: with its row gone from the database, the refused sign-in is still answered
    // 429 from memory (a read would find nobody and answer 401). Another cookie on the call changes nothing.
    const token = (await handle.db.execute<{ token: string }>(sql`select token from auth_sessions where user_id = ${ada.userId}`)).rows[0]!.token;
    await handle.db.execute(sql`delete from auth_sessions where user_id = ${ada.userId}`);
    await ada.agent.get('/api/drafts').expect(429);
    // A made-up cookie beside the real one does not get the flood past the memory: one whose name only ends like the
    // sign-in cookie's, and a second cookie of the very same name, before or after the real one.
    const real = `builtiz.session_token=${encodeURIComponent(`${token}.signature`)}`;
    const raw = (cookie: string) => request(api!.app.getHttpServer()).get('/api/drafts').set('cookie', cookie);
    await raw(`x_session_token=${Date.now()}; ${real}`).expect(429);
    await raw(`builtiz.session_token=made-up.sig; ${real}`).expect(429);
    await raw(`${real}; builtiz.session_token=made-up.sig`).expect(429);
    // Nor do many made-up ones under the sign-in cookie's other name, which the library does not read.
    await raw(`${Array.from({ length: 40 }, (_, n) => `__Secure-builtiz.session_token=made-up-${n}.sig`).join('; ')}; ${real}`).expect(429);
    // A made-up sign-in alone is nobody: told to sign in, and nothing is remembered for it.
    await raw('builtiz.session_token=made-up.sig').expect(401);
    // Nothing is stored about the sign-in: the table holds the two accounts' counts only.
    expect((await rows()).map((row) => row.key).filter((key) => key.startsWith('account:')).sort()).toEqual([`account:${ada.accountId}`, `account:${bea.accountId}`].sort());
    expect((await rows()).some((row) => row.key.startsWith('sign-in:'))).toBe(false);
    await api.close();
    api = undefined;
  });

  it('counts a caller with no sign-in by address: open routes and calls told to sign in, never the health checks', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 3 } });
    const stranger = api.browser();
    for (let call = 0; call < 20; call += 1) await stranger.get('/api/healthz').expect(200);
    await stranger.get('/api/sign-in-options').expect(200);
    await stranger.get('/api/drafts').expect(401);
    await stranger.get('/api/drafts').set('cookie', 'better-auth.session_token=made-up').expect(401);
    const refused = await stranger.get('/api/drafts').expect(429);
    expect(refused.body).toEqual({ message: TOO_MANY_REQUESTS });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    await stranger.get('/api/sign-in-options').expect(429);
    await stranger.get('/api/healthz').expect(200);
    // A made-up sign-in is read, found to be nobody's, and refused by the address like the rest.
    await stranger.get('/api/drafts').set('cookie', 'better-auth.session_token=made-up').expect(429);
    // The people signed in behind the same address are not locked out by it: they are counted by account.
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '61 seconds'`);
    const ada = await api.person();
    for (let call = 0; call < 5; call += 1) await stranger.get('/api/drafts');
    await stranger.get('/api/drafts').expect(429);
    await ada.agent.get('/api/drafts').expect(200);
    await ada.agent.post('/api/drafts').send({ title: '', text: 'still works' }).expect(201);
    const keys = (await rows()).map((row) => row.key).filter((key) => !key.startsWith('account:'));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^api:address:[0-9a-f]{64}$/);
    await api.close();
    api = undefined;
  });

  it('behind the proxy, a call with no caller named is not counted by address: the proxy\'s own address is everyone\'s', async () => {
    const secret = 'a-proxy-secret-for-tests-only-0123456789';
    api = await testApp(handle, queue, { proxySecrets: [secret], requestLimits: { account: 100, address: 2 }, networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, { request: () => Promise.reject(new HttpFailure(false, 'not reachable')) }) });
    const through = () => request(api!.app.getHttpServer()).get('/api/sign-in-options').set('x-builtiz-proxy-secret', secret);
    // No address named (the web app's host does not say who called): never refused, and nothing is counted.
    for (let call = 0; call < 6; call += 1) await through().expect(200);
    // A caller cannot switch the count off for itself by sending the mark: the API sets and removes it.
    expect(await rows()).toEqual([]);
    for (let call = 0; call < 2; call += 1) await through().set('x-builtiz-client-ip', '203.0.113.7').set('x-builtiz-address-unnamed', '1').expect(200);
    await through().set('x-builtiz-client-ip', '203.0.113.7').set('x-builtiz-address-unnamed', '1').expect(429);
    // Another caller's address is another count, and the unnamed calls still pass.
    await through().set('x-builtiz-client-ip', '203.0.113.8').expect(200);
    await through().expect(200);
    // Without the proxy's secret nobody names an address: a call straight at the API that makes one up gets nothing
    // counted under it, so it cannot get the person at that address refused.
    for (let call = 0; call < 4; call += 1) await request(api!.app.getHttpServer()).get('/api/sign-in-options').set('x-builtiz-client-ip', '203.0.113.9');
    await through().set('x-builtiz-client-ip', '203.0.113.9').expect(200);
    await through().set('x-builtiz-client-ip', '203.0.113.9').expect(200);
    // The MCP server's free calls and the Mastodon tool leave an unnamed caller out too, instead of counting
    // everyone under the proxy's address.
    const mcp = () =>
      request(api!.app.getHttpServer())
        .post('/mcp')
        .set('x-builtiz-proxy-secret', secret)
        .set('accept', 'application/json, text/event-stream')
        .set('content-type', 'application/json')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'preview_post', arguments: { text: 'hi' } } });
    const before = (await rows()).length;
    await mcp();
    // No internet in this test: the stand-in reaches nothing, so a lookup that is let through answers in words.
    const lookup = () => request(api!.app.getHttpServer()).post('/api/tools/mastodon-limit').set('origin', TEST_APP_URL).set('x-builtiz-proxy-secret', secret).send({ server: 'mastodon.social' });
    const unnamed = await lookup();
    expect([401, 403, 429]).not.toContain(unnamed.status);
    expect((await rows()).filter((row) => row.key.startsWith('mcp:') || row.key.startsWith('mastodon-limit:'))).toEqual([]);
    expect((await rows()).length).toBe(before);
    // A named caller is counted by both, and cannot switch the count off by sending the mark.
    await mcp().set('x-builtiz-client-ip', '203.0.113.20').set('x-builtiz-address-unnamed', '1');
    expect((await lookup().set('x-builtiz-client-ip', '203.0.113.20').set('x-builtiz-address-unnamed', '1')).status).toBe(unnamed.status);
    expect((await rows()).filter((row) => row.key.startsWith('mcp:'))).toHaveLength(1);
    expect((await rows()).filter((row) => row.key.startsWith('mastodon-limit:'))).toHaveLength(1);
    await api.close();
    api = undefined;
  });

  it('with no proxy in front, a made-up address is never believed: every call counts under the connection\'s own', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 2 } });
    const direct = (made: string) => request(api!.app.getHttpServer()).get('/api/sign-in-options').set('x-builtiz-client-ip', made);
    await direct('203.0.113.9').expect(200);
    await direct('203.0.113.10').expect(200);
    await direct('203.0.113.11').expect(429);
    expect(await rows()).toHaveLength(1);
    // Nor is the "no caller named" mark: sent straight at the API it switches no count off.
    await request(api!.app.getHttpServer()).get('/api/sign-in-options').set('x-builtiz-address-unnamed', '1').expect(429);
    await api.close();
    api = undefined;
  });

  it('the status check is never counted or refused, so nobody can turn the uptime monitor\'s answer into 429', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 2 } });
    for (const path of ['/api/status', '/api/status/publishing']) {
      for (let call = 0; call < 6; call += 1) {
        expect([200, 503]).toContain((await request(api.app.getHttpServer()).get(path)).status);
      }
    }
    expect(await rows()).toEqual([]);
    await api.close();
    api = undefined;
  });

  it('the status check keeps its answer for a while, reads again after, and never keeps a read that failed', async () => {
    let clock = 0;
    let reads = 0;
    const status = keptFor(10_000, async () => (reads += 1), () => clock);
    expect(await Promise.all([status(), status(), status()])).toEqual([1, 1, 1]);
    clock = 9_999;
    expect(await status()).toBe(1);
    clock = 10_000;
    expect(await status()).toBe(2);
    let fail = true;
    const flaky = keptFor(10_000, async () => { if (fail) throw new Error('down'); return 'ok'; }, () => clock);
    await expect(flaky()).rejects.toThrow('down');
    fail = false;
    expect(await flaky()).toBe('ok');
    // Off (tests, by default): every call reads.
    const each = keptFor(0, async () => (reads += 1));
    expect([await each(), await each()]).toEqual([3, 4]);
    // Wired: the real API's status check answers from what it kept.
    api = await testApp(handle, queue, { statusKeptMs: 10_000 });
    const first = await request(api.app.getHttpServer()).get('/api/status');
    await handle.db.execute(sql`alter table posts rename to posts_away`);
    try {
      // The ordinary deployment check never reads confirmation counts. A cold strict read must fail closed.
      const cold = await request(api.app.getHttpServer()).get('/api/status/publishing').expect(503);
      expect(cold.body.problems).toEqual(['The database did not answer.']);
      expect((await request(api.app.getHttpServer()).get('/api/status')).body).toEqual(first.body);
    } finally {
      await handle.db.execute(sql`alter table posts_away rename to posts`);
    }
    // The failed read was not cached. A successful read now fills the separate confirmation cache.
    const strict = await request(api.app.getHttpServer()).get('/api/status/publishing');
    expect(strict.body.postingService).toEqual(first.body.postingService);
    await handle.db.execute(sql`alter table posts rename to posts_away`);
    try {
      expect((await request(api.app.getHttpServer()).get('/api/status/publishing')).body).toEqual(strict.body);
      expect((await request(api.app.getHttpServer()).get('/api/status')).body).toEqual(first.body);
    } finally {
      await handle.db.execute(sql`alter table posts_away rename to posts`);
    }
    await api.close();
    api = undefined;
  });

  it('the readiness check keeps its answer for 2 seconds, a failing one too, so a flood of it costs one read', async () => {
    let clock = 0;
    let reads = 0;
    let up = true;
    const counting = new Proxy(handle.db, {
      get(target, name) {
        if (name === 'execute') return () => ((reads += 1), up ? Promise.resolve({ rows: [] }) : Promise.reject(new Error('down')));
        const value = Reflect.get(target, name, target) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    const ready = readyReader(counting, READY_KEPT_MS, () => clock);
    expect(await Promise.all([ready(), ready(), ready()])).toEqual([true, true, true]);
    clock = READY_KEPT_MS - 1;
    expect(await ready()).toBe(true);
    expect(reads).toBe(1);
    // The database goes away: seen at the next read, and that answer is kept as long.
    up = false;
    clock = READY_KEPT_MS;
    expect(await Promise.all([ready(), ready(), ready()])).toEqual([false, false, false]);
    clock = 2 * READY_KEPT_MS - 1;
    expect(await ready()).toBe(false);
    expect(reads).toBe(2);
    up = true;
    clock = 2 * READY_KEPT_MS;
    expect(await ready()).toBe(true);
    expect(READY_KEPT_MS).toBe(2_000);
    // Wired: the real API (its status answer kept) answers readiness from what it kept, while the route still says 503 when it is down.
    const health = new HealthController(counting, 10_000);
    reads = 0;
    for (let call = 0; call < 5; call += 1) expect(await health.readyz()).toEqual({ status: 'ok' });
    expect(reads).toBe(1);
    const down = new HealthController(new Proxy(counting, { get: (target, name) => (name === 'execute' ? () => ((reads += 1), Promise.reject(new Error('down'))) : Reflect.get(target, name, target)) }), 10_000);
    reads = 0;
    for (let call = 0; call < 5; call += 1) await expect(down.readyz()).rejects.toMatchObject({ status: 503 });
    expect(reads).toBe(1);
  });

  it('a count that cannot be made answers 503 with a sentence: the API\'s routes, connect tries and the Mastodon tool', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 100 } });
    const ada = await api.person();
    const plain = await testApp(handle, queue, { keepCounts: true });
    const bea = await plain.person();
    await handle.db.execute(sql`alter table call_limits rename to call_limits_away`);
    try {
      const refused = await ada.agent.get('/api/drafts').expect(503);
      expect(refused.body.message).toBe("Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
      const connect = await bea.agent.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: 'abcd-abcd-abcd-abcd' }).expect(503);
      expect(connect.body.message).toBe("Builtiz couldn't answer this right now. Nothing was connected. Try again in 1 minute.");
      const lookup = await plain.browser().post('/api/tools/mastodon-limit').send({ server: 'mastodon.social' }).expect(503);
      expect(lookup.body.message).toBe("Builtiz couldn't answer this right now. Nothing was saved. Try again in 1 minute.");
    } finally {
      await handle.db.execute(sql`alter table call_limits_away rename to call_limits`);
    }
    await ada.agent.get('/api/drafts').expect(200);
    await plain.close();
    await api.close();
    api = undefined;
  });

  it('a restart keeps the count: a new API on the same database still refuses', async () => {
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 2 } });
    await api.browser().get('/api/sign-in-options').expect(200);
    await api.browser().get('/api/sign-in-options').expect(200);
    await api.close();
    api = await testApp(handle, queue, { requestLimits: { account: 100, address: 2 }, keepCounts: true });
    await api.browser().get('/api/sign-in-options').expect(429);
    await api.close();
    api = undefined;
  });

  it('the real API counts, with numbers no person reaches', async () => {
    api = await testApp(handle, queue, { requestLimits: 'default' });
    const ada = await api.person();
    await ada.agent.get('/api/drafts').expect(200);
    expect((await rows()).find((row) => row.key === `account:${ada.accountId}`)?.calls).toBe(2);
    await handle.db.execute(sql`update call_limits set calls = 600 where key = ${`account:${ada.accountId}`}`);
    await ada.agent.get('/api/drafts').expect(429);
    await api.close();
    api = undefined;
  });
});

describe('Counts that used to live in memory', () => {
  const freeCall = () =>
    request(api!.app.getHttpServer())
      .post('/mcp')
      .set('accept', 'application/json, text/event-stream')
      .set('content-type', 'application/json')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'preview_post', arguments: { text: 'hi' } } });
  const refusedInWords = (answer: { text: string }) => answer.text.includes(TOO_MANY_FREE_CALLS);

  it('MCP calls without sign-in: a restart keeps the count, under a key that holds no address', async () => {
    api = await testApp(handle, queue, { mcpLimits: { freePerMinute: 2 } });
    expect(refusedInWords(await freeCall())).toBe(false);
    expect(refusedInWords(await freeCall())).toBe(false);
    await api.close();
    api = await testApp(handle, queue, { mcpLimits: { freePerMinute: 2 }, keepCounts: true });
    const third = await freeCall();
    expect(refusedInWords(third)).toBe(true);
    expect(Number(third.headers['retry-after'])).toBeLessThanOrEqual(60);
    const keys = (await rows()).map((row) => row.key);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^mcp:address:[0-9a-f]{64}$/);
    await api.close();
    api = undefined;
  });

  it('connect tries: the eleventh in 5 minutes is refused after a restart too', async () => {
    api = await testApp(handle, queue);
    const ada = await api.person();
    await handle.db.execute(sql`insert into call_limits (key, window_started_at, calls) values (${`connect:${ada.accountId}`}, now() - interval '4 minutes', 10)`);
    await api.close();
    api = await testApp(handle, queue, { keepCounts: true });
    const again = api.browser();
    await again.post('/api/auth/sign-in/email').send({ email: ada.email, password: TEST_PASSWORD }).expect(200);
    const refused = await again.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: 'abcd-abcd-abcd-abcd' }).expect(429);
    expect(refused.body.problem).toBe('too_many_tries');
    // The 5 minutes pass: tries count from 1 again.
    await handle.db.execute(sql`update call_limits set window_started_at = now() - interval '301 seconds'`);
    await api.close();
    api = await testApp(handle, queue, { keepCounts: true });
    const later = api.browser();
    await later.post('/api/auth/sign-in/email').send({ email: ada.email, password: TEST_PASSWORD }).expect(200);
    expect((await later.post('/api/social-accounts/bluesky').send({ handle: 'builder.test', appPassword: 'abcd-abcd-abcd-abcd' })).status).not.toBe(429);
    await api.close();
    api = undefined;
  });

  it('the free Mastodon tool: lookups from one address are counted in the database', async () => {
    // No internet: the stand-in reaches nothing. The count is made before any server is read.
    const networks = () => createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, { request: () => Promise.reject(new HttpFailure(false, 'not reachable')) });
    api = await testApp(handle, queue, { networks: networks() });
    const lookup = () => api!.browser().post('/api/tools/mastodon-limit').send({ server: 'mastodon.social' });
    await lookup();
    const [row] = await rows();
    expect(row?.key).toMatch(/^mastodon-limit:address:[0-9a-f]{64}$/);
    await handle.db.execute(sql`update call_limits set calls = ${LOOKUPS_PER_MINUTE}`);
    await api.close();
    api = await testApp(handle, queue, { keepCounts: true, networks: networks() });
    const refused = await lookup();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    await api.close();
    api = undefined;
  });
});
