import { ConnectRefused } from '@builtiz/connectors';
import { startLinkedInStandIn, type LinkedInStandIn } from '@builtiz/connectors/testing';
import { accounts, connectStarts, posts, socialAccountSecrets, socialAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNetwork } from '../src/fake-network.js';
import { noteKeyNotInUse, safeReturnPath } from '../src/networks/connect-starts.js';
import { KeyNotInUse } from '../src/networks/secrets.js';
import { networkRouter } from '../src/networks/network-router.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { checkPost, publishPost, type PublisherDeps } from '../src/publisher.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, waitFor, type TestApp, type TestPerson } from './helpers.js';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let stand: LinkedInStandIn;
let networks: Networks;
let deps: PublisherDeps;

beforeAll(async () => {
  handle = await freshDb();
  await forgetEveryone(handle);
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  stand = await startLinkedInStandIn();
  stand.addPerson('maya01', 'Maya Chen');
  stand.addPerson('sam02', 'Sam Lee');
  networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, LINKEDIN_DEV_URL: stand.url, LINKEDIN_POSTING_CLIENT_ID: stand.clientId, LINKEDIN_POSTING_CLIENT_SECRET: stand.clientSecret });
  deps = { db: handle.db, network: networkRouter(handle.db, networks, new FakeNetwork()), queue };
  api = await testApp(handle, queue, { networks });
});
beforeEach(async () => {
  stand.posts.length = 0;
  stand.creates = 0;
  stand.signInAs('maya01');
  await handle.db.execute(sql`truncate table ${posts}, ${socialAccounts}, ${connectStarts} cascade`);
});
afterAll(async () => {
  await api.close();
  await stand.close();
  await queue.stop();
  await handle.pool.end();
});

function expectStatus<T extends { status: number; body: any }>(answer: T, status: number): T {
  expect(answer.status, JSON.stringify(answer.body)).toBe(status);
  return answer;
}

/** Presses Connect LinkedIn, and answers where LinkedIn sends the browser back (the path and query on Builtiz). */
async function startAndAllow(person: TestPerson, body: Record<string, unknown> = {}) {
  const started = expectStatus(await person.agent.post('/api/social-accounts/linkedin/start').send(body), 200);
  const page = await fetch(started.body.address, { redirect: 'manual' });
  const back = new URL(page.headers.get('location')!);
  return { address: new URL(started.body.address), back: `${back.pathname}${back.search}`, state: back.searchParams.get('state')! };
}
/** Comes back to Builtiz, and answers where Builtiz then sends the browser. */
async function comeBack(person: TestPerson, path: string) {
  const answer = expectStatus(await person.agent.get(path), 303);
  return new URL(answer.headers.location!);
}
async function connectLinkedIn(person: TestPerson) {
  const { back } = await startAndAllow(person);
  const landed = await comeBack(person, back);
  expect(landed.searchParams.get('connected')).toBeTruthy();
  return landed.searchParams.get('connected')!;
}

