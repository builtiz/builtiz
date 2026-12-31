import { randomUUID } from 'node:crypto';
import { accounts, drafts, posts, socialAccounts, type DbHandle, type Post } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { billingFor, planMonth } from '../src/billing/plans.js';
import { createNetworks } from '../src/networks/networks.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS, type TestApp, type TestPerson } from './helpers.js';

describe('Plan usage', () => {
  let handle: DbHandle;
  let queue: Queue;
  let api: TestApp;
  let plans: Map<string, 'free' | 'builder'>;
  let listed: string[];
  let person: TestPerson;
  let start: Date;
  let next: Date;

  beforeAll(async () => {
    handle = await freshDb();
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  });
  beforeEach(async () => {
    await forgetEveryone(handle);
    plans = new Map();
    const billing = billingFor('sandbox', plans);
    listed = billing.accounts as string[];
    api = await testApp(handle, queue, { networks: { ...createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS }), billing } });
    person = await api.person();
    plans.set(person.accountId, 'free');
    listed.push(person.accountId);
    const now = new Date((await handle.db.execute<{ now: string }>(sql`select now()::text as now`)).rows[0]!.now);
    const createdAt = new Date(now.getTime() - 10 * 86_400_000);
    await handle.db.update(accounts).set({ createdAt }).where(eq(accounts.id, person.accountId));
    ({ start, next } = planMonth({ monthFrom: createdAt }, now));
  });
  afterEach(async () => { await api?.close(); });
  afterAll(async () => {
    await queue?.stop();
    await handle?.pool.end();
  });

  async function accountFor(owner: TestPerson, network: 'bluesky' | 'linkedin' | 'x') {
    const [account] = await handle.db.insert(socialAccounts).values({
      accountId: owner.accountId, network, networkAccountId: randomUUID(), handle: 'demo',
    }).returning();
    return account!;
  }

  async function delivery(owner: TestPerson, account: Awaited<ReturnType<typeof accountFor>>, status: Post['status'], publishAt: Date, more: { problem?: string; text?: string } = {}) {
    const [draft] = await handle.db.insert(drafts).values({ accountId: owner.accountId }).returning();
    await handle.db.insert(posts).values({
      accountId: owner.accountId, draftId: draft!.id, socialAccountId: account.id, network: account.network,
      status, publishAt, text: more.text ?? 'Test post', ...(more.problem ? { problem: more.problem } : {}),
    });
  }

  it('counts per-account deliveries in the exact current Free month, including reservations and excluding other owners', async () => {
    const sky = await accountFor(person, 'bluesky');
    const linkedIn = await accountFor(person, 'linkedin');
    const other = await api.person();
    const othersSky = await accountFor(other, 'bluesky');
    const nowOfPeriod = new Date(start.getTime() + 11 * 86_400_000);
    await delivery(person, sky, 'posted', start);
    await delivery(person, linkedIn, 'scheduled', nowOfPeriod);
    await delivery(person, sky, 'on_hold', nowOfPeriod, { problem: 'needs_plan' });
    await delivery(person, sky, 'failed', nowOfPeriod);
    await delivery(person, sky, 'canceled', nowOfPeriod);
    await delivery(person, sky, 'scheduled', next);
    await delivery(person, sky, 'posted', new Date(start.getTime() - 1));
    await delivery(other, othersSky, 'posted', nowOfPeriod);

    await api.browser().get('/api/plan/usage').expect(401);
    await other.agent.get('/api/plan/usage').set('x-builtiz-account', person.accountId).expect(403);
    await other.agent.get('/api/plan/usage').expect(200, { usage: null });
    await person.agent.get('/api/plan/usage').expect(200, { usage: {
      plan: 'free', startsAt: start.toISOString(), resetsAt: next.toISOString(),
      other: { used: 2, limit: 15 }, x: { used: 0, limit: 0 }, xLinks: { used: 0, limit: 0 },
    } });
  });

  it('uses the paid plan X allowance and the same link classification as Schedule', async () => {
    plans.set(person.accountId, 'builder');
    const x = await accountFor(person, 'x');
    const sky = await accountFor(person, 'bluesky');
    await delivery(person, x, 'posted', start);
    await delivery(person, x, 'scheduled', start, { text: 'Read https://example.com' });
    await delivery(person, sky, 'scheduled', start);
    await person.agent.get('/api/plan/usage').set('x-builtiz-billing-mode', 'sandbox').expect(200, { usage: {
      plan: 'builder', startsAt: start.toISOString(), resetsAt: next.toISOString(),
      other: { used: 1, limit: null }, x: { used: 2, limit: 150 }, xLinks: { used: 1, limit: 25 },
    } });
  });
});
