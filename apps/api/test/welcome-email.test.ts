import { authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, waitFor, type TestApp } from './helpers.js';

/** The welcome: once, when an account is made, whichever way it was made. Never to an address nobody confirmed. */
let handle: DbHandle;
let queue: Queue;
let api: TestApp;

const ADA = 'ada@builtiz.test';
const WELCOME = 'Your Builtiz account is ready';
const welcomes = () => api.mailer.sent.filter((sent) => sent.subject === WELCOME);
/** Emails are sent without the answer waiting for them: long enough for one that should not come. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 300));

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
  await api.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

/** GitHub's answers for one person whose email it has confirmed, or not. */
function standInGitHub(email: string, verified = true) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://github.com/login/oauth/access_token')) return json({ access_token: 'stand-in-token', token_type: 'bearer', scope: 'read:user,user:email' });
    if (url === 'https://api.github.com/user') return json({ id: 4242, login: 'ada', name: 'Ada', email, avatar_url: '' });
    if (url === 'https://api.github.com/user/emails') return json([{ email, primary: true, verified }]);
    return real(input, init);
  });
}
async function signInWithGitHub() {
  const browser = api.browser();
  const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'github', callbackURL: '/', errorCallbackURL: '/sign-in' }).expect(200);
  const state = new URL(started.body.url as string).searchParams.get('state');
  await browser.get(`/api/auth/callback/github?code=stand-in-code&state=${state}`).expect(302);
}
async function finishFromTheLink() {
  await api.browser().post('/api/auth/sign-up/start').send({ email: ADA }).expect(200);
  const token = new URL(api.linkSentTo(ADA), api.config.appUrl).searchParams.get('token');
  await api.browser().post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD }).expect(200);
}

describe('the welcome email', () => {
  it('goes once when the password is chosen from the link, and not before', async () => {
    await api.browser().post('/api/auth/sign-up/start').send({ email: ADA }).expect(200);
    await settled();
    expect(welcomes()).toEqual([]);
    await finishFromTheLink();
    const email = await waitFor(async () => welcomes()[0], 2000);
    expect(email).toMatchObject({ to: ADA, toMany: 'welcome' });
    expect(email.text).toContain(`${api.config.appUrl}/social-accounts`);
    await api.browser().post('/api/auth/sign-in/email').send({ email: ADA, password: TEST_PASSWORD }).expect(200);
    await settled();
    expect(welcomes()).toHaveLength(1);
  });

  it('goes once to a person who signs up with a network, and not when they sign in again', async () => {
    standInGitHub(ADA);
    await signInWithGitHub();
    await waitFor(async () => welcomes()[0], 2000);
    await signInWithGitHub();
    await settled();
    expect(welcomes().map((sent) => sent.to)).toEqual([ADA]);
  });

  it('does not go to an address a network has not confirmed: no account is made', async () => {
    standInGitHub(ADA, false);
    await signInWithGitHub();
    await settled();
    expect(await handle.db.select().from(authUsers).where(eq(authUsers.email, ADA))).toEqual([]);
    expect(welcomes()).toEqual([]);
  });

  it('does not go when an older account that was used is taken back: that person gets what it held', async () => {
    await api.close();
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    await before.browser().post('/api/auth/sign-up/email').send({ email: ADA, password: 'a stranger chose this one', name: '' }).expect(200);
    await before.browser().post('/api/auth/sign-in/email').send({ email: ADA, password: 'a stranger chose this one' }).expect(200);
    await before.close();
    api = await testApp(handle, queue);
    await finishFromTheLink();
    await waitFor(async () => api.mailer.sent.find((sent) => sent.subject === 'Your Builtiz password changed'), 2000);
    await settled();
    expect(welcomes()).toEqual([]);
  });

  it('goes when the link finishes an account that was made and never used', async () => {
    await api.close();
    const before = await testApp(handle, queue, { signIn: { mail: undefined } });
    await before.browser().post('/api/auth/sign-up/email').send({ email: ADA, password: 'a stranger chose this one', name: '' }).expect(200);
    await before.close();
    api = await testApp(handle, queue);
    await finishFromTheLink();
    await waitFor(async () => welcomes()[0], 2000);
  });
});