describe('connecting LinkedIn', () => {
  it('a return whose key record goes after its check, once LinkedIn gave the sign-in: nothing is saved, the sign-in is ended at LinkedIn, and the person is back on their page', async () => {
    const person = await api.person();
    const record = (await handle.db.execute(sql`select name from job_runs where name like 'token-key:test:%'`)).rows[0] as { name: string };
    await handle.db.execute(sql`delete from job_runs where name = 'newest-key-not-in-use'`);
    const { back } = await startAndAllow(person, { returnPath: '/calendar' });
    const real = networks.connectors.linkedin.finishConnect!.bind(networks.connectors.linkedin);
    const exchanges = vi.spyOn(networks.connectors.linkedin, 'finishConnect').mockImplementation(async (...given) => {
      await handle.db.execute(sql`delete from job_runs where name = ${record.name}`);
      return real(...given);
    });
    const ended = vi.spyOn(networks.connectors.linkedin, 'signOut');
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const landed = await comeBack(person, back);
      expect(exchanges).toHaveBeenCalledTimes(1);
      expect(landed.pathname).toBe('/calendar');
      expect(landed.searchParams.get('problem')).toBe('network_unreachable');
      expect(ended).toHaveBeenCalledTimes(1);
      expect((await handle.db.execute(sql`select 1 from job_runs where name = 'newest-key-not-in-use'`)).rows).toHaveLength(1);
    } finally {
      said.mockRestore();
      exchanges.mockRestore();
      ended.mockRestore();
      await handle.db.execute(sql`insert into job_runs (name, period_seconds) values (${record.name}, 0) on conflict (name) do nothing`);
      await handle.db.execute(sql`delete from job_runs where name = 'newest-key-not-in-use'`);
    }
    expect(await handle.db.select().from(socialAccountSecrets)).toHaveLength(0);
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it('telling the status check of a key refusal never holds an answer: a write that hangs is left after 2 seconds, one that fails at once, and both are logged', async () => {
    const writes = (answer: () => Promise<void>) => ({ insert: () => ({ values: () => ({ onConflictDoUpdate: answer }) }) }) as unknown as typeof handle.db;
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      let done = false;
      const hanging = noteKeyNotInUse(writes(() => new Promise<void>(() => undefined)), new KeyNotInUse('test')).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(1_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await hanging;
      expect(said.mock.calls.flat().join(' ')).toMatch(/status check was not told/);
      said.mockClear();
      await noteKeyNotInUse(writes(() => Promise.reject(new Error('no database'))), new KeyNotInUse('test'));
      expect(said.mock.calls.flat().join(' ')).toMatch(/status check was not told/);
    } finally {
      vi.useRealTimers();
      said.mockRestore();
    }
  });

  it('with a newest key this API may not store with: a start is refused in plain words; a return asks LinkedIn nothing and goes back to the page it came from', async () => {
    const person = await api.person();
    const record = (await handle.db.execute(sql`select name from job_runs where name like 'token-key:test:%'`)).rows[0] as { name: string };
    const noted = async () => (await handle.db.execute(sql`delete from job_runs where name = 'newest-key-not-in-use' returning 1`)).rows.length;
    await noted();
    const { back } = await startAndAllow(person, { returnPath: '/calendar' });
    // The key's record goes, as after a restore in place without a restart.
    await handle.db.execute(sql`delete from job_runs where name = ${record.name}`);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exchanges = vi.spyOn(networks.connectors.linkedin, 'finishConnect');
    try {
      const refused = expectStatus(await person.agent.post('/api/social-accounts/linkedin/start').send({}), 500);
      expect(refused.body).toEqual({ message: "Builtiz can't connect accounts right now. Nothing was connected. Try again later." });
      expect(await noted()).toBe(1);
      const landed = await comeBack(person, back);
      expect(landed.pathname).toBe('/calendar');
      expect(landed.searchParams.get('problem')).toBe('network_unreachable');
      expect(exchanges).not.toHaveBeenCalled();
      expect(await noted()).toBe(1);
    } finally {
      said.mockRestore();
      exchanges.mockRestore();
      await handle.db.execute(sql`insert into job_runs (name, period_seconds) values (${record.name}, 0)`);
    }
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it('is offered only when its app keys are set', async () => {
    const person = await api.person();
    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200);
    expect(listed.body.offered).toEqual(['bluesky', 'linkedin', 'mastodon']);
    const without = await testApp(handle, queue, { networks: createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }) });
    try {
      const other = await without.person();
      expect((await other.agent.get('/api/social-accounts')).body.offered).toEqual(['bluesky', 'mastodon']);
      expect(expectStatus(await other.agent.post('/api/social-accounts/linkedin/start').send({}), 503).body.message).toContain('not set up');
    } finally {
      await without.close();
    }
  });

  it('sends the person to LinkedIn, and connects them when LinkedIn sends them back, with the date it ends', async () => {
    const logs = vi.spyOn(console, 'log');
    const errors = vi.spyOn(console, 'error');
    const person = await api.person();
    const { address, back } = await startAndAllow(person);
    expect(address.searchParams.get('redirect_uri')).toBe(`${api.config.appUrl}/api/social-accounts/linkedin/return`);
    expect(address.searchParams.get('scope')).toBe('openid profile w_member_social');
    const landed = await comeBack(person, back);
    expect(landed.origin).toBe(api.config.appUrl);
    expect(landed.pathname).toBe('/social-accounts');
    expect(Object.fromEntries(landed.searchParams)).toMatchObject({ again: '0', held: '0' });

    const listed = expectStatus(await person.agent.get('/api/social-accounts'), 200).body;
    expect(listed.accounts).toHaveLength(1);
    const account = listed.accounts[0];
    expect(account).toMatchObject({ id: landed.searchParams.get('connected'), network: 'linkedin', handle: '', name: 'Maya Chen', state: 'connected' });
    expect(account.avatarUrl).toMatch(/^https:\/\//);
    const days = (new Date(account.signInEndsAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(59.9);
    expect(days).toBeLessThan(60.1);

    // The sign-in is stored encrypted, and is in no answer and no log line.
    const [stored] = await handle.db.select().from(socialAccountSecrets).where(eq(socialAccountSecrets.socialAccountId, account.id));
    const { accessToken } = JSON.parse(networks.keys!.decrypt(stored!.secrets, `social_account_secrets:${account.id}:secrets`)) as { accessToken: string };
    expect(accessToken).toMatch(/^AQ/);
    expect(stored!.secrets).not.toContain(accessToken);
    expect(JSON.stringify(listed)).not.toContain(accessToken);
    const written = [...logs.mock.calls, ...errors.mock.calls].flat().map(String).join('\n');
    expect(written).not.toContain(accessToken);
    expect(written).not.toContain(stand.clientSecret);
    // The state is kept only as a hash, and the start is gone once used.
    expect(await handle.db.select().from(connectStarts)).toHaveLength(0);
    logs.mockRestore();
    errors.mockRestore();
  });

  it('uses a return once: the same address a second time changes nothing', async () => {
    const person = await api.person();
    const { back } = await startAndAllow(person);
    await comeBack(person, back);
    const again = await comeBack(person, back);
    expect(again.searchParams.get('problem')).toBe('took_too_long');
  });

  it("refuses a return to anyone but the person who started it, and never says whose it was", async () => {
    const maya = await api.person();
    const other = await api.person();
    const { back } = await startAndAllow(maya);
    const landed = await comeBack(other, back);
    expect(landed.searchParams.get('problem')).toBe('took_too_long');
    expect((await other.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
    // The start is still there for its own person.
    expect((await comeBack(maya, back)).searchParams.get('connected')).toBeTruthy();
  });

  it('refuses a return after 10 minutes', async () => {
    const person = await api.person();
    const { back } = await startAndAllow(person);
    await handle.db.update(connectStarts).set({ createdAt: sql`now() - interval '11 minutes'` });
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('took_too_long');
  });

  it('says so when the person pressed Cancel on LinkedIn, or left posting unticked', async () => {
    const person = await api.person();
    const { state } = await startAndAllow(person);
    // A Cancel comes back with an error and the same state.
    await handle.db.delete(connectStarts);
    const started = (await person.agent.post('/api/social-accounts/linkedin/start').send({})).body.address as string;
    const fresh = new URL(started).searchParams.get('state')!;
    const lines: string[] = [];
    const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
    const canceled = await comeBack(person, `/api/social-accounts/linkedin/return?error=user_cancelled_authorize&state=${encodeURIComponent(fresh)}`);
    said.mockRestore();
    expect(canceled.searchParams.get('problem')).toBe('canceled');
    expect(lines.join(' ')).toContain('sign-in not finished: canceled');
    expect(lines.join(' ')).not.toContain('user_cancelled_authorize');
    expect(canceled.searchParams.get('newConnect')).toBe('1');
    expect(state).toBeTruthy();

    stand.denyPostingOnce();
    const { back } = await startAndAllow(person);
    expect((await comeBack(person, back)).searchParams.get('problem')).toBe('posting_not_allowed');
    expect((await person.agent.get('/api/social-accounts')).body.accounts).toHaveLength(0);
  });

  it('links a refused reconnect back to its verified account without accepting another account from the callback', async () => {
    const person = await api.person();
    const other = await api.person();
    const id = await connectLinkedIn(person);
    const otherId = await connectLinkedIn(other);
    stand.denyPostingOnce();
    const { back } = await startAndAllow(person, { socialAccountId: id, returnPath: `/calendar?week=2026-12-21&repairAccount=${otherId}&connected=${otherId}&again=1&held=1&problem=canceled&network=x&newConnect=1` });
    const callback = `${back}&repairAccount=${otherId}&newConnect=1`;

    const foreign = await comeBack(other, callback);
    expect(Object.fromEntries(foreign.searchParams)).toMatchObject({ problem: 'took_too_long' });
    expect(foreign.searchParams.has('repairAccount')).toBe(false);
    expect(foreign.searchParams.has('newConnect')).toBe(false);

    const wrongNetwork = await comeBack(person, callback.replace('/linkedin/return', '/x/return'));
    expect(wrongNetwork.searchParams.get('problem')).toBe('took_too_long');
    expect(wrongNetwork.searchParams.has('repairAccount')).toBe(false);
    expect(wrongNetwork.searchParams.has('newConnect')).toBe(false);

    const refused = await comeBack(person, callback);
    expect(refused.pathname).toBe('/calendar');
    expect(Object.fromEntries(refused.searchParams)).toEqual({ network: 'linkedin', problem: 'posting_not_allowed', repairAccount: id, week: '2026-12-21' });
    const replayed = await comeBack(person, callback);
    expect(replayed.searchParams.get('problem')).toBe('took_too_long');
    expect(replayed.searchParams.has('repairAccount')).toBe(false);
    expect(replayed.searchParams.has('newConnect')).toBe(false);
  });

  it('strips an unverified repair account from an expired reconnect or a new connect', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const returnPath = `/calendar?repairAccount=${id}&newConnect=1`;
    const expired = await startAndAllow(person, { socialAccountId: id, returnPath });
    await handle.db.update(connectStarts).set({ createdAt: sql`now() - interval '11 minutes'` });
    const late = await comeBack(person, expired.back);
    expect(late.searchParams.get('problem')).toBe('took_too_long');
    expect(late.searchParams.has('repairAccount')).toBe(false);
    expect(late.searchParams.has('newConnect')).toBe(false);

    stand.denyPostingOnce();
    const fresh = await startAndAllow(person, { returnPath });
    const refused = await comeBack(person, fresh.back);
    expect(refused.searchParams.get('problem')).toBe('posting_not_allowed');
    expect(refused.searchParams.has('repairAccount')).toBe(false);
    expect(refused.searchParams.get('newConnect')).toBe('1');
  });

  it('a reconnect signed in as someone else changes nothing', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    stand.signInAs('sam02');
    const { back } = await startAndAllow(person, { socialAccountId: id, returnPath: '/social-accounts?access=old&connect=1&reconnect=other' });
    const refused = await comeBack(person, back);
    expect(refused.pathname).toBe('/social-accounts');
    for (const key of ['access', 'connect', 'reconnect']) expect(refused.searchParams.has(key)).toBe(false);
    expect(refused.searchParams.get('problem')).toBe('other_account');
    expect(refused.searchParams.get('repairAccount')).toBe(id);
    const accounts = (await person.agent.get('/api/social-accounts')).body.accounts;
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ id, name: 'Maya Chen' });
  });

  it('a reconnect starts the 60 days again, clears the reminder, and schedules the posts still ahead', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'Shipping day' })).body;
    const scheduled = expectStatus(
      await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }),
      201,
    ).body;
    await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(Date.now() - 1000), signInReminder: 'day' });
    expect(scheduled.posts).toHaveLength(1);
    expect(await publishPost(deps, scheduled.posts[0].id)).toBe('skipped');
    // The worker ends it; the post waits.
    const { endLapsedSignIns } = await import('../src/networks/social-accounts.js');
    expect(await endLapsedSignIns(handle.db, networks)).toBe(1);
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'needs_reconnecting', onHold: 1 });
    const { back } = await startAndAllow(person, { socialAccountId: id, returnPath: '/calendar' });
    const landed = await comeBack(person, back);
    expect(landed.pathname).toBe('/calendar');
    expect(Object.fromEntries(landed.searchParams)).toMatchObject({ connected: id, again: '1', held: '0' });
    const [row] = await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ status: 'connected', signInReminder: null });
    expect(row!.signInEndsAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
  });

  it('a reconnect of another person\'s social account is not found', async () => {
    const maya = await api.person();
    const id = await connectLinkedIn(maya);
    const other = await api.person();
    expectStatus(await other.agent.post('/api/social-accounts/linkedin/start').send({ socialAccountId: id }), 404);
  });

  it('only ever goes back to a page of Builtiz', () => {
    expect(safeReturnPath('/calendar')).toBe('/calendar');
    expect(safeReturnPath('/calendar?post=4f9c&view=week')).toBe('/calendar?post=4f9c&view=week');
    // Every character a browser leaves as it is in a path or a query comes back too (a space reads as +), never Social accounts.
    expect(safeReturnPath('/?q=launch+notes,v2:beta')).toBe('/?q=launch+notes,v2:beta');
    expect(safeReturnPath("/drafts/x?a=(1)*!$';@")).toBe("/drafts/x?a=(1)*!$';@");
    // Judged as the browser will resolve it: a machine address is never a page to come back to, however it is spelled.
    for (const machine of ['/x/%2e%2e/api/y', '/api/drafts', '/API/drafts', '/%61pi/drafts', '/mcp', '/.well-known/x', '/x/%2E%2E/mcp', '/%2e%2e/api']) {
      expect(safeReturnPath(machine), machine).toBe('/social-accounts');
    }
    expect(safeReturnPath('/apis-and-more')).toBe('/apis-and-more');
    // Anything after the name but a letter, digit or hyphen, and any spelling that decodes to it, however many times.
    for (const machine of ['/api;x/y', '/api%3fx', '/api%00', '/%2561pi/x', '/x/%252e%252e/api', '/mcp;x', '/.well-known%2fx', '/API.x']) expect(safeReturnPath(machine), machine).toBe('/social-accounts');
    for (const bad of ['//evil.test', 'https://evil.test', '/\\evil.test', 'javascript:alert(1)', '/a b', '', 7, null, '/'.padEnd(400, 'a'), '/.//evil.test', '/calendar//evil.test', '/../calendar', '/calendar/./x']) {
      expect(safeReturnPath(bad)).toBe('/social-accounts');
    }
  });

  it('Bluesky has no sign-in page to start', async () => {
    const person = await api.person();
    expectStatus(await person.agent.post('/api/social-accounts/bluesky/start').send({}), 404);
  });
});

