import { createAnalytics, posthogDeleter, posthogTransport, sendEvent, useAnalytics, type DeleterSetup } from '@builtiz/analytics';
import { startPostHogStandIn, type PostHogStandIn } from '@builtiz/analytics/testing';
import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { accounts, assistants, assistantSocialAccounts, authUsers, createDb, connectStarts, deletedAccounts, earlyAccessSignups, memberships, posts, savedChoices, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
import type { MediaUpload } from '@builtiz/contracts';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paddleProvider } from '../src/billing/paddle.js';
import { standInSubscription } from './paddle-stand-in.js';
import { deleteAccount, deleteAgain, deleteAnalytics, planNotEnded, storageForDeletion } from '../src/delete-account.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, schedulePost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * How each table in the database holds a person's rows, as one count for an account ($1), its people ($2, their
 * ids as text) and the address they sign in with ($3). `null`: the table holds nothing of one person (Builtiz's own
 * bookkeeping). A new table fails the first test until it is added here, so nobody adds a table that the
 * delete command forgets.
 */
const TABLES: Record<string, string | null> = {
  accounts: 'select count(*) from accounts where id = $1',
  memberships: 'select count(*) from memberships where account_id = $1 or user_id::text = any($2)',
  auth_users: 'select count(*) from auth_users where id::text = any($2) or email = $3',
  auth_sessions: 'select count(*) from auth_sessions where user_id::text = any($2)',
  auth_sign_in_methods: 'select count(*) from auth_sign_in_methods where user_id::text = any($2)',
  // A password-reset link keeps whose it is as the person's id, its purpose hashed.
  auth_one_time_codes: `select count(*) from auth_one_time_codes where value = any($2) or (case when pg_input_is_valid(value, 'jsonb') then value::jsonb ->> 'userId' end) = any($2)`,
  drafts: 'select count(*) from drafts where account_id = $1',
  draft_texts: 'select count(*) from draft_texts t join drafts d on d.id = t.draft_id where d.account_id = $1',
  draft_versions: 'select count(*) from draft_versions v join drafts d on d.id = v.draft_id where d.account_id = $1',
  draft_social_accounts: 'select count(*) from draft_social_accounts x join drafts d on d.id = x.draft_id where d.account_id = $1',
  media: 'select count(*) from media where account_id = $1',
  draft_media: 'select count(*) from draft_media x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_media_choices: 'select count(*) from draft_media_choices x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_media_networks: 'select count(*) from draft_media_networks x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_network_details: 'select count(*) from draft_network_details x join drafts d on d.id = x.draft_id where d.account_id = $1',
  post_media: 'select count(*) from post_media x join posts p on p.id = x.post_id where p.account_id = $1',
  posts: 'select count(*) from posts where account_id = $1',
  post_engagement_observations: 'select count(*) from post_engagement_observations where account_id = $1',
  publish_attempts: 'select count(*) from publish_attempts a join posts p on p.id = a.post_id where p.account_id = $1',
  social_accounts: 'select count(*) from social_accounts where account_id = $1',
  social_account_secrets: 'select count(*) from social_account_secrets s join social_accounts a on a.id = s.social_account_id where a.account_id = $1',
  connect_starts: 'select count(*) from connect_starts where account_id = $1',
  saved_choices: 'select count(*) from saved_choices where account_id = $1',
  early_access_signups: 'select count(*) from early_access_signups where email = $3',
  // AI assistants: what one may do, and the sign-in library's tokens and yes for it.
  assistants: 'select count(*) from assistants where account_id = $1',
  assistant_social_accounts: 'select count(*) from assistant_social_accounts x join assistants a on a.id = x.assistant_id where a.account_id = $1',
  assistant_actions: 'select count(*) from assistant_actions where account_id = $1',
  undo_links: 'select count(*) from undo_links where account_id = $1',
  // What the account paid for: ended at the provider first, then deleted with the account.
  subscriptions: 'select count(*) from subscriptions where account_id = $1',
  sandbox_checkouts: 'select count(*) from sandbox_checkouts where account_id = $1',
  checkout_transactions: 'select count(*) from checkout_transactions where account_id = $1',
  auth_oauth_refresh_tokens: 'select count(*) from auth_oauth_refresh_tokens where user_id::text = any($2)',
  auth_oauth_access_tokens: 'select count(*) from auth_oauth_access_tokens where user_id::text = any($2)',
  auth_oauth_consents: 'select count(*) from auth_oauth_consents where user_id::text = any($2)',
  // A terminal's sign-in code (builtiz login): it names the person once they allowed or refused it.
  auth_device_codes: 'select count(*) from auth_device_codes where user_id::text = any($2)',
  // An assistant's own description of itself (shared by everyone who connects it), what tokens are for, used client
  // proofs, and the keys that sign tokens: none names a person. Registered apps nobody allowed go after a day.
  auth_oauth_clients: null,
  auth_oauth_resources: null,
  auth_oauth_client_resources: null,
  auth_oauth_client_assertions: null,
  auth_signing_keys: null,
  // Counted apart: the log of deletions holds the deleted account's id on purpose.
  deleted_accounts: null,
  // A caller's tries: `auth_rate_limits` keyed by the raw IP address and the sign-in page (the sign-in library's; it
  // resets a row on that caller's next try, with no fixed lifetime), `early_access_limits` by an HMAC of the IP.
  // Neither names an account or email, so a deletion cannot find one person's rows there.
  auth_rate_limits: null,
  early_access_limits: null,
  // Counts of calls (call-limit.ts): a key holds an account's or an assistant's id (random, and the log of deletions
  // keeps a deleted account's id anyway), or an HMAC of a caller's address or of an address a sign-in email went to, with a number.
  // No email as written, no content; a row is deleted two days after its window began, an email's an hour after.
  call_limits: null,
  // Builtiz's own: when its background jobs ran, its app at each Mastodon server, and servers it holds posts for.
  job_runs: null,
  server_apps: null,
  held_networks: null,
  // The free tool's list: a Mastodon server's limit and when it was read, never who asked.
  mastodon_server_limits: null,
  // Each webhook the payment provider sent: kept, its account emptied (`on delete set null`), with no payload or
  // person data, so the record of what was received stands. The test below checks the account is gone from it.
  billing_events: null,
  // Stored files still to remove from storage: a key each, and nothing of a person. A deleted account's files are
  // written here by the deletion itself (the test below checks them).
  storage_deletions: null,
};

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: BlueskyStandIn;
let networks: Networks;
let adaDid: string;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startBlueskyStandIn();
  adaDid = stand.addAccount('ada.test', 'adaa-pass-word-aone', 'Ada').did;
  stand.addAccount('bo.test', 'boob-pass-word-btwo', 'Bo');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${serverApps}, ${earlyAccessSignups}, ${deletedAccounts}, storage_deletions cascade`);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

interface Owner {
  accountId: string;
  userIds: string[];
  email: string;
}
const ownerOf = (person: TestPerson): Owner => ({ accountId: person.accountId, userIds: [person.userId], email: person.email });

/** Every table's count of one owner's rows. */
async function rowsOf(owner: Owner): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [table, query] of Object.entries(TABLES)) {
    if (!query) continue;
    // Each query reads only the values it needs; Postgres wants every one of the three used, so a prefix names them.
    const result = await handle.pool.query(`with owner as (select $1::uuid, $2::text[], $3::text) ${query}`, [owner.accountId, owner.userIds, owner.email]);
    counts[table] = Number(result.rows[0].count);
  }
  return counts;
}

/** Every table's whole row count, to prove nothing outside the deleted account changed. */
async function totals(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of Object.keys(TABLES)) counts[table] = Number((await handle.pool.query(`select count(*) from ${table}`)).rows[0].count);
  return counts;
}

/** Waits until some connection is blocked by `holder` (a backend pid), so a race test proves the wait happened. */
async function someoneWaitsOnALock(holder: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const waiting = await handle.pool.query(`select count(*) from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [holder]);
    if (Number(waiting.rows[0].count) > 0) return;
    if (Date.now() > deadline) throw new Error('Nothing waited on a lock.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A person with something in every table that can hold their rows: what a real account has after a few weeks. */
async function busyPerson(blueskyHandle: string, appPassword: string): Promise<TestPerson> {
  const person = await api.person();
  // A second signed-in device.
  await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'correct horse battery' }).expect(200);
  // A password-reset link waiting.
  await api.browser().post('/api/auth/request-password-reset').send({ email: person.email }).expect(200);
  // A connected Bluesky account, a post scheduled to it, and a saved choice naming it.
  const connected = await person.agent.post('/api/social-accounts/bluesky').send({ handle: blueskyHandle, appPassword }).expect(200);
  const socialAccountId: string = connected.body.account.id;
  const draft = await person.agent.post('/api/drafts').send({ title: 'Launch', text: 'Shipped today.' }).expect(201);
  await person.agent.put(`/api/drafts/${draft.body.id}/social-accounts`).send({ socialAccountIds: [socialAccountId] }).expect(200);
  // Bluesky's own, shorter words.
  const saved = await person.agent.patch(`/api/drafts/${draft.body.id}`).send({ revision: draft.body.revision, versions: { bluesky: 'Shipped.' } }).expect(200);
  await person.agent
    .post(`/api/drafts/${draft.body.id}/schedule`)
    .send({ revision: saved.body.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString() })
    .expect(201);
  // A post on the test network, with an attempt, as a posted one has.
  await schedulePost(person, { text: 'Second post.', publishAt: new Date(Date.now() + 7_200_000) });
  const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, person.accountId)).limit(1);
  await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome) values ($1, 'done', 'posted')`, [post!.id]);
  await handle.pool.query(
    `insert into post_engagement_observations (account_id, post_id, hour, observed_at, network, counts)
     select account_id, id, date_trunc('hour', now()), now(), network, '{"likes": 3}'::jsonb
     from posts where account_id = $1 and social_account_id = $2`,
    [person.accountId, socialAccountId],
  );
  // Two images: one stored and on the draft (chosen for Bluesky) and on a post, one whose upload never finished.
  const stored = await handle.pool.query(`insert into media (account_id, content_type, bytes, width, height, etag, storage_key, small_key, received_at, uploaded_at) values ($1, 'image/jpeg', 10, 1, 1, 'e', $2, $3, now(), now()) returning id`, [person.accountId, `images/${randomUUID()}.jpg`, `small/${randomUUID()}.jpg`]);
  await handle.pool.query(`insert into media (account_id) values ($1)`, [person.accountId]);
  await handle.pool.query(`insert into draft_media (draft_id, media_id, position) values ($1, $2, 0)`, [draft.body.id, stored.rows[0].id]);
  await handle.pool.query(`insert into draft_media_choices (draft_id, network, mode) values ($1, 'bluesky', 'chosen')`, [draft.body.id]);
  await handle.pool.query(`insert into draft_network_details (draft_id, network, details) values ($1, 'youtube', '{"videoTitle":"A"}')`, [draft.body.id]);
  await handle.pool.query(`insert into draft_media_networks (draft_id, network, media_id) values ($1, 'bluesky', $2)`, [draft.body.id, stored.rows[0].id]);
  await handle.pool.query(`insert into post_media (post_id, media_id, position) values ($1, $2, 0)`, [post!.id, stored.rows[0].id]);
  await handle.db.insert(savedChoices).values({ id: randomUUID(), accountId: person.accountId, name: 'Everywhere', socialAccountIds: [socialAccountId] });
  await handle.db.insert(connectStarts).values({ accountId: person.accountId, network: 'linkedin', stateHash: randomUUID() });
  await handle.pool.query(
    `insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, 'ctm_x', 'builder', 'month', 'canceled', now())`,
    [person.accountId, `sub_${randomUUID()}`],
  );
  await handle.pool.query(`insert into billing_events (provider, provider_env, event_id, event_type, occurred_at, account_id, outcome) values ('paddle', 'sandbox', $1, 'subscription.created', now(), $2, 'applied')`, [`evt_${randomUUID()}`, person.accountId]);
  await handle.pool.query(
    "insert into checkout_transactions (account_id, provider, provider_env, provider_transaction_id, plan, billing_interval) values ($1, 'paddle', 'sandbox', $2, 'builder', 'month')",
    [person.accountId, `txn_${randomUUID()}`],
  );
  // An AI assistant allowed on the account, with its tokens, as the library keeps them.
  const clientId = `https://assistant-${randomUUID()}.test/client.json`;
  await handle.pool.query(`insert into auth_oauth_clients (client_id, redirect_addresses) values ($1, '{https://assistant.test/cb}')`, [clientId]);
  const [assistant] = await handle.db.insert(assistants).values({ accountId: person.accountId, userId: person.userId, clientId, name: 'Claude', clientAddress: 'assistant.test', canPost: true }).returning();
  await handle.db.insert(assistantSocialAccounts).values({ assistantId: assistant!.id, socialAccountId });
  await handle.pool.query(`insert into auth_oauth_consents (client_id, user_id, scopes) values ($1, $2, '{drafts}')`, [clientId, person.userId]);
  await handle.pool.query(`insert into auth_device_codes (device_code, user_code, user_id, expires_at, status) values ($1, $2, $3, now() + interval '10 minutes', 'approved')`, [randomUUID(), randomUUID().slice(0, 8), person.userId]);
  const refresh = await handle.pool.query(`insert into auth_oauth_refresh_tokens (token_hash, client_id, user_id, scopes) values ($1, $2, $3, '{drafts}') returning id`, [randomUUID(), clientId, person.userId]);
  await handle.pool.query(`insert into auth_oauth_access_tokens (token_hash, client_id, user_id, refresh_token_id, scopes) values ($1, $2, $3, $4, '{drafts}')`, [randomUUID(), clientId, person.userId, refresh.rows[0].id]);
  // A draft the assistant wrote, the record of that call, and a sign-in code still waiting to be exchanged.
  const written = await handle.pool.query(`insert into drafts (account_id, assistant_id, proposed_publish_at) values ($1, $2, now() + interval '1 day') returning id`, [person.accountId, assistant!.id]);
  await handle.pool.query(`insert into assistant_actions (account_id, assistant_id, tool, request_hash, draft_id, outcome, answer) values ($1, $2, 'create_draft', 'h', $3, 'drafted', '{}')`, [person.accountId, assistant!.id, written.rows[0].id]);
  // The Undo link an assistant's email carries.
  await handle.pool.query(`insert into undo_links (account_id, draft_id, post_ids, token_hash, expires_at) values ($1, $2, '{}', 'h', now() + interval '1 hour')`, [person.accountId, written.rows[0].id]);
  await handle.pool.query(`insert into auth_one_time_codes (purpose_and_owner, value, expires_at) values ($1, $2, now() + interval '10 minutes')`, [randomUUID(), JSON.stringify({ type: 'authorization_code', query: {}, userId: person.userId })]);
  // On the launch list too, before the account was made.
  await handle.db.insert(earlyAccessSignups).values({ email: person.email, consentText: 'Builtiz emails you once when it opens.' });
  return person;
}

