import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { accounts, authSessions, authUsers, createDb, drafts, memberships, posts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountOf, ensureAccountFor } from '../src/sign-in/accounts.js';
import { nameDevice } from '../src/sign-in/devices.js';
import { SignedInGuard } from '../src/sign-in/signed-in.guard.js';
import { readSignInConfig } from '../src/sign-in/config.js';
import { issuePass, readPass } from '../src/sign-in/first-person.js';
import request from 'supertest';
import { announceFirstPersonCode } from '../src/sign-in/auth.js';
import { authSignInMethods } from '@builtiz/db';
import { forgetEveryone, freshDb, schedulePost, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp | undefined;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await api?.close();
  api = undefined;
  await forgetEveryone(handle);
});
afterAll(async () => {
  await api?.close();
  await queue.stop();
  await handle.pool.end();
});

describe('a person and their account', () => {
  it('each person gets one account of their own, once', async () => {
    api = await testApp(handle, queue);
    const one = await api.person();
    const two = await api.person();
    expect(one.accountId).not.toBe(two.accountId);
    expect(await ensureAccountFor(handle.db, one.userId)).toBe(one.accountId);
    expect(await handle.db.select().from(memberships)).toHaveLength(2);
    expect(await handle.db.select().from(accounts)).toHaveLength(2);
  });

  it('in "first person only", the first person takes the account that holds the drafts written before sign-in existed', async () => {
    const [earlier] = await handle.db.insert(accounts).values({}).returning();
    await handle.db.insert(drafts).values({ accountId: earlier!.id, title: 'From before sign-in' });
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const lines: string[] = [];
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    const owner = api.browser();
    await owner.post('/api/setup').send({ code: lines[0]!.match(/code: (\S+)$/)![1] }).expect(204);
    await owner.post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD, name: '' }).expect(200);
    await owner.get(api.linkSentTo('owner@builtiz.test')).expect(302);
    await owner.post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD }).expect(200);
    expect((await owner.get('/api/me').expect(200)).body.accountId).toBe(earlier!.id);
    expect((await owner.get('/api/drafts').expect(200)).body.drafts.map((d: { title: string }) => d.title)).toEqual(['From before sign-in']);
  });

  it('where anyone may create an account, nobody is given the drafts written before sign-in existed', async () => {
    const [earlier] = await handle.db.insert(accounts).values({}).returning();
    await handle.db.insert(drafts).values({ accountId: earlier!.id, title: 'From before sign-in' });
    api = await testApp(handle, queue, { signIn: { signUps: 'open' } });
    const stranger = await api.person();
    expect(stranger.accountId).not.toBe(earlier!.id);
    expect((await stranger.agent.get('/api/drafts').expect(200)).body.drafts).toEqual([]);
    // Nor does a later repair of a missing account hand them over.
    expect(await ensureAccountFor(handle.db, stranger.userId)).toBe(stranger.accountId);
  });

  it('two people made at the same moment never share an account', async () => {
    const people = await handle.db
      .insert(authUsers)
      .values([{ email: 'a@builtiz.test' }, { email: 'b@builtiz.test' }, { email: 'c@builtiz.test' }])
      .returning();
    const given = await Promise.all(people.flatMap((person) => [ensureAccountFor(handle.db, person.id), ensureAccountFor(handle.db, person.id)]));
    expect(new Set(given).size).toBe(3);
    for (const person of people) expect(await accountOf(handle.db, person.id)).toBeDefined();
  });

  it("deleting an account deletes its drafts, and deleting a person ends their sign-ins", async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    await person.agent.post('/api/drafts').send({ title: 'Goes with the account' }).expect(201);
    await handle.db.delete(accounts).where(eq(accounts.id, person.accountId));
    expect(await handle.db.select().from(drafts)).toHaveLength(0);
    await handle.db.delete(authUsers).where(eq(authUsers.id, person.userId));
    await person.agent.get('/api/me').expect(401);
  });
});

