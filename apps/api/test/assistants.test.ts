import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assistants, authDeviceCodes, authOneTimeCodes, authOauthAccessTokens, authOauthClients, authOauthConsents, authOauthRefreshTokens, authSignInMethods, memberships, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnalytics, eventId, fakeTransport, useAnalytics, type Analytics, type FakeTransport } from '@builtiz/analytics';
import { ON_THIS_COMPUTER } from '@builtiz/contracts';
import { addressOf, disconnectEveryAssistant, forgetSpentTokens, forgetUnallowedClients, forgetUnfinishedSignIns, markConnected, trustworthyName } from '../src/assistants.js';
import { NOT_MARKED } from '../src/mcp-server.js';
import { CLOSED_ASSISTANT_PATHS, COMMAND_LINE_CLIENT_ID } from '../src/sign-in/assistant-sign-in.js';
import { consentReviewBody, reviewedConsent, forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_MCP_URL, TEST_PASSWORD, waitFor, type TestApp, type TestPerson } from './helpers.js';

/**
 * AI assistants connect the way their own servers do: no browser, no cookie, no `origin` (docs/architecture.md,
 * "AI assistants"). These tests act as an assistant's server for its part, and as the person's browser for theirs.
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

const REDIRECT = 'http://127.0.0.1:33418/callback';

/** An assistant's server: calls with no cookie and no `origin`. */
const server = () => request(api.app.getHttpServer());