describe('posting to LinkedIn', () => {
  async function scheduledPost(person: TestPerson, socialAccountId: string, text: string) {
    const made = (await person.agent.post('/api/drafts').send({ title: '', text })).body;
    const answer = expectStatus(
      await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId }),
      201,
    ).body;
    expect(answer.posts).toHaveLength(1);
    const id = answer.posts[0].id as string;
    await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, id));
    return id;
  }

  it('takes 3,000 characters and refuses more, in plain words', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'a'.repeat(3001) })).body;
    const refused = expectStatus(
      await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }),
      400,
    );
    expect(refused.body.message).toContain('LinkedIn');
    const fits = (await person.agent.post('/api/drafts').send({ title: '', text: 'a'.repeat(3000) })).body;
    expectStatus(await person.agent.post(`/api/drafts/${fits.id}/schedule`).send({ revision: fits.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id }), 201);
  });

  it('posts once, with hashtags as LinkedIn hashtags and a link card Builtiz built', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const postId = await scheduledPost(person, id, `Day 3 #buildinpublic, notes (draft): ${stand.pageUrl}`);
    expect(await publishPost(deps, postId)).toBe('posted');
    expect(stand.posts).toHaveLength(1);
    expect(stand.posts[0]!.commentary).toBe(`Day 3 {hashtag|\\#|buildinpublic}, notes \\(draft\\): ${stand.pageUrl.replace(/_/g, '\\_')}`);
    expect(stand.posts[0]!.article).toMatchObject({ source: stand.pageUrl, title: 'A page about Builtiz', description: 'What the page says.', thumbnail: 'urn:li:image:D4E1' });
    const read = expectStatus(await person.agent.get(`/api/posts/${postId}`), 200).body;
    expect(read).toMatchObject({ state: 'posted', network: 'linkedin', socialAccount: { id, name: 'Maya Chen', handle: '' } });
    expect(read.url).toMatch(/^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:share:\d+\/$/);
    const listed = (await person.agent.get('/api/social-accounts').expect(200)).body;
    expect(listed.accounts[0].recentPostUrl).toBe(read.url);
  });

  it('a lost reply asks the person, and their answer settles it either way, never by sending again', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const first = await scheduledPost(person, id, 'first');
    stand.next('lost_reply');
    expect(await publishPost(deps, first)).toBe('unconfirmed');
    // A check never settles or fails it: LinkedIn cannot be asked, so the post is the person's to settle.
    expect(await checkPost(deps, first)).toBe('skipped');
    expect(expectStatus(await person.agent.get(`/api/posts/${first}`), 200).body).toMatchObject({ state: 'checking', problem: 'unclear' });
    const posted = expectStatus(await person.agent.post(`/api/posts/${first}/settle`).send({ posted: true }), 200).body;
    expect(posted).toMatchObject({ state: 'posted', problem: null, url: null });
    // Pressed twice: the same answer, nothing more.
    expectStatus(await person.agent.post(`/api/posts/${first}/settle`).send({ posted: true }), 200);
    expectStatus(await person.agent.post(`/api/posts/${first}/settle`).send({ posted: false }), 409);

    const second = await scheduledPost(person, id, 'second');
    stand.next('error_unsent');
    expect(await publishPost(deps, second)).toBe('unconfirmed');
    expect(await checkPost(deps, second)).toBe('skipped');
    const failed = expectStatus(await person.agent.post(`/api/posts/${second}/settle`).send({ posted: false }), 200).body;
    expect(failed).toMatchObject({ state: 'failed', problem: 'not_on_network' });
    // LinkedIn may still show it late: the person's answer does not end the 15-minute wait, so the same words
    // can never go out twice. Scheduling it again is refused until then, in plain words.
    const draft = (await person.agent.get(`/api/drafts/${failed.draftId}`)).body;
    const tooSoon = await person.agent.post(`/api/drafts/${failed.draftId}/schedule`).send({ revision: draft.revision, publishAt: new Date(Date.now() + 3_600_000).toISOString(), socialAccountId: id });
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body.message).toContain('15 minutes');
    expect(stand.creates).toBe(2);
    expect(stand.creates).toBe(2);
    expect(stand.posts).toHaveLength(1);

    // Another person's post, a post that needs no answer, and a body without the answer.
    const other = await api.person();
    expectStatus(await other.agent.post(`/api/posts/${first}/settle`).send({ posted: true }), 404);
    expectStatus(await person.agent.post(`/api/posts/${first}/settle`).send({}), 400);
  });

  it('a sign-in LinkedIn refuses puts the post on hold, and the account says Reconnect', async () => {
    const person = await api.person();
    const id = await connectLinkedIn(person);
    const postId = await scheduledPost(person, id, 'refused sign-in');
    stand.revokeAll();
    expect(await publishPost(deps, postId)).toBe('on_hold');
    expect(expectStatus(await person.agent.get(`/api/posts/${postId}`), 200).body).toMatchObject({ state: 'on_hold', problem: 'needs_reconnecting' });
    expect((await person.agent.get('/api/social-accounts')).body.accounts[0]).toMatchObject({ state: 'needs_reconnecting', problem: 'needs_reconnecting', onHold: 1 });
    expect(stand.posts).toHaveLength(0);
  });
});

