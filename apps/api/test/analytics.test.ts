import { createAnalytics, eventId, fakeTransport, GATE_READS, MAX_WAITING, SHUTDOWN_LIMIT_MS, type FakeTransport } from '@builtiz/analytics';
import { accounts, createDb, deletedAccounts, migrationsFolder, type Database, type DbHandle } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshDb, testDatabaseUrl } from './helpers.js';

/**
 * The analytics gate on real Postgres (decided 2 Dec 2026; stress cases 13, 16, 17, 19, 20, 24 and 25 in
 * docs/research/2026-12-04-measurement/stress-cases.md). PostHog is the fake transport; the database is real.
 */

let handle: DbHandle;
let transport: FakeTransport;
let lines: string[];

beforeAll(async () => {
  handle = await freshDb();
});

afterAll(async () => {
  await handle.pool.end();
});

beforeEach(() => {
  transport = fakeTransport();
  lines = [];
});

async function newAccount(values: { analyticsOffAt?: Date | null } = {}): Promise<string> {
  const [row] = await handle.db.insert(accounts).values(values).returning({ id: accounts.id });
  return row!.id;
}

const at = new Date('2026-12-05T10:00:00.123Z');

/** A database whose reads never answer, as a stuck Postgres would. Counts the reads begun. */
let readsStarted = 0;
const hangingDb = {
  select: () => ({ from: () => ({ where: () => ({ limit: () => { readsStarted += 1; return new Promise(() => {}); } }) }) }),
} as unknown as Database;
beforeEach(() => {
  readsStarted = 0;
});

describe('the gate', () => {
  it('sends an event for an account that shares, keyed by its id, with a fixed id and the row\'s time', async () => {
    const accountId = await newAccount();
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    const seed = 'a1b2c3d4-0000-4000-8000-000000000001';
    analytics.sendEvent(handle.db, accountId, 'social_account_connected', { network: 'mastodon', reconnected: false }, { seed, at });
    await analytics.shutdown();
    expect(transport.events).toEqual([
      { distinctId: accountId, event: 'social_account_connected', properties: { network: 'mastodon', reconnected: false }, uuid: eventId('social_account_connected', seed), timestamp: at },
    ]);
    expect(lines).toEqual([]);
  });

  it('sends nothing for an account that turned sharing off, or one that is gone', async () => {
    const off = await newAccount({ analyticsOffAt: new Date() });
    const analytics = createAnalytics({ transport });
    analytics.sendEvent(handle.db, off, 'social_account_disconnected', { network: 'x' }, { seed: off, at });
    analytics.setPerson(handle.db, off, { networks_connected: 1 });
    analytics.sendEvent(handle.db, '00000000-0000-4000-8000-0000000000ff', 'social_account_disconnected', { network: 'x' }, { seed: off, at });
    await analytics.shutdown();
    expect(transport.events).toEqual([]);
    expect(transport.persons).toEqual([]);
  });

  it('reads the account on every send, so turning sharing off stops the very next event', async () => {
    const accountId = await newAccount();
    const analytics = createAnalytics({ transport });
    const send = (n: number) =>
      analytics.sendEvent(handle.db, accountId, 'social_account_disconnected', { network: 'bluesky' }, { seed: `${accountId}:${n}`, at });
    send(1);
    await vi.waitFor(() => expect(transport.events).toHaveLength(1));
    await handle.db.update(accounts).set({ analyticsOffAt: new Date() }).where(eq(accounts.id, accountId));
    send(2);
    await analytics.shutdown();
    expect(transport.events.map((e) => e.uuid)).toEqual([eventId('social_account_disconnected', `${accountId}:1`)]);
    expect(lines).toEqual([]);
  });

  it('sets person properties through the same gate', async () => {
    const accountId = await newAccount();
    const analytics = createAnalytics({ transport });
    analytics.setPerson(handle.db, accountId, { signed_up_on: '2026-12-05', sign_in_method: 'email', networks_connected: 2 });
    await analytics.shutdown();
    expect(transport.persons).toEqual([{ distinctId: accountId, properties: { signed_up_on: '2026-12-05', sign_in_method: 'email', networks_connected: 2 } }]);
  });
});