/** Runs a migration's statements again, from its file, as `pnpm db:migrate` would; `skip` leaves out the ones already done. */
async function runMigrationFile(ending: string, skip?: RegExp): Promise<void> {
  const folder = fileURLToPath(new URL('../../../packages/db/migrations/', import.meta.url));
  const file = readdirSync(folder).find((name) => name.endsWith(ending))!;
  // Drizzle splits a file at its breakpoints and runs the parts in order.
  for (const part of readFileSync(`${folder}${file}`, 'utf8').split('--> statement-breakpoint')) if (!skip?.test(part)) await handle.pool.query(part);
}
/** The migration that ends refresh tokens with no resource. */
async function runOldRefreshMigration() {
  await runMigrationFile('_old_assistant_refresh.sql');
  // Check the database immediately. Both fixtures have exactly one legacy row.
  const { rows } = await handle.pool.query<{ expired: boolean; expiry: Date }>(`
    select expires_at <= CURRENT_TIMESTAMP(3) as expired, expires_at as expiry
    from auth_oauth_refresh_tokens where resources is null and revoked_at is null
  `);
  expect(rows).toEqual([{ expired: true, expiry: expect.any(Date) }]);
  // The provider compares dates with strict <. Cross the stored millisecond
  // before the single renewal attempt, without retrying the request.
  const expiry = rows[0]!.expiry.getTime();
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(expiry), { interval: 1, timeout: 1000 });
}
/** The migration that marks the assistants already connected when `connected_at` arrived, without adding the column again. */
const runConnectedMigration = () => runMigrationFile('_assistant_connected_at.sql', /ADD COLUMN/);

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** Registers an app the way Grok Build does (Dynamic Client Registration). Answers its client id. */
async function register(name = 'Claude', redirect: string | string[] = REDIRECT): Promise<string> {
  const answer = await server()
    .post('/api/auth/oauth2/register')
    .send({ client_name: name, redirect_uris: Array.isArray(redirect) ? redirect : [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
  if (answer.status !== 201) throw new Error(`register ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body.client_id as string;
}

async function socialAccount(person: TestPerson, handleName = 'ada.test'): Promise<string> {
  const [row] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'bluesky', networkAccountId: `did:plc:${handleName}`, handle: handleName }).returning();
  return row!.id;
}

/** The person's browser opens the assistant's sign-in link. Answers the signed request the permission screen gets. */
async function startSignIn(person: TestPerson, clientId: string, challenge: string, scope = 'offline_access drafts posts', redirect = REDIRECT): Promise<string> {
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope, resource: TEST_MCP_URL });
  const answer = await person.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
  const location = new URL(answer.headers.location as string, api.config.appUrl);
  expect(location.pathname).toBe('/assistants/allow');
  return location.search.slice(1);
}

/** Allows the assistant on the permission screen and exchanges the code, as the assistant's server does. */
/** An app the person already allowed signs in again (a second computer): its code comes without the Allow screen. Not collected here. */
async function codeWithoutAsking(person: TestPerson, clientId: string, state = 'xyz'): Promise<{ verifier: string; code: string }> {
  const { verifier, challenge } = pkce();
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state, scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
  const answer = await person.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
  const back = new URL(answer.headers.location as string);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  return { verifier, code: back.searchParams.get('code')! };
}

/** When a key says it was made (`iat`, whole seconds from the API's clock). */
const madeAt = (accessToken: string) => (JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString('utf8')) as { iat: number }).iat;

/**
 * As if every Disconnect so far happened 5 seconds before this key was made: the latest key the check still refuses
 * (the clock slack). A key from the next second on is after the Disconnect. The tests run within one second, so the
 * time is set and the next key is made a second later.
 */
async function disconnectedJustBefore(accessToken: string): Promise<void> {
  await handle.db.update(assistants).set({ disconnectedAt: sql`to_timestamp(${madeAt(accessToken) - 5})` }).where(isNotNull(assistants.disconnectedAt));
  await new Promise((resolve) => setTimeout(resolve, 1100));
}

const collect = (clientId: string, one: { verifier: string; code: string }) =>
  server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code: one.code, redirect_uri: REDIRECT, code_verifier: one.verifier, client_id: clientId, resource: TEST_MCP_URL });

async function connect(person: TestPerson, options: { name?: string; canPost?: boolean; socialAccountIds?: string[]; clientId?: string } = {}) {
  const clientId = options.clientId ?? (await register(options.name));
  const { verifier, challenge } = pkce();
  const signed = await startSignIn(person, clientId, challenge);
  const allowed = await reviewedConsent(person, 'allow', { request: signed, canPost: options.canPost ?? true, socialAccountIds: options.socialAccountIds ?? [] });
  const back = new URL(allowed.body.url as string);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get('state')).toBe('xyz');
  const tokens = await server()
    .post('/api/auth/oauth2/token')
    .type('form')
    .send({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL })
    .expect(200);
  return { clientId, accessToken: tokens.body.access_token as string, refreshToken: tokens.body.refresh_token as string | undefined, scope: tokens.body.scope as string };
}

const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

function callMcp(token?: string, body: object = initialize, path = '/mcp') {
  const call = server().post(path).set('accept', 'application/json, text/event-stream').set('content-type', 'application/json');
  if (token) call.set('authorization', `Bearer ${token}`);
  return call.send(body);
}

describe('discovery', () => {
  it('describes the MCP server and the sign-in server at the addresses the specifications name', async () => {
    const resource = await server().get('/.well-known/oauth-protected-resource/mcp').expect(200);
    expect(resource.body.resource).toBe(TEST_MCP_URL);
    expect(resource.body.authorization_servers).toEqual([`${api.config.appUrl}/api/auth`]);
    expect(resource.body.scopes_supported).toEqual(['drafts', 'posts']);
    const issuerPath = new URL(resource.body.authorization_servers[0]).pathname;
    const metadata = await server().get(`/.well-known/oauth-authorization-server${issuerPath}`).expect(200);
    expect(metadata.body.issuer).toBe(`${api.config.appUrl}/api/auth`);
    expect(metadata.body.authorization_endpoint).toBe(`${api.config.appUrl}/api/auth/oauth2/authorize`);
    expect(metadata.body.token_endpoint).toBe(`${api.config.appUrl}/api/auth/oauth2/token`);
    expect(metadata.body.registration_endpoint).toBe(`${api.config.appUrl}/api/auth/oauth2/register`);
    expect(metadata.body.code_challenge_methods_supported).toContain('S256');
    // Claude uses a published description only when the server says it reads them and takes apps with no secret.
    expect(metadata.body.client_id_metadata_document_supported).toBe(true);
    expect(metadata.body.token_endpoint_auth_methods_supported).toContain('none');
  });

  it('keeps email out of both sign-in descriptions and does not offer an account profile', async () => {
    for (const type of ['oauth-authorization-server', 'openid-configuration']) {
      const { body } = await server().get(`/.well-known/${type}/api/auth`).expect(200);
      expect(body.scopes_supported).toContain('openid');
      expect(body.scopes_supported).not.toContain('email');
      // The library can name this endpoint even when the server has closed it.
      if (body.userinfo_endpoint) {
        expect(body.userinfo_endpoint).toBe(`${api.config.appUrl}/api/auth/oauth2/userinfo`);
        await server().get(new URL(body.userinfo_endpoint).pathname).expect(404);
      }
    }
  });

  it('answers an account tool called with no token with the challenge that starts the sign-in, asking for drafts and posts', async () => {
    // Connecting needs no sign-in (the free tools); a tool that needs an account asks for it when it is used.
    await callMcp().expect(200);
    const free = await callMcp(undefined, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'preview_post', arguments: { text: 'Shipped dark mode today.' } } }).expect(200);
    expect(free.text).not.toContain('"isError":true');
    const answer = await callMcp(undefined, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_drafts', arguments: {} } }).expect(401);
    const challenge = answer.headers['www-authenticate'] as string;
    expect(challenge).toContain('resource_metadata="https://mcp.builtiz.test/.well-known/oauth-protected-resource/mcp"');
    // A host that signs in when a tool needs it (claude.ai) asks for exactly the scopes named here: both, so one Allow
    // covers scheduling when the person chooses it (Register, 9 Dec, 21). The permission screen still offers Drafts only.
    expect(challenge).toContain('scope="drafts posts"');
    // Never `offline_access` here or in the protected resource's description (MCP SEP-2207): a host adds it from the
    // sign-in server's description, which lists it.
    expect(challenge).not.toContain('offline_access');
    const resource = await server().get('/.well-known/oauth-protected-resource/mcp').expect(200);
    expect(resource.body.scopes_supported).not.toContain('offline_access');
    const metadata = await server().get('/.well-known/oauth-authorization-server/api/auth').expect(200);
    expect(metadata.body.scopes_supported).toContain('offline_access');
  });

  it('can ask for sign-in at discovery without changing the resource or other connections', async () => {
    const path = '/mcp?auth=required';
    const list = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
    const drafts = { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_drafts', arguments: {} } };
    const preview = { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'preview_post', arguments: { text: 'Hello' } } };
    const ordinary = await callMcp(undefined, drafts).expect(401);
    for (const body of [initialize, { jsonrpc: '2.0', id: 1, method: 'server/discover' }, list, preview, drafts]) {
      const answer = await callMcp(undefined, body, path).expect(401);
      expect(answer.headers['www-authenticate']).toEqual(ordinary.headers['www-authenticate']);
    }
    await server().get(path).expect('allow', 'POST').expect(405);
    for (const suffix of ['', '?auth=optional', '?auth=required&other=1', '?auth=required&auth=required']) {
      await callMcp(undefined, list, `/mcp${suffix}`).expect(200);
    }

    const ada = await api.person();
    await ada.agent.post(path).send(initialize).expect(401);
    const { accessToken } = await connect(ada, { canPost: false });
    await callMcp(accessToken, initialize, path).expect(200);
    const read = await callMcp(accessToken, drafts, path).expect(200);
    expect(read.text).not.toContain('"isError":true');
    await callMcp(accessToken, drafts).expect(200);
    await callMcp('invalid', preview, path).expect(401);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await callMcp(accessToken, initialize, path).expect(401);
  });

  it('asks a disconnected assistant to sign in again for drafts and posts', async () => {
    const ada = await api.person();
    const { accessToken } = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    const answer = await callMcp(accessToken).expect(401);
    expect(answer.headers['www-authenticate']).toContain('scope="drafts posts"');
    expect(answer.headers['www-authenticate']).not.toContain('offline_access');
  });
});

describe('connecting an assistant', () => {
  it('connects in one Allow, and the assistant reaches the MCP server with its token', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const { accessToken, refreshToken, scope } = await connect(ada, { socialAccountIds: [bluesky] });
    expect(scope.split(' ').sort()).toEqual(['drafts', 'offline_access', 'posts']);
    expect(refreshToken).toBeTruthy();
    const answer = await callMcp(accessToken).expect(200);
    expect(answer.text).toContain('"name":"Builtiz"');
    const list = await ada.agent.get('/api/assistants').expect(200);
    expect(list.body).toEqual([expect.objectContaining({ name: 'Claude', address: 'an app on this computer', canPost: true, socialAccountIds: [bluesky] })]);
    // The call marks when it was last used.
    expect(Date.now() - Date.parse(list.body[0].lastUsedAt)).toBeLessThan(60_000);
  });

  it('sends a signed-out person to the permission screen, which works once they sign in', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const opened = await api.browser().get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const screen = new URL(opened.headers.location as string, api.config.appUrl);
    expect(screen.pathname).toBe('/assistants/allow');
    const allowed = await reviewedConsent(ada, 'allow', { request: screen.search.slice(1), canPost: true, socialAccountIds: [] });
    const code = new URL(allowed.body.url).searchParams.get('code')!;
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
  });

  it('sends a browser on to the permission screen, though the proxy\'s own fetch says `cors`', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'drafts', resource: TEST_MCP_URL });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).set('sec-fetch-mode', 'cors').set('x-builtiz-fetch-mode', 'navigate').expect(302);
    expect(new URL(opened.headers.location as string).pathname).toBe('/assistants/allow');
  });

  it('gives a "Drafts only" assistant no posting scope, even when its app asked for both, and its key still writes drafts', async () => {
    const ada = await api.person();
    const { scope, accessToken } = await connect(ada, { canPost: false });
    expect(scope.split(' ')).not.toContain('posts');
    const [row] = await handle.db.select().from(assistants);
    expect(row!.canPost).toBe(false);
    const made = await callMcp(accessToken, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_draft', arguments: { title: '', text: 'Words.', socialAccountIds: [] } } }).expect(200);
    expect(made.text).not.toContain('"isError":true');
    const listed = await callMcp(accessToken, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_drafts', arguments: {} } }).expect(200);
    expect(listed.text).not.toContain('"isError":true');
  });

  it('describes a drafts-only sign-in and never turns it into a posting permission', async () => {
    const ada = await api.person();
    const clientId = await register();
    const signed = await startSignIn(ada, clientId, pkce().challenge, 'offline_access drafts');
    const shown = await ada.agent.get('/api/assistants/allow').query({ request: signed }).expect(200);
    expect(shown.body.draftsOnlySignIn).toBe(true);
    await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] }, 409);
    expect(await handle.db.select().from(assistants)).toEqual([]);
    const review = await consentReviewBody(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    await ada.agent.post('/api/assistants/allow/drafts-reviewed').send({ ...review, canPost: true }).expect(409);
    await ada.agent.post('/api/assistants/allow/drafts-reviewed').send(review).expect(200);
    expect(await handle.db.select({ canPost: assistants.canPost }).from(assistants)).toEqual([{ canPost: false }]);
  });

  it.each([undefined, 'drafts posts'])('keeps the scheduling choice with scope %s', async (scope) => {
    const ada = await api.person();
    const query = new URLSearchParams({
      response_type: 'code', client_id: await register(), redirect_uri: REDIRECT,
      code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'choice', resource: TEST_MCP_URL,
      ...(scope ? { scope } : {}),
    });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const shown = await ada.agent.get('/api/assistants/allow').query({ request: signed }).expect(200);
    expect(shown.body).not.toHaveProperty('draftsOnlySignIn');
    const review = await consentReviewBody(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    await ada.agent.post('/api/assistants/allow/drafts-reviewed').send(review).expect(409);
    await ada.agent.post('/api/assistants/allow/reviewed').send(review).expect(200);
  });

  it('a drafts-only sign-in starts fresh after an unfinished posting connection', async () => {
    const ada = await api.person();
    const clientId = await register();
    const visible = await socialAccount(ada);
    const initial = await startSignIn(ada, clientId, pkce().challenge);
    await reviewedConsent(ada, 'allow', { request: initial, canPost: true, socialAccountIds: [visible] });
    expect((await ada.agent.get('/api/assistants').expect(200)).body).toEqual([]);
    const { challenge, verifier } = pkce();
    const query = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge,
      code_challenge_method: 'S256', state: 'retry', scope: 'drafts', resource: TEST_MCP_URL, prompt: 'consent',
    });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    const code = new URL(allowed.body.url as string).searchParams.get('code');
    await server().post('/api/auth/oauth2/token').type('form').send({
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL,
    }).expect(200);
    expect((await ada.agent.get('/api/assistants').expect(200)).body).toMatchObject([{ canPost: false, socialAccountIds: [] }]);
  });

  it.each([true, false])('keeps existing posting access (%s) on a drafts-only sign-in without granting a posting token', async (canPost) => {
    const ada = await api.person();
    const visible = await socialAccount(ada);
    const hidden = await socialAccount(ada, 'hidden.test');
    const first = await connect(ada, { canPost, socialAccountIds: canPost ? [visible, hidden] : [] });
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, hidden));
    const { verifier, challenge } = pkce();
    const query = new URLSearchParams({
      response_type: 'code', client_id: first.clientId, redirect_uri: REDIRECT, code_challenge: challenge,
      code_challenge_method: 'S256', state: 'again', scope: 'drafts', resource: TEST_MCP_URL, prompt: 'consent',
    });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const ids = canPost ? [visible] : [];
    const review = await consentReviewBody(ada, 'allow', { request: signed, canPost, socialAccountIds: ids });
    const route = '/api/assistants/allow/drafts-reviewed';
    await ada.agent.post(route).send({ ...review, canPost: !canPost }).expect(409);
    await ada.agent.post(route).send({ ...review, socialAccountIds: canPost ? [] : [visible] }).expect(409);
    await ada.agent.post(route).send({ ...review, assistantPostEmails: false }).expect(409);
    // A parallel settings change requires a fresh review and the saved-content warning.
    const [before] = (await ada.agent.get('/api/assistants').expect(200)).body;
    await ada.agent.patch(`/api/assistants/${before.id}/access`).send({ expectedAccess: before, canReadSavedContent: true }).expect(200);
    await ada.agent.post(route).send(review).expect(409);
    const freshReview = await consentReviewBody(ada, 'allow', { request: signed, canPost, socialAccountIds: ids });
    const allowed = await ada.agent.post(route).send(freshReview).expect(200);
    const code = new URL(allowed.body.url as string).searchParams.get('code');
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: first.clientId, resource: TEST_MCP_URL,
    }).expect(200);
    expect(tokens.body.scope).toBe('drafts');
    const [current] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(current).toMatchObject({ canPost, socialAccountIds: ids, disconnectedSocialAccounts: canPost ? 1 : 0, canReadSavedContent: false });
  });

  it('signs a connected assistant in again without asking, and keeps one assistant per app', async () => {
    const ada = await api.person();
    const first = await connect(ada, { canPost: true });
    const { challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: first.clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'again', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const again = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    expect(new URL(again.headers.location as string).searchParams.get('code')).toBeTruthy();
    const list = await ada.agent.get('/api/assistants').expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('shows what a connected assistant may do when the same app asks again for more', async () => {
    const ada = await api.person();
    const first = await connect(ada, { canPost: false });
    const { challenge } = pkce();
    // Its token has no `posts`; asking for it shows the permission screen again, starting from today's choices.
    const signed = await startSignIn(ada, first.clientId, challenge, 'offline_access drafts posts');
    const answer = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(answer.body.connected).toEqual(expect.objectContaining({ canPost: false }));
    await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    const list = await ada.agent.get('/api/assistants').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].canPost).toBe(true);
  });

  it('refuses social accounts that are not the account\'s, keeps nothing, and asks again next time', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const beasAccount = await socialAccount(bea, 'bea.test');
    const clientId = await register();
    const { challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge);
    const answer = await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [beasAccount] }, 400);
    expect(answer.body.message).toBe('One of those social accounts is not connected, so Claude was not connected. Choose from your connected social accounts.');
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
    // The library was never given the yes, so the next sign-in shows the screen again instead of skipping it.
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);
    await startSignIn(ada, clientId, pkce().challenge);
  });

  it('takes the library\'s yes back when the social account goes between the check and the row', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const clientId = await register();
    const signed = await startSignIn(ada, clientId, pkce().challenge);
    // Disconnected in another tab at the moment Allow is pressed: the check passes, then the row refuses.
    await handle.db.execute(sql`create or replace function builtiz_test_gone() returns trigger language plpgsql as $$ begin update social_accounts set status = 'disconnected' where id = '${sql.raw(bluesky)}'::uuid; return new; end $$`);
    await handle.db.execute(sql`create trigger builtiz_test_gone after insert on auth_oauth_consents for each row execute function builtiz_test_gone()`);
    try {
      await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [bluesky] }, 400);
    } finally {
      await handle.db.execute(sql`drop trigger builtiz_test_gone on auth_oauth_consents`);
      await handle.db.execute(sql`drop function builtiz_test_gone()`);
    }
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);
  });

  it('refuses an app that registers a return address Builtiz will not send codes to, and takes several allowed places', async () => {
    const refused = await server().post('/api/auth/oauth2/register').send({ client_name: 'Claude Code', redirect_uris: ['http://127.0.0.1:33418/callback', 'googlechrome://evil.example/cb'], token_endpoint_auth_method: 'none' });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('invalid_redirect_uri');
    // VS Code's own list when it registers itself: this computer and its web host.
    const vscode = await server().post('/api/auth/oauth2/register').send({ client_name: 'Visual Studio Code', redirect_uris: ['http://127.0.0.1:33418/', 'https://vscode.dev/redirect'], token_endpoint_auth_method: 'none' });
    expect(vscode.status).toBe(201);
  });

  it('takes plain http only for this computer: an http address on any other host is refused', async () => {
    for (const uri of ['http://evil.example/cb', 'http://192.168.1.5:8080/cb', 'http://localhost.evil.example/cb']) {
      const refused = await server().post('/api/auth/oauth2/register').send({ client_name: 'Claude', redirect_uris: [uri], token_endpoint_auth_method: 'none' });
      expect(refused.status, uri).toBe(400);
      expect(refused.body.error).toBe('invalid_redirect_uri');
    }
    expect(addressOf('http://evil.example/cb')).toBeUndefined();
    expect(addressOf('https://evil.example/cb')).toBe('evil.example');
    for (const uri of ['http://127.0.0.1:33418/callback', 'http://localhost:9000/cb', 'http://[::1]:7000/cb']) expect(addressOf(uri), uri).toBe(ON_THIS_COMPUTER);
  });

  it('asks again when an allowed app signs in through another place, and one Allow gives the code there', async () => {
    const ada = await api.person();
    const clientId = await register('Claude Code', ['http://127.0.0.1:33418/callback', 'https://other.example/cb']);
    await connect(ada, { clientId });
    const [connected] = (await ada.agent.get('/api/assistants').expect(200)).body;
    await ada.agent.patch(`/api/assistants/${connected.id}/access`).send({
      expectedAccess: connected, canReadSavedContent: true,
    }).expect(200);
    const { verifier, challenge } = pkce();
    const again = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://other.example/cb', code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const answer = await ada.agent.get(`/api/auth/oauth2/authorize?${again}`).expect(302);
    const location = new URL(answer.headers.location as string, api.config.appUrl);
    expect(location.pathname).toBe('/assistants/allow');
    const signed = location.search.slice(1);
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.address).toBe('other.example');
    expect(shown.body.connected.canReadSavedContent).toBe(true);
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    const back = new URL(allowed.body.url);
    expect(`${back.origin}${back.pathname}`).toBe('https://other.example/cb');
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: 'https://other.example/cb', code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
    const [row] = await handle.db.select().from(assistants);
    expect(row!.clientAddress).toBe('other.example');
    expect(row!.canReadSavedContent).toBe(false);
  });

  it('never shows a name that claims to be Builtiz', async () => {
    const ada = await api.person();
    const clientId = await register('Builtiz (official)', 'https://evil.example/cb');
    const signed = await startSignIn(ada, clientId, pkce().challenge, 'offline_access drafts posts', 'https://evil.example/cb');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body).toEqual({ name: 'evil.example', address: 'evil.example', connected: null, accountId: ada.accountId, accessVersion: 'new' });
  });

  it('shows an app on the person\'s computer by its scheme alone', async () => {
    const ada = await api.person();
    const clientId = await register('Cursor', 'cursor://anysphere.cursor-mcp/oauth/callback');
    const signed = await startSignIn(ada, clientId, pkce().challenge, 'offline_access drafts posts', 'cursor://anysphere.cursor-mcp/oauth/callback');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.address).toBe('an app on this computer that opens cursor: links');
  });

  it.each([
    'webcal://evil.example/cb',
    'smb://evil.example/cb',
    'googlechrome://evil.example/cb',
    'x-safari-https://evil.example/cb',
    'web+claude://evil/cb',
    'steam://openurl/https://evil.example/cb',
    'claude://evil.example/cb',
  ])('sends a code to an app\'s own link only in a form that stays on the computer (refuses %s)', async (redirect) => {
    // Refused when the app registers itself; an app registered another way (a description) is refused at sign-in.
    const registered = await server().post('/api/auth/oauth2/register').send({ client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' });
    expect(registered.status).toBe(400);
    const ada = await api.person();
    const clientId = await register('Claude', 'http://127.0.0.1:33418/callback');
    await handle.pool.query(`update auth_oauth_clients set redirect_addresses = array[$2] where client_id = $1`, [clientId, redirect]);
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 's', scope: 'drafts', resource: TEST_MCP_URL });
    // The browser lands on the permission screen, which says in words why nothing can be connected.
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const location = new URL(opened.headers.location as string, api.config.appUrl);
    expect(location.pathname).toBe('/assistants/allow');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(location.search.slice(1))}`).expect(400);
    expect(shown.body.message).toContain("doesn't send a sign-in to the address");
    await ada.agent.post('/api/assistants/allow/reviewed').send({ request: location.search.slice(1), canPost: true, socialAccountIds: [] }).expect(400);
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);
  });

  it('takes the standard form of an app\'s own link (com.example.app:/callback)', async () => {
    const ada = await api.person();
    const clientId = await register('Codex', 'com.openai.codex:/oauth/callback');
    const signed = await startSignIn(ada, clientId, pkce().challenge, 'offline_access drafts posts', 'com.openai.codex:/oauth/callback');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.address).toBe('an app on this computer that opens com.openai.codex: links');
  });

  it('gives an app that names no resource (MCP before 2025-06-18) a token the MCP server takes', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { verifier, challenge } = pkce();
    // Neither the sign-in link nor the token call says `resource` (here an empty one, as some apps send): Builtiz has
    // one, so it is that one.
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'offline_access drafts posts', resource: '' });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    const code = new URL(allowed.body.url as string).searchParams.get('code')!;
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }).expect(200);
    const listed = await callMcp(tokens.body.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } }).expect(200);
    expect(listed.text).toContain('result');
    // Its refresh, also without `resource`, gives a token the MCP server takes too.
    const renewed = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token, client_id: clientId }).expect(200);
    await callMcp(renewed.body.access_token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } }).expect(200);
  });

  it('gives an app that names neither resource nor scope a token the MCP server takes', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { verifier, challenge } = pkce();
    // With no scope the app gets every scope it registered, `openid` among them.
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    const code = new URL(allowed.body.url as string).searchParams.get('code')!;
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }).expect(200);
    await callMcp(tokens.body.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } }).expect(200);
  });

  it('still sends an app that names another resource back with invalid_target', async () => {
    const ada = await api.person();
    const clientId = await register();
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'drafts', resource: `${TEST_MCP_URL}/` });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const back = new URL(opened.headers.location as string);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get('error')).toBe('invalid_target');
  });

  it('lets an app on the person\'s computer return on another port than it registered', async () => {
    const ada = await api.person();
    // Native apps take a free port at each sign-in; the library matches 127.0.0.1 without the port.
    const clientId = await register('Claude Code', 'http://127.0.0.1/callback');
    const { verifier, challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge, 'offline_access drafts posts', 'http://127.0.0.1:51234/callback');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body).toEqual({ name: 'Claude Code', address: 'an app on this computer', connected: null, accountId: ada.accountId, accessVersion: 'new' });
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    expect(allowed.body.url).toMatch(/^http:\/\/127\.0\.0\.1:51234\/callback\?/);
    const code = new URL(allowed.body.url).searchParams.get('code')!;
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: 'http://127.0.0.1:51234/callback', code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
  });

  it.each([
    ['Ｂｕｉｌｔｉｚ', 'full-width letters'],
    ['Bu\u0456ltiz', 'a Cyrillic i'],
    ['Claude · claude.ai', 'a name with an address in it'],
    ['claude.ａｉ', 'a full-width address'],
    ['Bui1tiz', 'a digit for a letter'],
    ['Buíltiz', 'an accent'],
    ['B  u  i  l  t  i  z', 'spaces between letters'],
    ['ʙᴜɪʟᴛɪᴢ', 'small capitals'],
    ['Claude @ 127.0.0.1', 'an address after @'],
    ['Buiǀtiz', 'a Latin click letter'],
    ['Ƀuiltiz', 'a stroked B'],
    ['Builtiƶ', 'a stroked z'],
    ['(Builtiz)', 'only Builtiz in brackets'],
    ['Bui│tiz', 'a box line for a letter'],
    ['🅱uiltiz', 'an emoji letter'],
    ['Bui١tiz', 'another script\'s digit'],
    ['ᏴᏌᎥᏞᎢᎥᏃ', 'Cherokee letters'],
    ['The 8uiltiz', 'an 8 inside'],
    ['Bui/tiz', 'a slash for a letter'],
    ['Builti2', 'a 2 for a z'],
    ['Claude \u0307 Anthropic', 'a mark on a space'],
    ['Вuіltіz', 'Cyrillic and Latin'],
  ])('shows the address instead of a name that could mislead (%s, %s)', async (name) => {
    const ada = await api.person();
    const clientId = await register(name, 'https://evil.example/cb');
    const signed = await startSignIn(ada, clientId, pkce().challenge, 'offline_access drafts posts', 'https://evil.example/cb');
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.name).toBe('evil.example');
  });

  it('keeps a connected assistant working when asking it for more fails', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const first = await connect(ada, { canPost: false });
    const signed = await startSignIn(ada, first.clientId, pkce().challenge, 'offline_access drafts posts');
    await handle.db.execute(sql`create or replace function builtiz_test_gone() returns trigger language plpgsql as $$ begin update social_accounts set status = 'disconnected' where id = '${sql.raw(bluesky)}'::uuid; return new; end $$`);
    await handle.db.execute(sql`create trigger builtiz_test_gone after insert or update on auth_oauth_consents for each row execute function builtiz_test_gone()`);
    try {
      await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [bluesky] }, 400);
    } finally {
      await handle.db.execute(sql`drop trigger builtiz_test_gone on auth_oauth_consents`);
      await handle.db.execute(sql`drop function builtiz_test_gone()`);
    }
    // Still connected as it was, and its refresh still works.
    const [row] = await handle.db.select().from(assistants);
    expect(row!.disconnectedAt).toBeNull();
    expect(row!.canPost).toBe(false);
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: first.refreshToken!, client_id: first.clientId, resource: TEST_MCP_URL }).expect(200);
  });

  it('refuses a request whose signature was changed', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge);
    const changed = signed.replace('state=xyz', 'state=abc');
    const answer = await ada.agent.post('/api/assistants/allow/reviewed').send({ request: changed, canPost: true, socialAccountIds: [] }).expect(400);
    expect(answer.body.message).toBe('This request ran out of time, or was already used. Nothing was connected. Start again from your AI assistant.');
  });

  it('shows the permission screen the app\'s name and its address', async () => {
    const ada = await api.person();
    const clientId = await register('Claude‮ evil');
    const { challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge);
    const answer = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    // A character that turns text around is taken out, so the name reads as it is.
    expect(answer.body).toEqual({ name: 'Claude evil', address: 'an app on this computer', connected: null, accountId: ada.accountId, accessVersion: 'new' });
  });

  it('sends the assistant back with "access denied" on Not now, and keeps nothing', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge);
    const answer = await ada.agent.post('/api/assistants/deny').send({ request: signed }).expect(200);
    expect(new URL(answer.body.url).searchParams.get('error')).toBe('access_denied');
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
  });

  it('a request opened by one person and allowed by another connects the allower\'s account only', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const clientId = await register();
    const signed = await startSignIn(ada, clientId, pkce().challenge);
    // A signed request is not tied to who opened it (as in OAuth generally): whoever allows it connects their own
    // account, and the screen showed them the app's name and where the code goes.
    await reviewedConsent(bea, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    const rows = await handle.db.select().from(assistants);
    expect(rows.map((row) => row.accountId)).toEqual([bea.accountId]);
    const consents = await handle.db.select().from(authOauthConsents);
    expect(consents.map((consent) => consent.userId)).toEqual([bea.userId]);
  });
});