describe('before a LinkedIn sign-in ends', () => {
  it('reminds once 7 days before, and once 1 day before only when posts are due after the end, never at night', async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const mailer = memoryMailer();
    const person = await api.person();
    const id = await connectLinkedIn(person);
    await person.agent.patch('/api/account').send({ timeZone: 'America/Los_Angeles' });
    // 18:00 UTC is 10:00 in Los Angeles.
    const today = new Date();
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 30, 18));
    const at = (hours: number) => new Date(day.getTime() + hours * 3_600_000);
    await handle.db.update(socialAccounts).set({ signInEndsAt: at(6 * 24) }).where(eq(socialAccounts.id, id));

    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(-12 * 24))).toBe(0);
    // 03:00 in Los Angeles: not now.
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(-7))).toBe(0);
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', day)).toBe(1);
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(1))).toBe(0);
    const week = mailer.sent.at(-1)!;
    expect(week.to).toBe(person.email);
    const { sameYear } = await import('../src/networks/email-name.js');
    const ends = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear(at(6 * 24), 'America/Los_Angeles') ? {} : { year: 'numeric' }), timeZone: 'America/Los_Angeles' }).format(at(6 * 24));
    expect(week.subject).toBe(`Reconnect LinkedIn by ${ends}`);
    expect(week.text).toContain(`Builtiz can post as Maya Chen until ${ends}, 10:00 AM (Los Angeles time).`);
    expect(week.text).toContain(`https://app.builtiz.test/social-accounts?reconnect=${id}`);
    expect(week.text).not.toMatch(/token|OAuth|expire/i);

    // The last day, with nothing due after the end: no second email.
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(5 * 24 + 2))).toBe(0);
    // A post due after the end: the second email, once.
    const made = (await person.agent.post('/api/drafts').send({ title: '', text: 'after the end' })).body;
    expectStatus(await person.agent.post(`/api/drafts/${made.id}/schedule`).send({ revision: made.revision, publishAt: at(7 * 24).toISOString(), socialAccountId: id }), 201);
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(5 * 24 + 3))).toBe(1);
    expect(mailer.sent.at(-1)!.text).toContain('1 scheduled post is due after that.');
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', at(5 * 24 + 4))).toBe(0);
  });

  it('does not claim or email reconnect reminders for an account pending deletion', async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const noon = new Date('2027-01-15T12:00:00Z');
    const pending = await api.person();
    const active = await api.person();
    await handle.db.update(accounts).set({ deletionRequestedAt: noon }).where(eq(accounts.id, pending.accountId));
    for (const person of [pending, active]) {
      await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'linkedin', networkAccountId: person.accountId, handle: '', name: 'Example', signInEndsAt: new Date(noon.getTime() + 6 * 86_400_000) });
    }
    const mailer = memoryMailer();
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', noon)).toBe(1);
    expect(mailer.sent.map((email) => email.to)).toEqual([active.email]);
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, pending.accountId)))[0]?.signInReminder).toBeNull();
  });

  it('skips a reminder if deletion is confirmed after selection but before the claim', async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const noon = new Date('2027-01-15T12:00:00Z');
    const person = await api.person();
    await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'linkedin', networkAccountId: person.accountId, handle: '', name: 'Example', signInEndsAt: new Date(noon.getTime() + 6 * 86_400_000) });
    const mailer = memoryMailer();
    const holder = await handle.pool.connect();
    await holder.query('begin');
    let sweep: Promise<number> | undefined;
    try {
      await holder.query('select id from accounts where id = $1 for update', [person.accountId]);
      await holder.query('update accounts set deletion_requested_at = $2 where id = $1', [person.accountId, noon]);
      sweep = remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', noon);
      await waitFor(async () => {
        const { rows } = await handle.pool.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0");
        return rows[0].n ? true : undefined;
      }, 5000);
      await holder.query('commit');
      expect(await sweep).toBe(0);
      expect(mailer.sent).toHaveLength(0);
      expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.accountId, person.accountId)))[0]?.signInReminder).toBeNull();
    } finally {
      await holder.query('rollback');
      holder.release();
      await sweep;
    }
  });

  it('reminds an account whose time zone this runtime does not know in universal time, and still reminds the others', async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const today = new Date();
    // 18:00 UTC: inside the hours of both.
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 30, 18));
    for (const timeZone of ['Mars/Olympus', 'America/Los_Angeles']) {
      const person = await api.person();
      await handle.db.update(accounts).set({ timeZone }).where(eq(accounts.id, person.accountId));
      await handle.db.insert(socialAccounts).values({ accountId: person.accountId, network: 'linkedin', networkAccountId: `li:${timeZone}`, handle: '', name: timeZone, signInEndsAt: new Date(day.getTime() + 6 * 86_400_000) });
    }
    const mailer = memoryMailer();
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test', day)).toBe(2);
    expect(mailer.sent.map((email) => /\((.*?)\)/.exec(email.text)?.[1]).sort()).toEqual(['Los Angeles time', 'universal time']);
  });

  it('the email after it ended says how to reconnect LinkedIn, with no app password', async () => {
    const { needsReconnectingEmail } = await import('../src/networks/reconnect-email.js');
    const mail = needsReconnectingEmail({ to: 'a@b.test', network: 'linkedin', handle: '', name: 'Maya Chen', cannotPost: false, onHold: 2, at: new Date('2027-01-21T18:00:00Z'), timeZone: 'America/Los_Angeles', link: 'https://app.builtiz.test/x' });
    expect(mail.subject).toBe('LinkedIn needs reconnecting');
    expect(mail.text).toContain("LinkedIn no longer accepts Builtiz's sign-in for Maya Chen");
    expect(mail.text).toContain('You sign in on LinkedIn again');
    expect(mail.text).not.toContain('app password');
    expect(mail.text).not.toContain('@');
  });
});