describe('a first password, for someone who joined with a network', () => {
  /** A person as a network sign-in leaves them: signed in, with no password. */
  async function joinedWithANetwork() {
    api = await testApp(handle, queue);
    const person = await api.person();
    await handle.db.update(authSignInMethods).set({ providerId: 'google', password: null }).where(eq(authSignInMethods.userId, person.userId));
    return person;
  }

  it('is set shortly after signing in, signs out other devices and tells the owner', async () => {
    const person = await joinedWithANetwork();
    const otherDevice = api!.browser();
    const [session] = await handle.db.select().from(authSessions).where(eq(authSessions.userId, person.userId));
    const [copy] = await handle.db
      .insert(authSessions)
      .values({ userId: person.userId, token: `other-device-${randomUUID()}`, expiresAt: session!.expiresAt })
      .returning();
    expect(await handle.db.select().from(authSessions).where(eq(authSessions.userId, person.userId))).toHaveLength(2);
    await person.agent.post('/api/password').send({ password: 'short' }).expect(400);
    await person.agent.post('/api/password').send({ password: 'my first password' }).expect(204);
    // The other device's sign-in is gone; this one stays.
    expect((await handle.db.select().from(authSessions).where(eq(authSessions.id, copy!.id)))).toHaveLength(0);
    await person.agent.get('/api/me').expect(200);
    void otherDevice;
    expect(api!.mailer.sent.at(-1)).toMatchObject({ to: person.email, subject: 'Your Builtiz password changed' });
    await api!.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'my first password' }).expect(200);
    // A second one is refused: a password is changed with the current one from then on.
    await person.agent.post('/api/password').send({ password: 'another password' }).expect(400);
  });

  it('is set even when the mail service fails, and answers in our own words', async () => {
    const person = await joinedWithANetwork();
    api!.mailer.send = async () => {
      throw new Error('mail service is down');
    };
    await person.agent.post('/api/password').send({ password: 'my first password' }).expect(204);
    await api!.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'my first password' }).expect(200);
  });

  it('is refused when the sign-in is not recent, so a stolen cookie cannot add a password', async () => {
    const person = await joinedWithANetwork();
    await handle.db.update(authSessions).set({ createdAt: new Date(Date.now() - 11 * 60_000) }).where(eq(authSessions.userId, person.userId));
    const answer = await person.agent.post('/api/password').send({ password: 'my first password' });
    expect(answer.status).toBe(403);
    expect(answer.body.message).toBe('Sign in again, then set a password. Nothing was changed.');
    await api!.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'my first password' }).expect(401);
  });

  it('is refused for someone who already has a password', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    await person.agent.post('/api/password').send({ password: 'a different password' }).expect(400);
    await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
  });
});

