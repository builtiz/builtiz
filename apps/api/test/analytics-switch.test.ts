import { createAnalytics, eventId, fakeTransport, posthogDeleter, useAnalytics, type Analytics, type DeleterSetup, type FakeTransport } from '@builtiz/analytics';
import { startPostHogStandIn, type PostHogStandIn } from '@builtiz/analytics/testing';
import { accounts, deletedAccounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sweepTurnedOff, type SwitchDeps } from '../src/analytics-switch.js';
import { deleteAnalytics } from '../src/delete-account.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

/**
 * "Share how I use Builtiz" (Settings > Privacy; stress case 16): `GET` and `PATCH /api/analytics`, against real
 * Postgres, the fake transport for events and a stand-in PostHog over real HTTP for deletions. The background
 * deletion's timer is the test's own: it runs the jobs when it chooses. Keys are made up.
 */

let handle: DbHandle;
let queue: Queue;
let api: TestApp;
let posthog: PostHogStandIn;
let setup: DeleterSetup;
let transport: FakeTransport;
let before: Analytics;
const logged: string[] = [];
/** The background deletions waiting for their time, as the API's timer would hold them. */
const jobs: Array<() => Promise<void>> = [];
const deps: SwitchDeps = {
  deleter: { kind: 'off' },
  log: (line) => logged.push(line),
  schedule: (job) => void jobs.push(job),
};

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  posthog = await startPostHogStandIn();
  setup = { kind: 'on', deleter: posthogDeleter({ key: 'test-personal-key', projectId: '7', apiHost: posthog.url }) };
  deps.deleter = setup;
  api = await testApp(handle, queue, { analytics: deps });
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
  jobs.length = 0;
  deps.deleter = setup;
  transport = fakeTransport();
  const previous = useAnalytics(createAnalytics({ transport }));
  before ??= previous;
});

const deletions = () => posthog.received.filter((call) => call.kind === 'delete');
/** Runs the background deletions whose time has come, as the timer would. */
const runJobs = async () => {
  for (const job of jobs.splice(0)) await job();
};

describe('GET /api/analytics', () => {
  it('answers the choice, on for an account made under the new policy, and whether this copy counts', async () => {
    const ada = await api.person();
    expect((await ada.agent.get('/api/analytics').expect(200)).body).toEqual({ on: true, available: true });
    useAnalytics(createAnalytics({ transport: null }));
    expect((await ada.agent.get('/api/analytics').expect(200)).body).toEqual({ on: true, available: false });
  });

  it('is not available where turning it off could not delete: POSTHOG_KEY without the personal key', async () => {
    const ada = await api.person();
    deps.deleter = { kind: 'missing', names: ['POSTHOG_PERSONAL_API_KEY'] };
    expect((await ada.agent.get('/api/analytics').expect(200)).body).toEqual({ on: true, available: false });
  });

  it('is closed to someone signed out', async () => {
    await api.browser().get('/api/analytics').expect(401);
    await api.browser().patch('/api/analytics').send({ on: false }).expect(401);
  });
});