const CHECKOUT_PRICE = 'pri_' + 'a'.repeat(26);
const SUBSCRIPTION_ID = 'sub_' + 'a'.repeat(26);
const CUSTOMER_ID = 'ctm_' + 'a'.repeat(26);

function deletionBilling(fetch: typeof globalThis.fetch) {
  return paddleProvider({
    env: 'sandbox', apiKey: 'unused-fixture-key', apiUrl: 'https://paddle.invalid', webhookSecrets: [],
    prices: { [CHECKOUT_PRICE]: { plan: 'builder', billingInterval: 'month' } }, foundingDiscounts: [],
  }, fetch);
}

async function seedPendingCheckout(person: TestPerson, transactionId: string | null) {
  await handle.pool.query(
    "insert into sandbox_checkouts (account_id, plan, billing_interval, provider_transaction_id) values ($1, 'builder', 'month', $2)",
    [person.accountId, transactionId],
  );
  if (transactionId) await handle.pool.query(
    "insert into checkout_transactions (account_id, provider, provider_env, provider_transaction_id, plan, billing_interval) values ($1, 'paddle', 'sandbox', $2, 'builder', 'month')",
    [person.accountId, transactionId],
  );
}

async function seedPayingSubscription(person: TestPerson) {
  await handle.pool.query(
    "insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, $3, 'builder', 'month', 'active', now())",
    [person.accountId, SUBSCRIPTION_ID, CUSTOMER_ID],
  );
}

function boundSubscription(person: TestPerson, over: Parameters<typeof standInSubscription>[2] = {}): Response {
  return Response.json({ data: standInSubscription(CHECKOUT_PRICE, person.accountId, {
    id: SUBSCRIPTION_ID, customer_id: CUSTOMER_ID, ...over,
  }) });
}

function paidCheckout(transactionId: string): Response {
  return Response.json({ data: {
    id: transactionId, status: 'completed', subscription_id: SUBSCRIPTION_ID, customer_id: CUSTOMER_ID,
    collection_mode: 'automatic', items: [{ quantity: 1, price: { id: CHECKOUT_PRICE } }],
  } });
}

function draftCheckout(person: TestPerson, transactionId: string): Response {
  return Response.json({ data: {
    id: transactionId, status: 'draft', custom_data: { account_id: person.accountId },
    customer_id: null, subscription_id: null, discount_id: null, currency_code: 'USD', collection_mode: 'automatic',
    payments: [],
    items: [{ quantity: 1, price: {
      id: CHECKOUT_PRICE, status: 'active', unit_price: { amount: '2900', currency_code: 'USD' },
      billing_cycle: { interval: 'month', frequency: 1 }, trial_period: null,
    } }],
    details: { line_items: [{ price_id: CHECKOUT_PRICE, quantity: 1, proration: null, unit_totals: { subtotal: '2900' } }] },
  } });
}

