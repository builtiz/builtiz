import { randomUUID } from 'node:crypto';
import { assistants, authSessions, authSignInMethods, authUsers, authOneTimeCodes, memberships, posts, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, isNull, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { announceFirstPersonCode } from '../src/sign-in/auth.js';
import { forgetEndedSignUps } from '../src/sign-in/sign-up-by-link.js';
import { forgetEveryone, freshDb, seedPost, testApp, testDatabaseUrl, TEST_PASSWORD, waitFor, type TestApp } from './helpers.js';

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

/**
 * An account made before 16 Dec on a copy without mail, never confirmed, as a stranger may have left it: a password,
 * a network sign-in method, a signed-in session and a connected AI assistant.
 */
async function strangersOlderAccount(email: string): Promise<{ userId: string; cookie: string[] }> {
  const before = await testApp(handle, queue, { signIn: { mail: undefined } });
  await before.browser().post('/api/auth/sign-up/email').send({ email, password: 'a stranger chose this', name: '' }).expect(200);
  const signedIn = await before.browser().post('/api/auth/sign-in/email').send({ email, password: 'a stranger chose this' }).expect(200);
  // The stranger's cookie, to send to the copy under test (a test app's browser talks to its own app only).
  const cookie = signedIn.headers['set-cookie'] as unknown as string[];
  await before.close();
  const [user] = await handle.db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email));
  const userId = user!.id;
  await handle.db.insert(authSignInMethods).values({ userId, providerId: 'github', accountId: `gh-${randomUUID()}` });
  const [membership] = await handle.db.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
  const clientId = `https://assistant-${randomUUID()}.test/client.json`;
  await handle.pool.query(`insert into auth_oauth_clients (client_id, redirect_addresses) values ($1, '{https://assistant.test/cb}')`, [clientId]);
  await handle.db.insert(assistants).values({ accountId: membership!.accountId, userId, clientId, name: 'Claude', clientAddress: 'assistant.test', canPost: true });
  return { userId, cookie };
}

const methodsOf = async (userId: string) => (await handle.db.select({ method: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, userId))).map((row) => row.method).sort();
const liveAssistants = async (userId: string) => (await handle.db.select({ id: assistants.id }).from(assistants).where(and(eq(assistants.userId, userId), isNull(assistants.disconnectedAt)))).length;
const sessionsOf = async (userId: string) => (await handle.db.select({ id: authSessions.id }).from(authSessions).where(eq(authSessions.userId, userId))).length;
const confirmed = async (userId: string) => (await handle.db.select({ confirmed: authUsers.emailVerified }).from(authUsers).where(eq(authUsers.id, userId)))[0]!.confirmed;

/** Asks for a reset link and sets this password with it, as the new-password screen does. */
async function resetWithEmail(app: TestApp, email: string, password: string, browser = app.browser()) {
  await app.browser().post('/api/auth/request-password-reset').send({ email }).expect(200);
  const token = new URL(app.linkSentTo(email), app.config.appUrl).pathname.split('/').pop()!;
  return browser.post('/api/auth/reset-password').send({ token, newPassword: password });
}

/** A new copy's set-up code, as its log shows it. */
async function setUpCode(app: TestApp): Promise<string> {
  const lines: string[] = [];
  await announceFirstPersonCode({ db: handle.db, config: app.config, log: (line) => lines.push(line) }, { replace: true });
  return lines[0]!.match(/code: (\S+)$/)![1]!;
}

