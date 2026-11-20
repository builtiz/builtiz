import { randomUUID } from 'node:crypto';
import { createDb, migrationsApplied, runMigrations, type DbHandle } from '@builtiz/db';
import { createQueue, installQueue, isQueueNotReady, type Queue } from '@builtiz/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { waitForDatabase } from '../src/startup.js';
import { testDatabaseUrl } from './helpers.js';

// A database of its own, empty at first, as on a host whose first deploy has not
// run its migrations yet.
const name = `builtiz_startup_${randomUUID().slice(0, 8)}`;
const adminUrl = testDatabaseUrl();
const url = (() => {
  const u = new URL(adminUrl);
  u.pathname = `/${name}`;
  return u.toString();
})();

let handle: DbHandle;
const queues: Queue[] = [];

async function admin(text: string): Promise<void> {
  const { pool } = createDb(adminUrl, 1);
  try {
    await pool.query(text);
  } finally {
    await pool.end();
  }
}

beforeAll(async () => {
  await admin(`create database ${name}`);
  handle = createDb(url, 2);
});

afterAll(async () => {
  await Promise.all(queues.map((q) => q.stop()));
  await handle.pool.end();
  await admin(`drop database if exists ${name} with (force)`);
});

describe('starting the worker before the database is set up', () => {
  it('tells an unmigrated database from a migrated one, and an uninstalled queue', async () => {
    expect(await migrationsApplied(handle.db)).toBe(false);
    const error = await createQueue(url, { role: 'worker' }).then(
      (q) => {
        queues.push(q);
        return undefined;
      },
      (e: unknown) => e,
    );
    expect(isQueueNotReady(error)).toBe(true);
    expect(isQueueNotReady(new Error('connect ECONNREFUSED'))).toBe(false);
  });

  it('waits for the migrations and the queue, then starts', async () => {
    const lines: string[] = [];
    const started = waitForDatabase({
      db: handle.db,
      connect: () => createQueue(url, { role: 'worker', pollingIntervalSeconds: 0.5 }),
      intervalMs: 200,
      timeoutMs: 30_000,
      log: (line) => lines.push(line),
    });
    // Let it find the database unready at least once, then set it up, as the API's
    // pre-deploy step does.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(lines.length).toBeGreaterThan(0);
    await runMigrations(url);
    await installQueue(url);

    const queue = await started;
    queues.push(queue);
    expect(await migrationsApplied(handle.db)).toBe(true);
    expect(lines[0]).toContain('waiting for the database setup');
  }, 40_000);

  it('gives up after its time limit, so the host restarts it and the status check sees it', async () => {
    await admin(`create database ${name}_empty`);
    const empty = createDb(url.replace(name, `${name}_empty`), 1);
    try {
      await expect(
        waitForDatabase({
          db: empty.db,
          connect: () => createQueue(url.replace(name, `${name}_empty`), { role: 'worker' }),
          intervalMs: 50,
          timeoutMs: 300,
          log: () => {},
        }),
      ).rejects.toThrow('The database was not set up within');
    } finally {
      await empty.pool.end();
      await admin(`drop database if exists ${name}_empty with (force)`);
    }
  });

  it('does not wait out a database it cannot reach: that error goes straight to the host', async () => {
    const missing = createDb(url.replace(name, `${name}_missing`), 1);
    try {
      await expect(
        waitForDatabase({ db: missing.db, connect: () => createQueue(url, { role: 'worker' }), intervalMs: 50, timeoutMs: 5_000, log: () => {} }),
      ).rejects.toThrow(/does not exist/);
    } finally {
      await missing.pool.end();
    }
  });
});
