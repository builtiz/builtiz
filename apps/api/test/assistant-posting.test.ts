import { createHash, randomBytes } from 'node:crypto';
import { ASSISTANT_POSTS_PER_DAY } from '@builtiz/contracts';
import { accounts, assistantActions, assistantSocialAccounts, assistants, authOauthClients, drafts, inTransaction, posts, publishAttempts, socialAccounts, undoLinks, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelMany } from '../src/approvals.js';
import { assistantPostsToday, forgetEndedUndoLinks, forgetOldAssistantActions, hashToken, requestHash, scheduleForAssistant, undoEmail, UNDO_EMAIL_WAIT_MS } from '../src/assistant-posting.js';
import { settlePlanPosts } from '../src/billing/billing-job.js';
import { readBilling } from '../src/billing/plans.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, reviewedConsent, testApp, testDatabaseUrl, TEST_MCP_URL, TEST_TOKEN_KEYS, waitFor, type TestApp, type TestPerson } from './helpers.js';

/**
 * An AI assistant schedules, posts and unschedules after the person's yes in the chat (docs/architecture.md, "AI
 * assistants"), called as an assistant's server calls them. Real Postgres; races are real races.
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
  api = await testApp(handle, queue, { mcpLimits: { assistantPerMinute: 200, freePerMinute: 200 } });
});
afterEach(async () => {
  await api?.close();
});
afterAll(async () => {
  await queue.stop();
  await handle.pool.end();
});

const REDIRECT = 'http://127.0.0.1:33418/callback';
const server = () => request(api.app.getHttpServer());

async function socialAccount(person: TestPerson, handleName = 'ada.test', network: 'bluesky' | 'mastodon' | 'x' = 'bluesky'): Promise<string> {
  const [row] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network, networkAccountId: `id:${handleName}`, handle: handleName }).returning();
  return row!.id;
}

/** Registers an app, allows it on the permission screen and exchanges the code, as an assistant's server does. */
async function connect(person: TestPerson, options: { canPost?: boolean; socialAccountIds?: string[]; name?: string; assistantPostEmails?: boolean } = {}) {
  const registered = await server()
    .post('/api/auth/oauth2/register')
    .send({ client_name: options.name ?? 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
    .expect(201);
  const clientId = registered.body.client_id as string;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
  const opened = await person.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
  const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
  const allowed = await reviewedConsent(person, 'allow', { request: signed, canPost: options.canPost ?? true, socialAccountIds: options.socialAccountIds ?? [], ...(options.assistantPostEmails !== undefined ? { assistantPostEmails: options.assistantPostEmails } : {}) });
  const code = new URL(allowed.body.url as string).searchParams.get('code')!;
  const tokens = await server()
    .post('/api/auth/oauth2/token')
    .type('form')
    .send({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId, resource: TEST_MCP_URL })
    .expect(200);
  const [row] = await handle.db.select({ id: assistants.id }).from(assistants).where(eq(assistants.clientId, clientId));
  return { token: tokens.body.access_token as string, id: row!.id };
}

let nextId = 10;

async function rpc(token: string, method: string, params: object = {}): Promise<{ status: number; message: Record<string, any>; headers: Record<string, string> }> {
  const answer = await server()
    .post('/mcp')
    .set('accept', 'application/json, text/event-stream')
    .set('content-type', 'application/json')
    .set('authorization', `Bearer ${token}`)
    .send({ jsonrpc: '2.0', id: nextId++, method, params });
  const text = answer.text ?? '';
  const data = text.split('\n').find((line) => line.startsWith('data: '));
  const message = data ? JSON.parse(data.slice(6)) : text ? JSON.parse(text) : {};
  return { status: answer.status, message, headers: answer.headers as Record<string, string> };
}

async function tool(token: string, name: string, args: object = {}) {
  const { status, message } = await rpc(token, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = message.result as { content: Array<{ text: string }>; structuredContent?: Record<string, any>; isError?: boolean };
  // The sentence; the data after it is `data`.
  return { text: result.content[0]!.text.split('\n\n')[0]!, data: result.structuredContent ?? {}, isError: result.isError === true };
}

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

/** A person with one social account and Claude allowed to post there, and a draft for it. */
async function ready(options: { canPost?: boolean } = {}) {
  const person = await api.person();
  const social = await socialAccount(person);
  const claude = await connect(person, { socialAccountIds: [social], ...(options.canPost !== undefined ? { canPost: options.canPost } : {}) });
  const draft = await newDraft(claude.token, [social]);
  return { person, social, claude, draft };
}

async function newDraft(token: string, socialAccountIds: string[], text = 'We shipped dark mode.') {
  const made = await tool(token, 'create_draft', { text, socialAccountIds });
  expect(made.isError, made.text).toBe(false);
  const { id, revision } = made.data.draft as { id: string; revision: number };
  return { id, revision, reviewed: { draftId: id, revision, socialAccountIds } };
}

/** Waits until another connection is waiting on a lock: the call under test has reached it, so a race is real. */
async function untilWaitingOnALock(): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const { rows } = await handle.pool.query(`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`);
    if (rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('No connection waited on a lock.');
}

const livePosts = (draftId: string) => handle.db.select().from(posts).where(and(eq(posts.draftId, draftId), sql`${posts.status} <> 'canceled'`));

describe('the tool list', () => {
  it('lists the three posting tools with titles; all are marked destructive; none says it is safe to repeat', async () => {
    const { claude } = await ready();
    const { message } = await rpc(claude.token, 'tools/list');
    const tools = message.result.tools as Array<{ name: string; title?: string; description?: string; annotations?: Record<string, unknown> }>;
    const byName = new Map(tools.map((one) => [one.name, one]));
    for (const name of ['schedule_post', 'post_now', 'unschedule_post']) {
      expect(byName.get(name)?.title, name).toBeTruthy();
      expect(byName.get(name)?.annotations?.idempotentHint, name).toBeUndefined();
      expect(byName.get(name)?.annotations?.readOnlyHint, name).toBe(false);
      expect(byName.get(name)?.annotations?.destructiveHint, name).toBe(true);
    }
    // The host must ask. The API receives the post details, never evidence of a chat reply.
    for (const name of ['schedule_post', 'post_now', 'unschedule_post', 'undo_delivery']) {
      expect(byName.get(name)?.description).toContain('explicit confirmation in chat');
    }
  });
});

describe('schedule_post', () => {
  it('requires signed-in review for X, including all destinations in a mixed request', async () => {
    await api.close();
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, X_POSTING_CLIENT_ID: 'test', X_POSTING_CLIENT_SECRET: 'test', X_POST_CAPS: 'on' });
    api = await testApp(handle, queue, { networks });
    const person = await api.person();
    const x = await socialAccount(person, 'private-x-profile', 'x');
    const sky = await socialAccount(person);
    const claude = await connect(person, { socialAccountIds: [x, sky] });
    const draft = await newDraft(claude.token, [x, sky], 'New release');
    const publishAt = inHours(3);
    const args = { ...draft.reviewed, publishAt };
    for (const [name, request] of [
      ['schedule_post', args],
      ['post_now', draft.reviewed],
      ['schedule_post', { ...args, socialAccountIds: [x] }],
      ['post_now', { ...draft.reviewed, socialAccountIds: [x] }],
    ] as const) {
      const refusal = await tool(claude.token, name, request);
      expect(refusal.isError, refusal.text).toBe(true);
      expect(refusal.text).toContain('Review the exact X account, post and time in Builtiz');
      expect(refusal.text).toContain(`/drafts/${draft.id}`);
      expect(JSON.stringify(refusal)).not.toContain('private-x-profile');
      expect(await livePosts(draft.id)).toHaveLength(0);
    }

    const reviewInput = { ...args, assistant: claude.id, mode: 'schedule' };
    const review = await person.agent.post('/api/assistants/review').send(reviewInput).expect(200);
    expect(review.body).toMatchObject({ ready: true, confirmation: expect.any(String) });
    expect(review.body.destinations).toMatchObject([
      { socialAccountId: x, handle: 'private-x-profile', text: 'New release' },
      { socialAccountId: sky, handle: 'ada.test', text: 'New release' },
    ]);
    const confirmed = await person.agent.post('/api/assistants/confirm-review').send({ ...reviewInput, snapshot: review.body.confirmation }).expect(200);
    expect(confirmed.body.sentence).toContain('Scheduled');
    const written = await livePosts(draft.id);
    expect(written).toHaveLength(2);
    expect(written.map(post => post.socialAccountId).sort()).toEqual([x, sky].sort());

    // Historical schedule receipts may contain a provider handle from before X required browser review.
    await handle.db.update(assistantActions).set({ answer: sql`jsonb_set(${assistantActions.answer}, '{sentence}', to_jsonb('Scheduled for @private-x-profile'::text))` })
      .where(eq(assistantActions.tool, 'schedule_post'));
    const repeated = await tool(claude.token, 'schedule_post', args);
    expect(repeated.text).toContain('Builtiz received this request.');
    expect(JSON.stringify(repeated)).not.toContain('private-x-profile');
    expect(await livePosts(draft.id)).toHaveLength(2);

    const cancel = await tool(claude.token, 'unschedule_post', { id: written.find(post => post.socialAccountId === x)!.id });
    expect(cancel.isError, cancel.text).toBe(false);
    expect(cancel.text).toContain('Unscheduled the post on X account');
    expect(JSON.stringify(cancel)).not.toContain('private-x-profile');
    expect(await livePosts(draft.id)).toHaveLength(1);
    const retry = await tool(claude.token, 'schedule_post', args);
    expect(retry.isError).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(1);
  });

  it('schedules on an allowed social account, marks the post as Claude\'s, and records it', async () => {
    const { person, claude, draft } = await ready();
    const at = inHours(3);
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: at });
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toMatch(/^Scheduled for .+ \(universal time\) on @ada\.test on Bluesky\. The person can unschedule it in Builtiz until then\.$/);
    const written = await livePosts(draft.id);
    expect(written).toHaveLength(1);
    expect(written[0]!.assistantId).toBe(claude.id);
    expect(written[0]!.publishAt.toISOString()).toBe(new Date(at).toISOString());
    const actions = await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'));
    expect(actions.map((one) => one.outcome)).toEqual(['scheduled']);
    // The person sees who scheduled it, in the lists and the open post.
    const list = await person.agent.get('/api/posts?view=scheduled').expect(200);
    expect(list.body.posts[0].scheduledBy).toBe('Claude');
    const one = await person.agent.get(`/api/posts/${written[0]!.id}`).expect(200);
    expect(one.body.scheduledBy).toBe('Claude');
  });

  it('a post Builtiz paused after a restore is the person\'s to settle: schedule_post and post_now are refused, and it stays paused', async () => {
    const { claude, draft } = await ready();
    await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    // The settle step of a restore paused it (restore-settle.ts).
    await handle.db.update(posts).set({ status: 'on_hold', problem: 'posting_paused', restoredAt: sql`now()` }).where(eq(posts.draftId, draft.id));
    const [paused] = await livePosts(draft.id);
    for (const [name, args] of [['schedule_post', { publishAt: inHours(5) }], ['post_now', {}]] as const) {
      const again = await tool(claude.token, name, { ...draft.reviewed, ...args });
      expect(again.isError, again.text).toBe(true);
      expect(again.text).toMatch(/^Builtiz paused this post after it went back to a copy of its data\. Nothing was (scheduled|posted)\. The person can post it as planned or change it in Builtiz: /);
    }
    const now = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    expect(now).toHaveLength(1);
    expect(now[0]).toMatchObject({ id: paused!.id, status: 'on_hold', problem: 'posting_paused' });
  });

  it("is refused on TikTok, whose declaration only the Schedule dialog in Builtiz shows; nothing is scheduled (review, 14 Dec)", async () => {
    const person = await api.person();
    const [tiktok] = await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'tiktok', networkAccountId: `tt:${person.accountId}`, handle: 'maya' }).returning();
    const claude = await connect(person, { socialAccountIds: [tiktok!.id] });
    const draft = await newDraft(claude.token, [tiktok!.id]);
    const answer = await tool(claude.token, 'schedule_post', { draftId: draft.id, revision: draft.revision, publishAt: inHours(2), socialAccountIds: [tiktok!.id] });
    expect(answer.isError).toBe(true);
    // Said before any write, in the assistant's own terms (T9); posts.ts refuses it again inside the transaction.
    expect(answer.text).toContain('Only the person can schedule a TikTok post, in Builtiz, where TikTok asks them to agree to its terms. Nothing was scheduled.');
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('a post the person schedules says nobody scheduled it', async () => {
    const person = await api.person();
    const social = await socialAccount(person);
    const made = await person.agent.post('/api/drafts').send({ text: 'By hand.' }).expect(201);
    await person.agent.post(`/api/drafts/${made.body.id}/schedule`).send({ revision: made.body.revision, publishAt: inHours(2), socialAccountIds: [social] }).expect(201);
    const list = await person.agent.get('/api/posts?view=scheduled').expect(200);
    expect(list.body.posts[0].scheduledBy).toBeNull();
  });

  it('the same call twice makes one post and answers the same', async () => {
    const { claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const [first, second] = await Promise.all([tool(claude.token, 'schedule_post', args), tool(claude.token, 'schedule_post', args)]);
    expect(first.isError).toBe(false);
    expect(second).toEqual(first);
    expect(await livePosts(draft.id)).toHaveLength(1);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.outcome, 'scheduled'))).toHaveLength(1);
  });

  it('post_now after schedule_post on the same draft is refused in words, and sends no email', async () => {
    const { person, claude, draft } = await ready();
    await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    const now = await tool(claude.token, 'post_now', draft.reviewed);
    expect(now.isError).toBe(true);
    expect(now.text).toMatch(/^This draft is already scheduled for .+ on @ada\.test on Bluesky\. Nothing else was posted\./);
    expect(await livePosts(draft.id)).toHaveLength(1);
    expect(api.mailer.sent.filter((mail) => mail.to === person.email && mail.subject.includes('will post'))).toHaveLength(0);
  });

  it('two assistants scheduling one draft at once make one post', async () => {
    const person = await api.person();
    const social = await socialAccount(person);
    const claude = await connect(person, { socialAccountIds: [social] });
    const codex = await connect(person, { socialAccountIds: [social], name: 'Codex' });
    const draft = await newDraft(claude.token, [social]);
    const results = await Promise.all([
      tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) }),
      tool(codex.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(4) }),
    ]);
    expect(results.filter((one) => !one.isError)).toHaveLength(1);
    expect(results.find((one) => one.isError)?.text).toMatch(/^This draft is already scheduled for/);
    expect(await livePosts(draft.id)).toHaveLength(1);
    expect(await assistantPostsToday(handle.db, person.accountId)).toBe(1);
  });

  it('refuses a social account the person did not allow, naming it, and writes nothing', async () => {
    const person = await api.person();
    const allowed = await socialAccount(person, 'ada.test');
    const other = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [allowed] });
    const draft = await newDraft(claude.token, [allowed, other]);
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError).toBe(true);
    expect(done.text).toContain('Claude may not post to @ada on Mastodon. Nothing was scheduled.');
    expect(done.text).toContain(`${api.config.appUrl}/settings?assistant=${claude.id}&account=${other}#ai-assistants`);
    expect(done.text).not.toContain(allowed);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('refuses another account\'s social account as not connected, without naming it', async () => {
    const { claude, draft } = await ready();
    const stranger = await api.person();
    const theirs = await socialAccount(stranger, 'someone.else');
    const done = await tool(claude.token, 'schedule_post', { draftId: draft.id, revision: draft.revision, publishAt: inHours(3), socialAccountIds: [theirs] });
    expect(done.isError).toBe(true);
    expect(done.text).toBe('That social account is not connected. Nothing was scheduled. Read them with list_social_accounts.');
  });

  it.each(['schedule_post', 'post_now'])('%s requires the reviewed accounts even when the draft gains a permitted account', async (name) => {
    const person = await api.person();
    const first = await socialAccount(person);
    const second = await socialAccount(person, 'second.test');
    const claude = await connect(person, { socialAccountIds: [first, second] });
    const draft = await newDraft(claude.token, [first]);
    const { data } = await tool(claude.token, 'get_draft', { id: draft.id });
    expect(data.draft.socialAccountIds).toEqual([first]);
    // The person changes destinations in Builtiz without changing the revision the assistant showed them.
    await person.agent.put(`/api/drafts/${draft.id}/social-accounts`).send({ socialAccountIds: [first, second] }).expect(200);
    const changed = await tool(claude.token, 'get_draft', { id: draft.id });
    expect(changed.data.draft.revision).toBe(data.draft.revision);
    expect(changed.data.draft.socialAccountIds.sort()).toEqual([first, second].sort());
    const args = { draftId: draft.id, revision: data.draft.revision, ...(name === 'schedule_post' ? { publishAt: inHours(3) } : {}) };
    for (const missing of [{}, { socialAccountIds: [] }]) {
      const refused = await tool(claude.token, name, { ...args, ...missing });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain('socialAccountIds');
    }
    expect(await livePosts(draft.id)).toHaveLength(0);
    expect(await assistantPostsToday(handle.db, person.accountId)).toBe(0);
    const approved = { ...args, socialAccountIds: data.draft.socialAccountIds };
    const done = await tool(claude.token, name, approved);
    expect(done.isError, done.text).toBe(false);
    expect(await tool(claude.token, name, approved)).toEqual(done);
    expect((await livePosts(draft.id)).map((post) => post.socialAccountId)).toEqual([first]);
  });

  it('an empty draft audience never defaults to the only connected account', async () => {
    const person = await api.person();
    const social = await socialAccount(person);
    const claude = await connect(person, { socialAccountIds: [social] });
    const draft = await newDraft(claude.token, []);
    const args = { draftId: draft.id, revision: draft.revision };
    expect((await tool(claude.token, 'schedule_post', { ...args, publishAt: inHours(3) })).isError).toBe(true);
    expect((await tool(claude.token, 'post_now', args)).isError).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('"Drafts only" is answered in words', async () => {
    const { claude, draft, social } = await ready({ canPost: false });
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError).toBe(true);
    expect(done.text).toContain(`Claude can only write drafts. Nothing was scheduled. The person can schedule the draft in Builtiz: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(done.text).toContain(`${api.config.appUrl}/settings?assistant=${claude.id}&account=${social}#ai-assistants`);
    const unschedule = await tool(claude.token, 'unschedule_post', { id: draft.id });
    expect(unschedule.text).toMatch(/^Claude can only write drafts, so it can't unschedule posts\. Nothing was changed\./);
  });

  it('does not build permission links from unverified destinations in a drafts-only request', async () => {
    const { claude, draft, social } = await ready({ canPost: false });
    const foreign = await socialAccount(await api.person(), 'someone.else');
    const blocked = await tool(claude.token, 'post_now', { ...draft.reviewed, socialAccountIds: [social, foreign] });
    expect(blocked.isError).toBe(true);
    expect(blocked.text).not.toContain('settings?');
    expect(blocked.text).not.toContain(foreign);
    expect(blocked.text).not.toContain('someone.else');
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('offers no draft or permission links for unavailable drafts even with an owned account', async () => {
    const { claude, draft } = await ready({ canPost: false });
    const other = await api.person();
    const [foreign] = await handle.db.insert(drafts).values({ accountId: other.accountId }).returning();
    await handle.db.update(drafts).set({ deletedAt: new Date() }).where(eq(drafts.id, draft.id));
    for (const draftId of [foreign!.id, draft.id]) {
      const result = await tool(claude.token, 'post_now', { ...draft.reviewed, draftId });
      expect(result.isError).toBe(true);
      expect(result.text).toContain('list_drafts');
      expect(result.text).not.toContain(api.config.appUrl);
      expect(result.text).not.toContain(draftId);
      expect(await livePosts(draftId)).toHaveLength(0);
    }
  });

  it('links to the pending post before access settings for drafts-only unscheduling', async () => {
    const { person, social, claude, draft } = await ready({ canPost: false });
    await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inHours(3), socialAccountIds: [social] }).expect(201);
    const [pending] = await livePosts(draft.id);
    const result = await tool(claude.token, 'unschedule_post', { id: pending!.id });
    expect(result.isError).toBe(true);
    expect(result.text).toContain(`${api.config.appUrl}/drafts/${draft.id}`);
    expect(result.text).toContain(`${api.config.appUrl}/settings?assistant=${claude.id}&account=${social}#ai-assistants`);
    expect((await livePosts(draft.id))[0]?.status).toBe('scheduled');
    const stranger = await connect(await api.person(), { canPost: false });
    const hidden = await tool(stranger.token, 'unschedule_post', { id: pending!.id });
    expect(hidden.text).not.toContain(social);
    expect(hidden.text).not.toContain(draft.id);
    expect(hidden.text).not.toContain('settings?');
  });

  it('allowed to post in Settings after connecting with "Drafts only": the host is asked for the person\'s yes (step-up)', async () => {
    const { person, social, claude, draft } = await ready({ canPost: false });
    const listed = await person.agent.get('/api/assistants').expect(200);
    const { name, address, canPost, socialAccountIds } = listed.body.find((assistant: { id: string }) => assistant.id === claude.id);
    await person.agent.patch(`/api/assistants/${claude.id}/access`).send({
      expectedAccess: { name, address, canPost, socialAccountIds }, canPost: true, socialAccountIds: [social],
    }).expect(200);
    const answer = await rpc(claude.token, 'tools/call', { name: 'schedule_post', arguments: { ...draft.reviewed, publishAt: inHours(3) } });
    expect(answer.status).toBe(403);
    expect(answer.headers['www-authenticate']).toContain('error="insufficient_scope"');
    expect(answer.headers['www-authenticate']).toContain('scope="drafts posts"');
    // Reading still works with the token it has.
    expect((await tool(claude.token, 'list_drafts')).isError).toBe(false);
  });

  it('a post due within the hour emails the person an Undo; one due later does not', async () => {
    const { person, claude, draft } = await ready();
    const at = new Date(Date.now() + 10 * 60_000).toISOString();
    const soon = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: at });
    expect(soon.isError, soon.text).toBe(false);
    expect(soon.text).toMatch(/^Scheduled for .+ on @ada\.test on Bluesky\. Builtiz is emailing the person a link to undo it\. The person can also unschedule it in Builtiz until then\.$/);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject === 'An AI assistant will post for you soon');
    expect(mail?.text).toMatch(/^An AI assistant asked Builtiz to schedule this\. Nothing is posted yet\. Builtiz will post it at /);
    expect(mail!.text).not.toContain('5 minutes');
    expect(mail!.subject).not.toMatch(/minute/);
    // The same call again within 10 minutes sends no second email.
    const mailsBefore = api.mailer.sent.length;
    expect(await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: at })).toEqual(soon);
    expect(api.mailer.sent.length).toBe(mailsBefore);
    const [, id, token] = mail!.text.match(/\/undo\/(\S+)#(\S+)/)!;
    // The link ends an hour after the post's time.
    const [link] = await handle.db.select().from(undoLinks).where(eq(undoLinks.id, id!));
    expect(link!.expiresAt.getTime()).toBe(new Date(at).getTime() + 60 * 60_000);
    const undone = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(undone.body).toEqual({ outcome: 'undone', moved: 1, kept: 0, checking: 0 });

    const sentBefore = api.mailer.sent.length;
    const later = await newDraft(claude.token, [(await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, person.accountId)))[0]!.id], 'Later.');
    const done = await tool(claude.token, 'schedule_post', { ...later.reviewed, publishAt: inHours(3) });
    expect(done.text).toMatch(/The person can unschedule it in Builtiz until then\.$/);
    expect(api.mailer.sent.length).toBe(sentBefore);
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, later.id))).toHaveLength(0);
  });

  it('the hour is the edge: 59 minutes away emails, 61 does not', async () => {
    const { person, claude } = await ready();
    const social = (await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, person.accountId)))[0]!.id;
    const near = await newDraft(claude.token, [social], 'Near.');
    const far = await newDraft(claude.token, [social], 'Far.');
    await tool(claude.token, 'schedule_post', { ...near.reviewed, publishAt: new Date(Date.now() + 59 * 60_000).toISOString() });
    await tool(claude.token, 'schedule_post', { ...far.reviewed, publishAt: new Date(Date.now() + 61 * 60_000).toISOString() });
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, near.id))).toHaveLength(1);
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, far.id))).toHaveLength(0);
  });

  it('a time less than 5 minutes away is refused, pointing to post_now', async () => {
    const { claude, draft } = await ready();
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: new Date(Date.now() + 3 * 60_000).toISOString() });
    expect(done.isError).toBe(true);
    expect(done.text).toMatch(/^That time is less than 5 minutes away\. Nothing was scheduled\. Send a later `publishAt`, or use post_now\./);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('a draft changed after the assistant read it is refused', async () => {
    const { claude, draft } = await ready();
    await tool(claude.token, 'update_draft', { id: draft.id, revision: draft.revision, text: 'Newer words.' });
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError).toBe(true);
    expect(done.text).toMatch(/^This draft changed after you read it\. Nothing was scheduled\./);
  });

  it('a social account that needs reconnecting takes the post on hold, and the answer says so', async () => {
    const { social, claude, draft } = await ready();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, social));
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toBe(`Nothing is scheduled to post yet. The post for @ada.test on Bluesky is on hold, because Bluesky needs reconnecting. It posts at its time only if the person reconnects it first: ${api.config.appUrl}/social-accounts?access=${social}`);
    const [held] = await livePosts(draft.id);
    expect(held!.status).toBe('on_hold');
    const action = { kind: 'social', link: `${api.config.appUrl}/social-accounts?access=${social}` };
    const single = await tool(claude.token, 'get_post', { id: held!.id });
    const page = await tool(claude.token, 'list_posts', { view: 'scheduled' });
    const saved = await tool(claude.token, 'get_draft', { id: draft.id });
    for (const post of [single.data.post, page.data.posts[0], saved.data.draft.posts[0]]) {
      expect(post).toMatchObject({ id: held!.id, problem: 'needs_reconnecting', accessActions: [action] });
    }
    await handle.db.update(posts).set({ problem: 'needs_plan' }).where(eq(posts.id, held!.id));
    expect((await tool(claude.token, 'get_post', { id: held!.id })).data.post).not.toHaveProperty('accessActions');
  });
});