describe('a name in an email', () => {
  it('is one plain line, never an address, and short', async () => {
    const { nameForEmail } = await import('../src/networks/email-name.js');
    expect(nameForEmail('Maya Chen')).toBe('Maya Chen');
    expect(nameForEmail("Siobhán O'Neill-Ruiz")).toBe("Siobhán O'Neill-Ruiz");
    expect(nameForEmail('चिंतन ठक्कर')).toBe('चिंतन ठक्कर');
    expect(nameForEmail('Maya\r\nClick here\tnow')).toBe('Maya Click here now');
    expect(nameForEmail('evil．com')).toBeUndefined();
    expect(nameForEmail('Call 555')).toBeUndefined();
    expect(nameForEmail('Reconnect at https://evil.test')).toBeUndefined();
    expect(nameForEmail('evil.com support')).toBeUndefined();
    expect(nameForEmail('a@b')).toBeUndefined();
    expect(nameForEmail('\u0000​')).toBeUndefined();
    expect(Array.from(nameForEmail('x'.repeat(200))!)).toHaveLength(60);
  });

  it('a reminder that could not be sent is tried again by the next sweep', async () => {
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const person = await api.person();
    const id = await connectLinkedIn(person);
    await person.agent.patch('/api/account').send({ timeZone: 'UTC' });
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    await handle.db.update(socialAccounts).set({ signInEndsAt: new Date(noon.getTime() + 5 * 86_400_000) }).where(eq(socialAccounts.id, id));
    const failing = { sent: [] as unknown[], send: async () => Promise.reject(new Error('smtp down')) };
    expect(await remindSignInsEnding(handle.db, failing as never, 'https://app.builtiz.test', noon)).toBe(0);
    expect((await handle.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.signInReminder).toBeNull();
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    expect(await remindSignInsEnding(handle.db, memoryMailer(), 'https://app.builtiz.test', noon)).toBe(1);
  });
});

describe('the stand-in address', () => {
  it('is taken only on this machine, so a real sign-in never goes elsewhere', async () => {
    const { onThisMachine } = await import('../src/networks/networks.js');
    expect(onThisMachine('http://127.0.0.1:4011')).toBe(true);
    expect(onThisMachine('http://localhost:4011')).toBe(true);
    expect(onThisMachine('https://evil.test')).toBe(false);
    expect(onThisMachine('http://127.0.0.1.evil.test')).toBe(false);
    expect(onThisMachine('not a url')).toBe(false);
    expect(() => createNetworks({ LINKEDIN_DEV_URL: 'https://evil.test' })).toThrow('on this machine');
    expect(() => createNetworks({ LINKEDIN_DEV_URL: 'http://127.0.0.1:4011', NODE_ENV: 'production' })).toThrow();
  });
});

describe('a return that fails in an unexpected way', () => {
  it('still comes back to Builtiz with a plain problem, never an error page', async () => {
    const broken: Networks = {
      ...networks,
      connectors: {
        ...networks.connectors,
        linkedin: { ...networks.connectors.linkedin, finishConnect: async () => Promise.reject(new Error('the answer could not be read')) },
      },
    };
    const other = await testApp(handle, queue, { networks: broken });
    try {
      const person = await other.person();
      const { back } = await startAndAllow(person, { returnPath: '/social-accounts?newConnect=1' });
      const lines: string[] = [];
      const said = vi.spyOn(console, 'error').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      const answer = expectStatus(await person.agent.get(`${back}&newConnect=1`), 303);
      said.mockRestore();
      const landed = new URL(answer.headers.location!);
      expect(landed.pathname).toBe('/social-accounts');
      expect(Object.fromEntries(landed.searchParams)).toEqual({ network: 'linkedin', problem: 'network_unreachable' });
      expect(lines.join(' ')).toContain('return could not be finished');
      expect(lines.join(' ')).not.toContain('the answer could not be read');
    } finally {
      await other.close();
    }
  });
});

describe('a return the provider refuses', () => {
  it('keeps the structured problem and drops the provider detail', async () => {
    const marker = 'private-user@example.test private-password';
    const broken: Networks = {
      ...networks,
      connectors: {
        ...networks.connectors,
        linkedin: { ...networks.connectors.linkedin, finishConnect: async () => Promise.reject(new ConnectRefused('network_unreachable', marker)) },
      },
    };
    const other = await testApp(handle, queue, { networks: broken });
    try {
      const person = await other.person();
      const { back } = await startAndAllow(person);
      const lines: string[] = [];
      const said = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.map(String).join(' ')));
      const landed = await comeBack(person, back);
      said.mockRestore();
      expect(landed.searchParams.get('problem')).toBe('network_unreachable');
      expect(lines.join(' ')).toContain('connect refused: network_unreachable');
      expect(lines.join(' ')).not.toContain(marker);
    } finally {
      await other.close();
    }
  });
});

