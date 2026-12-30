import { authSessions, authSignInMethods, authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq } from 'drizzle-orm';
import { markBillingMode } from '../src/billing/billing-agree.js';
import { issuePrivateSignup } from '../src/sign-in/private-signup.js';
import { createNetworks } from '../src/networks/networks.js';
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

/** An account made by Create account before the email link (16 Dec): unconfirmed, with the stranger's password. */
async function strangersOlderSignUp() {
  const before = await testApp(handle, queue, { signIn: { mail: undefined } });
  await before.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
  await before.close();
}

/** The owner finishes Create account from the link in their inbox, choosing their own password. */
async function ownerFinishes() {
  await api.browser().post('/api/auth/sign-up/start').send({ email: VICTIM }).expect(200);
  const token = new URL(api.linkSentTo(VICTIM), api.config.appUrl).searchParams.get('token');
  const browser = api.browser();
  await browser.post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD }).expect(200);
  return browser;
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
  it('leaves nothing behind when a stranger starts Create account with the owner\'s email: the owner signs in with a network at once', async () => {
    await api.browser().post('/api/auth/sign-up/start').send({ email: VICTIM }).expect(200);
    expect(await userId(VICTIM)).toBeUndefined();
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await browser.get('/api/me').expect(200);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, (await userId(VICTIM))!));
    expect(methods.map((method) => method.providerId)).toEqual(['github']);
  });

  it('never joins an older account whose email is not confirmed: the person is sent back with a reason', async () => {
    await strangersOlderSignUp();
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).toContain('error=account_not_linked');
    await browser.get('/api/me').expect(401);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, (await userId(VICTIM))!));
    expect(methods.map((method) => method.providerId)).toEqual(['credential']);
  });

  it('makes no account from a network that did not confirm the email: the person is sent to Create account', async () => {
    standInGitHub(VICTIM, false);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).toContain('error=network_email_unconfirmed');
    await browser.get('/api/me').expect(401);
    expect(await userId(VICTIM)).toBeUndefined();
  });

  it("an older confirmation link no longer confirms anything: it opens Create account, and no new one is sent", async () => {
    await strangersOlderSignUp();
    expect((await api.browser().post('/api/auth/send-verification-email').send({ email: VICTIM })).status).toBe(404);
    const opened = await api.browser().get('/api/auth/verify-email?token=an-older-link').expect(302);
    expect(opened.headers.location).toBe(`${api.config.appUrl}/create-account`);
    expect((await handle.db.select({ confirmed: authUsers.emailVerified }).from(authUsers).where(eq(authUsers.email, VICTIM)))[0]?.confirmed).toBe(false);
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD })).status).toBe(403);
  });

  it("the owner takes an older stranger's account over from the link, and a network joins it after", async () => {
    await strangersOlderSignUp();
    await ownerFinishes();
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD })).status).toBe(401);
    standInGitHub(VICTIM, true);
    const { browser, landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await browser.get('/api/me').expect(200);
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, (await userId(VICTIM))!));
    expect(methods.map((method) => method.providerId).sort()).toEqual(['credential', 'github']);
  });

  it("lets no session on an account never confirmed add a network, so none can join it after its owner takes it over", async () => {
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    await before.browser().post('/api/auth/sign-up/email').send({ email: VICTIM, password: STRANGERS_PASSWORD, name: '' }).expect(200);
    const signedIn = await before.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: STRANGERS_PASSWORD }).expect(200);
    await before.close();
    // The stranger's cookie, from the copy without mail, on this one.
    const cookie = signedIn.headers['set-cookie'] as unknown as string[];
    const refused = await api.browser().post('/api/auth/link-social').set('Cookie', cookie).send({ provider: 'github', callbackURL: '/' });
    expect(refused.status).toBe(403);
    // A confirmed person may: the route is there, and the refusal is about the account.
    const owner = await api.person('someone@builtiz.test');
    await owner.agent.post('/api/auth/link-social').send({ provider: 'github', callbackURL: '/' }).expect(200);
  });

  it('keeps the password and the sign-ins of a person who made their account from the link', async () => {
    const owner = await api.person(VICTIM);
    standInGitHub(VICTIM, true);
    const { landed } = await signInWithGitHub();
    expect(landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
    const methods = await handle.db.select({ providerId: authSignInMethods.providerId }).from(authSignInMethods).where(eq(authSignInMethods.userId, owner.userId));
    expect(methods.map((method) => method.providerId).sort()).toEqual(['credential', 'github']);
    await owner.agent.get('/api/me').expect(200);
    expect((await handle.db.select().from(authSessions).where(and(eq(authSessions.userId, owner.userId)))).length).toBeGreaterThanOrEqual(2);
  });

  it('keeps a first password set in Settings by someone who joined with a network, at their next network sign-in', async () => {
    standInGitHub(VICTIM, true);
    const { browser } = await signInWithGitHub();
    await browser.post('/api/password').send({ password: TEST_PASSWORD }).expect(204);
    const again = await signInWithGitHub();
    expect(again.landed).not.toContain('error');
    await api.browser().post('/api/auth/sign-in/email').send({ email: VICTIM, password: TEST_PASSWORD }).expect(200);
  });
});

