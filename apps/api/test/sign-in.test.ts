import { authSessions, authUsers, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { announceFirstPersonCode } from '../src/sign-in/auth.js';
import { hostedSignupsHavePlan, markBillingMode } from '../src/billing/billing-agree.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_PASSWORD, type TestApp } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.pool.query("delete from job_runs where name like 'billing-mode:%'");
});
afterEach(async () => {
  await api?.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

/** The emails of everyone who has an account. A refused sign-up is answered like a new one, so the tests look here. */
/** The token of the last Create account link emailed to this address. */
const tokenSentTo = (email: string) => new URL(api!.linkSentTo(email), api!.config.appUrl).searchParams.get('token');

const people = async () => (await handle.db.select({ email: authUsers.email }).from(authUsers)).map((row) => row.email).sort();

const SOME_ID = '00000000-0000-4000-8000-000000000000';
/** Every route that reads or changes a person's things. */
const CLOSED_ROUTES: Array<['get' | 'post' | 'patch' | 'delete', string]> = [
  ['get', '/api/drafts'],
  ['post', '/api/drafts'],
  ['get', `/api/drafts/${SOME_ID}`],
  ['patch', `/api/drafts/${SOME_ID}`],
  ['delete', `/api/drafts/${SOME_ID}`],
  ['post', `/api/drafts/${SOME_ID}/restore`],
  ['post', `/api/drafts/${SOME_ID}/schedule`],
  ['get', '/api/posts?view=scheduled'],
  ['get', `/api/posts/${SOME_ID}`],
  ['patch', `/api/posts/${SOME_ID}`],
  ['post', `/api/posts/${SOME_ID}/cancel`],
  ['post', `/api/posts/${SOME_ID}/restore`],
  ['post', `/api/posts/${SOME_ID}/update`],
  ['patch', '/api/account'],
  ['get', '/api/me'],
  ['post', '/api/password'],
];

describe('not signed in', () => {
  it('is refused on every route but the health checks, in plain words', async () => {
    api = await testApp(handle, queue);
    for (const [method, path] of CLOSED_ROUTES) {
      const answer = await api.browser()[method](path).send(method === 'get' || method === 'delete' ? undefined : {});
      expect([method, path, answer.status]).toEqual([method, path, 401]);
      expect(answer.body.message).toBe('Sign in to use Builtiz. Nothing was changed.');
    }
    await api.browser().get('/api/healthz').expect(200);
    await api.browser().get('/api/readyz').expect(200);
  });

  it('is refused with a made-up cookie', async () => {
    api = await testApp(handle, queue);
    await api.browser().get('/api/drafts').set('cookie', 'builtiz.session_token=made-up.signature').expect(401);
  });
});

describe('signing in and out', () => {
  it('answers a wrong password and an unknown email the same way', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('known@builtiz.test');
    const wrongPassword = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'not the password' });
    const unknownEmail = await api.browser().post('/api/auth/sign-in/email').send({ email: 'nobody@builtiz.test', password: 'not the password' });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('gives each sign-in its own cookie, which scripts cannot read', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const one = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const two = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const cookieOf = (answer: typeof one) => (answer.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('builtiz.session_token='))!;
    expect(cookieOf(one).split(';')[0]).not.toBe(cookieOf(two).split(';')[0]);
    expect(cookieOf(one)).toMatch(/HttpOnly/i);
    expect(cookieOf(one)).toMatch(/SameSite=Lax/i);
  });

  it('marks the cookie Secure when the web app is on https', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('https@builtiz.test');
    await api.close();
    api = await testApp(handle, queue, { signIn: { appUrl: 'https://app.builtiz.test' } });
    const answer = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const cookie = (answer.headers['set-cookie'] as unknown as string[]).find((c) => c.includes('session_token='))!;
    expect(cookie).toMatch(/^__Secure-/);
    expect(cookie).toMatch(/; Secure/i);
  });

  it('signs out at once: the same cookie is refused afterwards', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const fresh = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    const kept = (fresh.headers['set-cookie'] as unknown as string[]).map((cookie) => cookie.split(';')[0]).join('; ');
    await api.browser().get('/api/me').set('cookie', kept).expect(200);
    await api.browser().post('/api/auth/sign-out').set('cookie', kept).send({}).expect(200);
    await api.browser().get('/api/me').set('cookie', kept).expect(401);
    await person.agent.post('/api/auth/sign-out').send({}).expect(200);
    await person.agent.get('/api/me').expect(401);
  });

  it('refuses a session that ended', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    await handle.db.update(authSessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(authSessions.userId, person.userId));
    await person.agent.get('/api/drafts').expect(401);
  });

  it('signs out every other device when asked, and keeps this one', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const other = api.browser();
    await other.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    await other.get('/api/me').expect(200);
    await person.agent.post('/api/auth/revoke-other-sessions').send({}).expect(200);
    await other.get('/api/me').expect(401);
    await person.agent.get('/api/me').expect(200);
  });

  it('refuses a call from another site', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const answer = await person.agent.post('/api/auth/sign-out').set('origin', 'https://evil.example').send({});
    expect(answer.status).toBe(403);
    await person.agent.get('/api/me').expect(200);
  });
});