describe('limits and clocks', () => {
  it('refuses an 11th start within 5 minutes, so the table of starts cannot be filled', async () => {
    const person = await api.person();
    for (let i = 0; i < 10; i += 1) expectStatus(await person.agent.post('/api/social-accounts/linkedin/start').send({}), 200);
    const refused = expectStatus(await person.agent.post('/api/social-accounts/linkedin/start').send({}), 429);
    expect(refused.body).toMatchObject({ problem: 'too_many_tries' });
    expect(await handle.db.select().from(connectStarts)).toHaveLength(10);
  });

  it("times a reminder by the database's clock when no time is named", async () => {
    const { memoryMailer } = await import('../src/sign-in/mailer.js');
    const { remindSignInsEnding } = await import('../src/networks/sign-in-reminders.js');
    const person = await api.person();
    const id = await connectLinkedIn(person);
    // A zone where it is always daytime for the check: the hour there is the database's hour plus an offset that lands at noon.
    const hour = ((await handle.db.execute<{ hour: number }>(sql`select extract(hour from now() at time zone 'UTC')::int as hour`)).rows[0] as { hour: number }).hour;
    const offset = ((12 - hour + 36) % 24) - 12;
    const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    await person.agent.patch('/api/account').send({ timeZone: zone });
    await handle.db.update(socialAccounts).set({ signInEndsAt: sql`now() + interval '5 days'` }).where(eq(socialAccounts.id, id));
    const mailer = memoryMailer();
    expect(await remindSignInsEnding(handle.db, mailer, 'https://app.builtiz.test')).toBe(1);
    expect(mailer.sent).toHaveLength(1);
  });
});