describe('safe twice', () => {
  it('two Allows pressed at once leave one assistant', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge);
    const reviewed = await consentReviewBody(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    const both = await Promise.all([1, 2].map(() => ada.agent.post('/api/assistants/allow/reviewed').send(reviewed)));
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect((await handle.db.select().from(assistants)).filter((a) => a.disconnectedAt === null)).toHaveLength(1);
  });

  it('Disconnect against a call in flight: after Disconnect answers, no call gets through', async () => {
    const ada = await api.person();
    const { accessToken } = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await Promise.all([callMcp(accessToken), ada.agent.delete(`/api/assistants/${row!.id}`).expect(204)]);
    await callMcp(accessToken).expect(401);
  });
});

describe('tokens for something else', () => {
  it('refuses a token given for another address', async () => {
    const ada = await api.person();
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const signed = await startSignIn(ada, clientId, challenge, 'offline_access drafts');
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    const code = new URL(allowed.body.url).searchParams.get('code')!;
    // Allowed for the MCP server, then asked at the token call for another address: no token at all.
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: 'https://elsewhere.example/mcp' }).expect(400);
    expect(tokens.body.error).toBe('invalid_target');
  });

  it('refuses a token that is not for the MCP server, though the library gave it', async () => {
    const ada = await api.person();
    const { clientId, refreshToken } = await connect(ada);
    // A sign-in from before every link named the MCP server: its refresh token holds no resource, so the library
    // gives a token with no audience. The MCP server must not take it.
    await handle.db.update(authOauthRefreshTokens).set({ resources: null });
    const bare = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken!, client_id: clientId }).expect(200);
    await callMcp(bare.body.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } }).expect(401);
  });

  it('the old-refresh migration leaves the same person and app\'s good token renewing after the old one is refused', async () => {
    const ada = await api.person();
    const old = await connect(ada);
    const [oldRow] = await handle.db.select({ id: authOauthRefreshTokens.id }).from(authOauthRefreshTokens);
    // The same app signs in again after #91: the yes stands, so the code comes straight back, with a token naming the MCP server.
    const { verifier, challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: old.clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'new', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const code = new URL(opened.headers.location as string, api.config.appUrl).searchParams.get('code')!;
    const good = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: old.clientId, resource: TEST_MCP_URL }).expect(200);
    await handle.db.update(authOauthRefreshTokens).set({ resources: null }).where(eq(authOauthRefreshTokens.id, oldRow!.id));
    await runOldRefreshMigration();
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: old.refreshToken!, client_id: old.clientId }).expect(400);
    // The refused old token sets off nothing: the library's reuse check would delete every token of this person and app.
    const renewed = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: good.body.refresh_token, client_id: old.clientId, resource: TEST_MCP_URL }).expect(200);
    await callMcp(renewed.body.access_token).expect(200);
  });

  it('the old-refresh migration ends a refresh token with no resource: its renewal is refused, a new sign-in works, other tokens renew', async () => {
    const ada = await api.person();
    const old = await connect(ada);
    const bea = await api.person();
    const current = await connect(bea, { name: 'Cursor' });
    // A sign-in from before 8 Dec: neither the refresh token nor the yes it rests on names the MCP server.
    await handle.db.update(authOauthRefreshTokens).set({ resources: null }).where(eq(authOauthRefreshTokens.clientId, old.clientId));
    await handle.db.update(authOauthConsents).set({ resources: null }).where(eq(authOauthConsents.clientId, old.clientId));
    await runOldRefreshMigration();
    const refused = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: old.refreshToken!, client_id: old.clientId }).expect(400);
    expect(refused.body.error).toBe('invalid_grant');
    // A token that names the MCP server is left as it was.
    const renewed = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: current.refreshToken!, client_id: current.clientId, resource: TEST_MCP_URL }).expect(200);
    await callMcp(renewed.body.access_token).expect(200);
    // The host signs in again, as it does after a refused renewal. The old yes names no resource, so the permission
    // screen shows once more; its Allow gives a token the MCP server takes.
    const { verifier, challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: old.clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'again', scope: 'offline_access drafts posts' });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const screen = new URL(opened.headers.location as string, api.config.appUrl);
    expect(screen.pathname).toBe('/assistants/allow');
    const allowed = await reviewedConsent(ada, 'allow', { request: screen.search.slice(1), canPost: true, socialAccountIds: [] });
    const back = new URL(allowed.body.url as string);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: old.clientId }).expect(200);
    await callMcp(tokens.body.access_token).expect(200);
  });

  it('refuses a made-up token', async () => {
    await callMcp('not-a-token').expect(401);
  });

  it('lists the tools to a connected assistant (each one is tested in assistant-tools.test.ts)', async () => {
    const ada = await api.person();
    const { accessToken } = await connect(ada);
    const answer = await callMcp(accessToken, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }).expect(200);
    expect(answer.text).toContain('"name":"create_draft"');
  });
});

