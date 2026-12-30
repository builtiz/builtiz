import { accounts, authOneTimeCodes, authSignInMethods, authUsers, jobRuns, memberships, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { markBillingMode } from '../src/billing/billing-agree.js';
import { createNetworks } from '../src/networks/networks.js';
import { readSignInConfig } from '../src/sign-in/config.js';
import { finishPrivateSignup, issuePrivateSignup, revokePrivateSignup } from '../src/sign-in/private-signup.js';
import { forgetEndedSignUps } from '../src/sign-in/sign-up-by-link.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, TEST_TOKEN_KEYS, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp | undefined;

const email = 'tester@builtiz.test';
const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BILLING: 'free', X_POST_CAPS: 'on' });
const signup = '/api/auth/sign-up';

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.delete(jobRuns).where(like(jobRuns.name, 'billing-mode:%'));
});
afterEach(async () => {
  await api?.close();
  api = undefined;
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

async function start(privateSignup = true, appUrl = 'http://builtiz.test') {
  await api?.close();
  api = await testApp(handle, queue, { networks, signIn: { signUps: 'closed', privateSignup, appUrl } });
  return api;
}

const people = () => handle.db.select().from(authUsers);

function issue(app: TestApp, to = email) {
  return issuePrivateSignup({ db: handle.db, config: app.config, billingMode: 'free', mailer: app.mailer, email: to });
}

function tokenFrom(app: TestApp, to = email): string {
  const link = new URL(app.linkSentTo(to), app.config.appUrl);
  expect(link.pathname).toBe('/choose-password');
  expect([...link.searchParams.keys()]).toEqual(['token']);
  return link.searchParams.get('token')!;
}

describe('private signup', () => {
  it('requires an explicit switch on a closed copy that sends email', () => {
    const base = { APP_URL: 'http://localhost:3001', BETTER_AUTH_SECRET: 'a-secret-only-used-by-tests-123456', SIGNUPS: 'closed', SMTP_URL: 'smtp://unused.test', MAIL_FROM: 'Builtiz <hello@builtiz.test>' };
    expect(readSignInConfig(base).privateSignup).toBeFalsy();
    expect(readSignInConfig({ ...base, PRIVATE_SIGNUP: 'true' }).privateSignup).toBe(true);
    expect(() => readSignInConfig({ ...base, PRIVATE_SIGNUP: 'yes' })).toThrow();
    expect(() => readSignInConfig({ ...base, PRIVATE_SIGNUP: 'true', SIGNUPS: 'open' })).toThrow();
    expect(() => readSignInConfig({ ...base, PRIVATE_SIGNUP: 'true', SMTP_URL: undefined, MAIL_FROM: undefined })).toThrow();
  });

  it('keeps registration closed, mails only the named inbox, and makes a confirmed Free account once', async () => {
    const open = await testApp(handle, queue, { networks });
    const owner = await open.person('owner@builtiz.test');
    await open.close();

    const app = await start();
    expect((await app.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    expect(token).toMatch(/^private\./);
    const rows = await handle.db.select().from(authOneTimeCodes);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(app.mailer.sent.map((mail) => mail.to)).toEqual([email]);
    expect(await people()).toHaveLength(1);

    // Public signup cannot request an invitation, even with the intended inbox's name.
    for (const address of [email, 'someone-else@builtiz.test']) {
      await app.browser().post(signup + '/start').send({ email: address }).expect(200);
      const direct = await app.browser().post(signup + '/email').send({ email: address, password: TEST_PASSWORD, name: '' });
      expect(direct.status).toBeGreaterThanOrEqual(400);
    }
    expect(app.mailer.sent.map((mail) => mail.to)).toEqual([email]);
    await app.browser().post('/api/auth/sign-in/email').send({ email: owner.email, password: TEST_PASSWORD }).expect(200);

    const browser = app.browser();
    for (let i = 0; i < 2; i++) expect((await browser.post(signup + '/peek').send({ token }).expect(200)).body).toEqual({ email });
    await browser.post(signup + '/finish').send({ token, password: 'short' }).expect(400);
    await app.browser().post(signup + '/finish').set('origin', 'https://elsewhere.example').send({ token, password: TEST_PASSWORD }).expect(403);
    expect(await people()).toHaveLength(1);

    const second = app.browser();
    const answers = await Promise.all([browser, second].map((candidate) => candidate.post(signup + '/finish').send({ token, password: TEST_PASSWORD })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect((await people()).find((user) => user.email === email)?.emailVerified).toBe(true);
    const tester = await handle.db.select({ userId: authUsers.id, accountId: accounts.id, free: accounts.freePlanEnrolled, createdAt: accounts.createdAt })
      .from(authUsers).innerJoin(memberships, eq(memberships.userId, authUsers.id))
      .innerJoin(accounts, eq(accounts.id, memberships.accountId)).where(eq(authUsers.email, email));
    expect(tester).toHaveLength(1);
    expect(tester[0]!.free).toBe(true);
    expect(tester[0]!.accountId).not.toBe(owner.accountId);
    const signedIn = answers[0]!.status === 200 ? browser : second;
    expect((await signedIn.get('/api/me').expect(200)).body.accountId).toBe(tester[0]!.accountId);
    expect((await signedIn.get('/api/plan').expect(200)).body).toEqual({ plan: 'free', checkoutAvailable: false });
    expect(await networks.billing!.planOf(handle.db, tester[0]!.accountId)).toMatchObject({ name: 'free', monthFrom: tester[0]!.createdAt });
    expect(app.mailer.sent.filter((mail) => mail.subject === 'Your Builtiz account is ready')).toHaveLength(1);
    expect(await handle.db.select().from(authSignInMethods).where(eq(authSignInMethods.userId, tester[0]!.userId))).toHaveLength(1);
    const returned = app.browser();
    await returned.post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD }).expect(200);
    expect((await returned.get('/api/me').expect(200)).body.accountId).toBe(tester[0]!.accountId);
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(400);
    await app.browser().post(signup + '/peek').send({ token }).expect(400);
    expect(await issue(app, 'another@builtiz.test')).toBe('spent');
    await revokePrivateSignup(handle.db);
    expect(await issue(app, 'another@builtiz.test')).toBe('spent');
    expect(await people()).toHaveLength(2);
    await app.browser().post('/api/auth/request-password-reset').send({ email }).expect(200);
    const resetToken = app.linkSentTo(email).match(/reset-password\/([^?]+)/)![1];
    await app.browser().post('/api/auth/reset-password').send({ token: resetToken, newPassword: 'a new tester password' }).expect(200);
    await signedIn.get('/api/me').expect(401);
    await app.browser().post('/api/auth/sign-in/email').send({ email, password: 'a new tester password' }).expect(200);
  });

  it('allows one pending invite across concurrent operators, and withdrawal invalidates its link', async () => {
    const app = await start();
    const issued = await Promise.all([issue(app), issue(app, 'another@builtiz.test')]);
    expect(issued.sort()).toEqual(['sent', 'waiting']);
    expect(app.mailer.sent).toHaveLength(1);
    const first = tokenFrom(app, app.mailer.sent[0]!.to);
    await revokePrivateSignup(handle.db);
    await app.browser().post(signup + '/peek').send({ token: first }).expect(400);
    await app.browser().post(signup + '/finish').send({ token: first, password: TEST_PASSWORD }).expect(400);
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    expect(token).not.toBe(first);
    await handle.db.update(authOneTimeCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(like(authOneTimeCodes.identifier, 'sign-up:private:%'));
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(400);
    await forgetEndedSignUps(handle.db);
    expect(await handle.db.select().from(authOneTimeCodes)).toHaveLength(0);
    expect(await people()).toHaveLength(0);
  });

  it('leaves an uncertain mail delivery pending until the operator withdraws it', async () => {
    const app = await start();
    await expect(issuePrivateSignup({
      db: handle.db, config: app.config, billingMode: 'free',
      mailer: { send: async () => { throw new Error('synthetic transport failure'); } }, email,
    })).rejects.toThrow();
    expect(await issue(app, 'another@builtiz.test')).toBe('waiting');
    expect(await people()).toHaveLength(0);
    expect(app.mailer.sent).toHaveLength(0);
    await revokePrivateSignup(handle.db);
    expect(await issue(app)).toBe('sent');
  });

  it('a withdrawal while a password is being prepared leaves nothing created', async () => {
    const app = await start();
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    let proceed!: () => void;
    let checked!: () => void;
    const checkedLink = new Promise<void>((resolve) => { checked = resolve; });
    const continueHash = new Promise<void>((resolve) => { proceed = resolve; });
    const finished = finishPrivateSignup(handle.db, { config: app.config, billingMode: 'free' }, token, async () => {
      checked();
      await continueHash;
      return 'unused hash';
    });
    await checkedLink;
    await revokePrivateSignup(handle.db);
    proceed();
    expect(await finished).toEqual({ kind: 'dead' });
    expect(await people()).toHaveLength(0);
    expect(await issue(app)).toBe('sent');
  });

  it('rolls back the entire account and the invitation claim if account provisioning fails', async () => {
    const app = await start();
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    // Fail the real membership write after the person and credential have been written in the transaction.
    await handle.pool.query(`
      create function private_signup_test_failure() returns trigger language plpgsql as $$
      begin raise exception 'synthetic provisioning failure'; end $$;
      create trigger private_signup_test_failure before insert on memberships
      for each row execute function private_signup_test_failure();
    `);
    try {
      await expect(finishPrivateSignup(handle.db, { config: app.config, billingMode: 'free' }, token, async () => 'unused hash')).rejects.toThrow();
      expect(await people()).toHaveLength(0);
      expect(await handle.db.select().from(authSignInMethods)).toHaveLength(0);
      expect(await handle.db.select().from(accounts)).toHaveLength(0);
      expect(await handle.db.select().from(memberships)).toHaveLength(0);
      expect((await app.browser().post(signup + '/peek').send({ token }).expect(200)).body).toEqual({ email });
    } finally {
      await handle.pool.query('drop trigger private_signup_test_failure on memberships; drop function private_signup_test_failure()');
    }
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(200);
  });

  it('cannot issue or finish when disabled, and never trusts earlier public links', async () => {
    const open = await testApp(handle, queue, { networks });
    await open.browser().post(signup + '/start').send({ email: 'earlier@builtiz.test' }).expect(200);
    const earlier = tokenFrom(open, 'earlier@builtiz.test');
    await open.close();

    let app = await start(false);
    expect(await issue(app)).toBe('disabled');
    expect(app.mailer.sent).toHaveLength(0);
    app = await start();
    await app.browser().post(signup + '/finish').send({ token: earlier, password: TEST_PASSWORD }).expect(403);
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    app = await start(false);
    await app.browser().post(signup + '/peek').send({ token }).expect(400);
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(400);
    expect(await people()).toHaveLength(0);
  });

  it('does not admit anyone on a hosted copy until the Free worker agrees at issuance and completion', async () => {
    const app = await start(true, 'https://app.builtiz.com');
    expect(await issue(app)).toBe('unready');
    await markBillingMode(handle.db, 'worker', 'free');
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    await markBillingMode(handle.db, 'worker', 'off');
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(403);
    expect(await people()).toHaveLength(0);
    await handle.db.delete(jobRuns).where(eq(jobRuns.name, 'billing-mode:worker-v2:off'));
    await app.browser().post(signup + '/finish').send({ token, password: TEST_PASSWORD }).expect(200);
    expect(await people()).toHaveLength(1);
  });

  it('rejects existing users, invalid mail addresses, and an account created after the invitation', async () => {
    const open = await testApp(handle, queue, { networks });
    await open.person('known@builtiz.test');
    await open.close();
    const app = await start();
    expect(await issue(app, 'known@BUILTIZ.TEST')).toBe('existing_account');
    expect(await issue(app, 'a@builtiz.test,b@builtiz.test')).toBe('invalid_email');
    expect(await issue(app)).toBe('sent');
    const token = tokenFrom(app);
    // An account that already exists must never be taken over by a private invitation.
    const reopened = await testApp(handle, queue, { networks });
    const existing = await reopened.person(email);
    await reopened.close();
    const refused = await app.browser().post(signup + '/finish').send({ token, password: 'changed password unexpectedly' }).expect(400);
    expect(refused.body.code).toBe('account_exists');
    const returned = app.browser();
    await returned.post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD }).expect(200);
    expect((await returned.get('/api/me').expect(200)).body.accountId).toBe(existing.accountId);
  });
});