it.each(['now', 'later', 'bulk'] as const)('stale general approval cannot replace an unseen LinkedIn delivery after the wait (%s)', async (when) => {
  const person = await api.person();
  const destination = await connectLinkedIn(person);
  const draft = (await person.agent.post('/api/drafts').send({ title: '', text: 'Fictional paper studio opens Saturday.' }).expect(201)).body;
  const route = `/api/drafts/${draft.id}/schedule`;
  // Tab A opens the general approval when there is no prior delivery on this destination.
  const selection = { revision: draft.revision, socialAccountIds: [destination] };
  const stale = { ...selection, ...(when === 'now' ? { now: true } : { publishAt: new Date(Date.now() + 3_600_000).toISOString() }) };
  const confirm = async () => {
    if (when !== 'bulk') {
      const reply = await person.agent.post(route).set('x-builtiz-fetch-mode', 'cors').send(stale);
      expect(reply.status).toBe(409);
      expect(reply.body.message).toContain('Check the post before trying again.');
      return;
    }
    const reply = await person.agent.post('/api/drafts/schedule-many').send({ items: [{ id: draft.id, ...stale }] }).expect(200);
    expect(reply.body.results).toEqual([{ id: draft.id, outcome: 'refused', reason: 'This post changed. Nothing was scheduled. Check the post before trying again.' }]);
  };

  // Tab B schedules first. Only the local LinkedIn stand-in receives a send and drops its reply.
  const first = (await person.agent.post(route).set('x-builtiz-fetch-mode', 'cors').send({ ...selection, now: true }).expect(201)).body.posts[0];
  await handle.db.update(posts).set({ publishAt: new Date(Date.now() - 1_000) }).where(eq(posts.id, first.id));
  stand.next('lost_reply');
  expect(await publishPost(deps, first.id)).toBe('unconfirmed');
  expect(stand.posts).toHaveLength(1);
  const settled = await person.agent.post(`/api/posts/${first.id}/settle`).send({ posted: false }).expect(200);
  expect(settled.body).toMatchObject({ state: 'failed', problem: 'not_on_network' });
  expect((await person.agent.get(`/api/drafts/${draft.id}`).expect(200)).body.revision).toBe(selection.revision);
  // Inside the wait it must be blocked. Advance only this attempt's clock, never the whole database.
  await confirm();
  const aged = await handle.db.execute(sql`update publish_attempts set armed_at = now() - interval '16 minutes',
    claimed_at = now() - interval '16 minutes' where post_id = ${first.id} returning post_id`);
  expect(aged.rows).toHaveLength(1);

  await confirm();
  const rows = await handle.db.select({ id: posts.id, status: posts.status }).from(posts).where(eq(posts.draftId, draft.id));
  const jobs = await handle.db.execute(sql`select 1 from pgboss.job j join posts p on j.data->>'postId' = p.id::text
    where j.name = 'publish-post' and p.draft_id = ${draft.id} and p.id <> ${first.id}`);
  // Avoid running any replacement job. Observe the API decision, original row and queued work together.
  expect({
    original: rows.find(row => row.id === first.id)?.status,
    replacements: rows.filter(row => row.id !== first.id).length, newJobs: jobs.rows.length, standPosts: stand.posts.length,
  }).toEqual({ original: 'failed', replacements: 0, newJobs: 0, standPosts: 1 });

  // Opening the failed delivery and explicitly reviewing it permits a deliberate retry after the wait.
  const { body: current } = await person.agent.get(`/api/posts/${first.id}`).expect(200);
  const retryReview = { postId: current.id, socialAccountId: destination, network: 'linkedin',
    state: current.state, problem: current.problem, publishAt: current.publishAt };
  const retry = await person.agent.post(`/api/drafts/${draft.id}/retry-reviewed`).set('x-builtiz-fetch-mode', 'cors')
    .send({ ...stale, retryReview }).expect(201);
  expect(retry.body.posts[0]).toMatchObject({ state: 'scheduled', socialAccount: { id: destination } });
  expect(retry.body.posts[0].id).not.toBe(first.id);
  expect(stand.posts).toHaveLength(1);
});

