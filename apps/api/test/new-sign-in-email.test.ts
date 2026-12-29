import { accounts, authSessions, authSignInMethods, authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSignIn } from '../src/sign-in/devices.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, waitFor, type TestApp, type TestPerson } from './helpers.js';

/** The email about a new sign-in: for a browser and system the person is not signed in on, whichever way they signed in. */
let handle: DbHandle;
let queue: Queue;
let api: TestApp;

const ADA = 'ada@builtiz.test';
const SUBJECT = 'New sign-in to your Builtiz account';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const NEWER_MAC = MAC.replace('143', '144');
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0';
const told = () => api.mailer.sent.filter((sent) => sent.subject === SUBJECT);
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

/** A person whose account and password are two hours old, signed in on Chrome on a Mac. */
async function person(): Promise<TestPerson> {
  const who = await api.person(ADA);
  await handle.db.update(authSessions).set({ userAgent: MAC }).where(eq(authSessions.userId, who.userId));
  await longAgo();
  api.mailer.sent.length = 0;
  return who;
}
async function longAgo() {
  const then = sql`now() - interval '2 hours'`;
  await handle.db.update(authUsers).set({ createdAt: then });
  await handle.db.update(authSignInMethods).set({ updatedAt: then });
  await handle.db.update(authSessions).set({ createdAt: then });
}
const signIn = (userAgent: string, password = TEST_PASSWORD) => api.browser().post('/api/auth/sign-in/email').set('user-agent', userAgent).send({ email: ADA, password }).expect(200);

async function reset(newPassword: string) {
  await api.browser().post('/api/auth/request-password-reset').send({ email: ADA }).expect(200);
  await waitFor(async () => api.mailer.sent.find((sent) => sent.text.includes('/reset-password')), 2000);
  const token = new URL(api.linkSentTo(ADA), api.config.appUrl).pathname.split('/').pop();
  await api.browser().post('/api/auth/reset-password').send({ token, newPassword }).expect(200);
}

/** GitHub's answers for one person whose email it has confirmed. */
async function signInWithGitHub(userAgent: string) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://github.com/login/oauth/access_token')) return json({ access_token: 'stand-in-token', token_type: 'bearer', scope: 'read:user,user:email' });
    if (url === 'https://api.github.com/user') return json({ id: 4242, login: 'ada', name: 'Ada', email: ADA, avatar_url: '' });
    if (url === 'https://api.github.com/user/emails') return json([{ email: ADA, primary: true, verified: true }]);
    return real(input, init);
  });
  const browser = api.browser();
  const started = await browser.post('/api/auth/sign-in/social').send({ provider: 'github', callbackURL: '/', errorCallbackURL: '/sign-in' }).expect(200);
  const state = new URL(started.body.url as string).searchParams.get('state');
  await browser.get(`/api/auth/callback/github?code=stand-in-code&state=${state}`).set('user-agent', userAgent).expect(302);
}

