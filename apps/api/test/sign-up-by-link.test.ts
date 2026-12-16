import { authSessions, authUsers, authOneTimeCodes, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { forgetEndedSignUps } from '../src/sign-in/sign-up-by-link.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

/**
 * Create account with email: the form asks only for the email; the emailed link opens a screen where the inbox's
 * owner chooses the password, typed once. No account, and no password, exists before that (Register 16 Dec, "1c"):
 * a stranger who types someone's email can never leave a password on their account.
 */
let handle: DbHandle;
let queue: Queue;
let api: TestApp | undefined;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.delete(authOneTimeCodes).where(like(authOneTimeCodes.identifier, 'sign-up:%'));
});
afterEach(async () => {
  await api?.close();
  api = undefined;
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

const people = async () => (await handle.db.select({ email: authUsers.email }).from(authUsers)).map((row) => row.email).sort();
const DEAD = 'This link no longer works. Create your account again to get a new one.';

/** The token in the last link emailed to this address. */
function tokenSentTo(app: TestApp, email: string): string {
  const link = new URL(app.linkSentTo(email), app.config.appUrl);
  expect(link.pathname).toBe('/choose-password');
  // The link carries the token and nothing a caller chose.
  expect([...link.searchParams.keys()]).toEqual(['token']);
  return link.searchParams.get('token')!;
}

describe('create account with email only', () => {
  it('makes nothing until the link, then the password chosen there makes the account and signs in', async () => {
    api = await testApp(handle, queue);
    const app = api;
    const browser = app.browser();
    await browser.post('/api/auth/sign-up/start').send({ email: 'Sam@Builtiz.test' }).expect(200);
    expect(await people()).toEqual([]);
    expect(app.mailer.sent.at(-1)).toMatchObject({ to: 'sam@builtiz.test', subject: 'Finish creating your Builtiz account' });
    const token = tokenSentTo(app, 'sam@builtiz.test');

    // Opening the link reads it and changes nothing, however often (a mail scanner opens links too).
    const elsewhere = app.browser();
    for (let i = 0; i < 2; i += 1) expect((await elsewhere.post('/api/auth/sign-up/peek').send({ token }).expect(200)).body).toEqual({ email: 'sam@builtiz.test' });
    expect(await people()).toEqual([]);

    // The password is chosen once, there; the account is made confirmed, and that browser is signed in.
    await elsewhere.post('/api/auth/sign-up/finish').send({ token, password: 'short' }).expect(400);
    const done = await elsewhere.post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD }).expect(200);
    expect(done.body).toEqual({ email: 'sam@builtiz.test' });
    const me = await elsewhere.get('/api/me').expect(200);
    expect(me.body.user.email).toBe('sam@builtiz.test');
    expect((await handle.db.select({ confirmed: authUsers.emailVerified }).from(authUsers))[0]?.confirmed).toBe(true);
    await app.browser().post('/api/auth/sign-in/email').send({ email: 'sam@builtiz.test', password: TEST_PASSWORD }).expect(200);

    // The link works once.
    const again = await app.browser().post('/api/auth/sign-up/finish').send({ token, password: 'another password!' });
    expect(again.status).toBe(400);
    expect(again.body).toMatchObject({ message: DEAD, code: 'link_dead' });
    expect((await app.browser().post('/api/auth/sign-up/peek').send({ token })).body.message).toBe(DEAD);
    await app.browser().post('/api/auth/sign-in/email').send({ email: 'sam@builtiz.test', password: 'another password!' }).expect(401);
  });

  it('refuses a sign-up that brings its own password, so nobody can leave one on an email they do not own', async () => {
    api = await testApp(handle, queue);
    const refused = await api.browser().post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this', name: '' });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await people()).toEqual([]);
    expect(api.mailer.sent).toEqual([]);
  });

  it('answers an email that has an account like a new one, tells the owner, and leaves their password alone', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('taken@builtiz.test');
    const fresh = await api.browser().post('/api/auth/sign-up/start').send({ email: 'fresh@builtiz.test' });
    const again = await api.browser().post('/api/auth/sign-up/start').send({ email: person.email });
    expect(again.status).toBe(fresh.status);
    expect(again.body).toEqual(fresh.body);
    expect(api.mailer.sent.at(-1)).toMatchObject({ to: person.email, subject: 'You already have a Builtiz account' });
    await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
  });

  it('gives a link one day', async () => {
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'late@builtiz.test' }).expect(200);
    const token = tokenSentTo(api, 'late@builtiz.test');
    await handle.db.update(authOneTimeCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(like(authOneTimeCodes.identifier, 'sign-up:%'));
    expect((await api.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD })).body.message).toBe(DEAD);
    expect(await people()).toEqual([]);
    // The hourly clean-up deletes it, and with it the email.
    await forgetEndedSignUps(handle.db);
    expect(await handle.db.select().from(authOneTimeCodes).where(like(authOneTimeCodes.identifier, 'sign-up:%'))).toEqual([]);
    // Asking again sends a new link that works.
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'late@builtiz.test' }).expect(200);
    await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'late@builtiz.test'), password: TEST_PASSWORD }).expect(200);
  });

  it("takes over an account an older sign-up left unconfirmed: the stranger's password and sign-ins end", async () => {
    // Before this change, a stranger created the account with the owner's email and their own password, and signed in
    // on a copy without email. Email is now on.
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    const stranger = before.browser();
    await stranger.post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this', name: '' }).expect(200);
    await stranger.post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this' }).expect(200);
    await before.close();
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    const owner = api.browser();
    await owner.post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    await owner.get('/api/me').expect(200);
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this' }).expect(401);
    const id = (await handle.db.select({ id: authUsers.id }).from(authUsers))[0]!.id;
    expect(await handle.db.select().from(authSessions).where(eq(authSessions.userId, id))).toHaveLength(1);
    expect(await people()).toEqual(['owner@builtiz.test']);
  });

  it('closed: sends nothing and makes nobody, answered like any sign-up', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    const answer = await api.browser().post('/api/auth/sign-up/start').send({ email: 'new@builtiz.test' });
    expect(answer.status).toBe(200);
    expect(api.mailer.sent).toEqual([]);
    expect(await people()).toEqual([]);
  });

  it("answers an older unconfirmed email like a new one on a copy that is not open: same status, nothing sent", async () => {
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    await before.browser().post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this', name: '' }).expect(200);
    await before.close();
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const older = await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' });
    const fresh = await api.browser().post('/api/auth/sign-up/start').send({ email: 'new@builtiz.test' });
    expect([older.status, older.body.code]).toEqual([fresh.status, fresh.body.code]);
    expect(api.mailer.sent).toEqual([]);
    await api.close();
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    expect((await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' })).status).toBe(200);
    expect(api.mailer.sent).toEqual([]);
  });

  it('refuses a call from another site', async () => {
    api = await testApp(handle, queue);
    const answer = await api.browser().post('/api/auth/sign-up/start').set('origin', 'https://evil.example').send({ email: 'sam@builtiz.test' });
    expect(answer.status).toBe(403);
    expect(api.mailer.sent).toEqual([]);
  });

  it('refuses a list of addresses, so one link never goes to two inboxes', async () => {
    api = await testApp(handle, queue);
    for (const email of ['a@builtiz.test,b@builtiz.test', 'a@builtiz.test;b@builtiz.test', '"a" <a@builtiz.test>', 'a b@builtiz.test']) {
      expect((await api.browser().post('/api/auth/sign-up/start').send({ email })).status).toBe(400);
    }
    expect(api.mailer.sent).toEqual([]);
  });

  it('is closed on a copy with no mail, which takes the email and the password at once', async () => {
    api = await testApp(handle, queue, { signIn: { mail: undefined } });
    expect((await api.browser().post('/api/auth/sign-up/start').send({ email: 'sam@builtiz.test' })).status).toBe(404);
    expect((await api.browser().post('/api/auth/sign-up/finish').send({ token: 'x', password: TEST_PASSWORD })).status).toBe(404);
    expect(await handle.db.select().from(authOneTimeCodes).where(like(authOneTimeCodes.identifier, 'sign-up:%'))).toEqual([]);
  });

  it('of two links finished at once for an older account, one takes it and the other is told it exists', async () => {
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    await before.browser().post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this', name: '' }).expect(200);
    await before.close();
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    const first = tokenSentTo(api, 'owner@builtiz.test');
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    const second = tokenSentTo(api, 'owner@builtiz.test');
    const answers = await Promise.all([first, second].map((token) => api!.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect(answers.find((answer) => answer.status === 400)?.body.code).toBe('account_exists');
  });

  it('finishes with an unrelated row under the same prefix that is not JSON', async () => {
    api = await testApp(handle, queue);
    await handle.db.insert(authOneTimeCodes).values({ identifier: 'sign-up:not-json', value: 'not json', expiresAt: new Date(Date.now() + 60_000) });
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'sam@builtiz.test' }).expect(200);
    await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'sam@builtiz.test'), password: TEST_PASSWORD }).expect(200);
  });

  it('takes the same time for an email that has an account as for one that has none', async () => {
    api = await testApp(handle, queue);
    const app = api;
    const person = await app.person('slow-mail@builtiz.test');
    const quick = app.mailer.send.bind(app.mailer);
    app.mailer.send = async (email) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await quick(email);
    };
    const timed = async (email: string) => {
      const started = performance.now();
      await app.browser().post('/api/auth/sign-up/start').send({ email });
      return performance.now() - started;
    };
    const known = await timed(person.email);
    const fresh = await timed('brand-new@builtiz.test');
    expect(Math.abs(known - fresh)).toBeLessThan(200);
  });
});