it('checks worker agreement again when a hosted network signup returns, then enrolls a Free account on recovery', async () => {
  await api.close();
  api = await testApp(handle, queue, {
    signIn: { appUrl: 'https://app.builtiz.com', networks: { github: { clientId: 'stand-in-id', clientSecret: 'stand-in-secret' } } },
    networks: createNetworks({ X_POST_CAPS: 'on', BILLING: 'free' }),
  });
  standInGitHub(VICTIM, true);
  await handle.pool.query("delete from job_runs where name like 'billing-mode:%'");
  await markBillingMode(handle.db, 'worker', 'free');
  expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('open');

  // Supertest runs over HTTP, so copy the HTTPS state and session cookies explicitly.
  const cookieOf = (response: { headers: Record<string, unknown> }) => (response.headers['set-cookie'] as string[]).map((entry) => entry.split(';')[0]).join('; ');
  async function hostedCallback(workerChanged: 'mismatch' | 'conflict' | false) {
    const browser = api.browser();
    const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'github', callbackURL: '/', errorCallbackURL: '/sign-in' }).expect(200);
    const state = new URL(started.body.url as string).searchParams.get('state');
    if (workerChanged) await markBillingMode(handle.db, 'worker', 'off');
    if (workerChanged === 'conflict') await markBillingMode(handle.db, 'worker', 'free');
    return browser.get(`/api/auth/callback/github?code=stand-in-code&state=${state}`).set('cookie', cookieOf(started)).expect(302);
  }

  const refused = await hostedCallback('mismatch');
  expect(refused.headers.location).toContain('error=sign_ups_closed');
  expect(await userId(VICTIM)).toBeUndefined();

  await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
  await markBillingMode(handle.db, 'worker', 'free');
  const conflict = await hostedCallback('conflict');
  expect(conflict.headers.location).toContain('error=sign_ups_closed');
  expect(await userId(VICTIM)).toBeUndefined();

  await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
  await markBillingMode(handle.db, 'worker', 'free');
  const recovery = await hostedCallback(false);
  expect(recovery.headers.location).not.toContain('error=');
  const session = cookieOf(recovery);
  await api.browser().get('/api/me').set('cookie', session).expect(200);
  expect((await api.browser().get('/api/plan').set('cookie', session).expect(200)).body).toEqual({ plan: 'free', checkoutAvailable: false });
});

it('an invited email must finish its email link even when a sign-in network confirmed that address', async () => {
  await api.close();
  api = await testApp(handle, queue, {
    signIn: { signUps: 'closed', privateSignup: true, networks: { github: { clientId: 'stand-in-id', clientSecret: 'stand-in-secret' } } },
    networks: createNetworks({ X_POST_CAPS: 'on', BILLING: 'free' }),
  });
  expect(await issuePrivateSignup({ db: handle.db, config: api.config, billingMode: 'free', mailer: api.mailer, email: VICTIM })).toBe('sent');
  const token = new URL(api.linkSentTo(VICTIM), api.config.appUrl).searchParams.get('token');
  standInGitHub(VICTIM, true);
  const refused = await signInWithGitHub();
  expect(refused.landed).toContain('error=sign_ups_closed');
  await refused.browser.get('/api/me').expect(401);
  expect(await userId(VICTIM)).toBeUndefined();
  await api.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD }).expect(200);
  expect(await userId(VICTIM)).toBeDefined();
});