describe('delete-account', () => {
  it('preserves a paid checkout whose subscription has not been recorded yet', async () => {
    const person = await api.person();
    const transactionId = 'txn_' + 'a'.repeat(26);
    await seedPendingCheckout(person, transactionId);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(paidCheckout(transactionId));
    const billing = deletionBilling(providerFetch);
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing });
    expect(report.kind).toBe('plan_not_ended');
    expect((await rowsOf(ownerOf(person))).checkout_transactions).toBe(1);
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET']);
  });

  it('cancels an open checkout only with confirmation and verifies the same transaction before deletion', async () => {
    const person = await api.person();
    const id = 'txn_' + 'b'.repeat(26);
    await seedPendingCheckout(person, id);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(Response.json({ data: {
        id, status: 'canceled', custom_data: { account_id: person.accountId }, customer_id: null, subscription_id: null,
      } }));
    const billing = deletionBilling(providerFetch);
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: false, billing })).kind).toBe('would_delete');
    expect(providerFetch).not.toHaveBeenCalled();
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: true, billing })).kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET', 'PATCH']);
    expect(JSON.parse(String(providerFetch.mock.calls[2]?.[1]?.body))).toEqual({ status: 'canceled' });
  });

  it('ends a checkout’s paid, bound subscription before deleting', async () => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(paidCheckout(id))
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) })).kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/transactions/${id}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}/cancel`, 'POST'],
    ]);
  });

  it.each(['matching customer', 'changed customer', 'failed closure'] as const)('handles a separate draft checkout and active plan with %s', async (result) => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(result === 'failed closure'
        ? Response.json({ error: { code: 'not_found' } }, { status: 404 })
        : Response.json({ data: {
          id, status: 'canceled', custom_data: { account_id: person.accountId }, customer_id: null, subscription_id: null,
        } }));
    if (result === 'changed customer') providerFetch.mockResolvedValueOnce(boundSubscription(person, { customer_id: 'ctm_' + 'z'.repeat(26) }));
    if (result === 'matching customer') providerFetch
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));

    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    if (result === 'matching customer') {
      expect(report.kind).toBe('deleted');
    } else {
      expect(report).toMatchObject({ kind: 'plan_not_ended', reason: result === 'failed closure' ? 'checkout_pending' : 'failed' });
      expect((await rowsOf(ownerOf(person))).checkout_transactions).toBe(1);
      expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
    }
    const transaction = `https://paddle.invalid/transactions/${id}`;
    const subscription = `https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`;
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [transaction, 'GET'],
      [subscription, 'GET'],
      [transaction, 'GET'],
      [transaction, 'PATCH'],
      ...(result === 'failed closure' ? [] : [[subscription, 'GET']]),
      ...(result === 'matching customer' ? [[`${subscription}/cancel`, 'POST']] : []),
    ]);
  });

  it.each([
    { defect: 'subscription', checkout: false },
    { defect: 'customer', checkout: false },
    { defect: 'subscription', checkout: true },
    { defect: 'customer', checkout: true },
    { defect: 'customer', checkout: 'draft' },
  ] as const)('preserves the account for a mismatched provider $defect with checkout=$checkout', async ({ defect, checkout }) => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    if (checkout) await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>();
    if (checkout) providerFetch.mockResolvedValueOnce(checkout === 'draft' ? draftCheckout(person, id) : paidCheckout(id));
    providerFetch.mockResolvedValueOnce(Response.json({ data: standInSubscription(CHECKOUT_PRICE, person.accountId, {
      id: defect === 'subscription' ? 'sub_' + 'z'.repeat(26) : SUBSCRIPTION_ID,
      customer_id: defect === 'customer' ? 'ctm_' + 'z'.repeat(26) : CUSTOMER_ID,
    }) }));

    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) }))
      .toEqual({ kind: 'plan_not_ended', accountId: person.accountId, reason: 'failed', world: 'sandbox' });
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      ...(checkout ? [[`https://paddle.invalid/transactions/${id}`, 'GET']] : []),
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
  });

  it.each(['active', 'canceled', 'missing'] as const)('verifies a 404 cancellation against a %s subscription read', async (status) => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const missing = () => Response.json({ error: { code: 'not_found' } }, { status: 404 });
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(status === 'missing'
        ? missing()
        : boundSubscription(person, { status, canceled_at: status === 'canceled' ? '2026-01-01T00:00:00.000Z' : null }));
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    expect(report.kind).toBe(status === 'canceled' ? 'deleted' : 'plan_not_ended');
    if (status === 'missing' && report.kind === 'plan_not_ended') {
      expect(planNotEnded(report)).toContain('Verify that the subscription and customer match');
      expect(planNotEnded(report)).toContain('If either is missing or differs, stop');
    }
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}/cancel`, 'POST'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(status === 'canceled' ? 0 : 1);
  });

  it('deletes after verifying that the original subscription already ended', async () => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    expect(report.kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(0);
  });

  it.each(['different subscription', 'different customer', 'missing stop', 'future stop'] as const)('keeps the account when cancellation proves %s', async (defect) => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(boundSubscription(person));
    const cancelNow = vi.fn(async () => ({
      id: defect === 'different subscription' ? 'sub_' + 'z'.repeat(26) : SUBSCRIPTION_ID,
      customerId: defect === 'different customer' ? 'ctm_' + 'z'.repeat(26) : CUSTOMER_ID,
      accountId: person.accountId, status: 'canceled' as const, priceId: CHECKOUT_PRICE,
      currentPeriodStartsAt: null, currentPeriodEndsAt: null, endsAt: null,
      discountId: null, discountEndsAt: null, updatedAt: new Date(),
      stoppedAt: defect === 'missing stop' ? null : new Date(defect === 'future stop' ? '2099-01-01' : '2026-01-01'),
    }));
    const billing = { ...deletionBilling(providerFetch), cancelNow };
    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing }))
      .toEqual({ kind: 'plan_not_ended', accountId: person.accountId, reason: 'failed', world: 'sandbox' });
    expect(cancelNow).toHaveBeenCalledExactlyOnceWith(SUBSCRIPTION_ID);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
  });

  it.each([null, '2099-01-01T00:00:00.000Z'])('preserves a completed checkout when its locally canceled subscription end is %s', async (stoppedAt) => {
    const person = await api.person();
    const id = 'txn_' + 'd'.repeat(26);
    await seedPendingCheckout(person, id);
    await handle.pool.query(
      "insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, stopped_at, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, $3, 'builder', 'month', 'canceled', $4, now())",
      [person.accountId, SUBSCRIPTION_ID, CUSTOMER_ID, stoppedAt],
    );
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(paidCheckout(id));
    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) }))
      .toMatchObject({ kind: 'plan_not_ended', reason: 'checkout_pending' });
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET']);
  });

  it('refuses a new reservation made while the prior checkout is being checked', async () => {
    const person = await api.person();
    const id = 'txn_' + 'e'.repeat(26);
    await seedPendingCheckout(person, id);
    let reached!: () => void;
    let finish!: () => void;
    const checked = new Promise<void>((resolve) => { reached = resolve; });
    const receipt = new Promise<void>((resolve) => { finish = resolve; });
    const providerFetch = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      reached();
      await receipt;
      return Response.json({ data: { id, status: 'canceled' } });
    });
    const deletion = deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    try {
      await checked;
      await handle.pool.query("update sandbox_checkouts set provider_transaction_id = null, created_at = clock_timestamp() where account_id = $1", [person.accountId]);
    } finally {
      finish();
    }
    expect(await deletion).toMatchObject({ kind: 'plan_not_ended', reason: 'checkout_pending' });
    expect((await rowsOf(ownerOf(person))).sandbox_checkouts).toBe(1);
  });

  it('will not delete a restored account again while checkout creation is unconfirmed', async () => {
    const person = await api.person();
    await seedPendingCheckout(person, null);
    await handle.db.insert(deletedAccounts).values({ accountId: person.accountId, deletedAt: new Date() });
    const providerFetch = vi.fn<typeof fetch>();
    const billing = deletionBilling(providerFetch);
    expect(await deleteAgain(handle.db, networks, { confirm: true, billing })).toMatchObject({ found: 1, deleted: 0, planNotEnded: 1 });
    expect((await rowsOf(ownerOf(person))).sandbox_checkouts).toBe(1);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it('knows how every table holds a person, so a new table cannot be forgotten', async () => {
    const result = await handle.pool.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
    const inDatabase = result.rows.map((row: { table_name: string }) => row.table_name).sort();
    expect(inDatabase).toEqual(Object.keys(TABLES).sort());
  });

  it("deletes every row of one account and never one of another's", async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    const adaCheckout = 'txn_' + 'x'.repeat(26);
    await seedPendingCheckout(ada, adaCheckout);
    await seedPendingCheckout(bo, 'txn_' + 'y'.repeat(26));
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ data: { id: adaCheckout, status: 'canceled' } }));
    const adaBefore = await rowsOf(ownerOf(ada));
    const boBefore = await rowsOf(ownerOf(bo));
    // Every table that can hold Ada's rows holds some, so the test proves something for each one.
    for (const [table, count] of Object.entries(adaBefore)) expect(count, table).toBeGreaterThan(0);
    const signOut = vi.spyOn(networks.connectors.bluesky, 'signOut');
    const totalBefore = await totals();
    const adaFiles = (await handle.pool.query(`select 'uploads/' || id::text as key from media where account_id = $1 union all select storage_key from media where account_id = $1 and storage_key is not null union all select small_key from media where account_id = $1 and small_key is not null`, [ada.accountId])).rows.map((row: { key: string }) => row.key);
    expect(adaFiles).toHaveLength(4);

    // The dry run marks no file.
    await deleteAccount(handle.db, networks, ada.email, { confirm: false });
    expect((await handle.pool.query('select count(*) from storage_deletions')).rows[0].count).toBe('0');

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true, billing: deletionBilling(providerFetch) });

    expect(report.kind).toBe('deleted');
    if (report.kind !== 'deleted') return;
    expect(report.accountId).toBe(ada.accountId);
    // Ada's stored files, and no one else's, are written down to be removed from storage.
    const marked = (await handle.pool.query('select storage_key from storage_deletions')).rows.map((row: { storage_key: string }) => row.storage_key);
    expect(marked.sort()).toEqual(adaFiles.sort());
    // Each whole table lost exactly Ada's rows, and the tables that hold no one's rows did not change.
    const totalAfter = await totals();
    for (const table of Object.keys(TABLES)) {
      const expected = table === 'deleted_accounts' ? 1 : table === 'storage_deletions' ? adaFiles.length : TABLES[table] ? -(adaBefore[table] ?? 0) : 0;
      expect(totalAfter[table]! - totalBefore[table]!, table).toBe(expected);
    }
    // The report counts what went, table by table, and names nothing else.
    for (const [table, count] of Object.entries(adaBefore)) expect(report.removed[table] ?? 0, table).toBe(count);
    expect(JSON.stringify(report)).not.toContain(ada.email);
    expect(report.signIns).toBe(1);
    expect(report.signedOut).toBe(1);

    const adaAfter = await rowsOf(ownerOf(ada));
    for (const [table, count] of Object.entries(adaAfter)) expect(count, table).toBe(0);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);

    // The network was asked to end Ada's sign-in only.
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut.mock.calls[0]![0].networkAccountId).toBe(adaDid);

    // The log holds the account's id and when, and when PostHog's copy went: nothing else.
    const log = await handle.pool.query('select * from deleted_accounts');
    expect(log.rows).toHaveLength(1);
    expect(Object.keys(log.rows[0]).sort()).toEqual(['account_id', 'analytics_deleted_at', 'deleted_at']);
    expect(log.rows[0].account_id).toBe(ada.accountId);

    // Ada's browser is signed out; Bo's still works, with Bo's post.
    await ada.agent.get('/api/me').expect(401);
    const boPosts = await bo.agent.get('/api/posts?view=scheduled').expect(200);
    expect(boPosts.body.posts.map((post: { socialAccount: { handle: string } }) => post.socialAccount.handle)).toEqual(['bo.test', 'bo.test']);
  });

  it('changes nothing without --confirm, and says what it would remove', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    const signOut = vi.spyOn(networks.connectors.bluesky, 'signOut');

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: false });

    expect(report.kind).toBe('would_delete');
    if (report.kind !== 'would_delete') return;
    for (const [table, count] of Object.entries(before)) expect(report.removed[table] ?? 0, table).toBe(count);
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
    expect(signOut).not.toHaveBeenCalled();
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(0);
  });

  it('finds the account whatever the capitals and spaces of the address', async () => {
    const ada = await api.person();
    const report = await deleteAccount(handle.db, networks, `  ${ada.email.toUpperCase()} `, { confirm: true });
    expect(report.kind).toBe('deleted');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(0);
  });

  it('deletes nothing while a post of the account is being sent, and says to run it again', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.accountId, ada.accountId));

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    expect(report.kind).toBe('busy');
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it('waits for a claim the worker is making, then refuses instead of deleting under it', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, ada.accountId)).limit(1);
    // The worker's claim, caught between its update and its commit.
    const worker = await handle.pool.connect();
    const workerPid: number = (await worker.query('select pg_backend_pid() as pid')).rows[0].pid;
    await worker.query('begin');
    await worker.query(`update posts set status = 'publishing' where id = $1`, [post!.id]);
    const deleting = deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await someoneWaitsOnALock(workerPid);
    await worker.query('commit');
    worker.release();

    expect((await deleting).kind).toBe('busy');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
  });

  it('waits for a draft being added at the same moment, then deletes it too', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const draftsBefore = (await rowsOf(ownerOf(ada))).drafts!;
    const writer = await handle.pool.connect();
    const writerPid: number = (await writer.query('select pg_backend_pid() as pid')).rows[0].pid;
    await writer.query('begin');
    await writer.query(`insert into drafts (account_id) values ($1)`, [ada.accountId]);
    const deleting = deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await someoneWaitsOnALock(writerPid);
    await writer.query('commit');
    writer.release();

    const report = await deleting;
    expect(report.kind).toBe('deleted');
    // Counted after the wait: only the early lock on the account makes the new draft part of the count.
    if (report.kind === 'deleted') expect(report.removed.drafts).toBe(draftsBefore + 1);
    for (const [table, count] of Object.entries(await rowsOf(ownerOf(ada)))) expect(count, table).toBe(0);
  });

  it('answers busy, deleting nothing, when another change holds a row past the lock timeout', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    const impatient = createDb(testDatabaseUrl(), 2, 'delete-account-test', { lockTimeoutMs: 200 });
    const holder = await handle.pool.connect();
    await holder.query('begin');
    await holder.query(`select id from accounts where id = $1 for update`, [ada.accountId]);
    try {
      expect(await deleteAccount(impatient.db, networks, ada.email, { confirm: true })).toEqual({ kind: 'busy', accountId: null });
    } finally {
      await holder.query('rollback');
      holder.release();
      await impatient.pool.end();
    }
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it('deletes nothing where it cannot end the network sign-ins (no TOKEN_KEYS), and the dry run says so too', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    expect((await deleteAccount(handle.db, { ...networks, keys: undefined }, ada.email, { confirm: false })).kind).toBe('no_keys');
    const report = await deleteAccount(handle.db, { ...networks, keys: undefined }, ada.email, { confirm: true });
    expect(report.kind).toBe('no_keys');
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it("deletes nothing when one person asks to delete an account another person shares", async () => {
    const ada = await api.person();
    const [other] = await handle.db.insert(authUsers).values({ email: 'colleague@builtiz.test', name: '' }).returning();
    await handle.db.insert(memberships).values({ userId: other!.id, accountId: ada.accountId });
    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    expect(report).toEqual({ kind: 'shared', accountId: ada.accountId });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
  });

  it('leaves the worker nothing to claim once the account is deleted', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, ada.accountId)).limit(1);
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    // The claim the worker makes for a due post: a conditional update that now finds no row.
    const claimed = await handle.pool.query(`update posts set status = 'publishing' where id = $1 and status = 'scheduled' returning id`, [post!.id]);
    expect(claimed.rowCount).toBe(0);
  });

  it('is safe to run twice: the second time finds no account and changes nothing', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    const boBefore = await rowsOf(ownerOf(bo));
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    const again = await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    expect(again.kind).toBe('no_account');
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(1);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);
  });

  it('removes an address that is only on the launch list, and logs no account', async () => {
    await handle.db.insert(earlyAccessSignups).values({ email: 'list-only@builtiz.test', consentText: 'Builtiz emails you once when it opens.' });
    await handle.db.insert(earlyAccessSignups).values({ email: 'someone-else@builtiz.test', consentText: 'Builtiz emails you once when it opens.' });

    const report = await deleteAccount(handle.db, networks, 'List-Only@builtiz.test', { confirm: true });

    expect(report).toEqual({ kind: 'no_account', removed: { early_access_signups: 1 } });
    const left = await handle.db.select({ email: earlyAccessSignups.email }).from(earlyAccessSignups);
    expect(left).toEqual([{ email: 'someone-else@builtiz.test' }]);
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(0);
  });

  it('deletes nothing when the address matches two people in different capitals', async () => {
    await handle.db.insert(authUsers).values({ email: 'Twin@builtiz.test', name: '' });
    await handle.db.insert(authUsers).values({ email: 'twin@builtiz.test', name: '' });
    expect(await deleteAccount(handle.db, networks, 'twin@builtiz.test', { confirm: true })).toEqual({ kind: 'ambiguous' });
    expect(await handle.db.select().from(authUsers)).toHaveLength(2);
  });

  it('deletes a person who signed up but has no account yet', async () => {
    const [user] = await handle.db.insert(authUsers).values({ email: 'half@builtiz.test', name: '' }).returning();
    const report = await deleteAccount(handle.db, networks, 'half@builtiz.test', { confirm: true });
    expect(report.kind).toBe('deleted');
    expect(await handle.db.select().from(authUsers).where(eq(authUsers.id, user!.id))).toHaveLength(0);
  });

  it('after a restore, deletes again every logged account the backup brought back, and only those', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    // A copy of Ada's account as a backup holds it, put back after her deletion.
    const backup = await handle.pool.query(`select * from auth_users where id = $1`, [ada.userId]);
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await handle.db.insert(accounts).values({ id: ada.accountId });
    await handle.pool.query(`insert into auth_users (id, name, email) values ($1, $2, $3)`, [ada.userId, backup.rows[0].name, backup.rows[0].email]);
    await handle.db.insert(memberships).values({ userId: ada.userId, accountId: ada.accountId });
    const boBefore = await rowsOf(ownerOf(bo));

    const dry = await deleteAgain(handle.db, networks, { confirm: false });
    expect(dry).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);

    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 1, deleted: 1, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    for (const [table, count] of Object.entries(await rowsOf(ownerOf(ada)))) expect(count, table).toBe(0);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);
    // Still one line in the log: the same account, with the time of its latest deletion.
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(1);

    // Without TOKEN_KEYS a restored account with a network sign-in is refused, and stays as it is.
    await handle.db.insert(accounts).values({ id: ada.accountId }).onConflictDoNothing();
    await handle.db.insert(socialAccounts).values({ accountId: ada.accountId, network: 'bluesky', networkAccountId: 'did:plc:back', handle: 'ada.test' }).returning().then(async ([row]) => {
      await handle.pool.query(`insert into social_account_secrets (social_account_id, secrets) values ($1, 'sealed')`, [row!.id]);
    });
    expect(await deleteAgain(handle.db, { ...networks, keys: undefined }, { confirm: true })).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 1, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
    await handle.db.delete(accounts).where(eq(accounts.id, ada.accountId));

    // With nothing brought back, it finds nothing.
    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 0, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
  });
});

/**
 * What PostHog holds goes with the account (stress cases 12 and 13), against a stand-in PostHog over real HTTP. The
 * keys are made up and shaped like no real one.
 */
describe('delete-account and PostHog', () => {
  let posthog: PostHogStandIn;
  let setup: DeleterSetup;
  const noWait = { waitMs: 0 };

  beforeAll(async () => {
    posthog = await startPostHogStandIn();
    setup = { kind: 'on', deleter: posthogDeleter({ key: 'test-personal-key', projectId: '7', apiHost: posthog.url }) };
  });
  afterAll(async () => {
    await posthog.close();
  });
  beforeEach(() => {
    posthog.received.length = 0;
    posthog.deleteAnswer = { status: 202 };
  });

  const deletions = () => posthog.received.filter((call) => call.kind === 'delete');
  const analyticsDeletedAt = async (accountId: string) =>
    (await handle.db.select({ at: deletedAccounts.analyticsDeletedAt }).from(deletedAccounts).where(eq(deletedAccounts.accountId, accountId)))[0]?.at;

  it("asks PostHog once, after the commit, for the account's person, events and recordings, and records its yes", async () => {
    const ada = await api.person();
    const bo = await api.person();
    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    expect(report.kind).toBe('deleted');
    expect(deletions()).toEqual([]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();

    const result = await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait });
    expect(result).toEqual({ kind: 'done', waiting: 1, again: 0, off: 0, deleted: 1, offDeleted: 0, failed: 0, failure: null, waitedMs: 0 });
    expect(deletions()).toEqual([{ kind: 'delete', projectId: '7', distinctIds: [ada.accountId], deleteEvents: true, deleteRecordings: true, authorization: 'Bearer test-personal-key' }]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    expect(deletions().flatMap((call) => call.distinctIds)).not.toContain(bo.accountId);

    // Asked again, nothing waits.
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait })).toMatchObject({ waiting: 0 });
    expect(deletions()).toHaveLength(1);
  });

  it('leaves the row waiting when PostHog refuses, and --analytics asks again for every row still waiting', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    posthog.deleteAnswer = { status: 503 };
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait })).toEqual({
      kind: 'done',
      waiting: 1,
      again: 0,
      off: 0,
      deleted: 0,
      offDeleted: 0,
      failed: 1,
      failure: 'HTTP 503',
      waitedMs: 0,
    });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();

    // `--analytics` without --confirm only counts.
    posthog.deleteAnswer = { status: 202 };
    posthog.received.length = 0;
    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 2, again: 0, off: 0 });
    expect(posthog.received).toEqual([]);

    // `--analytics --confirm`: both, in one call.
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ kind: 'done', waiting: 2, deleted: 2, failed: 0 });
    expect(deletions()).toHaveLength(1);
    expect(deletions()[0]!.distinctIds.sort()).toEqual([ada.accountId, bo.accountId].sort());
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    expect(await analyticsDeletedAt(bo.accountId)).toBeInstanceOf(Date);
  });

  it('asks PostHog nothing in a dry run', async () => {
    const ada = await api.person();
    expect((await deleteAccount(handle.db, networks, ada.email, { confirm: false, analytics: setup })).kind).toBe('would_delete');
    expect(await deleteAnalytics(handle.db, setup, { confirm: false, accountIds: [ada.accountId] })).toEqual({ kind: 'would_delete', waiting: 0, again: 0, off: 0 });
    expect(posthog.received).toEqual([]);
  });

  it('deletes nothing, in the dry run too, where POSTHOG_KEY is set without the key that deletes there', async () => {
    const ada = await api.person();
    const missing: DeleterSetup = { kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] };
    for (const confirm of [false, true]) {
      expect(await deleteAccount(handle.db, networks, ada.email, { confirm, analytics: missing })).toEqual({ kind: 'no_analytics_keys', names: ['POSTHOG_PERSONAL_API_KEY'] });
    }
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
    expect(await deleteAnalytics(handle.db, missing, { confirm: true })).toEqual({ kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] });
    expect(posthog.received).toEqual([]);
  });

  it('asks nothing without POSTHOG_KEY, and leaves the row for a host that has it', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: { kind: 'off' } });
    expect(await deleteAnalytics(handle.db, { kind: 'off' }, { confirm: true, accountIds: [ada.accountId] })).toEqual({ kind: 'off' });
    expect(posthog.received).toEqual([]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
  });

  it('waits out what may still be on its way since the deletion, by the database clock, and not again for an old one', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 60_000, sleep });
    expect(slept).toHaveLength(1);
    expect(slept[0]).toBeGreaterThan(50_000);
    expect(slept[0]).toBeLessThanOrEqual(60_000);

    const bo = await api.person();
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    await handle.pool.query(`update deleted_accounts set deleted_at = now() - interval '2 minutes' where account_id = $1`, [bo.accountId]);
    slept.length = 0;
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [bo.accountId], waitMs: 60_000, sleep });
    expect(slept).toEqual([]);
  });

  it('asks again after a restore brought the account back and it was deleted again', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait });
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    // A restored account waits for --again, not for PostHog.
    await handle.db.insert(accounts).values({ id: ada.accountId });
    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 0, again: 0, off: 0 });
    await handle.pool.query(`update deleted_accounts set deleted_at = now() - interval '3 days' where account_id = $1`, [ada.accountId]);
    expect(await deleteAgain(handle.db, networks, { confirm: true, analytics: setup })).toMatchObject({ found: 1, deleted: 1 });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
    // Deleted again just now: the wait counts from the new deletion, not the first one, days ago.
    const slept: number[] = [];
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, waitMs: 60_000, sleep: async (ms) => void slept.push(ms) })).toMatchObject({ waiting: 1, deleted: 1 });
    expect(slept[0]).toBeGreaterThan(50_000);
    // Without the deleting key, --again refuses every account it found.
    await handle.db.insert(accounts).values({ id: ada.accountId });
    expect(await deleteAgain(handle.db, networks, { confirm: true, analytics: { kind: 'missing', names: ['POSTHOG_PROJECT_ID'] } })).toMatchObject({ found: 1, deleted: 0, noAnalyticsKeys: 1, noTokenKeys: 0, refused: 0 });
    await handle.db.delete(accounts).where(eq(accounts.id, ada.accountId));
  });

  it('marks only the deletion PostHog was asked about: one deleted again meanwhile keeps waiting', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    // While it waits, a restore brings the account back and --again deletes it again.
    const sleep = async () => {
      await handle.db.insert(accounts).values({ id: ada.accountId });
      await deleteAgain(handle.db, networks, { confirm: true, analytics: setup });
    };
    const result = await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 60_000, sleep });
    expect(result).toMatchObject({ waiting: 1, deleted: 0, failed: 1, failure: 'deleted again meanwhile' });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ waiting: 1, deleted: 1 });
  });

  it('asks again for a week after PostHog said yes, without stretching the week, and not after', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait });
    const yes = await analyticsDeletedAt(ada.accountId);
    await handle.pool.query(`update deleted_accounts set analytics_deleted_at = now() - interval '8 days' where account_id = $1`, [bo.accountId]);
    posthog.received.length = 0;

    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 0, again: 1, off: 0 });
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ waiting: 0, again: 1, deleted: 1, failed: 0 });
    expect(deletions().flatMap((call) => call.distinctIds)).toEqual([ada.accountId]);
    expect(await analyticsDeletedAt(ada.accountId)).toEqual(yes);
  });

  it('records each batch PostHog accepts, even when a later one is refused', async () => {
    const rows = Array.from({ length: 1_001 }, () => randomUUID());
    await handle.pool.query(`insert into deleted_accounts (account_id, deleted_at) select unnest($1::uuid[]), now() - interval '1 hour'`, [rows]);
    let calls = 0;
    const halfway: DeleterSetup = {
      kind: 'on',
      deleter: { deletePersons: async () => (++calls === 1 ? { deleted: true } : { deleted: false, kind: 'HTTP 500' }) },
    };
    expect(await deleteAnalytics(handle.db, halfway, { confirm: true, ...noWait })).toMatchObject({ waiting: 1_001, deleted: 1_000, failed: 1, failure: 'HTTP 500' });
    const left = await handle.pool.query(`select count(*)::int as n from deleted_accounts where analytics_deleted_at is null`);
    expect(left.rows[0].n).toBe(1);
  });

  it('lets an event sent just before the deletion reach PostHog before the delete, and drops one sent after', async () => {
    const analytics = createAnalytics({ transport: posthogTransport('test-project-key', { fetch: posthog.fetch }) });
    const before = useAnalytics(analytics);
    try {
      const ada = await api.person();
      sendEvent(handle.db, ada.accountId, 'social_account_disconnected', { network: 'bluesky' }, { seed: `${ada.accountId}:1`, at: new Date() });
      // Its gate (one read of the account) is done before the deletion starts, as for an event sent a moment earlier.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
      sendEvent(handle.db, ada.accountId, 'social_account_disconnected', { network: 'bluesky' }, { seed: `${ada.accountId}:2`, at: new Date() });
      // The flush interval and a little more: what the full wait covers, without its retries.
      await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 6_500 });
      await analytics.shutdown(2_000);
      // The sign-up sends its own events too; these two are the disconnects.
      const disconnects = posthog.received.map((call, at) => ({ at, n: call.kind === 'events' ? call.events.filter((e) => e === 'social_account_disconnected').length : 0 }));
      const deleteAt = posthog.received.findIndex((call) => call.kind === 'delete');
      expect(deleteAt).toBeGreaterThan(0);
      expect(disconnects.filter((d) => d.at < deleteAt).reduce((sum, d) => sum + d.n, 0)).toBe(1);
      expect(disconnects.filter((d) => d.at > deleteAt).reduce((sum, d) => sum + d.n, 0)).toBe(0);
      expect(posthog.received.slice(deleteAt + 1)).toEqual([]);
    } finally {
      useAnalytics(before);
    }
  });
});

describe('delete-account while a video is uploading', () => {
  const PART = 64 * 1024;
  let files: StorageStandIn;
  let storage: Storage;
  let videos: TestApp;
  let videoNetworks: Networks;

  beforeAll(async () => {
    files = await startStorageStandIn({ minPartBytes: PART });
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    videoNetworks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, VIDEO_OFFERED: 'on' });
    videos = await testApp(handle, queue, { storage, networks: videoNetworks, videoPartBytes: PART });
  });
  afterAll(async () => {
    await videos.close();
    await files.stop();
  });

  const startVideo = async (person: TestPerson) => (await person.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body as MediaUpload;
  /** Sends the first part again: 200 while the upload is open in storage, 404 once it was stopped. */
  const sendPart = async (upload: MediaUpload) => (await fetch(upload.parts![0]!.url, { method: 'PUT', body: new Uint8Array(10) })).status;

  it('stops the parts already sent before the rows that name them go, the dry run stops none', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    // Removed by the person, its parts not yet stopped by the sweep: they go too.
    const removed = await startVideo(ada);
    expect(await sendPart(open)).toBe(200);
    expect(await sendPart(removed)).toBe(200);
    await ada.agent.delete(`/api/media/${removed.media.id}`).expect(204);
    const bo = await videos.person();
    const kept = await startVideo(bo);

    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: false, storage })).kind).toBe('would_delete');
    expect(await sendPart(open)).toBe(200);

    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).kind).toBe('deleted');
    expect(await sendPart(open)).toBe(404);
    expect(await sendPart(removed)).toBe(404);
    // Another account's upload is left alone.
    expect(await sendPart(kept)).toBe(200);
  });

  it('refuses where the bucket is wrong, and deletes nothing: only an upload storage no longer has counts as stopped', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    const wrong = createStorage({ endpoint: files.url, bucket: 'no-such-bucket', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    await expect(deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage: wrong })).rejects.toThrow();
    expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
    expect(await sendPart(open)).toBe(200);
    // Stopped once already: storage answers it has no such upload, and that is done.
    const { upload_id: uploadId } = (await handle.pool.query('select upload_id from media where id = $1', [open.media.id])).rows[0];
    await storage.stopParts(`uploads/${open.media.id}`, uploadId);
    await storage.stopParts(`uploads/${open.media.id}`, uploadId);
  });

  it('stops nothing for good when storage fails on one upload: the account stays, and a second run deletes it', async () => {
    const ada = await videos.person();
    const first = await startVideo(ada);
    const second = await startVideo(ada);
    // Every try at the second upload fails (the client tries 3 times).
    files.failNext(new RegExp(`^DELETE /files/uploads/${second.media.id}$`), 500, 3);
    await expect(deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).rejects.toThrow();
    expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
    expect(await sendPart(second)).toBe(200);
    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).kind).toBe('deleted');
    expect(await sendPart(first)).toBe(404);
    expect(await sendPart(second)).toBe(404);
  });

  it('after a restore, --again stops a restored account’s open upload, and counts no storage on its own', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    // Logged as deleted, and brought back by a restore with its upload still open in storage.
    await handle.pool.query(`insert into deleted_accounts (account_id, deleted_at) values ($1, now())`, [ada.accountId]);
    expect(await deleteAgain(handle.db, videoNetworks, { confirm: true })).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 1, refused: 0, failed: 0 });
    expect(await sendPart(open)).toBe(200);
    expect(await deleteAgain(handle.db, videoNetworks, { confirm: true, storage })).toEqual({ found: 1, deleted: 1, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    expect(await sendPart(open)).toBe(404);
  });

  it('keeps a restored account identifier and storage failure out of --again logs', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    await handle.pool.query(`insert into deleted_accounts (account_id, deleted_at) values ($1, now())`, [ada.accountId]);
    files.failNext(new RegExp(`^DELETE /files/uploads/${open.media.id}import { createAnalytics, posthogDeleter, posthogTransport, sendEvent, useAnalytics, type DeleterSetup } from '@builtiz/analytics';