describe('taking over an account an older sign-up left unconfirmed', () => {
  it('ends every way the stranger had in: the network method too, the sessions and the AI assistants', async () => {
    const { userId } = await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    expect(await methodsOf(userId)).toEqual(['credential']);
    expect(await sessionsOf(userId)).toBe(1);
    expect(await liveAssistants(userId)).toBe(0);
  });

  it("applies the copy's rule when the link is finished, and a refusal keeps the link", async () => {
    await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    const token = tokenSentTo(api, 'owner@builtiz.test');
    await api.close();
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    const refused = await api.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD });
    expect([refused.status, refused.body.code]).toEqual([403, 'sign_ups_closed']);
    await api.browser().post('/api/auth/sign-up/peek').send({ token }).expect(200);
  });

  it("spends the email's other links once one finishes", async () => {
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'sam@builtiz.test' }).expect(200);
    const first = tokenSentTo(api, 'sam@builtiz.test');
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'sam@builtiz.test' }).expect(200);
    const second = tokenSentTo(api, 'sam@builtiz.test');
    await api.browser().post('/api/auth/sign-up/finish').send({ token: second, password: TEST_PASSWORD }).expect(200);
    const late = await api.browser().post('/api/auth/sign-up/finish').send({ token: first, password: TEST_PASSWORD });
    expect([late.status, late.body.code]).toEqual([400, 'link_dead']);
  });

  it('answers "you already have an account" for a link whose email was confirmed meanwhile', async () => {
    await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    const token = tokenSentTo(api, 'owner@builtiz.test');
    expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
    const late = await api.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD });
    expect([late.status, late.body.code]).toEqual([400, 'account_exists']);
  });

  for (const signUps of ['closed', 'first-person'] as const) {
    it(`lets its owner back in on a ${signUps} copy: a reset from the email confirms it and ends the stranger's ways in`, async () => {
      const { userId, cookie } = await strangersOlderAccount('owner@builtiz.test');
      api = await testApp(handle, queue, { signIn: { signUps } });
      expect((await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'a stranger chose this' })).status).toBe(403);
      await api.browser().get('/api/me').set('Cookie', cookie).expect(200);
      expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
      expect(await confirmed(userId)).toBe(true);
      expect(await methodsOf(userId)).toEqual(['credential']);
      expect(await liveAssistants(userId)).toBe(0);
      await api.browser().get('/api/me').set('Cookie', cookie).expect(401);
      await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'the owner chose this' }).expect(200);
    });
  }
});

/** An account an older sign-up made with this email that nobody ever signed in to: a new copy counts nobody yet. */
async function olderAccountNeverUsed(email: string): Promise<string> {
  const before = await testApp(handle, queue, { signIn: { mail: undefined } });
  await before.browser().post('/api/auth/sign-up/email').send({ email, password: 'a stranger chose this', name: '' }).expect(200);
  await before.close();
  return (await handle.db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email)))[0]!.id;
}

describe('what a takeover leaves on the account', () => {
  /** The stranger connected a Bluesky account and scheduled one post, on two networks, before the owner took it back. */
  async function plantedWork(userId: string) {
    const [membership] = await handle.db.select({ accountId: memberships.accountId }).from(memberships).where(eq(memberships.userId, userId));
    const accountId = membership!.accountId;
    const [bluesky] = await handle.db.insert(socialAccounts).values({ accountId, network: 'bluesky', networkAccountId: 'did:plc:stranger', handle: 'stranger.bsky.social' }).returning();
    const [linkedin] = await handle.db.insert(socialAccounts).values({ accountId, network: 'linkedin', networkAccountId: 'li-stranger', handle: '', name: 'Stranger Danger' }).returning();
    // One draft on three networks, and one more draft held: two posts to the person.
    const post = await seedPost(handle, { accountId, text: 'planted', publishAt: new Date(Date.now() + 86_400_000) });
    for (const social of [bluesky!, linkedin!]) await handle.db.insert(posts).values({ accountId, draftId: post.draftId, socialAccountId: social.id, text: 'planted', publishAt: post.publishAt });
    await seedPost(handle, { accountId, text: 'held', publishAt: post.publishAt, status: 'on_hold' });
  }

  it('is named in the email a reset sends: the social accounts already connected and the scheduled posts', async () => {
    const { userId } = await strangersOlderAccount('owner@builtiz.test');
    await plantedWork(userId);
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
    const email = await waitFor(async () => api!.mailer.sent.find((sent) => sent.subject === 'Your Builtiz password changed'), 2000);
    expect(email.text).toContain('stranger.bsky.social');
    expect(email.text).toContain('LinkedIn: Stranger Danger');
    expect(email.text).toContain('2 posts scheduled or on hold.');
    expect(email.text).toContain('on the Social accounts page');
  });

  it("is named in an email when Create account's link takes the account over", async () => {
    const { userId } = await strangersOlderAccount('owner@builtiz.test');
    await plantedWork(userId);
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    const email = await waitFor(async () => api!.mailer.sent.find((sent) => sent.text.includes('stranger.bsky.social')), 2000);
    expect(email.to).toBe('owner@builtiz.test');
    expect(email.text).toContain('2 posts scheduled or on hold.');
    expect(email.text).toContain('on the Social accounts page');
  });

  it('says nothing more when the account had nothing connected', async () => {
    await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
    const email = await waitFor(async () => api!.mailer.sent.find((sent) => sent.subject === 'Your Builtiz password changed'), 2000);
    expect(email.text).not.toMatch(/social account|scheduled post/);
  });

  it("sends no email when Create account's link takes over an account nobody used", async () => {
    await olderAccountNeverUsed('owner@builtiz.test');
    api = await testApp(handle, queue);
    await api.browser().post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(api.mailer.sent.filter((sent) => sent.subject === 'Your Builtiz password changed')).toEqual([]);
  });
});

