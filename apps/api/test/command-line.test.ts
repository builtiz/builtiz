import { assistants, authDeviceCodes, authOauthClients, authOauthRefreshTokens, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { forgetSpentTokens, forgetUnallowedClients } from '../src/assistants.js';
import { COMMAND_LINE_CLIENT_ID } from '../src/sign-in/assistant-sign-in.js';
import { consentReviewBody, reviewedConsent, forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_MCP_URL, type TestApp, type TestPerson } from './helpers.js';

/**
 * The command-line tool signs in with a code (`builtiz login`, RFC 8628): it asks for a code, the person compares it on
 * Builtiz's screen and allows it, and the tool collects an assistant's key, never a full sign-in (docs/architecture.md,
 * "AI assistants"). These tests act as the tool for its part, with no cookie and no `origin`, and as the person's browser.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table ${authOauthClients} cascade`);
  api = await testApp(handle, queue);
});
afterEach(async () => {
  await api?.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

/** The tool: calls with no cookie and no `origin`, form bodies as OAuth sends them. */
const tool = () => request(api.app.getHttpServer());

/** `builtiz login`'s first call. Answers the library's answer. */
const askForCode = (fields: Record<string, string> = {}) =>
  tool().post('/api/auth/device/code').type('form').send({ client_id: COMMAND_LINE_CLIENT_ID, scope: 'offline_access drafts posts', ...fields });

const collect = (deviceCode: string, clientId = COMMAND_LINE_CLIENT_ID) =>
  tool().post('/api/auth/oauth2/token').type('form').send({ grant_type: DEVICE_GRANT, device_code: deviceCode, client_id: clientId });

/** The polling interval: a second poll within it is told to slow down. */
async function waitOutInterval(deviceCode: string): Promise<void> {
  await handle.db.update(authDeviceCodes).set({ lastPolledAt: null }).where(eq(authDeviceCodes.deviceCode, deviceCode));
}

async function startCode(): Promise<{ deviceCode: string; userCode: string; verificationUri: string; complete: string }> {
  const answer = await askForCode().expect(200);
  return { deviceCode: answer.body.device_code, userCode: answer.body.user_code, verificationUri: answer.body.verification_uri, complete: answer.body.verification_uri_complete };
}

async function socialAccount(person: TestPerson, handleName = 'ada.test'): Promise<string> {
  const [row] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'bluesky', networkAccountId: `did:plc:${handleName}`, handle: handleName }).returning();
  return row!.id;
}

const claims = (accessToken: string) => JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;

function callMcp(token: string, body: object) {
  return tool().post('/mcp').set('accept', 'application/json, text/event-stream').set('content-type', 'application/json').set('authorization', `Bearer ${token}`).send(body);
}

const toolCall = (name: string, args: object = {}) => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });

/** Signs in a terminal on the person's account: code, Allow, collect. */
async function signInTerminal(person: TestPerson, options: { canPost?: boolean; socialAccountIds?: string[] } = {}) {
  const code = await startCode();
  await reviewedConsent(person, 'code', { userCode: code.userCode, canPost: options.canPost ?? true, socialAccountIds: options.socialAccountIds ?? [] });
  const tokens = await collect(code.deviceCode).expect(200);
  return { code, accessToken: tokens.body.access_token as string, refreshToken: tokens.body.refresh_token as string, scope: tokens.body.scope as string };
}

