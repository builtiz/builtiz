import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { accounts, assistants, assistantSocialAccounts, authUsers, createDb, connectStarts, deletedAccounts, earlyAccessSignups, memberships, posts, savedChoices, serverApps, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAccount, deleteAgain } from '../src/delete-account.js';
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
  posts: 'select count(*) from posts where account_id = $1',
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
  auth_oauth_refresh_tokens: 'select count(*) from auth_oauth_refresh_tokens where user_id::text = any($2)',
  auth_oauth_access_tokens: 'select count(*) from auth_oauth_access_tokens where user_id::text = any($2)',
  auth_oauth_consents: 'select count(*) from auth_oauth_consents where user_id::text = any($2)',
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
  // Builtiz's own: when its background jobs ran, its app at each Mastodon server, and servers it holds posts for.
  job_runs: null,
  server_apps: null,
  held_networks: null,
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
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${serverApps}, ${earlyAccessSignups}, ${deletedAccounts} cascade`);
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
  await handle.db.insert(savedChoices).values({ id: randomUUID(), accountId: person.accountId, name: 'Everywhere', socialAccountIds: [socialAccountId] });
  await handle.db.insert(connectStarts).values({ accountId: person.accountId, network: 'linkedin', stateHash: randomUUID() });
  // An AI assistant allowed on the account, with its tokens, as the library keeps them.
  const clientId = `https://assistant-${randomUUID()}.test/client.json`;
  await handle.pool.query(`insert into auth_oauth_clients (client_id, redirect_addresses) values ($1, '{https://assistant.test/cb}')`, [clientId]);
  const [assistant] = await handle.db.insert(assistants).values({ accountId: person.accountId, userId: person.userId, clientId, name: 'Claude', clientAddress: 'assistant.test', canPost: true }).returning();
  await handle.db.insert(assistantSocialAccounts).values({ assistantId: assistant!.id, socialAccountId });
  await handle.pool.query(`insert into auth_oauth_consents (client_id, user_id, scopes) values ($1, $2, '{drafts}')`, [clientId, person.userId]);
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

describe('delete-account', () => {
  it('knows how every table holds a person, so a new table cannot be forgotten', async () => {
    const result = await handle.pool.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
    const inDatabase = result.rows.map((row: { table_name: string }) => row.table_name).sort();
    expect(inDatabase).toEqual(Object.keys(TABLES).sort());
  });

  it("deletes every row of one account and never one of another's", async () => {
    const ada = await busyPerson('ada.test', 'adaa-pass-word-aone');
    const bo = await busyPerson('bo.test', 'boob-pass-word-btwo');
    const adaBefore = await rowsOf(ownerOf(ada));
    const boBefore = await rowsOf(ownerOf(bo));
    // Every table that can hold Ada's rows holds some, so the test proves something for each one.
    for (const [table, count] of Object.entries(adaBefore)) expect(count, table).toBeGreaterThan(0);
    const signOut = vi.spyOn(networks.connectors.bluesky, 'signOut');
    const totalBefore = await totals();

    const report = await deleteAccount(handle.db, networks, ada.email, { confirm: true });

    expect(report.kind).toBe('deleted');
    if (report.kind !== 'deleted') return;
    expect(report.accountId).toBe(ada.accountId);
    // Each whole table lost exactly Ada's rows, and the tables that hold no one's rows did not change.
    const totalAfter = await totals();
    for (const table of Object.keys(TABLES)) {
      const expected = table === 'deleted_accounts' ? 1 : TABLES[table] ? -(adaBefore[table] ?? 0) : 0;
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
    expect(dry).toEqual({ found: 1, deleted: 0, busy: 0, refused: 0, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);

    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 1, deleted: 1, busy: 0, refused: 0, failed: 0 });
    for (const [table, count] of Object.entries(await rowsOf(ownerOf(ada)))) expect(count, table).toBe(0);
    expect(await rowsOf(ownerOf(bo))).toEqual(boBefore);
    // Still one line in the log: the deletion is the same one.
    expect(await handle.db.select().from(deletedAccounts)).toHaveLength(1);

    // Without TOKEN_KEYS a restored account with a network sign-in is refused, and stays as it is.
    await handle.db.insert(accounts).values({ id: ada.accountId }).onConflictDoNothing();
    await handle.db.insert(socialAccounts).values({ accountId: ada.accountId, network: 'bluesky', networkAccountId: 'did:plc:back', handle: 'ada.test' }).returning().then(async ([row]) => {
      await handle.pool.query(`insert into social_account_secrets (social_account_id, secrets) values ($1, 'sealed')`, [row!.id]);
    });
    expect(await deleteAgain(handle.db, { ...networks, keys: undefined }, { confirm: true })).toEqual({ found: 1, deleted: 0, busy: 0, refused: 1, failed: 0 });
    expect(await handle.db.select().from(accounts).where(eq(accounts.id, ada.accountId))).toHaveLength(1);
    await handle.db.delete(accounts).where(eq(accounts.id, ada.accountId));

    // With nothing brought back, it finds nothing.
    expect(await deleteAgain(handle.db, networks, { confirm: true })).toEqual({ found: 0, deleted: 0, busy: 0, refused: 0, failed: 0 });
  });
});