describe('the daily limit', () => {
  async function fill(person: TestPerson, assistantId: string, n: number, at = sql`now()`) {
    for (let i = 0; i < n; i += 1) {
      await handle.db.insert(assistantActions).values({ accountId: person.accountId, assistantId, tool: 'schedule_post', requestHash: `fill-${i}-${Math.random()}`, outcome: 'scheduled', answer: {}, createdAt: at as never });
    }
  }

  it('counts a post that waits on hold for a reconnect, as it counts any other (Register, 9 Dec, 20)', async () => {
    const { person, social, claude, draft } = await ready();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, social));
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError, done.text).toBe(false);
    expect((await livePosts(draft.id))[0]!.status).toBe('on_hold');
    expect(await assistantPostsToday(handle.db, person.accountId)).toBe(1);
  });

  it(`refuses request ${ASSISTANT_POSTS_PER_DAY + 1} of the day, across all assistants`, async () => {
    const { person, claude, draft } = await ready();
    await fill(person, claude.id, ASSISTANT_POSTS_PER_DAY);
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(done.isError).toBe(true);
    expect(done.text).toBe(`The person's AI assistants have used all 10 scheduling or posting requests today. Nothing was scheduled. The limit resets tomorrow. The person can schedule it in Builtiz: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(await livePosts(draft.id)).toHaveLength(0);
    // The person's own Schedule is never limited.
    await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inHours(3), socialAccountIds: [(await handle.db.select().from(socialAccounts))[0]!.id] }).expect(201);
  });

  it('two assistants making the 10th request at the same moment, on two drafts: one is scheduled, one refused', async () => {
    const person = await api.person();
    const social = await socialAccount(person);
    const claude = await connect(person, { socialAccountIds: [social] });
    const codex = await connect(person, { socialAccountIds: [social], name: 'Codex' });
    const one = await newDraft(claude.token, [social], 'One.');
    const two = await newDraft(codex.token, [social], 'Two.');
    await fill(person, claude.id, ASSISTANT_POSTS_PER_DAY - 1);
    const results = await Promise.all([
      tool(claude.token, 'schedule_post', { ...one.reviewed, publishAt: inHours(3) }),
      tool(codex.token, 'post_now', two.reviewed),
    ]);
    expect(results.filter((result) => !result.isError)).toHaveLength(1);
    expect(results.find((result) => result.isError)?.text).toMatch(/^The person's AI assistants have used all 10 scheduling or posting requests today/);
    expect(await assistantPostsToday(handle.db, person.accountId)).toBe(ASSISTANT_POSTS_PER_DAY);
    const written = await handle.db.select().from(posts).where(eq(posts.accountId, person.accountId));
    expect(written).toHaveLength(1);
  });

  it('one request creating posts to two social accounts counts as 1', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'ada.test');
    const b = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const done = await tool(claude.token, 'schedule_post', args);
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toContain('on @ada.test on Bluesky and @ada on Mastodon.');
    expect(await tool(claude.token, 'schedule_post', { ...args, socialAccountIds: [b.toUpperCase(), a, b] })).toEqual(done);
    expect(await livePosts(draft.id)).toHaveLength(2);
    expect(await assistantPostsToday(handle.db, person.accountId)).toBe(1);
    const settings = await person.agent.get('/api/assistants').expect(200);
    expect(settings.body[0].postsToday).toBe(1);
  });

  describe('the day is the account\'s own, by a fixed now', () => {
    async function at(zone: string | null, records: string[], now: string) {
      const person = await api.person();
      const social = await socialAccount(person);
      const claude = await connect(person, { socialAccountIds: [social] });
      await handle.db.update(accounts).set({ timeZone: zone }).where(eq(accounts.id, person.accountId));
      for (const moment of records) await fill(person, claude.id, 1, sql`${moment}::timestamptz`);
      return assistantPostsToday(handle.db, person.accountId, new Date(now));
    }

    it('a post at 23:59:59 yesterday does not count; one at 00:00:00 today does (Los Angeles)', async () => {
      // 8 Dec 2026, Los Angeles is UTC-8: its midnight is 08:00 UTC.
      expect(await at('America/Los_Angeles', ['2026-12-08T07:59:59.999Z', '2026-12-08T08:00:00.000Z'], '2026-12-08T12:00:00Z')).toBe(1);
      // Half a second before that midnight, the post at 23:59:59 counts; at midnight a new day starts at 0.
      expect(await at('America/Los_Angeles', ['2026-12-08T07:59:59.000Z'], '2026-12-08T07:59:59.500Z')).toBe(1);
      expect(await at('America/Los_Angeles', ['2026-12-08T07:59:59.000Z'], '2026-12-08T08:00:00.000Z')).toBe(0);
    });

    it('with no time zone yet, the day is UTC\'s', async () => {
      expect(await at(null, ['2026-12-07T23:59:59Z', '2026-12-08T00:00:00Z'], '2026-12-08T10:00:00Z')).toBe(1);
    });

    it('on the day the clocks go forward (23 hours) and back (25 hours)', async () => {
      // 8 Mar 2026: Los Angeles midnight is 08:00 UTC (still PST); the day ends at 07:00 UTC on 9 Mar (PDT).
      expect(await at('America/Los_Angeles', ['2026-03-08T08:00:00Z', '2026-03-09T06:59:59Z'], '2026-03-09T06:59:59.500Z')).toBe(2);
      expect(await at('America/Los_Angeles', ['2026-03-08T08:00:00Z'], '2026-03-09T07:00:00Z')).toBe(0);
      // 1 Nov 2026: midnight is 07:00 UTC (PDT); the day ends at 08:00 UTC on 2 Nov (PST).
      expect(await at('America/Los_Angeles', ['2026-11-01T07:00:00Z', '2026-11-02T07:59:59Z'], '2026-11-02T07:59:59.500Z')).toBe(2);
      expect(await at('America/Los_Angeles', ['2026-11-01T07:00:00Z'], '2026-11-02T08:00:00Z')).toBe(0);
    });

    it('a zone east of UTC: Kolkata\'s midnight is 18:30 UTC the day before', async () => {
      expect(await at('Asia/Kolkata', ['2026-12-07T18:29:59Z', '2026-12-07T18:30:00Z'], '2026-12-08T03:00:00Z')).toBe(1);
    });
  });
});

describe('post_now', () => {
  it('scopes a post-now refusal when Mastodon cannot confirm an earlier delivery', async () => {
    const person = await api.person();
    const mastodon = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [mastodon] });
    const draft = await newDraft(claude.token, [mastodon]);
    await person.agent.post(`/api/drafts/${draft.id}/schedule`).send({ revision: draft.revision, publishAt: inHours(2), socialAccountIds: [mastodon] }).expect(201);
    const [post] = await livePosts(draft.id);
    await handle.db.update(posts).set({ status: 'failed', problem: 'not_found_after_check', postKey: 'sent-once' }).where(eq(posts.id, post!.id));
    const first = await tool(claude.token, 'post_now', draft.reviewed);
    expect(first.isError).toBe(true);
    expect.soft(first.text).toContain("Builtiz couldn't check whether the post that failed is on Mastodon. Nothing new was posted.");
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'unconfirmed', problem: 'unclear' }]);

    const second = await tool(claude.token, 'post_now', draft.reviewed);
    expect(second.isError).toBe(true);
    expect(second.text).toContain("Builtiz couldn't confirm an earlier post on Mastodon. Nothing new was posted. Ask the person to look on Mastodon, then say in Builtiz whether the post is there:");
    expect(second.text).not.toContain('still checking');
    expect(second.text).not.toContain('already scheduled');
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'unconfirmed' }]);
  });

  it.each(['publishing', 'unconfirmed', 'posted'] as const)('describes an earlier %s post without denying the delivery', async (status) => {
    const { claude, draft } = await ready();
    const first = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(first.isError, first.text).toBe(false);
    await handle.db.update(posts).set({ status }).where(eq(posts.draftId, draft.id));
    const answer = await tool(claude.token, 'post_now', draft.reviewed);
    expect(answer.isError).toBe(true);
    const messages = {
      publishing: 'Builtiz is already posting this draft.',
      unconfirmed: 'Builtiz is still checking whether an earlier post went out.',
      posted: 'This draft was already posted',
    };
    expect(answer.text).toContain(messages[status]);
    expect(answer.text).toContain('Nothing new was posted.');
    expect(await livePosts(draft.id)).toMatchObject([{ status }]);
  });

  it.each(['scheduled', 'posted'] as const)('checks the current post after a partial cancellation leaves another destination %s', async (status) => {
    const person = await api.person();
    const a = await socialAccount(person, 'first.test');
    const b = await socialAccount(person, 'second.test');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    const first = await tool(claude.token, 'post_now', draft.reviewed);
    expect(first.isError, first.text).toBe(false);
    const scheduled = await livePosts(draft.id);
    const kept = scheduled.find((post) => post.socialAccountId === a)!;
    const canceled = scheduled.find((post) => post.socialAccountId === b)!;
    await person.agent.post(`/api/posts/${canceled.id}/cancel`).set('x-builtiz-client', 'web').expect(200);
    if (status === 'posted') await handle.db.update(posts).set({ status }).where(eq(posts.id, kept.id));
    const repeat = await tool(claude.token, 'post_now', draft.reviewed);
    expect(repeat.isError).toBe(true);
    expect(repeat.text).toContain('Check the post in Builtiz');
    expect(await livePosts(draft.id)).toMatchObject([{ id: kept.id, status }]);
  });

  it('a retry with explicit accounts cannot reverse a cancellation from an older client', async () => {
    const { person, claude, draft } = await ready();
    expect((await tool(claude.token, 'post_now', draft.reviewed)).isError).toBe(false);
    const [post] = await livePosts(draft.id);
    // Before the upgrade a host could omit the list. Recreate that action's stored fingerprint.
    const old = requestHash('post_now', { draftId: draft.id, revision: draft.revision });
    await handle.db.update(assistantActions).set({ requestHash: old }).where(eq(assistantActions.tool, 'post_now'));
    await cancelMany(handle.db, person.accountId, [post!.id]);
    expect(await livePosts(draft.id)).toHaveLength(0);
    const retry = await tool(claude.token, 'post_now', draft.reviewed);
    expect(retry.isError).toBe(true);
    expect(retry.text).toContain('without a list of accounts');
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('waits 5 minutes by the database clock, emails the person an Undo at once, and the Undo works without sign-in, once', async () => {
    const { person, claude, draft } = await ready();
    const done = await tool(claude.token, 'post_now', draft.reviewed);
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toBe(`Builtiz will post this on @ada.test on Bluesky at ${done.text.match(/at (.+ \(universal time\))/)![1]}. Nothing is posted yet. Builtiz is emailing the person a link to undo it, and the person can also unschedule it in Builtiz until then: ${api.config.appUrl}/drafts/${draft.id}`);
    const [post] = await livePosts(draft.id);
    const wait = ((await handle.db.execute(sql`select extract(epoch from (${post!.publishAt.toISOString()}::timestamptz - clock_timestamp()))::float as wait`)).rows as Array<{ wait: number }>)[0]!.wait;
    expect(wait).toBeGreaterThan(290);
    expect(wait).toBeLessThanOrEqual(300);
    expect(post!.assistantId).toBe(claude.id);
    const actions = await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'post_now'));
    expect(actions.map((one) => one.outcome)).toEqual(['posting_soon']);

    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject === 'An AI assistant will post for you soon');
    expect(mail).toBeDefined();
    expect(mail!.text).toContain('Assistant: Claude');
    expect(mail!.text).toContain('We shipped dark mode.');
    const link = mail!.text.match(/https?:\/\/\S+\/undo\/(\S+)#(\S+)/)!;
    const [, id, token] = link;
    // The secret is kept only as its hash.
    const [stored] = await handle.db.select().from(undoLinks).where(eq(undoLinks.id, id!));
    expect(stored!.tokenHash).not.toContain(token!);
    expect(stored!.postIds).toEqual([post!.id]);

    // A wrong secret does nothing.
    const wrong = await api.browser().post(`/api/undo-links/${id}`).set('x-builtiz-client', 'web').send({ token: 'x'.repeat(43) }).expect(200);
    expect(wrong.body).toEqual({ outcome: 'unknown', moved: 0, kept: 0, checking: 0 });
    // With no cookie at all, from the web app.
    const undone = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(undone.body).toEqual({ outcome: 'undone', moved: 1, kept: 0, checking: 0 });
    expect(await livePosts(draft.id)).toHaveLength(0);
    const again = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(again.body).toEqual({ outcome: 'used', moved: 0, kept: 0, checking: 0 });

    // The host sending the same post_now again within 10 minutes does not post it again.
    const repeat = await tool(claude.token, 'post_now', draft.reviewed);
    expect(repeat.isError).toBe(true);
    expect(repeat.text).toBe(`This post was moved back to drafts in Builtiz after you asked for it. Nothing new was posted. If the person wants it again, they can schedule it in Builtiz: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('a link from another site is refused (the browser names where the press came from)', async () => {
    const { claude, draft } = await ready();
    await tool(claude.token, 'post_now', draft.reviewed);
    const [row] = await handle.db.select().from(undoLinks);
    await server().post(`/api/undo-links/${row!.id}`).set('origin', 'https://elsewhere.example').send({ token: 'whatever-token-123456789' }).expect(403);
  });

  it('two presses at the same moment make one Undo', async () => {
    const { person, claude, draft } = await ready();
    await tool(claude.token, 'post_now', draft.reviewed);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject.includes('will post'))!;
    const [, id, token] = mail.text.match(/\/undo\/(\S+)#(\S+)/)!;
    const answers = await Promise.all([api.browser().post(`/api/undo-links/${id}`).send({ token }), api.browser().post(`/api/undo-links/${id}`).send({ token })]);
    expect(answers.map((one) => one.body.outcome).sort()).toEqual(['undone', 'used']);
  });

  it('Undo after the claim started keeps the post and says so; an ended link says it ended', async () => {
    const { person, claude, draft } = await ready();
    await tool(claude.token, 'post_now', draft.reviewed);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject.includes('will post'))!;
    const [, id, token] = mail.text.match(/\/undo\/(\S+)#(\S+)/)!;
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.draftId, draft.id));
    const late = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(late.body).toEqual({ outcome: 'too_late', moved: 0, kept: 1, checking: 0 });
    expect((await livePosts(draft.id))[0]!.status).toBe('publishing');

    const other = await newDraft(claude.token, [(await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, person.accountId)))[0]!.id], 'Second.');
    await tool(claude.token, 'post_now', other.reviewed);
    const second = api.mailer.sent.filter((one) => one.to === person.email && one.subject.includes('will post')).at(-1)!;
    const [, id2, token2] = second.text.match(/\/undo\/(\S+)#(\S+)/)!;
    await handle.db.update(undoLinks).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(undoLinks.id, id2!));
    const ended = await api.browser().post(`/api/undo-links/${id2}`).send({ token: token2 }).expect(200);
    expect(ended.body).toEqual({ outcome: 'ended', moved: 0, kept: 0, checking: 0 });
  });

  it('a mail that fails is logged and the post still waits its 5 minutes; the answer never says it was sent', async () => {
    const { claude, draft } = await ready();
    const send = api.mailer.send;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const marker = 'smtp://person:secret@example.test private words';
    api.mailer.send = async () => {
      throw new Error(marker);
    };
    try {
      const done = await tool(claude.token, 'post_now', draft.reviewed);
      expect(done.isError, done.text).toBe(false);
      expect(done.text).not.toContain('emailed');
      expect(done.text).toContain(`the person can also unschedule it in Builtiz until then: ${api.config.appUrl}/drafts/${draft.id}`);
      expect((await livePosts(draft.id))[0]!.status).toBe('scheduled');
      expect(logged.mock.calls).toEqual([['[assistant-posting] the Undo email was not sent; private details omitted']]);
      expect(logged.mock.calls.flat().join(' ')).not.toContain(marker);
    } finally {
      api.mailer.send = send;
      logged.mockRestore();
    }
  });

  it('a mail service that does not answer never holds the answer: the assistant is told in time, and the mail still goes', async () => {
    const { person, claude, draft } = await ready();
    const send = api.mailer.send;
    let release: () => void = () => undefined;
    // The mail service takes its time (its own limits are minutes): the answer must not wait for it.
    api.mailer.send = (email) =>
      new Promise<void>((resolve) => {
        release = () => void send(email).then(resolve);
      });
    try {
      const started = Date.now();
      const done = await tool(claude.token, 'post_now', draft.reviewed);
      expect(done.isError, done.text).toBe(false);
      // Well under the web app's 15 seconds, so the assistant is never told to try again for a post that is going.
      expect(Date.now() - started).toBeLessThan(UNDO_EMAIL_WAIT_MS + 2_000);
      expect((await livePosts(draft.id))[0]!.status).toBe('scheduled');
      release();
      await waitFor(async () => api.mailer.sent.find((one) => one.to === person.email && one.subject.includes('will post')), 5_000);
    } finally {
      api.mailer.send = send;
    }
  });

  it('Post now to an account on hold still emails the Undo, and says it is on hold', async () => {
    const { person, social, claude, draft } = await ready();
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, social));
    await tool(claude.token, 'post_now', draft.reviewed);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject === 'An AI assistant asked to post for you');
    expect(mail?.text).toContain('It is on hold on @ada.test on Bluesky until you reconnect');
    expect(mail?.text).toMatch(/\/undo\/\S+#\S+/);
  });

  it('an Undo where one post already started moves the rest and says partly', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'ada.test');
    const b = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    await tool(claude.token, 'post_now', draft.reviewed);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject.includes('will post'))!;
    const [, id, token] = mail.text.match(/\/undo\/(\S+)#(\S+)/)!;
    // The undo link comes before the post's words.
    expect(mail.text.indexOf('/undo/')).toBeLessThan(mail.text.indexOf('We shipped dark mode.'));
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.socialAccountId, a));
    const partly = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(partly.body).toEqual({ outcome: 'partly', moved: 1, kept: 1, checking: 0 });
  });

  it('an Undo where a post is still being checked counts it apart, never as started', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'ada.test');
    const b = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    await tool(claude.token, 'post_now', draft.reviewed);
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject.includes('will post'))!;
    const [, id, token] = mail.text.match(/\/undo\/(\S+)#(\S+)/)!;
    // On one account the send failed, but its reply was lost: a late "posted" could still arrive.
    const [checked] = await handle.db.update(posts).set({ status: 'failed' }).where(eq(posts.socialAccountId, a)).returning({ id: posts.id });
    await handle.db.insert(publishAttempts).values({ postId: checked!.id, phase: 'done', armedAt: new Date(), outcome: 'unknown' });
    const partly = await api.browser().post(`/api/undo-links/${id}`).send({ token }).expect(200);
    expect(partly.body).toEqual({ outcome: 'partly', moved: 1, kept: 0, checking: 1 });
  });

  it('the email keeps outside words off the subject line, and never says the person agreed', () => {
    const mail = undoEmail({
      to: 'a@example.com',
      assistant: 'Claude',
      posts: [{ id: 'p', draftId: 'd', title: '', text: 'Hi', state: 'scheduled', publishAt: '2027-12-08T22:08:00Z', postedAt: null, network: 'bluesky', socialAccount: { id: 's', network: 'bluesky', handle: 'ada.test', name: '', state: 'connected' }, url: null, problem: null, changed: false, scheduledBy: 'Claude' }],
      timeZone: 'America/Los_Angeles',
      undoLink: 'https://app.example/undo/x#y',
      settingsLink: 'https://app.example/settings#ai-assistants',
      now: new Date('2026-12-08T20:00:00Z'),
    });
    expect(mail.subject).toBe('An AI assistant will post for you soon');
    expect(mail.text).toContain('Nothing is posted yet. Builtiz will post it at Wed, Dec 8, 2027, 2:08 PM (Los Angeles time) on @ada.test on Bluesky.');
    expect(mail.text).toContain('If you did not say yes to this in the chat, press Undo.');
    expect(mail.text).not.toContain('after you said yes');
  });

  it('the email names the year only for another year, by a given now', () => {
    const post = { id: 'p', draftId: 'd', title: '', text: 'Hi', state: 'scheduled' as const, publishAt: '2026-12-08T22:08:00Z', postedAt: null, network: 'bluesky' as const, socialAccount: { id: 's', network: 'bluesky' as const, handle: 'ada.test', name: '', state: 'connected' as const }, url: null, problem: null, changed: false, scheduledBy: 'Claude' };
    const base = { to: 'a@example.com', assistant: 'Claude', timeZone: 'America/Los_Angeles', undoLink: 'u', settingsLink: 's' };
    expect(undoEmail({ ...base, posts: [post], now: new Date('2026-12-08T20:00:00Z') }).text).toContain('at Tue, Dec 8, 2:08 PM (Los Angeles time)');
    // Every account on hold: nothing says it will post.
    const held = undoEmail({ ...base, posts: [{ ...post, state: 'on_hold' }], now: new Date('2026-12-08T20:00:00Z') });
    expect(held.subject).toBe('An AI assistant asked to post for you');
    expect(held.text).toContain('It is on hold on @ada.test on Bluesky until you reconnect. It posts at Tue, Dec 8, 2:08 PM (Los Angeles time) only if you reconnect first.');
    expect(held.text).toContain('If you do nothing and do not reconnect, it does not post.');
    expect(held.text).not.toContain('Builtiz will post it at');
    // A post an assistant scheduled within the hour: the same email, saying it was scheduled.
    const scheduled = undoEmail({ ...base, kind: 'scheduled', posts: [post], now: new Date('2026-12-08T20:00:00Z') });
    expect(scheduled.subject).toBe('An AI assistant will post for you soon');
    expect(scheduled.text).toMatch(/^An AI assistant asked Builtiz to schedule this\. Nothing is posted yet\. Builtiz will post it at Tue, Dec 8, 2:08 PM \(Los Angeles time\) on @ada\.test on Bluesky\./);
    expect(scheduled.text).toContain('If you do nothing, it posts at Tue, Dec 8, 2:08 PM (Los Angeles time).');
    const scheduledHeld = undoEmail({ ...base, kind: 'scheduled', posts: [{ ...post, state: 'on_hold' }], now: new Date('2026-12-08T20:00:00Z') });
    expect(scheduledHeld.subject).toBe('An AI assistant asked to post for you');
    expect(scheduledHeld.text).toMatch(/^An AI assistant asked Builtiz to schedule this\. Nothing is posted yet\. It is on hold on @ada\.test on Bluesky until you reconnect/);
    expect(scheduledHeld.text).toContain('If you do nothing and do not reconnect, it does not post.');
  });
});

