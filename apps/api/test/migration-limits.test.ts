import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, runMigrations } from '@builtiz/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { waitForMigrations } from '../src/migrations-gate.js';
import { testDatabaseUrl } from './helpers.js';

// A migration that waits for a lock makes every later query on that table wait behind it. These tests hold a lock
// the way an open transaction in the app does, and run a migration that needs it. They use a schema, a table and a
// migrations table of their own, so the real migrations' record (drizzle.__drizzle_migrations) is never touched.
const SCHEMA = 'migration_limits_test';
const url = testDatabaseUrl();
let admin: Pool;
type Pool = ReturnType<typeof createDb>['pool'];
/** One connection of its own, closed with `end`. */
interface Held {
  query: (text: string) => Promise<unknown>;
  end: () => Promise<void>;
}

async function connection(): Promise<Held> {
  const { pool } = createDb(url, 1);
  const client = await pool.connect();
  return {
    query: (text) => client.query(text),
    end: async () => {
      client.release();
      await pool.end();
    },
  };
}
let folders: string[] = [];

/** A migrations folder as Drizzle writes one, holding a single migration. */
function folderWith(statement: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'builtiz-migration-limits-'));
  folders.push(folder);
  mkdirSync(join(folder, 'meta'));
  writeFileSync(join(folder, '0000_test.sql'), statement);
  writeFileSync(
    join(folder, 'meta', '_journal.json'),
    JSON.stringify({ version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when: 1, tag: '0000_test', breakpoints: true }] }),
  );
  return folder;
}

async function columnAdded(): Promise<boolean> {
  const { rows } = await admin.query(
    `select 1 from information_schema.columns where table_schema = $1 and table_name = 'held' and column_name = 'added'`,
    [SCHEMA],
  );
  return rows.length === 1;
}

async function recorded(): Promise<number> {
  const { rows } = await admin.query<{ present: boolean }>(`select to_regclass('${SCHEMA}.__migrations') is not null as present`);
  if (!rows[0]?.present) return 0;
  const count = await admin.query<{ n: number }>(`select count(*)::int as n from ${SCHEMA}.__migrations`);
  return count.rows[0]!.n;
}

/** Another connection reads the table inside a transaction it leaves open, as a slow request does. */
async function holdLock(): Promise<Held> {
  const holder = await connection();
  await holder.query(`begin; select * from ${SCHEMA}.held`);
  return holder;
}

const ADD_COLUMN = `alter table ${SCHEMA}.held add column added integer;`;
const options = (folder: string) => ({ folder, migrationsSchema: SCHEMA, migrationsTable: '__migrations', log: () => {} });

beforeAll(async () => {
  admin = createDb(url, 1).pool;
});

beforeEach(async () => {
  await admin.query(`drop schema if exists ${SCHEMA} cascade; create schema ${SCHEMA}; create table ${SCHEMA}.held (id integer)`);
});

afterEach(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  folders = [];
});

afterAll(async () => {
  await admin.query(`drop schema if exists ${SCHEMA} cascade`);
  await admin.end();
});