import { startPostHogStandIn, type PostHogStandIn } from '@builtiz/analytics/testing';
import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { accounts, assistants, assistantSocialAccounts, authUsers, createDb, connectStarts, deletedAccounts, earlyAccessSignups, memberships, posts, savedChoices, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
import type { MediaUpload } from '@builtiz/contracts';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paddleProvider } from '../src/billing/paddle.js';
import { standInSubscription } from './paddle-stand-in.js';
import { deleteAccount, deleteAgain, deleteAnalytics, planNotEnded, storageForDeletion } from '../src/delete-account.js';
import { startStorageStandIn, type StorageStandIn } from '../src/media/storage-stand-in.js';
import { createStorage, type Storage } from '../src/media/storage.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, schedulePost, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

/**
 * How each table in the database holds a person's rows, as one count for an account ($1), its people ($2, their
 * ids as text) and the address they sign in with ($3). `null`: the table holds nothing of one person (Builtiz's own
 * bookkeeping). A new table fails the first test until it is added here, so nobody adds a table that the
 * delete command forgets.
 */
const TABLES: Record<string, string | null> = {
  accounts: 'select count(*) from accounts where id = $1',
  memberships: 'select count(*) from memberships where account_id = $1 or user_id::text = any($2)',
  auth_users: 'select count(*) from auth_users where id::text = any($2) or email = $3',
  auth_sessions: 'select count(*) from auth_sessions where user_id::text = any($2)',
  auth_sign_in_methods: 'select count(*) from auth_sign_in_methods where user_id::text = any($2)',
  // A password-reset link keeps whose it is as the person's id, its purpose hashed.
  auth_one_time_codes: `select count(*) from auth_one_time_codes where value = any($2) or (case when pg_input_is_valid(value, 'jsonb') then value::jsonb ->> 'userId' end) = any($2)`,
  drafts: 'select count(*) from drafts where account_id = $1',
  draft_texts: 'select count(*) from draft_texts t join drafts d on d.id = t.draft_id where d.account_id = $1',
  draft_versions: 'select count(*) from draft_versions v join drafts d on d.id = v.draft_id where d.account_id = $1',
  draft_social_accounts: 'select count(*) from draft_social_accounts x join drafts d on d.id = x.draft_id where d.account_id = $1',
  media: 'select count(*) from media where account_id = $1',
  draft_media: 'select count(*) from draft_media x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_media_choices: 'select count(*) from draft_media_choices x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_media_networks: 'select count(*) from draft_media_networks x join drafts d on d.id = x.draft_id where d.account_id = $1',
  draft_network_details: 'select count(*) from draft_network_details x join drafts d on d.id = x.draft_id where d.account_id = $1',
  post_media: 'select count(*) from post_media x join posts p on p.id = x.post_id where p.account_id = $1',
  posts: 'select count(*) from posts where account_id = $1',
  post_engagement_observations: 'select count(*) from post_engagement_observations where account_id = $1',
  publish_attempts: 'select count(*) from publish_attempts a join posts p on p.id = a.post_id where p.account_id = $1',
  social_accounts: 'select count(*) from social_accounts where account_id = $1',
  social_account_secrets: 'select count(*) from social_account_secrets s join social_accounts a on a.id = s.social_account_id where a.account_id = $1',
  connect_starts: 'select count(*) from connect_starts where account_id = $1',
  saved_choices: 'select count(*) from saved_choices where account_id = $1',
  early_access_signups: 'select count(*) from early_access_signups where email = $3',
  // AI assistants: what one may do, and the sign-in library's tokens and yes for it.
  assistants: 'select count(*) from assistants where account_id = $1',
  assistant_social_accounts: 'select count(*) from assistant_social_accounts x join assistants a on a.id = x.assistant_id where a.account_id = $1',
  assistant_actions: 'select count(*) from assistant_actions where account_id = $1',
  undo_links: 'select count(*) from undo_links where account_id = $1',
  // What the account paid for: ended at the provider first, then deleted with the account.
  subscriptions: 'select count(*) from subscriptions where account_id = $1',
  sandbox_checkouts: 'select count(*) from sandbox_checkouts where account_id = $1',
  checkout_transactions: 'select count(*) from checkout_transactions where account_id = $1',
  auth_oauth_refresh_tokens: 'select count(*) from auth_oauth_refresh_tokens where user_id::text = any($2)',
  auth_oauth_access_tokens: 'select count(*) from auth_oauth_access_tokens where user_id::text = any($2)',
  auth_oauth_consents: 'select count(*) from auth_oauth_consents where user_id::text = any($2)',
  // A terminal's sign-in code (builtiz login): it names the person once they allowed or refused it.
  auth_device_codes: 'select count(*) from auth_device_codes where user_id::text = any($2)',
  // An assistant's own description of itself (shared by everyone who connects it), what tokens are for, used client
  // proofs, and the keys that sign tokens: none names a person. Registered apps nobody allowed go after a day.
  auth_oauth_clients: null,
  auth_oauth_resources: null,
  auth_oauth_client_resources: null,
  auth_oauth_client_assertions: null,
  auth_signing_keys: null,
  // Counted apart: the log of deletions holds the deleted account's id on purpose.
  deleted_accounts: null,
  // A caller's tries: `auth_rate_limits` keyed by the raw IP address and the sign-in page (the sign-in library's; it
  // resets a row on that caller's next try, with no fixed lifetime), `early_access_limits` by an HMAC of the IP.
  // Neither names an account or email, so a deletion cannot find one person's rows there.
  auth_rate_limits: null,
  early_access_limits: null,
  // Counts of calls (call-limit.ts): a key holds an account's or an assistant's id (random, and the log of deletions
  // keeps a deleted account's id anyway), or an HMAC of a caller's address or of an address a sign-in email went to, with a number.
  // No email as written, no content; a row is deleted two days after its window began, an email's an hour after.
  call_limits: null,
  // Builtiz's own: when its background jobs ran, its app at each Mastodon server, and servers it holds posts for.
  job_runs: null,
  server_apps: null,
  held_networks: null,
  // The free tool's list: a Mastodon server's limit and when it was read, never who asked.
  mastodon_server_limits: null,
  // Each webhook the payment provider sent: kept, its account emptied (`on delete set null`), with no payload or
  // person data, so the record of what was received stands. The test below checks the account is gone from it.
  billing_events: null,
  // Stored files still to remove from storage: a key each, and nothing of a person. A deleted account's files are
  // written here by the deletion itself (the test below checks them).
  storage_deletions: null,
};

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: BlueskyStandIn;
let networks: Networks;
let adaDid: string;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startBlueskyStandIn();
  adaDid = stand.addAccount('ada.test', 'adaa-pass-word-aone', 'Ada').did;
  stand.addAccount('bo.test', 'boob-pass-word-btwo', 'Bo');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, BLUESKY_DEV_URL: stand.url });
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${serverApps}, ${earlyAccessSignups}, ${deletedAccounts}, storage_deletions cascade`);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

interface Owner {
  accountId: string;
  userIds: string[];
  email: string;
}
const ownerOf = (person: TestPerson): Owner => ({ accountId: person.accountId, userIds: [person.userId], email: person.email });

/** Every table's count of one owner's rows. */
async function rowsOf(owner: Owner): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [table, query] of Object.entries(TABLES)) {
    if (!query) continue;
    // Each query reads only the values it needs; Postgres wants every one of the three used, so a prefix names them.
    const result = await handle.pool.query(`with owner as (select $1::uuid, $2::text[], $3::text) ${query}`, [owner.accountId, owner.userIds, owner.email]);
    counts[table] = Number(result.rows[0].count);
  }
  return counts;
}

/** Every table's whole row count, to prove nothing outside the deleted account changed. */
async function totals(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of Object.keys(TABLES)) counts[table] = Number((await handle.pool.query(`select count(*) from ${table}`)).rows[0].count);
  return counts;
}

/** Waits until some connection is blocked by `holder` (a backend pid), so a race test proves the wait happened. */
async function someoneWaitsOnALock(holder: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const waiting = await handle.pool.query(`select count(*) from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [holder]);
    if (Number(waiting.rows[0].count) > 0) return;
    if (Date.now() > deadline) throw new Error('Nothing waited on a lock.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A person with something in every table that can hold their rows: what a real account has after a few weeks. */
async function busyPerson(blueskyHandle: string, appPassword: string): Promise<TestPerson> {
  const person = await api.person();
  // A second signed-in device.
  await api.browser().post('/api/auth/sign-in/email').send({ email: person.email, password: 'correct horse battery' }).expect(200);
  // A password-reset link waiting.
  await api.browser().post('/api/auth/request-password-reset').send({ email: person.email }).expect(200);
  // A connected Bluesky account, a post scheduled to it, and a saved choice naming it.
  const connected = await person.agent.post('/api/social-accounts/bluesky').send({ handle: blueskyHandle, appPassword }).expect(200);
  const socialAccountId: string = connected.body.account.id;
  const draft = await person.agent.post('/api/drafts').send({ title: 'Launch', text: 'Shipped today.' }).expect(201);
  await person.agent.put(`/api/drafts/${draft.body.id}/social-accounts`).send({ socialAccountIds: [socialAccountId] }).expect(200);
  // Bluesky's own, shorter words.
  const saved = await person.agent.patch(`/api/drafts/${draft.body.id}`).send({ revision: draft.body.revision, versions: { bluesky: 'Shipped.' } }).expect(200);
  await person.agent
    .post(`/api/drafts/${draft.body.id}/schedule`)
    .send({ revision: saved.body.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString() })
    .expect(201);
  // A post on the test network, with an attempt, as a posted one has.
  await schedulePost(person, { text: 'Second post.', publishAt: new Date(Date.now() + 7_200_000) });
  const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, person.accountId)).limit(1);
  await handle.pool.query(`insert into publish_attempts (post_id, phase, outcome) values ($1, 'done', 'posted')`, [post!.id]);
  await handle.pool.query(
    `insert into post_engagement_observations (account_id, post_id, hour, observed_at, network, counts)
     select account_id, id, date_trunc('hour', now()), now(), network, '{"likes": 3}'::jsonb
     from posts where account_id = $1 and social_account_id = $2`,
    [person.accountId, socialAccountId],
  );
  // Two images: one stored and on the draft (chosen for Bluesky) and on a post, one whose upload never finished.
  const stored = await handle.pool.query(`insert into media (account_id, content_type, bytes, width, height, etag, storage_key, small_key, received_at, uploaded_at) values ($1, 'image/jpeg', 10, 1, 1, 'e', $2, $3, now(), now()) returning id`, [person.accountId, `images/${randomUUID()}.jpg`, `small/${randomUUID()}.jpg`]);
  await handle.pool.query(`insert into media (account_id) values ($1)`, [person.accountId]);
  await handle.pool.query(`insert into draft_media (draft_id, media_id, position) values ($1, $2, 0)`, [draft.body.id, stored.rows[0].id]);
  await handle.pool.query(`insert into draft_media_choices (draft_id, network, mode) values ($1, 'bluesky', 'chosen')`, [draft.body.id]);
  await handle.pool.query(`insert into draft_network_details (draft_id, network, details) values ($1, 'youtube', '{"videoTitle":"A"}')`, [draft.body.id]);
  await handle.pool.query(`insert into draft_media_networks (draft_id, network, media_id) values ($1, 'bluesky', $2)`, [draft.body.id, stored.rows[0].id]);
  await handle.pool.query(`insert into post_media (post_id, media_id, position) values ($1, $2, 0)`, [post!.id, stored.rows[0].id]);
  await handle.db.insert(savedChoices).values({ id: randomUUID(), accountId: person.accountId, name: 'Everywhere', socialAccountIds: [socialAccountId] });
  await handle.db.insert(connectStarts).values({ accountId: person.accountId, network: 'linkedin', stateHash: randomUUID() });
  await handle.pool.query(
    `insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, 'ctm_x', 'builder', 'month', 'canceled', now())`,
    [person.accountId, `sub_${randomUUID()}`],
  );
  await handle.pool.query(`insert into billing_events (provider, provider_env, event_id, event_type, occurred_at, account_id, outcome) values ('paddle', 'sandbox', $1, 'subscription.created', now(), $2, 'applied')`, [`evt_${randomUUID()}`, person.accountId]);
  await handle.pool.query(
    "insert into checkout_transactions (account_id, provider, provider_env, provider_transaction_id, plan, billing_interval) values ($1, 'paddle', 'sandbox', $2, 'builder', 'month')",
    [person.accountId, `txn_${randomUUID()}`],
  );
  // An AI assistant allowed on the account, with its tokens, as the library keeps them.
  const clientId = `https://assistant-${randomUUID()}.test/client.json`;
  await handle.pool.query(`insert into auth_oauth_clients (client_id, redirect_addresses) values ($1, '{https://assistant.test/cb}')`, [clientId]);
  const [assistant] = await handle.db.insert(assistants).values({ accountId: person.accountId, userId: person.userId, clientId, name: 'Claude', clientAddress: 'assistant.test', canPost: true }).returning();
  await handle.db.insert(assistantSocialAccounts).values({ assistantId: assistant!.id, socialAccountId });
  await handle.pool.query(`insert into auth_oauth_consents (client_id, user_id, scopes) values ($1, $2, '{drafts}')`, [clientId, person.userId]);
  await handle.pool.query(`insert into auth_device_codes (device_code, user_code, user_id, expires_at, status) values ($1, $2, $3, now() + interval '10 minutes', 'approved')`, [randomUUID(), randomUUID().slice(0, 8), person.userId]);
  const refresh = await handle.pool.query(`insert into auth_oauth_refresh_tokens (token_hash, client_id, user_id, scopes) values ($1, $2, $3, '{drafts}') returning id`, [randomUUID(), clientId, person.userId]);
  await handle.pool.query(`insert into auth_oauth_access_tokens (token_hash, client_id, user_id, refresh_token_id, scopes) values ($1, $2, $3, $4, '{drafts}')`, [randomUUID(), clientId, person.userId, refresh.rows[0].id]);
  // A draft the assistant wrote, the record of that call, and a sign-in code still waiting to be exchanged.
  const written = await handle.pool.query(`insert into drafts (account_id, assistant_id, proposed_publish_at) values ($1, $2, now() + interval '1 day') returning id`, [person.accountId, assistant!.id]);
  await handle.pool.query(`insert into assistant_actions (account_id, assistant_id, tool, request_hash, draft_id, outcome, answer) values ($1, $2, 'create_draft', 'h', $3, 'drafted', '{}')`, [person.accountId, assistant!.id, written.rows[0].id]);
  // The Undo link an assistant's email carries.
  await handle.pool.query(`insert into undo_links (account_id, draft_id, post_ids, token_hash, expires_at) values ($1, $2, '{}', 'h', now() + interval '1 hour')`, [person.accountId, written.rows[0].id]);
  await handle.pool.query(`insert into auth_one_time_codes (purpose_and_owner, value, expires_at) values ($1, $2, now() + interval '10 minutes')`, [randomUUID(), JSON.stringify({ type: 'authorization_code', query: {}, userId: person.userId })]);
  // On the launch list too, before the account was made.
  await handle.db.insert(earlyAccessSignups).values({ email: person.email, consentText: 'Builtiz emails you once when it opens.' });
  return person;
}