describe('never in the way', () => {
  it('returns before the gate is read, and never throws when PostHog fails', async () => {
    const accountId = await newAccount();
    transport.failing = true;
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    for (let n = 0; n < 50; n += 1) {
      expect(() =>
        analytics.sendEvent(handle.db, accountId, 'social_account_disconnected', { network: 'x' }, { seed: `${n}`, at }),
      ).not.toThrow();
    }
    // Every send returned before its gate was read: nothing has reached PostHog yet.
    expect(transport.events).toEqual([]);
    await analytics.shutdown();
    expect(transport.events).toEqual([]);
    expect(lines.join('\n')).toMatch(/\[analytics\] \d+ events not sent/);
    expect(lines.at(-1)).toContain('transport=50');
    expect(lines.at(-1)).toContain('gate=0');
  });

  it('stops waiting when PostHog hangs at shutdown', async () => {
    const accountId = await newAccount();
    transport.hanging = true;
    const analytics = createAnalytics({ transport });
    analytics.sendEvent(handle.db, accountId, 'social_account_disconnected', { network: 'x' }, { seed: accountId, at });
    const started = Date.now();
    await analytics.shutdown(300);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('stops waiting when the database hangs at shutdown, 5 seconds by default, and counts what it lost', async () => {
    vi.useFakeTimers();
    try {
      const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
      analytics.sendEvent(hangingDb, '00000000-0000-4000-8000-000000000001', 'social_account_disconnected', { network: 'x' }, { seed: 's', at });
      let done = false;
      const stopping = analytics.shutdown().then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(SHUTDOWN_LIMIT_MS - 10);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(20);
      await stopping;
      expect(done).toBe(true);
      expect(SHUTDOWN_LIMIT_MS).toBe(5_000);
      expect(lines.join('\n')).toContain('1 events not sent in all');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads at most a few gates at once, so a burst never fills the pool, and drops past what may wait', async () => {
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    for (let n = 0; n < GATE_READS + MAX_WAITING + 25; n += 1) {
      analytics.sendEvent(hangingDb, '00000000-0000-4000-8000-000000000001', 'social_account_disconnected', { network: 'x' }, { seed: `${n}`, at });
    }
    expect(readsStarted).toBe(GATE_READS);
    await analytics.shutdown(50);
    expect(lines.join('\n')).toContain(`${GATE_READS + MAX_WAITING + 25} events not sent in all`);
  });

  it('sends every event of a burst of 500, a few gates at a time', async () => {
    const ids = (await handle.db.insert(accounts).values(Array.from({ length: 50 }, () => ({}))).returning({ id: accounts.id })).map((r) => r.id);
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    for (let n = 0; n < 500; n += 1) {
      analytics.sendEvent(handle.db, ids[n % 50]!, 'social_account_disconnected', { network: 'x' }, { seed: `burst:${n}`, at });
    }
    await analytics.shutdown();
    expect(transport.events).toHaveLength(500);
    expect(lines).toEqual([]);
  });

  it('drops and counts a send after shutdown', async () => {
    const accountId = await newAccount();
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    await analytics.shutdown();
    analytics.sendEvent(handle.db, accountId, 'social_account_disconnected', { network: 'x' }, { seed: accountId, at });
    expect(transport.events).toEqual([]);
    expect(lines.join('\n')).toContain('after shutdown');
  });

  it('never throws when the database cannot be reached', async () => {
    const closed = createDb(testDatabaseUrl(), 1, 'analytics-closed');
    await closed.pool.end();
    const analytics = createAnalytics({ transport, log: (line) => lines.push(line) });
    expect(() =>
      analytics.sendEvent(closed.db, '00000000-0000-4000-8000-000000000001', 'social_account_disconnected', { network: 'x' }, { seed: 's', at }),
    ).not.toThrow();
    await analytics.shutdown();
    expect(transport.events).toEqual([]);
    expect(lines.join('\n')).toContain('events not sent');
  });
});

describe('migration 0017', () => {
  const name = `builtiz_migration17_${Date.now()}`;
  let url: string;
  let folder: string;

  beforeAll(async () => {
    const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
    await admin.pool.query(`create database ${name}`);
    await admin.pool.end();
    const target = new URL(testDatabaseUrl());
    target.pathname = `/${name}`;
    url = target.toString();
    // The migrations as they stood before 0017.
    folder = mkdtempSync(join(tmpdir(), 'builtiz-migrations-'));
    cpSync(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ idx: number }> };
    journal.entries = journal.entries.filter((entry) => entry.idx < 17);
    writeFileSync(journalPath, JSON.stringify(journal));
    const { db, pool } = createDb(url, 1, 'migration-test');
    await migrate(db, { migrationsFolder: folder });
    await pool.end();
  });

  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
    await admin.pool.query(`drop database if exists ${name} with (force)`);
    await admin.pool.end();
  });

  it('turns sharing off for every account that exists, leaves it on for new ones, and marks old deletions done', async () => {
    const { db, pool } = createDb(url, 1, 'migration-test');
    try {
      const [{ id: existing }] = (await pool.query(`insert into accounts default values returning id`)).rows;
      const deletedAt = new Date('2026-11-30T08:00:00.000Z');
      await pool.query(`insert into deleted_accounts (account_id, deleted_at) values ('00000000-0000-4000-8000-0000000000aa', $1)`, [deletedAt]);

      await migrate(db, { migrationsFolder });

      const [before] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, existing));
      expect(before!.offAt).toBeInstanceOf(Date);
      const [fresh] = await db.insert(accounts).values({}).returning({ offAt: accounts.analyticsOffAt });
      expect(fresh!.offAt).toBeNull();
      const [gone] = await db.select().from(deletedAccounts);
      expect(gone!.analyticsDeletedAt).toEqual(deletedAt);
    } finally {
      await pool.end();
    }
  });
});