describe('a reset whose takeover fails', () => {
  it("still changes the password, signs out every session, ends the stranger's assistants and tells the owner", async () => {
    const { userId, cookie } = await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    await handle.pool.query(`create or replace function refuse_confirm() returns trigger as $$ begin raise exception 'refused for the test'; end $$ language plpgsql`);
    await handle.pool.query(`create trigger refuse_confirm before update on auth_users for each row when (new.id = '${userId}') execute function refuse_confirm()`);
    try {
      expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
      expect(await sessionsOf(userId)).toBe(0);
      await api.browser().get('/api/me').set('Cookie', cookie).expect(401);
      expect(await liveAssistants(userId)).toBe(0);
      await waitFor(async () => api!.mailer.sent.find((sent) => sent.subject === 'Your Builtiz password changed'), 2000);
    } finally {
      await handle.pool.query(`drop trigger if exists refuse_confirm on auth_users`);
    }
    // The email stays unconfirmed: the new password is refused as never confirmed, which the sign-in screen of a copy
    // not taking new accounts answers with "Forgot password?" (neverConfirmed), and a second reset confirms it.
    expect(await confirmed(userId)).toBe(false);
    const next = await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'the owner chose this' });
    expect([next.status, next.body.code]).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose again')).status).toBe(200);
    expect(await confirmed(userId)).toBe(true);
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'the owner chose again' }).expect(200);
  });
});

describe('a reset whose sign-out fails', () => {
  it('changes nothing: the old password still works, the new one does not, and the sessions stay as they were', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('changer@builtiz.test');
    await handle.pool.query(`create or replace function refuse_sign_out() returns trigger as $$ begin raise exception 'refused for the test'; end $$ language plpgsql`);
    await handle.pool.query(`create trigger refuse_sign_out before delete on auth_sessions for each row when (old.user_id = '${person.userId}') execute function refuse_sign_out()`);
    try {
      expect((await resetWithEmail(api, 'changer@builtiz.test', 'a new password here')).status).not.toBe(200);
    } finally {
      await handle.pool.query(`drop trigger if exists refuse_sign_out on auth_sessions`);
    }
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: 'changer@builtiz.test', password: 'a new password here' })).status).toBe(401);
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'changer@builtiz.test', password: TEST_PASSWORD }).expect(200);
  });
});

