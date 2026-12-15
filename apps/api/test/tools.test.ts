import { HttpFailure, type Http, type HttpRequest } from '@builtiz/connectors';
import { isListedMastodonServers, isMastodonLimit } from '@builtiz/contracts';
import { mastodonServerLimits, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LISTED_SERVERS, readServerLimit, refreshListedServers } from '../src/mastodon-limits.js';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { createNetworks } from '../src/networks/networks.js';
import { LOOKUPS_PER_MINUTE, ToolsController } from '../src/tools.controller.js';
import { freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

/**
 * The public pages' free tool "Mastodon character limit by server": a lookup anyone may use with no account, and the
 * page's list of servers, each limit read from the server itself and kept with its date. Real Postgres, no mocks of
 * it; the Mastodon servers are a stand-in.
 */

const SECRET = 'a-proxy-secret-for-tests-only-0123456789';
let handle: DbHandle;
let queue: Queue;
let api: TestApp;

/** A stand-in for the internet: Mastodon servers answer from this list. Every call is recorded. */
const servers = new Map<string, { status: number; body: unknown } | 'slow'>();
const called: string[] = [];
/** While set, every server waits for it before answering: a test holds a read in the background where it wants it. */
let answersWait: Promise<void> | undefined;
let letAnswersGo = () => {};
const fakeHttp: Http = {
  async request(call: HttpRequest) {
    called.push(call.url);
    await answersWait;
    const found = servers.get(call.url);
    if (found === 'slow') return new Promise(() => {});
    if (!found) throw new HttpFailure(false, 'not reachable');
    return { status: found.status, headers: {}, body: Buffer.from(JSON.stringify(found.body)) };
  },
};
// A Mastodon 4 answer, as `/api/v2/instance` gives it (cut to what the reader uses).
const said = (limit: number) => ({ status: 200, body: { domain: 'example', version: '4.3.0', configuration: { statuses: { max_characters: limit } } } });

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  // Behind the web app's proxy, as on the hosted copy: only then is the visitor's address believed.
  api = await testApp(handle, queue, { proxySecrets: [SECRET], networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }, fakeHttp) });
});

beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${mastodonServerLimits}`);
  servers.clear();
  called.length = 0;
  answersWait = undefined;
});

// A test that fails while it holds the servers' answers must not leave a read hanging: it would time the next step
// out and hide the real failure.
afterEach(() => {
  letAnswersGo();
  answersWait = undefined;
});

afterAll(async () => {
  await api.app.get(ToolsController).refreshListed();
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

/** A lookup from a browser on the site, through the proxy, from one visitor's address. No cookie. */
function lookUp(body: unknown, address = '203.0.113.7') {
  return request(api.app.getHttpServer())
    .post('/api/tools/mastodon-limit')
    .set('x-builtiz-proxy-secret', SECRET)
    .set('x-builtiz-client-ip', address)
    .set('origin', api.config.appUrl)
    .send(body as object);
}

function listed() {
  return request(api.app.getHttpServer()).get('/api/tools/mastodon-limits').set('x-builtiz-proxy-secret', SECRET);
}

describe('looking up one server', () => {
  it("answers a server's own limit with no account, from a name, a link or an address on it", async () => {
    servers.set('https://hachyderm.example/api/v2/instance', said(2263));
    for (const typed of ['hachyderm.example', 'https://Hachyderm.example/@ada', '@ada@hachyderm.example']) {
      const answer = await lookUp({ server: typed });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(isMastodonLimit(answer.body)).toBe(true);
      expect(answer.body).toEqual({ server: 'hachyderm.example', maxCharacters: 2263, stated: true });
    }
    // Read once, then kept for everyone: the server was asked once.
    expect(called.filter((url) => url.startsWith('https://hachyderm.example/'))).toHaveLength(1);
    // Nothing a visitor typed is stored.
    expect(await handle.db.select().from(mastodonServerLimits)).toEqual([]);
  });

  it('says when an older server does not state its limit, and gives Mastodon\'s own', async () => {
    servers.set('https://old.example/api/v1/instance', { status: 200, body: { uri: 'old.example', version: '3.5.0' } });
    const answer = await lookUp({ server: 'old.example' });
    expect(answer.body).toEqual({ server: 'old.example', maxCharacters: 500, stated: false });
  });

  it('refuses in words what is not a server name, and a server that does not answer', async () => {
    for (const body of [{ server: 'not an address' }, { server: '127.0.0.1' }, { server: 'localhost' }, { server: 'a'.repeat(401) }, {}, ['x'], { server: 7 }]) {
      const answer = await lookUp(body);
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(answer.body.message).toBe("Builtiz couldn't read that Mastodon address. Nothing was saved. Type an address like @name@mastodon.social, or only its end, like mastodon.social.");
    }
    const nobody = await lookUp({ server: 'nobody.example' });
    expect(nobody.status).toBe(422);
    expect(nobody.body.message).toBe("Builtiz couldn't read the limit of nobody.example. Nothing was saved. Check the address, or try again in 1 minute.");
  });

  // The routes get the guarded client from `createNetworks` (src/networks/networks.ts); this app under test gets the fake one.
  it('with the guarded client, never calls an address inside our own network', async () => {
    const refusals: string[] = [];
    const guarded = guardedHttp();
    const watched: Http = {
      request: (call) =>
        guarded.request(call).catch((error: unknown) => {
          refusals.push(error instanceof Error ? error.message : String(error));
          throw error;
        }),
    };
    // "localhost" passes no name check here on purpose: only the guard, after the name lookup, can refuse it.
    expect(await readServerLimit(watched, 'localhost')).toBeUndefined();
    expect(refusals).toEqual(['the address is inside a private network', 'the address is inside a private network']);
  });

  it('takes a lookup only from the site, and limits lookups from one address', async () => {
    servers.set('https://busy.example/api/v2/instance', said(500));
    const elsewhere = await request(api.app.getHttpServer())
      .post('/api/tools/mastodon-limit')
      .set('x-builtiz-proxy-secret', SECRET)
      .set('origin', 'https://elsewhere.example')
      .send({ server: 'busy.example' });
    expect(elsewhere.status).toBe(403);
    for (let n = 0; n < LOOKUPS_PER_MINUTE; n++) expect((await lookUp({ server: 'busy.example' }, '198.51.100.9')).status).toBe(200);
    const over = await lookUp({ server: 'busy.example' }, '198.51.100.9');
    expect(over.status).toBe(429);
    expect(over.headers['retry-after']).toBe('60');
    expect(over.body.message).toBe('Builtiz got many lookups from here in the last minute. Nothing was saved. Try again in 1 minute.');
    // Another visitor is not held back.
    expect((await lookUp({ server: 'busy.example' }, '198.51.100.10')).status).toBe(200);
  });
});

describe("the page's list of servers", () => {
  it('reads every listed server the first time, keeps each limit a server stated with its date, and lists them by name', async () => {
    servers.set('https://one.example/api/v2/instance', said(1000));
    servers.set('https://two.example/api/v2/instance', said(500));
    servers.set('https://three.example/api/v1/instance', { status: 200, body: { uri: 'three.example' } });
    const outcome = await refreshListedServers(handle.db, fakeHttp, { servers: ['two.example', 'one.example', 'three.example', 'gone.example'] });
    expect(outcome).toEqual({ read: 2, notRead: 2 });
    const rows = await handle.db.select().from(mastodonServerLimits);
    // A limit Mastodon assumed is never stored as the server's: three.example and gone.example keep only when they were asked.
    expect(rows.map((row) => [row.server, row.maxCharacters, row.readAt !== null]).sort()).toEqual([
      ['gone.example', null, false],
      ['one.example', 1000, true],
      ['three.example', null, false],
      ['two.example', 500, true],
    ]);
  });

  it('asks a server again only once its limit is a day old, or an hour after it did not answer, and keeps the last limit when it fails', async () => {
    servers.set('https://one.example/api/v2/instance', said(1000));
    const list = ['one.example', 'gone.example'];
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    called.length = 0;
    // Nothing is due yet.
    expect(await refreshListedServers(handle.db, fakeHttp, { servers: list })).toEqual({ read: 0, notRead: 0 });
    expect(called).toEqual([]);
    // A day on, one.example is due; gone.example was asked again after its hour. Both fail this time.
    await handle.db.execute(sql`update mastodon_server_limits set read_at = read_at - interval '1 day 1 second', tried_at = tried_at - interval '1 day 1 second'`);
    const [before] = await handle.db.select().from(mastodonServerLimits).where(sql`server = 'one.example'`);
    servers.clear();
    expect(await refreshListedServers(handle.db, fakeHttp, { servers: list })).toEqual({ read: 0, notRead: 2 });
    const [after] = await handle.db.select().from(mastodonServerLimits).where(sql`server = 'one.example'`);
    expect(after?.maxCharacters).toBe(1000);
    expect(after?.readAt).toEqual(before?.readAt);
    expect(after!.triedAt.getTime()).toBeGreaterThan(before!.triedAt.getTime());
    // Asked just now and still failing: not asked again within the hour.
    called.length = 0;
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    expect(called).toEqual([]);
  });

  it('asks again at its own boundaries: not 59 minutes after a miss, but 61; not 23 hours 59 minutes after a read, but a day and 1 minute', async () => {
    servers.set('https://one.example/api/v2/instance', said(1000));
    const list = ['one.example', 'gone.example'];
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    const asked = () => [...new Set(called.map((url) => new URL(url).host))].sort();
    called.length = 0;
    await handle.db.execute(sql`update mastodon_server_limits set tried_at = tried_at - interval '59 minutes', read_at = read_at - interval '23 hours 59 minutes'`);
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    expect(asked()).toEqual([]);
    // 61 minutes after the miss, gone.example is due; one.example's limit is not a day old yet.
    await handle.db.execute(sql`update mastodon_server_limits set tried_at = tried_at - interval '2 minutes'`);
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    expect(asked()).toEqual(['gone.example']);
    // A day and 1 minute after the read (and over an hour since it was asked), one.example is due.
    called.length = 0;
    await handle.db.execute(sql`update mastodon_server_limits set read_at = read_at - interval '2 minutes' where server = 'one.example'`);
    await refreshListedServers(handle.db, fakeHttp, { servers: list });
    expect(asked()).toEqual(['one.example']);
  });

  it('reports limits it read but could not save, so the list never stays old unseen', async () => {
    servers.set('https://one.example/api/v2/instance', said(1000));
    let statements = 0;
    // The first statement (which servers are due) runs; every save after it is refused.
    const refusing = new Proxy(handle.db, {
      get(target, key) {
        if (key === 'execute') return (query: Parameters<typeof target.execute>[0]) => (statements++ === 0 ? target.execute(query) : Promise.reject(new Error('permission denied')));
        return Reflect.get(target, key, target);
      },
    });
    await expect(refreshListedServers(refusing, fakeHttp, { servers: ['one.example', 'gone.example'] })).rejects.toThrow('2 of 2 Mastodon server limits were read but not saved.');
  });

  it('counts only an answer shaped like Mastodon\'s, and gives a server 5 seconds in all', async () => {
    // Any site answers some JSON: an empty object, a list, or an app's own JSON is not a Mastodon server.
    for (const body of [{}, [], { error: 'not found' }, { configuration: { statuses: { max_characters: 500 } } }]) {
      servers.set('https://other.example/api/v2/instance', { status: 200, body });
      servers.set('https://other.example/api/v1/instance', { status: 200, body });
      expect(await readServerLimit(fakeHttp, 'other.example'), JSON.stringify(body)).toBeUndefined();
    }
    // The older address shares the time the first one used: with too little left, it is not asked.
    const timeouts: number[] = [];
    const late: Http = {
      request: async (call) => {
        timeouts.push(call.timeoutMs ?? 0);
        await new Promise((resolve) => setTimeout(resolve, 700));
        throw new Error('timed out');
      },
    };
    expect(await readServerLimit(late, 'tarpit.example', 1_000)).toBeUndefined();
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]).toBeLessThanOrEqual(1_000);
  });

  it('never waits longer than its cap for a slow server, and stores nothing that came after it', async () => {
    servers.set('https://slow.example/api/v2/instance', 'slow');
    servers.set('https://quick.example/api/v2/instance', said(700));
    const started = Date.now();
    expect(await refreshListedServers(handle.db, fakeHttp, { servers: ['slow.example', 'quick.example'], capMs: 200 })).toEqual({ read: 1, notRead: 0 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect((await handle.db.select().from(mastodonServerLimits)).map((row) => row.server)).toEqual(['quick.example']);
  });

  it('answers the listed servers that have a limit, by name, and starts a read of those that are due', async () => {
    const [first, second] = LISTED_SERVERS;
    servers.set(`https://${first}/api/v2/instance`, said(500));
    servers.set(`https://${second}/api/v2/instance`, said(2263));
    // Before any read, the list is empty, and the call starts one. The servers answer only when let, so the read it
    // starts cannot finish before the answer is drawn; the answer never waits for it either.
    answersWait = new Promise((resolve) => (letAnswersGo = resolve));
    const empty = await listed();
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body).toEqual({ servers: [] });
    // The read did start: it is waiting at the server (it may first ask the database which servers are due).
    await expect.poll(() => called).toContain(`https://${first}/api/v2/instance`);
    letAnswersGo();
    // The read the call started, not a new one (one started in the last minute is the one answered).
    const started = api.app.get(ToolsController).refreshListed();
    expect(started).toBeDefined();
    await started;
    const full = await listed();
    expect(isListedMastodonServers(full.body)).toBe(true);
    expect(full.body.servers.map((one: { server: string; maxCharacters: number }) => [one.server, one.maxCharacters])).toEqual([
      [first, 500],
      [second, 2263],
    ]);
    // A server Builtiz does not list is never in the answer, even when a row holds it.
    await handle.db.execute(sql`insert into mastodon_server_limits (server, max_characters, read_at, tried_at) values ('typed.example', 900, now(), now())`);
    expect((await listed()).body.servers.map((one: { server: string }) => one.server)).not.toContain('typed.example');
  });
});