const CHECKOUT_PRICE = 'pri_' + 'a'.repeat(26);
const SUBSCRIPTION_ID = 'sub_' + 'a'.repeat(26);
const CUSTOMER_ID = 'ctm_' + 'a'.repeat(26);

function deletionBilling(fetch: typeof globalThis.fetch) {
  return paddleProvider({
    env: 'sandbox', apiKey: 'unused-fixture-key', apiUrl: 'https://paddle.invalid', webhookSecrets: [],
    prices: { [CHECKOUT_PRICE]: { plan: 'builder', billingInterval: 'month' } }, foundingDiscounts: [],
  }, fetch);
}

async function seedPendingCheckout(person: TestPerson, transactionId: string | null) {
  await handle.pool.query(
    "insert into sandbox_checkouts (account_id, plan, billing_interval, provider_transaction_id) values ($1, 'builder', 'month', $2)",
    [person.accountId, transactionId],
  );
  if (transactionId) await handle.pool.query(
    "insert into checkout_transactions (account_id, provider, provider_env, provider_transaction_id, plan, billing_interval) values ($1, 'paddle', 'sandbox', $2, 'builder', 'month')",
    [person.accountId, transactionId],
  );
}

async function seedPayingSubscription(person: TestPerson) {
  await handle.pool.query(
    "insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, $3, 'builder', 'month', 'active', now())",
    [person.accountId, SUBSCRIPTION_ID, CUSTOMER_ID],
  );
}