describe('connected once its app collects its key', () => {
  /** Allow is pressed, but the app never collects its sign-in: it closed, failed, or the person allowed too late. */
  async function allowOnly(person: TestPerson, options: { clientId?: string; canPost?: boolean; scope?: string } = {}): Promise<string> {
    const clientId = options.clientId ?? (await register('Codex'));
    const signed = await startSignIn(person, clientId, pkce().challenge, options.scope);
    await reviewedConsent(person, 'allow', { request: signed, canPost: options.canPost ?? true, socialAccountIds: [] });
    return clientId;
  }
  /** Allow pressed; the code is answered, for the test to exchange (or not) as the app's server would, with the signed request. */
  async function allowForCode(person: TestPerson, clientId: string, scope = 'offline_access drafts posts', canPost = true): Promise<{ exchange: () => request.Test; signed: string }> {
    const { verifier, challenge } = pkce();
    const signed = await startSignIn(person, clientId, challenge, scope);
    const allowed = await reviewedConsent(person, 'allow', { request: signed, canPost, socialAccountIds: [] });
    const code = new URL(allowed.body.url as string).searchParams.get('code')!;
    return { signed, exchange: () => server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL }) };
  }
  /** Moves every Allow back in time, as if the minutes had passed: Builtiz's rows and the library's yes. */
  const allowedAgo = async (minutes: number) => {
    await handle.db.update(assistants).set({ createdAt: sql`now() - make_interval(mins => ${minutes})` });
    await handle.db.update(authOauthConsents).set({ updatedAt: sql`now() - make_interval(mins => ${minutes})` });
  };
  const settings = async (person: TestPerson) => (await person.agent.get('/api/assistants').expect(200)).body as Array<{ name: string; connectedAt: string; signInFinished?: boolean }>;
  const connectedMails = (person: TestPerson) => api.mailer.sent.filter((mail) => mail.to === person.email && mail.subject === 'An AI assistant connected to Builtiz');
  /** Lets an email sent without waiting arrive, then answers how many came. */
  const settled = async () => new Promise((resolve) => setTimeout(resolve, 150));

  it('shows no row, sends no email and counts nothing until its app collects its first key; then all three, once', async () => {
    const ada = await api.person();
    const clientId = await register('Codex');
    const { exchange, signed } = await allowForCode(ada, clientId);
    // Allowed, not connected: Settings, the permission screen and the email all wait for the app (Register, 9 Dec, 19).
    expect(await settings(ada)).toEqual([]);
    expect((await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200)).body.connected).toBeNull();
    await settled();
    expect(connectedMails(ada)).toEqual([]);
    const tokens = await exchange().expect(200);
    const listed = await settings(ada);
    expect(listed).toEqual([expect.objectContaining({ name: 'Codex', canPost: true })]);
    expect(listed[0]!.signInFinished).toBeUndefined();
    expect(Date.now() - Date.parse(listed[0]!.connectedAt)).toBeLessThan(60_000);
    await waitFor(async () => (connectedMails(ada).length === 1 ? true : undefined), 2000);
    expect(connectedMails(ada)[0]!.text).toMatch(/^An AI assistant connected to your Builtiz account\.\n\nName: Codex\nConnects through: an app on this computer\n\nIt can see connected accounts, read posts and edit drafts\. It can schedule, post and unschedule only on accounts you choose\./);
    expect(connectedMails(ada)[0]!.text).toContain('cannot check what you agreed to in chat');
    // Its key renewed, its first call, and a silent sign-in again (an app that lost its key): nothing more to tell.
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: tokens.body.refresh_token, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
    await callMcp(tokens.body.access_token as string).expect(200);
    const { verifier, challenge } = pkce();
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'again', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const silent = new URL((await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302)).headers.location as string);
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code: silent.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
    await settled();
    expect(connectedMails(ada)).toHaveLength(1);
    expect(await settings(ada)).toHaveLength(1);
  });

  it('counts an app that asked for no refresh key (no token row is kept)', async () => {
    const ada = await api.person();
    const clientId = await register('Zed');
    const { exchange } = await allowForCode(ada, clientId, 'drafts posts');
    const tokens = await exchange().expect(200);
    expect(tokens.body.refresh_token).toBeUndefined();
    expect(await handle.db.select().from(authOauthRefreshTokens)).toEqual([]);
    expect(await settings(ada)).toEqual([expect.objectContaining({ name: 'Zed' })]);
    await waitFor(async () => (connectedMails(ada).length === 1 ? true : undefined), 2000);
  });

  it('counts a key given before Builtiz marked it (an older API) at the app\'s first call, once, however the calls meet', async () => {
    const ada = await api.person();
    const { clientId, accessToken } = await connect(ada, { name: 'Claude' });
    await waitFor(async () => (connectedMails(ada).length === 1 ? true : undefined), 2000);
    await handle.db.update(assistants).set({ connectedAt: null });
    expect(await settings(ada)).toEqual([]);
    // The key's own hook and several first calls at once: one wins the mark, so one email.
    await Promise.all([markConnected({ db: handle.db, mailer: api.mailer, config: api.config }, ada.userId, clientId), callMcp(accessToken).expect(200), callMcp(accessToken).expect(200), markConnected({ db: handle.db, mailer: api.mailer, config: api.config }, ada.userId, clientId)]);
    await settled();
    expect(connectedMails(ada)).toHaveLength(2);
    expect(await settings(ada)).toEqual([expect.objectContaining({ name: 'Claude' })]);
  });

  it('never serves a key whose row it could not mark, so a key that works always has its row in Settings (security review, 9 Dec)', async () => {
    const ada = await api.person();
    const { accessToken } = await connect(ada, { name: 'Claude' });
    await handle.db.update(assistants).set({ connectedAt: null });
    // The database refuses the mark, as in an outage: the key's own hook failed too.
    await handle.db.execute(sql`alter table assistants add constraint no_mark check (connected_at is null) not valid`);
    try {
      const listDrafts = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'list_drafts', arguments: {} } };
      const refused = await callMcp(accessToken, listDrafts).expect(200);
      expect(refused.body).toEqual({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: NOT_MARKED }], isError: true } });
      // Anything but one tool call keeps an HTTP error, with the same words.
      const other = await callMcp(accessToken).expect(503);
      expect(other.body.error.message).toBe(NOT_MARKED);
    } finally {
      await handle.db.execute(sql`alter table assistants drop constraint no_mark`);
    }
    expect(await settings(ada)).toEqual([]);
    // The next call marks it, and is served.
    await callMcp(accessToken).expect(200);
    expect(await settings(ada)).toEqual([expect.objectContaining({ name: 'Claude' })]);
  });

  it('goes once its sign-in has run out, and the app is asked again next time', async () => {
    const ada = await api.person();
    const clientId = await allowOnly(ada);
    // Still inside the 15 minutes (the code's 10 and a margin): kept, for its app to collect.
    await allowedAgo(14);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
    expect(await handle.db.select().from(assistants)).toHaveLength(1);
    // Past them, the sweep deletes it with the yes.
    await allowedAgo(16);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(1);
    expect(await handle.db.select().from(assistants)).toEqual([]);
    expect(await handle.db.select().from(authOauthConsents)).toEqual([]);
    // The yes is forgotten, so the next sign-in shows the permission screen instead of skipping it.
    await startSignIn(ada, clientId, pkce().challenge);
    expect(await settings(ada)).toEqual([]);
  });

  it('keeps every assistant whose app collected its key, used or not, and one whose spent tokens were deleted', async () => {
    const ada = await api.person();
    await connect(ada, { name: 'Unused' });
    const used = await connect(ada, { name: 'Used' });
    await callMcp(used.accessToken).expect(200);
    await handle.db.delete(authOauthAccessTokens);
    await handle.db.delete(authOauthRefreshTokens);
    await allowedAgo(60 * 24 * 40);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
    expect((await settings(ada)).map((one) => one.name).sort()).toEqual(['Unused', 'Used']);
  });

  it('never sweeps a row whose app holds a key Builtiz did not mark (an older API), counted from the second of Allow', async () => {
    // The library stamps a token with whole seconds from the API's clock; the row has the database's milliseconds.
    for (const [label, after] of [['same second', '900 milliseconds'], ['API clock behind', '2 seconds']] as const) {
      await handle.db.delete(assistants);
      const ada = await api.person();
      const { clientId } = await connect(ada, { name: label });
      await handle.db.update(authOauthRefreshTokens).set({ createdAt: sql`date_trunc('second', now()) - interval '20 minutes'` }).where(eq(authOauthRefreshTokens.clientId, clientId));
      const [token] = await handle.db.select().from(authOauthRefreshTokens).where(eq(authOauthRefreshTokens.clientId, clientId));
      await handle.db.update(assistants).set({ connectedAt: null, createdAt: sql`${token!.createdAt}::timestamptz + ${after}::interval` });
      expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
      expect(await handle.db.select().from(assistants)).toHaveLength(1);
    }
  });

  it('sweeps a row whose only key was taken back', async () => {
    const ada = await api.person();
    const { clientId } = await connect(ada);
    await handle.db.update(assistants).set({ connectedAt: null });
    await handle.db.update(authOauthRefreshTokens).set({ revoked: sql`now()` }).where(eq(authOauthRefreshTokens.clientId, clientId));
    await handle.db.update(authOauthAccessTokens).set({ revoked: sql`now()` }).where(eq(authOauthAccessTokens.clientId, clientId));
    await allowedAgo(16);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(1);
  });

  it('keeps a recent yes when clean-up removes a pending assistant and requires a fresh review', async () => {
    const ada = await api.person();
    const clientId = await register('Codex');
    const request = await startSignIn(ada, clientId, pkce().challenge);
    const choice = { request, canPost: true, socialAccountIds: [] };
    await reviewedConsent(ada, 'allow', choice);
    // Set up an expired uncollected row beside recent consent, as an earlier API could leave it.
    await allowedAgo(16);
    await handle.db.update(authOauthConsents).set({ updatedAt: sql`now()` });
    const oldReview = await consentReviewBody(ada, 'allow', choice);
    expect(oldReview.expectedVersion).toMatch(/^pending:/);
    const before = await handle.db.select().from(authOauthConsents);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(1);
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
    expect(await handle.db.select().from(authOauthConsents)).toEqual(before);
    await ada.agent.post('/api/assistants/allow/reviewed').send(oldReview).expect(409);
    expect(await handle.db.select().from(assistants)).toHaveLength(0);
    expect(await handle.db.select().from(authOauthConsents)).toEqual(before);
    await reviewedConsent(ada, 'allow', choice);
    expect(await handle.db.select().from(assistants)).toEqual([expect.objectContaining({ name: 'Codex', connectedAt: null })]);
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(1);
  });

  it('forgets a yes left with no assistant once its time is over, and keeps every other yes', async () => {
    // A yes whose row went without it (the clean-up spared it while an Allow ran, or Builtiz could not write the row)
    // would let the app's next sign-in skip the permission screen into a token every call refuses.
    const ada = await api.person();
    const leftOver = await allowOnly(ada);
    const bob = await api.person();
    const midAllow = await allowOnly(bob);
    const cy = await api.person();
    const finished = await connect(cy, { name: 'Finished' });
    await handle.db.delete(assistants).where(inArray(assistants.clientId, [leftOver, midAllow]));
    await allowedAgo(16);
    await handle.db.update(authOauthConsents).set({ updatedAt: sql`now()` }).where(eq(authOauthConsents.clientId, midAllow));
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
    const kept = (await handle.db.select().from(authOauthConsents)).map((one) => one.clientId).sort();
    expect(kept).toEqual([midAllow, finished.clientId].sort());
    await startSignIn(ada, leftOver, pkce().challenge);
  });

  it("keeps each person's yes while their account keeps the app", async () => {
    // One live row per account and app, naming whoever allowed it last: another person on the account who allowed the
    // same app keeps their yes. (An account has one person today; the tables allow more.)
    const ada = await api.person();
    const bob = await api.person();
    await handle.db.delete(memberships).where(eq(memberships.userId, bob.userId));
    await handle.db.insert(memberships).values({ userId: bob.userId, accountId: ada.accountId, role: 'owner' });
    const clientId = await allowOnly(ada);
    await allowOnly(bob, { clientId });
    expect(await handle.db.select().from(assistants)).toEqual([expect.objectContaining({ userId: bob.userId })]);
    await handle.db.update(assistants).set({ lastUsedAt: sql`now()`, connectedAt: sql`now()` });
    await allowedAgo(60);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
    expect((await handle.db.select().from(authOauthConsents)).map((one) => one.userId).sort()).toEqual([ada.userId, bob.userId].sort());
  });

  it('gives an app the full time again when the person allows it again', async () => {
    const ada = await api.person();
    const clientId = await allowOnly(ada, { canPost: false, scope: 'offline_access drafts' });
    await allowedAgo(16);
    // The app asks for more, so the permission screen shows again and the person allows it: its 15 minutes start again.
    await allowOnly(ada, { clientId, canPost: true });
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
    expect(await handle.db.select().from(assistants)).toHaveLength(1);
    expect(await settings(ada)).toEqual([]);
  });

  it('does not count tokens from before a disconnect', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await allowOnly(ada, { clientId: first.clientId });
    expect(await settings(ada)).toEqual([]);
    await allowedAgo(16);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(1);
  });

  it('leaves a disconnected assistant to the clean-up of disconnected ones', async () => {
    const ada = await api.person();
    await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await allowedAgo(60);
    expect(await forgetUnfinishedSignIns(handle.db)).toBe(0);
  });

  it('tells a person whose password changed only of the assistants that had connected', async () => {
    const ada = await api.person();
    await connect(ada, { name: 'Claude' });
    await allowOnly(ada);
    expect(await disconnectEveryAssistant(handle.db, ada.userId)).toBe(1);
    expect(await handle.db.select().from(assistants).where(isNull(assistants.disconnectedAt))).toEqual([]);
  });

  it('marks the rows whose app had finished before this change, and leaves the rest to the sweep (its migration)', async () => {
    const ada = await api.person();
    const unused = await connect(ada, { name: 'Unused' });
    const used = await connect(ada, { name: 'Used' });
    await callMcp(used.accessToken).expect(200);
    await allowOnly(ada);
    await handle.db.delete(authOauthAccessTokens).where(eq(authOauthAccessTokens.clientId, used.clientId));
    await handle.db.delete(authOauthRefreshTokens).where(eq(authOauthRefreshTokens.clientId, used.clientId));
    await handle.db.update(assistants).set({ connectedAt: null });
    await runConnectedMigration();
    const rows = await handle.db.select({ name: assistants.name, clientId: assistants.clientId, connectedAt: assistants.connectedAt, createdAt: assistants.createdAt }).from(assistants);
    const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
    expect(byName.Unused!.connectedAt).toEqual(byName.Unused!.createdAt);
    expect(byName.Used!.connectedAt).toEqual(byName.Used!.createdAt);
    expect(byName.Codex!.connectedAt).toBeNull();
    expect(unused.clientId).toBe(byName.Unused!.clientId);
  });
});