describe('email notices off (the account\'s setting)', () => {
  const willPost = (email: string) => api.mailer.sent.filter((mail) => mail.to === email && mail.subject === 'An AI assistant will post for you soon');

  it('is on for a new account, and Settings turns it off and on again', async () => {
    const person = await api.person();
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(true);
    const off = await person.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    expect(off.body.assistantPostEmails).toBe(false);
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(false);
    // Saving the time zone leaves it as it is.
    const zone = await person.agent.patch('/api/account').send({ timeZone: 'America/Los_Angeles' }).expect(200);
    expect(zone.body).toEqual({ timeZone: 'America/Los_Angeles', assistantPostEmails: false });
    expect((await person.agent.patch('/api/account').send({ assistantPostEmails: true }).expect(200)).body.assistantPostEmails).toBe(true);
    const refused = await person.agent.patch('/api/account').send({ assistantPostEmails: 'no' }).expect(400);
    expect(refused.body.message).toBe("Builtiz couldn't read the email setting, so nothing was saved. Send `assistantPostEmails` as true or false.");
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(true);
    // Nothing to save is refused; both at once save both; `ifUnset` keeps a chosen zone and still saves the setting.
    const empty = await person.agent.patch('/api/account').send({}).expect(400);
    expect(empty.body.message).toBe('The request had no settings in it, so nothing was saved. Send `timeZone` or `assistantPostEmails` in a JSON object.');
    const both = await person.agent.patch('/api/account').send({ timeZone: 'Asia/Kolkata', assistantPostEmails: false }).expect(200);
    expect(both.body).toEqual({ timeZone: 'Asia/Kolkata', assistantPostEmails: false });
    const unset = await person.agent.patch('/api/account').send({ timeZone: 'Europe/Paris', ifUnset: true, assistantPostEmails: true }).expect(200);
    expect(unset.body).toEqual({ timeZone: 'Asia/Kolkata', assistantPostEmails: true });
    // Another account's setting is its own.
    const other = await api.person();
    await person.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    expect((await other.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(true);
  });

  it('Post now sends no email and writes no Undo link, still waits 5 minutes, and the person can still unschedule it in Builtiz', async () => {
    const { person, claude, draft } = await ready();
    await person.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    const done = await tool(claude.token, 'post_now', draft.reviewed);
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toBe(`Builtiz will post this on @ada.test on Bluesky at ${done.text.match(/at (.+ \(universal time\))/)![1]}. Nothing is posted yet. The person can unschedule it in Builtiz until then: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(done.text).not.toMatch(/email/i);
    expect(willPost(person.email)).toHaveLength(0);
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, draft.id))).toHaveLength(0);
    // The host sending it again gets the same answer, and still no email.
    expect(await tool(claude.token, 'post_now', draft.reviewed)).toEqual(done);
    expect(willPost(person.email)).toHaveLength(0);
    const [post] = await livePosts(draft.id);
    const wait = ((await handle.db.execute(sql`select extract(epoch from (${post!.publishAt.toISOString()}::timestamptz - clock_timestamp()))::float as wait`)).rows as Array<{ wait: number }>)[0]!.wait;
    expect(wait).toBeGreaterThan(290);
    expect(wait).toBeLessThanOrEqual(300);
    // The app's own way to stop it does not need the email's link.
    await person.agent.post(`/api/posts/${post!.id}/cancel`).expect(200);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('a post due within the hour sends no email and writes no Undo link', async () => {
    const { person, claude, draft } = await ready();
    await person.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    const soon = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(soon.isError, soon.text).toBe(false);
    expect(soon.text).toMatch(/^Scheduled for .+ on @ada\.test on Bluesky\. The person can unschedule it in Builtiz until then\.$/);
    expect(willPost(person.email)).toHaveLength(0);
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, draft.id))).toHaveLength(0);
    expect(await livePosts(draft.id)).toHaveLength(1);
  });

  it('turned on again, the next Post now emails its Undo', async () => {
    const { person, claude, draft } = await ready();
    await person.agent.patch('/api/account').send({ assistantPostEmails: false }).expect(200);
    await person.agent.patch('/api/account').send({ assistantPostEmails: true }).expect(200);
    await tool(claude.token, 'post_now', draft.reviewed);
    expect(willPost(person.email)).toHaveLength(1);
    expect(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, draft.id))).toHaveLength(1);
  });

  it('unticked on the permission screen, Allow turns it off; the email that an assistant connected is sent as before', async () => {
    const person = await api.person();
    const social = await socialAccount(person);
    const claude = await connect(person, { socialAccountIds: [social], assistantPostEmails: false });
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(false);
    expect(api.mailer.sent.filter((mail) => mail.to === person.email && mail.subject === 'An AI assistant connected to Builtiz')).toHaveLength(1);
    const draft = await newDraft(claude.token, [social]);
    await tool(claude.token, 'post_now', draft.reviewed);
    expect(willPost(person.email)).toHaveLength(0);
    // A second assistant allowed without the field leaves the setting as it is; ticked, it turns it on.
    await connect(person, { socialAccountIds: [social], name: 'Cursor' });
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(false);
    await connect(person, { socialAccountIds: [social], name: 'Codex', assistantPostEmails: true });
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(true);
    // With "Drafts only" the screen shows no box, so a value sent with it is not kept.
    await connect(person, { canPost: false, name: 'Gemini', assistantPostEmails: false });
    expect((await person.agent.get('/api/me').expect(200)).body.assistantPostEmails).toBe(true);
  });

  it('an Allow whose email setting cannot be read is refused in words and connects nothing', async () => {
    const person = await api.person();
    const registered = await server()
      .post('/api/auth/oauth2/register')
      .send({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
      .expect(201);
    const query = new URLSearchParams({ response_type: 'code', client_id: registered.body.client_id, redirect_uri: REDIRECT, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's', scope: 'offline_access drafts posts', resource: TEST_MCP_URL });
    const opened = await person.agent.get(`/api/auth/oauth2/authorize?${query}`).expect(302);
    const signed = new URL(opened.headers.location as string, api.config.appUrl).search.slice(1);
    const refused = await reviewedConsent(person, 'allow', { request: signed, canPost: true, socialAccountIds: [], assistantPostEmails: 'yes' }, 400);
    expect(refused.body.message).toBe("Builtiz couldn't read the email setting, so nothing was connected. Send `assistantPostEmails` as true or false.");
    expect(await handle.db.select().from(assistants).where(eq(assistants.accountId, person.accountId))).toHaveLength(0);
  });
});

describe('with plans on', () => {
  it('with plans on, schedule_post that replaces a post in a full plan month frees its place: the post held for the plan goes back to waiting', async () => {
    await api.close();
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
    api = await testApp(handle, queue, { mcpLimits: { assistantPerMinute: 200, freePerMinute: 200 }, networks });
    const { person, social, claude, draft } = await ready();
    // Free: 15 posts a plan month on networks other than X; this person's month starts at their sign-up, so +1 to +3
    // hours is in it and 40 days from now is not, whatever the hour this runs at.
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${person.accountId}=free` });
    const write = async (draftId: string | undefined, hours: number, status: 'scheduled' | 'posted' | 'on_hold') => {
      const own = draftId ?? (await handle.db.insert(drafts).values({ accountId: person.accountId }).returning())[0]!.id;
      const [row] = await handle.db
        .insert(posts)
        .values({ accountId: person.accountId, draftId: own, text: `post ${hours}`, publishAt: new Date(Date.now() + hours * 3_600_000), socialAccountId: social, network: 'bluesky', status, ...(status === 'on_hold' ? { problem: 'needs_reconnecting' as const } : {}) })
        .returning();
      return row!.id;
    };
    for (let i = 0; i < 14; i += 1) await write(undefined, 1 + i / 100, 'posted');
    // The assistant's draft has a post on hold until its account is reconnected: it keeps the month's last place.
    const first = await write(draft.id, 2, 'on_hold');
    const next = await write(undefined, 3, 'scheduled');
    expect(await settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, person.accountId)).toEqual({ released: 0, held: 1 });
    const state = async (id: string) => (await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.id, id)))[0]!.status;
    expect([await state(first), await state(next)]).toEqual(['on_hold', 'on_hold']);
    const done = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: new Date(Date.now() + 40 * 24 * 3_600_000).toISOString() });
    expect(done.isError, done.text).toBe(false);
    expect([await state(first), await state(next)]).toEqual(['canceled', 'scheduled']);
  });

  it('with plans on, schedule_post answers a post the plan then holds as on hold, says why so the assistant tells the person, and repeats that answer', async () => {
    await api.close();
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
    api = await testApp(handle, queue, { mcpLimits: { assistantPerMinute: 200, freePerMinute: 200 }, networks });
    const { person, social, claude, draft } = await ready();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${person.accountId}=free` });
    const write = async (draftId: string | undefined, hours: number, status: 'scheduled' | 'posted' | 'on_hold') => {
      const own = draftId ?? (await handle.db.insert(drafts).values({ accountId: person.accountId }).returning())[0]!.id;
      const [row] = await handle.db
        .insert(posts)
        .values({ accountId: person.accountId, draftId: own, text: `post ${hours}`, publishAt: new Date(Date.now() + hours * 3_600_000), socialAccountId: social, network: 'bluesky', status, ...(status === 'on_hold' ? { problem: 'needs_reconnecting' as const } : {}) })
        .returning();
      return row!.id;
    };
    for (let i = 0; i < 14; i += 1) await write(undefined, (i + 1) / 1000, 'posted');
    await write(draft.id, 0.1, 'on_hold');
    const next = await write(undefined, 0.2, 'scheduled');
    expect(await settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, person.accountId)).toEqual({ released: 0, held: 1 });
    // Scheduled again behind the post held for the plan: that one takes the month's last place, and this one waits.
    // Within the hour, so the person is emailed.
    const args = { ...draft.reviewed, publishAt: new Date(Date.now() + 30 * 60_000).toISOString() };
    const done = await tool(claude.token, 'schedule_post', args);
    expect(done.isError, done.text).toBe(false);
    const [mine] = await livePosts(draft.id);
    expect(mine).toMatchObject({ status: 'on_hold', problem: 'needs_plan' });
    expect((await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.id, next)))[0]!.status).toBe('scheduled');
    const link = `${api.config.appUrl}/drafts/${draft.id}`;
    expect(done.text.split('\n')[0]).toBe(
      `Nothing is scheduled to post yet. The post for @ada.test on Bluesky is on hold, because the person's plan does not cover it in its month. Builtiz posts it at its time if the plan covers it by then. Tell the person they can change its time or move it to drafts in Builtiz: ${link}`,
    );
    expect(done.data.posts).toEqual([expect.objectContaining({ id: mine!.id, state: 'on_hold' })]);
    // The email says the plan holds it, never a reconnect, which would not help.
    const mail = api.mailer.sent.find((one) => one.to === person.email && one.subject === 'An AI assistant asked to post for you');
    expect(mail?.text).toContain('Nothing is posted yet. It is on hold on @ada.test on Bluesky, because your plan does not cover it in its month. Builtiz posts it at ');
    expect(mail?.text).toContain(' if your plan covers it by then.');
    expect(mail?.text).toContain('If you do nothing, it posts only if your plan covers it by then.');
    expect(mail?.text).not.toContain('reconnect');
    // The same call again: the same answer, and nothing more is written.
    const again = await tool(claude.token, 'schedule_post', args);
    expect(again.text).toBe(done.text);
    expect(await livePosts(draft.id)).toHaveLength(1);
  });

  it('with plans on, a settle that yields is never answered "Scheduled": Builtiz is still checking the plan, and the assistant is told to read the post', async () => {
    await api.close();
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
    api = await testApp(handle, queue, { mcpLimits: { assistantPerMinute: 200, freePerMinute: 200 }, networks });
    const { person, social, claude, draft } = await ready();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${person.accountId}=free` });
    const [other] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
    const [waiting] = await handle.db
      .insert(posts)
      .values({ accountId: person.accountId, draftId: other!.id, text: 'another post', publishAt: new Date(Date.now() + 2 * 3_600_000), socialAccountId: social, network: 'bluesky', status: 'scheduled' })
      .returning();
    const args = { ...draft.reviewed, publishAt: new Date(Date.now() + 4 * 3_600_000).toISOString() };
    // Another change holds one of the account's posts for as long as the call runs: the settle yields each time.
    const done = await inTransaction(handle.db, async ({ db: tx }) => {
      await tx.select().from(posts).where(eq(posts.id, waiting!.id)).for('update');
      return tool(claude.token, 'schedule_post', args);
    });
    expect(done.isError, done.text).toBe(false);
    const first = done.text.split('\n')[0]!;
    expect(first).toMatch(/^Builtiz is still checking the person's plan for this post on @ada\.test on Bluesky\. Its time is .+\. It waits on hold if the plan does not cover it\. Read it with get_post before you tell the person it is scheduled\. The person can unschedule it in Builtiz until then: http:\/\/builtiz\.test\/drafts\/[0-9a-f-]+$/);
    expect(first.split('. ').every((sentence) => sentence.split(' ').length <= 20)).toBe(true);
    expect(first).not.toContain('Scheduled for');
    expect(done.data.planCheck).toBe('pending');
    expect(await livePosts(draft.id)).toHaveLength(1);
  });
});

describe('unschedule_post', () => {
  it('keeps a manually scheduled TikTok post in place even with an older assistant grant', async () => {
    const person = await api.person();
    const [tiktok] = await handle.db.insert(socialAccounts).values({
      accountId: person.accountId, network: 'tiktok', networkAccountId: 'ada-tiktok', handle: 'ada.tiktok',
    }).returning();
    const assistant = await connect(person);
    await handle.db.insert(assistantSocialAccounts).values({ assistantId: assistant.id, socialAccountId: tiktok!.id });
    const accounts = await tool(assistant.token, 'list_social_accounts', {});
    expect(accounts.data.socialAccounts).toContainEqual(expect.objectContaining({
      id: tiktok!.id, mayPost: false, postingBlocker: 'builtiz_only',
    }));
    const draft = await newDraft(assistant.token, [tiktok!.id]);
    const [post] = await handle.db.insert(posts).values({
      accountId: person.accountId, draftId: draft.id, socialAccountId: tiktok!.id,
      network: 'tiktok', text: 'A scheduled TikTok', assistantId: assistant.id, publishAt: new Date(inHours(3)), status: 'scheduled',
    }).returning({ id: posts.id, approvedAt: posts.approvedAt, publishAt: posts.publishAt, version: sql<string>`${posts}.xmin::text` });
    const answer = await tool(assistant.token, 'unschedule_post', { id: post!.id });
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('Only the person can unschedule a TikTok post, in Builtiz. Nothing was changed.');
    expect(answer.text).toContain(`${api.config.appUrl}/drafts/${draft.id}`);
    // An old receipt must not let the assistant undo the TikTok post through the grouped tool either.
    const [receipt] = await handle.db.insert(assistantActions).values({
      accountId: person.accountId, draftId: draft.id, assistantId: assistant.id, tool: 'schedule_post',
      requestHash: 'historical-receipt', outcome: 'scheduled', createdAt: post!.approvedAt,
      answer: {
        data: { posts: [{ id: post!.id, publishAt: post!.publishAt.toISOString() }] },
        destinations: { [post!.id]: tiktok!.id },
        undoVersions: { [post!.id]: post!.version },
      },
    }).returning();
    const undo = await tool(assistant.token, 'undo_delivery', { submissionId: receipt!.id });
    expect(undo.isError, undo.text).toBe(false);
    expect(undo.data).toMatchObject({ undone: [], posts: [{ id: post!.id, state: 'scheduled', canUndo: false }] });
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'scheduled' }]);
  });

  it("with plans on, a place an assistant's unschedule or an Undo link frees sends the next post held for the plan back to waiting", async () => {
    // Its own API, with billing on and this person on Free: 15 posts a plan month on networks other than X.
    await api.close();
    const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
    api = await testApp(handle, queue, { mcpLimits: { assistantPerMinute: 200, freePerMinute: 200 }, networks });
    const { person, social, claude, draft } = await ready();
    networks.billing = readBilling({ BILLING: 'sandbox', X_POST_CAPS: 'on', BILLING_ACCOUNTS: `${person.accountId}=free` });
    const write = async (hours: number, status: 'scheduled' | 'posted') => {
      const [own] = await handle.db.insert(drafts).values({ accountId: person.accountId }).returning();
      const [row] = await handle.db
        .insert(posts)
        .values({ accountId: person.accountId, draftId: own!.id, text: `post ${hours}`, publishAt: new Date(Date.now() + hours * 3_600_000), socialAccountId: social, network: 'bluesky', status })
        .returning();
      return row!.id;
    };
    for (let i = 0; i < 13; i += 1) await write(1 + i / 100, 'posted');
    const [a, b, c, d] = [await write(2, 'scheduled'), await write(3, 'scheduled'), await write(4, 'scheduled'), await write(5, 'scheduled')];
    expect(await settlePlanPosts({ db: handle.db, queue, billing: networks.billing! }, person.accountId)).toEqual({ released: 0, held: 2 });
    const states = async () => Promise.all([a, b, c, d].map(async (id) => (await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.id, id)))[0]!.status));
    expect(await states()).toEqual(['scheduled', 'scheduled', 'on_hold', 'on_hold']);
    const done = await tool(claude.token, 'unschedule_post', { id: a });
    expect(done.isError, done.text).toBe(false);
    expect(await states()).toEqual(['canceled', 'scheduled', 'scheduled', 'on_hold']);
    // The Undo link of an email, for the second post.
    const token = randomBytes(32).toString('base64url');
    const [link] = await handle.db
      .insert(undoLinks)
      .values({ accountId: person.accountId, draftId: draft.id, postIds: [b], tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) })
      .returning();
    const undone = await api.browser().post(`/api/undo-links/${link!.id}`).send({ token }).expect(200);
    expect(undone.body).toMatchObject({ outcome: 'undone', moved: 1 });
    expect(await states()).toEqual(['canceled', 'canceled', 'scheduled', 'scheduled']);
  });

  it('keeps a started Threads container when an assistant, approval or email Undo tries to unschedule it', async () => {
    const { person, social, claude, draft } = await ready();
    await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    const [post] = await livePosts(draft.id);
    // Model a coherent Threads destination and started container, without contacting the provider.
    await handle.db.update(socialAccounts).set({ network: 'threads' }).where(eq(socialAccounts.id, social));
    await handle.db.update(posts)
      .set({ network: 'threads', postKey: 'container-in-progress' })
      .where(eq(posts.id, post!.id));

    const answer = await tool(claude.token, 'unschedule_post', { id: post!.id });
    expect(answer.text).toBe('Builtiz has already started posting this. Nothing was changed. Leave it scheduled until Builtiz confirms what happened.');
    expect((await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0])
      .toMatchObject({ status: 'scheduled', postKey: 'container-in-progress' });

    expect(await cancelMany(handle.db, person.accountId, [post!.id])).toEqual({
      canceled: [],
      kept: [{
        id: post!.id,
        reason: 'Builtiz has already started posting this. Nothing was changed. Leave it scheduled until Builtiz confirms what happened.',
      }],
    });
    expect((await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0])
      .toMatchObject({ status: 'scheduled', postKey: 'container-in-progress' });

    const token = randomBytes(32).toString('base64url');
    const [link] = await handle.db
      .insert(undoLinks)
      .values({ accountId: person.accountId, draftId: draft.id, postIds: [post!.id], tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) })
      .returning();
    const undo = await api.browser().post(`/api/undo-links/${link!.id}`).send({ token }).expect(200);
    expect(undo.body).toEqual({ outcome: 'too_late', moved: 0, kept: 1, checking: 0 });
    expect((await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0])
      .toMatchObject({ status: 'scheduled', postKey: 'container-in-progress' });
  });

  it('moves a waiting post on an allowed account back to drafts, and records it', async () => {
    const { claude, draft } = await ready();
    await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    const [post] = await livePosts(draft.id);
    const done = await tool(claude.token, 'unschedule_post', { id: post!.id });
    expect(done.isError, done.text).toBe(false);
    expect(done.text).toBe(`Unscheduled the post on @ada.test on Bluesky. Its draft is in Builtiz: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(await livePosts(draft.id)).toHaveLength(0);
    const actions = await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'unschedule_post'));
    expect(actions.map((one) => one.outcome)).toEqual(['unscheduled']);
    // A second time: already moved.
    expect((await tool(claude.token, 'unschedule_post', { id: post!.id })).text).toMatch(/^Builtiz couldn't find this post/);
  });

  it('a Mastodon post that failed as not found: only a press in Builtiz reads Mastodon first, so the answer sends the person there and never says "try again in 15 minutes"', async () => {
    const person = await api.person();
    const mastodon = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [mastodon] });
    const made = await person.agent.post('/api/drafts').send({ text: 'Not found, then unscheduled.' }).expect(201);
    await person.agent.post(`/api/drafts/${made.body.id}/schedule`).send({ revision: made.body.revision, publishAt: inHours(2), socialAccountIds: [mastodon] }).expect(201);
    const [post] = await livePosts(made.body.id);
    await handle.db.update(posts).set({ status: 'failed', problem: 'not_found_after_check' }).where(eq(posts.id, post!.id));
    const answer = await tool(claude.token, 'unschedule_post', { id: post!.id });
    expect(answer.text).toBe('Builtiz has to check Mastodon for this post before it can be moved, and only the person can start that. Nothing was changed. Ask them to open Failed in Builtiz and press "Move to drafts" on the post.');
    expect((await handle.db.select().from(posts).where(eq(posts.id, post!.id)))[0]).toMatchObject({ status: 'failed', problem: 'not_found_after_check' });
    // The Undo of Approve all names it the same way, to the person.
    const [mine] = await handle.db.select({ accountId: posts.accountId }).from(posts).where(eq(posts.id, post!.id));
    expect((await cancelMany(handle.db, mine!.accountId, [post!.id])).kept).toEqual([{ id: post!.id, reason: 'Builtiz has to check Mastodon for this post first. Nothing was changed. Open Failed and press "Move to drafts" on the post.' }]);
  });

  it("an assistant's Schedule and Approve all read Mastodon first for a post that failed as not found: unreadable, nothing is scheduled and the person is asked", async () => {
    const person = await api.person();
    const mastodon = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [mastodon] });
    const made = await person.agent.post('/api/drafts').send({ text: 'Not found, then scheduled again.' }).expect(201);
    await person.agent.post(`/api/drafts/${made.body.id}/schedule`).send({ revision: made.body.revision, publishAt: inHours(2), socialAccountIds: [mastodon] }).expect(201);
    const [post] = await livePosts(made.body.id);
    // Sent once (it has a key), read as not there. This account's server cannot be reached, so no read answers.
    const failAgain = () => handle.db.update(posts).set({ status: 'failed', problem: 'not_found_after_check', postKey: 'sent-once' }).where(eq(posts.id, post!.id));
    const rows = async () => (await handle.db.select().from(posts).where(eq(posts.draftId, made.body.id))).map((row) => [row.status, row.problem]);
    await failAgain();
    const draft = (await person.agent.get(`/api/drafts/${made.body.id}`).expect(200)).body;
    const answer = await tool(claude.token, 'schedule_post', { draftId: draft.id, revision: draft.revision, socialAccountIds: [mastodon], publishAt: inHours(3) });
    expect(answer.text).toBe("Builtiz couldn't check whether the post that failed is on Mastodon. Nothing was scheduled. That post now waits for the person under Scheduled in Builtiz. Ask them to look for it on Mastodon, then to say in Builtiz whether it is there.");
    expect(await rows()).toEqual([['unconfirmed', 'unclear']]);

    await failAgain();
    const many = await person.agent.post('/api/drafts/schedule-many').send({ items: [{ id: draft.id, revision: draft.revision, publishAt: inHours(3), socialAccountIds: [mastodon] }] }).expect(200);
    expect(many.body.results).toEqual([{ id: draft.id, outcome: 'refused', reason: 'Builtiz couldn\'t check whether the post that failed is on Mastodon. Nothing was scheduled. That post now waits for you under Scheduled. Look for it on Mastodon, then press "It\'s on Mastodon" or "It\'s not there".' }]);
    expect(await rows()).toEqual([['unconfirmed', 'unclear']]);
  });

  it('keeps the earlier delivery uncertain when unscheduling after the person marks it missing', async () => {
    const { person, claude, draft } = await ready();
    const scheduled = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(scheduled.isError, scheduled.text).toBe(false);
    const [post] = await livePosts(draft.id);
    await handle.db.update(posts).set({ status: 'unconfirmed', problem: 'unclear' }).where(eq(posts.id, post!.id));
    await handle.db.insert(publishAttempts).values({ postId: post!.id, phase: 'done', armedAt: new Date(Date.now() - 16 * 60_000), outcome: 'unknown' });
    const settled = await person.agent.post(`/api/posts/${post!.id}/settle`).set('x-builtiz-client', 'web').send({ posted: false }).expect(200);
    expect(settled.body).toMatchObject({ state: 'failed', problem: 'not_on_network' });

    const answer = await tool(claude.token, 'unschedule_post', { id: post!.id });
    expect(answer.isError, answer.text).toBe(false);
    expect(answer.text).toBe(`Moved the post on @ada.test on Bluesky back to drafts. Ask the person to check Bluesky before trying to post it again. Its draft is in Builtiz: ${api.config.appUrl}/drafts/${draft.id}`);
    expect(await livePosts(draft.id)).toHaveLength(0);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'unschedule_post'))).toMatchObject([{ outcome: 'unscheduled' }]);
  });

  it.each(['unclear', null] as const)('explains what to do when unscheduling a post whose delivery is being checked (%s)', async (problem) => {
    const { claude, draft } = await ready();
    const scheduled = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(scheduled.isError, scheduled.text).toBe(false);
    const [post] = await livePosts(draft.id);
    await handle.db.update(posts).set({ status: 'unconfirmed', problem }).where(eq(posts.id, post!.id));

    const answer = await tool(claude.token, 'unschedule_post', { id: post!.id });
    const link = `${api.config.appUrl}/drafts/${draft.id}`;
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe(problem === 'unclear'
      ? `Builtiz couldn't confirm whether this post went out on Bluesky. Nothing was changed. Ask the person to look on Bluesky, then say in Builtiz whether the post is there: ${link}`
      : `Builtiz is checking whether this post went out. Nothing was changed. Check the post in Builtiz: ${link}`);
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'unconfirmed', problem }]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'unschedule_post'))).toHaveLength(0);
  });

  it('asks the person to look when a post could still appear after an assistant tries to unschedule it', async () => {
    const { person, claude, draft } = await ready();
    const scheduled = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(scheduled.isError, scheduled.text).toBe(false);
    const [post] = await livePosts(draft.id);
    await handle.db.update(posts).set({ status: 'failed', problem: 'not_on_network' }).where(eq(posts.id, post!.id));
    await handle.db.execute(sql`insert into publish_attempts (post_id, phase, claimed_at, armed_at) values (${post!.id}, 'sending', now(), now())`);

    const answer = await tool(claude.token, 'unschedule_post', { id: post!.id });
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe('This post may still appear. Nothing was changed. Ask the person to check their social account again in 15 minutes.');
    const bulk = await cancelMany(handle.db, person.accountId, [post!.id]);
    expect(bulk).toEqual({
      canceled: [],
      kept: [{ id: post!.id, reason: 'This post may still appear. Nothing was changed. Check your social account again in 15 minutes.' }],
    });
    const [kept] = await handle.db.select().from(posts).where(eq(posts.id, post!.id));
    expect(kept?.status).toBe('failed');
  });

  it('refuses a post on an account it may not post to, and one that is posting', async () => {
    const person = await api.person();
    const allowed = await socialAccount(person, 'ada.test');
    const other = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [allowed] });
    const made = await person.agent.post('/api/drafts').send({ text: 'Mine.' }).expect(201);
    await person.agent.post(`/api/drafts/${made.body.id}/schedule`).send({ revision: made.body.revision, publishAt: inHours(2), socialAccountIds: [other, allowed] }).expect(201);
    const all = await livePosts(made.body.id);
    const onOther = all.find((post) => post.socialAccountId === other)!;
    const onAllowed = all.find((post) => post.socialAccountId === allowed)!;
    const barred = await tool(claude.token, 'unschedule_post', { id: onOther.id });
    expect(barred.text).toMatch(/^Claude may not change posts on @ada on Mastodon\. Nothing was changed\./);
    expect(barred.text).toContain(`${api.config.appUrl}/drafts/${made.body.id}`);
    expect(barred.text).toContain(`${api.config.appUrl}/settings?assistant=${claude.id}&account=${other}#ai-assistants`);
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.id, onAllowed.id));
    const late = await tool(claude.token, 'unschedule_post', { id: onAllowed.id });
    expect(late.text).toBe('Builtiz is posting this now. Nothing was changed.');
    expect(await livePosts(made.body.id)).toHaveLength(2);
  });
});