function boundSubscription(person: TestPerson, over: Parameters<typeof standInSubscription>[2] = {}): Response {
  return Response.json({ data: standInSubscription(CHECKOUT_PRICE, person.accountId, {
    id: SUBSCRIPTION_ID, customer_id: CUSTOMER_ID, ...over,
  }) });
}

function paidCheckout(transactionId: string): Response {
  return Response.json({ data: {
    id: transactionId, status: 'completed', subscription_id: SUBSCRIPTION_ID, customer_id: CUSTOMER_ID,
    collection_mode: 'automatic', items: [{ quantity: 1, price: { id: CHECKOUT_PRICE } }],
  } });
}

function draftCheckout(person: TestPerson, transactionId: string): Response {
  return Response.json({ data: {
    id: transactionId, status: 'draft', custom_data: { account_id: person.accountId },
    customer_id: null, subscription_id: null, discount_id: null, currency_code: 'USD', collection_mode: 'automatic',
    payments: [],
    items: [{ quantity: 1, price: {
      id: CHECKOUT_PRICE, status: 'active', unit_price: { amount: '2900', currency_code: 'USD' },
      billing_cycle: { interval: 'month', frequency: 1 }, trial_period: null,
    } }],
    details: { line_items: [{ price_id: CHECKOUT_PRICE, quantity: 1, proration: null, unit_totals: { subtotal: '2900' } }] },
  } });
}