describe('migrations cannot hang the app', () => {
  it('a migration that cannot get its lock fails within the limit and changes nothing', async () => {
    const holder = await holdLock();
    try {
      const started = Date.now();
      await expect(
        runMigrations(url, { ...options(folderWith(ADD_COLUMN)), lockTimeoutMs: 300, attempts: 2, retryDelayMs: 50 }),
      ).rejects.toThrow(/waited more than 300 ms for a lock/);
      // Two tries of 300 ms and one pause of 50 ms: far under the 30 minutes the host allows the step.
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(await columnAdded()).toBe(false);
      expect(await recorded()).toBe(0);
    } finally {
      await holder.query('rollback');
      await holder.end();
    }
    // The same migration runs cleanly once the lock is gone: a failed run left nothing half done.
    await runMigrations(url, { ...options(folderWith(ADD_COLUMN)), lockTimeoutMs: 300, attempts: 1 });
    expect(await columnAdded()).toBe(true);
    expect(await recorded()).toBe(1);
  });

  it('other queries on the table wait no longer than the lock limit', async () => {
    const holder = await holdLock();
    const reader = await connection();
    try {
      const migration = runMigrations(url, { ...options(folderWith(ADD_COLUMN)), lockTimeoutMs: 400, attempts: 1 }).catch(() => 'failed');
      // Let the migration start waiting, then read the table as the app would: it queues behind the migration.
      await new Promise((resolve) => setTimeout(resolve, 150));
      const started = Date.now();
      await reader.query(`select * from ${SCHEMA}.held`);
      expect(Date.now() - started).toBeLessThan(3_000);
      expect(await migration).toBe('failed');
    } finally {
      await reader.end();
      await holder.query('rollback');
      await holder.end();
    }
  });

  it('tries again, and succeeds when the lock is released between tries', async () => {
    const holder = await holdLock();
    const lines: string[] = [];
    // The lock goes when the first try has failed and said so: no clock decides which try gets it.
    let released: Promise<void> | undefined;
    await runMigrations(url, {
      ...options(folderWith(ADD_COLUMN)),
      lockTimeoutMs: 200,
      attempts: 3,
      retryDelayMs: 300,
      log: (line) => {
        lines.push(line);
        released ??= holder.query('rollback').then(() => holder.end());
      },
    });
    await released;
    expect(lines).toHaveLength(1);
    expect(await columnAdded()).toBe(true);
    expect(await recorded()).toBe(1);
    expect(lines.some((line) => /trying again/.test(line))).toBe(true);
  });

  it('a statement that runs past its limit fails once, without another try', async () => {
    const lines: string[] = [];
    const started = Date.now();
    await expect(
      runMigrations(url, {
        ...options(folderWith(`alter table ${SCHEMA}.held add column added integer;\n--> statement-breakpoint\nselect pg_sleep(20);`)),
        statementTimeoutMs: 300,
        attempts: 3,
        retryDelayMs: 50,
        log: (line) => lines.push(line),
      }),
    ).rejects.toThrow(/ran longer than 300 ms/);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(lines).toEqual([]);
    // The statement before it in the same migration is undone with it.
    expect(await columnAdded()).toBe(false);
    expect(await recorded()).toBe(0);
  });

  it('a deadlock is tried again too: Postgres undid the run to break it', async () => {
    const lines: string[] = [];
    const folder = folderWith(`do $$ begin raise exception 'deadlock detected' using errcode = '40P01'; end $$;`);
    await expect(runMigrations(url, { ...options(folder), attempts: 2, retryDelayMs: 20, log: (line) => lines.push(line) })).rejects.toThrow(
      /to break a deadlock, 2 times/,
    );
    expect(lines).toHaveLength(1);
  });

  it('any other failure is passed on as it is, once', async () => {
    await expect(
      runMigrations(url, { ...options(folderWith(`alter table ${SCHEMA}.missing add column added integer;`)), attempts: 3, retryDelayMs: 50 }),
    ).rejects.toThrow(/missing/);
  });

  it('refuses the transaction pooler, where a session setting does not hold', async () => {
    await expect(runMigrations('postgresql://someone:secret-word@db.example:6543/postgres')).rejects.toThrow(/port 6543/);
    await expect(runMigrations('postgresql://someone:secret-word@db.example:6543/postgres')).rejects.not.toThrow(/secret-word/);
  });
});

describe('a worker deploy waits for the migrations', () => {
  it('goes ahead as soon as the migrations are applied', async () => {
    let asked = 0;
    await waitForMigrations({ applied: async () => ++asked >= 3, intervalMs: 10, timeoutMs: 2_000, log: () => {} });
    expect(asked).toBe(3);
  });

  it('gives up at the limit with a sentence, so the host keeps the old worker', async () => {
    const started = Date.now();
    await expect(waitForMigrations({ applied: async () => false, intervalMs: 20, timeoutMs: 100, log: () => {} })).rejects.toThrow(
      /migrations were not applied within/,
    );
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('a database that does not answer once retries without logging private driver detail', async () => {
    let asked = 0;
    const lines: string[] = [];
    const privateDetail = 'postgresql://owner:private-password@db.example query-value@example.test';
    await waitForMigrations({
      applied: async () => {
        asked += 1;
        if (asked === 1) throw new Error(privateDetail);
        return true;
      },
      intervalMs: 10,
      timeoutMs: 2_000,
      log: (line) => lines.push(line),
    });
    expect(asked).toBe(2);
    expect(lines).toEqual(['[await-migrations] the database did not answer; checking again in 0 s']);
    expect(lines.join(' ')).not.toContain(privateDetail);
  });

  it('a database that never answers keeps its final failure private and leaves the old worker running', async () => {
    const privateDetail = 'postgresql://owner:private-password@db.example final-query@example.test';
    const lines: string[] = [];
    const failure = await waitForMigrations({
      applied: async () => {
        throw new Error(privateDetail);
      },
      intervalMs: 20,
      timeoutMs: 100,
      log: (line) => lines.push(line),
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/migrations were not applied within/);
    expect((failure as Error).message).toContain('(the database did not answer)');
    expect((failure as Error).message).not.toContain(privateDetail);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line === '[await-migrations] the database did not answer; checking again in 0 s')).toBe(true);
    expect(lines.join(' ')).not.toContain(privateDetail);
  });
});