describe('a call that changes something, from anywhere but the web app', () => {
  it('is refused on our own routes too: another site, a sibling address, another port, or no origin at all', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const draft = await person.agent.post('/api/drafts').send({ title: 'Mine' }).expect(201);
    for (const origin of ['https://evil.example', 'http://other.builtiz.test', `${api.config.appUrl}:8080`, 'null']) {
      const calls = [
        person.agent.post('/api/drafts').set('origin', origin).send({ title: 'planted' }),
        person.agent.patch(`/api/drafts/${draft.body.id}`).set('origin', origin).send({ title: 'changed', revision: 1 }),
        person.agent.delete(`/api/drafts/${draft.body.id}`).set('origin', origin),
        person.agent.post(`/api/drafts/${draft.body.id}/schedule`).set('origin', origin).send({ revision: 1, publishAt: new Date(Date.now() + 3_600_000).toISOString() }),
        person.agent.patch('/api/account').set('origin', origin).send({ timeZone: 'Asia/Tokyo' }),
        person.agent.post('/api/password').set('origin', origin).send({ password: 'attacker-chosen-pw' }),
        person.agent.post('/api/setup').set('origin', origin).send({ code: 'aaaa-bbbb-cccc' }),
      ];
      for (const answer of await Promise.all(calls)) expect([origin, answer.status]).toEqual([origin, 403]);
    }
    const noOrigin = await person.agent.post('/api/drafts').unset('origin').send({ title: 'planted' });
    expect(noOrigin.status).toBe(403);
    const list = await person.agent.get('/api/drafts').expect(200);
    expect(list.body.drafts.map((d: { title: string }) => d.title)).toEqual(['Mine']);
  });

  it('a form body is never read, so a form from another page cannot plant a draft, a post or a password', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const draft = await person.agent.post('/api/drafts').send({ title: 'Real', text: 'real words' }).expect(201);
    const post = await person.agent.post(`/api/drafts/${draft.body.id}/schedule`).type('form').send({ revision: '1', publishAt: '2030-01-01T09:00:00Z' });
    expect(post.status).toBe(400);
    const password = await person.agent.post('/api/password').type('form').send({ password: 'attacker-chosen-pw' });
    expect(password.status).toBe(400);
    await person.agent.post('/api/drafts').type('form').send({ title: 'planted' });
    const list = await person.agent.get('/api/drafts').expect(200);
    expect(list.body.drafts.map((d: { title: string }) => d.title)).not.toContain('planted');
  });
});

