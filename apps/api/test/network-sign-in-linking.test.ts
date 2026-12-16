import { authSessions, authSignInMethods, authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

/**
 * A sign-in with GitHub joining an account that already has the email (Better Auth's account linking). GitHub is a
 * stand-in: its three addresses are answered here, everything else goes out as it would.
 */
let handle: DbHandle;
let queue: Queue;
let api: TestApp;

const VICTIM = 'owner@builtiz.test';
const STRANGERS_PASSWORD = 'a stranger chose this one';

/** GitHub's answers for one person: their email, and whether GitHub has confirmed it. */
function standInGitHub(email: string, verified: boolean) {
  const real = globalThis.fetch;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://github.com/login/oauth/access_token')) return json({ access_token: 'stand-in-token', token_type: 'bearer', scope: 'read:user,user:email' });
    if (url === 'https://api.github.com/user') return json({ id: 4242, login: 'owner', name: 'Owner', email, avatar_url: '' });
    if (url === 'https://api.github.com/user/emails') return json([{ email, primary: true, verified }]);
    return real(input, init);
  });
}

/** Presses "Sign in with GitHub" in a fresh browser and comes back from GitHub: where it lands, and the browser. */
async function signInWithGitHub() {
  const browser = api.browser();
  const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'github', callbackURL: '/', errorCallbackURL: '/sign-in' }).expect(200);
  const state = new URL(started.body.url as string).searchParams.get('state');
  const back = await browser.get(`/api/auth/callback/github?code=stand-in-code&state=${state}`).expect(302);
  return { browser, landed: back.headers.location as string };
}

