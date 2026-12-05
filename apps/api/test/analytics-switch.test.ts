import { createAnalytics, eventId, fakeTransport, posthogDeleter, useAnalytics, type Analytics, type DeleterSetup, type FakeTransport } from '@builtiz/analytics';
import { startPostHogStandIn, type PostHogStandIn } from '@builtiz/analytics/testing';
import { accounts, deletedAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteAnalytics } from '../src/delete-account.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

/**
 * "Share how I use Builtiz" (Settings > Privacy; stress case 16): `GET` and `PATCH /api/analytics`, against real
 * Postgres, the fake transport for events and a stand-in PostHog over real HTTP for deletions. Keys are made up.
 */

const WAIT_MS = 100;
let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let posthog: PostHogStandIn;
let setup: DeleterSetup;
let transport: FakeTransport;
let before: Analytics;
const logged: string[] = [];

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  posthog = await startPostHogStandIn();
  setup = { kind: 'on', deleter: posthogDeleter({ key: 'test-personal-key', projectId: '7', apiHost: posthog.url }) };
  api = await testApp(handle, queue, { analytics: { deleter: setup, waitMs: WAIT_MS, log: (line) => logged.push(line) } });
});
afterAll(async () => {
  useAnalytics(before);
  await api.close();
  await posthog.close();
  await queue.stop();
  await handle.pool.end();
});
beforeEach(async () => {
  await forgetEveryone(handle);
  await handle.db.delete(deletedAccounts);
  posthog.received.length = 0;
  posthog.deleteAnswer = { status: 202 };
  logged.length = 0;
  transport = fakeTransport();
  const previous = useAnalytics(createAnalytics({ transport }));
  before ??= previous;
});

const deletions = () => posthog.received.filter((call) => call.kind === 'delete');
const settle = () => new Promise((resolve) => setTimeout(resolve, WAIT_MS * 4));
/** Lets the gate's background reads finish. */
const gates = () => new Promise((resolve) => setTimeout(resolve, 200));

describe('GET /api/analytics', () => {
  it('answers the choice, on for an account made under the new policy, and whether this copy counts', async () => {
    const ada = await api.person();
    expect((await ada.agent.get('/api/analytics').expect(200)).body).toEqual({ on: true, available: true });
    useAnalytics(createAnalytics({ transport: null }));
    expect((await ada.agent.get('/api/analytics').expect(200)).body).toEqual({ on: true, available: false });
  });

  it('is closed to someone signed out', async () => {
    await api.browser().get('/api/analytics').expect(401);
    await api.browser().patch('/api/analytics').send({ on: false }).expect(401);
  });
});

describe('PATCH /api/analytics', () => {
  it('turned off: saves at once, then deletes what PostHog holds for this account only, after the wait', async () => {
    const ada = await api.person();
    const bo = await api.person();
    expect((await ada.agent.patch('/api/analytics').send({ on: false }).expect(200)).body).toEqual({ on: false, available: true });
    const [row] = await handle.db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, ada.accountId));
    expect(row!.offAt).toBeInstanceOf(Date);
    // Nothing yet: events sent just before the switch are still on their way.
    expect(deletions()).toEqual([]);
    await settle();
    expect(deletions().map((call) => call.distinctIds)).toEqual([[ada.accountId]]);
    expect((await bo.agent.get('/api/analytics').expect(200)).body.on).toBe(true);

    // The same choice again changes nothing and deletes nothing more.
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await settle();
    expect(deletions()).toHaveLength(1);
  });

  it('turned on again before the wait ends: nothing is deleted', async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await settle();
    expect(deletions()).toEqual([]);
  });

  it('turned off, on and off again: only the last switch deletes, once', async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await settle();
    expect(deletions()).toHaveLength(1);
  });

  it('keeps the choice when PostHog refuses the deletion, and logs only why, in a word', async () => {
    const ada = await api.person();
    posthog.deleteAnswer = { status: 503, body: { detail: 'secret detail' } };
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await settle();
    expect((await ada.agent.get('/api/analytics').expect(200)).body.on).toBe(false);
    expect(logged).toEqual(['[analytics] sharing turned off, PostHog did not delete: HTTP 503. delete-account --analytics asks again.']);
  });

  it('turned on: tells PostHog the sign-up day and how the person signs in, with account_created from the account', async () => {
    const ada = await api.person();
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, ada.accountId));
    await gates();
    transport.events.length = 0;
    transport.persons.length = 0;

    expect((await ada.agent.patch('/api/analytics').send({ on: true }).expect(200)).body).toEqual({ on: true, available: true });
    await gates();
    const [account] = await handle.db.select({ createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.id, ada.accountId));
    expect(transport.persons).toEqual([{ distinctId: ada.accountId, properties: { signed_up_on: account!.createdAt.toISOString().slice(0, 10), sign_in_method: 'email' } }]);
    expect(transport.events).toEqual([
      { distinctId: ada.accountId, event: 'account_created', properties: { sign_in_method: 'email' }, uuid: eventId('account_created', ada.accountId), timestamp: account!.createdAt },
    ]);

    // Already on: nothing is sent again.
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await gates();
    expect(transport.events).toHaveLength(1);
  });

  it('refuses anything but true or false, with a sentence, and saves nothing', async () => {
    const ada = await api.person();
    for (const body of [{}, { on: 'false' }, { on: null }, [false]]) {
      const refused = await ada.agent.patch('/api/analytics').send(body).expect(400);
      expect(refused.body.message).toBe("Builtiz couldn't read the setting, so nothing was saved. Send `on` as true or false.");
    }
    expect((await ada.agent.get('/api/analytics').expect(200)).body.on).toBe(true);
  });
});

describe('delete-account --analytics', () => {
  it('asks PostHog again for every account that turned sharing off this week, and not one turned on again', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await settle();
    await handle.db.update(accounts).set({ analyticsOffAt: new Date(Date.now() - 8 * 24 * 3_600_000) }).where(eq(accounts.id, bo.accountId));
    posthog.received.length = 0;

    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toMatchObject({ kind: 'would_delete', off: 1 });
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, waitMs: 0 })).toMatchObject({ off: 1, offDeleted: 1, failed: 0 });
    expect(deletions().map((call) => call.distinctIds)).toEqual([[ada.accountId]]);
  });
});