describe('a reset on a new copy that has no first account yet', () => {
  it('does not take over an account never confirmed: the copy stays new', async () => {
    const userId = await olderAccountNeverUsed('installer@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('set_up');
    expect((await resetWithEmail(api, 'installer@builtiz.test', 'whoever reads this inbox')).status).toBe(200);
    expect(await confirmed(userId)).toBe(false);
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: 'installer@builtiz.test', password: 'whoever reads this inbox' })).status).toBe(403);
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('set_up');
  });

  it('does not, even from a browser that typed the set-up code: a reset link can be opened by anyone it is sent to', async () => {
    const userId = await olderAccountNeverUsed('stranger@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const installer = api.browser();
    await installer.post('/api/setup').send({ code: await setUpCode(api) }).expect(204);
    expect((await resetWithEmail(api, 'stranger@builtiz.test', 'the installer chose this', installer)).status).toBe(200);
    expect(await confirmed(userId)).toBe(false);
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('set_up');
  });

  it("lets the installer take it over with the set-up code and Create account's link, which closes the copy", async () => {
    const userId = await olderAccountNeverUsed('installer@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const installer = api.browser();
    await installer.post('/api/setup').send({ code: await setUpCode(api) }).expect(204);
    await installer.post('/api/auth/sign-up/start').send({ email: 'installer@builtiz.test' }).expect(200);
    await installer.post('/api/auth/sign-up/finish').send({ token: tokenSentTo(api, 'installer@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    expect(await confirmed(userId)).toBe(true);
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
  });
});

describe("a password change that straddles a takeover", () => {
  it('refuses a password change or a first password from a session on an account never confirmed', async () => {
    const { userId, cookie } = await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue);
    const before = (await handle.db.select({ hash: authSignInMethods.password }).from(authSignInMethods).where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential'))))[0]!.hash;
    await api.browser().get('/api/me').set('Cookie', cookie).expect(200);
    const changed = await api.browser().post('/api/auth/change-password').set('Cookie', cookie).send({ currentPassword: 'a stranger chose this', newPassword: 'a stranger chose again' });
    expect(changed.status).toBe(403);
    const after = (await handle.db.select({ hash: authSignInMethods.password }).from(authSignInMethods).where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential'))))[0]!.hash;
    expect(after).toBe(before);
    // A first password, on an older account with only a network sign-in.
    await handle.db.delete(authSignInMethods).where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential')));
    expect((await api.browser().post('/api/password').set('Cookie', cookie).send({ password: 'a stranger chose again' })).status).toBe(403);
    expect(await methodsOf(userId)).toEqual(['github']);
  });

  it('gives the password row a new id at a takeover by reset, so a write already under way lands nowhere', async () => {
    const { userId } = await strangersOlderAccount('owner@builtiz.test');
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    const idOf = async () => (await handle.db.select({ id: authSignInMethods.id }).from(authSignInMethods).where(and(eq(authSignInMethods.userId, userId), eq(authSignInMethods.providerId, 'credential'))))[0]?.id;
    const before = await idOf();
    expect((await resetWithEmail(api, 'owner@builtiz.test', 'the owner chose this')).status).toBe(200);
    expect(await idOf()).not.toBe(before);
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: 'the owner chose this' }).expect(200);
  });

  it("gives the caller no session when the password they set is not the account's", async () => {
    api = await testApp(handle, queue);
    const person = await api.person('changer@builtiz.test');
    // As if the account were taken over between the library reading the password row and writing it: the write lands nowhere.
    await handle.pool.query(`create or replace function skip_password_write() returns trigger as $$ begin return null; end $$ language plpgsql`);
    await handle.pool.query(`create trigger skip_password_write before update on auth_sign_in_methods for each row when (new.user_id = '${person.userId}') execute function skip_password_write()`);
    try {
      const answer = await person.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'a new password here' });
      expect(answer.status).not.toBe(200);
      expect(await sessionsOf(person.userId)).toBe(0);
    } finally {
      await handle.pool.query(`drop trigger if exists skip_password_write on auth_sign_in_methods`);
    }
  });

  it('gives the caller no session when the check after the change fails, rather than letting it through', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('changer@builtiz.test');
    // The row read back cannot be checked (a hash the library cannot read makes its check throw).
    await handle.pool.query(`create or replace function break_password_write() returns trigger as $$ begin new.password_hash := 'not a hash'; return new; end $$ language plpgsql`);
    await handle.pool.query(`create trigger break_password_write before update on auth_sign_in_methods for each row when (new.user_id = '${person.userId}') execute function break_password_write()`);
    try {
      const answer = await person.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'a new password here' });
      expect(answer.status).not.toBe(200);
      expect(await sessionsOf(person.userId)).toBe(0);
    } finally {
      await handle.pool.query(`drop trigger if exists break_password_write on auth_sign_in_methods`);
    }
  });
});

describe('the email given to Create account', () => {
  it('is refused with control or invisible characters, fullwidth letters or a trailing dot, never a 500', async () => {
    api = await testApp(handle, queue);
    for (const email of ['\u0000a@builtiz.test', 'a\u200b@builtiz.test', 'ａ@builtiz.test', 'a@builtiz.test.', 'a@builtiz..test', 'a\u0007@builtiz.test']) {
      expect((await api.browser().post('/api/auth/sign-up/start').send({ email })).status, JSON.stringify(email)).toBe(400);
    }
    expect(api.mailer.sent).toEqual([]);
  });
});

describe('an email with a character Create account does not take', () => {
  it("says which characters it takes for an apostrophe, an & or a letter beyond a to z, and makes nothing", async () => {
    api = await testApp(handle, queue);
    for (const email of ["o'brien@builtiz.test", 'tom&jerry@builtiz.test', 'jörg@builtiz.test', 'a@müller.test']) {
      const refused = await api.browser().post('/api/auth/sign-up/start').send({ email });
      expect([email, refused.status, refused.body.message]).toEqual([email, 400, expect.stringContaining('a to z')]);
    }
    expect(api.mailer.sent).toEqual([]);
  });

  it('asks for an address when what is wrong is its shape, not a character', async () => {
    api = await testApp(handle, queue);
    for (const email of ['name@my_company.com', 'a@-b.com', 'a@b.com.', '<a@b.com>']) {
      const refused = await api.browser().post('/api/auth/sign-up/start').send({ email });
      expect([email, refused.status, refused.body.message]).toEqual([email, 400, 'Enter an email address, like name@company.com.']);
    }
  });
});

describe('a copy without mail, where nobody confirms an email', () => {
  it('still lets a signed-in person change their password', async () => {
    api = await testApp(handle, queue, { signIn: { mail: undefined } });
    const person = await api.person('nomail@builtiz.test');
    await person.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'a new password here' }).expect(200);
  });
});