describe("the sign-in library's own routes", () => {
  it('refuse a change from another site even with no cookie, so a page elsewhere cannot make Builtiz send email', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('target@builtiz.test');
    const before = api.mailer.sent.length;
    for (const origin of ['https://evil.example', 'null', undefined]) {
      for (const [path, body] of [
        ['/api/auth/request-password-reset', { email: person.email }],
        ['/api/auth/send-verification-email', { email: person.email }],
        ['/api/auth/sign-out', {}],
        ['/api/auth/sign-in/email', { email: person.email, password: TEST_PASSWORD }],
      ] as const) {
        const call = request(api.app.getHttpServer()).post(path);
        const answer = await (origin ? call.set('origin', origin) : call).send(body);
        expect([origin, path, answer.status]).toEqual([origin, path, 403]);
        expect(answer.headers['set-cookie']).toBeUndefined();
      }
    }
    expect(api.mailer.sent.length).toBe(before);
  });

  it('read only JSON, and only a small body that says its size', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const form = await api.browser().post('/api/auth/sign-in/email').type('form').send({ email: person.email, password: TEST_PASSWORD });
    expect(form.status).toBe(415);
    expect(form.headers['set-cookie']).toBeUndefined();
    const large = await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD, padding: 'x'.repeat(200_000) });
    expect(large.status).toBe(413);
    expect(large.body.message).toMatch(/too large/);
  });

  it('answer in our words, and keep the API running, when a request cannot be read at all', async () => {
    api = await testApp(handle, queue);
    // A forwarded-protocol header with a space in it makes the library fail before it can answer.
    const answer = await api.browser().get('/api/auth/ok').set('x-forwarded-proto', 'a b');
    expect(answer.status).toBe(503);
    expect(answer.body.message).toBe("Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
    // The API still answers afterwards.
    await api.browser().get('/api/healthz').expect(200);
  });

  it('send a reset link that opens our own new-password screen, whatever the caller asked for', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('reset-target@builtiz.test');
    await api.browser().post('/api/auth/request-password-reset').send({ email: person.email, redirectTo: '/api/drafts' }).expect(200);
    const link = api.linkSentTo(person.email);
    expect(decodeURIComponent(link)).toContain(`callbackURL=${api.config.appUrl}/new-password`);
    expect(decodeURIComponent(link)).not.toContain('/api/drafts');
    await api.browser().post('/api/auth/request-password-reset').send({ email: person.email }).expect(200);
    expect(decodeURIComponent(api.linkSentTo(person.email))).toContain('/new-password');
  });
});

describe('an answer that does not wait for the mail service', () => {
  it('takes the same time for an email that has an account as for one that has none', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('slow-mail@builtiz.test');
    // A mail service that takes 400 ms. Only an email with an account is ever sent anything.
    const quick = api.mailer.send.bind(api.mailer);
    api.mailer.send = async (email) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await quick(email);
    };
    const timed = async (path: string, body: object) => {
      const started = performance.now();
      await api.browser().post(path).send(body);
      return performance.now() - started;
    };
    const resetKnown = await timed('/api/auth/request-password-reset', { email: person.email, redirectTo: '/new-password' });
    const resetUnknown = await timed('/api/auth/request-password-reset', { email: 'nobody@builtiz.test', redirectTo: '/new-password' });
    // Had the answer waited for the mail service, the known email would take 400 ms longer than the unknown one.
    expect(resetKnown - resetUnknown).toBeLessThan(200);
    const signUpKnown = await timed('/api/auth/sign-up/start', { email: person.email });
    const signUpNew = await timed('/api/auth/sign-up/start', { email: 'brand-new@builtiz.test' });
    expect(Math.abs(signUpKnown - signUpNew)).toBeLessThan(200);
  });
});