describe('migration 0018', () => {
  const name = `builtiz_migration18_${Date.now()}`;
  let url: string;
  let folder: string;

  beforeAll(async () => {
    const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
    await admin.pool.query(`create database ${name}`);
    await admin.pool.end();
    const target = new URL(testDatabaseUrl());
    target.pathname = `/${name}`;
    url = target.toString();
    // The migrations as they stood before 0018.
    folder = mkdtempSync(join(tmpdir(), 'builtiz-migrations-'));
    cpSync(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ idx: number }> };
    journal.entries = journal.entries.filter((entry) => entry.idx < 18);
    writeFileSync(journalPath, JSON.stringify(journal));
    const { db, pool } = createDb(url, 1, 'migration-test');
    await migrate(db, { migrationsFolder: folder });
    await pool.end();
  });

  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    const admin = createDb(testDatabaseUrl(), 1, 'migration-test-admin');
    await admin.pool.query(`drop database if exists ${name} with (force)`);
    await admin.pool.end();
  });

  it('turns sharing off for accounts made since 0017, keeps an earlier choice, and leaves it on for new ones', async () => {
    const { db, pool } = createDb(url, 1, 'migration-test');
    try {
      const [{ id: since }] = (await pool.query(`insert into accounts default values returning id`)).rows;
      const offAt = new Date('2026-12-05T09:00:00.000Z');
      const [{ id: chose }] = (await pool.query(`insert into accounts (analytics_off_at) values ($1) returning id`, [offAt])).rows;

      await migrate(db, { migrationsFolder });

      const [made] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, since));
      expect(made!.offAt).toBeInstanceOf(Date);
      const [kept] = await db.select({ offAt: accounts.analyticsOffAt }).from(accounts).where(eq(accounts.id, chose));
      expect(kept!.offAt).toEqual(offAt);
      const [fresh] = await db.insert(accounts).values({}).returning({ offAt: accounts.analyticsOffAt });
      expect(fresh!.offAt).toBeNull();
    } finally {
      await pool.end();
    }
  });
});