describe('a code for the command line', () => {
  it('names the code address in the sign-in server description', async () => {
    const metadata = await tool().get('/.well-known/oauth-authorization-server/api/auth').expect(200);
    expect(metadata.body.device_authorization_endpoint).toBe(`${api.config.appUrl}/api/auth/device/code`);
    expect(metadata.body.grant_types_supported).toContain(DEVICE_GRANT);
  });

  it('gives a short code to compare and the screen to open, lasting 10 minutes, polled every 5 seconds', async () => {
    const answer = await askForCode().expect(200);
    expect(answer.body.user_code).toMatch(/^[A-Z2-9]{8}$/);
    expect(answer.body.device_code.length).toBeGreaterThanOrEqual(40);
    expect(answer.body.verification_uri).toBe(`${api.config.appUrl}/assistants/code`);
    expect(answer.body.expires_in).toBe(600);
    expect(answer.body.interval).toBe(5);
    // The key it will give is for the MCP server alone, though the tool named no resource.
    const [row] = await handle.db.select().from(authDeviceCodes);
    expect(row!.resources).toEqual([TEST_MCP_URL]);
    expect(row!.oauthClientId).toBe(COMMAND_LINE_CLIENT_ID);
  });

  it("refuses a code to any app but Builtiz's own command line", async () => {
    const registered = await tool()
      .post('/api/auth/oauth2/register')
      .send({ client_name: 'Builtiz CLI', redirect_uris: ['http://127.0.0.1:4000/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    await askForCode({ client_id: registered.body.client_id }).expect(400);
    await askForCode({ client_id: 'made-up' }).expect(400);
    expect(await handle.db.select().from(authDeviceCodes)).toHaveLength(0);
  });

  it('refuses a code tied in advance to a person, or for another place than the MCP server', async () => {
    const ada = await api.person();
    await askForCode({ user_id: ada.userId }).expect(400);
    await askForCode({ resource: 'https://elsewhere.test/mcp' }).expect(400);
    expect(await handle.db.select().from(authDeviceCodes)).toHaveLength(0);
  });

  it("closes the library's own code screens and its full sign-in", async () => {
    const ada = await api.person();
    const { deviceCode, userCode } = await startCode();
    await ada.agent.get(`/api/auth/device?user_code=${userCode}`).expect(404);
    await ada.agent.post('/api/auth/device/approve').send({ userCode }).expect(404);
    await ada.agent.post('/api/auth/device/deny').send({ userCode }).expect(404);
    const full = await tool().post('/api/auth/device/token').type('form').send({ grant_type: DEVICE_GRANT, device_code: deviceCode, client_id: COMMAND_LINE_CLIENT_ID });
    expect([403, 404]).toContain(full.status);
    expect(full.body.access_token).toBeUndefined();
    expect((await handle.db.select().from(authDeviceCodes))[0]!.status).toBe('pending');
  });
});

describe('allowing a code', () => {
  it('shows the command line by name and where it started, then gives it an assistant key for the MCP server once allowed', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const code = await startCode();
    const pending = await collect(code.deviceCode).expect(400);
    expect(pending.body.error).toBe('authorization_pending');
    const described = await ada.agent.get('/api/assistants/code').query({ userCode: code.userCode }).expect(200);
    expect(described.body).toEqual({ name: 'Command line', address: 'builtiz login, in a terminal', connected: null, accountId: ada.accountId, accessVersion: 'new' });
    await reviewedConsent(ada, 'code', { userCode: code.userCode, canPost: true, socialAccountIds: [bluesky] });
    await waitOutInterval(code.deviceCode);
    const tokens = await collect(code.deviceCode).expect(200);
    expect(tokens.body.refresh_token).toEqual(expect.any(String));
    const key = claims(tokens.body.access_token);
    expect(key.aud).toBe(TEST_MCP_URL);
    expect(key.sub).toBe(ada.userId);
    expect(key.azp).toBe(COMMAND_LINE_CLIENT_ID);
    expect(String(key.scope).split(' ')).toEqual(expect.arrayContaining(['drafts', 'posts']));
    // It is an assistant like any other: listed in Settings once its key is collected, and the person is told.
    const [row] = await handle.db.select().from(assistants);
    expect(row).toMatchObject({ name: 'Command line', clientId: COMMAND_LINE_CLIENT_ID, canPost: true, accountId: ada.accountId });
    expect(row!.connectedAt).not.toBeNull();
    expect(api.mailer.sent.some((mail) => mail.to === ada.email && mail.text.includes('Command line'))).toBe(true);
    const listed = await callMcp(tokens.body.access_token, toolCall('list_social_accounts')).expect(200);
    expect(listed.text).toContain('ada.test');
    // The code is used once.
    await waitOutInterval(code.deviceCode);
    await collect(code.deviceCode).expect(400);
  });

  it('takes the code typed in lower case or with a dash', async () => {
    const ada = await api.person();
    const code = await startCode();
    const typed = `${code.userCode.slice(0, 4)}-${code.userCode.slice(4)}`.toLowerCase();
    await ada.agent.get('/api/assistants/code').query({ userCode: typed }).expect(200);
    await reviewedConsent(ada, 'code', { userCode: typed, canPost: false, socialAccountIds: [] });
    await collect(code.deviceCode).expect(200);
  });

  it('gives "Drafts only" a key without posting', async () => {
    const ada = await api.person();
    const { scope, accessToken } = await signInTerminal(ada, { canPost: false });
    expect(scope.split(' ')).not.toContain('posts');
    expect(String(claims(accessToken).scope).split(' ')).not.toContain('posts');
    const [row] = await handle.db.select().from(assistants);
    expect(row!.canPost).toBe(false);
  });

  it('refuses a social account that is not the person’s, and leaves the code waiting', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const beas = await socialAccount(bea, 'bea.test');
    const code = await startCode();
    const refused = await reviewedConsent(ada, 'code', { userCode: code.userCode, canPost: true, socialAccountIds: [beas] }, 400);
    expect(refused.body.message).toMatch(/was not connected/);
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
    const [row] = await handle.db.select().from(authDeviceCodes);
    expect(row!.status).toBe('pending');
  });

  it('Not now tells the command line no, and keeps nothing', async () => {
    const ada = await api.person();
    const code = await startCode();
    await ada.agent.post('/api/assistants/code/deny').send({ userCode: code.userCode }).expect(200);
    const answer = await collect(code.deviceCode).expect(400);
    expect(answer.body.error).toBe('access_denied');
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
  });

  it('refuses in words a code that is unknown, used or past its time', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const unknown = await ada.agent.get('/api/assistants/code').query({ userCode: 'ABCD2345' }).expect(400);
    expect(unknown.body.message).toMatch(/Nothing was connected/);
    await ada.agent.get('/api/assistants/code').query({ userCode: '' }).expect(400);
    const code = await startCode();
    const reviewed = await consentReviewBody(ada, 'code', { userCode: code.userCode, canPost: true, socialAccountIds: [] });
    await ada.agent.post('/api/assistants/code/reviewed').send(reviewed).expect(200);
    // Used: neither the same person nor another can allow it again, nor say no to it.
    await ada.agent.post('/api/assistants/code/reviewed').send(reviewed).expect(409);
    await bea.agent.get('/api/assistants/code').query({ userCode: code.userCode }).expect(400);
    await bea.agent.post('/api/assistants/code/deny').send({ userCode: code.userCode }).expect(400);
    const late = await startCode();
    const reviewedLate = await consentReviewBody(ada, 'code', { userCode: late.userCode, canPost: true, socialAccountIds: [] });
    await handle.db.update(authDeviceCodes).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(authDeviceCodes.userCode, late.userCode));
    await ada.agent.post('/api/assistants/code/reviewed').send(reviewedLate).expect(400);
    expect(await handle.db.select().from(assistants).where(eq(assistants.accountId, bea.accountId))).toHaveLength(0);
  });

  it('needs a signed-in person through the web app', async () => {
    const code = await startCode();
    await api.browser().get('/api/assistants/code').query({ userCode: code.userCode }).expect(401);
    await api.browser().post('/api/assistants/code/reviewed').send({ userCode: code.userCode, canPost: true, socialAccountIds: [] }).expect(401);
    // A signed-in person's browser sent there by another site, or a call with no origin, is refused: Allow and Not now
    // are changes, and need the web app's own origin.
    const ada = await api.person();
    for (const origin of ['https://evil.example', 'null']) {
      await ada.agent.post('/api/assistants/code/reviewed').set('origin', origin).send({ userCode: code.userCode, canPost: true, socialAccountIds: [] }).expect(403);
      await ada.agent.post('/api/assistants/code/deny').set('origin', origin).send({ userCode: code.userCode }).expect(403);
    }
    await ada.agent.post('/api/assistants/code/reviewed').unset('origin').send({ userCode: code.userCode, canPost: true, socialAccountIds: [] }).expect(403);
    expect((await handle.db.select().from(authDeviceCodes))[0]!.status).toBe('pending');
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
  });

  it('Allow and Not now pressed at once: one wins, and the terminal gets what the code says', async () => {
    const ada = await api.person();
    for (let round = 0; round < 5; round++) {
      const code = await startCode();
      const reviewed = await consentReviewBody(ada, 'code', { userCode: code.userCode, canPost: false, socialAccountIds: [] });
      const [allowed, denied] = await Promise.all([
        ada.agent.post('/api/assistants/code/reviewed').send(reviewed),
        ada.agent.post('/api/assistants/code/deny').send({ userCode: code.userCode }),
      ]);
      expect([allowed.status, denied.status].sort()).toEqual([200, 400]);
      const [row] = await handle.db.select().from(authDeviceCodes).where(eq(authDeviceCodes.deviceCode, code.deviceCode));
      expect(row!.status).toBe(allowed.status === 200 ? 'approved' : 'denied');
      const answer = await collect(code.deviceCode);
      if (allowed.status === 200) expect(answer.status).toBe(200);
      else expect(answer.body.error).toBe('access_denied');
    }
  });

  it('two people allowing one code at once: only one account gets it', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const code = await startCode();
    const people = [ada, bea];
    const reviews = await Promise.all(people.map((person) => consentReviewBody(person, 'code', { userCode: code.userCode, canPost: false, socialAccountIds: [] })));
    const answers = await Promise.all(people.map((person, index) => person.agent.post('/api/assistants/code/reviewed').send(reviews[index]!)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    const winner = answers[0]!.status === 200 ? ada : bea;
    const rows = await handle.db.select().from(assistants);
    expect(rows.map((row) => row.accountId)).toEqual([winner.accountId]);
    const tokens = await collect(code.deviceCode).expect(200);
    expect(claims(tokens.body.access_token).sub).toBe(winner.userId);
  });

  it('reads the code request as the library does: a resource or person hidden in a repeated or odd field is refused', async () => {
    // The same field twice, the second naming another resource.
    await tool().post('/api/auth/device/code').type('form').send(`client_id=${COMMAND_LINE_CLIENT_ID}&scope=drafts&resource=${encodeURIComponent(TEST_MCP_URL)}&resource=${encodeURIComponent('https://evil.example/mcp')}`).expect((answer) => expect(answer.status).toBeGreaterThanOrEqual(400));
    // A person's id in a JSON body.
    await tool().post('/api/auth/device/code').send({ client_id: COMMAND_LINE_CLIENT_ID, scope: 'drafts', user_id: 'someone' }).expect((answer) => expect(answer.status).toBeGreaterThanOrEqual(400));
    // The client named twice, the second another app.
    await tool().post('/api/auth/device/code').type('form').send(`client_id=${COMMAND_LINE_CLIENT_ID}&client_id=other-app&scope=drafts`).expect((answer) => expect(answer.status).toBeGreaterThanOrEqual(400));
    expect(await handle.db.select().from(authDeviceCodes)).toHaveLength(0);
  });

  it('a code is collected only by the command line', async () => {
    const ada = await api.person();
    const code = await startCode();
    await reviewedConsent(ada, 'code', { userCode: code.userCode, canPost: false, socialAccountIds: [] });
    const other = await collect(code.deviceCode, 'another-app');
    expect(other.body.access_token).toBeUndefined();
    await waitOutInterval(code.deviceCode);
    await collect(code.deviceCode).expect(200);
  });

  it('a second computer signs in to the same "Command line", and both keys work', async () => {
    const ada = await api.person();
    const first = await signInTerminal(ada);
    const second = await signInTerminal(ada);
    expect(await handle.db.select().from(assistants)).toHaveLength(1);
    await callMcp(first.accessToken, toolCall('list_drafts')).expect(200);
    await callMcp(second.accessToken, toolCall('list_drafts')).expect(200);
  });

  it('tells the person by email each time another computer signs in, so a code someone sent them is never silent', async () => {
    const ada = await api.person();
    await signInTerminal(ada);
    const before = api.mailer.sent.length;
    await signInTerminal(ada);
    const told = api.mailer.sent.slice(before).filter((mail) => mail.to === ada.email);
    expect(told).toHaveLength(1);
    expect(told[0]!.subject).toBe("A computer signed in to Builtiz's command line");
    expect(told[0]!.text).toMatch(/If you did not run builtiz login yourself/);
    expect(told[0]!.text).not.toMatch(/may now do more/);
  });

  it('says so in that same email when the new computer was allowed to do more', async () => {
    const ada = await api.person();
    await signInTerminal(ada, { canPost: false });
    const before = api.mailer.sent.length;
    await signInTerminal(ada, { canPost: true });
    const told = api.mailer.sent.slice(before).filter((mail) => mail.to === ada.email);
    expect(told.map((mail) => mail.subject)).toEqual(["A computer signed in to Builtiz's command line"]);
    expect(told[0]!.text).toMatch(/It may now do more than before, on every computer signed in\./);
  });
});