describe('with no mail settings', () => {
  it('answers a sign-up the same way for a new email and for one that has an account, and signs nobody in', async () => {
    api = await testApp(handle, queue, { signIn: { mail: undefined } });
    const fresh = await api.browser().post('/api/auth/sign-up/email').send({ email: 'first@builtiz.test', password: TEST_PASSWORD, name: '' });
    const again = await api.browser().post('/api/auth/sign-up/email').send({ email: 'first@builtiz.test', password: 'another password!', name: '' });
    expect(again.status).toBe(fresh.status);
    expect(Object.keys(again.body).sort()).toEqual(Object.keys(fresh.body).sort());
    expect(fresh.headers['set-cookie']).toBeUndefined();
    // With no email to confirm, the new account signs in with its password at once.
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'first@builtiz.test', password: TEST_PASSWORD }).expect(200);
    await api.browser().post('/api/auth/sign-in/email').send({ email: 'first@builtiz.test', password: 'another password!' }).expect(401);
  });
});

describe('passwords', () => {
  it('resets a forgotten password from an emailed link that works once, and signs out every device', async () => {
    api = await testApp(handle, queue);
    const person = await api.person('forgot@builtiz.test');
    const known = await api.browser().post('/api/auth/request-password-reset').send({ email: person.email, redirectTo: '/new-password' });
    const unknown = await api.browser().post('/api/auth/request-password-reset').send({ email: 'nobody@builtiz.test', redirectTo: '/new-password' });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);

    const token = api.linkSentTo(person.email).match(/reset-password\/([^?]+)/)![1];
    await api.browser().post('/api/auth/reset-password').send({ token, newPassword: 'a brand new password' }).expect(200);
    await person.agent.get('/api/me').expect(401);
    await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(401);
    await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'a brand new password' }).expect(200);
    expect(api.mailer.sent.at(-1)).toMatchObject({ to: person.email, subject: 'Your Builtiz password changed' });
    // The link does not work a second time.
    const again = await api.browser().post('/api/auth/reset-password').send({ token, newPassword: 'yet another password' });
    expect(again.status).toBe(400);
  });

  it('changes a password with the current one, signs out other devices and tells the owner', async () => {
    api = await testApp(handle, queue);
    const person = await api.person();
    const other = api.browser();
    await other.post('/api/auth/sign-in/email').send({ email: person.email, password: TEST_PASSWORD }).expect(200);
    await person.agent.post('/api/auth/change-password').send({ currentPassword: 'wrong one here', newPassword: 'the next password', revokeOtherSessions: true }).expect(400);
    // The caller does not ask for the other devices to be signed out. They are, all the same.
    await person.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'the next password' }).expect(200);
    await other.get('/api/me').expect(401);
    await person.agent.get('/api/me').expect(200);
    expect(api.mailer.sent.at(-1)).toMatchObject({ to: person.email, subject: 'Your Builtiz password changed' });
  });

  it('refuses a password shorter than 10 characters', async () => {
    api = await testApp(handle, queue);
    const answer = await api.browser().post('/api/auth/sign-up/email').send({ email: 'short@builtiz.test', password: 'too short', name: '' });
    expect(answer.status).toBe(400);
  });
});