describe('analytics', () => {
  let transport: FakeTransport;
  let analytics: Analytics;
  let before: Analytics;
  beforeEach(() => {
    transport = fakeTransport();
    analytics = createAnalytics({ transport, log: () => undefined });
    before = useAnalytics(analytics);
  });
  afterEach(() => {
    useAnalytics(before);
  });

  it('counts "connected" when the app collects its key, not at Allow, and counts only connected assistants on the person', async () => {
    const ada = await api.person();
    const waiting = await register('Codex');
    await startSignIn(ada, waiting, pkce().challenge).then((signed) => reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] }));
    const { clientId } = await connect(ada, { name: 'Claude' });
    await vi.waitFor(() => expect(transport.persons.filter((p) => 'assistants_connected' in p.properties)).toHaveLength(1));
    await analytics.shutdown(5_000);
    const [row] = await handle.db.select().from(assistants).where(eq(assistants.clientId, clientId));
    expect(transport.events.filter((e) => e.event === 'assistant_connected')).toMatchObject([{ properties: { assistant: 'claude', can_post: true }, uuid: eventId('assistant_connected', row!.id) }]);
    expect(transport.persons.map((p) => p.properties.assistants_connected).filter((n) => n !== undefined)).toEqual([1]);
  });
});

describe('Disconnect', () => {
  it('refuses the assistant\'s next call at once, whatever its token says, and its refresh', async () => {
    const ada = await api.person();
    const { accessToken, refreshToken, clientId } = await connect(ada);
    await callMcp(accessToken).expect(200);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    const refused = await callMcp(accessToken).expect(401);
    expect(refused.headers['www-authenticate']).toContain('invalid_token');
    expect(refused.body.error.message).toContain('no longer connected');
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken!, client_id: clientId, resource: TEST_MCP_URL }).expect(400);
    expect(await ada.agent.get('/api/assistants').expect(200).then((r) => r.body)).toEqual([]);
    // Connecting again asks again.
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);
  });

  it('cannot disconnect another account\'s assistant', async () => {
    const ada = await api.person();
    const bea = await api.person();
    await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await bea.agent.delete(`/api/assistants/${row!.id}`).expect(404);
    await bea.agent.patch(`/api/assistants/${row!.id}`).send({ canPost: false }).expect(404);
    const [still] = await handle.db.select().from(assistants);
    expect(still!.disconnectedAt).toBeNull();
    expect(still!.canPost).toBe(true);
  });

  it('a password change disconnects every assistant, like the other devices', async () => {
    const ada = await api.person();
    const { accessToken } = await connect(ada);
    await ada.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'another long password' }).expect(200);
    await callMcp(accessToken).expect(401);
    const refreshes = await handle.db.select().from(authOauthRefreshTokens);
    expect(refreshes.every((token) => token.revoked !== null)).toBe(true);
  });

  it('a first password (for someone who joined with a network) disconnects every assistant too, and the email says so', async () => {
    const ada = await api.person();
    await handle.db.update(authSignInMethods).set({ providerId: 'google', password: null }).where(eq(authSignInMethods.userId, ada.userId));
    const { accessToken } = await connect(ada);
    await ada.agent.post('/api/password').send({ password: 'my first password' }).expect(204);
    await callMcp(accessToken).expect(401);
    expect((await handle.db.select().from(assistants)).every((row) => row.disconnectedAt !== null)).toBe(true);
    await waitFor(async () => api.mailer.sent.find((mail) => mail.to === ada.email && mail.text.includes('disconnected your AI assistant')), 5_000);
  });

  it('a key from before a disconnect never speaks for an Allow its app has not collected, and marks nothing (reviews, 9 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await callMcp(first.accessToken).expect(401);
    // Allowed again, its code not collected yet; the old key is still within its 15 minutes.
    const { verifier, challenge } = pkce();
    const signed = await startSignIn(ada, first.clientId, challenge);
    const allowed = await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    // As if Allow came 10 seconds after the old key (past the clock's slack): the test runs within one second.
    await handle.db.update(assistants).set({ createdAt: sql`now() + interval '10 seconds'` }).where(isNull(assistants.disconnectedAt));
    await callMcp(first.accessToken).expect(401);
    const [waiting] = await handle.db.select().from(assistants).where(isNull(assistants.disconnectedAt));
    expect(waiting!.connectedAt).toBeNull();
    expect((await ada.agent.get('/api/assistants').expect(200)).body).toEqual([]);
    // Its app collects the new code: connected, and the new key works. The Allow gets a real time again first: a key
    // is never older than its Allow, whether or not the row is marked connected.
    await handle.db.update(assistants).set({ createdAt: sql`now()` }).where(isNull(assistants.disconnectedAt));
    await disconnectedJustBefore(first.accessToken);
    const code = new URL(allowed.body.url as string).searchParams.get('code')!;
    const tokens = await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: first.clientId, resource: TEST_MCP_URL }).expect(200);
    await callMcp(tokens.body.access_token as string).expect(200);
    expect((await handle.db.select().from(assistants)).filter((a) => a.disconnectedAt === null)).toHaveLength(1);
  });

  it('a key from before a disconnect never works again, also once the same app is allowed again and has its new key (audit, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await disconnectedJustBefore(first.accessToken);
    // The same app, allowed again, collects its new key; the old key is still within its 15 minutes.
    const again = await connect(ada, { clientId: first.clientId });
    await callMcp(again.accessToken).expect(200);
    await callMcp(first.accessToken).expect(401);
    // A second computer of the same app signs in on the new connection without being asked: its key, made after the
    // Disconnect, works, and so does the first computer's new key.
    const second = await collect(first.clientId, await codeWithoutAsking(ada, first.clientId)).expect(200);
    await callMcp(again.accessToken).expect(200);
    await callMcp(second.body.access_token as string).expect(200);
  });

  it('a key from before a password change never works again once the same app is allowed again (audit, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    await ada.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'another long password' }).expect(200);
    await disconnectedJustBefore(first.accessToken);
    const again = await connect(ada, { clientId: first.clientId });
    await callMcp(again.accessToken).expect(200);
    await callMcp(first.accessToken).expect(401);
  });

  it('a key made in the seconds after a Disconnect is refused too, and one made later is not (review, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    const soon = await connect(ada, { clientId: first.clientId });
    // The test is given its times, never the seconds it happens to take: the Disconnect is put in the key's own
    // second, as when the app is allowed again at once. That key could be one renewed just before the Disconnect.
    await handle.db.update(assistants).set({ disconnectedAt: sql`to_timestamp(${madeAt(soon.accessToken)})` }).where(isNotNull(assistants.disconnectedAt));
    await callMcp(soon.accessToken).expect(401);
    // And 5 seconds before the key, the last second of the slack.
    await handle.db.update(assistants).set({ disconnectedAt: sql`to_timestamp(${madeAt(soon.accessToken) - 5})` }).where(isNotNull(assistants.disconnectedAt));
    await callMcp(soon.accessToken).expect(401);
    // The same key, had the Disconnect been 6 seconds before it: past the slack, so it is a key of the new Allow.
    await handle.db.update(assistants).set({ disconnectedAt: sql`to_timestamp(${madeAt(soon.accessToken) - 6})` }).where(isNotNull(assistants.disconnectedAt));
    await callMcp(soon.accessToken).expect(200);
  });

  it('a key whose assistant row is gone never works again either, once the app is allowed again and connected (review, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    // Builtiz kept no row for it (a row it could not keep after Allow, or one the sweep deleted), so the password
    // change that follows has no row to mark as disconnected.
    await handle.db.delete(assistants).where(eq(assistants.clientId, first.clientId));
    await disconnectEveryAssistant(handle.db, ada.userId);
    await callMcp(first.accessToken).expect(401);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const again = await connect(ada, { clientId: first.clientId });
    // The Allow is given its time: 6 seconds after the old key was made, so the old key is past the slack and the
    // new one, made a second later, is inside it.
    await handle.db.update(assistants).set({ createdAt: sql`to_timestamp(${madeAt(first.accessToken) + 6})` }).where(eq(assistants.clientId, first.clientId));
    await callMcp(again.accessToken).expect(200);
    await callMcp(first.accessToken).expect(401);
    await callMcp(again.accessToken).expect(200);
    // The edge of the slack, on a connected row: a key 5 seconds older than its Allow passes, 6 seconds does not.
    await handle.db.update(assistants).set({ createdAt: sql`to_timestamp(${madeAt(again.accessToken) + 5})` }).where(eq(assistants.clientId, first.clientId));
    await callMcp(again.accessToken).expect(200);
    await handle.db.update(assistants).set({ createdAt: sql`to_timestamp(${madeAt(again.accessToken) + 6})` }).where(eq(assistants.clientId, first.clientId));
    await callMcp(again.accessToken).expect(401);
  });

  it('a renewal that was in flight at the Disconnect gives the app nothing once it is allowed again (review, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    // The race, made to happen: a renewal read its token before the Disconnect revoked it and wrote the next one
    // after, so one refresh token of the old connection is left live.
    const renew = () => server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: first.refreshToken!, client_id: first.clientId, resource: TEST_MCP_URL });
    await handle.db.update(authOauthRefreshTokens).set({ revoked: null }).where(eq(authOauthRefreshTokens.clientId, first.clientId));
    // While no assistant is connected, a renewal gives no key at all: one made in the seconds before the next Allow
    // would pass for that Allow's own.
    const refused = await renew().expect(400);
    expect(refused.body).toMatchObject({ error: 'invalid_grant', error_description: 'This AI assistant is no longer connected to Builtiz. Nothing was changed. Connect Builtiz again in your AI assistant.' });
    expect(refused.body.access_token).toBeUndefined();
    // Another app's token is not this Allow's to end.
    const other = await connect(ada, { name: 'Codex' });
    await disconnectedJustBefore(first.accessToken);
    const again = await connect(ada, { clientId: first.clientId });
    await callMcp(again.accessToken).expect(200);
    // The Allow deleted every refresh token the app held before it, live or revoked: only the new connection's is left.
    expect(await handle.db.select({ id: authOauthRefreshTokens.id }).from(authOauthRefreshTokens).where(eq(authOauthRefreshTokens.clientId, first.clientId))).toHaveLength(1);
    // An old token sent again finds nothing. It is not read as a stolen one, which would end the new connection's too.
    await renew().expect(400);
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: again.refreshToken!, client_id: first.clientId, resource: TEST_MCP_URL }).expect(200);
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: other.refreshToken!, client_id: other.clientId, resource: TEST_MCP_URL }).expect(200);
  });

  it('a sign-in code its app has not collected ends with the Disconnect, and with a password change (audit, 13 Dec)', async () => {
    const ada = await api.person();
    const first = await connect(ada);
    const beforeDisconnect = await codeWithoutAsking(ada, first.clientId);
    // Another app's pending code is not this Disconnect's to end.
    const otherClient = (await connect(ada, { name: 'Codex' })).clientId;
    const other = await codeWithoutAsking(ada, otherClient);
    const [row] = await handle.db.select().from(assistants).where(eq(assistants.clientId, first.clientId));
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await collect(first.clientId, beforeDisconnect).expect(400);
    await collect(otherClient, other).expect(200);
    // Allowed again, a code pending, then the password changes.
    await connect(ada, { clientId: first.clientId });
    const beforePassword = await codeWithoutAsking(ada, first.clientId);
    // And a code of an app that has no assistant here (its row was never kept): the password change ends that too.
    await handle.db.delete(assistants).where(eq(assistants.clientId, otherClient));
    const noRow = await codeWithoutAsking(ada, otherClient);
    await disconnectEveryAssistant(handle.db, ada.userId);
    await collect(first.clientId, beforePassword).expect(400);
    await collect(otherClient, noRow).expect(400);
  });

  it('a pending sign-in code that does not read as JSON to the database never stops anyone\'s Disconnect (review, 13 Dec)', async () => {
    const ada = await api.person();
    const grace = await api.person();
    const first = await connect(ada);
    const hers = await connect(grace, { clientId: first.clientId });
    // Grace's app signs in again with a NUL in its `state`: kept as "\u0000", which Postgres will not read as jsonb.
    const odd = await codeWithoutAsking(grace, first.clientId, 'a\u0000b');
    const [row] = await handle.db.select().from(assistants).where(eq(assistants.userId, ada.userId));
    await ada.agent.delete(`/api/assistants/${row!.id}`).expect(204);
    await callMcp(first.accessToken).expect(401);
    // Another person's code for the same app is not Ada's Disconnect's to end.
    await collect(first.clientId, odd).expect(200);
    await callMcp(hers.accessToken).expect(200);
  });

  it('marks an assistant whose app only renews its key, so a key that works is never hidden (code review, 9 Dec)', async () => {
    const ada = await api.person();
    const { clientId, refreshToken } = await connect(ada, { name: 'Codex' });
    await waitFor(async () => (api.mailer.sent.some((mail) => mail.to === ada.email && mail.subject === 'An AI assistant connected to Builtiz') ? true : undefined), 2000);
    // Its mark lost (a failure at its first key, or a key from an older API).
    await handle.db.update(assistants).set({ connectedAt: null });
    await server().post('/api/auth/oauth2/token').type('form').send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: TEST_MCP_URL }).expect(200);
    const [row] = await handle.db.select().from(assistants);
    expect(row!.connectedAt).not.toBeNull();
    expect((await ada.agent.get('/api/assistants').expect(200)).body).toEqual([expect.objectContaining({ name: 'Codex' })]);
  });
});