describe('delete-account', () => {
  it('preserves a paid checkout whose subscription has not been recorded yet', async () => {
    const person = await api.person();
    const transactionId = 'txn_' + 'a'.repeat(26);
    await seedPendingCheckout(person, transactionId);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(paidCheckout(transactionId));
    const billing = deletionBilling(providerFetch);
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing });
    expect(report.kind).toBe('plan_not_ended');
    expect((await rowsOf(ownerOf(person))).checkout_transactions).toBe(1);
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET']);
  });

  it('cancels an open checkout only with confirmation and verifies the same transaction before deletion', async () => {
    const person = await api.person();
    const id = 'txn_' + 'b'.repeat(26);
    await seedPendingCheckout(person, id);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(Response.json({ data: {
        id, status: 'canceled', custom_data: { account_id: person.accountId }, customer_id: null, subscription_id: null,
      } }));
    const billing = deletionBilling(providerFetch);
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: false, billing })).kind).toBe('would_delete');
    expect(providerFetch).not.toHaveBeenCalled();
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: true, billing })).kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET', 'PATCH']);
    expect(JSON.parse(String(providerFetch.mock.calls[2]?.[1]?.body))).toEqual({ status: 'canceled' });
  });

  it('ends a checkout’s paid, bound subscription before deleting', async () => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(paidCheckout(id))
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));
    expect((await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) })).kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/transactions/${id}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}/cancel`, 'POST'],
    ]);
  });

  it.each(['matching customer', 'changed customer', 'failed closure'] as const)('handles a separate draft checkout and active plan with %s', async (result) => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(draftCheckout(person, id))
      .mockResolvedValueOnce(result === 'failed closure'
        ? Response.json({ error: { code: 'not_found' } }, { status: 404 })
        : Response.json({ data: {
          id, status: 'canceled', custom_data: { account_id: person.accountId }, customer_id: null, subscription_id: null,
        } }));
    if (result === 'changed customer') providerFetch.mockResolvedValueOnce(boundSubscription(person, { customer_id: 'ctm_' + 'z'.repeat(26) }));
    if (result === 'matching customer') providerFetch
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));

    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    if (result === 'matching customer') {
      expect(report.kind).toBe('deleted');
    } else {
      expect(report).toMatchObject({ kind: 'plan_not_ended', reason: result === 'failed closure' ? 'checkout_pending' : 'failed' });
      expect((await rowsOf(ownerOf(person))).checkout_transactions).toBe(1);
      expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
    }
    const transaction = `https://paddle.invalid/transactions/${id}`;
    const subscription = `https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`;
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [transaction, 'GET'],
      [subscription, 'GET'],
      [transaction, 'GET'],
      [transaction, 'PATCH'],
      ...(result === 'failed closure' ? [] : [[subscription, 'GET']]),
      ...(result === 'matching customer' ? [[`${subscription}/cancel`, 'POST']] : []),
    ]);
  });

  it.each([
    { defect: 'subscription', checkout: false },
    { defect: 'customer', checkout: false },
    { defect: 'subscription', checkout: true },
    { defect: 'customer', checkout: true },
    { defect: 'customer', checkout: 'draft' },
  ] as const)('preserves the account for a mismatched provider $defect with checkout=$checkout', async ({ defect, checkout }) => {
    const person = await api.person();
    const id = 'txn_' + 'c'.repeat(26);
    if (checkout) await seedPendingCheckout(person, id);
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>();
    if (checkout) providerFetch.mockResolvedValueOnce(checkout === 'draft' ? draftCheckout(person, id) : paidCheckout(id));
    providerFetch.mockResolvedValueOnce(Response.json({ data: standInSubscription(CHECKOUT_PRICE, person.accountId, {
      id: defect === 'subscription' ? 'sub_' + 'z'.repeat(26) : SUBSCRIPTION_ID,
      customer_id: defect === 'customer' ? 'ctm_' + 'z'.repeat(26) : CUSTOMER_ID,
    }) }));

    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) }))
      .toEqual({ kind: 'plan_not_ended', accountId: person.accountId, reason: 'failed', world: 'sandbox' });
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      ...(checkout ? [[`https://paddle.invalid/transactions/${id}`, 'GET']] : []),
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
  });

  it.each(['active', 'canceled', 'missing'] as const)('verifies a 404 cancellation against a %s subscription read', async (status) => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const missing = () => Response.json({ error: { code: 'not_found' } }, { status: 404 });
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(boundSubscription(person))
      .mockResolvedValueOnce(missing())
      .mockResolvedValueOnce(status === 'missing'
        ? missing()
        : boundSubscription(person, { status, canceled_at: status === 'canceled' ? '2026-01-01T00:00:00.000Z' : null }));
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    expect(report.kind).toBe(status === 'canceled' ? 'deleted' : 'plan_not_ended');
    if (status === 'missing' && report.kind === 'plan_not_ended') {
      expect(planNotEnded(report)).toContain('Verify that the subscription and customer match');
      expect(planNotEnded(report)).toContain('If either is missing or differs, stop');
    }
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}/cancel`, 'POST'],
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(status === 'canceled' ? 0 : 1);
  });

  it('deletes after verifying that the original subscription already ended', async () => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(boundSubscription(person, { status: 'canceled', canceled_at: '2026-01-01T00:00:00.000Z' }));
    const report = await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    expect(report.kind).toBe('deleted');
    expect(providerFetch.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      [`https://paddle.invalid/subscriptions/${SUBSCRIPTION_ID}`, 'GET'],
    ]);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(0);
  });

  it.each(['different subscription', 'different customer', 'missing stop', 'future stop'] as const)('keeps the account when cancellation proves %s', async (defect) => {
    const person = await api.person();
    await seedPayingSubscription(person);
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(boundSubscription(person));
    const cancelNow = vi.fn(async () => ({
      id: defect === 'different subscription' ? 'sub_' + 'z'.repeat(26) : SUBSCRIPTION_ID,
      customerId: defect === 'different customer' ? 'ctm_' + 'z'.repeat(26) : CUSTOMER_ID,
      accountId: person.accountId, status: 'canceled' as const, priceId: CHECKOUT_PRICE,
      currentPeriodStartsAt: null, currentPeriodEndsAt: null, endsAt: null,
      discountId: null, discountEndsAt: null, updatedAt: new Date(),
      stoppedAt: defect === 'missing stop' ? null : new Date(defect === 'future stop' ? '2099-01-01' : '2026-01-01'),
    }));
    const billing = { ...deletionBilling(providerFetch), cancelNow };
    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing }))
      .toEqual({ kind: 'plan_not_ended', accountId: person.accountId, reason: 'failed', world: 'sandbox' });
    expect(cancelNow).toHaveBeenCalledExactlyOnceWith(SUBSCRIPTION_ID);
    expect((await rowsOf(ownerOf(person))).subscriptions).toBe(1);
  });

  it.each([null, '2099-01-01T00:00:00.000Z'])('preserves a completed checkout when its locally canceled subscription end is %s', async (stoppedAt) => {
    const person = await api.person();
    const id = 'txn_' + 'd'.repeat(26);
    await seedPendingCheckout(person, id);
    await handle.pool.query(
      "insert into subscriptions (account_id, provider, provider_env, provider_subscription_id, provider_customer_id, plan, billing_interval, status, stopped_at, provider_updated_at) values ($1, 'paddle', 'sandbox', $2, $3, 'builder', 'month', 'canceled', $4, now())",
      [person.accountId, SUBSCRIPTION_ID, CUSTOMER_ID, stoppedAt],
    );
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(paidCheckout(id));
    expect(await deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) }))
      .toMatchObject({ kind: 'plan_not_ended', reason: 'checkout_pending' });
    expect(providerFetch.mock.calls.map(([, options]) => options?.method)).toEqual(['GET']);
  });

  it('refuses a new reservation made while the prior checkout is being checked', async () => {
    const person = await api.person();
    const id = 'txn_' + 'e'.repeat(26);
    await seedPendingCheckout(person, id);
    let reached!: () => void;
    let finish!: () => void;
    const checked = new Promise<void>((resolve) => { reached = resolve; });
    const receipt = new Promise<void>((resolve) => { finish = resolve; });
    const providerFetch = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      reached();
      await receipt;
      return Response.json({ data: { id, status: 'canceled' } });
    });
    const deletion = deleteAccount(handle.db, networks, person.email, { confirm: true, billing: deletionBilling(providerFetch) });
    try {
      await checked;
      await handle.pool.query("update sandbox_checkouts set provider_transaction_id = null, created_at = clock_timestamp() where account_id = $1", [person.accountId]);
    } finally {
      finish();
    }
    expect(await deletion).toMatchObject({ kind: 'plan_not_ended', reason: 'checkout_pending' });
    expect((await rowsOf(ownerOf(person))).sandbox_checkouts).toBe(1);
  });

  it('will not delete a restored account again while checkout creation is unconfirmed', async () => {
    const person = await api.person();
    await seedPendingCheckout(person, null);
    await handle.db.insert(deletedAccounts).values({ accountId: person.accountId, deletedAt: new Date() });
    const providerFetch = vi.fn<typeof fetch>();
    const billing = deletionBilling(providerFetch);
    expect(await deleteAgain(handle.db, networks, { confirm: true, billing })).toMatchObject({ found: 1, deleted: 0, planNotEnded: 1 });
    expect((await rowsOf(ownerOf(person))).sandbox_checkouts).toBe(1);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it('knows how every table holds a person, so a new table cannot be forgotten', async () => {
    const result = await handle.pool.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
    const inDatabase = result.rows.map((row: { table_name: string }) => row.table_name).sort();
    expect(inDatabase).toEqual(Object.keys(TABLES).sort());
  });

  it("deletes every row of one account and never one of another's", async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    const adaCheckout = 'txn_' + 'x'.repeat(26);
    await seedPendingCheckout(ada, adaCheckout);
    await seedPendingCheckout(bo, 'txn_' + 'y'.repeat(26));
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ data: { id: adaCheckout, status: 'canceled' } }));
    const adaBefore = await rowsOf(ownerOf(ada));
    const boBefore = await rowsOf(ownerOf(bo));
    // Every table that can hold Ada's rows holds some, so the test proves something for each one.
    for (const [table, count] of Object.entries(adaBefore)) expect(count, table).toBeGreaterThan(0);
    const signOut = vi.spyOn(networks.connectors.bluesky, 'signOut');
    const totalBefore = await totals();
    const adaFiles = (await handle.pool.query(`select 'uploads/' || id::text as key from media where account_id = $1 union all select storage_key from media where account_id = $1 and storage_key is not null union all select small_key from media where account_id = $1 and small_key is not null`, [ada.accountId])).rows.map((row: { key: string }) => row.key);
    expect(adaFiles).toHaveLength(4);

    // The dry run marks no file.
    await deleteAccount(handle.db, networks, ada.email, { confirm: false });
    expect((await handle.pool.query('select count(*) from storage_deletions')).rows[0].count).toBe('0');

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true, billing: deletionBilling(providerFetch) });

    expect(report.kind).toBe('deleted');
    if (report.kind !== 'deleted') return;
    expect(report.accountId).toBe(ada.accountId);
    // Ada's stored files, and no one else's, are written down to be removed from storage.
    const marked = (await handle.pool.query('select storage_key from storage_deletions')).rows.map((row: { storage_key: string }) => row.storage_key);
    expect(marked.sort()).toEqual(adaFiles.sort());
    // Each whole table lost exactly Ada's rows, and the tables that hold no one's rows did not change.
    const totalAfter = await totals();
    for (const table of Object.keys(TABLES)) {
      const expected = table === 'deleted_accounts' ? 1 : table === 'storage_deletions' ? adaFiles.length : TABLES[table] ? -(adaBefore[table] ?? 0) : 0;
      expect(totalAfter[table]! - totalBefore[table]!, table).toBe(expected);
    }
    // The report counts what went, table by table, and names nothing else.
    for (const [table, count] of Object.entries(adaBefore)) expect(report.removed[table] ?? 0, table).toBe(count);
    expect(JSON.stringify(report)).not.toContain(ada.email);
    expect(report.signIns).toBe(1);
    expect(report.signedOut).toBe(1);

    const adaAfter = await rowsOf(ownerOf(ada));
    for (const [table, count] of Object.entries(adaAfter)) expect(count, table).toBe(0);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);

    // The network was asked to end Ada's sign-in only.
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut.mock.calls[0]![0].networkAccountId).toBe(adaDid);

    // The log holds the account's id and when, and when PostHog's copy went: nothing else.
    const log = await handle.pool.query('select * from deleted_accounts');
    expect(log.rows).toHaveLength(1);
    expect(Object.keys(log.rows[0]).sort()).toEqual(['account_id', 'analytics_deleted_at', 'deleted_at']);
    expect(log.rows[0].account_id).toBe(ada.accountId);

    // Ada's browser is signed out; Bo's still works, with Bo's post.
    await ada.agent.get('/api/me').expect(401);
    const boPosts = await bo.agent.get('/api/posts?view=scheduled').expect(200);
    expect(boPosts.body.posts.map((post: { socialAccount: { handle: string } }) => post.socialAccount.handle)).toEqual(['bo.test', 'bo.test']);
  });

  it('changes nothing without --confirm, and says what it would remove', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    const signOut = vi.spyOn(networks.connectors.bluesky, 'signOut');

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: false });

    expect(report.kind).toBe('would_delete');
    if (report.kind !== 'would_delete') return;
    for (const [table, count] of Object.entries(before)) expect(report.removed[table] ?? 0, table).toBe(count);
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
    expect(signOut).not.toHaveBeenCalled();
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(0);
  });

  it('finds the account whatever the capitals and spaces of the address', async () => {
    const ada = await api.person();
    const report = await deleteAccount(handle.db, networks, `  ${ada.email.toUpperCase()} `, { confirm: true });
    expect(report.kind).toBe('deleted');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(0);
  });

  it('deletes nothing while a post of the account is being sent, and says to run it again', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    await handle.db.update(posts).set({ status: 'publishing' }).where(eq(posts.accountId, ada.accountId));

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    expect(report.kind).toBe('busy');
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it('waits for a claim the worker is making, then refuses instead of deleting under it', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, ada.accountId)).limit(1);
    // The worker's claim, caught between its update and its commit.
    const worker = await handle.pool.connect();
    const workerPid: number = (await worker.query('select pg_backend_pid() as pid')).rows[0].pid;
    await worker.query('begin');
    await worker.query(`update posts set status = 'publishing' where id = $1`, [post!.id]);
    const deleting = deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await someoneWaitsOnALock(workerPid);
    await worker.query('commit');
    worker.release();

    expect((await deleting).kind).toBe('busy');
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
  });

  it('waits for a draft being added at the same moment, then deletes it too', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const draftsBefore = (await rowsOf(ownerOf(ada))).drafts!;
    const writer = await handle.pool.connect();
    const writerPid: number = (await writer.query('select pg_backend_pid() as pid')).rows[0].pid;
    await writer.query('begin');
    await writer.query(`insert into drafts (account_id) values ($1)`, [ada.accountId]);
    const deleting = deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await someoneWaitsOnALock(writerPid);
    await writer.query('commit');
    writer.release();

    const report = await deleting;
    expect(report.kind).toBe('deleted');
    // Counted after the wait: only the early lock on the account makes the new draft part of the count.
    if (report.kind === 'deleted') expect(report.removed.drafts).toBe(draftsBefore + 1);
    for (const [table, count] of Object.entries(await rowsOf(ownerOf(ada)))) expect(count, table).toBe(0);
  });

  it('answers busy, deleting nothing, when another change holds a row past the lock timeout', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    const impatient = createDb(testDatabaseUrl(), 2, 'delete-account-test', { lockTimeoutMs: 200 });
    const holder = await handle.pool.connect();
    await holder.query('begin');
    await holder.query(`select id from accounts where id = $1 for update`, [ada.accountId]);
    try {
      expect(await deleteAccount(impatient.db, networks, ada.email, { confirm: true })).toEqual({ kind: 'busy', accountId: null });
    } finally {
      await holder.query('rollback');
      holder.release();
      await impatient.pool.end();
    }
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it('deletes nothing where it cannot end the network sign-ins (no TOKEN_KEYS), and the dry run says so too', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const before = await rowsOf(ownerOf(ada));
    expect((await deleteAccount(handle.db, { ...networks, keys: undefined }, ada.email, { confirm: false })).kind).toBe('no_keys');
    const report = await deleteAccount(handle.db, { ...networks, keys: undefined }, ada.email, { confirm: true });
    expect(report.kind).toBe('no_keys');
    expect(await rowsOf(ownerOf(ada))).toEqual(before);
  });

  it("deletes nothing when one person asks to delete an account another person shares", async () => {
    const ada = await api.person();
    const [other] = await handle.db.insert(authUsers).values({ email: 'colleague@builtiz.test', name: '' }).returning();
    await handle.db.insert(memberships).values({ userId: other!.id, accountId: ada.accountId });
    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    expect(report).toEqual({ kind: 'shared', accountId: ada.accountId });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
  });

  it('leaves the worker nothing to claim once the account is deleted', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const [post] = await handle.db.select({ id: posts.id }).from(posts).where(eq(posts.accountId, ada.accountId)).limit(1);
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    // The claim the worker makes for a due post: a conditional update that now finds no row.
    const claimed = await handle.pool.query(`update posts set status = 'publishing' where id = $1 and status = 'scheduled' returning id`, [post!.id]);
    expect(claimed.rowCount).toBe(0);
  });

  it('is safe to run twice: the second time finds no account and changes nothing', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    const boBefore = await rowsOf(ownerOf(bo));
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    const again = await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    expect(again.kind).toBe('no_account');
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(1);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);
  });

  it('removes an address that is only on the launch list, and logs no account', async () => {
    await handle.db.insert(earlyAccessSignups).values({ email: 'list-only@builtiz.test', consentText: 'Builtiz emails you once when it opens.' });
    await handle.db.insert(earlyAccessSignups).values({ email: 'someone-else@builtiz.test', consentText: 'Builtiz emails you once when it opens.' });

    const report = await deleteAccount(handle.db, networks, 'List-Only@builtiz.test', { confirm: true });

    expect(report).toEqual({ kind: 'no_account', removed: { early_access_signups: 1 } });
    const left = await handle.db.select({ email: earlyAccessSignups.email }).from(earlyAccessSignups);
    expect(left).toEqual([{ email: 'someone-else@builtiz.test' }]);
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(0);
  });

  it('deletes nothing when the address matches two people in different capitals', async () => {
    await handle.db.insert(authUsers).values({ email: 'Twin@builtiz.test', name: '' });
    await handle.db.insert(authUsers).values({ email: 'twin@builtiz.test', name: '' });
    expect(await deleteAccount(handle.db, networks, 'twin@builtiz.test', { confirm: true })).toEqual({ kind: 'ambiguous' });
    expect(await handle.db.select().from(authUsers)).toHaveLength(2);
  });

  it('deletes a person who signed up but has no account yet', async () => {
    const [user] = await handle.db.insert(authUsers).values({ email: 'half@builtiz.test', name: '' }).returning();
    const report = await deleteAccount(handle.db, networks, 'half@builtiz.test', { confirm: true });
    expect(report.kind).toBe('deleted');
    expect(await handle.db.select().from(authUsers).where(eq(authUsers.id, user!.id))).toHaveLength(0);
  });

  it('after a restore, deletes again every logged account the backup brought back, and only those', async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    // A copy of Ada's account as a backup holds it, put back after her deletion.
    const backup = await handle.pool.query(`select * from auth_users where id = $1`, [ada.userId]);
    await deleteAccount(handle.db, networks, ada.email, { confirm: true });
    await handle.db.insert(accounts).values({ id: ada.accountId });
    await handle.pool.query(`insert into auth_users (id, name, email) values ($1, $2, $3)`, [ada.userId, backup.rows[0].name, backup.rows[0].email]);
    await handle.db.insert(memberships).values({ userId: ada.userId, accountId: ada.accountId });
    const boBefore = await rowsOf(ownerOf(bo));

    const dry = await deleteAgain(handle.db, networks, { confirm: false });
    expect(dry).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);

    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 1, deleted: 1, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    for (const [table, count] of Object.entries(await rowsOf(ownerOf(ada)))) expect(count, table).toBe(0);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);
    // Still one line in the log: the same account, with the time of its latest deletion.
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(1);

    // Without TOKEN_KEYS a restored account with a network sign-in is refused, and stays as it is.
    await handle.db.insert(accounts).values({ id: ada.accountId }).onConflictDoNothing();
    await handle.db.insert(socialAccounts).values({ accountId: ada.accountId, network: 'bluesky', networkAccountId: 'did:plc:back', handle: 'ada.test' }).returning().then(async ([row]) => {
      await handle.pool.query(`insert into social_account_secrets (social_account_id, secrets) values ($1, 'sealed')`, [row!.id]);
    });
    expect(await deleteAgain(handle.db, { ...networks, keys: undefined }, { confirm: true })).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 1, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
    await handle.db.delete(accounts).where(eq(accounts.id, ada.accountId));

    // With nothing brought back, it finds nothing.
    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 0, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 0 });
  });
});

/**
 * What PostHog holds goes with the account (stress cases 12 and 13), against a stand-in PostHog over real HTTP. The
 * keys are made up and shaped like no real one.
 */