describe('who may create an account', () => {
  it('closed: nobody can', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'closed' } });
    const refused = await api.browser().post('/api/auth/sign-up/start').send({ email: 'new@builtiz.test' });
    expect(await people()).toEqual([]);
    // Answered like any sign-up, so the answer says nothing; and it signs nobody in.
    expect(refused.status).toBe(200);
    expect(refused.headers['set-cookie']).toBeUndefined();
    expect(api.mailer.sent).toEqual([]);
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
  });

  it('first person only: needs the code from the log, works once, then closes', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const lines: string[] = [];
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    const code = lines[0]!.match(/code: (\S+)$/)![1]!;
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('set_up');

    // Without the code: refused, and no email goes out.
    expect((await api.browser().post('/api/auth/sign-up/start').send({ email: 'stranger@builtiz.test' })).status).toBe(403);
    expect(await people()).toEqual([]);
    const wrong = await api.browser().post('/api/setup').send({ code: 'aaaa-bbbb-cccc' });
    expect(wrong.status).toBe(400);
    expect(api.mailer.sent).toEqual([]);

    // With the code: this browser may create the first account.
    const owner = api.browser();
    await owner.post('/api/setup').send({ code }).expect(204);
    await owner.post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    expect(await people()).toEqual([]);
    // The link may open in another browser (the phone that reads the email). Whoever opens it there needs the code
    // too, so a link sent to a mistyped address hands the copy to nobody; a refusal does not spend the link.
    const phone = api.browser();
    const refused = await phone.post('/api/auth/sign-up/finish').send({ token: tokenSentTo('owner@builtiz.test'), password: TEST_PASSWORD });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('needs_setup_code');
    expect(await people()).toEqual([]);
    await phone.post('/api/setup').send({ code }).expect(204);
    await phone.post('/api/auth/sign-up/finish').send({ token: tokenSentTo('owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    await phone.get('/api/me').expect(200);

    // Closed from now on, even for a browser that typed the code.
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
    const late = api.browser();
    expect((await late.post('/api/setup').send({ code })).status).toBe(400);
    await owner.post('/api/auth/sign-up/start').send({ email: 'second@builtiz.test' });
    expect(api.mailer.sent.filter((mail) => mail.to === 'second@builtiz.test')).toEqual([]);
    expect(await people()).toEqual(['owner@builtiz.test']);
    // No second code is ever offered once somebody exists.
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    expect(lines).toHaveLength(1);
  });

  it('first person only: a first try with a mistyped email does not close the copy', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const lines: string[] = [];
    const announce = () => announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    const codeIn = (line: string) => line.match(/code: (\S+)$/)![1]!;
    await announce();
    const owner = api.browser();
    await owner.post('/api/setup').send({ code: codeIn(lines[0]!) }).expect(204);
    await owner.post('/api/auth/sign-up/start').send({ email: 'tpyo@builtiz.test' }).expect(200);
    // The link went to an address nobody reads. Nothing was made and the code is not used: the owner asks again.
    expect(await people()).toEqual([]);
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('set_up');
    await announce();
    expect(lines).toHaveLength(1);
    await owner.post('/api/auth/sign-up/start').send({ email: 'owner@builtiz.test' }).expect(200);
    await owner.post('/api/auth/sign-up/finish').send({ token: tokenSentTo('owner@builtiz.test'), password: TEST_PASSWORD }).expect(200);
    expect(await people()).toEqual(['owner@builtiz.test']);
    // The mistyped address's link can no longer make a second account.
    expect((await api.browser().post('/api/auth/sign-up/finish').send({ token: tokenSentTo('tpyo@builtiz.test'), password: TEST_PASSWORD })).status).toBe(403);
    expect(await people()).toEqual(['owner@builtiz.test']);
    // Now the copy is closed, and no further code is offered.
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
    await announce();
    expect(lines).toHaveLength(1);
  });

  it('first person only: an owner who signed in before email was turned on keeps the copy closed, and is never removed', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person', mail: undefined } });
    const lines: string[] = [];
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    const owner = api.browser();
    await owner.post('/api/setup').send({ code: lines[0]!.match(/code: (\S+)$/)![1] }).expect(204);
    await owner.post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD, name: '' }).expect(200);
    await owner.post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD }).expect(200);
    await api.close();
    // Email is turned on later. The owner never confirmed an email, but has signed in.
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    expect((await api.browser().get('/api/sign-in-options')).body.signUps).toBe('closed');
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) }, { replace: true });
    expect(lines).toHaveLength(1);
    expect(await people()).toEqual(['owner@builtiz.test']);
  });

  it('first person only, without mail: Create account without the code answers like any sign-up and makes nobody', async () => {
    // The screen learns it from the sign-in that follows, which fails, and says the set-up code ran out.
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person', mail: undefined } });
    await api.browser().post('/api/auth/sign-up/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD, name: '' }).expect(200);
    expect(await people()).toEqual([]);
    expect((await api.browser().post('/api/auth/sign-in/email').send({ email: 'owner@builtiz.test', password: TEST_PASSWORD })).status).toBe(401);
  });

  it('first person only: of two people racing with the code, one gets in', async () => {
    api = await testApp(handle, queue, { signIn: { signUps: 'first-person' } });
    const lines: string[] = [];
    await announceFirstPersonCode({ db: handle.db, config: api.config, log: (line) => lines.push(line) });
    const code = lines[0]!.match(/code: (\S+)$/)![1]!;
    const racers = await Promise.all(
      ['a', 'b', 'c', 'd'].map(async (name) => {
        const browser = api.browser();
        await browser.post('/api/setup').send({ code }).expect(204);
        return browser;
      }),
    );
    for (const [i, browser] of racers.entries()) await browser.post('/api/auth/sign-up/start').send({ email: `racer-${i}@builtiz.test` }).expect(200);
    const finished = await Promise.all(
      racers.map((browser, i) => browser.post('/api/auth/sign-up/finish').send({ token: tokenSentTo(`racer-${i}@builtiz.test`), password: TEST_PASSWORD })),
    );
    expect(finished.filter((answer) => answer.status === 200)).toHaveLength(1);
    expect(await people()).toHaveLength(1);
  });
});