describe('the email about a new sign-in', () => {
  it('goes to the person for another browser and system, with both and the time in their city', async () => {
    const who = await person();
    await handle.db.update(accounts).set({ timeZone: 'America/Los_Angeles' }).where(eq(accounts.id, who.accountId));
    await signIn(WINDOWS);
    const email = await waitFor(async () => told()[0], 2000);
    expect(email).toMatchObject({ to: ADA, security: 'signed-in' });
    expect(email.text).toContain('Firefox on Windows');
    expect(email.text).toContain('(Los Angeles time)');
    expect(email.text).toContain(`${api.config.appUrl}/forgot-password`);
    expect(email.text).toContain('another network, change your password there too');
    await settled();
    expect(told()).toHaveLength(1);
  });

  it.each([
    ['another browser on the same system', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0', 'Firefox on Mac'],
    ['the same browser on another system', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'Chrome on Windows'],
  ])('goes for %s', async (_, userAgent, words) => {
    await person();
    await signIn(userAgent);
    expect((await waitFor(async () => told()[0], 2000)).text).toContain(words);
  });

  it('goes for a sign-in with a network too', async () => {
    await person();
    await signInWithGitHub(WINDOWS);
    await waitFor(async () => told()[0], 2000);
  });

  it('does not go for the browser and system the person is signed in on, also after the browser updated itself', async () => {
    await person();
    await signIn(NEWER_MAC);
    await settled();
    expect(told()).toEqual([]);
  });

  it('goes when the person is signed in nowhere: Builtiz keeps no list of devices to compare with', async () => {
    const who = await person();
    await who.agent.post('/api/auth/sign-out').send({}).expect(200);
    await signIn(MAC);
    await waitFor(async () => told()[0], 2000);
  });

  it('goes when the sign-in on that browser and system has ended', async () => {
    const who = await person();
    await handle.db.update(authSessions).set({ expiresAt: sql`now() - interval '1 minute'` }).where(eq(authSessions.userId, who.userId));
    await signIn(MAC);
    await waitFor(async () => told()[0], 2000);
  });

  it('goes once when two sign-ins from the same new device come at the same moment', async () => {
    const who = await person();
    const at = new Date();
    const pair = await handle.db
      .insert(authSessions)
      .values(['one', 'two'].map((token) => ({ userId: who.userId, token, userAgent: WINDOWS, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) })))
      .returning();
    // Both are written before either is looked at, as when they collide.
    const found = await Promise.all(pair.map((session) => newSignIn(handle.db, session, false)));
    expect(found.filter(Boolean)).toHaveLength(1);
  });

  it('does not go when the account is made: with the link, or with a network', async () => {
    await api.person(ADA);
    await settled();
    expect(told()).toEqual([]);
    await forgetEveryone(handle);
    await signInWithGitHub(WINDOWS);
    await settled();
    expect(told()).toEqual([]);
  });

  it('does not go when the password was just reset or changed, which has its own email; the next new device does', async () => {
    const who = await person();
    await who.agent.post('/api/auth/change-password').set('user-agent', WINDOWS).send({ currentPassword: TEST_PASSWORD, newPassword: 'another good password' }).expect(200);
    await settled();
    expect(told()).toEqual([]);

    await longAgo();
    await reset('a third good password');
    await signIn(WINDOWS, 'a third good password');
    await settled();
    expect(told()).toEqual([]);
    await signIn(MAC, 'a third good password');
    await waitFor(async () => told()[0], 2000);
  });

  it("compares with the person's own sign-ins: someone else's on that browser and system hides nothing", async () => {
    await person();
    const grace = await api.person('grace@builtiz.test');
    await handle.db.update(authSessions).set({ userAgent: WINDOWS }).where(eq(authSessions.userId, grace.userId));
    await longAgo();
    await signIn(WINDOWS);
    expect(await waitFor(async () => told()[0], 2000)).toMatchObject({ to: ADA });
  });

  it('goes for a sign-in with a network right after a reset: a new password does not close that way in', async () => {
    await person();
    await signInWithGitHub(MAC);
    await longAgo();
    await reset('a fourth good password');
    await signInWithGitHub(WINDOWS);
    await waitFor(async () => told()[0], 2000);
  });

  it('gives advice that works for a person with no password: a reset makes one and signs out every device', async () => {
    const who = await person();
    await signInWithGitHub(MAC);
    await handle.db.delete(authSignInMethods).where(and(eq(authSignInMethods.userId, who.userId), eq(authSignInMethods.providerId, 'credential')));
    await reset('a first good password');
    expect(await handle.db.select().from(authSessions).where(eq(authSessions.userId, who.userId))).toEqual([]);
    await signIn(MAC, 'a first good password');
  });

  it('never stops a sign-in when the check itself fails', async () => {
    await person();
    const unheld: unknown[] = [];
    const hear = (reason: unknown) => unheld.push(reason);
    process.on('unhandledRejection', hear);
    await handle.db.execute(sql`alter table accounts rename to accounts_away`);
    try {
      await signIn(WINDOWS);
      await settled();
    } finally {
      await handle.db.execute(sql`alter table accounts_away rename to accounts`);
      process.off('unhandledRejection', hear);
    }
    expect(unheld).toEqual([]);
    expect(told()).toEqual([]);
  });

  it('never stops a sign-in: an odd time zone, or a mail service that is down', async () => {
    const who = await person();
    await handle.db.update(accounts).set({ timeZone: 'Mars/Olympus' }).where(eq(accounts.id, who.accountId));
    await signIn(WINDOWS);
    expect((await waitFor(async () => told()[0], 2000)).text).toContain('(universal time)');
    vi.spyOn(api.mailer, 'send').mockRejectedValue(new Error('down'));
    await signIn('Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0');
    await settled();
  });
});