const userId = async (email: string) => (await handle.db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email)))[0]?.id;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  api = await testApp(handle, queue, { signIn: { networks: { github: { clientId: 'stand-in-id', clientSecret: 'stand-in-secret' } } } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await api?.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

describe('a network sign-in joining an account with the same email', () => {
  it('never joins an account whose email is not confirmed: the person is sent back with a reason', async () => {
    // A stranger signs up with the owner's email and does not confirm it (they cannot: the link goes to the owner).
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).toContain('error=account_not_linked');
    await browser.get('/api/me').expect(401);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, (await userId(VICTIM))!));
    expect(methods.map((method) => method.providerId)).toEqual(['credential']);
  });

  it("takes away a stranger's password when the owner confirms the email and then signs in with a network", async () => {
    // The stranger signs up with the owner's email; the confirmation link reaches the owner, who opens it.
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    await api.browser().get(api.linkSentTo(VICTIM)).expect(302);
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await browser.get('/api/me').expect(200);
    // The stranger's password no longer signs in; only GitHub is left, and the owner's own sign-in still works.
    const stranger = await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD });
    expect(stranger.status).toBe(401);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, (await userId(VICTIM))!));
    expect(methods.map((method) => method.providerId)).toEqual(['github']);
    await browser.get('/api/me').expect(200);
  });

  it('keeps the password of a person who has signed in with it before', async () => {
    const owner = await api.person(VICTIM);
    standInGitHub(VICTIM, true);
    const { landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, owner.userId));
    expect(methods.map((method) => method.providerId).sort()).toEqual(['credential', 'github']);
    // Their earlier sign-in is not ended either.
    await owner.agent.get('/api/me').expect(200);
    expect((await handle.db.select().from(authSessions).where(and(eq(authSessions.userId, owner.userId)))).length).toBeGreaterThanOrEqual(2);
  });

  it('keeps the password of a person who used it and signed out, then signs in with a network for the first time', async () => {
    const owner = await api.person(VICTIM);
    await owner.agent.post('/api/auth/sign-out').send({}).expect(200);
    expect(await handle.db.select().from(authSessions).where(eq(authSessions.userId, owner.userId))).toHaveLength(0);
    standInGitHub(VICTIM, true);
    const { landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
  });

  it('keeps a password the owner set with "Forgot password?", even when their next sign-in is with a network', async () => {
    // The stranger's sign-up; the owner confirms, then chooses a password of their own from the reset email.
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    await api.browser().get(api.linkSentTo(VICTIM)).expect(302);
    await api.browser().post('/api/auth/request-password-reset').send({ email: VICTIM }).expect(200);
    const token = api.linkSentTo(VICTIM).split('?')[0]!.split('/').at(-1)!;
    await api.browser().post('/api/auth/reset-password').send({ token, newPassword: TEST_PASSWORD }).expect(200);
    standInGitHub(VICTIM, true);
    const { landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD })).status).toBe(401);
  });

  it('keeps a first password set in Settings by someone who joined with a network, at their next network sign-in', async () => {
    standInGitHub(VICTIM, true);
    const { browser } = await signInWithGitHub();
    await browser.post('/api/password').send({ password: TEST_PASSWORD }).expect(204);
    const again = await signInWithGitHub();
    expect(again.landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
  });

  it("takes the stranger's password away on a later network sign-in when the first one could not", async () => {
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    await api.browser().get(api.linkSentTo(VICTIM)).expect(302);
    // The link is made while the password row cannot be deleted (a database that fails for a moment).
    await handle.pool.query(`create or replace function keep_password() returns trigger language plpgsql as $$ begin raise exception 'held'; end $$`);
    await handle.pool.query(`create trigger keep_password before delete on auth_sign_in_methods for each row execute function keep_password()`);
    try {
      standInGitHub(VICTIM, true);
      const first = await signInWithGitHub();
      expect(first.landed).not.toContain('error');
    } finally {
      await handle.pool.query('drop trigger keep_password on auth_sign_in_methods; drop function keep_password()');
    }
    expect(await handle.db.select().from(authSignInMethods).where(and(eq(authSignInMethods.userId, (await userId(VICTIM))!), eq(authSignInMethods.providerId, 'credential')))).toHaveLength(1);
    // The owner's next sign-in with GitHub finishes the job.
    const again = await signInWithGitHub();
    expect(again.landed).not.toContain('error');
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD })).status).toBe(401);
  });

  it("ends the stranger's sessions with the password, disconnects assistants, and emails the owner", async () => {
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    await api.browser().get(api.linkSentTo(VICTIM)).expect(302);
    // The end state of a stranger's sign-in that raced the owner's: a session, and a password still unproved.
    const stranger = api.browser();
    await stranger.post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD }).expect(200);
    await handle.pool.query(`update auth_sign_in_methods set password_used_at = null where method = 'credential'`);
    await stranger.get('/api/me').expect(200);
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await stranger.get('/api/me').expect(401);
    await browser.get('/api/me').expect(200);
    const told = api.mailer.sent.filter((mail) => mail.to === VICTIM).at(-1);
    expect(told?.subject).toBe('Your Builtiz password was removed');
    expect(told?.text).toContain('GitHub');
    expect(told?.text).toContain('"Forgot password?"');
  });

  it('sends nothing and ends nothing when a network sign-in finds no unproved password', async () => {
    const owner = await api.person(VICTIM);
    const before = api.mailer.sent.length;
    standInGitHub(VICTIM, true);
    await signInWithGitHub();
    await owner.agent.get('/api/me').expect(200);
    expect(api.mailer.sent.slice(before).filter((mail) => mail.subject === 'Your Builtiz password was removed')).toHaveLength(0);
  });

  it('ends a password sign-in whose password was removed while it was being checked', async () => {
    await api.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    await api.browser().get(api.linkSentTo(VICTIM)).expect(302);
    // The mark finds no row: as if the owner's network sign-in removed it between the check and the mark.
    await handle.pool.query(`create or replace function skip_mark() returns trigger language plpgsql as $$ begin return null; end $$`);
    await handle.pool.query(`create trigger skip_mark before update on auth_sign_in_methods for each row execute function skip_mark()`);
    try {
      const stranger = api.browser();
      expect((await stranger.post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD })).status).toBe(401);
      await stranger.get('/api/me').expect(401);
    } finally {
      await handle.pool.query('drop trigger skip_mark on auth_sign_in_methods; drop function skip_mark()');
    }
    expect(await handle.db.select().from(authSessions).where(eq(authSessions.userId, (await userId(VICTIM))!))).toHaveLength(0);
  });

  it('ends a password sign-in whose password could not be marked as used', async () => {
    const owner = await api.person(VICTIM);
    await owner.agent.post('/api/auth/sign-out').send({}).expect(200);
    await handle.pool.query(`create or replace function fail_mark() returns trigger language plpgsql as $$ begin raise exception 'held'; end $$`);
    await handle.pool.query(`create trigger fail_mark before update on auth_sign_in_methods for each row execute function fail_mark()`);
    try {
      const again = api.browser();
      const answer = await again.post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD });
      expect(answer.status).toBeGreaterThanOrEqual(400);
      await again.get('/api/me').expect(401);
    } finally {
      await handle.pool.query('drop trigger fail_mark on auth_sign_in_methods; drop function fail_mark()');
    }
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
  });

  it('counts a password written by an API from before this change as proved (the deploy window)', async () => {
    standInGitHub(VICTIM, true);
    await signInWithGitHub();
    const id = (await userId(VICTIM))!;
    // An older API names no time: the column's default marks the row.
    await handle.pool.query(`insert into auth_sign_in_methods (id, user_id, method, method_user_id, password_hash) values (gen_random_uuid(), $1, 'credential', $2, 'x')`, [id, id]);
    await signInWithGitHub();
    const left = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, id));
    expect(left.map((row) => row.providerId).sort()).toEqual(['credential', 'github']);
  });
});