describe('limits', () => {
  it('slows down guessing a password: the 6th try in a minute is refused', async () => {
    api = await testApp(handle, queue, { signIn: { rateLimit: true } });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const answer = await api.browser().post('/api/auth/sign-in/email').send({ email: 'someone@builtiz.test', password: 'guess number one' });
      statuses.push(answer.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('cannot be dodged by making up an address in a header', async () => {
    api = await testApp(handle, queue, { signIn: { rateLimit: true } });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const answer = await api
        .browser()
        .set('x-forwarded-for', `203.0.113.${i}`)
        .set('x-builtiz-client-ip', `198.51.100.${i}`)
        .post('/api/auth/sign-in/email')
        .send({ email: 'someone@builtiz.test', password: 'guess number one' });
      statuses.push(answer.status);
    }
    expect(statuses[5]).toBe(429);
  });

  it("behind the proxy, counts each caller the proxy names on their own", async () => {
    const secret = 'r'.repeat(40);
    api = await testApp(handle, queue, { signIn: { rateLimit: true }, proxySecrets: [secret] });
    const guess = (address: string) =>
      api.browser().set('x-builtiz-client-ip', address).post('/api/auth/sign-in/email').send({ email: 'someone@builtiz.test', password: 'guess number one' });
    for (let i = 0; i < 5; i += 1) expect((await guess('203.0.113.7')).status).toBe(401);
    expect((await guess('203.0.113.7')).status).toBe(429);
    expect((await guess('203.0.113.8')).status).toBe(401);
  });
});

it('requires a current matching worker before opening hosted signup links or creating a hosted account', async () => {
  const signIn = { appUrl: 'https://app.builtiz.com' };
  const signup = '/api/auth/sign-up';
  const email = 'new-hosted@builtiz.test';
  const caps = { X_POST_CAPS: 'on' };
  for (const mode of ['off', 'sandbox'] as const) {
    api = await testApp(handle, queue, { signIn, networks: createNetworks({ ...caps, BILLING: mode }) });
    await api.browser().post(`${signup}/start`).send({ email }).expect(200);
    expect(api.mailer.sent).toHaveLength(0);
    expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('closed');
    await api.close();
  }
  api = await testApp(handle, queue, { signIn, networks: createNetworks({ ...caps, BILLING: 'free' }) });
  await api.browser().post(`${signup}/start`).send({ email }).expect(200);
  expect(api.mailer.sent).toHaveLength(0);
  await markBillingMode(handle.db, 'worker', 'free');
  await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:free'");
  expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('closed');

  await markBillingMode(handle.db, 'worker', 'free');
  expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('open');
  await api.browser().post(`${signup}/start`).send({ email }).expect(200);
  const token = new URL(api.linkSentTo(email), signIn.appUrl).searchParams.get('token');
  // A rolling restart and a retry of the matching worker must not erase the conflict.
  await markBillingMode(handle.db, 'worker', 'off');
  await markBillingMode(handle.db, 'worker', 'free');
  expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('closed');
  await api.browser().post(`${signup}/start`).send({ email: 'another@builtiz.test' }).expect(200);
  expect(api.mailer.sent).toHaveLength(1);
  await api.browser().post(`${signup}/finish`).send({ token, password: TEST_PASSWORD }).expect(403);
  expect(await people()).toHaveLength(0);

  await markBillingMode(handle.db, 'worker', 'off');
  await api.browser().post(`${signup}/finish`).send({ token, password: TEST_PASSWORD }).expect(403);
  expect(await people()).toHaveLength(0);

  await handle.pool.query("update job_runs set last_run_at = now() - interval '10 minutes' where name = 'billing-mode:worker-v2:off'");
  await markBillingMode(handle.db, 'worker', 'free');
  const browser = api.browser();
  const finished = await browser.post(`${signup}/finish`).send({ token, password: TEST_PASSWORD }).expect(200);
  expect(await people()).toEqual([email]);
  // Supertest runs over HTTP, so pass the hosted HTTPS cookie explicitly.
  const cookie = (finished.headers['set-cookie'] as unknown as string[]).map((entry) => entry.split(';')[0]).join('; ');
  await browser.get('/api/me').set('cookie', cookie).expect(200);
  expect((await browser.get('/api/plan').set('cookie', cookie).expect(200)).body).toEqual({ plan: 'free', checkoutAvailable: false });
  await markBillingMode(handle.db, 'worker', 'off');
  expect((await api.browser().get('/api/sign-in-options').expect(200)).body.signUps).toBe('closed');
  await browser.get('/api/me').set('cookie', cookie).expect(200);
  await api.browser().post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD }).expect(200);
});