describe('delete-account and PostHog', () => {
  let posthog: PostHogStandIn;
  let setup: DeleterSetup;
  const noWait = { waitMs: 0 };

  beforeAll(async () => {
    posthog = await startPostHogStandIn();
    setup = { kind: 'on', deleter: posthogDeleter({ key: 'test-personal-key', projectId: '7', apiHost: posthog.url }) };
  });
  afterAll(async () => {
    await posthog.close();
  });
  beforeEach(() => {
    posthog.received.length = 0;
    posthog.deleteAnswer = { status: 202 };
  });

  const deletions = () => posthog.received.filter((call) => call.kind === 'delete');
  const analyticsDeletedAt = async (accountId: string) =>
    (await handle.db.select({ at: deletedAccounts.analyticsDeletedAt }).from(deletedAccounts).where(eq(deletedAccounts.accountId, accountId)))[0]?.at;

  it("asks PostHog once, after the commit, for the account's person, events and recordings, and records its yes", async () => {
    const ada = await api.person();
    const bo = await api.person();
    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    expect(report.kind).toBe('deleted');
    expect(deletions()).toEqual([]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();

    const result = await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait });
    expect(result).toEqual({ kind: 'done', waiting: 1, again: 0, off: 0, deleted: 1, offDeleted: 0, failed: 0, failure: null, waitedMs: 0 });
    expect(deletions()).toEqual([{ kind: 'delete', projectId: '7', distinctIds: [ada.accountId], deleteEvents: true, deleteRecordings: true, authorization: 'Bearer test-personal-key' }]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    expect(deletions().flatMap((call) => call.distinctIds)).not.toContain(bo.accountId);

    // Asked again, nothing waits.
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait })).toMatchObject({ waiting: 0 });
    expect(deletions()).toHaveLength(1);
  });

  it('leaves the row waiting when PostHog refuses, and --analytics asks again for every row still waiting', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    posthog.deleteAnswer = { status: 503 };
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait })).toEqual({
      kind: 'done',
      waiting: 1,
      again: 0,
      off: 0,
      deleted: 0,
      offDeleted: 0,
      failed: 1,
      failure: 'HTTP 503',
      waitedMs: 0,
    });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();

    // `--analytics` without --confirm only counts.
    posthog.deleteAnswer = { status: 202 };
    posthog.received.length = 0;
    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 2, again: 0, off: 0 });
    expect(posthog.received).toEqual([]);

    // `--analytics --confirm`: both, in one call.
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ kind: 'done', waiting: 2, deleted: 2, failed: 0 });
    expect(deletions()).toHaveLength(1);
    expect(deletions()[0]!.distinctIds.sort()).toEqual([ada.accountId, bo.accountId].sort());
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    expect(await analyticsDeletedAt(bo.accountId)).toBeInstanceOf(Date);
  });

  it('asks PostHog nothing in a dry run', async () => {
    const ada = await api.person();
    expect((await deleteAccount(handle.db, networks, ada.email, { confirm: false, analytics: setup })).kind).toBe('would_delete');
    expect(await deleteAnalytics(handle.db, setup, { confirm: false, accountIds: [ada.accountId] })).toEqual({ kind: 'would_delete', waiting: 0, again: 0, off: 0 });
    expect(posthog.received).toEqual([]);
  });

  it('deletes nothing, in the dry run too, where POSTHOG_KEY is set without the key that deletes there', async () => {
    const ada = await api.person();
    const missing: DeleterSetup = { kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] };
    for (const confirm of [false, true]) {
      expect(await deleteAccount(handle.db, networks, ada.email, { confirm, analytics: missing })).toEqual({ kind: 'no_analytics_keys', names: ['POSTHOG_PERSONAL_API_KEY'] });
    }
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
    expect(await deleteAnalytics(handle.db, missing, { confirm: true })).toEqual({ kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] });
    expect(posthog.received).toEqual([]);
  });

  it('asks nothing without POSTHOG_KEY, and leaves the row for a host that has it', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: { kind: 'off' } });
    expect(await deleteAnalytics(handle.db, { kind: 'off' }, { confirm: true, accountIds: [ada.accountId] })).toEqual({ kind: 'off' });
    expect(posthog.received).toEqual([]);
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
  });

  it('waits out what may still be on its way since the deletion, by the database clock, and not again for an old one', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 60_000, sleep });
    expect(slept).toHaveLength(1);
    expect(slept[0]).toBeGreaterThan(50_000);
    expect(slept[0]).toBeLessThanOrEqual(60_000);

    const bo = await api.person();
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    await handle.pool.query(`update deleted_accounts set deleted_at = now() - interval '2 minutes' where account_id = $1`, [bo.accountId]);
    slept.length = 0;
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [bo.accountId], waitMs: 60_000, sleep });
    expect(slept).toEqual([]);
  });

  it('asks again after a restore brought the account back and it was deleted again', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], ...noWait });
    expect(await analyticsDeletedAt(ada.accountId)).toBeInstanceOf(Date);
    // A restored account waits for --again, not for PostHog.
    await handle.db.insert(accounts).values({ id: ada.accountId });
    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 0, again: 0, off: 0 });
    await handle.pool.query(`update deleted_accounts set deleted_at = now() - interval '3 days' where account_id = $1`, [ada.accountId]);
    expect(await deleteAgain(handle.db, networks, { confirm: true, analytics: setup })).toMatchObject({ found: 1, deleted: 1 });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
    // Deleted again just now: the wait counts from the new deletion, not the first one, days ago.
    const slept: number[] = [];
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, waitMs: 60_000, sleep: async (ms) => void slept.push(ms) })).toMatchObject({ waiting: 1, deleted: 1 });
    expect(slept[0]).toBeGreaterThan(50_000);
    // Without the deleting key, --again refuses every account it found.
    await handle.db.insert(accounts).values({ id: ada.accountId });
    expect(await deleteAgain(handle.db, networks, { confirm: true, analytics: { kind: 'missing', names: ['POSTHOG_PROJECT_ID'] } })).toMatchObject({ found: 1, deleted: 0, noAnalyticsKeys: 1, noTokenKeys: 0, refused: 0 });
    await handle.db.delete(accounts).where(eq(accounts.id, ada.accountId));
  });

  it('marks only the deletion PostHog was asked about: one deleted again meanwhile keeps waiting', async () => {
    const ada = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    // While it waits, a restore brings the account back and --again deletes it again.
    const sleep = async () => {
      await handle.db.insert(accounts).values({ id: ada.accountId });
      await deleteAgain(handle.db, networks, { confirm: true, analytics: setup });
    };
    const result = await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 60_000, sleep });
    expect(result).toMatchObject({ waiting: 1, deleted: 0, failed: 1, failure: 'deleted again meanwhile' });
    expect(await analyticsDeletedAt(ada.accountId)).toBeNull();
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ waiting: 1, deleted: 1 });
  });

  it('asks again for a week after PostHog said yes, without stretching the week, and not after', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
    await deleteAccount(handle.db, networks, bo.email, { confirm: true, analytics: setup });
    await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait });
    const yes = await analyticsDeletedAt(ada.accountId);
    await handle.pool.query(`update deleted_accounts set analytics_deleted_at = now() - interval '8 days' where account_id = $1`, [bo.accountId]);
    posthog.received.length = 0;

    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toEqual({ kind: 'would_delete', waiting: 0, again: 1, off: 0 });
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, ...noWait })).toMatchObject({ waiting: 0, again: 1, deleted: 1, failed: 0 });
    expect(deletions().flatMap((call) => call.distinctIds)).toEqual([ada.accountId]);
    expect(await analyticsDeletedAt(ada.accountId)).toEqual(yes);
  });

  it('records each batch PostHog accepts, even when a later one is refused', async () => {
    const rows = Array.from({ length: 1_001 }, () => randomUUID());
    await handle.pool.query(`insert into deleted_accounts (account_id, deleted_at) select unnest($1::uuid[]), now() - interval '1 hour'`, [rows]);
    let calls = 0;
    const halfway: DeleterSetup = {
      kind: 'on',
      deleter: { deletePersons: async () => (++calls === 1 ? { deleted: true } : { deleted: false, kind: 'HTTP 500' }) },
    };
    expect(await deleteAnalytics(handle.db, halfway, { confirm: true, ...noWait })).toMatchObject({ waiting: 1_001, deleted: 1_000, failed: 1, failure: 'HTTP 500' });
    const left = await handle.pool.query(`select count(*)::int as n from deleted_accounts where analytics_deleted_at is null`);
    expect(left.rows[0].n).toBe(1);
  });

  it('lets an event sent just before the deletion reach PostHog before the delete, and drops one sent after', async () => {
    const analytics = createAnalytics({ transport: posthogTransport('test-project-key', { fetch: posthog.fetch }) });
    const before = useAnalytics(analytics);
    try {
      const ada = await api.person();
      sendEvent(handle.db, ada.accountId, 'social_account_disconnected', { network: 'bluesky' }, { seed: `${ada.accountId}:1`, at: new Date() });
      // Its gate (one read of the account) is done before the deletion starts, as for an event sent a moment earlier.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await deleteAccount(handle.db, networks, ada.email, { confirm: true, analytics: setup });
      sendEvent(handle.db, ada.accountId, 'social_account_disconnected', { network: 'bluesky' }, { seed: `${ada.accountId}:2`, at: new Date() });
      // The flush interval and a little more: what the full wait covers, without its retries.
      await deleteAnalytics(handle.db, setup, { confirm: true, accountIds: [ada.accountId], waitMs: 6_500 });
      await analytics.shutdown(2_000);
      // The sign-up sends its own events too; these two are the disconnects.
      const disconnects = posthog.received.map((call, at) => ({ at, n: call.kind === 'events' ? call.events.filter((e) => e === 'social_account_disconnected').length : 0 }));
      const deleteAt = posthog.received.findIndex((call) => call.kind === 'delete');
      expect(deleteAt).toBeGreaterThan(0);
      expect(disconnects.filter((d) => d.at < deleteAt).reduce((sum, d) => sum + d.n, 0)).toBe(1);
      expect(disconnects.filter((d) => d.at > deleteAt).reduce((sum, d) => sum + d.n, 0)).toBe(0);
      expect(posthog.received.slice(deleteAt + 1)).toEqual([]);
    } finally {
      useAnalytics(before);
    }
  });
});

describe('delete-account while a video is uploading', () => {
  const PART = 64 * 1024;
  let files: StorageStandIn;
  let storage: Storage;
  let videos: TestApp;
  let videoNetworks: Networks;

  beforeAll(async () => {
    files = await startStorageStandIn({ minPartBytes: PART });
    storage = createStorage({ endpoint: files.url, bucket: 'files', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    videoNetworks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, VIDEO_OFFERED: 'on' });
    videos = await testApp(handle, queue, { storage, networks: videoNetworks, videoPartBytes: PART });
  });
  afterAll(async () => {
    await videos.close();
    await files.stop();
  });

  const startVideo = async (person: TestPerson) => (await person.agent.post('/api/media').send({ contentType: 'video/mp4', bytes: 10 }).expect(201)).body as MediaUpload;
  /** Sends the first part again: 200 while the upload is open in storage, 404 once it was stopped. */
  const sendPart = async (upload: MediaUpload) => (await fetch(upload.parts![0]!.url, { method: 'PUT', body: new Uint8Array(10) })).status;

  it('stops the parts already sent before the rows that name them go, the dry run stops none', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    // Removed by the person, its parts not yet stopped by the sweep: they go too.
    const removed = await startVideo(ada);
    expect(await sendPart(open)).toBe(200);
    expect(await sendPart(removed)).toBe(200);
    await ada.agent.delete(`/api/media/${removed.media.id}`).expect(204);
    const bo = await videos.person();
    const kept = await startVideo(bo);

    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: false, storage })).kind).toBe('would_delete');
    expect(await sendPart(open)).toBe(200);

    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).kind).toBe('deleted');
    expect(await sendPart(open)).toBe(404);
    expect(await sendPart(removed)).toBe(404);
    // Another account's upload is left alone.
    expect(await sendPart(kept)).toBe(200);
  });

  it('refuses where the bucket is wrong, and deletes nothing: only an upload storage no longer has counts as stopped', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    const wrong = createStorage({ endpoint: files.url, bucket: 'no-such-bucket', accessKeyId: files.accessKeyId, secretAccessKey: files.secretAccessKey, region: 'auto' });
    await expect(deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage: wrong })).rejects.toThrow();
    expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
    expect(await sendPart(open)).toBe(200);
    // Stopped once already: storage answers it has no such upload, and that is done.
    const { upload_id: uploadId } = (await handle.pool.query('select upload_id from media where id = $1', [open.media.id])).rows[0];
    await storage.stopParts(`uploads/${open.media.id}`, uploadId);
    await storage.stopParts(`uploads/${open.media.id}`, uploadId);
  });

  it('stops nothing for good when storage fails on one upload: the account stays, and a second run deletes it', async () => {
    const ada = await videos.person();
    const first = await startVideo(ada);
    const second = await startVideo(ada);
    // Every try at the second upload fails (the client tries 3 times).
    files.failNext(new RegExp(`^DELETE /files/uploads/${second.media.id}$`), 500, 3);
    await expect(deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).rejects.toThrow();
    expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
    expect(await sendPart(second)).toBe(200);
    expect((await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true, storage })).kind).toBe('deleted');
    expect(await sendPart(first)).toBe(404);
    expect(await sendPart(second)).toBe(404);
  });

), 500, 3);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await deleteAgain(handle.db, videoNetworks, { confirm: true, storage })).toEqual({ found: 1, deleted: 0, busy: 0, noTokenKeys: 0, noAnalyticsKeys: 0, planNotEnded: 0, noStorage: 0, refused: 0, failed: 1 });
      expect(errors).toHaveBeenCalledWith('[delete-account] a restored account could not be deleted; it is left for the next run.');
      const written = errors.mock.calls.flat().join(' ');
      expect(written).not.toContain(ada.accountId);
      expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
      expect(await sendPart(open)).toBe(200);
    } finally {
      errors.mockRestore();
    }
  });

  it('names each storage setting missing when storage is half set up, never a value', () => {
    const half = storageForDeletion({ STORAGE_ENDPOINT: 'https://storage.example', STORAGE_BUCKET: 'files', STORAGE_ACCESS_KEY_ID: 'secret-id-value' });
    expect(half).toMatchObject({ missing: expect.arrayContaining(['STORAGE_SECRET_ACCESS_KEY']) });
    const said = JSON.stringify(half);
    expect(said).not.toContain('secret-id-value');
    expect(said).not.toContain('storage.example');
    expect(storageForDeletion({})).toBeNull();
  });

  it('refuses, in the dry run too, where the storage that holds the parts is not set up, and deletes nothing', async () => {
    const ada = await videos.person();
    const open = await startVideo(ada);
    expect(await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: false })).toEqual({ kind: 'no_storage', accountId: ada.accountId });
    expect(await deleteAccount(handle.db, videoNetworks, ada.email, { confirm: true })).toEqual({ kind: 'no_storage', accountId: ada.accountId });
    expect(await sendPart(open)).toBe(200);
    expect((await handle.pool.query('select count(*) from accounts where id = $1', [ada.accountId])).rows[0].count).toBe('1');
  });
});
