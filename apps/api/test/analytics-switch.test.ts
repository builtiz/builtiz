import { createAnalytics, eventId, fakeTransport, posthogDeleter, useAnalytics, type Analytics, type DeleterSetup, type FakeTransport, type PersonDeleter } from '@builtiz/analytics';
import { startPostHogStandIn, type PostHogStandIn } from '@builtiz/analytics/testing';
import { accounts, deletedAccounts, MEMBERSHIP_ROLES, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AnalyticsDeletionOverdue, sweepAnalyticsDeletions, type SwitchDeps } from '../src/analytics-switch.js';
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
const reported: Error[] = [];
const deps: SwitchDeps = {
  deleter: { kind: 'off' },
  log: (line) => logged.push(line),
  schedule: (job) => void jobs.push(job),
  report: (error) => void reported.push(error),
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
  reported.length = 0;
  jobs.length = 0;
  deps.deleter = setup;
  transport = fakeTransport();
  const previous = useAnalytics(createAnalytics({ transport }));
  before ??= previous;
});

const deletions = () => posthog.received.filter((call) => call.kind === 'delete');
const deletedAt = async (accountId: string) =>
  (await handle.db.select({ at: accounts.analyticsDeletedAt }).from(accounts).where(eq(accounts.id, accountId)))[0]?.at ?? null;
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
    expect(logged).toEqual(['[analytics] sharing turned off, PostHog did not delete: HTTP 503. The hourly sweep asks again until it does.']);
    expect(await deletedAt(ada.accountId)).toBeNull();
  });

  it("records PostHog's yes for the switch, and empties it when the switch changes", async () => {
    const ada = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    expect(await deletedAt(ada.accountId)).toBeNull();
    await runJobs();
    expect(await deletedAt(ada.accountId)).toBeInstanceOf(Date);
    await ada.agent.patch('/api/analytics').send({ on: true }).expect(200);
    expect(await deletedAt(ada.accountId)).toBeNull();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    expect(await deletedAt(ada.accountId)).toBeNull();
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

  it('is changed only by an owner: owner is the only role a member can have today', () => {
    // When another role is added, PATCH /api/analytics must refuse it (the choice is the account's): change the
    // controller, then this line.
    expect(MEMBERSHIP_ROLES).toEqual(['owner']);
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
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const turnOff = (accountId: string, offAt: Date | null, deleted: Date | null = null) =>
    handle.db.update(accounts).set({ analyticsOffAt: offAt, analyticsDeletedAt: deleted }).where(eq(accounts.id, accountId));

  it('asks until PostHog says yes, however long it was down, then for 7 days after; never the young, the turned on or the backfill', async () => {
    const recent = await api.person();
    const outage = await api.person();
    const acceptedLately = await api.person();
    const acceptedLongAgo = await api.person();
    const backfill = await api.person();
    const back = await api.person();
    await turnOff(recent.accountId, new Date());
    // Turned off 5 hours ago, through an outage of PostHog longer than the old 3-hour look-back: still asked.
    await turnOff(outage.accountId, hoursAgo(5));
    await turnOff(acceptedLately.accountId, hoursAgo(50), hoursAgo(48));
    await turnOff(acceptedLongAgo.accountId, hoursAgo(9 * 24), hoursAgo(8 * 24));
    await turnOff(backfill.accountId, hoursAgo(3 * 24), new Date(0));
    await turnOff(back.accountId, null);

    posthog.deleteAnswer = { status: 503 };
    expect(await sweepAnalyticsDeletions(handle.db, deps)).toMatchObject({ off: 2, offDeleted: 0, failed: 2, failure: 'HTTP 503' });
    expect(await deletedAt(outage.accountId)).toBeNull();
    expect(logged).toContain('[analytics] sweep: PostHog did not delete for 2 accounts: HTTP 503. The next sweep asks again.');

    posthog.deleteAnswer = { status: 202 };
    posthog.received.length = 0;
    expect(await sweepAnalyticsDeletions(handle.db, deps)).toMatchObject({ off: 2, offDeleted: 2, failed: 0 });
    expect(deletions().flatMap((call) => call.distinctIds).sort()).toEqual([outage.accountId, acceptedLately.accountId].sort());
    const firstYes = await deletedAt(outage.accountId);
    expect(firstYes).toBeInstanceOf(Date);

    // Asked again within the week, keeping the first yes's time; the backfill is never asked.
    posthog.received.length = 0;
    await sweepAnalyticsDeletions(handle.db, deps);
    expect(deletions().flatMap((call) => call.distinctIds)).toContain(outage.accountId);
    expect(deletions().flatMap((call) => call.distinctIds)).not.toContain(backfill.accountId);
    expect(await deletedAt(outage.accountId)).toEqual(firstYes);
    expect(reported).toEqual([]);

    expect(await sweepAnalyticsDeletions(handle.db, { ...deps, deleter: { kind: 'off' } })).toEqual({ kind: 'off' });
  });

  it('also asks again for deleted accounts, so no one has to run --analytics by hand', async () => {
    const ada = await api.person();
    await handle.db.execute(sql`delete from accounts where id = ${ada.accountId}`);
    await handle.db.insert(deletedAccounts).values({ accountId: ada.accountId, deletedAt: hoursAgo(5) });
    expect(await sweepAnalyticsDeletions(handle.db, deps)).toMatchObject({ waiting: 1, deleted: 1 });
    expect(deletions().map((call) => call.distinctIds)).toEqual([[ada.accountId]]);
  });

  it('reports deletions PostHog has not accepted a day after the switch, by the error type only', async () => {
    const ada = await api.person();
    await turnOff(ada.accountId, hoursAgo(25));
    posthog.deleteAnswer = { status: 503, body: { detail: 'secret detail' } };
    const incident: { reportedAt?: number | undefined } = {};
    await sweepAnalyticsDeletions(handle.db, { ...deps, overdue: incident });
    expect(reported.map((error) => error.constructor)).toEqual([AnalyticsDeletionOverdue]);
    expect(logged.some((line) => line.startsWith('[analytics] 1 deletions at PostHog still not accepted after 24 hours.'))).toBe(true);
    expect(logged.join(' ')).not.toContain('secret detail');

    // The next hourly sweep logs it again but reports nothing more: once a day while the incident lasts.
    await sweepAnalyticsDeletions(handle.db, { ...deps, overdue: incident });
    expect(reported).toHaveLength(1);
    incident.reportedAt = Date.now() - 25 * 3_600_000;
    await sweepAnalyticsDeletions(handle.db, { ...deps, overdue: incident });
    expect(reported).toHaveLength(2);

    // Over (PostHog said yes): the next overdue deletion is a new incident, reported at once.
    posthog.deleteAnswer = { status: 202 };
    await sweepAnalyticsDeletions(handle.db, { ...deps, overdue: incident });
    expect(incident.reportedAt).toBeUndefined();
  });

  it('a sweep the database failed answers failed, by the error kind only, and never throws', async () => {
    const broken = new Proxy(handle.db, {
      get(target, name) {
        if (name === 'execute' || name === 'select') return () => Promise.reject(new TypeError('secret detail'));
        const value = Reflect.get(target, name, target) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    expect(await sweepAnalyticsDeletions(broken, deps)).toEqual({ kind: 'failed', failure: 'TypeError' });
    expect(logged).toEqual(['[analytics] sweep of deletions at PostHog failed: TypeError. The next sweep asks again.']);
  });

  it('reads each batch again just before its call: an account turned on meanwhile keeps its person', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await turnOff(ada.accountId, hoursAgo(2));
    await turnOff(bo.accountId, hoursAgo(1));
    const asked: string[][] = [];
    const deleter: PersonDeleter = {
      async deletePersons(ids) {
        asked.push([...ids]);
        // Bo turns sharing back on while Ada's batch is with PostHog.
        await bo.agent.patch('/api/analytics').send({ on: true }).expect(200);
        return { deleted: true };
      },
    };
    expect(await sweepAnalyticsDeletions(handle.db, { ...deps, deleter: { kind: 'on', deleter }, batch: 1 })).toMatchObject({ off: 1, offDeleted: 1 });
    expect(asked).toEqual([[ada.accountId]]);
    expect(await deletedAt(bo.accountId)).toBeNull();
  });

  const migration = (name: string) => readFileSync(new URL(`../../../packages/db/migrations/${name}`, import.meta.url), 'utf8');
  /** Migration 0020's update, as the migrator runs it. */
  const run0020 = async () => {
    const file = migration('0020_analytics_deleted.sql');
    await handle.db.execute(sql.raw(file.slice(file.indexOf('UPDATE "accounts"'))));
  };

  it('migration 0020 on an empty table marks nothing and does not fail', async () => {
    await run0020();
    expect(await handle.db.select().from(accounts)).toEqual([]);
  });

  it('migrations 0017 and 0018 in one run (a new copy, a rebuild): 0018 changes nothing, and 0020 marks every account', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await turnOff(ada.accountId, null);
    await turnOff(bo.accountId, null);
    // One transaction, as one migrator run: both updates see the same now().
    await handle.db.transaction(async (tx) => {
      for (const name of ['0017_analytics.sql', '0018_analytics_backfill.sql']) {
        const file = migration(name);
        const updates = file.split('--> statement-breakpoint').filter((part) => part.includes('UPDATE "accounts"'));
        for (const update of updates) await tx.execute(sql.raw(update.slice(update.indexOf('UPDATE "accounts"'))));
      }
    });
    const offAt = await handle.db.select({ id: accounts.id, offAt: accounts.analyticsOffAt }).from(accounts);
    expect(new Set(offAt.map((row) => row.offAt?.getTime())).size).toBe(1);
    await run0020();
    expect(await deletedAt(ada.accountId)).toEqual(new Date(0));
    expect(await deletedAt(bo.accountId)).toEqual(new Date(0));
    expect(await sweepAnalyticsDeletions(handle.db, deps)).toMatchObject({ off: 0 });
  });

  it('migration 0020 marks only the accounts migration 0017 turned off, so they are never asked', async () => {
    const before0017 = await api.person();
    const alsoBefore = await api.person();
    const made0018 = await api.person();
    const byPerson = await api.person();
    const stamp = hoursAgo(80);
    await turnOff(before0017.accountId, stamp);
    await turnOff(alsoBefore.accountId, stamp);
    await turnOff(made0018.accountId, hoursAgo(79));
    await turnOff(byPerson.accountId, hoursAgo(30));
    await run0020();
    expect(await deletedAt(before0017.accountId)).toEqual(new Date(0));
    expect(await deletedAt(alsoBefore.accountId)).toEqual(new Date(0));
    expect(await deletedAt(made0018.accountId)).toBeNull();
    expect(await deletedAt(byPerson.accountId)).toBeNull();
  });
});

describe('delete-account --analytics', () => {
  it('asks PostHog again for every account that turned sharing off this week, and not one turned on again', async () => {
    const ada = await api.person();
    const bo = await api.person();
    await ada.agent.patch('/api/analytics').send({ on: false }).expect(200);
    // PostHog said yes 8 days ago: past the week of asking again.
    await handle.db
      .update(accounts)
      .set({ analyticsOffAt: new Date(Date.now() - 9 * 24 * 3_600_000), analyticsDeletedAt: new Date(Date.now() - 8 * 24 * 3_600_000) })
      .where(eq(accounts.id, bo.accountId));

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