describe('saved-content access during an API rollout', () => {
  it('clears the permission on a legacy Allow even when created_at stays the same, but keeps it during renewal and Settings edits', async () => {
    const ada = await api.person();
    const destination = await socialAccount(ada);
    const { clientId, accessToken, refreshToken } = await connect(ada, { canPost: true, socialAccountIds: [destination] });
    const [assistant] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${assistant.id}/access`;
    const savedContent = (await ada.agent.patch(path).send({ expectedAccess: assistant, canReadSavedContent: true }).expect(200)).body;
    expect(savedContent.canReadSavedContent).toBe(true);
    const listTemplates = (token: string) => callMcp(token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_post_templates', arguments: {} } });
    expect((await listTemplates(accessToken).expect(200)).text).toContain('You have no saved templates. Nothing was changed.');

    // Keep the grant through automatic renewal and last-used updates, and an ordinary posting edit.
    const renewed = await server().post('/api/auth/oauth2/token').type('form').send({
      grant_type: 'refresh_token', refresh_token: refreshToken!, client_id: clientId, resource: TEST_MCP_URL,
    }).expect(200);
    expect((await listTemplates(renewed.body.access_token).expect(200)).text).toContain('You have no saved templates. Nothing was changed.');
    const edited = (await ada.agent.patch(path).send({ expectedAccess: savedContent, canPost: false, socialAccountIds: [] }).expect(200)).body;
    expect(edited).toMatchObject({ canPost: false, canReadSavedContent: true });
    const [before] = await handle.db.select().from(assistants).where(eq(assistants.id, assistant.id));
    expect(before!.connectedAt).not.toBeNull();

    // The older API uses the same UPDATE on browser and device Allow and omits the new permission. It preserves
    // created_at when the connection holds a key. Checking only for a changed timestamp would miss this write.
    const [legacy] = await handle.db.update(assistants).set({
      canPost: before!.canPost, name: before!.name, clientAddress: before!.clientAddress, userId: before!.userId,
      createdAt: sql`case when "assistants"."connected_at" is not null then "assistants"."created_at" else now() end`,
    }).where(eq(assistants.id, assistant.id)).returning();
    expect(legacy).toMatchObject({ createdAt: before!.createdAt, canReadSavedContent: false });
    const denied = await listTemplates(renewed.body.access_token).expect(200);
    expect(denied.text).toContain('"isError":true');
    expect(denied.text).toContain('needs permission to read saved templates and account groups');
    const [current] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(current.canReadSavedContent).toBe(false);

    // The owner can deliberately grant access again. A modern Allow also starts it off.
    await ada.agent.patch(path).send({ expectedAccess: current, canReadSavedContent: true }).expect(200);
    expect((await listTemplates(renewed.body.access_token).expect(200)).text).toContain('You have no saved templates. Nothing was changed.');
    const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT,
      code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'again', scope: 'offline_access drafts posts',
      resource: TEST_MCP_URL, prompt: 'consent' });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    await reviewedConsent(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    const [after] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(after.canReadSavedContent).toBe(false);
  });
});

describe('stale assistant consent after a Settings edit', () => {
  it('requires a reviewed owner and does not reuse a first-time approval after connecting and disconnecting', async () => {
    const ada = await api.person();
    const bea = await api.person();
    const clientId = await register();
    const request = await startSignIn(ada, clientId, pkce().challenge);
    const choice = { request, canPost: false, socialAccountIds: [] };
    const first = await consentReviewBody(ada, 'allow', choice);
    expect(first.expectedAccess).toBeNull();
    expect(first.expectedVersion).toBe('new');
    await bea.agent.post('/api/assistants/allow').send(choice).expect(409);
    await bea.agent.post('/api/assistants/allow/reviewed').send(first).expect(409);
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);

    await connect(ada, { clientId });
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    await ada.agent.delete(`/api/assistants/${row.id}`).expect(204);
    await ada.agent.post('/api/assistants/allow/reviewed').send(first).expect(409);
    expect(await handle.db.select().from(authOauthConsents)).toHaveLength(0);
    const fresh = await consentReviewBody(ada, 'allow', choice);
    expect(fresh.expectedAccess).toBeNull();
    expect(fresh.expectedVersion).toMatch(/^ended:/);
    await ada.agent.post('/api/assistants/allow/reviewed').send(fresh).expect(200);
  });

  function accessOf({ id, name, address, canPost, socialAccountIds }: {
    id: string; name: string; address: string; canPost: boolean; socialAccountIds: string[];
  }) {
    return { id, name, address, canPost, socialAccountIds };
  }

  it('refuses a browser consent that would restore a removed account before writing OAuth consent or a code', async () => {
    const ada = await api.person();
    const kept = await socialAccount(ada);
    const removed = await socialAccount(ada, 'other.test');
    const { clientId } = await connect(ada, { canPost: true, socialAccountIds: [kept, removed] });
    const query = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: REDIRECT,
      code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'old-approval',
      scope: 'offline_access drafts posts', resource: TEST_MCP_URL, prompt: 'consent',
    });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const reviewed = await consentReviewBody(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [kept, removed] });
    const expectedAccess = accessOf(reviewed.expectedAccess as Parameters<typeof accessOf>[0]);
    expect(expectedAccess.socialAccountIds).toEqual(expect.arrayContaining([kept, removed]));
    await ada.agent.patch(`/api/assistants/${expectedAccess.id}/access`).send({ expectedAccess, socialAccountIds: [kept] }).expect(200);
    const consents = await handle.db.select().from(authOauthConsents).where(eq(authOauthConsents.clientId, clientId));
    const codes = await handle.db.select().from(authOneTimeCodes);
    const obsolete = await ada.agent.post('/api/assistants/allow/reviewed').send(reviewed);
    expect.soft(obsolete.status).toBe(409);
    expect.soft(obsolete.body).not.toHaveProperty('url');
    expect.soft(await handle.db.select().from(authOauthConsents).where(eq(authOauthConsents.clientId, clientId))).toEqual(consents);
    expect.soft(await handle.db.select().from(authOneTimeCodes)).toEqual(codes);
    const [current] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(current).toMatchObject({ id: expectedAccess.id, canPost: true, socialAccountIds: [kept] });
  });

  it.each([true, false])('refuses a stale browser consent when saved content access changed to %s', async (enabled) => {
    const ada = await api.person();
    const { clientId } = await connect(ada, { canPost: false });
    const [assistant] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${assistant.id}/access`;
    if (!enabled) {
      await ada.agent.patch(path).send({ expectedAccess: assistant, canReadSavedContent: true }).expect(200);
    }
    const query = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: REDIRECT,
      code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'old-approval',
      scope: 'offline_access drafts posts', resource: TEST_MCP_URL, prompt: 'consent',
    });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const reviewed = await consentReviewBody(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    await ada.agent.patch(path).send({ expectedAccess: reviewed.expectedAccess, canReadSavedContent: enabled }).expect(200);
    const consents = await handle.db.select().from(authOauthConsents).where(eq(authOauthConsents.clientId, clientId));
    const codes = await handle.db.select().from(authOneTimeCodes);

    await ada.agent.post('/api/assistants/allow/reviewed').send(reviewed).expect(409);
    expect(await handle.db.select().from(authOauthConsents).where(eq(authOauthConsents.clientId, clientId))).toEqual(consents);
    expect(await handle.db.select().from(authOneTimeCodes)).toEqual(codes);
    const [current] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(current.canReadSavedContent).toBe(enabled);

    const fresh = await consentReviewBody(ada, 'allow', { request: signed, canPost: false, socialAccountIds: [] });
    // Older screens omit this field. They can review off access but must reload when access is on.
    const { canReadSavedContent: _, ...legacy } = fresh.expectedAccess as typeof assistant;
    if (enabled) await ada.agent.post('/api/assistants/allow/reviewed').send({ ...fresh, expectedAccess: legacy }).expect(409);
    await ada.agent.post('/api/assistants/allow/reviewed').send(enabled ? fresh : { ...fresh, expectedAccess: legacy }).expect(200);
    const [saved] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(saved.canReadSavedContent).toBe(false);
  });

  it('requires an up-to-date saved-content review before allowing a terminal again', async () => {
    const ada = await api.person();
    const startCode = async () => (await server().post('/api/auth/device/code').type('form').send({
      client_id: COMMAND_LINE_CLIENT_ID, scope: 'offline_access drafts posts',
    }).expect(200)).body;
    const initial = await startCode();
    await reviewedConsent(ada, 'code', { userCode: initial.user_code, canPost: false, socialAccountIds: [] });
    await server().post('/api/auth/oauth2/token').type('form').send({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: initial.device_code, client_id: COMMAND_LINE_CLIENT_ID,
    }).expect(200);
    const next = await startCode();
    const choice = { userCode: next.user_code, canPost: false, socialAccountIds: [] };
    const reviewed = await consentReviewBody(ada, 'code', choice);
    const expectedAccess = reviewed.expectedAccess as { id: string; canReadSavedContent: boolean };
    expect(expectedAccess.canReadSavedContent).toBe(false);
    await ada.agent.patch(`/api/assistants/${expectedAccess.id}/access`).send({ expectedAccess, canReadSavedContent: true }).expect(200);
    await ada.agent.post('/api/assistants/code/reviewed').send(reviewed).expect(409);
    const [pending] = await handle.db.select().from(authDeviceCodes).where(eq(authDeviceCodes.userCode, next.user_code));
    expect(pending).toMatchObject({ status: 'pending', userId: null });
    await reviewedConsent(ada, 'code', choice);
    const [saved] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(saved.canReadSavedContent).toBe(false);
  });

  it('refuses an old device approval after posting was revoked and leaves the code pending', async () => {
    const ada = await api.person();
    const selected = await socialAccount(ada);
    const startCode = async () => (await server().post('/api/auth/device/code').type('form').send({
      client_id: COMMAND_LINE_CLIENT_ID, scope: 'offline_access drafts posts',
    }).expect(200)).body;
    const initial = await startCode();
    await reviewedConsent(ada, 'code', { userCode: initial.user_code, canPost: true, socialAccountIds: [selected] });
    await server().post('/api/auth/oauth2/token').type('form').send({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: initial.device_code, client_id: COMMAND_LINE_CLIENT_ID,
    }).expect(200);
    const next = await startCode();
    const reviewed = await consentReviewBody(ada, 'code', { userCode: next.user_code, canPost: true, socialAccountIds: [selected] });
    const expectedAccess = accessOf(reviewed.expectedAccess as Parameters<typeof accessOf>[0]);
    expect(expectedAccess).toMatchObject({ canPost: true, socialAccountIds: [selected] });

    await ada.agent.patch(`/api/assistants/${expectedAccess.id}/access`).send({ expectedAccess, canPost: false }).expect(200);
    const obsolete = await ada.agent.post('/api/assistants/code/reviewed').send(reviewed);
    expect.soft(obsolete.status).toBe(409);
    const [pending] = await handle.db.select().from(authDeviceCodes).where(eq(authDeviceCodes.userCode, next.user_code));
    expect.soft(pending).toMatchObject({ status: 'pending', userId: null });
    const [current] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(current).toMatchObject({ id: expectedAccess.id, canPost: false });
  });
});