describe('signed-in devices', () => {
  it("lists a person's own devices without any cookie value, and signs one other device out", async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const stranger = await api.person();
    const phone = api.browser().set('user-agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1');
    await phone.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);

    const list = await person.agent.get('/api/devices').expect(200);
    expect(list.body).toHaveLength(2);
    expect(Object.keys(list.body[0]).sort()).toEqual(['browser', 'current', 'id', 'lastUsedAt', 'signedInAt', 'system']);
    expect(JSON.stringify(list.body)).not.toMatch(/token/i);
    const mine = list.body.find((d: { current: boolean }) => d.current);
    const other = list.body.find((d: { current: boolean }) => !d.current);
    expect(other).toMatchObject({ browser: 'Safari', system: 'iPhone' });

    // A stranger cannot sign the device out, and nobody signs out the device they are on this way.
    await stranger.agent.delete(`/api/devices/${other.id}`).expect(404);
    await person.agent.delete(`/api/devices/${mine.id}`).expect(404);
    await phone.get('/api/me').expect(200);

    await person.agent.delete(`/api/devices/${other.id}`).expect(204);
    await phone.get('/api/me').expect(401);
    await person.agent.get('/api/me').expect(200);
    expect((await stranger.agent.get('/api/devices').expect(200)).body).toHaveLength(1);
  });

  it('names a browser and a system from what the browser says of itself', () => {
    expect(nameDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36')).toEqual({ browser: 'Chrome', system: 'Mac' });
    expect(nameDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0')).toEqual({ browser: 'Edge', system: 'Windows' });
    expect(nameDevice('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toEqual({ browser: 'Firefox', system: 'Linux' });
    expect(nameDevice(null)).toEqual({ browser: 'A browser', system: 'a device' });
  });
});

describe('when the sign-in check itself fails', () => {
  it('answers in our words that Builtiz could not answer, not that the person is signed out', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    // A sign-in library that fails, as it does when the database does not answer.
    const broken = { api: { getSession: async () => Promise.reject(new Error('Failed to get session')) } } as unknown as ConstructorParameters<typeof SignedInGuard>[0];
    const guard = new SignedInGuard(broken, handle.db, api.config.appUrl);
    const context = { switchToHttp: () => ({ getRequest: () => ({ method: 'GET', path: '/api/drafts', headers: {} }), getResponse: () => ({ append: () => undefined }) }) };
    await expect(guard.canActivate(context as never)).rejects.toMatchObject({
      status: 503,
      message: "Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.",
    });
    await person.agent.get('/api/me').expect(200);
  });
});

describe("another person's post", () => {
  it('answers "not found", and a new post belongs to the person who scheduled it', async () => {
    api = await testApp(handle, queue);
    const one = await api.person();
    const two = await api.person();
    const body = { text: `mine ${randomUUID()}`, publishAt: new Date(Date.now() + 3_600_000) };
    const created = await schedulePost(one, body);
    const [row] = await handle.db.select().from(posts).where(eq(posts.id, created.id));
    expect(row!.accountId).toBe(one.accountId);
    await one.agent.get(`/api/posts/${created.id}`).expect(200);
    const refused = await two.agent.get(`/api/posts/${created.id}`).expect(404);
    expect(JSON.stringify(refused.body)).not.toContain(body.text);
    const list = await two.agent.get('/api/posts?view=scheduled').expect(200);
    expect(list.body.posts).toEqual([]);
    await handle.db.delete(posts).where(eq(posts.id, created.id));
  });
});

describe('behind the web app proxy', () => {
  it("the sign-in routes also need the proxy's secret", async () => {
    const secret = 'k'.repeat(40);
    api = await testApp(handle, queue, { proxySecrets: [secret] });
    const direct = await request(api.app.getHttpServer()).post('/api/auth/sign-in/email').set('origin', api.config.appUrl).send({ email: 'x@builtiz.test', password: 'whatever it is' });
    expect(direct.status).toBe(403);
    expect(direct.body.message).toMatch(/only through its own app/);
    const throughProxy = await api.browser().post('/api/auth/sign-in/email').send({ email: 'x@builtiz.test', password: 'whatever it is' });
    expect(throughProxy.status).toBe(401);
    await request(api.app.getHttpServer()).get('/api/sign-in-options').expect(403);
  });
});

describe('the first-person pass', () => {
  const secret = 's'.repeat(40);
  it('is ours, names the code, and ends after 15 minutes', () => {
    const now = Date.now();
    const pass = issuePass(secret, 'abcd-efgh-ijkl', now);
    expect(readPass(secret, pass, now + 14 * 60_000)).toMatch(/^[0-9a-f]{64}$/);
    expect(readPass(secret, pass, now + 16 * 60_000)).toBeUndefined();
    expect(readPass('another-secret'.repeat(4), pass, now)).toBeUndefined();
    const [hash, until, signature] = pass.split('.');
    expect(readPass(secret, `${hash}.${Number(until) + 1_000_000}.${signature}`, now)).toBeUndefined();
    expect(readPass(secret, undefined, now)).toBeUndefined();
    expect(readPass(secret, 'nonsense', now)).toBeUndefined();
  });
});

describe('sign-in settings', () => {
  const good = { APP_URL: 'https://app.builtiz.test', BETTER_AUTH_SECRET: 'x'.repeat(40) };
  it('writes the address the way a browser writes an origin, because calls are matched against it exactly', () => {
    expect(readSignInConfig({ ...good, APP_URL: 'https://App.Builtiz.test:443' }).appUrl).toBe('https://app.builtiz.test');
    expect(readSignInConfig({ ...good, APP_URL: 'http://localhost:3001' }).appUrl).toBe('http://localhost:3001');
  });
  it('defaults to first person only, with no networks and no email', () => {
    expect(readSignInConfig(good)).toMatchObject({ signUps: 'first-person', networks: {}, rateLimit: true });
    expect(readSignInConfig(good).mail).toBeUndefined();
  });
  it('offers a network only when both of its values are set', () => {
    const config = readSignInConfig({ ...good, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', X_CLIENT_ID: 'x', X_CLIENT_SECRET: 'y' });
    expect(Object.keys(config.networks).sort()).toEqual(['google', 'twitter']);
    expect(() => readSignInConfig({ ...good, GITHUB_CLIENT_ID: 'id' })).toThrow(/GITHUB_CLIENT_SECRET/);
  });
  it('stops the start on a short secret, a bad address, an unknown sign-up setting or half the mail settings', () => {
    expect(() => readSignInConfig({ ...good, BETTER_AUTH_SECRET: 'short' })).toThrow(/32 characters/);
    expect(() => readSignInConfig({ ...good, APP_URL: 'https://app.builtiz.test/path' })).toThrow(/APP_URL/);
    expect(() => readSignInConfig({ ...good, SIGNUPS: 'maybe' })).toThrow(/SIGNUPS/);
    expect(() => readSignInConfig({ ...good, SMTP_URL: 'smtp://mail.test' })).toThrow(/MAIL_FROM/);
  });
});

describe('the migration that adds sign-in', () => {
  const migrationsFolder = fileURLToPath(new URL('../../../packages/db/migrations/', import.meta.url));
  const statementsOf = (file: string) => readFileSync(`${migrationsFolder}${file}`, 'utf8').split('--> statement-breakpoint');

  async function withScratchDatabase(run: (client: DbHandle['pool']) => Promise<void>): Promise<void> {
    const name = `builtiz_migration_${randomUUID().replaceAll('-', '')}`;
    await handle.pool.query(`create database ${name}`);
    const url = new URL(testDatabaseUrl());
    url.pathname = `/${name}`;
    const client = createDb(url.toString(), 1).pool;
    try {
      for (const file of ['0000_init.sql', '0001_job_runs.sql', '0002_drafts.sql']) {
        for (const statement of statementsOf(file)) await client.query(statement);
      }
      await run(client);
    } finally {
      await client.end();
      await handle.pool.query(`drop database ${name}`);
    }
  }

  it("moves every 'local' draft to one new account that has no owner yet", async () => {
    await withScratchDatabase(async (client) => {
      await client.query(`insert into drafts (title) values ('one'), ('two'), ('three')`);
      for (const statement of statementsOf('0003_sign_in.sql')) await client.query(statement);
      const made = await client.query('select id from accounts');
      expect(made.rows).toHaveLength(1);
      const moved = await client.query('select distinct account_id from drafts');
      expect(moved.rows).toEqual([{ account_id: made.rows[0].id }]);
      expect((await client.query('select count(*)::int as n from memberships')).rows[0].n).toBe(0);
      expect((await client.query(`select column_default from information_schema.columns where table_name = 'drafts' and column_name = 'account_id'`)).rows[0].column_default).toBeNull();
    });
  });

  it('makes no account when there are no drafts', async () => {
    await withScratchDatabase(async (client) => {
      for (const statement of statementsOf('0003_sign_in.sql')) await client.query(statement);
      expect((await client.query('select count(*)::int as n from accounts')).rows[0].n).toBe(0);
    });
  });
});