it('requires a current report from the database clock, and ignores conflicting reports that have expired', async () => {
  const hosted = 'https://app.builtiz.com';
  await markBillingMode(handle.db, 'worker', 'free');
  await handle.pool.query("update job_runs set last_run_at = now() + interval '1 minute' where name = 'billing-mode:worker-v2:free'");
  expect(await hostedSignupsHavePlan(handle.db, hosted, 'free')).toBe(false);

  await markBillingMode(handle.db, 'worker', 'free');
  await markBillingMode(handle.db, 'worker', 'off');
  await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
  expect(await hostedSignupsHavePlan(handle.db, hosted, 'free')).toBe(true);
});

it('keeps the hosted plan gate for different spellings of the same hostname', async () => {
  await markBillingMode(handle.db, 'worker', 'off');
  const hostedUrls = [
    'https://APP.BUILTIZ.COM:443/',
    'https://app.builtiz.com.',
    'http://app.builtiz.com',
    'https://app.builtiz.com:8443',
  ];
  for (const url of hostedUrls) {
    expect(await hostedSignupsHavePlan(handle.db, url, 'off'), url).toBe(false);
    expect(await hostedSignupsHavePlan(handle.db, url, 'free'), url).toBe(false);
  }
  expect(await hostedSignupsHavePlan(handle.db, 'https://self-hosted.example.com', 'off')).toBe(true);
  expect(await hostedSignupsHavePlan(handle.db, 'invalid', 'off')).toBe(false);

  await handle.pool.query("update job_runs set last_run_at = now() - interval '11 minutes' where name = 'billing-mode:worker-v2:off'");
  await markBillingMode(handle.db, 'worker', 'free');
  for (const url of hostedUrls) {
    expect(await hostedSignupsHavePlan(handle.db, url, 'free'), url).toBe(true);
  }
});