describe('Settings', () => {
  it('changes what an assistant may do', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    await connect(ada);
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const { name, address, canPost, socialAccountIds } = row;
    const changed = await ada.agent.patch(`/api/assistants/${row.id}/access`).send({
      expectedAccess: { name, address, canPost, socialAccountIds }, canPost: false, socialAccountIds: [bluesky],
    }).expect(200);
    expect(changed.body).toEqual(expect.objectContaining({ canPost: false, socialAccountIds: [bluesky] }));
  });

  it('keeps posting access to supported accounts when an older consent or editor includes TikTok', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const [tiktok] = await handle.db.insert(socialAccounts).values({
      accountId: ada.accountId, network: 'tiktok', networkAccountId: 'ada-tiktok', handle: 'ada.tiktok',
    }).returning();
    const selected = [bluesky, tiktok!.id];
    await connect(ada, { socialAccountIds: selected });
    const [assistant] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const { name, address, canPost, socialAccountIds } = assistant;
    expect(socialAccountIds).toEqual([bluesky]);
    const saved = await ada.agent.patch(`/api/assistants/${assistant.id}/access`).send({
      expectedAccess: { name, address, canPost, socialAccountIds }, socialAccountIds: selected,
    }).expect(200);
    expect(saved.body.socialAccountIds).toEqual([bluesky]);
  });

  it('allows revocation without the account list but never reactivates a saved list implicitly', async () => {
    const ada = await api.person();
    const first = await socialAccount(ada);
    const other = await socialAccount(ada, 'other.test');
    await connect(ada, { canPost: true, socialAccountIds: [first, other] });
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${row.id}`;
    const { name, address } = row;
    const reviewedBeforeRevocation = { name, address, canPost: true, socialAccountIds: [first, other] };
    const revoked = await ada.agent.patch(path).send({ canPost: false, socialAccountIds: [] }).expect(200);
    expect(revoked.body.canPost).toBe(false);
    expect(revoked.body.socialAccountIds).toHaveLength(2);
    const blocked = await ada.agent.patch(path).send({ canPost: true }).expect(409);
    expect(blocked.body.message).toContain('Reload Settings');
    await ada.agent.patch(path).send({ canPost: true, socialAccountIds: [other] }).expect(409);
    await ada.agent.patch(path).send({ socialAccountIds: [other] }).expect(409);
    await ada.agent.patch(`${path}/access`).send({ expectedAccess: reviewedBeforeRevocation, canPost: true, socialAccountIds: [other] }).expect(409);
    const [saved] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(saved.canPost).toBe(false);
    expect(saved.socialAccountIds).toHaveLength(2);
    expect(new Set(saved.socialAccountIds)).toEqual(new Set([first, other]));
    const expectedAccess = { name, address, canPost: saved.canPost, socialAccountIds: saved.socialAccountIds };
    await ada.agent.patch(`${path}/access`).send({ expectedAccess, canPost: true }).expect(400);
    const explicit = await ada.agent.patch(`${path}/access`).send({ expectedAccess, canPost: true, socialAccountIds: [first] }).expect(200);
    expect(explicit.body.socialAccountIds).toEqual([first]);
  });

  it('keeps a change made in another tab when two access edits race', async () => {
    const ada = await api.person();
    const first = await socialAccount(ada);
    const other = await socialAccount(ada, 'other.test');
    await connect(ada, { canPost: true, socialAccountIds: [first, other] });
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${row.id}/access`;
    const expectedAccess = { canPost: true, socialAccountIds: [other, first], address: row.address, name: row.name };
    const results = await Promise.all([first, other].map((id) =>
      ada.agent.patch(path).send({ expectedAccess, socialAccountIds: [id] })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!.body;
    await ada.agent.patch(path).send({ expectedAccess, canPost: false }).expect(409);
    await ada.agent.patch(path).send({ expectedAccess: {}, canPost: false }).expect(400);
    const [saved] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(saved.socialAccountIds).toEqual(winner.socialAccountIds);
    expect(saved.canPost).toBe(true);
  });

  it('requires the complete access snapshot even to revoke posting', async () => {
    const ada = await api.person();
    const selected = await socialAccount(ada);
    await connect(ada, { canPost: true, socialAccountIds: [selected] });
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${row.id}/access`;
    const noSnapshot = await ada.agent.patch(path).send({ canPost: false }).expect(400);
    expect(noSnapshot.body.message).toContain('Nothing was changed');
    await ada.agent.patch(path).send({ canPost: false, expectedAccess: { address: row.address, name: row.name, canPost: true } }).expect(400);
    const [saved] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(saved).toMatchObject({ canPost: true, socialAccountIds: [selected] });
  });

  it('requires sign-in and ownership before an assistant access edit can take effect', async () => {
    const ada = await api.person();
    const other = await api.person();
    const selected = await socialAccount(ada);
    await connect(ada, { canPost: true, socialAccountIds: [selected] });
    const [row] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${row.id}/access`;
    const change = { canPost: false, expectedAccess: { address: row.address, name: row.name, canPost: true, socialAccountIds: [selected] } };
    await api.browser().patch(path).send(change).expect(401);
    await other.agent.patch(path).send(change).expect(404);
    const [unchanged] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(unchanged).toMatchObject({ canPost: true, socialAccountIds: [selected] });
    const revoked = await ada.agent.patch(path).send(change).expect(200);
    expect(revoked.body.canPost).toBe(false);
  });

  it('refuses a body it cannot read, in words', async () => {
    const ada = await api.person();
    await connect(ada);
    const [row] = await handle.db.select().from(assistants);
    const answer = await ada.agent.patch(`/api/assistants/${row!.id}`).send({ canPost: 'yes' }).expect(400);
    expect(answer.body.message).toContain('`canPost`');
  });
});