it('reviewed general approval checks every selected failed delivery, then schedules a retry alongside a fresh destination', async () => {
  const person = await api.person();
  const firstPlace = await connectLinkedIn(person);
  const draft = (await person.agent.post('/api/drafts').send({ text: 'Fictional pottery collection.' }).expect(201)).body;
  const route = `/api/drafts/${draft.id}/schedule-reviewed`;
  const send = (body: Record<string, unknown>) => person.agent.post(route).set('x-builtiz-fetch-mode', 'cors').send(body);
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const firstSelection = { revision: draft.revision, socialAccountIds: [firstPlace], publishAt: at };
  await send(firstSelection).expect(400);
  const first = (await send({ ...firstSelection, failedReviews: [] }).expect(201)).body.posts[0];
  await send({ ...firstSelection, failedReviews: [] }).expect(200);
  await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, first.id));
  stand.signInAs('sam02');
  const freshPlace = await connectLinkedIn(person);
  const current = (await person.agent.get(`/api/posts/${first.id}`).expect(200)).body;
  const review = { postId: current.id, socialAccountId: firstPlace, network: current.network,
    state: current.state, problem: current.problem, publishAt: current.publishAt };
  const both = { ...firstSelection, socialAccountIds: [firstPlace, freshPlace] };
  const checkUnchanged = async () => {
    const rows = await handle.db.select({ id: posts.id, status: posts.status }).from(posts).where(eq(posts.draftId, draft.id));
    expect(rows).toEqual([{ id: first.id, status: 'failed' }]);
  };
  await send({ ...both, failedReviews: [] }).expect(409);
  await send({ ...both, failedReviews: [review, review] }).expect(400);
  await send({ ...both, failedReviews: [review], retryReview: review }).expect(400);
  await send({ ...both, failedReviews: [{ ...review, state: 'on_hold' }] }).expect(400);
  await send({ ...both, failedReviews: [{ ...review, publishAt: new Date(Date.parse(current.publishAt) + 1000).toISOString() }] }).expect(409);
  await send({ ...both, socialAccountIds: [freshPlace], failedReviews: [review] }).expect(409);
  await checkUnchanged();
  const accepted = await send({ ...both, failedReviews: [review] }).expect(201);
  expect(accepted.body.posts).toEqual(expect.arrayContaining([
    expect.objectContaining({ state: 'scheduled', socialAccount: expect.objectContaining({ id: firstPlace }) }),
    expect.objectContaining({ state: 'scheduled', socialAccount: expect.objectContaining({ id: freshPlace }) }),
  ]));
  expect(accepted.body.posts).toHaveLength(2);
  expect(accepted.body.posts.map((post: { id: string }) => post.id)).not.toContain(first.id);
  await send({ ...both, failedReviews: [review] }).expect(409);
  expect(stand.posts).toHaveLength(0);
});

it('reviewed general approval supports the explicit test destination and refuses a stale change there', async () => {
  const person = await api.person();
  const draft = (await person.agent.post('/api/drafts').send({ text: 'Fictional test collection.' }).expect(201)).body;
  const route = `/api/drafts/${draft.id}/schedule-reviewed`;
  const send = (body: Record<string, unknown>) => person.agent.post(route).set('x-builtiz-fetch-mode', 'cors').send(body);
  const selection = { revision: draft.revision, socialAccountId: null, now: true };
  const first = (await send({ ...selection, failedReviews: [] }).expect(201)).body.posts[0];
  await handle.db.update(posts).set({ status: 'failed', problem: 'refused' }).where(eq(posts.id, first.id));
  const current = (await person.agent.get(`/api/posts/${first.id}`).expect(200)).body;
  const review = { postId: current.id, socialAccountId: null, network: 'test', state: 'failed', problem: current.problem, publishAt: current.publishAt };
  await send({ ...selection, failedReviews: [] }).expect(409);
  await send({ ...selection, failedReviews: [{ ...review, network: 'linkedin' }] }).expect(400);
  await send({ ...selection, failedReviews: [{ ...review, problem: 'not_on_network' }] }).expect(409);
  const replacement = (await send({ ...selection, failedReviews: [review] }).expect(201)).body.posts[0];
  expect(replacement).toMatchObject({ state: 'scheduled', socialAccount: null, network: 'test' });
  expect(replacement.id).not.toBe(first.id);
  await send({ ...selection, failedReviews: [review] }).expect(409);
});
