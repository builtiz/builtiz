import { createDb, inTransaction, logText } from '@builtiz/db';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { testDatabaseUrl } from './helpers.js';

describe('database pool', () => {
  it('survives the database dropping its idle connections, and keeps answering', async () => {
    const handle = createDb(testDatabaseUrl(), 2, 'builtiz-pool-test');
    const admin = createDb(testDatabaseUrl(), 1);
    const privateDetail = 'postgresql://owner:private-password@db.example/app?query=private-post';
    const lines: string[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      // A driver error can carry an address, credentials or query detail. The listener must keep none of it.
      handle.pool.emit('error', new Error(privateDetail));

      // Open two connections and leave them idle in the pool.
      await Promise.all([handle.pool.query('select pg_sleep(0.05)'), handle.pool.query('select pg_sleep(0.05)')]);
      expect(handle.pool.idleCount).toBe(2);

      // What a database restart or a pooler failover does to idle connections.
      const killed = await admin.pool.query(
        `select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where application_name = 'builtiz-pool-test'`,
      );
      expect(killed.rows[0].n).toBe(2);
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Without an error handler the pool's 'error' event would have crashed the process by now.
      const result = await handle.pool.query('select 1 as ok');
      expect(result.rows[0].ok).toBe(1);
      await expect.poll(() => lines.length).toBeGreaterThanOrEqual(3);
      expect(new Set(lines)).toEqual(new Set(['[db] idle connection lost; the pool will open another']));
      expect(lines.join('\n')).not.toContain(privateDetail);
    } finally {
      errors.mockRestore();
      await handle.pool.end();
      await admin.pool.end();
    }
  });
  it('survives a dropped connection between statements and rejects the uncommitted transaction', async () => {
    const handle = createDb(testDatabaseUrl(), 1, 'builtiz-transaction-test');
    const admin = createDb(testDatabaseUrl(), 1);
    const lines: string[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
    try {
      await admin.pool.query('create table builtiz_db_disconnect_regression (id int)');
      const transaction = inTransaction(handle.db, async ({ executor }) => {
        const { rows: [row] } = await executor.executeSql(
          'insert into builtiz_db_disconnect_regression values (1) returning pg_backend_pid() as pid',
        );
        const { pid } = row as { pid: number };
        expect(Number.isInteger(pid)).toBe(true);
        const killed = await admin.pool.query('select pg_terminate_backend($1) as killed', [pid]);
        expect(killed.rows[0].killed).toBe(true);

        // Wait for the driver's asynchronous fatal error while the client is held
        // by the transaction, with no query in flight.
        await expect.poll(() => lines.includes('[db] checked-out connection lost; the pool will open another')).toBe(true);
        await executor.executeSql('select 1');
      });
      await expect(transaction).rejects.toThrow(/terminating connection|connection error and is not queryable/);
      expect((await admin.pool.query('select count(*)::int as n from builtiz_db_disconnect_regression')).rows[0].n).toBe(0);

      // The failed connection is gone and the same pool can commit new work.
      await inTransaction(handle.db, async ({ executor }) => {
        await executor.executeSql('insert into builtiz_db_disconnect_regression values (2)');
      });
      expect((await admin.pool.query('select id from builtiz_db_disconnect_regression')).rows).toEqual([{ id: 2 }]);
      expect(lines.every((line) => line === '[db] checked-out connection lost; the pool will open another'
        || line === '[db] idle connection lost; the pool will open another')).toBe(true);
    } finally {
      errors.mockRestore();
      await handle.pool.end();
      await admin.pool.query('drop table if exists builtiz_db_disconnect_regression');
      await admin.pool.end();
    }
  });
});

describe('log lines for database errors', () => {
  it('say what went wrong without the statement or its values', async () => {
    const { db, pool } = createDb(testDatabaseUrl(), 1);
    try {
      const error = await db
        .execute(sql`select ${'a private post'}::text, 1 / 0`)
        .then(() => undefined, (e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('a private post');
      const line = logText(error);
      expect(line).toBe('division by zero');
    } finally {
      await pool.end();
    }
  });
});