describe('PATCH /api/analytics', () => {
  it('turned off: saves at once, then deletes what PostHog holds for this account only, when its time comes', async () => {
    const ada = await api.person();
    const bo = await api.person();
    expect((await ada.agent.patch('/api/analytics').send({ on: false }).expect(200)).body).toEqual({ on: false, available: true });
    const [row] = await handle.db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, ada.accountId));
    expect(row!.offAt).toBeInstanceOf(Date);
    // Nothing yet: events sent just before the switch are still on their way.
    expect(jobs).toHaveLength(1);
    expect(deletions()).toEqual([]);
    await runJobs();
    expect(deletions().map((call) => call.distinctIds)).toEqual([[ada.accountId]]);
    expect((await bo.agent.get('/api/analytics').expect(200)).body.on).toBe(true);

    // The same choice again changes nothing and schedules nothing more.
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    expect(jobs).toEqual([]);
  });

  it('turned off twice at the same moment: one deletion', async () => {
    const ada = await api.person();
    await Promise.all([ada.agent.patch('/api/analytics').send({ on: false }).expect(200), ada.agent.patch('/api/analytics').send({ on: false }).expect(200)]);
    expect(jobs).toHaveLength(1);
    await runJobs();
    expect(deletions()).toHaveLength(1);
  });

  it('turned off and on at the same moment: deleted only if it ends off', async () => {
    const ada = await api.person();
    await Promise.all([ada.agent.patch('/api/analytics').send({ on: false }).expect(200), ada.agent.patch('/api/analytics').send({ on: true }).expect(200)]);
    const { on } = (await ada.agent.get('/api/analytics').expect(200)).body as { on: boolean };
    await runJobs();
    expect(deletions()).toHaveLength(on ? 0 : 1);
  });

  it('turned on again before its time: nothing is deleted', async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await runJobs();
    expect(deletions()).toEqual([]);
  });

  it('turned off, on and off again: only the last switch deletes, once', async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await runJobs();
    expect(deletions()).toHaveLength(1);
  });

  it('keeps the choice when PostHog refuses the deletion, and logs only why, in a word', async () => {
    const ada = await api.person();
    posthog.deleteAnswer = { status: 503, body: { detail: 'secret detail' } };
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await runJobs();
    expect((await ada.agent.get('/api/analytics').expect(200)).body.on).toBe(false);
    expect(logged).toEqual(['[analytics] sharing turned off, PostHog did not delete: HTTP 503. The hourly sweep asks again.']);
  });

  it('turned on: tells PostHog the sign-up day and how the person signs in, with account_created from the account', async () => {
    const ada = await api.person();
    // The sign-up's own events, through the gate, before the account is turned off.
    await expect.poll(() => transport.events.some((event) => event.distinctId === ada.accountId), { timeout: 5_000 }).toBe(true);
    await expect.poll(() => transport.persons.some((person) => person.distinctId === ada.accountId), { timeout: 5_000 }).toBe(true);
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, ada.accountId));
    transport.events.length = 0;
    transport.persons.length = 0;

    expect((await ada.agent.patch('/api/analytics').send({ on: true }).expect(200)).body).toEqual({ on: true, available: true });
    await expect.poll(() => transport.events.length, { timeout: 5_000 }).toBe(1);
    await expect.poll(() => transport.persons.length, { timeout: 5_000 }).toBe(1);
    const [account] = await handle.db.select({ createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.id, ada.accountId));
    expect(transport.persons).toEqual([{ distinctId: ada.accountId, properties: { signed_up_on: account!.createdAt.toISOString().slice(0, 10), sign_in_method: 'email' } }]);
    expect(transport.events).toEqual([
      { distinctId: ada.accountId, event: 'account_created', properties: { sign_in_method: 'email' }, uuid: eventId('account_created', ada.accountId), timestamp: account!.createdAt },
    ]);

    // Already on: nothing is sent again (a second send would pass the gate as fast as the first did).
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    await ada.agent.get('/api/analytics').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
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

describe('the hourly sweep', () => {
  it('asks again for accounts turned off between the wait and 3 hours ago, still off: a restart loses nothing', async () => {
    const recent = await api.person();
    const due = await api.person();
    const old = await api.person();
    const back = await api.person();
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, recent.accountId));
    await handle.db.update(accounts).set({ analyticsOffAt: hoursAgo(1) }).where(eq(accounts.id, due.accountId));
    await handle.db.update(accounts).set({ analyticsOffAt: hoursAgo(4) }).where(eq(accounts.id, old.accountId));
    await handle.db.update(accounts).set({ analyticsOffAt: null }).where(eq(accounts.id, back.accountId));

    expect(await sweepTurnedOff(handle.db, deps)).toEqual({ asked: 1, deleted: 1 });
    expect(deletions().map((call) => call.distinctIds)).toEqual([[due.accountId]]);
    expect(await sweepTurnedOff(handle.db, { ...deps, deleter: { kind: 'off' } })).toEqual({ asked: 0, deleted: 0 });
  });
});

describe('delete-account --analytics', () => {
  it('asks PostHog again for every account that turned sharing off this week, and not one turned on again', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    await handle.db.update(accounts).set({ analyticsOffAt: new Date(Date.now() - 8 * 24 * 3_600_000) }).where(eq(accounts.id, bo.accountId));

    expect(await deleteAnalytics(handle.db, setup, { confirm: false })).toMatchObject({ kind: 'would_delete', off: 1 });
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, waitMs: 0 })).toMatchObject({ off: 1, offDeleted: 1, failed: 0 });
    expect(deletions().map((call) => call.distinctIds)).toEqual([[ada.accountId]]);
  });

  it('leaves an account turned on again while it waited', async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    const sleep = async () => {
      await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    };
    expect(await deleteAnalytics(handle.db, setup, { confirm: true, waitMs: 60_000, sleep })).toMatchObject({ off: 0, offDeleted: 0, failed: 0 });
    expect(deletions()).toEqual([]);
  });
});