describe('races with a change of destination', () => {
  it('refuses to unschedule a post moved to an account the assistant cannot use', async () => {
    const { person, claude, draft } = await ready();
    const destination = await socialAccount(person, 'other.test');
    const made = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
    expect(made.isError, made.text).toBe(false);
    const [post] = await livePosts(draft.id);
    const { pending } = await inTransaction(handle.db, async ({ db: tx }) => {
      // Keep the destination update uncommitted until the tool reaches the row.
      await tx.update(posts).set({ socialAccountId: destination }).where(eq(posts.id, post!.id));
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const blocker = rows[0]!.pid;
      const pending = tool(claude.token, 'unschedule_post', { id: post!.id });
      await waitFor(async () => {
        const { rows } = await handle.pool.query('select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [blocker]);
        if (rows.length > 0) return true;
      }, 2_000, 20);
      return { pending };
    });

    const answer = await pending;
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/^Claude may not change posts on @other\.test on Bluesky\. Nothing was changed\./);
    expect(await livePosts(draft.id)).toEqual([expect.objectContaining({ id: post!.id, status: 'scheduled', socialAccountId: destination })]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'unschedule_post'))).toHaveLength(0);
  });
});

describe('races with Disconnect and repeats', () => {
  it.each(['current', 'prefixed', 'legacy explicit', 'legacy implicit'] as const)('changing the spelling of a canceled request time cannot schedule it again (%s)', async (receipt) => {
    const { person, claude, draft } = await ready();
    const publishAt = new Date(Math.ceil(Date.parse(inHours(0.5)) / 1000) * 1000).toISOString();
    const args = { ...draft.reviewed, publishAt: publishAt.replace('.000Z', 'Z') };
    const first = await tool(claude.token, 'schedule_post', args);
    expect(first.isError).toBe(false);
    if (receipt !== 'current') {
      // Mimic an older client sending the same instant with an offset.
      const legacyTime = new Date(Date.parse(publishAt) - 7 * 60 * 60_000).toISOString().replace('.000Z', '-07:00');
      const original = { draftId: draft.id, revision: draft.revision, publishAt: legacyTime };
      const input = receipt === 'legacy implicit' ? original : { ...original, socialAccountIds: draft.reviewed.socialAccountIds };
      const hash = receipt === 'prefixed' ? `schedule-time-v1:${requestHash('schedule_post', { ...args, publishAt })}` : requestHash('schedule_post', input);
      await handle.db.update(assistantActions).set({ requestHash: hash, answer: sql`${assistantActions.answer} - 'canonicalHash'` }).where(eq(assistantActions.tool, 'schedule_post'));
    }
    if (receipt === 'current' || receipt === 'prefixed') {
      expect(await tool(claude.token, 'schedule_post', { ...args, publishAt })).toEqual(first);
    }
    const [post] = await livePosts(draft.id);
    await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect(200);
    const repeat = await tool(claude.token, 'schedule_post', { ...args, publishAt });
    expect.soft(repeat.isError, repeat.text).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);

    const newTime = { ...draft.reviewed, publishAt: inHours(4) };
    expect((await tool(claude.token, 'schedule_post', newTime)).isError).toBe(false);
    expect(await livePosts(draft.id)).toMatchObject([{ publishAt: new Date(newTime.publishAt), status: 'scheduled' }]);
  });

  it('a timed schedule leaves a receipt the previous API can find after the person cancels', async () => {
    const { person, claude, draft } = await ready();
    const publishAt = inHours(3).replace('Z', '+00:00');
    const args = { ...draft.reviewed, publishAt };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const [post] = await livePosts(draft.id);
    await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect(200);

    // The previous API matches only the literal hash, then checks the receipt's post IDs for a cancellation.
    const [action] = await handle.db.select().from(assistantActions).where(eq(assistantActions.requestHash, requestHash('schedule_post', args)));
    expect(action?.answer).toMatchObject({ data: { posts: [{ id: post!.id }] } });
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it.each(['canceled', 'moved'] as const)('the first reply checks a post %s while its Undo mail is sending', async (change) => {
    const { person, claude, draft } = await ready();
    const other = await socialAccount(person, 'private.test');
    const send = api.mailer.send;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const delayed = vi.fn(async () => { await gate; });
    api.mailer.send = delayed;
    const original = tool(claude.token, 'post_now', draft.reviewed);
    try {
      await waitFor(async () => delayed.mock.calls[0], 5_000, 10);
      const [post] = await livePosts(draft.id);
      const endpoint = `/api/posts/${post!.id}`;
      if (change === 'canceled') await person.agent.post(`${endpoint}/cancel`).set('x-builtiz-client', 'web').expect(200);
      else await person.agent.patch(endpoint).send({ socialAccountId: other }).expect(200);
      release();
      const first = await original;
      expect(first.isError, first.text).toBe(true);
      expect(first.text).toContain('Check the post in Builtiz');
      expect(first.text).not.toMatch(/ada\.test|private\.test|emailing/);
    } finally {
      release();
      await Promise.allSettled([original]);
      api.mailer.send = send;
    }
  });

  it('a repeat reports the current reason when a post stays on hold', async () => {
    const { person, social, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const settled = async () => {
      await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_plan' }).where(eq(posts.draftId, draft.id));
      return true;
    };
    const first = await scheduleForAssistant({ db: handle.db, queue, mailer: api.mailer, appUrl: api.config.appUrl, settled }, assistant, args, false);
    expect(first.sentence).toContain("the person's plan does not cover it");
    const [post] = await livePosts(draft.id);
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, social));
    await handle.db.update(posts).set({ problem: 'needs_reconnecting' }).where(eq(posts.id, post!.id));

    const again = await tool(claude.token, 'schedule_post', args);
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'on_hold', problem: 'needs_reconnecting' }]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
    expect(again.text).not.toContain('plan does not cover it');
    expect(again.text).toMatch(/needs reconnecting|Check the post in Builtiz/);
  });

  it('a repeat confirms the same scheduled post when its time is now less than five minutes away', async () => {
    const { claude, draft } = await ready();
    const publishAt = new Date(Date.now() + 8 * 60_000).toISOString();
    const args = { ...draft.reviewed, publishAt };
    const first = await tool(claude.token, 'schedule_post', args);
    expect(first.isError, first.text).toBe(false);
    const [post] = await livePosts(draft.id);
    const sent = api.mailer.sent.length;
    // Advance only the API clock. The post and the saved answer still exist in the database.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(publishAt) - 4 * 60_000);
    const again = await tool(claude.token, 'schedule_post', args).finally(() => {
      clock.mockRestore();
    });
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, status: 'scheduled' }]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
    expect(api.mailer.sent).toHaveLength(sent);
    expect(again).toEqual(first);
  });

  it('an in-flight duplicate cannot recreate a scheduled post after the person moves it back to drafts', async () => {
    const { person, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(0.5) };
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const deps = { db: handle.db, queue, mailer: api.mailer, appUrl: api.config.appUrl };
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
    const readFirst = vi.fn(async () => {
      await firstGate;
      return { absent: [] };
    });
    const readSecond = vi.fn(async () => {
      await secondGate;
      return { absent: [] };
    });
    const first = scheduleForAssistant({ ...deps, readFirst }, assistant, args, false);
    let second: typeof first | undefined;
    try {
      await waitFor(async () => readFirst.mock.calls[0], 5_000, 10);
      second = scheduleForAssistant({ ...deps, readFirst: readSecond }, assistant, args, false);
      // Both calls passed the preliminary lookup without seeing a saved answer.
      await waitFor(async () => readSecond.mock.calls[0], 5_000, 10);
      releaseFirst();
      const done = await first;
      expect(done.refused, done.sentence).toBeUndefined();
      const [post] = await livePosts(draft.id);
      const undoNotices = () => api.mailer.sent.filter((message) => message.to === person.email && message.text.includes('/undo/'));
      expect(undoNotices()).toHaveLength(1);
      await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect((answer) => expect(answer.status).toBeLessThan(300));
      expect(await livePosts(draft.id)).toHaveLength(0);

      releaseSecond();
      const again = await second;
      expect.soft(await livePosts(draft.id)).toHaveLength(0);
      expect.soft(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
      expect.soft(undoNotices()).toHaveLength(1);
      expect(again.refused, again.sentence).toBe(true);
    } finally {
      releaseFirst();
      releaseSecond();
      await Promise.allSettled(second ? [first, second] : [first]);
    }
  });

  it('a repeat of a restored post never promises an Undo email that was withheld', async () => {
    const { person, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(0.5) };
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const settled = async () => {
      const [post] = await livePosts(draft.id);
      await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect((answer) => expect(answer.status).toBeLessThan(300));
      return true;
    };
    const first = await scheduleForAssistant({ db: handle.db, queue, mailer: api.mailer, appUrl: api.config.appUrl, settled }, assistant, args, false);
    expect(first.refused, first.sentence).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
    const [original] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.draftId, draft.id));
    await person.agent.post(`/api/posts/${original!.id}/restore`).expect(200);

    const again = await tool(claude.token, 'schedule_post', args);
    expect(await livePosts(draft.id)).toMatchObject([{ id: original!.id, status: 'scheduled' }]);
    expect(api.mailer.sent.filter((message) => message.to === person.email && message.text.includes('/undo/'))).toHaveLength(0);
    expect(again.text).not.toContain('emailing the person');
  });

  it.each(['schedule_post', 'post_now'] as const)('a duplicate during settlement cannot confirm the post or promise an Undo email (%s)', async (name) => {
    const { person, claude, draft } = await ready();
    const now = name === 'post_now';
    const args = now ? draft.reviewed : { ...draft.reviewed, publishAt: inHours(0.5) };
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const deps = { db: handle.db, queue, mailer: api.mailer, appUrl: api.config.appUrl };
    let releaseRead!: () => void;
    let releaseSettle!: () => void;
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const settleGate = new Promise<void>((resolve) => { releaseSettle = resolve; });
    const readFirst = vi.fn(async () => {
      await readGate;
      return { absent: [] };
    });
    const settled = vi.fn(async () => {
      await settleGate;
      return true;
    });
    const duplicate = scheduleForAssistant({ ...deps, readFirst }, assistant, args, now);
    let original: typeof duplicate | undefined;
    try {
      await waitFor(async () => readFirst.mock.calls[0], 5_000, 10);
      original = scheduleForAssistant({ ...deps, settled }, assistant, args, now);
      await waitFor(async () => settled.mock.calls[0], 5_000, 10);

      const repeat = await tool(claude.token, name, args);
      releaseRead();
      const lockedRepeat = await duplicate;
      const [post] = await livePosts(draft.id);
      await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect((answer) => expect(answer.status).toBeLessThan(300));
      releaseSettle();

      expect((await original).refused).toBe(true);
      expect(await livePosts(draft.id)).toHaveLength(0);
      expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, name))).toHaveLength(1);
      expect(api.mailer.sent.filter((message) => message.to === person.email && message.text.includes('/undo/'))).toHaveLength(0);
      expect.soft(repeat.isError, repeat.text).toBe(true);
      expect.soft(lockedRepeat.refused, lockedRepeat.sentence).toBe(true);
      expect(repeat.text).toContain('Check the post in Builtiz');
      expect(lockedRepeat.sentence).toBe(repeat.text);
      expect(lockedRepeat.data).toBeUndefined();
    } finally {
      releaseRead();
      releaseSettle();
      await Promise.allSettled(original ? [duplicate, original] : [duplicate]);
    }
  });

  it.each([
    ['schedule_post', 0], ['schedule_post', 1], ['post_now', 0], ['post_now', 1],
  ] as const)('a delayed %s cannot recreate a post unscheduled while it waited (%i prior cancellations)', async (name, priorCancellations) => {
    const { person, claude, draft } = await ready();
    const now = name === 'post_now';
    const args = now ? draft.reviewed : { ...draft.reviewed, publishAt: inHours(0.5) };
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const scheduleAndUnschedule = async () => {
      const scheduled = await tool(claude.token, name, args);
      expect(scheduled.isError, scheduled.text).toBe(false);
      const [post] = await livePosts(draft.id);
      const canceled = await tool(claude.token, 'unschedule_post', { id: post!.id });
      expect(canceled.isError, canceled.text).toBe(false);
    };
    if (priorCancellations) await scheduleAndUnschedule();

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const readFirst = vi.fn(async () => {
      await readGate;
      return { absent: [] };
    });
    const schedulePublish = vi.fn(queue.schedulePublish);
    const delayed = scheduleForAssistant({
      db: handle.db, queue: { schedulePublish }, mailer: api.mailer, appUrl: api.config.appUrl, readFirst,
    }, assistant, args, now);
    try {
      await waitFor(async () => readFirst.mock.calls[0], 5_000, 10);
      await scheduleAndUnschedule();
      const undoNotices = () => api.mailer.sent.filter((message) => message.to === person.email && message.text.includes('/undo/'));
      const emailCount = api.mailer.sent.length;
      const countAt = new Date(Date.now() + 60_000);
      const countBefore = await assistantPostsToday(handle.db, person.accountId, countAt);

      releaseRead();
      const repeat = await delayed;

      expect.soft(repeat.refused, repeat.sentence).toBe(true);
      expect.soft(repeat.sentence).toContain('Check the post in Builtiz');
      expect.soft(repeat.data).toBeUndefined();
      expect.soft((await handle.db.select({ status: posts.status }).from(posts).where(eq(posts.draftId, draft.id))).map((post) => post.status))
        .toEqual(Array(priorCancellations + 1).fill('canceled'));
      expect.soft(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, name))).toHaveLength(priorCancellations + 1);
      expect.soft(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'unschedule_post'))).toHaveLength(priorCancellations + 1);
      expect.soft(await handle.db.select().from(undoLinks).where(eq(undoLinks.draftId, draft.id))).toHaveLength(priorCancellations + 1);
      expect.soft(undoNotices()).toHaveLength(priorCancellations + 1);
      expect.soft(api.mailer.sent).toHaveLength(emailCount);
      expect.soft(await assistantPostsToday(handle.db, person.accountId, countAt)).toBe(countBefore);
      expect.soft(schedulePublish).not.toHaveBeenCalled();
    } finally {
      releaseRead();
      await Promise.allSettled([delayed]);
    }
  });

  it('a Disconnect that holds the assistant\'s row while a schedule waits wins: nothing is written', async () => {
    const { claude, draft } = await ready();
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      await client.query('select id from assistants where id = $1 for update', [claude.id]);
      const call = tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: inHours(3) });
      // The call waits on the row; then Disconnect writes and lets go.
      await untilWaitingOnALock();
      await client.query('update assistants set disconnected_at = now() where id = $1', [claude.id]);
      await client.query('commit');
      const done = await call;
      expect(done.isError).toBe(true);
      expect(done.text).toMatch(/^This AI assistant is no longer connected to Builtiz\. Nothing was scheduled\./);
      expect(await livePosts(draft.id)).toHaveLength(0);
    } finally {
      client.release();
    }
  });

  it('the same schedule_post after the assistant unscheduled it itself is a new request', async () => {
    const { claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    await tool(claude.token, 'schedule_post', args);
    const [post] = await livePosts(draft.id);
    await tool(claude.token, 'unschedule_post', { id: post!.id });
    // A stored receipt from before destination history was tracked can still prove a singleton destination.
    await handle.db.update(assistantActions).set({ answer: sql`${assistantActions.answer} - 'destinationHistory'` })
      .where(eq(assistantActions.tool, 'unschedule_post'));
    const again = await tool(claude.token, 'schedule_post', args);
    expect(again.isError, again.text).toBe(false);
    const [next] = await livePosts(draft.id);
    expect(next!.id).not.toBe(post!.id);
    expect((await tool(claude.token, 'unschedule_post', { id: next!.id })).isError).toBe(false);
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    expect(await livePosts(draft.id)).toHaveLength(1);
  });

  it('a partial retry cannot hide the person canceling a destination from the first receipt', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'first.test');
    const b = await socialAccount(person, 'second.test');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const firstPosts = await livePosts(draft.id);
    const a1 = firstPosts.find((post) => post.socialAccountId === a)!;
    const b1 = firstPosts.find((post) => post.socialAccountId === b)!;
    expect((await tool(claude.token, 'unschedule_post', { id: a1.id })).isError).toBe(false);
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const a2 = (await livePosts(draft.id)).find((post) => post.socialAccountId === a)!;
    expect(a2.id).not.toBe(a1.id);
    await person.agent.post(`/api/posts/${b1.id}/cancel`).set('x-builtiz-client', 'web').expect(200);
    expect((await tool(claude.token, 'unschedule_post', { id: a2.id })).isError).toBe(false);

    const repeat = await tool(claude.token, 'schedule_post', args);
    expect.soft(repeat.isError, repeat.text).toBe(true);
    expect(repeat.text).toContain('Check the post in Builtiz');
    expect(await livePosts(draft.id)).toHaveLength(0);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(2);
  });

  it.each(['same', 'other'] as const)('a later web cancellation after the assistant unschedules (%s account)', async (account) => {
    const { person, social, claude, draft } = await ready();
    const destination = account === 'same' ? social : await socialAccount(person, 'other.test');
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const [original] = await livePosts(draft.id);
    expect((await tool(claude.token, 'unschedule_post', { id: original!.id })).isError).toBe(false);

    await person.agent.post(`/api/drafts/${draft.id}/schedule`).set('x-builtiz-client', 'web')
      .send({ revision: draft.revision, publishAt: inHours(4), socialAccountIds: [destination] }).expect(201);
    const [replacement] = await livePosts(draft.id);
    expect(replacement!.id).not.toBe(original!.id);
    await person.agent.post(`/api/posts/${replacement!.id}/cancel`).set('x-builtiz-client', 'web').expect(200);

    const repeat = await tool(claude.token, 'schedule_post', args);
    if (account === 'same') {
      expect(repeat.isError, repeat.text).toBe(true);
      expect(repeat.text).toContain('Check the post in Builtiz');
      expect(await livePosts(draft.id)).toHaveLength(0);
    } else {
      expect(repeat.isError, repeat.text).toBe(false);
      expect((await livePosts(draft.id)).map((post) => post.socialAccountId)).toEqual([social]);
    }
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(account === 'same' ? 1 : 2);
  });

  it.each(['moved', 'moved then canceled', 'moved then reselected', 'moved then reselected with legacy receipt'] as const)('cannot recreate the original destination after a web replacement was %s', async (change) => {
    const { person, social, claude, draft } = await ready();
    const other = await socialAccount(person, 'other.test');
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const [original] = await livePosts(draft.id);
    expect((await tool(claude.token, 'unschedule_post', { id: original!.id })).isError).toBe(false);

    await person.agent.post(`/api/drafts/${draft.id}/schedule`).set('x-builtiz-client', 'web')
      .send({ revision: draft.revision, publishAt: inHours(4), socialAccountIds: [social] }).expect(201);
    const [replacement] = await livePosts(draft.id);
    await person.agent.patch(`/api/posts/${replacement!.id}`).set('x-builtiz-client', 'web')
      .send({ socialAccountId: other }).expect(200);
    if (change === 'moved then canceled') {
      await person.agent.post(`/api/posts/${replacement!.id}/cancel`).set('x-builtiz-client', 'web').expect(200);
    }

    if (change.includes('reselected')) {
      const selected = await person.agent.put(`/api/drafts/${draft.id}/social-accounts`).set('x-builtiz-client', 'web')
        .send({ socialAccountIds: [other, social] }).expect(200);
      expect(selected.body.revision).toBe(draft.revision);
      if (change.includes('legacy')) {
        await handle.db.update(assistantActions).set({ answer: sql`${assistantActions.answer} - 'selectionVersion'` })
          .where(eq(assistantActions.tool, 'unschedule_post'));
      }
    }

    const retried = await tool(claude.token, 'schedule_post', args);
    expect(retried.isError, retried.text).toBe(true);
    expect(retried.text).toContain('Check the post in Builtiz');
    expect(retried.data).toEqual({});
    expect((await livePosts(draft.id)).map((post) => post.id)).toEqual(change === 'moved then canceled' ? [] : [replacement!.id]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);

    // A new time or a deliberate repeat outside the receipt window still uses the explicitly reviewed account.
    if (change === 'moved then canceled') {
      await handle.db.update(assistantActions).set({ createdAt: sql`now() - interval '11 minutes'` })
        .where(eq(assistantActions.tool, 'schedule_post'));
    }
    const fresh = await tool(claude.token, 'schedule_post', change === 'moved then canceled' ? args : { ...args, publishAt: inHours(5) });
    expect(fresh.isError, fresh.text).toBe(false);
    expect((await livePosts(draft.id)).filter((post) => post.socialAccountId === social)).toHaveLength(1);
  });

  it.each(['current', 'legacy'] as const)('web schedule and cancellation queued before assistant unschedule prevent its retry (%s receipt)', async (receipt) => {
    const { person, social, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const [original] = await livePosts(draft.id);
    const scheduled = person.agent.post(`/api/drafts/${draft.id}/schedule`).set('x-builtiz-client', 'web')
      .send({ revision: draft.revision, publishAt: inHours(4), socialAccountIds: [social] }).expect(201);
    const canceled = person.agent.post(`/api/drafts/${draft.id}/cancel`).set('x-builtiz-client', 'web').expect(200);

    const client = await handle.pool.connect();
    const requests: PromiseLike<unknown>[] = [];
    try {
      await client.query('begin');
      await client.query('select id from drafts where id = $1 for key share', [draft.id]);
      const waiting = async (count: number) => waitFor(async () => {
        const { rows } = await handle.pool.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        if (rows[0].n >= count) return true;
      }, 2_000, 20);

      // Start the whole-draft writes in order while both need the draft lock.
      requests.push(scheduled.then((result) => result));
      await waiting(1);
      requests.push(canceled.then((result) => result));
      await waiting(2);
      // The assistant unschedules one post without taking the whole-draft lock.
      expect((await tool(claude.token, 'unschedule_post', { id: original!.id })).isError).toBe(false);
    } finally {
      await client.query('rollback');
      client.release();
      await Promise.all(requests);
    }
    const all = await handle.db.select().from(posts).where(eq(posts.draftId, draft.id));
    const replacement = all.find((post) => post.id !== original!.id)!;
    expect(replacement.status).toBe('canceled');
    expect(replacement.createdAt.getTime()).toBeLessThan(all.find((post) => post.id === original!.id)!.canceledAt!.getTime());
    expect(replacement.canceledAt!.getTime()).toBeLessThan(all.find((post) => post.id === original!.id)!.canceledAt!.getTime());
    if (receipt === 'legacy') {
      await handle.db.update(assistantActions).set({ answer: sql`${assistantActions.answer} - 'destinationHistory'` })
        .where(eq(assistantActions.tool, 'unschedule_post'));
    }
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('an earlier assistant unschedule cannot override a later web cancellation of the restored post', async () => {
    const { person, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    expect((await tool(claude.token, 'schedule_post', args)).isError).toBe(false);
    const [post] = await livePosts(draft.id);
    expect((await tool(claude.token, 'unschedule_post', { id: post!.id })).isError).toBe(false);
    await person.agent.post(`/api/posts/${post!.id}/restore`).expect(200);
    await person.agent.post(`/api/posts/${post!.id}/cancel`).set('x-builtiz-client', 'web').expect(200);
    const repeat = await tool(claude.token, 'schedule_post', args);
    expect.soft(repeat.isError, repeat.text).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
  });

  it('the 5 minutes are checked again by the database clock after waiting for the draft', async () => {
    const { claude, draft } = await ready();
    const client = await handle.pool.connect();
    try {
      await client.query('begin');
      await client.query('select id from drafts where id = $1 for update', [draft.id]);
      // Just over 5 minutes away when sent; under 5 minutes once the draft is free.
      const call = tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: new Date(Date.now() + 5 * 60_000 + 1_000).toISOString() });
      await untilWaitingOnALock();
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await client.query('commit');
      const done = await call;
      expect(done.isError).toBe(true);
      expect(done.text).toMatch(/^That time is less than 5 minutes away\. Nothing was scheduled\./);
      expect(await livePosts(draft.id)).toHaveLength(0);
    } finally {
      client.release();
    }
  });

  it.each(['account', 'time', 'approval', 'canceled', 'deleted', 'one canceled', 'plan hold'] as const)('checks the first answer after settlement changes the post (%s)', async (change) => {
    const person = await api.person();
    const social = await socialAccount(person);
    const targets = change === 'one canceled' ? [social, await socialAccount(person, 'second.test')] : [social];
    const claude = await connect(person, { socialAccountIds: targets });
    const draft = await newDraft(claude.token, targets);
    const other = await socialAccount(person, 'private.test');
    const assistant = { id: claude.id, name: 'Claude', canPost: true, connected: true, accountId: person.accountId, userId: person.userId };
    const args = { ...draft.reviewed, publishAt: inHours(0.5) };
    const settled = async () => {
      const post = (await livePosts(draft.id)).find((one) => one.socialAccountId === social)!;
      const endpoint = `/api/posts/${post.id}`;
      if (change === 'account') await person.agent.patch(endpoint).send({ socialAccountId: other }).expect(200);
      if (change === 'time') await person.agent.patch(endpoint).send({ publishAt: inHours(4), ifSocialAccountId: social }).expect(200);
      if (change === 'approval') {
        // A fresh approval can change only the images, leaving words, time and destination alone.
        await handle.db.update(posts).set({ approvedAt: sql`${posts.approvedAt} + interval '1 second'` }).where(eq(posts.id, post.id));
      }
      if (change === 'canceled' || change === 'one canceled') await cancelMany(handle.db, person.accountId, [post.id]);
      if (change === 'deleted') await handle.db.delete(posts).where(eq(posts.id, post.id));
      if (change === 'plan hold') await handle.db.update(posts).set({ status: 'on_hold', problem: 'needs_plan' }).where(eq(posts.id, post.id));
      return true;
    };
    const first = await scheduleForAssistant({ db: handle.db, queue, mailer: api.mailer, appUrl: api.config.appUrl, settled }, assistant, args, false);
    const again = await tool(claude.token, 'schedule_post', args);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
    expect(await livePosts(draft.id)).toHaveLength(change === 'canceled' || change === 'deleted' ? 0 : 1);
    const notices = api.mailer.sent.filter((mail) => mail.to === person.email && mail.text.includes('/undo/'));
    expect(notices).toHaveLength(change === 'deleted' || change === 'canceled' ? 0 : 1);
    if (change === 'plan hold') {
      expect(notices[0]!.text).toContain('your plan does not cover it');
      expect(first.sentence).toContain("the person's plan does not cover it");
      expect(first.data?.posts).toEqual([expect.objectContaining({ state: 'on_hold' })]);
      expect(again.text).toBe(first.sentence);
      return;
    }
    expect(first.refused, first.sentence).toBe(true);
    expect(first.sentence).toContain('Check the post in Builtiz');
    expect(first.data).toBeUndefined();
    expect(again.isError).toBe(true);
    for (const name of ['private.test', 'ada.test', 'second.test', other]) expect(first.sentence).not.toContain(name);
    if (notices[0]) {
      const notice = notices[0].text;
      expect(notice).toContain('press Undo');
      for (const name of ['private.test', 'ada.test', 'second.test', other, 'We shipped dark mode.']) expect(notice).not.toContain(name);
      const [, id, token] = notice.match(/\/undo\/(\S+)#(\S+)/)!;
      const stopped = await api.browser().post(`/api/undo-links/${id}`).send({ token });
      expect(stopped.body.outcome).toBe('undone');
      expect(await livePosts(draft.id)).toHaveLength(0);
    }
  });

  it.each(['schedule_post', 'post_now'] as const)('a replay after moving a post to a private account never confirms either account (%s)', async (name) => {
    const { person, claude, draft } = await ready();
    const other = await socialAccount(person, 'private.test');
    const args = name === 'post_now' ? draft.reviewed : { ...draft.reviewed, publishAt: inHours(3) };
    const done = await tool(claude.token, name, args);
    expect(done.isError, done.text).toBe(false);
    const [post] = await livePosts(draft.id);
    const messages = api.mailer.sent.length;
    await person.agent.patch(`/api/posts/${post!.id}`).send({ socialAccountId: other }).expect(200);

    const again = await tool(claude.token, name, args);
    expect(await livePosts(draft.id)).toMatchObject([{ id: post!.id, socialAccountId: other }]);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, name))).toHaveLength(1);
    expect(api.mailer.sent).toHaveLength(messages);
    expect(again.isError, again.text).toBe(true);
    expect(again.text).toContain('Check the post in Builtiz');
    expect(again.data).toEqual({});
    for (const privateValue of ['ada.test', 'private.test', other]) expect(again.text).not.toContain(privateValue);
  });

  it('a replay after two approved accounts swap posts checks each pair, even on the same network', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'first.test');
    const b = await socialAccount(person, 'second.test');
    const spare = await socialAccount(person, 'spare.test');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const done = await tool(claude.token, 'schedule_post', args);
    expect(done.isError, done.text).toBe(false);
    const retry = { ...args, socialAccountIds: [b, a.toUpperCase()] };
    expect(await tool(claude.token, 'schedule_post', retry)).toEqual(done);
    const scheduled = await livePosts(draft.id);
    const first = scheduled.find((post) => post.socialAccountId === a)!;
    const second = scheduled.find((post) => post.socialAccountId === b)!;
    for (const [id, socialAccountId] of [[first.id, spare], [second.id, a], [first.id, b]]) {
      await person.agent.patch(`/api/posts/${id}`).send({ socialAccountId }).expect(200);
    }
    const again = await tool(claude.token, 'schedule_post', retry);
    expect(again.isError, again.text).toBe(true);
    expect(again.data).toEqual({});
    expect(await livePosts(draft.id)).toHaveLength(2);
    // Older actions have no stored pairs. A set of two approved IDs cannot prove where each post went.
    await handle.db.update(assistantActions).set({ answer: sql`${assistantActions.answer} - 'destinations'` }).where(eq(assistantActions.tool, 'schedule_post'));
    expect((await tool(claude.token, 'schedule_post', retry)).isError).toBe(true);
    expect(await handle.db.select().from(assistantActions).where(eq(assistantActions.tool, 'schedule_post'))).toHaveLength(1);
  });

  it.each(['time', 'words'] as const)('a replay after a change to the scheduled %s asks for a fresh check', async (change) => {
    const { person, social, claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const done = await tool(claude.token, 'schedule_post', args);
    expect(done.isError, done.text).toBe(false);
    const [post] = await livePosts(draft.id);
    if (change === 'time') {
      await person.agent.patch(`/api/posts/${post!.id}`).send({ publishAt: inHours(4), ifSocialAccountId: social }).expect(200);
    } else {
      const edit = await person.agent.patch(`/api/drafts/${draft.id}`).send({ text: 'Different words', revision: draft.revision }).expect(200);
      await person.agent.post(`/api/posts/${post!.id}/update`).send({ revision: edit.body.revision, reviewed: [{ postId: post!.id, socialAccountId: social }] }).expect(200);
    }
    const again = await tool(claude.token, 'schedule_post', args);
    expect(await livePosts(draft.id)).toHaveLength(1);
    expect(again.isError, again.text).toBe(true);
    expect(again.text).toContain('Check the post in Builtiz');
    expect(again.data).toEqual({});
  });

  it('a repeat is refused when the person moved back only the second of two posts', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'ada.test');
    const b = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const draft = await newDraft(claude.token, [a, b]);
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    await tool(claude.token, 'schedule_post', args);
    const second = (await livePosts(draft.id)).find((post) => post.socialAccountId === b)!;
    await person.agent.post(`/api/posts/${second.id}/cancel`).set('x-builtiz-client', 'web').expect((answer) => expect(answer.status).toBeLessThan(300));
    const again = await tool(claude.token, 'schedule_post', args);
    expect(again.text).toContain('Check the post in Builtiz');
    expect(await livePosts(draft.id)).toHaveLength(1);
  });

  it('a repeat after the post went out says so, never "nothing is posted yet"', async () => {
    const { claude, draft } = await ready();
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    await tool(claude.token, 'schedule_post', args);
    await handle.db.update(posts).set({ status: 'posted' }).where(eq(posts.draftId, draft.id));
    const again = await tool(claude.token, 'schedule_post', args);
    expect(again.text).toMatch(/^You already asked for this, and Builtiz did it\. Nothing else was scheduled\./);
  });

  it('"already scheduled" names only the social accounts sent', async () => {
    const person = await api.person();
    const a = await socialAccount(person, 'ada.test');
    const b = await socialAccount(person, 'ada', 'mastodon');
    const claude = await connect(person, { socialAccountIds: [a, b] });
    const made = await person.agent.post('/api/drafts').send({ text: 'Mine.' }).expect(201);
    await handle.db.update(socialAccounts).set({ status: 'needs_reconnecting' }).where(eq(socialAccounts.id, b));
    await person.agent.post(`/api/drafts/${made.body.id}/schedule`).send({ revision: made.body.revision, publishAt: inHours(30), socialAccountIds: [a, b] }).expect(201);
    const done = await tool(claude.token, 'schedule_post', { draftId: made.body.id, revision: made.body.revision, publishAt: inHours(3), socialAccountIds: [b] });
    expect(done.text).toMatch(/^This draft is already scheduled for .+ on @ada on Mastodon\. Nothing else was scheduled\./);
    expect(done.text).not.toContain('@ada.test');
  });

  it('the same id in capitals is the same call', async () => {
    const { claude, draft } = await ready();
    const at = inHours(3);
    const first = await tool(claude.token, 'schedule_post', { ...draft.reviewed, publishAt: at });
    const second = await tool(claude.token, 'schedule_post', { ...draft.reviewed, draftId: draft.id.toUpperCase(), publishAt: at });
    expect(second).toEqual(first);
  });
});