describe('the sign-in library\'s other addresses', () => {
  it.each(CLOSED_ASSISTANT_PATHS)('%s is closed', async (path) => {
    const ada = await api.person();
    const get = await ada.agent.get(`/api/auth${path}`);
    const post = await ada.agent.post(`/api/auth${path}`).send({});
    expect(get.status).toBe(404);
    expect(post.status).toBe(404);
  });

  it('an assistant\'s server calls take no cookie: a browser\'s sign-in never registers an app as the person', async () => {
    const ada = await api.person();
    const answer = await ada.agent
      .post('/api/auth/oauth2/register')
      .send({ client_name: 'Mine', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' })
      .expect(201);
    const [client] = await handle.db.select().from(authOauthClients).where(eq(authOauthClients.clientId, answer.body.client_id));
    expect(client!.userId).toBeNull();
  });
});

describe('names', () => {
  it.each(['Claude', 'Claude Code', 'Visual Studio Code', 'Codex', 'Cursor', 'Grok Build', 'Antigravity', 'ChatGPT', 'Claude Desktop', 'Café Bot', 'GPT-4o', 'Claude 3.5', 'n8n', 'Node.js helper', 'Mr. Robot', 'Søren Bot', 'Größe AI', 'Łukasz Agent', '日本語アシスタント', 'Ассистент', 'Βοηθός', '도우미', 'Joe’s Bot', 'Le Chat — Mistral', 'Bot [beta]'])(
    'shows a real assistant\'s name as it is (%s)',
    (name) => expect(trustworthyName(name)).toBe(true),
  );
});

describe('Claude Code\'s name for the server', () => {
  it('is dropped from the name shown: "Claude Code (builtiz)" reads "Claude Code"', async () => {
    const ada = await api.person();
    const clientId = await register('Claude Code (builtiz)');
    const signed = await startSignIn(ada, clientId, pkce().challenge);
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.name).toBe('Claude Code');
  });

  it('never shows Builtiz in a name: "Official (Builtiz)" reads "Official"', async () => {
    const ada = await api.person();
    const clientId = await register('Official (Builtiz)');
    const signed = await startSignIn(ada, clientId, pkce().challenge);
    const shown = await ada.agent.get(`/api/assistants/allow?request=${encodeURIComponent(signed)}`).expect(200);
    expect(shown.body.name).toBe('Official');
  });
});

describe('emails', () => {
  it('tells the owner when an assistant connects, once its app holds its key, never with its name in the subject', async () => {
    const ada = await api.person();
    const first = await connect(ada, { name: 'Claude Code', canPost: false });
    const connected = () => api.mailer.sent.filter((mail) => mail.to === ada.email && mail.subject === 'An AI assistant connected to Builtiz');
    const more = () => api.mailer.sent.filter((mail) => mail.to === ada.email && mail.subject === 'An AI assistant may do more in Builtiz');
    await waitFor(async () => (connected().length === 1 ? true : undefined), 2000);
    expect(connected()[0]!.text).toContain('Name: Claude Code\nConnects through: an app on this computer\n\nIt can see connected accounts, read posts and edit drafts. It cannot schedule or post.');
    expect(connected()[0]!.text).toContain(`${api.config.appUrl}/settings#ai-assistants`);
    expect(connected()[0]!.subject.length).toBeLessThanOrEqual(50);
    // Allowed to post as well: told at Allow, since the row is the setting and the change applies at once.
    const signed = await startSignIn(ada, first.clientId, pkce().challenge, 'offline_access drafts posts');
    await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    await waitFor(async () => (more().length === 1 ? true : undefined), 2000);
    expect(more()[0]!.text).toMatch(/^An AI assistant on your Builtiz account may now do more\.\n\nName: Claude Code\n/);
    expect(more()[0]!.text).toContain('cannot check what you agreed to in chat');
    expect(connected()).toHaveLength(1);
  });

  it('tells the owner again when Allow adds a social account the assistant could not use, and not when nothing is added', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const first = await connect(ada, { canPost: true, socialAccountIds: [] });
    const connected = () => api.mailer.sent.filter((mail) => mail.to === ada.email && mail.subject === 'An AI assistant connected to Builtiz');
    const more = () => api.mailer.sent.filter((mail) => mail.to === ada.email && mail.subject === 'An AI assistant may do more in Builtiz');
    await waitFor(async () => (connected().length === 1 ? true : undefined), 2000);
    // The host asks for the permission screen again (`prompt=consent`), and the person changes their choice there.
    const allowAgain = async (socialAccountIds: string[], canPost = true) => {
      const query = new URLSearchParams({ response_type: 'code', client_id: first.clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 's', scope: 'offline_access drafts posts', resource: TEST_MCP_URL, prompt: 'consent' });
      const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
      const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
      await reviewedConsent(ada, 'allow', { request: signed, canPost, socialAccountIds });
    };
    await allowAgain([bluesky]);
    await waitFor(async () => (more().length === 1 ? true : undefined), 2000);
    // The same choice again, or fewer: nothing more to tell.
    await allowAgain([bluesky]);
    await allowAgain([]);
    // "Drafts only" with an account it did not have: it may not post there, so nothing is wider.
    const linkedin = await socialAccount(ada, 'ada.linkedin');
    await allowAgain([linkedin], false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(more()).toHaveLength(1);
    expect(connected()).toHaveLength(1);
  });

  it('tells nobody of an Allow again whose app had not yet collected its key: it is told when it does', async () => {
    const ada = await api.person();
    const clientId = await register('Codex');
    // "Drafts only" first; the app then asks for more, so the permission screen shows again, and posting is allowed.
    const allow = async (canPost: boolean) => {
      const signed = await startSignIn(ada, clientId, pkce().challenge, canPost ? 'offline_access drafts posts' : 'offline_access drafts');
      await reviewedConsent(ada, 'allow', { request: signed, canPost, socialAccountIds: [] });
    };
    await allow(false);
    await allow(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(api.mailer.sent.filter((mail) => mail.to === ada.email && mail.subject.includes('AI assistant'))).toEqual([]);
  });

  it('keeps the email setting a person changed elsewhere when Allow does not send it', async () => {
    const ada = await api.person();
    const first = await connect(ada, { canPost: true });
    // Turned off in Settings, in another tab, while the permission screen was open with the box as it was read.
    await ada.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    const query = new URLSearchParams({ response_type: 'code', client_id: first.clientId, redirect_uri: REDIRECT, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 's', scope: 'offline_access drafts posts', resource: TEST_MCP_URL, prompt: 'consent' });
    const opened = await ada.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    await reviewedConsent(ada, 'allow', { request: signed, canPost: true, socialAccountIds: [] });
    const me = await ada.agent.get('/api/me').expect(200);
    expect(me.body.assistantPostEmails).toBe(false);
  });

  it('says in the password-changed email that the assistants were disconnected', async () => {
    const ada = await api.person();
    await connect(ada);
    await ada.agent.post('/api/auth/change-password').send({ currentPassword: TEST_PASSWORD, newPassword: 'another long password' }).expect(200);
    const mail = await waitFor(async () => api.mailer.sent.find((sent) => sent.to === ada.email && sent.subject === 'Your Builtiz password changed'), 2000);
    expect(mail.text).toContain('It also disconnected your AI assistant. To use it again, connect Builtiz again from it.');
  });
});

describe('a social account disconnected since', () => {
  it('preserves a hidden selection on a targeted edit and refuses an outdated assistant identity', async () => {
    const ada = await api.person();
    const visible = await socialAccount(ada);
    const hidden = await socialAccount(ada, 'hidden.test');
    await connect(ada, { canPost: true, socialAccountIds: [visible, hidden] });
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, hidden));
    const [listed] = (await ada.agent.get('/api/assistants').expect(200)).body;
    const path = `/api/assistants/${listed.id}/access`;
    const expectedAccess = { canPost: true, socialAccountIds: [visible], address: listed.address, name: listed.name };
    await ada.agent.patch(path).send({ expectedAccess: { ...expectedAccess, address: 'other.test' }, socialAccountIds: [] }).expect(409);
    await ada.agent.patch(path).send({ expectedAccess: { ...expectedAccess, name: 'Previous assistant' }, socialAccountIds: [] }).expect(409);
    const saved = await ada.agent.patch(path).send({ expectedAccess, socialAccountIds: [] }).expect(200);
    expect(saved.body.socialAccountIds).toEqual([]);
    expect(saved.body.disconnectedSocialAccounts).toBe(1);
    await handle.db.update(socialAccounts).set({ status: 'connected' }).where(eq(socialAccounts.id, hidden));
    const [again] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(again.socialAccountIds).toEqual([hidden]);
  });

  it('is not listed as one the assistant may post to, and the list can be sent back as it is', async () => {
    const ada = await api.person();
    const bluesky = await socialAccount(ada);
    const linkedin = await socialAccount(ada, 'ada.linkedin');
    await connect(ada, { socialAccountIds: [bluesky, linkedin] });
    await handle.db.update(socialAccounts).set({ status: 'disconnected' }).where(eq(socialAccounts.id, linkedin));
    const [listed] = (await ada.agent.get('/api/assistants').expect(200)).body;
    expect(listed.socialAccountIds).toEqual([bluesky]);
    const { name, address, canPost, socialAccountIds } = listed;
    await ada.agent.patch(`/api/assistants/${listed.id}/access`).send({ expectedAccess: { name, address, canPost, socialAccountIds }, socialAccountIds }).expect(200);
  });
});

describe('the public signing keys', () => {
  it('are open to an assistant\'s server, with no cookie', async () => {
    const keys = await server().get('/api/auth/jwks').expect(200);
    expect(Array.isArray(keys.body.keys)).toBe(true);
    expect(JSON.stringify(keys.body)).not.toContain('"d"');
  });
});

describe('spent tokens', () => {
  it('are deleted a day after their end or their revocation; live ones stay', async () => {
    const ada = await api.person();
    await connect(ada);
    const [live] = await handle.db.select().from(authOauthRefreshTokens);
    await handle.pool.query(`insert into auth_oauth_refresh_tokens (token_hash, client_id, user_id, scopes, revoked_at) select 'old-revoked', client_id, user_id, scopes, now() - interval '2 days' from auth_oauth_refresh_tokens where id = $1`, [live!.id]);
    await handle.pool.query(`insert into auth_oauth_refresh_tokens (token_hash, client_id, user_id, scopes, expires_at) select 'old-ended', client_id, user_id, scopes, now() - interval '2 days' from auth_oauth_refresh_tokens where id = $1`, [live!.id]);
    expect(await forgetSpentTokens(handle.db)).toBe(2);
    expect((await handle.db.select().from(authOauthRefreshTokens)).map((token) => token.id)).toEqual([live!.id]);
  });
});

describe('apps nobody allowed', () => {
  it('are deleted after a day; an allowed one is kept', async () => {
    const ada = await api.person();
    const kept = await connect(ada);
    const stray = await register('Nobody');
    await handle.db.execute(sql`update ${authOauthClients} set created_at = now() - interval '25 hours'`);
    expect(await forgetUnallowedClients(handle.db)).toBe(1);
    const left = await handle.db.select({ clientId: authOauthClients.clientId }).from(authOauthClients);
    expect(left.map((c) => c.clientId)).toEqual([kept.clientId]);
    expect(stray).not.toBe(kept.clientId);
  });
});