describe('after signing in', () => {
  it('renews its key, and Disconnect ends it at the next call and at the next renewal', async () => {
    const ada = await api.person();
    const { accessToken, refreshToken } = await signInTerminal(ada);
    const renewed = await tool().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: COMMAND_LINE_CLIENT_ID, resource: TEST_MCP_URL }).expect(200);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await callMcp(accessToken, toolCall('list_drafts')).expect(401);
    await tool().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: renewed.body.refresh_token, client_id: COMMAND_LINE_CLIENT_ID, resource: TEST_MCP_URL }).expect(400);
  });

  it('builtiz logout on one computer leaves the others signed in', async () => {
    const ada = await api.person();
    const first = await signInTerminal(ada);
    const second = await signInTerminal(ada);
    // What logout does: renew, then hand the fresh key back.
    const renew = (refreshToken: string) => tool().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: COMMAND_LINE_CLIENT_ID, resource: TEST_MCP_URL });
    const fresh = await renew(first.refreshToken).expect(200);
    await tool().post('/api/auth/oauth2/revoke').type('form').send({ token: fresh.body.refresh_token, token_type_hint: 'refresh_token', client_id: COMMAND_LINE_CLIENT_ID }).expect(200);
    await callMcp(second.accessToken, toolCall('list_drafts')).expect(200);
    await renew(second.refreshToken).expect(200);
    // Last: a key used after it was handed back reads as stolen, and ends every computer's.
    await renew(fresh.body.refresh_token).expect(400);
  });

  it('a code allowed and then disconnected before the command line collected it gives no key', async () => {
    const ada = await api.person();
    const code = await startCode();
    await reviewedConsent(ada, 'code', { userCode: code.userCode, canPost: true, socialAccountIds: [] });
    // Not yet collected, the row is not in Settings; a password change disconnects it all the same.
    await ada.agent.post('/api/auth/change-password').send({ currentPassword: 'correct horse battery', newPassword: 'another horse battery' }).expect(200);
    await collect(code.deviceCode).expect(400);
    expect(await handle.db.select().from(authOauthRefreshTokens).where(sql`${authOauthRefreshTokens.revoked} is null`)).toHaveLength(0);
  });

  it('logging out hands the key back', async () => {
    const ada = await api.person();
    const { refreshToken } = await signInTerminal(ada);
    await tool().post('/api/auth/oauth2/revoke').type('form').send({ token: refreshToken, token_type_hint: 'refresh_token', client_id: COMMAND_LINE_CLIENT_ID }).expect(200);
    await tool().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: COMMAND_LINE_CLIENT_ID, resource: TEST_MCP_URL }).expect(400);
  });
});

describe('the hourly sweep', () => {
  it('deletes codes past their time and keeps the command line app', async () => {
    await startCode();
    const live = await startCode();
    await handle.db.update(authDeviceCodes).set({ expiresAt: sql`now() - interval '1 minute'` }).where(sql`${authDeviceCodes.userCode} <> ${live.userCode}`);
    await forgetSpentTokens(handle.db);
    const left = await handle.db.select().from(authDeviceCodes);
    expect(left.map((row) => row.userCode)).toEqual([live.userCode]);
    await handle.db.update(authOauthClients).set({ createdAt: sql`now() - interval '2 days'` });
    await forgetUnallowedClients(handle.db);
    expect(await handle.db.select().from(authOauthClients).where(eq(authOauthClients.clientId, COMMAND_LINE_CLIENT_ID))).toHaveLength(1);
  });
});