describe('the sweep', () => {
  it('forgets records past 90 days and Undo links a week past their end, and keeps the rest', async () => {
    const { person, claude, draft } = await ready();
    await tool(claude.token, 'post_now', draft.reviewed);
    await handle.db.insert(assistantActions).values({ accountId: person.accountId, assistantId: claude.id, tool: 'schedule_post', requestHash: 'old', outcome: 'scheduled', answer: {}, createdAt: sql`now() - interval '91 days'` as never });
    expect(await forgetOldAssistantActions(handle.db)).toBe(1);
    expect(await forgetEndedUndoLinks(handle.db)).toBe(0);
    await handle.db.update(undoLinks).set({ expiresAt: sql`now() - interval '8 days'` });
    expect(await forgetEndedUndoLinks(handle.db)).toBe(1);
    expect((await handle.db.select().from(assistantActions)).length).toBeGreaterThan(0);
  });
});

describe('grouped undo through MCP', () => {
  async function twoDestinations() {
    const person = await api.person();
    const targets = [await socialAccount(person, 'first.test'), await socialAccount(person, 'second.test', 'x')];
    const assistant = await connect(person, { socialAccountIds: targets });
    const draft = await newDraft(assistant.token, targets);
    const args = { ...draft.reviewed, publishAt: inHours(3) };
    const reviewInput = { ...args, assistant: assistant.id, mode: 'schedule' };
    const review = await person.agent.post('/api/assistants/review').send(reviewInput).expect(200);
    expect(review.body).toMatchObject({ ready: true, confirmation: expect.any(String) });
    await person.agent.post('/api/assistants/confirm-review').send({ ...reviewInput, snapshot: review.body.confirmation }).expect(200);
    const actions = await handle.db.select({ id: assistantActions.id }).from(assistantActions)
      .where(and(eq(assistantActions.assistantId, assistant.id), eq(assistantActions.draftId, draft.id), eq(assistantActions.tool, 'schedule_post')));
    expect(actions).toHaveLength(1);
    const receipt = { submissionId: actions[0]!.id };
    const read = () => tool(assistant.token, 'get_delivery', receipt);
    const undo = () => tool(assistant.token, 'undo_delivery', receipt);
    const scheduled = await read();
    expect(scheduled.data.posts).toMatchObject(targets.map(socialAccountId => ({ socialAccountId, canUndo: true })));
    expect(scheduled.data.posts).toHaveLength(2);
    const ids = scheduled.data.posts.map((post: { id: string }) => post.id) as [string, string];
    return { person, assistant, draft, targets, args, receipt, read, undo, ids };
  }

  it('undoes two destinations once across concurrent calls and refuses a scheduling replay', async () => {
    const { undo, read, ids, assistant, args, draft } = await twoDestinations();
    const calls = await Promise.all([undo(), undo()]);
    expect(calls.map((call) => call.data.undone.length).sort()).toEqual([0, 2]);
    expect(calls.flatMap((call) => call.data.undone).sort()).toEqual([...ids].sort());
    expect((await read()).data.posts).toMatchObject([{ state: 'unscheduled', canUndo: false }, { state: 'unscheduled', canUndo: false }]);
    expect((await tool(assistant.token, 'schedule_post', args)).isError).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(0);
  });

  it('keeps the receipt private from a second assistant on the same account', async () => {
    const { person, targets, receipt, draft } = await twoDestinations();
    const peer = await connect(person, { name: 'Other', socialAccountIds: targets });
    for (const name of ['get_delivery', 'undo_delivery']) {
      const denied = await tool(peer.token, name, receipt);
      expect(denied.isError, denied.text).toBe(true);
      expect(denied.data.posts).toBeUndefined();
    }
    expect(await livePosts(draft.id)).toHaveLength(2);
  });

  it('keeps a claimed delivery and reports the same outcome to both callers', async () => {
    const { ids, undo, read, draft } = await twoDestinations();
    let requests!: ReturnType<typeof undo>[];
    await inTransaction(handle.db, async ({ db }) => {
      await db.update(posts).set({ status: 'publishing', attempts: 1 }).where(eq(posts.id, ids[0]));
      requests = [undo(), undo()];
      await untilWaitingOnALock();
    });
    const calls = await Promise.all(requests);
    expect(calls.flatMap((call) => call.data.undone)).toEqual([ids[1]]);
    for (const result of [...calls, await read()]) {
      expect(result.data.posts).toMatchObject([{ state: 'posting', canUndo: false }, { state: 'unscheduled', canUndo: false }]);
    }
    expect(await livePosts(draft.id)).toMatchObject([{ id: ids[0], status: 'publishing' }]);
  });

  it('respects narrower access and refuses a reordered retry after access returns', async () => {
    const { person, assistant, targets, draft, args, undo, read } = await twoDestinations();
    const change = async (selected: string[]) => {
      const listed = await person.agent.get('/api/assistants').expect(200);
      const { name, address, canPost, socialAccountIds } = listed.body.find((one: { id: string }) => one.id === assistant.id);
      return person.agent.patch(`/api/assistants/${assistant.id}/access`).send({
        expectedAccess: { name, address, canPost, socialAccountIds }, socialAccountIds: selected,
      }).expect(200);
    };
    await change([targets[0]!]);
    expect((await read()).data.posts.filter((post: { canUndo: boolean }) => post.canUndo)).toHaveLength(1);
    expect((await undo()).data.undone).toHaveLength(1);
    expect(await livePosts(draft.id)).toMatchObject([{ socialAccountId: targets[1], status: 'scheduled' }]);
    await change(targets);
    const retry = await tool(assistant.token, 'schedule_post', {
      ...args, socialAccountIds: [...targets].reverse(), publishAt: args.publishAt.replace('Z', '+00:00'),
    });
    expect(retry.isError, retry.text).toBe(true);
    expect(retry.text).toMatch(/check|draft|cancel|unschedul/i);
    expect(await livePosts(draft.id)).toMatchObject([{ socialAccountId: targets[1], status: 'scheduled' }]);
  });

  it('disables undo on both accounts when the person switches to drafts only', async () => {
    const { person, assistant, read, undo, draft } = await twoDestinations();
    await person.agent.patch(`/api/assistants/${assistant.id}`).send({ canPost: false }).expect(200);
    expect((await read()).data.posts).toMatchObject([{ canUndo: false }, { canUndo: false }]);
    expect((await undo()).isError).toBe(true);
    expect(await livePosts(draft.id)).toHaveLength(2);
  });
});
